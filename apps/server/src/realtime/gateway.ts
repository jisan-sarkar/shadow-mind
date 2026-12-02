import websocket from '@fastify/websocket';
import {
  API_PATHS,
  LIMITS,
  PROTOCOL_VERSION,
  decodeClientEvent,
  isEventAllowed,
} from '@shadow-mind/shared';
import type {
  ClientEvent,
  CaptureSource,
  EndReason,
  ErrorCode,
  ServerEvent,
  SessionSnapshot,
  ViewerMode,
} from '@shadow-mind/shared';
import type { FastifyInstance } from 'fastify';
import type { RawData, WebSocket } from 'ws';
import { tokenDigest } from '../auth/tokens.js';
import { AppError, normalizeError } from '../lib/errors.js';
import { RequestLimiter } from '../sessions/session.routes.js';
import type { SessionService } from '../sessions/session.service.js';
import { CONNECTION_LIMITS, Connections, sendEvent } from './connections.js';
import type { Peer } from './connections.js';
import { InputPipeline } from '../inputs/input-pipeline.js';
import type { PipelineProviders } from '../inputs/input-pipeline.js';
import type { LiveMeasurement } from '../live/answers.js';

const version = PROTOCOL_VERSION;
const CLOSE_GRACE_MS = 1000;
const SWEEP_MS = 1000;

type SessionTransport = {
  revision: number;
  ownerLostAt: number | null;
  seen: Map<string, true>;
  source?: CaptureSource;
};

export class RealtimeGateway {
  readonly #connections = new Connections();
  readonly #viewers = new WeakMap<Peer, ViewerMode>();
  readonly #states = new Map<string, SessionTransport>();
  readonly #upgrades = new RequestLimiter(30, 240);
  readonly #pairingRenewals = new RequestLimiter(5, 30);
  #timer: ReturnType<typeof setInterval> | undefined;
  #stopping = false;

  readonly #inputs: InputPipeline;
  constructor(
    private readonly sessions: SessionService,
    private readonly origins: readonly string[],
    providers: PipelineProviders = { language: null, speech: null, media: false, vision: false },
    measureLive?: (measurement: LiveMeasurement) => void,
  ) {
    this.#inputs = new InputPipeline(
      sessions,
      providers,
      (id, event, viewerOnly) => {
        const state = this.#states.get(id);
        if (!state || this.#stopping) return;
        if ('revision' in event) state.revision = event.revision;
        if (viewerOnly) {
          const viewer = this.#connections.role(id, 'viewer');
          if (viewer) this.#send(viewer, event);
        } else this.#broadcast(id, event);
      },
      (id, live) => {
        const viewer = this.#connections.role(id, 'viewer');
        if (viewer && this.#viewers.get(viewer) === 'live')
          this.#send(viewer, { version, type: 'live.snapshot', live });
        const capture = this.#connections.role(id, 'capture');
        if (capture && !live.armed)
          this.#send(capture, { version, type: 'live.status', armed: false });
      },
      measureLive,
    );
  }

  viewerPaired(id: string): void {
    const capture = this.#connections.role(id, 'capture');
    if (capture?.watchesPairing) this.#send(capture, this.#pairingStatus(id));
  }

  #pairingStatus(id: string): Extract<ServerEvent, { type: 'pairing.status' }> {
    const viewer = this.#connections.role(id, 'viewer');
    const mode = viewer && this.#viewers.get(viewer);
    return {
      version,
      type: 'pairing.status',
      paired: this.sessions.hasViewer(id),
      ...(mode && { mode }),
    };
  }

  register(app: FastifyInstance): void {
    // Register the plugin before routes; register the WS route in a subsequent scope.
    app.register(websocket, {
      options: { maxPayload: LIMITS.maxWireBytes, perMessageDeflate: false },
      errorHandler: (_error, socket) => {
        socket.terminate();
      },
      preClose: (done) => {
        this.stop();
        // The plugin's custom preClose must close its own WebSocket server.
        app.websocketServer.close(done);
      },
    });
    app.register(async (scope) => {
      scope.get(
        API_PATHS.websocket,
        {
          websocket: true,
          preValidation: async (request) => {
            const origin = request.headers.origin;
            if (typeof origin !== 'string' || !this.origins.includes(origin)) {
              throw new AppError('FORBIDDEN');
            }
            if (
              this.#stopping ||
              this.#upgrades.take(request.ip) !== null ||
              !this.#connections.canOpen(request.ip)
            ) {
              throw new AppError('RATE_LIMITED');
            }
          },
        },
        (socket, request) => this.#open(socket, request.ip),
      );
    });
    app.addHook('onReady', async () => {
      this.#timer = setInterval(() => this.#sweep(), SWEEP_MS);
      this.#timer.unref();
    });
  }

