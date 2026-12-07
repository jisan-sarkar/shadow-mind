import type { Archive } from '../history/archive.js';
import type { ProviderCapability } from '../providers/types.js';
import type { ProviderIssue } from '@shadow-mind/shared';
import type { LiveControls, LiveSnapshot } from '@shadow-mind/shared';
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
import { extractDocument } from '../inputs/documents.js';
import { validateFrame } from '../inputs/visual-context.js';
import type { KnowledgeLibrary, SessionKnowledge } from '../knowledge/library.js';

const version = PROTOCOL_VERSION;
const CLOSE_GRACE_MS = 1000;
const SWEEP_MS = 1000;

type SessionTransport = {
  revision: number;
  ownerLostAt: number | null;
  seen: Map<string, true | string>;
  source?: CaptureSource;
  speechActivation?: string;
  visionActivation?: string;
  validatingFrame?: string;
  speechValidation?: string;
  visionValidation?: string;
  contextFrame?: string;
  analysisRequest?: string;
  askController?: AbortController;
  askOwner?: Peer;
  nextContextFrameAt?: number;
  withCaptions?: true;
  overlayReady?: true;
  overlayAuthorized?: true;
  workspaceAuthorized?: true;
  controls?: LiveControls;
  knowledge?: SessionKnowledge;
  audioChangedAt?: number;
  visionChangedAt?: number;
};

export class RealtimeGateway {
  readonly #connections = new Connections();
  readonly #viewers = new WeakMap<Peer, ViewerMode>();
  readonly #captureIssue = new WeakMap<Peer, ProviderIssue>();
  readonly #viewerLive = new WeakMap<Peer, LiveSnapshot>();
  readonly #capabilityUpdates = new WeakMap<Peer, string>();
  readonly #states = new Map<string, SessionTransport>();
  readonly #upgrades = new RequestLimiter(30, 240);
  readonly #pairingRenewals = new RequestLimiter(5, 30);
  #timer: ReturnType<typeof setInterval> | undefined;
  #stopping = false;
  #validatingFrames = 0;

