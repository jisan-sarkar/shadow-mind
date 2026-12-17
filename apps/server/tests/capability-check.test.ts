import { randomUUID } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { protectCapabilities } from '../src/providers/capability-check.js';
import { providerError, providerFailure } from '../src/providers/provider-failure.js';
import { ProviderRequestRejected, ProviderTransport } from '../src/providers/types.js';
import type { PipelineProviders, ProviderCapability } from '../src/providers/types.js';
import { RuntimeClient } from './runtime-client.js';

const origin = 'http://localhost:5173';
const fixtures: PipelineProviders = {
  language: {
    async *stream() {
      yield 'synthetic';
    },
  },
  speech: {
    async transcribe() {
      return 'synthetic';
    },
  },
  media: true,
  live: true,
  vision: true,
};
let app: ReturnType<typeof buildApp> | undefined;
const clients: RuntimeClient[] = [];
afterEach(async () => {
  for (const client of clients.splice(0)) client.socket.terminate();
  await app?.close();
  app = undefined;
});

it('deduplicates checks per verified capability and refreshes after invalidation', async () => {
  const probe = vi.fn(async () => {});
  const bundle = protectCapabilities(fixtures, false, probe);
  await Promise.all([
    bundle.validateCapability!('language'),
    bundle.validateCapability!('language'),
  ]);
  expect(probe).toHaveBeenCalledTimes(1);
  await bundle.validateCapability!('vision');
  expect(probe).toHaveBeenCalledTimes(2);
  bundle.invalidateCapability!('vision');
  await bundle.validateCapability!('vision');
  expect(probe).toHaveBeenCalledTimes(3);
  await bundle.validateCapability!('language');
  expect(probe).toHaveBeenCalledTimes(3);
});

it('uses actionable provider reasons without returning upstream error text', () => {
  expect(
    [401, 402, 403, 404, 422, 500].map((status) =>
      providerFailure(new ProviderRequestRejected(status)),
    ),
  ).toEqual([
    'invalid-key',
    'billing',
    'provider-access',
    'model-unavailable',
    'model-unavailable',
    'provider-unavailable',
  ]);
  expect(providerFailure(new DOMException('secret upstream detail', 'TimeoutError'))).toBe(
    'timeout',
  );
});

it('keeps quota exhaustion distinct from throttling during provider backoff', async () => {
  const request = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(
      Response.json(
        { error: { code: 'insufficient_quota', message: 'private upstream diagnostic' } },
        { status: 429, headers: { 'retry-after': '60' } },
      ),
    );
  try {
    const transport = new ProviderTransport({
      baseUrl: 'https://provider.example',
      model: 'synthetic',
      apiKey: '',
      timeoutMs: 1000,
    });
    const signal = new AbortController().signal;
    for (let attempt = 0; attempt < 2; attempt++) {
      const failure = await transport.post('test', '{}', signal).catch(providerFailure);
      expect(failure).toBe('billing');
    }
    expect(request).toHaveBeenCalledTimes(1);
  } finally {
    request.mockRestore();
  }
});

it('recognizes an invalid API key reported inside a Gemini bad-request response', async () => {
  const request = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(
      Response.json(
        { error: { code: 400, details: [{ reason: 'API_KEY_INVALID' }] } },
        { status: 400 },
      ),
    );
  try {
    const transport = new ProviderTransport({
      baseUrl: 'https://provider.example',
      model: 'synthetic',
      apiKey: '',
      timeoutMs: 1000,
    });
    const failure = await transport
      .post('test', '{}', new AbortController().signal)
      .catch(providerFailure);
    expect(failure).toBe('invalid-key');
  } finally {
    request.mockRestore();
  }
});

async function pair(bundle: PipelineProviders) {
  const server = buildApp(loadConfig({ NODE_ENV: 'test', LOG_LEVEL: 'silent' }), bundle);
  app = server;
  const address = await server.listen({ host: '127.0.0.1', port: 0 });
  const capture = await RuntimeClient.open(address, origin);
  const viewer = await RuntimeClient.open(address, origin);
  clients.push(capture, viewer);
  const created = server.sessions.create();
  const paired = server.sessions.pair(created.pairingCode);
  await capture.request({ type: 'auth', token: created.token });
  await viewer.request({ type: 'auth', token: paired.token });
  await viewer.request({ type: 'live.sync' });
  return { server, capture, viewer, id: created.sessionId };
}

it('keeps captions usable when audio credentials fail and rejects Vision before granting it', async () => {
  const probe = vi.fn(async (_bundle: PipelineProviders, capability: ProviderCapability) => {
    if (capability === 'audio') throw new ProviderRequestRejected(401);
    if (capability === 'vision') throw new ProviderRequestRejected(404);
  });
  const { server, capture, viewer, id } = await pair(protectCapabilities(fixtures, false, probe));
  expect(await capture.request({ type: 'live.enable', authorizedUse: true })).toMatchObject({
    type: 'ack',
  });
  expect(
    await capture.request({
      type: 'capture.state',
      state: 'active',
      source: 'tab_audio',
      activation: randomUUID(),
      authorizedUse: true,
    }),
  ).toMatchObject({ type: 'error', error: { providerIssue: 'invalid-key' } });
  expect(server.sessions.captureStateById(id)).toBe('idle');
  expect(
    await capture.request({
      type: 'capture.state',
      state: 'active',
      source: 'captions',
      activation: randomUUID(),
      authorizedUse: true,
    }),
  ).toMatchObject({ type: 'ack' });
  const activation = randomUUID();
  expect(await capture.request({ type: 'vision.set', activation })).toMatchObject({
    type: 'error',
    error: { providerIssue: 'model-unavailable' },
  });
  const snapshot = await viewer.request({ type: 'live.sync' });
  expect(snapshot).toMatchObject({
    type: 'live.snapshot',
    live: {
      capabilities: { speech: 'captions', vision: 'off' },
    },
  });
  expect(probe.mock.calls.map(([, capability]) => capability)).toEqual([
    'language',
    'audio',
    'vision',
  ]);
});

it('does not grant Vision when the operator pauses during verification', async () => {
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const { capture, viewer } = await pair({
    ...fixtures,
    async validateCapability(capability) {
      if (capability === 'vision') {
        started.resolve();
        await release.promise;
      }
    },
  });
  const activation = capture.request({ type: 'vision.set', activation: randomUUID() });
  await started.promise;
  expect(await capture.request({ type: 'capture.state', state: 'paused' })).toMatchObject({
    type: 'ack',
  });
  release.resolve();
  expect(await activation).toMatchObject({ type: 'error', error: { code: 'INVALID_STATE' } });
  expect(await viewer.request({ type: 'live.sync' })).toMatchObject({
    type: 'live.snapshot',
    live: { capabilities: { vision: 'off' } },
  });
});

it('preserves a saved verification without probing on the next activation', async () => {
  const probe = vi.fn(async () => {
    throw providerError('provider-unavailable');
  });
  const { capture } = await pair(protectCapabilities(fixtures, true, probe));
  expect(await capture.request({ type: 'vision.set', activation: randomUUID() })).toMatchObject({
    type: 'ack',
  });
  expect(probe).not.toHaveBeenCalled();
});
