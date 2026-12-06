import { PROTOCOL_VERSION } from '@shadow-mind/shared';
import type { CaptureState, LiveSnapshot, ServerEvent } from '@shadow-mind/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionManager } from '../session/session-manager';
import { RealtimeRequestError } from '../lib/realtime-error';
import { CaptureManager } from '../capture/capture-manager';
import type { SessionStatus } from '../session/session-state';

const transport = vi.hoisted(() => ({
  receive: vi.fn<(event: ServerEvent) => void>(),
  lost: vi.fn<() => void>(),
  captureState: 'idle' as CaptureState,
  request: vi.fn(),
  check: vi.fn(),
  create: vi.fn(),
  end: vi.fn(),
  connectionError: null as Error | null,
  ready: true,
}));
const meeting = {
  tabId: 1,
  url: 'https://meet.google.com/abc-defg-hij',
  documentId: 'synthetic-document',
};
const media = vi.hoisted(() => ({ open: vi.fn(), frame: vi.fn() }));
vi.mock('../capture/tab-capture', async (original) => ({
  ...(await original<typeof import('../capture/tab-capture')>()),
  openTabStream: media.open,
}));
vi.mock('../capture/frame-capture', () => ({ captureFrame: media.frame }));
const issued = () => ({
  sessionId: crypto.randomUUID(),
  token: crypto.randomUUID(),
  pairingCode: '012345',
  pairingExpiresAt: Date.now() + 60_000,
  expiresAt: Date.now() + 120_000,
});
vi.mock('../lib/api', () => ({ createSession: transport.create, endSession: transport.end }));

beforeEach(() => {
  transport.create.mockReset().mockImplementation(async () => issued());
  transport.end.mockReset().mockResolvedValue(undefined);
  transport.check.mockReset().mockResolvedValue(undefined);
  transport.request.mockReset().mockResolvedValue({ type: 'ack' });
  transport.connectionError = null;
  transport.ready = true;
  transport.captureState = 'idle';
});
vi.mock('../lib/websocket', () => ({
  RealtimeClient: class {
    get ready() {
      return transport.ready;
    }
    request = transport.request;
    check = transport.check;

    constructor(receive: (event: ServerEvent) => void, lost: () => void) {
      transport.receive.mockImplementation(receive);
      transport.lost.mockImplementation(lost);
    }

    async connect(_token: string, sessionId: string) {
      if (transport.connectionError) throw transport.connectionError;
      transport.receive({
        type: 'auth.ok',
        version: PROTOCOL_VERSION,
        requestId: crypto.randomUUID(),
        role: 'capture',
        snapshot: {
          sessionId,
          revision: 1,
          captureState: transport.captureState,
          expiresAt: Date.now() + 60_000,
          transcripts: [],
          answers: [],
        },
      });
    }

    close() {}
  },
}));

