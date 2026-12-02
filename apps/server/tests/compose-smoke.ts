import assert from 'node:assert/strict';
import {
  API_PATHS,
  PROTOCOL_VERSION,
  createSessionResponseSchema,
  pairSessionResponseSchema,
  viewerSessionResponseSchema,
} from '@shadow-mind/shared';
import { RuntimeClient } from './runtime-client.js';

const base = process.argv[2] ?? 'http://127.0.0.1:18080';
const clients: RuntimeClient[] = [];

async function connect() {
  const client = await RuntimeClient.open(base);
  clients.push(client);
  return client;
}

async function post(path: string, data: object) {
  return fetch(new URL(path, base), {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: base },
    body: JSON.stringify({ version: PROTOCOL_VERSION, ...data }),
    signal: AbortSignal.timeout(5000),
  });
}

try {
  const page = await fetch(base, { signal: AbortSignal.timeout(5000) });
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy') ?? '', /default-src 'self'/);
  assert.equal(
    (await fetch(new URL('/health', base), { signal: AbortSignal.timeout(5000) })).status,
    200,
  );

  const created = await post(API_PATHS.sessions, { intent: 'pair' });
  assert.equal(created.status, 201);
  const { token, pairingCode } = createSessionResponseSchema.parse(await created.json());
  const capture = await connect();
  assert.equal((await capture.request({ type: 'auth', token })).type, 'auth.ok');
  assert.equal((await capture.request({ type: 'pairing.watch' })).type, 'pairing.status');
  const redeemed = capture.waitFor(
    (event) => event.type === 'pairing.status' && event.paired && !event.requestId,
  );
  const paired = await post(API_PATHS.pair, { pairingCode });
  assert.equal(paired.status, 200);
  const viewer = pairSessionResponseSchema.parse(await paired.json());
  await redeemed;
  assert.equal((await post(API_PATHS.pair, { pairingCode })).status, 404);
  const companion = await connect();
  assert.equal((await companion.request({ type: 'auth', token: viewer.token })).type, 'auth.ok');
  assert.equal((await companion.request({ type: 'ping' })).type, 'pong');
  const livePage = await fetch(new URL('/live', base), { signal: AbortSignal.timeout(5000) });
  assert.equal(livePage.status, 200);
  const live = await companion.request({ type: 'live.sync' });
  assert.equal(live.type, 'live.snapshot');
  assert.equal(live.live.armed, false);
  const liveDisabled = await capture.request({ type: 'live.enable', authorizedUse: true });
  assert.equal(liveDisabled.type, 'error');
  assert.equal(liveDisabled.error.code, 'PROVIDER_UNAVAILABLE');
  const ended = capture.waitFor((event) => event.type === 'session.ended');
  assert.equal((await companion.request({ type: 'session.end' })).type, 'ack');
  await ended;
  const revoked = await connect();
  const response = await revoked.request({ type: 'auth', token });
  assert.equal(response.type, 'error');
  assert.equal(response.error.code, 'UNAUTHENTICATED');

  const practicePage = await fetch(new URL('/practice', base), {
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(practicePage.status, 200);
  const practice = await post(API_PATHS.practiceSessions, { authorizedUse: true });
  assert.equal(practice.status, 201);
  const practiceSession = viewerSessionResponseSchema.parse(await practice.json());
  const participant = await connect();
  const authenticated = await participant.request({ type: 'auth', token: practiceSession.token });
  assert.equal(authenticated.type, 'auth.ok');
  assert.equal(authenticated.role, 'viewer');
  assert.equal(authenticated.snapshot.captureState, 'unavailable');
  const disabled = await participant.request({
    type: 'practice.debrief',
    track: 'behavioral',
    answers: ['Synthetic context', 'Synthetic action', 'Synthetic outcome'],
  });
  assert.equal(disabled.type, 'error');
  assert.equal(disabled.error.code, 'PROVIDER_UNAVAILABLE');
  const coached = await participant.request({
    type: 'coach.action',
    action: { kind: 'start', track: 'behavioral' },
  });
  assert.equal(coached.type, 'coach.snapshot');
  assert.equal(coached.round.next.kind, 'answer');
  assert.equal((await participant.request({ type: 'session.end' })).type, 'ack');
  console.log(
    'Compose passed: gateway, health, pairing, standalone practice, WebSocket, cleanup and credential revocation.',
  );
} finally {
  for (const client of clients) client.socket.terminate();
}
