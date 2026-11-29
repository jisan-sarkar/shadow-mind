import type { CaptureState, ServerEvent } from '@shadow-mind/shared';
import { describe, expect, it, vi } from 'vitest';
import { SessionManager } from '../session/session-manager';

const transport = vi.hoisted(() => ({
  receive: vi.fn<(event: ServerEvent) => void>(),
  lost: vi.fn<() => void>(),
  captureState: 'idle' as CaptureState,
}));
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
    constructor(receive: (event: ServerEvent) => void, lost: () => void) {
      transport.receive.mockImplementation(receive);
      transport.lost.mockImplementation(lost);
    }

    async connect() {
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