  #open(socket: WebSocket, ip: string): void {
    if (this.#stopping || !this.#connections.canOpen(ip)) {
      socket.terminate();
      return;
    }
    const peer = this.#connections.open(socket, ip, Date.now());
    socket.on('error', () => this.#close(peer, 1011));
    socket.on('close', () => {
      this.#detach(peer);
      this.#connections.peers.delete(peer);
    });
    // Attach synchronously: no awaiting credentials before the listener exists.
    socket.on('message', (raw, binary) => {
      try {
        this.#receive(peer, raw, binary);
      } catch {
        this.#error(peer, 'INTERNAL_ERROR');
        this.#close(peer, 1011);
      }
    });
  }

  #receive(peer: Peer, data: RawData, binary: boolean): void {
    if (peer.closing || this.#stopping || peer.socket.readyState !== peer.socket.OPEN) return;
    const now = Date.now();
    const bytes = Array.isArray(data)
      ? Buffer.concat(data)
      : Buffer.isBuffer(data)
        ? data
        : Buffer.from(data);
    if (!this.#connections.take(peer, bytes.length, now)) {
      this.#error(peer, 'RATE_LIMITED');
      this.#close(peer, 1008);
      return;
    }
    if (binary || bytes.length > LIMITS.maxWireBytes) {
      this.#error(peer, binary ? 'INVALID_MESSAGE' : 'PAYLOAD_TOO_LARGE');
      this.#close(peer, binary ? 1003 : 1009);
      return;
    }
    const decoded = decodeClientEvent(bytes.toString('utf8'));
    if (!decoded.ok) {
      this.#error(peer, decoded.error);
      if (!peer.identity) this.#close(peer, 1008);
      return;
    }
    const event = decoded.value;
    try {
      if (!peer.identity) {
        if (event.type !== 'auth' || now - peer.openedAt >= LIMITS.authTimeoutMs) {
          throw new AppError('UNAUTHENTICATED');
        }
        this.#authenticate(peer, event, now);
      } else {
        if (event.type === 'auth') throw new AppError('INVALID_STATE');
        this.#dispatch(peer, event, now);
      }
    } catch (error) {
      const code = normalizeError(error).body.error.code;
      if (
        code === 'UNAUTHENTICATED' &&
        peer.identity &&
        this.sessions.captureStateById(peer.identity.sessionId) === null
      ) {
        // An input can discover expiry before the next sweep. End both roles together.
        this.#end(peer.identity.sessionId, 'expired');
        return;
      }
      this.#error(peer, code, event.requestId);
      if (!peer.identity || code === 'UNAUTHENTICATED' || code === 'INTERNAL_ERROR')
        this.#close(peer, 1008);
    }
  }

  #authenticate(peer: Peer, event: Extract<ClientEvent, { type: 'auth' }>, now: number): void {
    const digest = tokenDigest(event.token);
    if (digest === null) throw new AppError('UNAUTHENTICATED');
    const identity = this.sessions.authenticateDigest(digest);
    let state = this.#states.get(identity.sessionId);
    if (state?.ownerLostAt != null && now - state.ownerLostAt >= LIMITS.reconnectWindowMs) {
      this.#end(identity.sessionId, 'disconnected');
      throw new AppError('UNAUTHENTICATED');
    }
    // Reject duplicate live role connections, rather than let them take over.
    if (this.#connections.role(identity.sessionId, identity.role))
      throw new AppError('INVALID_STATE');
    const snapshot = this.sessions.snapshotById(identity.sessionId);
    if (!snapshot) throw new AppError('UNAUTHENTICATED');
    if (!state) {
      state = { revision: snapshot.revision, ownerLostAt: null, seen: new Map() };
      this.#states.set(identity.sessionId, state);
    }
    if (identity.role === 'capture' || this.sessions.isPractice(identity.sessionId))
      state.ownerLostAt = null;
    state.revision = snapshot.revision;
    peer.identity = identity;
    peer.digest = digest;
    peer.lastPingAt = now;
    this.#snapshot(peer, 'auth.ok', event.requestId, snapshot);
  }