  readonly #inputs: InputPipeline;
  constructor(
    private readonly sessions: SessionService,
    private readonly origins: readonly string[],
    providers: PipelineProviders = { language: null, speech: null, media: false, vision: false },
    measureLive?: (measurement: LiveMeasurement) => void,
    private readonly library?: KnowledgeLibrary,
    private readonly archive?: Archive,
  ) {
    library?.onChange((owner) => {
      for (const [id, state] of this.#states) {
        if (state.knowledge?.owner !== owner) continue;
        const profile = state.knowledge.profile() ?? null;
        const previous = state.controls?.knowledgeProfile;
        if (profile?.id !== previous?.id || profile?.revision !== previous?.revision)
          this.#updateControls(id, state, { knowledgeProfile: profile });
      }
    });
    this.#inputs = new InputPipeline(
      sessions,
      providers,
      (id, event, viewerOnly) => {
        const state = this.#states.get(id);
        if (!state || this.#stopping) return;
        if ('revision' in event) state.revision = event.revision;
        if (viewerOnly) {
          for (const viewer of this.#connections.forSession(id))
            if (viewer.identity?.role === 'viewer') this.#send(viewer, event);
        } else this.#broadcast(id, event);
      },
      (id, live) => {
        const controls = this.#states.get(id)?.controls;
        this.archive?.observe(
          id,
          live,
          controls?.answerPreferences?.mode ?? 'automatic',
          controls?.knowledgeProfile?.name,
        );
        for (const viewer of this.#connections.forSession(id))
          if (viewer.identity?.role === 'viewer' && this.#viewers.get(viewer) === 'live')
            this.#sendLive(viewer, live);
        const capture = this.#connections.role(id, 'capture');
        if (capture && this.#viewerLive.has(capture)) this.#sendLive(capture, live);
        if (
          capture &&
          live.providerIssue &&
          this.#captureIssue.get(capture) !== live.providerIssue
        ) {
          this.#captureIssue.set(capture, live.providerIssue);
          this.#error(
            capture,
            live.providerIssue === 'rate-limit' ? 'RATE_LIMITED' : 'PROVIDER_UNAVAILABLE',
            undefined,
            live.providerIssue,
          );
        } else if (capture && !live.providerIssue) this.#captureIssue.delete(capture);
        if (capture && live.capabilities) {
          const key = `${live.capabilities.speech}:${live.capabilities.vision}`;
          if (
            this.#capabilityUpdates.get(capture) !== key &&
            (live.armed || this.#capabilityUpdates.has(capture))
          ) {
            this.#capabilityUpdates.set(capture, key);
            this.#send(capture, {
              version,
              type: 'live.capabilities',
              capabilities: live.capabilities,
            });
          }
        }
        if (capture && !live.armed)
          this.#send(capture, { version, type: 'live.status', armed: false });
      },
      measureLive,
      archive?.meter,
    );
  }

  endSession(token: string): void {
    const identity = this.sessions.authenticate(token);
    if (identity.invited) throw new AppError('FORBIDDEN');
    this.#end(identity.sessionId, 'requested');
  }

  viewerPaired(id: string): void {
    const capture = this.#connections.role(id, 'capture');
    if (capture?.watchesPairing) this.#send(capture, this.#pairingStatus(id));
  }

  #pairingStatus(id: string): Extract<ServerEvent, { type: 'pairing.status' }> {
    const viewer = this.#liveViewer(id) ?? this.#connections.role(id, 'viewer');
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
      const { code, providerIssue } = normalizeError(error).body.error;
      if (
        code === 'UNAUTHENTICATED' &&
        peer.identity &&
        this.sessions.captureStateById(peer.identity.sessionId) === null
      ) {
        // An input can discover expiry before the next sweep. End both roles together.
        this.#end(peer.identity.sessionId, 'expired');
        return;
      }
      this.#error(peer, code, event.requestId, providerIssue);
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
    // Keep legacy roles exclusive; invitation viewers each have their own credential.
    if (
      (!identity.invited && this.#connections.role(identity.sessionId, identity.role)) ||
      this.#connections.forSession(identity.sessionId).some((other) => other.digest === digest)
    )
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

  #liveViewer(id: string): Peer | undefined {
    return this.#connections
      .forSession(id)
      .find((peer) => peer.identity?.role === 'viewer' && this.#viewers.get(peer) === 'live');
  }

  #readyLive(id: string, state: SessionTransport): Peer | undefined {
    const viewer = this.#liveViewer(id);
    if (viewer) return viewer;
    if (state.overlayAuthorized || state.workspaceAuthorized)
      return this.#connections.role(id, 'capture');
  }

  #updateControls(
    id: string,
    state: SessionTransport,
    patch: Partial<Omit<LiveControls, 'requestedView' | 'paused'>> & {
      requestedView?: LiveControls['requestedView'];
      paused?: LiveControls['paused'];
    },
  ): void {
    const previous = state.controls ?? {
      revision: 0,
      view: 'companion',
      audio: (state.source === 'tab_audio' || state.source === 'captions'
        ? 'active'
        : 'off') as LiveControls['audio'],
      vision: (state.visionActivation ? 'active' : 'off') as LiveControls['vision'],
      profileAttached: false,
    };
    const { requestedView, paused, ...settings } = patch;
    state.controls = { ...previous, ...settings, revision: previous.revision + 1 };
    if (requestedView) state.controls.requestedView = requestedView;
    else if ('requestedView' in patch) delete state.controls.requestedView;
    if (paused) state.controls.paused = paused;
    else if ('paused' in patch) delete state.controls.paused;
    if (patch.audio !== undefined && patch.audio !== previous.audio)
      state.audioChangedAt = state.controls.revision;
    if (patch.vision !== undefined && patch.vision !== previous.vision)
      state.visionChangedAt = state.controls.revision;
    if (patch.audio !== undefined || patch.vision !== undefined || 'paused' in patch)
      this.archive?.state(
        id,
        state.controls.audio === 'active' || state.controls.vision === 'active',
      );
    this.#broadcast(id, { version, type: 'live.controls', controls: state.controls });
  }

  #loseView(id: string, state: SessionTransport): void {
    const alternate = state.overlayReady
      ? 'overlay'
      : this.#readyLive(id, state)
        ? 'companion'
        : null;
    if (alternate) {
      if (state.controls?.view !== alternate) this.#updateControls(id, state, { view: alternate });
      return;
    }
    this.archive?.state(id, false);
    this.#inputs.pause(id, true);
    delete state.source;
    delete state.withCaptions;
    delete state.speechActivation;
    delete state.visionActivation;
    delete state.visionValidation;
    delete state.speechValidation;
    const paused =
      this.sessions.captureStateById(id) === 'active'
        ? this.sessions.updateCaptureState(id, 'paused')
        : null;
    if (paused && paused.revision !== state.revision) {
      state.revision = paused.revision;
      this.#broadcast(id, {
        version,
        type: 'capture.updated',
        revision: paused.revision,
        state: 'paused',
      });
    }
    if (state.controls)
      this.#updateControls(id, state, {
        audio: state.controls.audio === 'off' ? 'off' : 'paused',
        vision: state.controls.vision === 'off' ? 'off' : 'paused',
        profileAttached: false,
      });
  }

  #pauseControls(id: string, state: SessionTransport): void {
    if (state.controls?.paused) return;
    const enabled = (input: 'audio' | 'vision') => {
      const status = state.controls?.[input];
      return status === 'active' || status === 'authorization';
    };
    const preferences = {
      audio: enabled('audio') || Boolean(state.speechActivation),
      vision: enabled('vision') || Boolean(state.visionActivation),
    };
    delete state.source;
    delete state.withCaptions;
    delete state.speechActivation;
    delete state.visionActivation;
    delete state.speechValidation;
    delete state.visionValidation;
    state.askController?.abort();
    delete state.analysisRequest;
    this.archive?.state(id, false);
    this.#inputs.pause(id, true, true);
    const updated = this.sessions.updateCaptureState(id, 'paused');
    if (updated && updated.revision !== state.revision) {
      state.revision = updated.revision;
      this.#broadcast(id, {
        version,
        type: 'capture.updated',
        revision: updated.revision,
        state: 'paused',
      });
    }
    this.#updateControls(id, state, {
      paused: preferences,
      audio: preferences.audio ? 'paused' : 'off',
      vision: preferences.vision ? 'paused' : 'off',
    });
  }

  #inputAuthorized(state: SessionTransport, input: 'audio' | 'vision', revision?: number): boolean {
    if (!state.controls) return revision === undefined;
    if (state.controls.paused) return false;
    const current = state.controls[input];
    const changedAt = input === 'audio' ? state.audioChangedAt : state.visionChangedAt;
    // Protocol clients that have never used a managed input can still use the legacy capture path.
    if (changedAt === undefined && revision === undefined) return true;
    return (
      revision !== undefined &&
      revision >= (changedAt ?? 0) &&
      revision <= state.controls.revision &&
      (current === 'authorization' || current === 'active')
    );
  }

  #beforeActivation(
    peer: Peer,
    state: SessionTransport,
    event: Exclude<ClientEvent, { type: 'auth' }>,
    viewer: Peer,
    lane: 'speechValidation' | 'visionValidation',
    required: ProviderCapability[],
    live: boolean,
  ): boolean {
    if (state[lane] === event.requestId) return true;
    if (state[lane]) throw new AppError('BACKPRESSURE');
    const id = peer.identity!.sessionId;
    const [first, ...remaining] = required;
    if (!first) return false;
    const check = this.#inputs.validateProvider(id, first, live);
    if (!check) {
      for (const capability of remaining) this.#inputs.validateProvider(id, capability, live);
      return false;
    }
    state[lane] = event.requestId;
    const current = () =>
      !peer.closing &&
      this.#states.get(id) === state &&
      state[lane] === event.requestId &&
      (live
        ? Boolean(this.#readyLive(id, state))
        : this.#connections.role(id, 'viewer') === viewer);
    void (async () => {
      try {
        await check;
        for (const capability of remaining) {
          if (!current()) throw new AppError('INVALID_STATE');
          await this.#inputs.validateProvider(id, capability, live);
        }
        if (!current()) throw new AppError('INVALID_STATE');
        this.#dispatch(peer, event, Date.now(), true);
      } catch (error) {
        if (peer.closing || this.#states.get(id) !== state) return;
        const { code, providerIssue } = current()
          ? normalizeError(error).body.error
          : normalizeError(new AppError('INVALID_STATE')).body.error;
        this.#error(peer, code, event.requestId, providerIssue);
      } finally {
        if (state[lane] === event.requestId) delete state[lane];
      }
    })();
    return true;
  }

  #dispatch(
    peer: Peer,
    event: Exclude<ClientEvent, { type: 'auth' }>,
    now: number,
    verified = false,
  ): void {
    if (!peer.digest || !peer.identity) throw new AppError('UNAUTHENTICATED');
    const identity = this.sessions.authenticateDigest(peer.digest);
    if (identity.sessionId !== peer.identity.sessionId || identity.role !== peer.identity.role) {
      throw new AppError('UNAUTHENTICATED');
    }
    if (!isEventAllowed(identity.role, event.type)) throw new AppError('FORBIDDEN');
    // Invitation links grant interactive access to the shared live workspace.
    // They never grant host-only lifecycle, capture activation, or display routing.
    if (
      identity.invited &&
      event.type !== 'ping' &&
      event.type !== 'session.sync' &&
      event.type !== 'live.sync' &&
      event.type !== 'ask.action' &&
      event.type !== 'profile.set' &&
      !(event.type === 'live.controls' && event.action.type !== 'view')
    )
      throw new AppError('FORBIDDEN');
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
      case 'history.attach': {
        if (!this.archive || this.sessions.isPractice(id)) throw new AppError('FORBIDDEN');
        this.archive.bind(id, event.credential);
        this.#send(peer, { version, type: 'ack', requestId: event.requestId });
        return;
      }
      case 'knowledge.select': {
        if (!this.library || this.sessions.isPractice(id)) throw new AppError('FORBIDDEN');
        const key = `knowledge:${event.requestId}`;
        if (!state.seen.has(key)) {
          const selection = this.library.select(event.credential, event.profileId);
          const profile = selection.profile() ?? null;
          state.knowledge = selection;
          this.#inputs.live.setKnowledge(id, selection);
          this.#updateControls(id, state, { knowledgeProfile: profile });
          this.#remember(state, key);
        }
        this.#send(peer, { version, type: 'ack', requestId: event.requestId });
        return;
      }
      case 'ask.action': {
        if (
          this.sessions.isPractice(id) ||
          (identity.role === 'viewer' && this.#viewers.get(peer) !== 'live')
        )
          throw new AppError('FORBIDDEN');
        const action = event.action;
        const key = `ask:${event.requestId}`;
        const previous = state.seen.get(key);
        if (action.type === 'stop') {
          this.#inputs.live.stopAnswer(id, action.answerId);
          this.#send(peer, { version, type: 'ack', requestId: event.requestId });
          return;
        }
        if (typeof previous === 'string') {
          if (action.type === 'voice') throw new AppError('INVALID_STATE');
          this.#send(peer, {
            version,
            type: 'ack',
            requestId: event.requestId,
            analysisId: previous,
          });
          return;
        }
        if (previous === true || state.controls?.paused) throw new AppError('INVALID_STATE');
        if (state.analysisRequest === event.requestId) return;
        this.archive?.enforce(id);
        if (state.analysisRequest || this.#validatingFrames >= 4)
          throw new AppError('BACKPRESSURE');
        const controller = new AbortController();
        state.askController = controller;
        state.askOwner = peer;
        state.analysisRequest = event.requestId;
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]);
        const current = () =>
          !peer.closing &&
          !state.controls?.paused &&
          !signal.aborted &&
          this.#states.get(id) === state &&
          state.askController === controller;
        const check = () => {
          if (!current()) throw new AppError('INVALID_STATE');
        };
        this.#validatingFrames++;
        void (async () => {
          try {
            check();
            if (action.type === 'voice') {
              const text = await this.#inputs.transcribeQuestion(id, action.pcm, signal);
              check();
              this.#remember(state, key);
              this.#inputs.live.rememberVoice(id, text);
              this.#send(peer, {
                version,
                type: 'ask.transcript',
                requestId: event.requestId,
                text,
              });
              return;
            }
            const capability =
              action.type === 'refine'
                ? this.#inputs.live.refinementCapability(id, action.answerId, action.operation)
                : action.type === 'submit' && action.input.images.length
                  ? 'vision'
                  : 'language';
            if (action.type !== 'generate') await this.#inputs.validateAskProvider(id, capability);
            check();
            let analysisId: string;
            if (action.type === 'submit') {
              const images = [];
              for (const frame of action.input.images) {
                images.push(await validateFrame(frame));
                check();
              }
              const documents = [];
              for (const document of action.input.documents) {
                documents.push(
                  await (this.archive
                    ? this.archive.meter.task(id, 'document', signal, () =>
                        extractDocument(document, signal),
                      )
                    : extractDocument(document, signal)),
                );
                check();
              }
              analysisId = this.#inputs.live.submitAnalysis(id, {
                text: action.input.text,
                images,
                ask: {
                  source: 'ask',
                  documents,
                  ...(action.input.selection && { selection: action.input.selection }),
                },
              });
            } else if (action.type === 'generate') {
              analysisId = await this.#inputs.live.generate(
                id,
                (capability) => this.#inputs.validateAskProvider(id, capability),
                check,
                action.candidateId,
              );
            } else {
              analysisId = this.#inputs.live.refine(id, action.answerId, action.operation);
            }
            this.#remember(state, key, analysisId);
            this.#send(peer, { version, type: 'ack', requestId: event.requestId, analysisId });
          } catch (error) {
            if (!peer.closing && this.#states.get(id) === state) {
              const failure = normalizeError(error).body.error;
              this.#error(peer, failure.code, event.requestId, failure.providerIssue);
            }
          } finally {
            this.#validatingFrames--;
            if (state.askController === controller) {
              delete state.askController;
              delete state.askOwner;
            }
            if (state.analysisRequest === event.requestId) delete state.analysisRequest;
          }
        })();
        return;
      }
      case 'input.analyze': {
        if (this.sessions.isPractice(id)) throw new AppError('FORBIDDEN');
        const key = `analysis:${event.requestId}`;
        const previous = state.seen.get(key);
        if (typeof previous === 'string') {
          this.#send(peer, {
            version,
            type: 'ack',
            requestId: event.requestId,
            analysisId: previous,
          });
          return;
        }
        if (state.controls?.paused) throw new AppError('INVALID_STATE');
        if (state.analysisRequest === event.requestId) return;
        this.archive?.enforce(id);
        if (state.analysisRequest || this.#validatingFrames >= 4)
          throw new AppError('BACKPRESSURE');
        const visual = event.input.kind === 'screenshots';
        if (visual) this.#inputs.checkCaptureSource(id, 'frame');
        state.analysisRequest = event.requestId;
        this.#validatingFrames++;
        const current = () =>
          !peer.closing &&
          this.#states.get(id) === state &&
          !state.controls?.paused &&
          state.analysisRequest === event.requestId;
        void (async () => {
          try {
            if (!current()) throw new AppError('INVALID_STATE');
            const images = [];
            if (event.input.kind === 'screenshots') {
              for (const frame of event.input.images) {
                images.push(await validateFrame(frame));
                if (!current()) throw new AppError('INVALID_STATE');
              }
            }
            await this.#inputs.validateProvider(id, visual ? 'vision' : 'language', true);
            if (!current()) throw new AppError('INVALID_STATE');
            const analysisId = this.#inputs.live.submitAnalysis(id, {
              text:
                event.input.kind === 'selection'
                  ? event.input.text
                  : (event.input.instruction ?? ''),
              images,
            });
            this.#remember(state, key, analysisId);
            this.#send(peer, { version, type: 'ack', requestId: event.requestId, analysisId });
          } catch (error) {
            if (!peer.closing && this.#states.get(id) === state) {
              const failure = normalizeError(error).body.error;
              this.#error(peer, failure.code, event.requestId, failure.providerIssue);
            }
          } finally {
            this.#validatingFrames--;
            if (state.analysisRequest === event.requestId) delete state.analysisRequest;
          }
        })();
        return;
      }
      case 'live.dismiss': {
        if (identity.role !== 'capture' || this.sessions.isPractice(id))
          throw new AppError('FORBIDDEN');
        if (state.controls?.paused) throw new AppError('INVALID_STATE');
        const key = `dismiss:${event.requestId}`;
        if (!state.seen.has(key)) {
          this.#inputs.live.dismissDetected(id, event.candidateId);
          this.#remember(state, key);
        }
        this.#send(peer, { version, type: 'ack', requestId: event.requestId });
        return;
      }
      case 'live.workspace': {
        if (this.sessions.isPractice(id) || identity.role !== 'capture')
          throw new AppError('FORBIDDEN');
        const viewer = this.#connections.role(id, 'viewer');
        if (viewer && this.#viewers.get(viewer) === 'manual') throw new AppError('INVALID_STATE');
        state.workspaceAuthorized = true;
        this.#sendLive(peer, this.#inputs.live.snapshot(id), event.requestId);
        return;
      }
      case 'live.overlay': {
        if (this.sessions.isPractice(id)) throw new AppError('FORBIDDEN');
        const viewer = this.#connections.role(id, 'viewer');
        if (viewer && this.#viewers.get(viewer) === 'manual') throw new AppError('INVALID_STATE');
        if (event.ready) {
          state.overlayReady = true;
          state.overlayAuthorized = true;
          this.#sendLive(peer, this.#inputs.live.snapshot(id), event.requestId);
          if (state.controls?.requestedView === 'overlay')
            this.#updateControls(id, state, { view: 'overlay', requestedView: undefined });
        } else {
          delete state.overlayReady;
          this.#send(peer, { version, type: 'ack', requestId: event.requestId });
          const companion = this.#liveViewer(id);
          if (
            state.controls?.view === 'overlay' &&
            companion &&
            this.#viewers.get(companion) === 'live'
          )
            this.#updateControls(id, state, { view: 'companion', requestedView: undefined });
        }
        return;
      }
      case 'live.sync': {
        if (this.sessions.isPractice(id) || this.#viewers.get(peer) === 'manual')
          throw new AppError('FORBIDDEN');
        if (identity.role === 'viewer') this.#viewers.set(peer, 'live');
        this.#sendLive(peer, this.#inputs.live.snapshot(id), event.requestId);
        if (identity.role === 'viewer') {
          if (state.controls?.requestedView === 'companion')
            this.#updateControls(id, state, { view: 'companion', requestedView: undefined });
          this.viewerPaired(id);
        }
        return;
      }
      case 'live.handoff': {
        if (
          state.controls?.requestedView !== 'companion' ||
          this.#connections.role(id, 'viewer') ||
          this.#pairingRenewals.take(id) !== null
        )
          throw new AppError('INVALID_STATE');
        this.#send(peer, {
          version,
          type: 'live.handoff',
          requestId: event.requestId,
          code: this.sessions.issueHandoff(id),
        });
        return;
      }
      case 'live.controls': {
        if (
          this.sessions.isPractice(id) ||
          (identity.role === 'viewer' && this.#viewers.get(peer) !== 'live')
        )
          throw new AppError('FORBIDDEN');
        const key = `controls:${identity.role}:${event.requestId}`;
        if (!state.seen.has(key)) {
          const action = event.action;
          if (action.type === 'answer-preferences') {
            this.#inputs.live.setPreferences(id, action.preferences);
            this.#updateControls(id, state, { answerPreferences: action.preferences });
          } else if (action.type === 'session-instructions') {
            this.#inputs.live.setInstructions(id, action.text);
            this.#updateControls(id, state, { sessionInstructions: Boolean(action.text) });
          } else if (action.type === 'view') {
            const viewer = this.#connections.role(id, 'viewer');
            if (viewer && this.#viewers.get(viewer) === 'manual')
              throw new AppError('INVALID_STATE');
            const ready =
              action.view === 'overlay'
                ? state.overlayReady
                : Boolean(this.#liveViewer(id));
            if (ready || (state.controls?.view === action.view && state.controls.requestedView)) {
              this.#updateControls(id, state, { view: action.view, requestedView: undefined });
            } else {
              this.#updateControls(id, state, { requestedView: action.view });
            }
          } else if (action.type === 'pause') {
            this.#pauseControls(id, state);
          } else if (action.type === 'resume') {
            const paused = state.controls?.paused;
            if (paused)
              this.#updateControls(id, state, {
                paused: undefined,
                audio: paused.audio ? 'authorization' : 'off',
                vision: paused.vision ? 'authorization' : 'off',
              });
          } else if (state.controls?.paused) {
            throw new AppError('INVALID_STATE');
          } else if (action.enabled) {
            if (!['active', 'authorization'].includes(state.controls?.[action.type] ?? ''))
              this.#updateControls(id, state, { [action.type]: 'authorization' });
          } else if (action.type === 'audio') {
            delete state.speechValidation;
            if (state.source === 'tab_audio' || state.source === 'captions') {
              delete state.source;
              delete state.withCaptions;
              delete state.speechActivation;
              this.#inputs.stopSpeech(id);
              const paused = this.sessions.updateCaptureState(id, 'paused');
              if (paused && paused.revision !== state.revision) {
                state.revision = paused.revision;
                this.#broadcast(id, {
                  version,
                  type: 'capture.updated',
                  revision: paused.revision,
                  state: 'paused',
                });
              }
            }
            this.#updateControls(id, state, { audio: 'off' });
          } else {
            delete state.visionValidation;
            delete state.visionActivation;
            this.#inputs.live.setVision(id, false);
            this.#updateControls(id, state, { vision: 'off' });
          }
          this.#remember(state, key);
        }
        this.#send(peer, { version, type: 'ack', requestId: event.requestId });
        return;
      }
      case 'live.input-ready': {
        const activation =
          event.input === 'audio' ? state.speechActivation : state.visionActivation;
        if (activation !== event.activation || state.controls?.[event.input] !== 'authorization')
          throw new AppError('INVALID_STATE');
        this.#updateControls(id, state, { [event.input]: 'active' });
        this.#send(peer, { version, type: 'ack', requestId: event.requestId });
        return;
      }
      case 'live.input-failed': {
        const changedAt = event.input === 'audio' ? state.audioChangedAt : state.visionChangedAt;
        if (
          state.controls &&
          !state.controls.paused &&
          ['active', 'authorization'].includes(state.controls[event.input]) &&
          changedAt !== undefined &&
          event.revision >= changedAt &&
          event.revision <= state.controls.revision
        ) {
          // An unavailable input must not retain an activation that can accept media.
          if (event.input === 'audio') {
            delete state.speechValidation;
            if (state.source === 'tab_audio' || state.source === 'captions') {
              delete state.source;
              delete state.withCaptions;
              delete state.speechActivation;
              this.#inputs.stopSpeech(id);
              const paused = this.sessions.updateCaptureState(id, 'paused');
              if (paused && paused.revision !== state.revision) {
                state.revision = paused.revision;
                this.#broadcast(id, {
                  version,
                  type: 'capture.updated',
                  revision: paused.revision,
                  state: 'paused',
                });
              }
            }
            delete state.speechActivation;
          } else {
            delete state.visionValidation;
            delete state.visionActivation;
            this.#inputs.live.setVision(id, false);
          }
          this.#updateControls(id, state, { [event.input]: 'unavailable' });
        }
        this.#send(peer, { version, type: 'ack', requestId: event.requestId });
        return;
      }
      case 'viewer.ready': {
        if (this.sessions.isPractice(id) || state.overlayAuthorized || state.workspaceAuthorized)
          throw new AppError('FORBIDDEN');
        if (!this.#viewers.has(peer)) this.#viewers.set(peer, 'manual');
        this.#send(peer, { version, type: 'ack', requestId: event.requestId });
        this.viewerPaired(id);
        return;
      }
      case 'live.enable': {
        if (state.controls?.paused) throw new AppError('INVALID_STATE');
        const viewer = this.#readyLive(id, state);
        if (!viewer || (identity.role === 'viewer' && this.#viewers.get(peer) !== 'live'))
          throw new AppError('INVALID_STATE');
        const key = `${identity.role}:${event.requestId}`;
        if (!state.seen.has(key)) {
          if (
            !verified &&
            this.#beforeActivation(
              peer,
              state,
              event,
              viewer,
              'speechValidation',
              ['language'],
              true,
            )
          )
            return;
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
        if (this.sessions.captureStateById(id) === 'active' || state.visionActivation)
          throw new AppError('INVALID_STATE');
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
        this.#end(id, 'requested', { peer, requestId: event.requestId });
        return;
      case 'vision.set':
      case 'vision.share':
      case 'profile.set': {
        const viewer = this.#readyLive(id, state);
        if (!viewer || (identity.role === 'viewer' && this.#viewers.get(peer) !== 'live'))
          throw new AppError('INVALID_STATE');
        const key = `capture:${event.requestId}`;
        if (!state.seen.has(key)) {
          if (event.type === 'vision.set') {
            if (
              event.activation &&
              !this.#inputAuthorized(state, 'vision', event.authorizationRevision)
            )
              throw new AppError('INVALID_STATE');
            if (
              event.activation &&
              state.visionActivation &&
              state.visionActivation !== event.activation
            )
              throw new AppError('INVALID_STATE');
            if (event.activation) {
              this.#inputs.checkCaptureSource(id, 'frame');
              if (
                !verified &&
                this.#beforeActivation(
                  peer,
                  state,
                  event,
                  viewer,
                  'visionValidation',
                  ['language', 'vision'],
                  true,
                )
              )
                return;
            } else delete state.visionValidation;
            if (state.visionActivation !== (event.activation ?? undefined))
              this.#inputs.live.setVision(id, event.activation !== null);
            if (event.activation) state.visionActivation = event.activation;
            else delete state.visionActivation;
          } else if (event.type === 'profile.set') {
            this.#inputs.live.setProfile(id, event.text);
            this.#updateControls(id, state, { profileAttached: event.text !== null });
          } else {
            if (state.visionActivation !== event.activation) throw new AppError('INVALID_STATE');
            if (event.purpose === 'context') {
              if (
                state.contextFrame ||
                state.validatingFrame ||
                this.#validatingFrames >= 3 ||
                now < (state.nextContextFrameAt ?? 0)
              ) {
                this.#send(peer, { version, type: 'ack', requestId: event.requestId });
                return;
              }
              state.contextFrame = event.requestId;
              state.nextContextFrameAt = now + 1400;
              this.#validatingFrames++;
              void validateFrame(event.frame, true)
                .then((image) => {
                  if (this.#states.get(id) === state && state.visionActivation === event.activation)
                    this.#inputs.live.setVisualContext(id, image, now);
                  this.#send(peer, { version, type: 'ack', requestId: event.requestId });
                })
                .catch((error: unknown) => {
                  this.#error(peer, normalizeError(error).body.error.code, event.requestId);
                })
                .finally(() => {
                  this.#validatingFrames--;
                  if (state.contextFrame === event.requestId) delete state.contextFrame;
                });
              return;
            }
            if (state.validatingFrame === event.requestId) return;
            if (
              state.validatingFrame ||
              this.#validatingFrames >= 4 ||
              this.#inputs.live.snapshot(id).capabilities?.vision === 'processing'
            )
              throw new AppError('BACKPRESSURE');
            state.validatingFrame = event.requestId;
            this.#validatingFrames++;
            void validateFrame(event.frame)
              .then((image) => {
                if (
                  this.#states.get(id) !== state ||
                  state.visionActivation !== event.activation ||
                  peer.identity?.sessionId !== id ||
                  this.sessions.captureStateById(id) === null
                )
                  throw new AppError('INVALID_STATE');
                this.#inputs.live.submitImage(id, image, now, event.purpose === 'shortcut');
                this.#remember(state, key);
                this.#send(peer, { version, type: 'ack', requestId: event.requestId });
              })
              .catch((error: unknown) => {
                this.#error(
                  peer,
                  error instanceof AppError ? error.code : 'INTERNAL_ERROR',
                  event.requestId,
                );
              })
              .finally(() => {
                this.#validatingFrames--;
                if (state.validatingFrame === event.requestId) delete state.validatingFrame;
              });
            return;
          }
          this.#remember(state, key);
        }
        this.#send(peer, { version, type: 'ack', requestId: event.requestId });
        return;
      }
      case 'capture.state': {
        const key = `${identity.role}:${event.requestId}`;
        if (state.seen.has(key)) {
          this.#send(peer, { version, type: 'ack', requestId: event.requestId });
          return;
        }
        if (event.state === 'active') {
          if (event.sourceChange || event.speechOnly) throw new AppError('INVALID_STATE');
          const livePeer = this.#readyLive(id, state);
          const viewer = livePeer ?? this.#connections.role(id, 'viewer');
          if (
            !viewer ||
            (!livePeer && !this.#viewers.has(viewer)) ||
            !event.source ||
            !event.authorizedUse ||
            state.source
          )
            throw new AppError('INVALID_STATE');
          if (
            livePeer &&
            (!event.activation || (event.source !== 'captions' && event.source !== 'tab_audio'))
          )
            throw new AppError('INVALID_STATE');
          this.#inputs.checkCaptureSource(id, event.source);
          const live = Boolean(livePeer);
          if (live && !this.#inputAuthorized(state, 'audio', event.authorizationRevision))
            throw new AppError('INVALID_STATE');
          if (event.withCaptions && (!live || event.source !== 'tab_audio'))
            throw new AppError('INVALID_STATE');
          const required: ProviderCapability[] =
            event.source === 'tab_audio'
              ? live
                ? ['language', 'audio']
                : ['audio']
              : event.source === 'frame'
                ? ['language', 'vision']
                : live
                  ? ['language']
                  : [];
          if (
            !verified &&
            this.#beforeActivation(peer, state, event, viewer, 'speechValidation', required, live)
          )
            return;
          state.source = event.source;
          if (event.withCaptions) state.withCaptions = true;
          if (event.activation) state.speechActivation = event.activation;
          if (event.source === 'captions' || event.source === 'tab_audio')
            this.#inputs.live.setSpeech(id, event.source);
        } else {
          if (event.state !== 'paused') throw new AppError('INVALID_STATE');
          delete state.source;
          delete state.withCaptions;
          delete state.speechValidation;
          if (event.speechOnly || event.sourceChange)
            this.#inputs.stopSpeech(id, Boolean(state.speechActivation && event.sourceChange));
          else {
            delete state.visionActivation;
            delete state.visionValidation;
            state.askController?.abort();
            delete state.analysisRequest;
            this.archive?.state(id, false);
            this.#inputs.pause(id, true);
            if (state.controls)
              this.#updateControls(id, state, {
                audio: 'off',
                vision: 'off',
                profileAttached: false,
              });
          }
          delete state.speechActivation;
        }
        const previousRevision = state.revision;
        this.archive?.state(id, event.state === 'active');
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
          if (
            source !== undefined &&
            state.source !== source &&
            !(source === 'captions' && state.source === 'tab_audio' && state.withCaptions)
          )
            throw new AppError('INVALID_STATE');
          if (
            (event.type === 'input.audio' || event.type === 'input.caption') &&
            event.activation !== state.speechActivation
          )
            throw new AppError('INVALID_STATE');
          this.#inputs.handle(id, event);
          this.#remember(state, key);
        }
        this.#send(peer, { version, type: 'ack', requestId: event.requestId });
        return;
      }
    }
  }

  #remember(state: SessionTransport, key: string, value: true | string = true): void {
    state.seen.set(key, value);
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
    const controls = this.#states.get(identity.sessionId)?.controls;
    const event = (): ServerEvent =>
      type === 'auth.ok'
        ? { version, type, requestId, role: identity.role, snapshot, ...(controls && { controls }) }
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

  #sendLive(peer: Peer, live: LiveSnapshot, requestId?: string): void {
    const previous = this.#viewerLive.get(peer);
    const stored = { ...live, cards: live.cards.map((card) => ({ ...card })) };
    this.#viewerLive.set(peer, stored);
    if (requestId || !previous) {
      this.#send(peer, { version, type: 'live.snapshot', live, ...(requestId && { requestId }) });
      return;
    }
    const before = new Map(previous.cards.map((card) => [card.id, card]));
    const cards = live.cards.filter((card) => {
      const prior = before.get(card.id);
      return (
        !prior ||
        prior.question !== card.question ||
        prior.text !== card.text ||
        prior.status !== card.status ||
        prior.source !== card.source ||
        prior.attachmentCount !== card.attachmentCount ||
        prior.documentCount !== card.documentCount ||
        prior.parentId !== card.parentId ||
        prior.knowledgeProfile !== card.knowledgeProfile ||
        prior.knowledgeSources !== card.knowledgeSources ||
        prior.knowledgeUnavailable !== card.knowledgeUnavailable ||
        prior.knowledgeContextChanged !== card.knowledgeContextChanged ||
        prior.classification !== card.classification
      );
    });
    const reordered =
      live.cards.length !== previous.cards.length ||
      live.cards.some((card, index) => card.id !== previous.cards[index]?.id);
    const transcript = live.conversation;
    const changedTranscript = transcript && transcript !== previous.conversation;
    const beforeEntries = previous.conversation?.entries ?? [];
    const oldEntries = new Map(beforeEntries.map((entry) => [entry.id, entry]));
    const transcriptOrderChanged =
      changedTranscript &&
      (transcript.entries.length !== beforeEntries.length ||
        transcript.entries.some(({ id }, index) => id !== beforeEntries[index]?.id));
    this.#send(peer, {
      version,
      type: 'live.delta',
      delta: {
        fromRevision: previous.revision,
        revision: live.revision,
        armed: live.armed,
        notice: live.notice,
        ...(live.providerIssue && { providerIssue: live.providerIssue }),
        cards,
        ...(live.capabilities && { capabilities: live.capabilities }),
        ...(live.historyTrimmed && { historyTrimmed: true }),
        ...(changedTranscript && {
          conversation: {
            ...transcript,
            entries: transcript.entries.filter((entry) => oldEntries.get(entry.id) !== entry),
            ...(transcriptOrderChanged && { order: transcript.entries.map(({ id }) => id) }),
          },
        }),
        ...(reordered && { order: live.cards.map((card) => card.id) }),
      },
    });
  }

  #send(peer: Peer, event: ServerEvent): void {
    if (!sendEvent(peer, event)) {
      // Defer detachment until close to keep revision broadcasts ordered.
      peer.socket.terminate();
    }
  }

  #error(peer: Peer, code: ErrorCode, requestId?: string, providerIssue?: ProviderIssue): void {
    const error = normalizeError(new AppError(code, providerIssue)).body.error;
    this.#send(peer, { version, type: 'error', error, ...(requestId ? { requestId } : {}) });
  }

  #broadcast(id: string, event: ServerEvent): void {
    for (const peer of this.#connections.forSession(id)) this.#send(peer, event);
  }

  #end(id: string, reason: EndReason, acknowledgement?: { peer: Peer; requestId: string }): void {
    const state = this.#states.get(id);
    const snapshot = this.sessions.snapshotById(id);
    const revision = Math.max(state?.revision ?? 0, snapshot?.revision ?? 0) + 1;
    state?.askController?.abort();
    const live = this.#inputs.live.snapshot(id);
    if (snapshot?.answers.length && this.archive) {
      this.archive.observe(
        id,
        {
          ...live,
          cards: [
            ...live.cards,
            ...[...snapshot.answers].reverse().map(({ id, question, text, status, timestamp }) => ({
              id,
              question: question.slice(0, 600),
              text: text.slice(0, 2200),
              status,
              createdAt: timestamp,
            })),
          ].slice(0, 100),
        },
        state?.controls?.answerPreferences?.mode ?? 'automatic',
        state?.controls?.knowledgeProfile?.name,
      );
    }
    this.archive?.end(id, reason === 'requested');
    this.#states.delete(id);
    this.#inputs.end(id);
    this.sessions.terminate(id);
    // Confirm termination only after input shutdown and credential revocation.
    if (acknowledgement)
      this.#send(acknowledgement.peer, {
        version,
        type: 'ack',
        requestId: acknowledgement.requestId,
      });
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
    const transport = this.#states.get(identity.sessionId);
    if (transport?.askOwner === peer) transport.askController?.abort();
    if (identity.role === 'viewer' && !this.sessions.isPractice(identity.sessionId)) {
      this.#viewers.delete(peer);
      if (this.#liveViewer(identity.sessionId)) {
        this.viewerPaired(identity.sessionId);
        return;
      }
    }
    if (transport && (identity.role === 'capture' || !transport.overlayReady)) {
      delete transport.speechValidation;
      delete transport.visionValidation;
    }
    if (identity.role === 'viewer' && !this.sessions.isPractice(identity.sessionId)) {
      this.#viewers.delete(peer);
      if (transport?.overlayAuthorized || transport?.workspaceAuthorized) {
        this.viewerPaired(identity.sessionId);
        if (transport.overlayReady && transport.controls?.view === 'companion')
          this.#loseView(identity.sessionId, transport);
        return;
      }
      if (transport?.controls) {
        this.viewerPaired(identity.sessionId);
        this.#loseView(identity.sessionId, transport);
        return;
      }
      this.#inputs.live.setProfile(identity.sessionId, null);
      this.viewerPaired(identity.sessionId);
      if (
        this.#inputs.live.snapshot(identity.sessionId).armed ||
        this.sessions.captureStateById(identity.sessionId) === 'active'
      ) {
        this.archive?.state(identity.sessionId, false);
        this.#inputs.pause(identity.sessionId, true);
        const paused = this.sessions.updateCaptureState(identity.sessionId, 'paused');
        const state = this.#states.get(identity.sessionId);
        if (state) {
          delete state.source;
          delete state.speechActivation;
          delete state.visionActivation;
        }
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
    delete state.overlayReady;
    delete state.overlayAuthorized;
    delete state.workspaceAuthorized;
    delete state.analysisRequest;
    delete state.source;
    delete state.withCaptions;
    delete state.speechActivation;
    delete state.visionActivation;
    this.archive?.state(identity.sessionId, false);
    this.#inputs.pause(identity.sessionId, true);
    if (state.controls)
      this.#updateControls(identity.sessionId, state, {
        audio: state.controls.audio === 'off' ? 'off' : 'paused',
        vision: state.controls.vision === 'off' ? 'off' : 'paused',
        profileAttached: false,
      });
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