describe('capture session status', () => {
  it('binds popup Ask authorization to the current session and allows revocation', async () => {
    const manager = new SessionManager(false, vi.fn());
    try {
      const session = (await manager.execute({ type: 'create' })).session!;
      await expect(
        manager.ask({ type: 'generate', authorizedUse: true }, undefined, session, true),
      ).rejects.toThrow('Authorize Ask AI');
      await expect(
        manager.execute({ type: 'allow-popup-ask', session, authorized: true }),
      ).resolves.toMatchObject({ popupAskAuthorized: true });
      await expect(
        manager.execute({ type: 'allow-popup-ask', session, authorized: false }),
      ).resolves.toMatchObject({ popupAskAuthorized: false });
      await manager.execute({ type: 'end' });
      const next = await manager.execute({ type: 'create' });
      expect(next.popupAskAuthorized).toBeUndefined();
      await expect(
        manager.execute({ type: 'allow-popup-ask', session, authorized: true }),
      ).rejects.toThrow('current session');
    } finally {
      manager.dispose();
    }
  });

  it('refreshes again when a newer feed gap arrives during a pending sync', async () => {
    const manager = new SessionManager(false, vi.fn());
    const snapshot = (revision: number): LiveSnapshot => ({
      revision,
      armed: true,
      notice: null,
      cards: [],
    });
    try {
      await manager.execute({ type: 'create' });
      transport.receive({
        type: 'live.snapshot',
        version: PROTOCOL_VERSION,
        live: snapshot(1),
      });
      const delayed = Promise.withResolvers<ServerEvent>();
      transport.request.mockImplementation((command: { type: string }) =>
        command.type === 'live.sync' ? delayed.promise : Promise.resolve({ type: 'ack' }),
      );
      const gap = (revision: number) =>
        transport.receive({
          version: PROTOCOL_VERSION,
          type: 'live.delta',
          delta: { ...snapshot(revision), fromRevision: revision - 1 },
        });
      gap(3);
      gap(5);
      transport.request.mockImplementation(async (command: { type: string }) =>
        command.type === 'live.sync'
          ? { type: 'live.snapshot', live: snapshot(5) }
          : { type: 'ack' },
      );
      delayed.resolve({
        version: PROTOCOL_VERSION,
        type: 'live.snapshot',
        live: snapshot(3),
      });
      await vi.waitFor(() => expect(manager.feed?.revision).toBe(5));
      expect(
        transport.request.mock.calls.filter(([command]) => command.type === 'live.sync'),
      ).toHaveLength(2);
    } finally {
      manager.dispose();
    }
  });

  it('refreshes a stale cached feed when the popup reopens after a failed sync', async () => {
    const manager = new SessionManager(false, vi.fn());
    try {
      await manager.execute({ type: 'create' });
      const live: LiveSnapshot = { revision: 1, armed: true, notice: null, cards: [] };
      transport.receive({ version: PROTOCOL_VERSION, type: 'live.snapshot', live });
      transport.request.mockRejectedValueOnce(new Error('Request timed out'));
      transport.receive({
        version: PROTOCOL_VERSION,
        type: 'live.delta',
        delta: { ...live, fromRevision: 2, revision: 3 },
      });
      await vi.waitFor(() => expect(transport.request).toHaveBeenCalledWith({ type: 'live.sync' }));
      transport.request.mockResolvedValueOnce({
        type: 'live.snapshot',
        live: { ...live, revision: 3 },
      });
      await manager.execute({ type: 'feed' });
      expect(manager.feed?.revision).toBe(3);
    } finally {
      manager.dispose();
    }
  });

  it('rejects an Ask shortcut belonging to a replaced session', async () => {
    const manager = new SessionManager(false, vi.fn());
    try {
      const original = (await manager.execute({ type: 'create' })).session!;
      await manager.execute({ type: 'end' });
      await manager.execute({ type: 'create' });
      transport.request.mockClear();
      for (const operation of ['generate', 'stop', 'regenerate'] as const)
        await expect(manager.askShortcut(operation, original)).rejects.toThrow(
          'The session changed',
        );
      expect(transport.request).not.toHaveBeenCalled();
    } finally {
      manager.dispose();
    }
  });

  it('does not route a previous popup draft or Ask request to a new session', async () => {
    const manager = new SessionManager(false, vi.fn());
    try {
      const original = (await manager.execute({ type: 'create' })).session!;
      await manager.execute({ type: 'end' });
      const next = (await manager.execute({ type: 'create' })).session!;
      await manager.execute({ type: 'ask-draft', session: next, draft: 'Current question' });
      await manager.execute({ type: 'ask-draft', session: original, draft: 'Previous question' });
      expect(manager.status.askDraft).toBe('Current question');
      transport.request.mockClear();
      await expect(
        manager.ask({ type: 'generate', authorizedUse: true }, undefined, original),
      ).rejects.toThrow('The session changed');
      expect(transport.request).not.toHaveBeenCalled();
    } finally {
      manager.dispose();
    }
  });

  it('rejects a voice transcription returned after the session was replaced', async () => {
    const manager = new SessionManager(false, vi.fn());
    try {
      const original = (await manager.execute({ type: 'create' })).session!;
      const delayed = Promise.withResolvers<{ type: string; text: string }>();
      transport.request.mockReturnValueOnce(delayed.promise);
      const recording = manager.ask(
        { type: 'voice', pcm: 'AAA=', authorizedUse: true },
        undefined,
        original,
      );
      const rejected = expect(recording).rejects.toThrow('The session changed');
      await manager.execute({ type: 'end' });
      const replacement = await manager.execute({ type: 'create' });
      delayed.resolve({ type: 'ask.transcript', text: 'Old session question' });
      await rejected;
      expect(manager.status).toMatchObject({ phase: 'ready', session: replacement.session });
    } finally {
      manager.dispose();
    }
  });

  it('ignores an old pause failure after a replacement session is ready', async () => {
    const manager = new SessionManager(false, vi.fn());
    try {
      await manager.execute({ type: 'create' });
      const delayed = Promise.withResolvers<never>();
      transport.request.mockReturnValueOnce(delayed.promise);
      const pause = manager.execute({ type: 'control', action: { type: 'pause' } });
      const rejected = expect(pause).rejects.toThrow('Old connection closed');
      await manager.execute({ type: 'end' });
      const replacement = await manager.execute({ type: 'create' });
      delayed.reject(new Error('Old connection closed'));
      await rejected;
      expect(manager.status).toMatchObject({ phase: 'ready', session: replacement.session });
    } finally {
      manager.dispose();
    }
  });

  it('applies the default profile before completing session setup', async () => {
    const manager = new SessionManager(false, vi.fn());
    try {
      const profileId = crypto.randomUUID();
      const credential = 'a'.repeat(64);
      await expect(
        manager.execute({ type: 'create', knowledge: { profileId, credential } }),
      ).resolves.toMatchObject({ phase: 'ready' });
      expect(transport.request).toHaveBeenCalledWith({
        type: 'knowledge.select',
        credential,
        profileId,
      });
    } finally {
      manager.dispose();
    }
  });

  it('does not publish a ready session after disconnecting during profile setup', async () => {
    const manager = new SessionManager(false, vi.fn());
    try {
      transport.request.mockImplementationOnce(async () => {
        transport.ready = false;
        transport.lost();
        throw new Error('Connection closed');
      });
      await expect(
        manager.execute({
          type: 'create',
          knowledge: { profileId: crypto.randomUUID(), credential: 'a'.repeat(64) },
        }),
      ).resolves.toMatchObject({ phase: 'idle', outcome: 'failed', pairingCode: null });
      expect(transport.end).toHaveBeenCalledOnce();
    } finally {
      manager.dispose();
    }
  });

  it('clears a failed handshake and allows a fresh session', async () => {
    const manager = new SessionManager(false, vi.fn());
    try {
      transport.connectionError = new Error('Connection closed');
      await expect(manager.execute({ type: 'create' })).resolves.toMatchObject({
        phase: 'idle',
        pairingCode: null,
        notice: expect.stringContaining('Could not connect'),
        outcome: 'failed',
      });
      expect(transport.end).toHaveBeenCalledOnce();
      transport.connectionError = null;
      await expect(manager.execute({ type: 'create' })).resolves.toMatchObject({ phase: 'ready' });
    } finally {
      manager.dispose();
    }
  });

  it('times out when the backend does not respond', async () => {
    vi.useFakeTimers();
    transport.create.mockImplementation(
      (signal: AbortSignal) =>
        new Promise((_resolve, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason)),
        ),
    );
    const manager = new SessionManager(false, vi.fn());
    try {
      const creating = manager.execute({ type: 'create' });
      await vi.advanceTimersByTimeAsync(5000);
      await expect(creating).resolves.toMatchObject({
        phase: 'idle',
        notice: expect.stringContaining('timed out'),
        outcome: 'failed',
      });
    } finally {
      manager.dispose();
      vi.useRealTimers();
    }
  });

  it('cancels creation, cleans up a late credential, and preserves the new session', async () => {
    const manager = new SessionManager(false, vi.fn());
    const late = Promise.withResolvers<ReturnType<typeof issued>>();
    const original = issued();
    transport.create.mockReturnValueOnce(late.promise);
    try {
      const creating = manager.execute({ type: 'create' });
      await expect(manager.execute({ type: 'create' })).rejects.toThrow('Another operation');
      expect(manager.status.phase).toBe('connecting');
      await expect(manager.execute({ type: 'end' })).resolves.toMatchObject({
        phase: 'idle',
        outcome: 'cancelled',
      });
      expect(transport.create.mock.calls[0]?.[0].aborted).toBe(true);
      await manager.execute({ type: 'create' });
      late.resolve(original);
      await creating;
      expect(transport.end).toHaveBeenCalledWith(original.token);
      expect(manager.status.phase).toBe('ready');
    } finally {
      manager.dispose();
    }
  });

  it('accepts a renewed pairing code after revoking the previous viewer', async () => {
    const manager = new SessionManager(false, vi.fn());
    try {
      const original = await manager.execute({ type: 'create' });
      transport.receive({
        version: PROTOCOL_VERSION,
        type: 'pairing.status',
        paired: true,
        mode: 'live',
      });
      transport.request.mockImplementationOnce(async () => {
        transport.receive({ version: PROTOCOL_VERSION, type: 'pairing.status', paired: false });
        return {
          type: 'pairing.issued',
          pairingCode: '654321',
          pairingExpiresAt: Date.now() + 60_000,
        };
      });
      await expect(manager.execute({ type: 'renew' })).resolves.toMatchObject({
        phase: 'ready',
        session: original.session,
        viewerPaired: false,
        pairingCode: '654321',
      });
    } finally {
      manager.dispose();
    }
  });

  it.each([
    ['requested', 'ended', 'Session ended.'],
    ['expired', 'expired', 'Session expired.'],
    ['disconnected', 'failed', 'Connection lost'],
    ['server_shutdown', 'failed', 'The backend stopped'],
  ] as const)('reflects server termination reason %s', async (reason, outcome, notice) => {
    const manager = new SessionManager(false, vi.fn());
    try {
      await manager.execute({ type: 'create' });
      transport.receive({ version: PROTOCOL_VERSION, type: 'session.ended', revision: 2, reason });
      expect(manager.status).toMatchObject({
        phase: 'idle',
        capture: 'idle',
        pairingCode: null,
        outcome,
        notice: expect.stringContaining(notice),
      });
    } finally {
      manager.dispose();
    }
  });

  it('returns to idle when both session termination requests fail', async () => {
    const changed = vi.fn();
    const manager = new SessionManager(false, changed);
    try {
      await manager.execute({ type: 'create' });
      transport.request.mockRejectedValueOnce(new Error('Socket lost'));
      transport.end.mockRejectedValueOnce(new Error('Backend unavailable'));
      const ending = manager.execute({ type: 'end' });
      expect(manager.status.phase).toBe('ending');
      await expect(ending).resolves.toMatchObject({
        phase: 'idle',
        pairingCode: null,
        notice: expect.stringContaining('could not confirm'),
        outcome: 'cleanup-unconfirmed',
      });
      await expect(manager.execute({ type: 'create' })).resolves.toMatchObject({ phase: 'ready' });
    } finally {
      manager.dispose();
    }
  });

  it('reflects a server-confirmed pause before any local capture has started', () => {
    const changed = vi.fn();
    const manager = new SessionManager(false, changed);
    expect(manager.status.capture).toBe('idle');

    transport.receive({
      type: 'capture.updated',
      version: PROTOCOL_VERSION,
      revision: 1,
      state: 'paused',
    });

    expect(manager.status.capture).toBe('paused');
    expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({ capture: 'paused' }));
  });

  it('does not start local capture from a server status event', () => {
    const changed = vi.fn();
    const manager = new SessionManager(false, changed);

    transport.receive({
      type: 'capture.updated',
      version: PROTOCOL_VERSION,
      revision: 1,
      state: 'active',
    });

    expect(manager.status.capture).toBe('idle');
    expect(changed).not.toHaveBeenCalled();
  });

  it.each([
    ['idle', 'idle'],
    ['paused', 'paused'],
    ['active', 'paused'],
  ] as const)(
    'restores a live %s snapshot as %s when the popup validates',
    async (state, capture) => {
      const manager = new SessionManager(false, vi.fn());
      transport.captureState = state;
      try {
        await manager.execute({ type: 'create' });
        await expect(manager.execute({ type: 'validate' })).resolves.toMatchObject({
          phase: 'ready',
          capture,
          pairingCode: '012345',
        });
        expect(transport.check).toHaveBeenCalledOnce();
      } finally {
        manager.dispose();
      }
    },
  );

  it('clears an invalid session discovered when the popup reopens', async () => {
    const manager = new SessionManager(false, vi.fn());
    try {
      await manager.execute({ type: 'create' });
      transport.check.mockRejectedValueOnce(new RealtimeRequestError('UNAUTHENTICATED'));
      await expect(manager.execute({ type: 'validate' })).resolves.toMatchObject({
        phase: 'idle',
        pairingCode: null,
        notice: 'Session expired or ended.',
      });
    } finally {
      manager.dispose();
    }
  });
});

