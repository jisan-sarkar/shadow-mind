import sharp from 'sharp';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import {
  API_PATHS,
  LIMITS,
  PROTOCOL_VERSION,
  defaultAnswerPreferences,
  serverEventSchema,
} from '@shadow-mind/shared';
import type { ClientEvent, ServerEvent } from '@shadow-mind/shared';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import type { GenerationInput } from '../src/providers/types.js';
import type { PipelineProviders } from '../src/inputs/input-pipeline.js';
import { SessionService } from '../src/sessions/session.service.js';
import { MockLanguageProvider } from './mocks/llm.js';
import { RuntimeClient } from './runtime-client.js';

const origin = 'http://localhost:5173';
const version = PROTOCOL_VERSION;
const request = () => ({ version, requestId: randomUUID() });

// Use a real loopback socket; no external provider or captured media is involved.
class Client {
  readonly #messages: ServerEvent[] = [];
  readonly #waiting: Array<(event: ServerEvent) => void> = [];

  constructor(readonly socket: WebSocket) {
    socket.on('message', (raw) => {
      const event = serverEventSchema.parse(JSON.parse(raw.toString()));
      const waiter = this.#waiting.shift();
      if (waiter) waiter(event);
      else this.#messages.push(event);
    });
  }

  send(event: ClientEvent): void {
    this.socket.send(JSON.stringify(event));
  }

