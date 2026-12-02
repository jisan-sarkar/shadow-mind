import assert from 'node:assert/strict';
import {
  API_PATHS,
  PROTOCOL_VERSION,
  createSessionResponseSchema,
  pairSessionResponseSchema,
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

  const created = await post(API_PATHS.sessions, { authorizedUse: true });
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
  const ended = capture.waitFor((event) => event.type === 'session.ended');
  assert.equal((await companion.request({ type: 'session.end' })).type, 'ack');
  await ended;
  const revoked = await connect();
  const response = await revoked.request({ type: 'auth', token });
  assert.equal(response.type, 'error');
  assert.equal(response.error.code, 'UNAUTHENTICATED');
  console.log(
    'Compose passed: gateway, health, pairing, WebSocket, cleanup and credential revocation.',
  );
} finally {
  for (const client of clients) client.socket.terminate();
}