  #dispatch(peer: Peer, event: Exclude<ClientEvent, { type: 'auth' }>, now: number): void {
    if (!peer.digest || !peer.identity) throw new AppError('UNAUTHENTICATED');
    const identity = this.sessions.authenticateDigest(peer.digest);
    if (identity.sessionId !== peer.identity.sessionId || identity.role !== peer.identity.role) {
      throw new AppError('UNAUTHENTICATED');
    }
    if (!isEventAllowed(identity.role, event.type)) throw new AppError('FORBIDDEN');
    const id = identity.sessionId;
    if (
      event.type === 'practice.debrief' &&
      (!this.sessions.isPractice(id) || this.#inputs.coaching.has(id))
    )
      throw new AppError('FORBIDDEN');
    if (event.type === 'input.manual' && this.sessions.isPractice(id))
      throw new AppError('FORBIDDEN');
    const state = this.#states.get(id);
    if (!state) throw new AppError('UNAUTHENTICATED');
    if (state.ownerLostAt !== null && now - state.ownerLostAt >= LIMITS.reconnectWindowMs) {
      this.#end(id, 'disconnected');
      return;
    }
    if (now - peer.lastPingAt >= LIMITS.heartbeatTimeoutMs) throw new AppError('UNAUTHENTICATED');
    switch (event.type) {
      case 'live.sync': {
        if (this.sessions.isPractice(id) || this.#viewers.get(peer) === 'manual')
          throw new AppError('FORBIDDEN');
        this.#viewers.set(peer, 'live');
        this.#send(peer, {
          version,
          type: 'live.snapshot',
          requestId: event.requestId,
          live: this.#inputs.live.snapshot(id),
        });
        this.viewerPaired(id);
        return;
      }
      case 'viewer.ready': {
        if (this.sessions.isPractice(id)) throw new AppError('FORBIDDEN');
        if (!this.#viewers.has(peer)) this.#viewers.set(peer, 'manual');
        this.#send(peer, { version, type: 'ack', requestId: event.requestId });
        this.viewerPaired(id);
        return;
      }
      case 'live.enable': {
        const viewer = this.#connections.role(id, 'viewer');
        if (!viewer || this.#viewers.get(viewer) !== 'live') throw new AppError('INVALID_STATE');
        const key = `${identity.role}:${event.requestId}`;
        if (!state.seen.has(key)) {
          this.#inputs.enableLive(id);
          this.#remember(state, key);
        }
        this.#send(peer, { version, type: 'ack', requestId: event.requestId });
        return;
      }
      case 'coach.action': {
        if (!this.sessions.isPractice(id)) throw new AppError('FORBIDDEN');
        const key = `${identity.role}:${event.requestId}`;
        const round = this.#inputs.coaching.handle(
          id,
          state.seen.has(key) ? { kind: 'sync' } : event.action,
        );
        if (event.action.kind !== 'sync') this.#remember(state, key);
        this.#send(peer, { version, type: 'coach.snapshot', requestId: event.requestId, round });
        return;
      }
      case 'ping':
        peer.lastPingAt = now;
        this.#send(peer, { version, type: 'pong', requestId: event.requestId });
        return;
      case 'session.sync': {
        const snapshot = this.sessions.snapshotById(id);
        if (!snapshot) throw new AppError('UNAUTHENTICATED');
        this.#snapshot(peer, 'session.snapshot', event.requestId, snapshot);
        return;
      }
      case 'pairing.watch':
        peer.watchesPairing = true;
        this.#send(peer, {
          ...this.#pairingStatus(id),
          requestId: event.requestId,
        });
        return;
      case 'pairing.renew': {
        if (this.sessions.captureStateById(id) === 'active') throw new AppError('INVALID_STATE');
        if (state.seen.has(`renew:${event.requestId}`)) throw new AppError('INVALID_STATE');
        if (this.#pairingRenewals.take(id) !== null) throw new AppError('RATE_LIMITED');
        const pairing = this.sessions.renewPairing(id);
        this.#remember(state, `renew:${event.requestId}`);
        const viewer = this.#connections.role(id, 'viewer');
        if (viewer) {
          this.#error(viewer, 'UNAUTHENTICATED');
          this.#close(viewer, 1008);
        }
        this.#send(peer, {
          version,
          type: 'pairing.issued',
          requestId: event.requestId,
          ...pairing,
        });
        return;
      }
      case 'session.end':
        this.#send(peer, { version, type: 'ack', requestId: event.requestId });
        this.#end(id, 'requested');
        return;
      case 'capture.state': {
        const key = `${identity.role}:${event.requestId}`;
        if (state.seen.has(key)) {
          this.#send(peer, { version, type: 'ack', requestId: event.requestId });
          return;
        }
        if (event.state === 'active') {
          const viewer = this.#connections.role(id, 'viewer');
          if (
            !viewer ||
            !this.#viewers.has(viewer) ||
            !event.source ||
            !event.authorizedUse ||
            state.source
          )
            throw new AppError('INVALID_STATE');
          this.#inputs.checkCaptureSource(event.source);
          state.source = event.source;
        } else {
          if (event.state !== 'paused') throw new AppError('INVALID_STATE');
          delete state.source;
          this.#inputs.pause(id);
        }
        const previousRevision = state.revision;
        const updated = this.sessions.updateCaptureState(id, event.state);
        if (!updated) throw new AppError('UNAUTHENTICATED');
        this.#remember(state, key);
        state.revision = updated.revision;
        this.#send(peer, { version, type: 'ack', requestId: event.requestId });
        if (updated.revision !== previousRevision) {
          this.#broadcast(id, {
            version,
            type: 'capture.updated',
            revision: updated.revision,
            state: updated.captureState,
          });
        }
        return;
      }
      case 'input.audio':
      case 'input.caption':
      case 'input.frame':
      case 'input.manual':
      case 'practice.debrief':
      case 'assistant.cancel': {
        const key = `${identity.role}:${event.requestId}`;
        if (!state.seen.has(key)) {
          const source =
            event.type === 'input.audio'
              ? 'tab_audio'
              : event.type === 'input.caption'
                ? event.automatic
                  ? 'captions'
                  : 'selection'
                : event.type === 'input.frame'
                  ? 'frame'
                  : undefined;
          if (source !== undefined && state.source !== source) throw new AppError('INVALID_STATE');
          this.#inputs.handle(id, event);
          this.#remember(state, key);
        }
        this.#send(peer, { version, type: 'ack', requestId: event.requestId });
        return;
      }
    }
  }

  #remember(state: SessionTransport, key: string): void {
    state.seen.set(key, true);
    if (state.seen.size > CONNECTION_LIMITS.maxRememberedRequests) {
      const oldest = state.seen.keys().next().value;
      if (oldest !== undefined) state.seen.delete(oldest);
    }
  }

  #snapshot(
    peer: Peer,
    type: 'auth.ok' | 'session.snapshot',
    requestId: string,
    snapshot: SessionSnapshot,
  ): void {
    const identity = peer.identity;
    if (!identity) return;
    const event = (): ServerEvent =>
      type === 'auth.ok'
        ? { version, type, requestId, role: identity.role, snapshot }
        : { version, type, requestId, snapshot };
    // Snapshot is a detached copy; trim oldest history if encoding exceeds the wire cap.
    while (Buffer.byteLength(JSON.stringify(event()), 'utf8') > LIMITS.maxWireBytes) {
      if (snapshot.transcripts.length) snapshot.transcripts.shift();
      else if (snapshot.answers.length) snapshot.answers.shift();
      else {
        this.#close(peer, 1009);
        return;
      }
    }
    this.#send(peer, event());
  }

  #send(peer: Peer, event: ServerEvent): void {
    if (!sendEvent(peer, event)) {
      // Defer detachment until close to keep revision broadcasts ordered.
      peer.socket.terminate();
    }
  }

  #error(peer: Peer, code: ErrorCode, requestId?: string): void {
    const error = normalizeError(new AppError(code)).body.error;
    this.#send(peer, { version, type: 'error', error, ...(requestId ? { requestId } : {}) });
  }

  #broadcast(id: string, event: ServerEvent): void {
    for (const peer of this.#connections.forSession(id)) this.#send(peer, event);
  }

  #end(id: string, reason: EndReason): void {
    const state = this.#states.get(id);
    const snapshot = this.sessions.snapshotById(id);
    const revision = Math.max(state?.revision ?? 0, snapshot?.revision ?? 0) + 1;
    this.#states.delete(id);
    this.#inputs.end(id);
    this.sessions.terminate(id);
    for (const peer of this.#connections.forSession(id)) {
      this.#send(peer, { version, type: 'session.ended', revision, reason });
      this.#close(peer, 1000);
    }
  }

  #detach(peer: Peer): void {
    if (peer.closing) return;
    peer.closing = true;
    const identity = peer.identity;
    peer.identity = null;
    peer.digest = null;
    if (this.#stopping || !identity) return;
    if (identity.role === 'viewer' && !this.sessions.isPractice(identity.sessionId)) {
      this.#viewers.delete(peer);
      this.viewerPaired(identity.sessionId);
      if (
        this.#inputs.live.snapshot(identity.sessionId).armed ||
        this.sessions.captureStateById(identity.sessionId) === 'active'
      ) {
        this.#inputs.pause(identity.sessionId, true);
        const paused = this.sessions.updateCaptureState(identity.sessionId, 'paused');
        const state = this.#states.get(identity.sessionId);
        if (state) delete state.source;
        if (paused && state && paused.revision !== state.revision) {
          state.revision = paused.revision;
          this.#broadcast(identity.sessionId, {
            version,
            type: 'capture.updated',
            revision: paused.revision,
            state: 'paused',
          });
        }
      }
      return;
    }
    if (identity.role !== 'capture' && !this.sessions.isPractice(identity.sessionId)) return;
    const state = this.#states.get(identity.sessionId);
    const snapshot = this.sessions.snapshotById(identity.sessionId);
    if (!state || !snapshot) return;
    state.ownerLostAt = Date.now();
    if (identity.role !== 'capture') return;
    delete state.source;
    this.#inputs.pause(identity.sessionId, true);
    if (snapshot.captureState === 'active') {
      const paused = this.sessions.updateCaptureState(identity.sessionId, 'paused');
      if (paused) {
        state.revision = paused.revision;
        this.#broadcast(identity.sessionId, {
          version,
          type: 'capture.updated',
          revision: paused.revision,
          state: 'paused',
        });
      }
    }
  }

  #close(peer: Peer, code: number): void {
    if (peer.closing) return;
    this.#detach(peer);
    try {
      peer.socket.close(code);
    } catch {
      peer.socket.terminate();
    }
    const timer = setTimeout(() => peer.socket.terminate(), CLOSE_GRACE_MS);
    timer.unref();
    peer.socket.once('close', () => clearTimeout(timer));
  }

  #sweep(): void {
    if (this.#stopping) return;
    const now = Date.now();
    for (const [id, state] of this.#states) {
      if (this.sessions.captureStateById(id) === null) this.#end(id, 'expired');
      else if (state.ownerLostAt !== null && now - state.ownerLostAt >= LIMITS.reconnectWindowMs)
        this.#end(id, 'disconnected');
    }
    for (const peer of this.#connections.peers) {
      if (peer.closing) continue;
      if (!peer.identity && now - peer.openedAt >= LIMITS.authTimeoutMs) this.#close(peer, 1008);
      else if (peer.identity && now - peer.lastPingAt >= LIMITS.heartbeatTimeoutMs)
        this.#close(peer, 1008);
    }
  }

  stop(): void {
    if (this.#stopping) return;
    this.#stopping = true;
    if (this.#timer !== undefined) clearInterval(this.#timer);
    for (const id of this.#states.keys()) this.#end(id, 'server_shutdown');
    for (const peer of this.#connections.peers) this.#close(peer, 1001);
    this.#states.clear();
    this.#inputs.close();
  }
}
