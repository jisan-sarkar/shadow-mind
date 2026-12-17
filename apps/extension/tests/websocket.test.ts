import { PROTOCOL_VERSION } from '@shadow-mind/shared';
import { afterEach, expect, it, vi } from 'vitest';
import { RealtimeClient } from '../lib/websocket';

class Socket extends EventTarget {
  static OPEN = 1;
  static CLOSING = 2;
  static current: Socket;
  readyState = Socket.OPEN;
  bufferedAmount = 0;
  onmessage?: (event: MessageEvent) => void;
  onclose?: () => void;
  readonly send = vi.fn<(message: string) => void>();

  constructor() {
    super();
    Socket.current = this;
    queueMicrotask(() => this.dispatchEvent(new Event('open')));
  }

  reply(type: string, fields: Record<string, unknown> = {}) {
    const message = this.send.mock.lastCall?.[0];
    if (!message) throw new Error('No request was sent');
    this.onmessage?.(
      new MessageEvent('message', {
        data: JSON.stringify({
          version: PROTOCOL_VERSION,
          requestId: JSON.parse(message).requestId,
          type,
          ...fields,
        }),
      }),
    );
  }

  close() {
    this.readyState = Socket.CLOSING;
    this.dispatchEvent(new Event('close'));
    this.onclose?.();
  }
}

afterEach(() => vi.unstubAllGlobals());

it('clears failed sends and requires the matching reply before confirming cleanup', async () => {
  vi.stubGlobal('WebSocket', Socket);
  const lost = vi.fn();
  const client = new RealtimeClient(vi.fn(), lost);
  try {
    const sessionId = crypto.randomUUID();
    const connecting = client.connect('A'.repeat(43), sessionId);
    const socket = Socket.current;
    await vi.waitFor(() => expect(socket.send).toHaveBeenCalledOnce());
    socket.reply('auth.ok', {
      role: 'capture',
      snapshot: {
        sessionId,
        expiresAt: Date.now() + 60_000,
        revision: 0,
        captureState: 'idle',
        transcripts: [],
        answers: [],
      },
    });
    await connecting;
    for (let attempt = 0; attempt < 9; attempt++) {
      socket.send.mockImplementationOnce(() => {
        throw new Error('Synthetic send failure');
      });
      await expect(client.request({ type: 'ping' })).rejects.toThrow('Send failed');
    }
    const ending = client.request({ type: 'session.end' });
    socket.reply('pong');
    await expect(ending).rejects.toThrow('Unexpected server reply');
    expect(client.ready).toBe(false);
    expect(lost).toHaveBeenCalledOnce();
  } finally {
    client.close();
  }
});

it.each(['wrong-session', 'viewer-role', 'expired'] as const)(
  'rejects an authentication reply with %s before publishing it',
  async (failure) => {
    vi.stubGlobal('WebSocket', Socket);
    const receive = vi.fn();
    const client = new RealtimeClient(receive, vi.fn());
    const sessionId = crypto.randomUUID();
    try {
      const connecting = client.connect('A'.repeat(43), sessionId);
      const rejected = expect(connecting).rejects.toThrow(
        failure === 'expired' ? 'UNAUTHENTICATED' : 'Authentication failed',
      );
      const socket = Socket.current;
      await vi.waitFor(() => expect(socket.send).toHaveBeenCalledOnce());
      socket.reply('auth.ok', {
        role: failure === 'viewer-role' ? 'viewer' : 'capture',
        snapshot: {
          sessionId: failure === 'wrong-session' ? crypto.randomUUID() : sessionId,
          expiresAt: Date.now() + (failure === 'expired' ? -1000 : 60_000),
          revision: 0,
          captureState: 'idle',
          transcripts: [],
          answers: [],
        },
      });
      await rejected;
      expect(client.ready).toBe(false);
      expect(receive).not.toHaveBeenCalled();
    } finally {
      client.close();
    }
  },
);