describe('explicit capture operations', () => {
  async function setupCapture(
    changed: (status: SessionStatus) => void | Promise<boolean> = vi.fn(),
    confirmMeeting?: () => Promise<boolean>,
  ) {
    transport.captureState = 'idle';
    transport.connectionError = null;
    transport.request.mockReset().mockResolvedValue({ type: 'ack' });
    media.open.mockReset();
    media.frame.mockReset();
    const manager = new SessionManager(true, changed, undefined, confirmMeeting);
    await manager.execute({ type: 'create' });
    transport.receive({
      type: 'pairing.status',
      version: PROTOCOL_VERSION,
      paired: true,
      mode: 'manual',
    });
    await manager.execute({ type: 'prepare-capture', ...meeting, intentId: 'first' });
    return manager;
  }

  it.each(['badge', 'document'])('opens no media when the %s check fails', async (failure) => {
    const changed = async (status: SessionStatus) =>
      !(failure === 'badge' && status.capture === 'active');
    const manager = await setupCapture(changed, async () => failure !== 'document');
    try {
      await expect(
        manager.execute({ type: 'start', tabId: 1, intentId: 'first', streamId: 'fixture' }),
      ).rejects.toThrow();
      expect(media.open).not.toHaveBeenCalled();
      expect(manager.status.capture).toBe('paused');
    } finally {
      manager.dispose();
    }
  });

  it('keeps authorized audio capture active when a segment is rejected or expires', async () => {
    const manager = await setupCapture();
    const mediaStart = vi
      .spyOn(CaptureManager.prototype, 'start')
      .mockImplementationOnce(async (_id, submit) => {
        const chunk = {
          format: 'pcm_s16le',
          sampleRate: 16000,
          channels: 1,
          sequence: 0,
          data: 'AAA=',
        } as const;
        await submit(chunk);
        await submit({ ...chunk, sequence: 1 });
      });
    try {
      transport.request
        .mockResolvedValueOnce({ type: 'ack' })
        .mockRejectedValueOnce(new Error('BACKPRESSURE'))
        .mockResolvedValueOnce({ type: 'ack' });
      await expect(
        manager.execute({ type: 'start', tabId: 1, intentId: 'first', streamId: 'fixture' }),
      ).resolves.toMatchObject({
        capture: 'active',
        notice: expect.stringContaining('skipped an audio segment'),
      });
      expect(
        transport.request.mock.calls.filter(([event]) => event.type === 'input.audio'),
      ).toHaveLength(2);
      transport.receive({
        type: 'error',
        version: PROTOCOL_VERSION,
        error: { code: 'BACKPRESSURE', retryable: true },
      });
      expect(manager.status.capture).toBe('active');
      transport.receive({
        type: 'error',
        version: PROTOCOL_VERSION,
        source: 'remote_audio',
        error: { code: 'RATE_LIMITED', retryable: true },
      });
      expect(manager.status).toMatchObject({
        capture: 'active',
        notice: expect.stringContaining('Transcription missed'),
      });
      expect(transport.request).not.toHaveBeenCalledWith({
        type: 'capture.state',
        state: 'paused',
      });
    } finally {
      manager.dispose();
      mediaStart.mockRestore();
    }
  });

  it.each([{ type: 'pause' }, { type: 'end' }, { type: 'tab-gone', tabId: 1 }] as const)(
    'rejects a delayed preflight after $type',
    async (stop) => {
      const manager = await setupCapture();
      try {
        await manager.execute(stop);
        await expect(
          manager.execute({ type: 'start', tabId: 1, intentId: 'first', streamId: 'fixture' }),
        ).rejects.toThrow('Capture unavailable');
        expect(transport.request).not.toHaveBeenCalledWith({
          type: 'capture.state',
          state: 'active',
        });
        expect(media.open).not.toHaveBeenCalled();
      } finally {
        manager.dispose();
      }
    },
  );

  it('stops tracks when opening audio resolves after pause and requires a fresh intent', async () => {
    const manager = await setupCapture();
    try {
      const stream = Promise.withResolvers<MediaStream>();
      const stopTrack = vi.fn();
      media.open.mockReturnValueOnce(stream.promise);
      const start = manager.execute({
        type: 'start',
        tabId: 1,
        intentId: 'first',
        streamId: 'fixture',
      });
      const cancelled = expect(start).rejects.toThrow('Audio unavailable');
      await vi.waitFor(() => expect(media.open).toHaveBeenCalledOnce());
      await manager.execute({ type: 'pause' });
      stream.resolve({ getTracks: () => [{ stop: stopTrack }] } as unknown as MediaStream);
      await cancelled;
      expect(stopTrack).toHaveBeenCalledOnce();
      expect(transport.request).not.toHaveBeenCalledWith(
        expect.objectContaining({ type: 'input.audio' }),
      );
      await expect(
        manager.execute({ type: 'caption', tabId: 1, intentId: 'first', text: 'Stale fixture' }),
      ).rejects.toThrow('Capture unavailable');
      transport.receive({
        type: 'pairing.status',
        version: PROTOCOL_VERSION,
        paired: true,
        mode: 'manual',
      });
      await manager.execute({ type: 'prepare-capture', ...meeting, intentId: 'second' });
      await manager.execute({ type: 'caption', tabId: 1, intentId: 'second', text: 'New fixture' });
      expect(transport.request).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'input.caption', text: 'New fixture' }),
      );
    } finally {
      manager.dispose();
    }
  });

  it('discards a frame that finishes after the capture socket disconnects', async () => {
    const manager = await setupCapture();
    try {
      const frame = Promise.withResolvers<{ mimeType: string; data: string }>();
      media.frame.mockReturnValueOnce(frame.promise);
      const share = manager.execute({
        type: 'frame',
        tabId: 1,
        intentId: 'first',
        streamId: 'fixture',
      });
      const cancelled = expect(share).rejects.toThrow('Capture stopped');
      await vi.waitFor(() => expect(media.frame).toHaveBeenCalledOnce());
      transport.lost();
      expect(media.frame.mock.calls[0]?.[1].aborted).toBe(true);
      frame.resolve({ mimeType: 'image/jpeg', data: 'AAAA' });
      await cancelled;
      expect(manager.status.phase).toBe('idle');
      expect(transport.request).not.toHaveBeenCalledWith(
        expect.objectContaining({ type: 'input.frame' }),
      );
    } finally {
      manager.dispose();
    }
  });

  it('pauses audio after a non-retryable usage limit instead of continuing transcription', async () => {
    const manager = await setupCapture();
    try {
      const stream = Promise.withResolvers<MediaStream>();
      media.open.mockReturnValueOnce(stream.promise);
      const start = manager.execute({
        type: 'start',
        tabId: 1,
        intentId: 'first',
        streamId: 'fixture',
      });
      const cancelled = expect(start).rejects.toThrow();
      await vi.waitFor(() => expect(manager.status.capture).toBe('active'));
      transport.receive({
        type: 'error',
        version: PROTOCOL_VERSION,
        source: 'remote_audio',
        error: { code: 'USAGE_LIMIT', retryable: false },
      });
      stream.reject(new Error('Cancelled'));
      await cancelled;
      expect(manager.status).toMatchObject({
        capture: 'paused',
        notice: expect.stringContaining('personal usage limit'),
      });
    } finally {
      manager.dispose();
    }
  });

  it.each([
    ['RATE_LIMITED', 'a request limit was reached'],
    ['PROVIDER_UNAVAILABLE', 'the media provider is unavailable'],
  ] as const)('shows the reason when capture fails with %s', async (code, notice) => {
    const manager = await setupCapture();
    try {
      // The activation completes before the producer reports a provider failure.
      const stream = Promise.withResolvers<MediaStream>();
      media.open.mockReturnValueOnce(stream.promise);
      const start = manager.execute({
        type: 'start',
        tabId: 1,
        intentId: 'first',
        streamId: 'fixture',
      });
      const cancelled = expect(start).rejects.toThrow();
      await vi.waitFor(() => expect(manager.status.capture).toBe('active'));
      transport.receive({
        type: 'error',
        version: PROTOCOL_VERSION,
        error: { code, retryable: true },
      });
      stream.reject(new Error('Cancelled'));
      await cancelled;
      expect(manager.status).toMatchObject({
        capture: 'paused',
        notice: expect.stringContaining(notice),
      });
    } finally {
      manager.dispose();
    }
  });

  it('stops a pending native stream when the server withdraws input authorization', async () => {
    const manager = new SessionManager(true, vi.fn(), undefined, async () => true, {
      render: async () => true,
      openCompanion: async () => true,
      mask: async () => undefined,
    });
    const stream = Promise.withResolvers<MediaStream>();
    const stop = vi.fn();
    media.open.mockReset().mockReturnValueOnce(stream.promise);
    try {
      await manager.execute({ type: 'create' });
      transport.receive({
        type: 'pairing.status',
        version: PROTOCOL_VERSION,
        paired: true,
        mode: 'live',
      });
      const controls = {
        revision: 1,
        view: 'companion',
        audio: 'authorization',
        vision: 'off',
        profileAttached: false,
      } as const;
      transport.receive({ type: 'live.controls', version: PROTOCOL_VERSION, controls });
      await manager.execute({ type: 'prepare-live', meeting, intentId: 'first', input: 'audio' });
      const start = manager.execute({
        type: 'start-live',
        meeting,
        intentId: 'first',
        streamId: 'late',
      });
      const cancelled = expect(start).rejects.toThrow('Capture cancelled');
      transport.receive({
        type: 'live.controls',
        version: PROTOCOL_VERSION,
        controls: { ...controls, revision: 2, audio: 'unavailable' },
      });
      stream.resolve({ getTracks: () => [{ stop }] } as unknown as MediaStream);
      await cancelled;
      expect(stop).toHaveBeenCalledOnce();
      expect(manager.status.capture).not.toBe('active');
    } finally {
      manager.dispose();
    }
  });

  it('stops a native stream returned after the session has ended', async () => {
    const manager = new SessionManager(true, vi.fn(), undefined, async () => true, {
      render: async () => true,
      openCompanion: async () => true,
      mask: async () => undefined,
    });
    const stream = Promise.withResolvers<MediaStream>();
    const stop = vi.fn();
    media.open.mockReset().mockReturnValueOnce(stream.promise);
    try {
      await manager.execute({ type: 'create' });
      transport.receive({
        type: 'pairing.status',
        version: PROTOCOL_VERSION,
        paired: true,
        mode: 'live',
      });
      transport.receive({
        type: 'live.controls',
        version: PROTOCOL_VERSION,
        controls: {
          revision: 0,
          view: 'companion',
          audio: 'authorization',
          vision: 'off',
          profileAttached: false,
        },
      });
      await manager.execute({ type: 'prepare-live', meeting, intentId: 'first', input: 'audio' });
      const start = manager.execute({
        type: 'start-live',
        meeting,
        intentId: 'first',
        streamId: 'late',
      });
      const cancelled = expect(start).rejects.toThrow('Capture cancelled');
      expect(media.open).toHaveBeenCalledOnce();
      await manager.execute({ type: 'end' });
      await manager.execute({ type: 'create' });
      stream.resolve({ getTracks: () => [{ stop }] } as unknown as MediaStream);
      await cancelled;
      expect(stop).toHaveBeenCalledOnce();
      expect(manager.status).toMatchObject({ phase: 'ready', capture: 'idle' });
    } finally {
      manager.dispose();
    }
  });

  it('invalidates a pending capture intent at local expiry', async () => {
    vi.useFakeTimers();
    const manager = await setupCapture();
    try {
      await vi.advanceTimersByTimeAsync(120_000);
      expect(manager.status).toMatchObject({ phase: 'idle', notice: 'Session expired.' });
      await expect(
        manager.execute({ type: 'start', tabId: 1, intentId: 'first', streamId: 'fixture' }),
      ).rejects.toThrow('Capture unavailable');
      expect(media.open).not.toHaveBeenCalled();
    } finally {
      manager.dispose();
      vi.useRealTimers();
    }
  });
});
