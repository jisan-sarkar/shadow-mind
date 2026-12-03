import { RealtimeRequestError } from './realtime-error';
import { LIMITS, PROTOCOL_VERSION, decodeServerEvent } from '@shadow-mind/shared';
import type { ClientEvent, ServerEvent } from '@shadow-mind/shared';
import { SOCKET_URL } from './api';

type Command = ClientEvent extends infer E
  ? E extends ClientEvent
    ? Omit<E, 'version' | 'requestId'>
    : never
  : never;
type Pending = {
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
  get ready() {
    return this.#authenticated && this.#socket?.readyState === WebSocket.OPEN;
  }

  async connect(token: string): Promise<void> {
    this.close();
    const socket = new WebSocket(SOCKET_URL);
    this.#socket = socket;
    socket.onmessage = (message) => {
      if (
        this.#socket !== socket ||
        typeof message.data !== 'string' ||
        new TextEncoder().encode(message.data).length > LIMITS.maxWireBytes
      ) {
        socket.close();
        return;
      }
      const parsed = decodeServerEvent(message.data);
      if (!parsed.ok) {
        socket.close();
        return;
      }
      const event = parsed.value;
      if ('requestId' in event && event.requestId) {
        const pending = this.#pending.get(event.requestId);
        if (pending) {
          this.#pending.delete(event.requestId);
          clearTimeout(pending.timer);
          if (event.type === 'error')
            pending.reject(new RealtimeRequestError(event.error.code, event.error.providerIssue));
          else pending.resolve(event);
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
        const timeout = setTimeout(() => {
          reject(new Error('Connection timed out'));
          socket.close();
        }, LIMITS.authTimeoutMs);
        socket.addEventListener(
          'open',
          () => {
            clearTimeout(timeout);
            resolve();
          },
          { once: true },
        );
        socket.addEventListener(
          'close',
          () => {
            clearTimeout(timeout);
            reject(new Error('Connection closed'));
          },
          { once: true },
        );
      });
      if (this.#socket !== socket) throw new Error('Connection superseded');
      const auth = await this.request({ type: 'auth', token });
      if (auth.type !== 'auth.ok' || auth.role !== 'capture' || this.#socket !== socket)
        throw new Error('Authentication failed');
      this.#authenticated = true;
      this.receive(auth);
      this.#heartbeat = setInterval(() => {
        void this.request({ type: 'ping' })
          .then((event) => {
            if (event.type !== 'pong') throw new Error('Heartbeat failed');
          })
          .catch(() => {
            if (this.#socket === socket) {
              this.close();
              this.lost();
            }
          });
      }, LIMITS.heartbeatIntervalMs);
    } catch (error) {
      if (this.#socket === socket) this.close();
      throw error;
    }
  }

  request(command: Command): Promise<ServerEvent> {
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
      return Promise.reject(new Error('Message too large'));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => {
          this.#pending.delete(requestId);
          reject(new Error('Request timed out'));
        },
        command.type === 'live.enable' ||
          (command.type === 'capture.state' && command.state === 'active') ||
          (command.type === 'vision.set' && command.activation)
          ? LIMITS.aiActivationTimeoutMs
          : LIMITS.authTimeoutMs,
      );
      this.#pending.set(requestId, { resolve, reject, timer });
      try {
        socket.send(message);
      } catch {
        clearTimeout(timer);
        this.#pending.delete(requestId);
        reject(new Error('Send failed'));
      }
    });
  }

  // Media is never queued or replayed. The producer stops on failed acknowledgements.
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
