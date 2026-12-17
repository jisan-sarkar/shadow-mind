import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { chromium, expect } from '@playwright/test';
import {
  API_PATHS,
  PROTOCOL_VERSION,
  createSessionResponseSchema,
  defaultHistorySettings,
  historyAccessPath,
  historyPath,
  historySettingsSchema,
  knowledgeCredentialSchema,
  knowledgePath,
  knowledgeReplySchema,
  pairSessionResponseSchema,
  viewerSessionResponseSchema,
} from '@shadow-mind/shared';
import type { KnowledgeCommand } from '@shadow-mind/shared';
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

async function checkBrowser() {
  const response = await post(API_PATHS.sessions, { intent: 'pair' });
  assert.equal(response.status, 201);
  const { token, pairingCode } = createSessionResponseSchema.parse(await response.json());
  const capture = await connect();
  assert.equal((await capture.request({ type: 'auth', token })).type, 'auth.ok');
  const browser = await chromium.launch({ channel: 'chromium' });
  try {
    const page = await browser.newPage({ baseURL: base });
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.name));
    await page.addInitScript(() => {
      const violations: string[][] = [];
      Object.defineProperty(window, 'policyViolations', { value: violations });
      window.addEventListener('securitypolicyviolation', (event) => {
        violations.push([event.effectiveDirective, event.blockedURI, event.sourceFile]);
      });
    });
    assert.equal((await page.goto('/live'))?.status(), 200);
    const code = page.getByLabel('Pairing code');
    await expect(code).toBeFocused();
    await code.fill(pairingCode);
    await code.press('Enter');
    await expect(page.getByRole('region', { name: 'Live answers' })).toBeFocused();
    const ended = capture.waitFor((event) => event.type === 'session.ended');
    void ended.catch(() => {});
    page.once('dialog', (dialog) => void dialog.accept());
    await page.getByRole('button', { name: 'End Session' }).click();
    await expect(code).toBeFocused();
    await ended;
    assert.deepEqual(errors, []);
    assert.deepEqual(await page.evaluate(() => Reflect.get(window, 'policyViolations')), []);
  } finally {
    await browser.close();
  }
}

async function checkKnowledgeVolume() {
  const credential = randomBytes(32).toString('hex');
  const write = (command: KnowledgeCommand) =>
    fetch(new URL(knowledgePath, base), {
      method: 'POST',
      headers: {
        origin: 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        authorization: `Bearer ${credential}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(command),
      signal: AbortSignal.timeout(5000),
    });
  const stored = await write({
    type: 'save-profile',
    profile: { name: 'Synthetic Compose profile' },
  });
  assert.equal(stored.status, 200);
  const [created] = knowledgeReplySchema.parse(await stored.json()).profiles;
  assert(created);
  const read = await write({ type: 'list' });
  assert.equal(read.status, 200);
  assert.deepEqual(knowledgeReplySchema.parse(await read.json()).profiles, [created]);
  assert.equal((await write({ type: 'delete-profile', id: created.id })).status, 200);
}

async function checkHistoryVolume() {
  const credential = randomBytes(32).toString('hex');
  const command = (path: string, token: string, data: object, origin = base) =>
    fetch(new URL(path, base), {
      method: 'POST',
      headers: { origin, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(5000),
    });
  const dashboard = async () => {
    const access = await command(
      historyAccessPath,
      credential,
      {},
      'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    );
    assert.equal(access.status, 200);
    const { ticket } = (await access.json()) as { ticket: unknown };
    const redeem = await command(
      `${historyPath}/redeem`,
      knowledgeCredentialSchema.parse(ticket),
      {},
    );
    assert.equal(redeem.status, 200);
    const { token } = (await redeem.json()) as { token: unknown };
    return knowledgeCredentialSchema.parse(token);
  };
  assert.equal((await command(historyPath, credential, { type: 'settings' })).status, 401);
  const settings = { ...defaultHistorySettings, historyDays: 7, usageDays: 7 };
  const saved = await command(historyPath, await dashboard(), {
    type: 'settings',
    value: settings,
  });
  assert.equal(saved.status, 200);
  const reopened = await command(historyPath, await dashboard(), { type: 'settings' });
  assert.equal(reopened.status, 200);
  assert.deepEqual(historySettingsSchema.parse(await reopened.json()), settings);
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

  // The practice protocol remains available to clients after the companion UI moved to /live.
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
  await checkBrowser();
  await checkKnowledgeVolume();
  await checkHistoryVolume();
  console.log(
    'Compose passed gateway, browser pairing, practice API, WebSocket, credential revocation, and encrypted knowledge and history writes.',
  );
} finally {
  for (const client of clients) client.socket.terminate();
}
