import { RealtimeRequestError } from './realtime-error';
import { LIMITS, PROTOCOL_VERSION, decodeServerEvent, withinWireLimit } from '@shadow-mind/shared';
import type { ClientEvent, ServerEvent } from '@shadow-mind/shared';
import { SOCKET_URL } from './api';

type Command = ClientEvent extends infer E
  ? E extends ClientEvent
    ? Omit<E, 'version' | 'requestId'>
    : never
  : never;
type Pending = {
  expected: ServerEvent['type'];
  resolve: (event: ServerEvent) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

const directReplies: Partial<Record<Command['type'], ServerEvent['type']>> = {
  auth: 'auth.ok',
  ping: 'pong',
  'session.sync': 'session.snapshot',
  'pairing.watch': 'pairing.status',
  'pairing.renew': 'pairing.issued',
  'live.overlay': 'live.snapshot',
  'live.sync': 'live.snapshot',
  'live.handoff': 'live.handoff',
};

export class RealtimeClient {
  #socket: WebSocket | null = null;
  #pending = new Map<string, Pending>();
  #heartbeat: ReturnType<typeof setInterval> | undefined;
  #authenticated = false;
  #ping: Promise<void> | undefined;
  constructor(
    private readonly receive: (event: ServerEvent) => void,
    private readonly lost: () => void,
  ) {}
  get ready() {
    return this.#authenticated && this.#socket?.readyState === WebSocket.OPEN;
  }

  async connect(token: string, sessionId: string): Promise<void> {
    this.close();
    const socket = new WebSocket(SOCKET_URL);
    this.#socket = socket;
    socket.onmessage = (message) => {
      if (this.#socket !== socket || typeof message.data !== 'string') {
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
          else if (event.type === pending.expected) pending.resolve(event);
          else {
            pending.reject(new Error('Unexpected server reply'));
            socket.close();
          }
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
        const authenticated = this.#authenticated;
        this.close();
        if (authenticated) this.lost();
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
      if (
        auth.type !== 'auth.ok' ||
        auth.role !== 'capture' ||
        auth.snapshot.sessionId !== sessionId ||
        this.#socket !== socket ||
        socket.readyState !== WebSocket.OPEN
      )
        throw new Error('Authentication failed');
      if (auth.snapshot.expiresAt <= Date.now()) throw new Error('UNAUTHENTICATED');
      this.#authenticated = true;
      this.receive(auth);
      this.#heartbeat = setInterval(() => {
        void this.check().catch(() => {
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

  check(): Promise<void> {
    if (!this.#ping) {
      const ping = this.request({ type: 'ping' }).then(() => {});
      this.#ping = ping;
      const clear = () => {
        if (this.#ping === ping) this.#ping = undefined;
      };
      void ping.then(clear, clear);
    }
    return this.#ping;
  }

  request(command: Command): Promise<ServerEvent> {
    const socket = this.#socket;
    if (
      !socket ||
      socket.readyState !== WebSocket.OPEN ||
      (command.type !== 'auth' && !this.ready) ||
      (command.type !== 'ping' &&
        command.type !== 'session.end' &&
        (this.#pending.size >= 8 || socket.bufferedAmount > 128 * 1024))
    )
      return Promise.reject(new Error('Connection unavailable'));
    const requestId = crypto.randomUUID();
    const message = JSON.stringify({ ...command, version: PROTOCOL_VERSION, requestId });
    if (!withinWireLimit(message)) return Promise.reject(new Error('Message too large'));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => {
          this.#pending.delete(requestId);
          reject(new Error('Request timed out'));
        },
        command.type === 'live.enable' ||
          command.type === 'input.analyze' ||
          command.type === 'ask.action' ||
          (command.type === 'capture.state' && command.state === 'active') ||
          (command.type === 'vision.set' && command.activation)
          ? command.type === 'ask.action'
            ? 32_000
            : LIMITS.aiActivationTimeoutMs
          : LIMITS.authTimeoutMs,
      );
      this.#pending.set(requestId, {
        expected:
          command.type === 'ask.action' && command.action.type === 'voice'
            ? 'ask.transcript'
            : command.type === 'live.overlay' && !command.ready
              ? 'ack'
              : (directReplies[command.type] ?? 'ack'),
        resolve,
        reject,
        timer,
      });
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
    this.#ping = undefined;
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
