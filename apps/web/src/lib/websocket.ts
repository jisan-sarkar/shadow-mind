import {
  API_PATHS,
  LIMITS,
  PROTOCOL_VERSION,
  decodeServerEvent,
  askFailure,
  providerIssueMessage,
} from '@shadow-mind/shared';
import type { ClientEvent, ServerEvent } from '@shadow-mind/shared';

type Strip<T> = T extends ClientEvent ? Omit<T, 'version' | 'requestId'> : never;
export type ViewerCommand = Strip<
  Extract<
    ClientEvent,
    {
      type:
        | 'ping'
        | 'session.sync'
        | 'session.end'
        | 'live.sync'
        | 'live.controls'
        | 'profile.set'
        | 'ask.action';
    }
  >
>;
type Command = ViewerCommand | Strip<Extract<ClientEvent, { type: 'auth' }>>;
type Pending = {
  expected: ServerEvent['type'];
  resolve: (event: ServerEvent) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

export class RealtimeClient {
  #socket: WebSocket | null = null;
  #pending = new Map<string, Pending>();
  #heartbeat: ReturnType<typeof setInterval> | undefined;
  #authenticated = false;
  constructor(
    private readonly receive: (event: ServerEvent) => void,
    private readonly lost: () => void,
  ) {}
  get ready(): boolean {
    return this.#authenticated && this.#socket?.readyState === WebSocket.OPEN;
  }

  async connect(token: string): Promise<Extract<ServerEvent, { type: 'auth.ok' }>> {
    this.close();
    const url = new URL(API_PATHS.websocket, location.href);
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    if (url.protocol === 'ws:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
      throw new Error('A secure connection is required.');
    const socket = new WebSocket(url);
    this.#socket = socket;
    socket.onmessage = (message) => {
      if (this.#socket !== socket) return;
      if (
        typeof message.data !== 'string' ||
        new TextEncoder().encode(message.data).length > LIMITS.maxWireBytes
      ) {
        socket.close();
        return;
      }
      const result = decodeServerEvent(message.data);
      if (!result.ok) {
        socket.close();
        return;
      }
      const event = result.value;
      if ('requestId' in event && event.requestId) {
        const pending = this.#pending.get(event.requestId);
        if (!pending) return; // Expired or unsolicited direct reply.
        this.#pending.delete(event.requestId);
        clearTimeout(pending.timer);
        if (event.type === 'error')
          pending.reject(
            new Error(
              event.error.providerIssue
                ? providerIssueMessage[event.error.providerIssue]
                : event.error.code,
            ),
          );
        else if (event.type === pending.expected) pending.resolve(event);
        else {
          pending.reject(new Error('Unexpected server reply'));
          socket.close();
        }
        return;
      }
      if (!this.#authenticated) {
        socket.close();
        return;
      }
      this.receive(event);
    };
    socket.onclose = () => {
      if (this.#socket === socket) {
        this.close();
        this.lost();
      }
    };
    socket.onerror = () => socket.close();
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error('Connection timed out'));
          socket.close();
        }, LIMITS.authTimeoutMs);
        socket.addEventListener(
          'open',
          () => {
            clearTimeout(timer);
            resolve();
          },
          { once: true },
        );
        socket.addEventListener(
          'close',
          () => {
            clearTimeout(timer);
            reject(new Error('Connection closed'));
          },
          { once: true },
        );
      });
      if (this.#socket !== socket) throw new Error('Connection superseded');
      const auth = await this.#request({ type: 'auth', token }, 'auth.ok');
      if (auth.type !== 'auth.ok' || auth.role !== 'viewer' || this.#socket !== socket)
        throw new Error('Authentication failed');
      this.#authenticated = true;
      this.#heartbeat = setInterval(() => {
        void this.request({ type: 'ping' }).catch(() => {
          if (this.#socket === socket) {
            this.close();
            this.lost();
          }
        });
      }, LIMITS.heartbeatIntervalMs);
      return auth;
    } catch (error) {
      if (this.#socket === socket) this.close();
      throw error;
    }
  }
  request(command: ViewerCommand): Promise<ServerEvent> {
    return this.#request(
      command,
      command.type === 'ping'
        ? 'pong'
        : command.type === 'session.sync'
          ? 'session.snapshot'
          : command.type === 'ask.action' && command.action.type === 'voice'
            ? 'ask.transcript'
            : command.type === 'live.sync'
              ? 'live.snapshot'
              : 'ack',
    );
  }
  #request(command: Command, expected: ServerEvent['type']): Promise<ServerEvent> {
    const socket = this.#socket;
    if (
      !socket ||
      socket.readyState !== WebSocket.OPEN ||
      (command.type !== 'auth' && !this.ready) ||
      this.#pending.size >= 8 ||
      socket.bufferedAmount > 128 * 1024
    )
      return Promise.reject(new Error('Connection unavailable'));
    const requestId = crypto.randomUUID();
    const message = JSON.stringify({ ...command, version: PROTOCOL_VERSION, requestId });
    if (new TextEncoder().encode(message).length > LIMITS.maxWireBytes)
      return Promise.reject(new Error(askFailure('PAYLOAD_TOO_LARGE')));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => {
          this.#pending.delete(requestId);
          reject(new Error('Request timed out'));
        },
        command.type === 'ask.action' ? 32_000 : LIMITS.authTimeoutMs,
      );
      this.#pending.set(requestId, { expected, resolve, reject, timer });
      try {
        socket.send(message);
      } catch {
        clearTimeout(timer);
        this.#pending.delete(requestId);
        reject(new Error('Send failed'));
      }
    });
  }
  close(): void {
    this.#authenticated = false;
    if (this.#heartbeat !== undefined) clearInterval(this.#heartbeat);
    this.#heartbeat = undefined;
    const socket = this.#socket;
    this.#socket = null;
    for (const pending of this.#pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error('Connection closed'));
    }
    this.#pending.clear();
    if (socket && socket.readyState < WebSocket.CLOSING) socket.close();
  }
}
