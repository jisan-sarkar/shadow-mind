import type { CaptureState, ServerEvent } from '@shadow-mind/shared';
import { describe, expect, it, vi } from 'vitest';
import { SessionManager } from '../session/session-manager';

const transport = vi.hoisted(() => ({
  receive: vi.fn<(event: ServerEvent) => void>(),
  lost: vi.fn<() => void>(),
  captureState: 'idle' as CaptureState,
  request: vi.fn(),
  connectionError: null as Error | null,
}));
const media = vi.hoisted(() => ({ open: vi.fn(), frame: vi.fn() }));
vi.mock('../capture/tab-capture', async (original) => ({
  ...(await original<typeof import('../capture/tab-capture')>()),
  openTabStream: media.open,
}));
vi.mock('../capture/frame-capture', () => ({ captureFrame: media.frame }));
vi.mock('../lib/api', () => ({
  createSession: async () => ({
    token: 'fixture-token',
    pairingCode: 'FIXTURE2',
    pairingExpiresAt: Date.now() + 60_000,
    expiresAt: Date.now() + 60_000,
  }),
}));
vi.mock('../lib/websocket', () => ({
  RealtimeClient: class {
    ready = true;
    request = transport.request;

    constructor(receive: (event: ServerEvent) => void, lost: () => void) {
      transport.receive.mockImplementation(receive);
      transport.lost.mockImplementation(lost);
    }

    async connect() {
      if (transport.connectionError) throw transport.connectionError;
      transport.receive({
        type: 'auth.ok',
        version: 1,
        requestId: crypto.randomUUID(),
        role: 'capture',
        snapshot: {
          sessionId: crypto.randomUUID(),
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
  it('reflects a server-confirmed pause before any local capture has started', () => {
    const changed = vi.fn();
    const manager = new SessionManager(false, changed);
    expect(manager.status.capture).toBe('idle');

    transport.receive({ type: 'capture.updated', version: 1, revision: 1, state: 'paused' });

    expect(manager.status.capture).toBe('paused');
    expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({ capture: 'paused' }));
  });

  it('does not start local capture from a server status event', () => {
    const changed = vi.fn();
    const manager = new SessionManager(false, changed);

    transport.receive({ type: 'capture.updated', version: 1, revision: 1, state: 'active' });

    expect(manager.status.capture).toBe('idle');
    expect(changed).not.toHaveBeenCalled();
  });

  it.each([
    ['idle', 'idle'],
    ['paused', 'paused'],
    ['active', 'paused'],
  ] as const)('restores a %s snapshot as %s after reconnect', async (state, capture) => {
    const manager = new SessionManager(false, vi.fn());
    transport.captureState = 'idle';
    try {
      await manager.execute({ type: 'create', tabId: 1 });
      transport.lost();
      expect(manager.status.phase).toBe('disconnected');

      transport.captureState = state;
      await expect(manager.execute({ type: 'reconnect' })).resolves.toMatchObject({
        phase: 'ready',
        capture,
      });
    } finally {
      manager.dispose();
    }
  });
});

describe('explicit capture operations', () => {
  async function setupCapture() {
    transport.captureState = 'idle';
    transport.connectionError = null;
    transport.request.mockReset().mockResolvedValue({ type: 'ack' });
    media.open.mockReset();
    media.frame.mockReset();
    const manager = new SessionManager(true, vi.fn());
    await manager.execute({ type: 'create', tabId: 1 });
    await manager.execute({ type: 'prepare-capture', intentId: 'first' });
    return manager;
  }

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
      await manager.execute({ type: 'prepare-capture', intentId: 'second' });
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
      await manager.execute({ type: 'reconnect' });
      expect(transport.request).not.toHaveBeenCalledWith(
        expect.objectContaining({ type: 'input.frame' }),
      );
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
      transport.receive({ type: 'error', version: 1, error: { code, retryable: true } });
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

  it('clears a revoked reconnect credential and allows a new authorized session', async () => {
    const manager = await setupCapture();
    try {
      transport.lost();
      transport.connectionError = new Error('UNAUTHENTICATED');
      await expect(manager.execute({ type: 'reconnect' })).rejects.toThrow();
      expect(manager.status).toMatchObject({
        phase: 'idle',
        pairingCode: null,
        notice: expect.stringContaining('Create a new authorized session'),
      });
      transport.connectionError = null;
      await expect(manager.execute({ type: 'create', tabId: 1 })).resolves.toMatchObject({
        phase: 'ready',
      });
    } finally {
      manager.dispose();
    }
  });

  it('invalidates a pending capture intent at local expiry', async () => {
    vi.useFakeTimers();
    const manager = await setupCapture();
    try {
      await vi.advanceTimersByTimeAsync(60_000);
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
