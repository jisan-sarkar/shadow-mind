import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { API_PATHS, PROTOCOL_VERSION, serverEventSchema } from '@shadow-mind/shared';
import type { ClientEvent, ServerEvent } from '@shadow-mind/shared';
import WebSocket from 'ws';

type Command<T = ClientEvent> = T extends ClientEvent ? Omit<T, 'version' | 'requestId'> : never;

export class RuntimeClient {
  readonly socket: WebSocket;
  private constructor(socket: WebSocket) {
    this.socket = socket;
  }

  static async open(base: string, origin = base): Promise<RuntimeClient> {
    const url = new URL(API_PATHS.websocket, base);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(url, { origin, handshakeTimeout: 5000 });
    await once(socket, 'open');
    socket.on('error', () => {});
    return new RuntimeClient(socket);
  }

  waitFor(matches: (event: ServerEvent) => boolean, signal = AbortSignal.timeout(5000)) {
    return new Promise<ServerEvent>((resolve, reject) => {
      const cleanup = () => {
        this.socket.off('message', onMessage);
        this.socket.off('close', onClose);
        signal.removeEventListener('abort', onAbort);
      };
      const onMessage = (raw: Buffer) => {
        const event = serverEventSchema.parse(JSON.parse(raw.toString()));
        if (!matches(event)) return;
        cleanup();
        resolve(event);
      };
      const onClose = () => {
        cleanup();
        reject(new Error('Socket closed before the expected event'));
      };
      const onAbort = () => {
        cleanup();
        reject(signal.reason);
      };
      this.socket.on('message', onMessage);
      this.socket.on('close', onClose);
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  request(command: Command): Promise<ServerEvent> {
    const requestId = randomUUID();
    const reply = this.waitFor((event) => 'requestId' in event && event.requestId === requestId);
    this.socket.send(JSON.stringify({ ...command, version: PROTOCOL_VERSION, requestId }));
    return reply;
  }
}