  next(): Promise<ServerEvent> {
    const message = this.#messages.shift();
    if (message) return Promise.resolve(message);
    return new Promise((resolve) => this.#waiting.push(resolve));
  }

  async authenticate(token: string) {
    const payload = { ...request(), type: 'auth' as const, token };
    this.send(payload);
    return this.next();
  }
}

describe('realtime gateway', () => {
  let app: FastifyInstance | undefined;
  let address: string;
  const sockets: WebSocket[] = [];

  async function start(providers?: PipelineProviders, sessions?: SessionService) {
    const server = buildApp(
      loadConfig({ NODE_ENV: 'test', LOG_LEVEL: 'silent' }),
      providers,
      sessions,
    );
    app = server;
    address = (await server.listen({ host: '127.0.0.1', port: 0 })).replace(/^http/, 'ws');
    return server;
  }

  async function connect(clientOrigin: string = origin) {
    const socket = new WebSocket(`${address}${API_PATHS.websocket}`, { origin: clientOrigin });
    sockets.push(socket);
    const client = new Client(socket);
    await once(socket, 'open');
    return client;
  }

  async function pair(providers?: PipelineProviders, live = false) {
    const server = await start(
      providers ?? { language: null, speech: null, media: true, vision: false },
    );
    const created = server.sessions.create();
    const viewer = server.sessions.pair(created.pairingCode);
    const captureClient = await connect();
    const viewerClient = await connect();
    expect(await captureClient.authenticate(created.token)).toMatchObject({
      type: 'auth.ok',
      role: 'capture',
    });
    expect(await viewerClient.authenticate(viewer.token)).toMatchObject({
      type: 'auth.ok',
      role: 'viewer',
    });
    if (!live) {
      viewerClient.send({ ...request(), type: 'viewer.ready' });
      expect(await viewerClient.next()).toMatchObject({ type: 'ack' });
    }
    return { server, created, viewer, captureClient, viewerClient };
  }

  afterEach(async () => {
    for (const socket of sockets.splice(0)) {
      socket.on('error', () => {});
      socket.terminate();
    }
    await app?.close();
    app = undefined;
    vi.restoreAllMocks();
  });

  it('rejects non-allowlisted origins before upgrade', async () => {
    await start();
    await expect(connect('https://untrusted.example')).rejects.toThrow(/403/);
  });

  it('clears attached context when an idle live viewer leaves and reconnects', async () => {
    const generated = vi.fn();
    const server = await start({
      language: {
        async *stream(input) {
          const data = JSON.parse(input.text);
          if (input.json)
            yield JSON.stringify({ kind: 'answer', question: data.transcript, confidence: 1 });
          else {
            generated(data);
            yield 'Synthetic answer.';
          }
        },
      },
      speech: null,
      media: true,
      vision: false,
      live: true,
    });
    async function open(token: string) {
      const client = await RuntimeClient.open(address, origin);
      sockets.push(client.socket);
      expect(await client.request({ type: 'auth', token })).toMatchObject({ type: 'auth.ok' });
      return client;
    }
    const session = server.sessions.create();
    const viewer = server.sessions.pair(session.pairingCode);
    const capture = await open(session.token);
    const original = await open(viewer.token);
    expect(await original.request({ type: 'live.sync' })).toMatchObject({ type: 'live.snapshot' });
    expect(await capture.request({ type: 'pairing.watch' })).toMatchObject({ mode: 'live' });
    expect(
      await capture.request({ type: 'profile.set', text: 'Synthetic cache profile.' }),
    ).toMatchObject({ type: 'ack' });
    const left = capture.waitFor((event) => event.type === 'pairing.status' && !event.mode);
    original.socket.terminate();
    await left;
    expect(server.sessions.snapshot(session.token).captureState).toBe('idle');

    const replacement = await open(viewer.token);
    expect(await replacement.request({ type: 'live.sync' })).toMatchObject({
      type: 'live.snapshot',
    });
    expect(await capture.request({ type: 'live.enable', authorizedUse: true })).toMatchObject({
      type: 'ack',
    });
    const activation = randomUUID();
    expect(
      await capture.request({
        type: 'capture.state',
        state: 'active',
        source: 'captions',
        authorizedUse: true,
        activation,
      }),
    ).toMatchObject({ type: 'ack' });
    expect(
      await capture.request({
        type: 'input.caption',
        utteranceId: randomUUID(),
        text: 'What is a cache?',
        final: true,
        automatic: true,
        activation,
      }),
    ).toMatchObject({ type: 'ack' });
    await vi.waitFor(() => expect(generated).toHaveBeenCalledOnce());
    expect(generated.mock.calls[0]?.[0]).not.toHaveProperty('authorizedProfile');
  });

  it('revokes the current audio activation when native capture becomes unavailable', async () => {
    const server = await start({
      language: new MockLanguageProvider(),
      speech: { transcribe: async () => 'Synthetic speech.' },
      live: true,
      media: true,
      vision: true,
    });
    const created = server.sessions.create();
    const capture = await RuntimeClient.open(address, origin);
    sockets.push(capture.socket);
    await capture.request({ type: 'auth', token: created.token });
    await capture.request({ type: 'live.controls', action: { type: 'view', view: 'overlay' } });
    await capture.request({ type: 'live.overlay', ready: true });
    const approval = capture.waitFor(
      (event) => event.type === 'live.controls' && event.controls.audio === 'authorization',
    );
    await capture.request({ type: 'live.controls', action: { type: 'audio', enabled: true } });
    const grant = await approval;
    if (grant.type !== 'live.controls') throw new Error('Missing input approval');
    const activation = randomUUID();
    await capture.request({ type: 'live.enable', authorizedUse: true });
    expect(
      await capture.request({
        type: 'capture.state',
        state: 'active',
        source: 'tab_audio',
        authorizedUse: true,
        authorizationRevision: grant.controls.revision,
        activation,
      }),
    ).toMatchObject({ type: 'ack' });
    const active = capture.waitFor(
      (event) => event.type === 'live.controls' && event.controls.audio === 'active',
    );
    await capture.request({ type: 'live.input-ready', input: 'audio', activation });
    const confirmed = await active;
    if (confirmed.type !== 'live.controls') throw new Error('Missing active state');
    const unavailable = capture.waitFor(
      (event) => event.type === 'live.controls' && event.controls.audio === 'unavailable',
    );
    expect(
      await capture.request({
        type: 'live.input-failed',
        input: 'audio',
        revision: confirmed.controls.revision,
      }),
    ).toMatchObject({ type: 'ack' });
    await unavailable;
    expect(await capture.request({ type: 'session.sync' })).toMatchObject({
      type: 'session.snapshot',
      snapshot: { captureState: 'paused' },
    });
    expect(
      await capture.request({
        type: 'input.audio',
        activation,
        chunk: { format: 'pcm_s16le', sampleRate: 16000, channels: 1, sequence: 0, data: 'AAA=' },
      }),
    ).toMatchObject({ type: 'error' });
  });

  it('authorizes the owner workspace independently of an overlay or viewer', async () => {
    const server = await start({
      language: new MockLanguageProvider(),
      speech: { transcribe: async () => 'Synthetic speech.' },
      live: true,
      media: true,
      vision: false,
    });
    const owner = server.sessions.create();
    const capture = await RuntimeClient.open(address, origin);
    sockets.push(capture.socket);
    await capture.request({ type: 'auth', token: owner.token });
    expect(await capture.request({ type: 'live.workspace' })).toMatchObject({
      type: 'live.snapshot',
      live: { cards: [] },
    });
    expect(await capture.request({ type: 'live.enable', authorizedUse: true })).toMatchObject({
      type: 'ack',
    });
    const approved = capture.waitFor(
      (event) => event.type === 'live.controls' && event.controls.audio === 'authorization',
    );
    await capture.request({ type: 'live.controls', action: { type: 'audio', enabled: true } });
    const grant = await approved;
    if (grant.type !== 'live.controls') throw new Error('Missing authorization');
    const activation = randomUUID();
    expect(await capture.request({
      type: 'capture.state',
      state: 'active',
      source: 'tab_audio',
      authorizedUse: true,
      authorizationRevision: grant.controls.revision,
      activation,
    })).toMatchObject({ type: 'ack' });
    expect(await capture.request({ type: 'live.input-ready', input: 'audio', activation })).toMatchObject({ type: 'ack' });
    await capture.request({ type: 'live.controls', action: { type: 'pause' } });
    expect(await capture.request({ type: 'session.sync' })).toMatchObject({
      type: 'session.snapshot',
      snapshot: { captureState: 'paused' },
    });
    await capture.request({ type: 'session.end' });
  });

  it('keeps interactive invited companions synchronized without granting host view or termination controls', async () => {
    const language = new MockLanguageProvider();
    const server = await start({
      language,
      speech: null,
      live: true,
      media: true,
      vision: false,
    });
    const owner = server.sessions.create();
    const capture = await RuntimeClient.open(address, origin);
    sockets.push(capture.socket);
    expect(await capture.request({ type: 'auth', token: owner.token })).toMatchObject({
      type: 'auth.ok',
      role: 'capture',
    });
    expect(await capture.request({ type: 'live.overlay', ready: true })).toMatchObject({
      type: 'live.snapshot',
    });
    expect(
      await capture.request({
        type: 'live.controls',
        action: { type: 'view', view: 'overlay' },
      }),
    ).toMatchObject({ type: 'ack' });

    async function join() {
      const issued = server.sessions.joinInvitation(owner.invitationCode);
      const client = await RuntimeClient.open(address, origin);
      sockets.push(client.socket);
      expect(await client.request({ type: 'auth', token: issued.token })).toMatchObject({
        type: 'auth.ok',
        controls: { view: 'overlay' },
      });
      expect(await client.request({ type: 'live.sync' })).toMatchObject({
        type: 'live.snapshot',
      });
      return client;
    }
    const desktop = await join();
    const phone = await join();
    expect(
      await phone.request({
        type: 'live.controls',
        action: { type: 'view', view: 'companion' },
      }),
    ).toMatchObject({ type: 'error', error: { code: 'FORBIDDEN' } });

    const authorization = capture.waitFor(
      (event) => event.type === 'live.controls' && event.controls.audio === 'authorization',
    );
    expect(await phone.request({ type: 'live.controls', action: { type: 'audio', enabled: true } })).toMatchObject({ type: 'ack' });
    expect(await authorization).toMatchObject({ controls: { audio: 'authorization', view: 'overlay' } });
    expect(await phone.request({ type: 'live.controls', action: { type: 'audio', enabled: false } })).toMatchObject({ type: 'ack' });
    expect(await phone.request({ type: 'live.controls', action: { type: 'session-instructions', text: 'Keep responses clear.' } })).toMatchObject({ type: 'ack' });
    expect(await phone.request({ type: 'profile.set', text: 'Example session context.' })).toMatchObject({ type: 'ack' });
    expect(await phone.request({ type: 'live.controls', action: { type: 'pause' } })).toMatchObject({ type: 'ack' });
    expect(await phone.request({ type: 'live.controls', action: { type: 'resume' } })).toMatchObject({ type: 'ack' });
    const clients = [capture, desktop, phone];
    const completed = clients.map((client) =>
      client.waitFor(
        (event) =>
          event.type === 'live.delta' &&
          event.delta.cards.some(
            (card) => card.question === 'What is a cache?' && card.status === 'completed',
          ),
      ),
    );
    const reply = await desktop.request({
      type: 'ask.action',
      action: {
        type: 'submit',
        authorizedUse: true,
        input: { text: 'What is a cache?', images: [], documents: [] },
      },
    });
    expect(reply).toMatchObject({ type: 'ack' });
    const events = await Promise.all(completed);
    expect(events[1]).toEqual(events[0]);
    expect(events[2]).toEqual(events[0]);
    expect(language.calls).toHaveLength(1);
    const snapshots = await Promise.all(
      clients.map((client) => client.request({ type: 'live.sync' })),
    );
    const live = snapshots.map((event) => {
      if (event.type !== 'live.snapshot') throw new Error('Missing live snapshot');
      return event.live;
    });
    expect(live[1]).toEqual(live[0]);
    expect(live[2]).toEqual(live[0]);
    expect(live[0]?.cards).toMatchObject([
      { question: 'What is a cache?', text: 'Synthetic feedback.', status: 'completed' },
    ]);

    const closed = once(phone.socket, 'close');
    phone.socket.close();
    await closed;
    const paused = desktop.waitFor(
      (event) => event.type === 'live.controls' && Boolean(event.controls.paused),
    );
    await capture.request({ type: 'live.controls', action: { type: 'pause' } });
    expect(await paused).toMatchObject({ controls: { view: 'overlay' } });
    const resumed = desktop.waitFor(
      (event) => event.type === 'live.controls' && !event.controls.paused,
    );
    await capture.request({ type: 'live.controls', action: { type: 'resume' } });
    expect(await resumed).toMatchObject({ controls: { view: 'overlay' } });
    expect(await desktop.request({ type: 'live.sync' })).toMatchObject({
      type: 'live.snapshot',
      live: { cards: live[0]!.cards },
    });

    expect(await desktop.request({ type: 'session.end' })).toMatchObject({
      type: 'error',
      error: { code: 'FORBIDDEN' },
    });
    const ended = desktop.waitFor((event) => event.type === 'session.ended');
    await capture.request({ type: 'session.end' });
    expect(await ended).toMatchObject({ type: 'session.ended' });
  });

  it('switches an overlay-only session to the companion and revokes stale input authorization', async () => {
    const server = await start({
      language: new MockLanguageProvider(),
      speech: { transcribe: async () => 'Synthetic speech.' },
      live: true,
      media: true,
      vision: true,
    });
    const created = server.sessions.create();
    const capture = await RuntimeClient.open(address, origin);
    sockets.push(capture.socket);
    await capture.request({ type: 'auth', token: created.token });
    await capture.request({ type: 'live.controls', action: { type: 'view', view: 'overlay' } });
    const ready = capture.waitFor(
      (event) => event.type === 'live.controls' && event.controls.view === 'overlay',
    );
    expect(await capture.request({ type: 'live.overlay', ready: true })).toMatchObject({
      type: 'live.snapshot',
      live: { cards: [] },
    });
    await ready;
    const overlayGrant = capture.waitFor(
      (event) => event.type === 'live.controls' && event.controls.audio === 'authorization',
    );
    await capture.request({ type: 'live.controls', action: { type: 'audio', enabled: true } });
    const approval = await overlayGrant;
    if (approval.type !== 'live.controls') throw new Error('Missing input approval');
    const authorizationRevision = approval.controls.revision;
    const activation = randomUUID();
    await capture.request({ type: 'live.enable', authorizedUse: true });
    expect(
      await capture.request({
        type: 'capture.state',
        state: 'active',
        source: 'tab_audio',
        withCaptions: true,
        authorizedUse: true,
        authorizationRevision,
        activation,
      }),
    ).toMatchObject({ type: 'ack' });
    expect(
      await capture.request({ type: 'live.input-ready', input: 'audio', activation }),
    ).toMatchObject({ type: 'ack' });
    expect(
      await capture.request({
        type: 'input.caption',
        utteranceId: randomUUID(),
        text: 'What is a cache?',
        automatic: true,
        final: true,
        activation,
      }),
    ).toMatchObject({ type: 'ack' });
    expect(
      await capture.request({
        type: 'input.audio',
        activation,
        chunk: { format: 'pcm_s16le', sampleRate: 16000, channels: 1, sequence: 0, data: 'AAA=' },
      }),
    ).toMatchObject({ type: 'ack' });
    expect(await capture.request({ type: 'live.overlay', ready: false })).toMatchObject({
      type: 'ack',
    });
    expect(await capture.request({ type: 'session.sync' })).toMatchObject({
      type: 'session.snapshot',
      snapshot: { captureState: 'active' },
    });
    expect(
      await capture.request({
        type: 'input.caption',
        utteranceId: randomUUID(),
        text: 'What happens when the overlay closes?',
        automatic: true,
        final: true,
        activation,
      }),
    ).toMatchObject({ type: 'ack' });
    await capture.request({ type: 'live.controls', action: { type: 'view', view: 'companion' } });
    const handoff = await capture.request({ type: 'live.handoff' });
    if (handoff.type !== 'live.handoff') throw new Error('Missing handoff code');
    const redeem = () =>
      server.inject({
        method: 'POST',
        url: API_PATHS.handoff,
        headers: { 'content-type': 'application/json', origin },
        payload: { version, code: handoff.code },
      });
    const viewer = await redeem();
    expect(viewer.statusCode).toBe(200);
    expect((await redeem()).statusCode).toBe(404);
    const companion = await RuntimeClient.open(address, origin);
    sockets.push(companion.socket);
    expect(await companion.request({ type: 'auth', token: viewer.json().token })).toMatchObject({
      type: 'auth.ok',
      controls: { view: 'overlay', requestedView: 'companion', audio: 'active' },
    });
    const switched = capture.waitFor(
      (event) => event.type === 'live.controls' && event.controls.view === 'companion',
    );
    expect(await companion.request({ type: 'live.sync' })).toMatchObject({ type: 'live.snapshot' });
    await switched;
    expect(server.sessions.snapshot(created.token).captureState).toBe('active');
    await companion.request({ type: 'live.controls', action: { type: 'audio', enabled: false } });
    await companion.request({ type: 'live.controls', action: { type: 'audio', enabled: true } });
    expect(
      await capture.request({
        type: 'capture.state',
        state: 'active',
        source: 'tab_audio',
        authorizedUse: true,
        authorizationRevision,
        activation: randomUUID(),
      }),
    ).toMatchObject({ type: 'error', error: { code: 'INVALID_STATE' } });
    expect(
      await capture.request({
        type: 'input.caption',
        utteranceId: randomUUID(),
        text: 'Stale caption.',
        automatic: true,
        final: true,
        activation,
      }),
    ).toMatchObject({ type: 'error', error: { code: 'INVALID_STATE' } });
  });

  it('keeps a coached round out of paired and legacy snapshots and restores it after reconnect', async () => {
    const { server, viewerClient } = await pair();
    const command = {
      ...request(),
      type: 'coach.action',
      action: { kind: 'start', track: 'behavioral' },
    } satisfies ClientEvent;
    viewerClient.send(command);
    expect(await viewerClient.next()).toMatchObject({
      type: 'error',
      error: { code: 'FORBIDDEN' },
    });
    const issued = server.sessions.createPractice(true);
    const participant = await connect();
    expect(await participant.authenticate(issued.token)).not.toHaveProperty('snapshot.round');
    participant.send(command);
    expect(await participant.next()).toMatchObject({
      type: 'coach.snapshot',
      round: { next: { step: 0 } },
    });
    const answer = {
      ...request(),
      type: 'coach.action',
      action: { kind: 'answer', step: 0, text: 'Fictional private content' },
    } satisfies ClientEvent;
    participant.send(answer);
    expect(await participant.next()).toMatchObject({
      type: 'coach.snapshot',
      round: { revision: 1 },
    });
    participant.send(answer);
    expect(await participant.next()).toMatchObject({
      type: 'coach.snapshot',
      round: { revision: 1 },
    });
    participant.send({
      ...request(),
      type: 'coach.action',
      action: { kind: 'answer', step: 3, text: 'Wrong turn' },
    });
    expect(await participant.next()).toMatchObject({
      type: 'error',
      error: { code: 'INVALID_STATE' },
    });
    participant.send({
      ...request(),
      type: 'coach.action',
      action: { kind: 'followup-ai', step: 0 },
    });
    expect(await participant.next()).toMatchObject({
      type: 'error',
      error: { code: 'PROVIDER_UNAVAILABLE' },
    });
    const closed = once(participant.socket, 'close');
    participant.socket.close();
    await closed;
    const resumed = await connect();
    await resumed.authenticate(issued.token);
    resumed.send({ ...request(), type: 'coach.action', action: { kind: 'sync' } });
    expect(await resumed.next()).toMatchObject({
      type: 'coach.snapshot',
      round: { responses: [{ text: 'Fictional private content' }], next: { kind: 'followup' } },
    });
    const other = await connect();
    await other.authenticate(server.sessions.createPractice(true).token);
    other.send({ ...request(), type: 'coach.action', action: { kind: 'sync' } });
    expect(await other.next()).toMatchObject({ type: 'error', error: { code: 'INVALID_STATE' } });
    resumed.send({ ...request(), type: 'session.end' });
    expect(await resumed.next()).toMatchObject({ type: 'ack' });
    expect(await resumed.next()).toMatchObject({ type: 'session.ended' });
    const revoked = await connect();
    expect(await revoked.authenticate(issued.token)).toMatchObject({
      type: 'error',
      error: { code: 'UNAUTHENTICATED' },
    });
  });

  it('issues a standalone viewer credential only after acknowledged local use', async () => {
    const server = await start();
    const create = (authorizedUse: boolean, originHeader?: string) =>
      server.inject({
        method: 'POST',
        url: API_PATHS.practiceSessions,
        headers: originHeader ? { origin: originHeader } : {},
        payload: { version, authorizedUse },
      });
    expect((await create(true)).statusCode).toBe(403);
    expect((await create(true, 'https://untrusted.example')).statusCode).toBe(403);
    expect((await create(false, origin)).statusCode).toBe(400);
    const response = await create(true, origin);
    expect(response.statusCode).toBe(201);
    const { token, sessionId } = response.json();
    expect(Object.keys(response.json()).sort()).toEqual([
      'expiresAt',
      'role',
      'sessionId',
      'token',
    ]);
    const viewer = await connect();
    expect(await viewer.authenticate(token)).toMatchObject({
      type: 'auth.ok',
      role: 'viewer',
      snapshot: { sessionId, captureState: 'unavailable' },
    });
    viewer.send({
      ...request(),
      type: 'capture.state',
      state: 'active',
      source: 'captions',
      authorizedUse: true,
    });
    expect(await viewer.next()).toMatchObject({ type: 'error', error: { code: 'FORBIDDEN' } });
    viewer.send({
      ...request(),
      type: 'practice.debrief',
      track: 'behavioral',
      answers: ['one', ' ', 'three'],
    });
    expect(await viewer.next()).toMatchObject({
      type: 'error',
      error: { code: 'INVALID_MESSAGE' },
    });
    viewer.send({
      ...request(),
      type: 'practice.debrief',
      track: 'behavioral',
      answers: ['one', 'two', 'three'],
    });
    expect(await viewer.next()).toMatchObject({
      type: 'error',
      error: { code: 'PROVIDER_UNAVAILABLE' },
    });
    viewer.send({ ...request(), type: 'session.end' });
    expect(await viewer.next()).toMatchObject({ type: 'ack' });
    expect(await viewer.next()).toMatchObject({ type: 'session.ended' });
    expect(server.sessions.size).toBe(0);
    const revoked = await connect();
    expect(await revoked.authenticate(token)).toMatchObject({
      type: 'error',
      error: { code: 'UNAUTHENTICATED' },
    });
  });

  it('isolates a debrief from paired sessions and sends only the selected rubric and answers', async () => {
    const language = new MockLanguageProvider();
    const { server, captureClient, viewerClient } = await pair({
      language,
      speech: null,
      media: false,
      vision: false,
    });
    const issued = server.sessions.createPractice(true);
    const participant = await connect();
    await participant.authenticate(issued.token);
    const command = {
      ...request(),
      type: 'practice.debrief',
      track: 'technical-communication',
      answers: ['Synthetic decision', 'Synthetic trade-offs', 'Synthetic verification'],
    } satisfies ClientEvent;
    for (const peer of [captureClient, viewerClient]) {
      peer.send(command);
      expect(await peer.next()).toMatchObject({ type: 'error', error: { code: 'FORBIDDEN' } });
    }
    expect(language.calls).toHaveLength(0);
    participant.send(command);
    expect(await participant.next()).toMatchObject({ type: 'ack' });
    expect(await participant.next()).toMatchObject({ type: 'assistant.started' });
    expect(await participant.next()).toMatchObject({ type: 'assistant.delta' });
    expect(await participant.next()).toMatchObject({ type: 'assistant.delta' });
    expect(await participant.next()).toMatchObject({
      type: 'assistant.finished',
      status: 'completed',
    });
    expect(language.calls).toHaveLength(1);
    expect(language.calls[0]?.text).toContain(
      'Explain your reasoning, including constraints and trade-offs.',
    );
    expect(language.calls[0]?.text).toContain('Synthetic verification');
    expect(server.sessions.snapshot(issued.token).answers[0]?.question).toBe(
      'Mock interview debrief',
    );
  });

  it('expires standalone feedback and its credential with the session', async () => {
    let now = Date.now();
    const sessions = new SessionService({ now: () => now });
    await start(undefined, sessions);
    const issued = sessions.createPractice(true);
    const participant = await connect();
    await participant.authenticate(issued.token);
    sessions.mutateSnapshot(issued.sessionId, (snapshot) => {
      snapshot.answers.push({
        id: randomUUID(),
        question: 'Mock interview debrief',
        text: 'Synthetic feedback',
        status: 'completed',
        timestamp: now,
      });
    });
    expect(sessions.snapshot(issued.token).answers).toHaveLength(1);
    now = issued.expiresAt;
    participant.send({ ...request(), type: 'session.sync' });
    expect(await participant.next()).toMatchObject({ type: 'session.ended', reason: 'expired' });
    expect(sessions.size).toBe(0);
    expect(() => sessions.snapshot(issued.token)).toThrow('UNAUTHENTICATED');
  });

  it('notifies a capture subscriber on redemption and recovers the state after reconnect', async () => {
    const server = await start();
    const created = server.sessions.create();
    const capture = await connect();
    await capture.authenticate(created.token);
    const subscription = request();
    capture.send({ ...subscription, type: 'pairing.watch' });
    expect(await capture.next()).toMatchObject({
      type: 'pairing.status',
      requestId: subscription.requestId,
      paired: false,
    });
    const paired = await server.inject({
      method: 'POST',
      url: API_PATHS.pair,
      payload: { version, pairingCode: created.pairingCode },
    });
    expect(paired.statusCode).toBe(200);
    expect(await capture.next()).toEqual({ version, type: 'pairing.status', paired: true });
    const viewer = await connect();
    await viewer.authenticate(paired.json().token);
    viewer.send({ ...request(), type: 'pairing.watch' });
    expect(await viewer.next()).toMatchObject({ type: 'error', error: { code: 'FORBIDDEN' } });

    const closed = once(capture.socket, 'close');
    capture.socket.close();
    await closed;
    const reopened = await connect();
    await reopened.authenticate(created.token);
    reopened.send({ ...request(), type: 'pairing.watch' });
    expect(await reopened.next()).toMatchObject({ type: 'pairing.status', paired: true });
  });

  it('ends both roles when a request discovers session expiry before the sweep', async () => {
    let now = Date.now();
    const sessions = new SessionService({ now: () => now });
    await start(undefined, sessions);
    const issued = sessions.create();
    const paired = sessions.pair(issued.pairingCode);
    const capture = await connect();
    const viewer = await connect();
    await capture.authenticate(issued.token);
    await viewer.authenticate(paired.token);
    now = issued.expiresAt;
    capture.send({ ...request(), type: 'capture.state', state: 'paused' });
    await expect(capture.next()).resolves.toMatchObject({
      type: 'session.ended',
      reason: 'expired',
    });
    await expect(viewer.next()).resolves.toMatchObject({
      type: 'session.ended',
      reason: 'expired',
    });
    expect(sessions.size).toBe(0);
  });

  it('revokes a coached viewer and aborts its pending AI work at expiry', async () => {
    let now = Date.now();
    let stopped = false;
    const sessions = new SessionService({ now: () => now });
    await start(
      {
        media: false,
        vision: false,
        speech: null,
        language: {
          async *stream(_input, signal) {
            try {
              await new Promise<void>((resolve) => {
                if (signal.aborted) resolve();
                else signal.addEventListener('abort', () => resolve(), { once: true });
              });
              yield '0';
            } finally {
              stopped = true;
            }
          },
        },
      },
      sessions,
    );
    const issued = sessions.createPractice(true);
    const participant = await connect();
    await participant.authenticate(issued.token);
    for (const action of [
      { kind: 'start', track: 'behavioral' },
      { kind: 'answer', step: 0, text: 'I made a fictional inventory.' },
      { kind: 'followup-ai', step: 0 },
    ] as const) {
      participant.send({ ...request(), type: 'coach.action', action });
      await expect(participant.next()).resolves.toMatchObject({ type: 'coach.snapshot' });
    }
    now = issued.expiresAt;
    participant.send({ ...request(), type: 'coach.action', action: { kind: 'sync' } });
    await expect(participant.next()).resolves.toMatchObject({
      type: 'session.ended',
      reason: 'expired',
    });
    await vi.waitFor(() => expect(stopped).toBe(true));
    expect(sessions.size).toBe(0);
  });

  it('defaults production origins to empty and rejects wildcard origins', () => {
    expect(loadConfig({ NODE_ENV: 'production' }).wsAllowedOrigins).toEqual([]);
    expect(() => loadConfig({ WS_ALLOWED_ORIGINS: '*' })).toThrow('WS_ALLOWED_ORIGINS');
    expect(loadConfig({ WS_ALLOWED_ORIGINS: 'https://practice.example' }).wsAllowedOrigins).toEqual(
      ['https://practice.example'],
    );
  });

  it('rejects binary frames', async () => {
    await start();
    const client = await connect();
    const closed = once(client.socket, 'close');
    client.socket.send(Buffer.from([0, 1]));
    expect(await client.next()).toMatchObject({
      type: 'error',
      error: { code: 'INVALID_MESSAGE' },
    });
    await closed;
  });

  it('requires authentication as the first message', async () => {
    await start();
    const client = await connect();
    const closed = once(client.socket, 'close');
    client.send({ ...request(), type: 'ping' });
    expect(await client.next()).toMatchObject({
      type: 'error',
      error: { code: 'UNAUTHENTICATED' },
    });
    await closed;
  });

  it('rejects invalid credentials', async () => {
    await start();
    const client = await connect();
    expect(await client.authenticate('A'.repeat(43))).toMatchObject({
      type: 'error',
      error: { code: 'UNAUTHENTICATED' },
    });
  });

  it('authenticates roles and correlates ping and sync replies', async () => {
    const { created, captureClient } = await pair();
    const ping = request();
    captureClient.send({ ...ping, type: 'ping' });
    expect(await captureClient.next()).toEqual({ ...ping, type: 'pong' });
    const sync = request();
    captureClient.send({ ...sync, type: 'session.sync' });
    expect(await captureClient.next()).toMatchObject({
      ...sync,
      type: 'session.snapshot',
      snapshot: { sessionId: created.sessionId, revision: 0, captureState: 'idle' },
    });
  });

  it('rejects a duplicate live connection without evicting the first', async () => {
    const { created, captureClient } = await pair();
    const duplicate = await connect();
    expect(await duplicate.authenticate(created.token)).toMatchObject({
      type: 'error',
      error: { code: 'INVALID_STATE' },
    });
    captureClient.send({ ...request(), type: 'ping' });
    expect(await captureClient.next()).toMatchObject({ type: 'pong' });
  });

  it('rejects viewer capture-state commands', async () => {
    const { viewerClient } = await pair();
    viewerClient.send({
      ...request(),
      type: 'capture.state',
      state: 'active',
      source: 'captions',
      authorizedUse: true,
    });
    expect(await viewerClient.next()).toMatchObject({
      type: 'error',
      error: { code: 'FORBIDDEN' },
    });
  });

  it('requires consent and rejects media outside the approved source', async () => {
    const { captureClient, viewerClient } = await pair();
    captureClient.send({
      ...request(),
      type: 'capture.state',
      state: 'active',
      source: 'captions',
    });
    expect(await captureClient.next()).toMatchObject({
      type: 'error',
      error: { code: 'INVALID_STATE' },
    });
    captureClient.send({
      ...request(),
      type: 'capture.state',
      state: 'active',
      source: 'captions',
      authorizedUse: true,
    });
    expect(await captureClient.next()).toMatchObject({ type: 'ack' });
    await captureClient.next();
    await viewerClient.next();
    captureClient.send({
      ...request(),
      type: 'input.audio',
      chunk: {
        format: 'pcm_s16le',
        channels: 1,
        sampleRate: 16000,
        sequence: 0,
        data: 'AAA=',
      },
    });
    expect(await captureClient.next()).toMatchObject({
      type: 'error',
      error: { code: 'INVALID_STATE' },
    });
  });

  it('broadcasts revisioned capture state and deduplicates requests', async () => {
    const { captureClient, viewerClient } = await pair();
    const message = {
      ...request(),
      type: 'capture.state' as const,
      state: 'active' as const,
      source: 'captions' as const,
      authorizedUse: true as const,
    };
    captureClient.send(message);
    expect(await captureClient.next()).toMatchObject({ type: 'ack', requestId: message.requestId });
    const update = { version, type: 'capture.updated', revision: 1, state: 'active' };
    expect(await captureClient.next()).toEqual(update);
    expect(await viewerClient.next()).toEqual(update);
    captureClient.send({ ...message, state: 'paused' });
    expect(await captureClient.next()).toMatchObject({ type: 'ack' });
    captureClient.send({ ...request(), type: 'session.sync' });
    expect(await captureClient.next()).toMatchObject({
      type: 'session.snapshot',
      snapshot: { revision: 1, captureState: 'active' },
    });
  });

  it('pauses capture on disconnect and does not automatically resume it', async () => {
    const { created, captureClient, viewerClient } = await pair();
    captureClient.send({
      ...request(),
      type: 'capture.state',
      state: 'active',
      source: 'captions',
      authorizedUse: true,
    });
    await captureClient.next();
    await captureClient.next();
    await viewerClient.next();
    captureClient.socket.terminate();
    expect(await viewerClient.next()).toMatchObject({
      type: 'capture.updated',
      revision: 2,
      state: 'paused',
    });
    const reconnected = await connect();
    expect(await reconnected.authenticate(created.token)).toMatchObject({
      type: 'auth.ok',
      snapshot: { revision: 2, captureState: 'paused' },
    });
  });

  it('pauses active capture when the live viewer leaves before automatic answering is armed', async () => {
    const { captureClient, viewerClient, viewer } = await pair(
      {
        language: new MockLanguageProvider(),
        speech: null,
        media: true,
        vision: false,
        live: true,
      },
      true,
    );
    viewerClient.send({ ...request(), type: 'live.sync' });
    expect(await viewerClient.next()).toMatchObject({
      type: 'live.snapshot',
      live: { armed: false },
    });
    captureClient.send({
      ...request(),
      type: 'capture.state',
      state: 'active',
      source: 'captions',
      activation: randomUUID(),
      authorizedUse: true,
    });
    await captureClient.next();
    await captureClient.next();
    await viewerClient.next();
    viewerClient.socket.terminate();
    expect(await captureClient.next()).toMatchObject({ type: 'capture.updated', state: 'paused' });
    const reconnected = await connect();
    expect(await reconnected.authenticate(viewer.token)).toMatchObject({
      type: 'auth.ok',
      snapshot: { captureState: 'paused' },
    });
  });

  it('rejects unavailable processing without accepting media or text', async () => {
    const { captureClient, viewerClient } = await pair();
    captureClient.send({
      ...request(),
      type: 'input.caption',
      utteranceId: randomUUID(),
      text: 'Synthetic',
      final: true,
    });
    expect(await captureClient.next()).toMatchObject({
      type: 'error',
      error: { code: 'INVALID_STATE' },
    });
    viewerClient.send({ ...request(), type: 'input.manual', text: 'Synthetic practice input' });
    expect(await viewerClient.next()).toMatchObject({
      type: 'error',
      error: { code: 'PROVIDER_UNAVAILABLE' },
    });
  });

  it('streams an explicit manual practice request and synchronizes its answer', async () => {
    const language = new MockLanguageProvider();
    const { viewerClient } = await pair({ language, speech: null, media: false, vision: false });
    const message = {
      ...request(),
      type: 'input.manual' as const,
      text: 'Synthetic practice request',
    };
    viewerClient.send(message);
    expect(await viewerClient.next()).toMatchObject({ type: 'ack', requestId: message.requestId });
    expect(await viewerClient.next()).toMatchObject({ type: 'assistant.started', revision: 1 });
    expect(await viewerClient.next()).toMatchObject({ type: 'assistant.delta', revision: 2 });
    expect(await viewerClient.next()).toMatchObject({ type: 'assistant.delta', revision: 3 });
    expect(await viewerClient.next()).toMatchObject({
      type: 'assistant.finished',
      revision: 4,
      status: 'completed',
    });
    viewerClient.send(message);
    expect(await viewerClient.next()).toMatchObject({ type: 'ack', requestId: message.requestId });
    viewerClient.send({ ...request(), type: 'session.sync' });
    expect(await viewerClient.next()).toMatchObject({
      type: 'session.snapshot',
      snapshot: { revision: 4, answers: [{ text: 'Synthetic feedback.', status: 'completed' }] },
    });
    expect(language.calls).toHaveLength(1);
  });

  it('streams authorized image batches without enabling video and deduplicates request IDs', async () => {
    const calls: GenerationInput[] = [];
    const server = await start({
      language: {
        async *stream(input) {
          calls.push(structuredClone(input));
          yield 'Synthetic ';
          yield 'analysis.';
        },
      },
      speech: null,
      media: true,
      vision: true,
      live: true,
    });
    const created = server.sessions.create();
    const capture = await RuntimeClient.open(address, origin);
    sockets.push(capture.socket);
    await capture.request({ type: 'auth', token: created.token });
    await capture.request({ type: 'live.sync' });
    const frames = await Promise.all(
      ['red', 'blue'].map(async (background) => ({
        mimeType: 'image/png' as const,
        data: (
          await sharp({ create: { width: 48, height: 48, channels: 3, background } })
            .png()
            .toBuffer()
        ).toString('base64'),
      })),
    );
    const selection = 'const x = 1;\n    return x;';
    const payload = {
      ...request(),
      type: 'input.analyze',
      authorizedUse: true,
      input: { kind: 'screenshots', images: frames, instruction: 'Compare the two screenshots.' },
    };
    const sameRequest = () => {
      const ack = capture.waitFor(
        (event) => 'requestId' in event && event.requestId === payload.requestId,
      );
      capture.socket.send(JSON.stringify(payload));
      return ack;
    };
    const accepted = await sameRequest();
    expect(accepted).toMatchObject({ type: 'ack', analysisId: expect.any(String) });
    expect(await sameRequest()).toEqual(accepted);
    const viewer = server.sessions.pair(created.pairingCode);
    const companion = await RuntimeClient.open(address, origin);
    sockets.push(companion.socket);
    await companion.request({ type: 'auth', token: viewer.token });
    await expect(companion.request({ type: 'live.sync' })).resolves.toMatchObject({
      type: 'live.snapshot',
      live: {
        capabilities: { speech: 'off', vision: 'off' },
        cards: [
          {
            status: 'completed',
            attachmentCount: 2,
            source: 'screenshots',
            text: 'Synthetic analysis.',
          },
        ],
      },
    });
    expect(calls).toHaveLength(1);
    expect(JSON.parse(calls[0]!.text)).toMatchObject({
      instruction: 'Compare the two screenshots.',
    });
    const images = calls[0]!.images!;
    expect(images).toHaveLength(2);
    const pixels = await Promise.all(
      images.map(async ({ data }) => [
        ...(await sharp(Buffer.from(data, 'base64')).raw().toBuffer()).subarray(0, 3),
      ]),
    );
    expect(pixels[0]![0]).toBeGreaterThan(pixels[0]![2]!);
    expect(pixels[1]![2]).toBeGreaterThan(pixels[1]![0]!);
    const text = {
      type: 'input.analyze',
      authorizedUse: true,
      input: { kind: 'selection', text: selection },
    } as const;
    await expect(companion.request(text)).resolves.toMatchObject({
      type: 'error',
      error: { code: 'FORBIDDEN' },
    });
    await expect(capture.request(text)).resolves.toMatchObject({ type: 'ack' });
    expect(JSON.parse(calls[1]!.text)).toMatchObject({ selection });
    await expect(
      capture.request({ type: 'live.controls', action: { type: 'pause' } }),
    ).resolves.toMatchObject({ type: 'ack' });
    await expect(capture.request(text)).resolves.toMatchObject({
      type: 'error',
      error: { code: 'INVALID_STATE' },
    });
  });

  it('rejects vision requests on a text-only session before provider use', async () => {
    const server = await start({
      language: new MockLanguageProvider(),
      speech: null,
      media: true,
      vision: false,
      live: true,
    });
    const capture = await RuntimeClient.open(address, origin);
    sockets.push(capture.socket);
    await capture.request({ type: 'auth', token: server.sessions.create().token });
    expect(
      await capture.request({
        type: 'input.analyze',
        authorizedUse: true,
        input: { kind: 'screenshots', images: [{ mimeType: 'image/jpeg', data: 'YmFk' }] },
      }),
    ).toMatchObject({ type: 'error', error: { providerIssue: 'disabled-capability' } });
  });

  it('shares mixed Ask AI requests, retains variants, and transcribes only the requesting socket', async () => {
    const calls: GenerationInput[] = [];
    const transcribe = vi.fn(async (wav: Uint8Array) => {
      expect(Buffer.from(wav.slice(0, 4)).toString()).toBe('RIFF');
      return 'Synthetic voice question?';
    });
    const server = await start({
      language: {
        async *stream(input) {
          calls.push(structuredClone(input));
          yield 'Synthetic answer.';
        },
      },
      speech: { transcribe },
      media: true,
      vision: true,
      live: true,
    });
    const created = server.sessions.create();
    const capture = await RuntimeClient.open(address, origin);
    const viewer = await RuntimeClient.open(address, origin);
    sockets.push(capture.socket, viewer.socket);
    await capture.request({ type: 'auth', token: created.token });
    await capture.request({ type: 'live.sync' });
    await viewer.request({ type: 'auth', token: server.sessions.pair(created.pairingCode).token });
    await viewer.request({ type: 'live.sync' });

    await expect(
      viewer.request({
        type: 'live.controls',
        action: {
          type: 'answer-preferences',
          preferences: {
            ...defaultAnswerPreferences,
            mode: 'on-demand',
            tone: 'technical',
            language: 'French',
          },
        },
      }),
    ).resolves.toMatchObject({ type: 'ack' });

    await expect(
      viewer.request({
        type: 'ask.action',
        action: {
          type: 'generate',
          authorizedUse: true,
        },
      }),
    ).resolves.toMatchObject({ type: 'error', error: { code: 'NO_ANSWER_CONTEXT' } });
    const image = await sharp({
      create: {
        width: 32,
        height: 32,
        channels: 3,
        background: 'red',
      },
    })
      .png()
      .toBuffer();
    const reply = await viewer.request({
      type: 'ask.action',
      action: {
        type: 'submit',
        authorizedUse: true,
        input: {
          text: 'Explain the combined fixture.',
          selection: 'const hi = 1;\n  export { hi };',
          images: [{ mimeType: 'image/png', data: image.toString('base64') }],
          documents: [
            { name: 'notes.md', data: Buffer.from('Synthetic document').toString('base64') },
          ],
        },
      },
    });
    if (reply.type !== 'ack' || !reply.analysisId) throw new Error(JSON.stringify(reply));
    await expect
      .poll(() => capture.request({ type: 'live.sync' }))
      .toMatchObject({
        type: 'live.snapshot',
        live: {
          cards: [
            { id: reply.analysisId, status: 'completed', documentCount: 1, attachmentCount: 1 },
          ],
        },
      });
    expect(calls[0]?.image?.mimeType).toBe('image/jpeg');
    expect(JSON.parse(calls[0]!.text)).toMatchObject({
      selectedText: 'const hi = 1;\n  export { hi };',
      documents: [{ name: 'notes.md', text: 'Synthetic document' }],
      preferences: { tone: 'technical', language: 'French' },
    });

    await expect(
      capture.request({
        type: 'ask.action',
        action: {
          type: 'refine',
          operation: 'regenerate',
          answerId: reply.analysisId,
          authorizedUse: true,
        },
      }),
    ).resolves.toMatchObject({ type: 'ack' });
    await expect
      .poll(() => viewer.request({ type: 'live.sync' }))
      .toMatchObject({
        type: 'live.snapshot',
        live: {
          cards: [
            {
              parentId: reply.analysisId,
              status: 'completed',
              documentCount: 1,
              attachmentCount: 1,
            },
            { id: reply.analysisId, status: 'completed' },
          ],
        },
      });
    const pcm = Buffer.alloc(3200, 1).toString('base64');
    await expect(
      viewer.request({
        type: 'ask.action',
        action: {
          type: 'voice',
          authorizedUse: true,
          pcm,
        },
      }),
    ).resolves.toMatchObject({ type: 'ask.transcript', text: 'Synthetic voice question?' });
    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(2);

    await capture.request({ type: 'live.controls', action: { type: 'pause' } });
    await expect(
      viewer.request({
        type: 'ask.action',
        action: {
          type: 'voice',
          authorizedUse: true,
          pcm,
        },
      }),
    ).resolves.toMatchObject({ type: 'error', error: { code: 'INVALID_STATE' } });
    expect(transcribe).toHaveBeenCalledTimes(1);
  });

  it('can end a session over HTTP and notifies each connected role', async () => {
    const { server, created, viewer, captureClient, viewerClient } = await pair();
    const end = (token: string, origin?: string) =>
      server.inject({
        method: 'POST',
        url: '/api/sessions/end',
        headers: {
          authorization: `Bearer ${token}`,
          ...(origin && { origin }),
        },
        payload: {},
      });
    expect((await end(created.token, 'https://unapproved.test')).statusCode).toBe(403);
    expect((await end('invalid')).statusCode).toBe(401);
    expect((await end(created.token)).statusCode).toBe(204);
    const ended = { type: 'session.ended', reason: 'requested' };
    expect(await viewerClient.next()).toMatchObject(ended);
    expect(await captureClient.next()).toMatchObject(ended);
    expect((await end(viewer.token)).statusCode).toBe(401);

    const unconnected = server.sessions.create();
    expect((await end(unconnected.token)).statusCode).toBe(204);
    expect(() => server.sessions.authenticate(unconnected.token)).toThrow('UNAUTHENTICATED');
  });

  it('ends both roles and invalidates their credentials', async () => {
    const { server, created, viewer, captureClient, viewerClient } = await pair();
    const ending = request();
    viewerClient.send({ ...ending, type: 'session.end' });
    expect(await viewerClient.next()).toEqual({ ...ending, type: 'ack' });
    // Both credentials must already be invalid when the acknowledgement arrives.
    expect(() => server.sessions.authenticate(created.token)).toThrow('UNAUTHENTICATED');
    expect(() => server.sessions.authenticate(viewer.token)).toThrow('UNAUTHENTICATED');
    const ended = { version, type: 'session.ended', reason: 'requested', revision: 1 };
    expect(await viewerClient.next()).toEqual(ended);
    expect(await captureClient.next()).toEqual(ended);
  });

  it('closes a connection that exceeds its message-rate limit', async () => {
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const { captureClient } = await pair();
    for (let index = 0; index < 30; index++) captureClient.send({ ...request(), type: 'ping' });
    for (let index = 0; index < 29; index++)
      expect(await captureClient.next()).toMatchObject({ type: 'pong' });
    expect(await captureClient.next()).toMatchObject({
      type: 'error',
      error: { code: 'RATE_LIMITED' },
    });
  });

  it('rejects a reconnect after the capture grace period', async () => {
    let now = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const { created, captureClient, viewerClient } = await pair();
    captureClient.send({
      ...request(),
      type: 'capture.state',
      state: 'active',
      source: 'captions',
      authorizedUse: true,
    });
    await captureClient.next();
    await captureClient.next();
    await viewerClient.next();
    captureClient.socket.terminate();
    await viewerClient.next();
    now += LIMITS.reconnectWindowMs + 1;
    const client = await connect();
    expect(await client.authenticate(created.token)).toMatchObject({
      type: 'error',
      error: { code: 'UNAUTHENTICATED' },
    });
  });
});
