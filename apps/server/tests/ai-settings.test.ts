import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { aiSettingsFailureSchema, aiSettingsPaths, PROTOCOL_VERSION } from '@shadow-mind/shared';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { SecretStore, purgeSecretFiles } from '../src/settings/secret-store.js';

const origin = `chrome-extension://${'a'.repeat(32)}`;
const token = randomBytes(32).toString('base64url');
const storageKey = randomBytes(32).toString('base64url');
const groqKey = 'fictional-env-groq';
const openAiKey = 'fictional-saved-openai';
let directory: string;
let path: string;
let app: FastifyInstance;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'shadow-ai-'));
  path = join(directory, 'ai.secrets');
});
afterEach(async () => {
  await app?.close();
  await rm(directory, { recursive: true, force: true });
  vi.unstubAllGlobals();
});

function config(customEndpoint?: string) {
  return loadConfig({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    WS_ALLOWED_ORIGINS: origin,
    AI_SETTINGS_PATH: path,
    AI_MANAGED_CUSTOM_ENDPOINT: customEndpoint,
    AI_SETTINGS_KEY: storageKey,
    AI_ADMIN_TOKEN: token,
    AI_ENABLED: 'true',
    AI_MEDIA_ENABLED: 'true',
    AI_VISION_ENABLED: 'true',
    AI_LIVE_ENABLED: 'true',
    AI_BASE_URL: 'https://api.groq.com/openai/v1',
    AI_LLM_MODEL: 'qwen/qwen3.8-27b',
    AI_API_KEY: groqKey,
    AI_STT_MODEL: 'whisper-large-v3-turbo',
  });
}

function post(url: string, payload = {}, credential = token, from = origin) {
  return app.inject({
    method: 'POST',
    url,
    payload,
    headers: {
      origin: from,
      'content-type': 'application/json',
      authorization: `Bearer ${credential}`,
    },
  });
}

function sse(...values: object[]) {
  return new Response(values.map((value) => `data: ${JSON.stringify(value)}\n\n`).join(''), {
    headers: { 'content-type': 'text/event-stream' },
  });
}

function mockProviders() {
  const requests: Array<{ target: URL; headers: Headers; data?: Record<string, unknown> }> = [];
  const fetch = vi.fn(async (raw: string, init: RequestInit) => {
    const target = new URL(raw);
    const headers = new Headers(init.headers);
    const credential =
      headers.get('authorization') ?? headers.get('x-api-key') ?? headers.get('x-goog-api-key');
    if (credential?.includes('fictional-rejected'))
      return new Response('fictional upstream error body', { status: 401 });
    if (credential?.includes('fictional-unpaid'))
      return Response.json(
        { error: { code: 'insufficient_quota', message: 'Fictional private detail' } },
        { status: 429 },
      );
    const data =
      typeof init.body === 'string'
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : undefined;
    requests.push({ target, headers, ...(data && { data }) });
    if (data?.model === 'not-available')
      return Response.json({ error: { code: 'model_not_found' } }, { status: 404 });
    const image = JSON.stringify(data ?? {}).match(/image\/jpeg|image_url|"type":"image"/);
    const word = image ? 'red' : 'ready';
    if (target.pathname.endsWith('audio/transcriptions')) return Response.json({ text: '' });
    if (target.hostname === 'generativelanguage.googleapis.com') {
      const reply = (text: string) => ({
        candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }],
      });
      if (JSON.stringify(data).includes('audio/wav'))
        return Response.json(reply('{"transcript":""}'));
      return target.pathname.endsWith(':streamGenerateContent')
        ? sse(reply(word))
        : Response.json(reply(JSON.stringify({ word })));
    }
    if (target.hostname === 'api.anthropic.com') {
      return data?.stream
        ? sse(
            { type: 'content_block_delta', delta: { type: 'text_delta', text: word } },
            { type: 'message_delta', delta: { stop_reason: 'end_turn' } },
            { type: 'message_stop' },
          )
        : Response.json({
            stop_reason: 'end_turn',
            content: [{ type: 'text', text: JSON.stringify({ word }) }],
          });
    }
    return data?.stream
      ? new Response(
          'data: {"choices":[{"finish_reason":"stop","delta":{"content":"ready"}}]}\n\ndata: [DONE]\n\n',
          { headers: { 'content-type': 'text/event-stream' } },
        )
      : Response.json({
          choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ word }) } }],
        });
  });
  vi.stubGlobal('fetch', fetch);
  return requests;
}

it('restricts the popup history surface to each installation and validates retention', async () => {
  app = buildApp({ ...config(), knowledgeDirectory: join(directory, 'knowledge') });
  const first = randomBytes(32).toString('hex');
  const second = randomBytes(32).toString('hex');
  const route = '/api/history/popup';
  expect((await post(route, { type: 'settings' }, first)).json()).toEqual({ days: 0, count: 0 });
  expect((await post(route, { type: 'retention', days: 7 }, first)).json()).toEqual({ days: 7, count: 0 });
  expect((await post(route, { type: 'settings' }, second)).json()).toEqual({ days: 0, count: 0 });
  expect((await post(route, { type: 'list', query: '', page: 0 }, first)).json()).toEqual({ rows: [], more: false });
  expect((await post(route, { type: 'retention', days: 1 }, first)).statusCode).toBe(400);
  expect((await post(route, { type: 'settings' }, first, 'https://untrusted.example')).statusCode).toBe(403);
  expect((await post(route, { type: 'settings' }, '')).statusCode).toBe(401);
  expect((await post(route, { type: 'clear' }, first)).json()).toEqual({ ok: true });
});

it('uses a personal key only in its own session and keeps shared administration protected', async () => {
  const requests = mockProviders();
  app = buildApp(config());
  const personalProvider = { primary: 'openai', key: 'fictional-personal-openai', model: 'personal-model' };
  const body = { version: PROTOCOL_VERSION, intent: 'pair', personalProvider };
  expect((await post('/api/sessions', body, '', 'https://untrusted.example')).statusCode).toBe(403);
  expect((await post('/api/ai/personal/test', { ...personalProvider, endpoint: 'https://untrusted.example' }, '')).statusCode).toBe(400);
  expect((await post('/api/ai/personal/test', personalProvider, '')).statusCode).toBe(200);
  expect(requests.every(item => item.target.hostname === 'api.openai.com')).toBe(true);
  const own = await post('/api/sessions', body, '');
  expect(own.statusCode).toBe(201);
  expect(own.body).not.toContain(personalProvider.key);
  const personal = app.sessions.providers(own.json().sessionId);
  const shared = app.sessions.providers(app.sessions.create().sessionId);
  expect(personal).not.toBe(shared);
  expect((await post(aiSettingsPaths.settings, {}, '')).statusCode).toBe(401);
  expect((await post(aiSettingsPaths.settings)).json()).toMatchObject({ primary: 'groq' });
});

it('pins provider bundles and restores saved precedence after restart', async () => {
  const requests = mockProviders();
  app = buildApp(config());
  const original = (
    await post('/api/sessions', { version: PROTOCOL_VERSION, intent: 'pair' })
  ).json();
  const prior = app.sessions.providers(original.sessionId);
  const read = await post(aiSettingsPaths.settings);
  expect(read.json()).toMatchObject({ primary: 'groq', credentials: { groq: 'environment' } });
  const command = { action: 'save', revision: 0, primary: 'openai', speech: null, key: openAiKey };
  const saved = await post(aiSettingsPaths.change, command);
  expect(saved.statusCode).toBe(200);
  expect(saved.body).not.toContain(openAiKey);
  expect(saved.body).not.toContain(groqKey);
  expect(app.sessions.providers(original.sessionId)).toBe(prior);
  const next = app.sessions.create();
  expect(app.sessions.providers(next.sessionId)).not.toBe(prior);
  expect(requests.map((item) => item.target.hostname)).toEqual(Array(5).fill('api.openai.com'));
  expect((await readFile(path)).includes(Buffer.from(openAiKey))).toBe(false);
  expect((await post(aiSettingsPaths.change, command)).statusCode).toBe(409);
  expect((await post(aiSettingsPaths.change, { action: 'purge', revision: 1 })).statusCode).toBe(
    409,
  );
  await app.close();
  app = buildApp(config());
  const state = (await post(aiSettingsPaths.settings)).json();
  expect(state).toMatchObject({
    primary: 'openai',
    credentials: { openai: 'saved', groq: 'environment' },
  });
  const rejected = await post(aiSettingsPaths.change, {
    ...command,
    revision: 1,
    key: 'fictional-rejected',
  });
  expect(rejected.json()).toEqual({ reason: 'invalid-key' });
  expect((await post(aiSettingsPaths.settings)).json().revision).toBe(1);
  const unpaid = await post(aiSettingsPaths.change, {
    ...command,
    revision: 1,
    key: 'fictional-unpaid',
  });
  expect(unpaid.json()).toEqual({ reason: 'billing' });
  expect((await post(aiSettingsPaths.settings)).json().revision).toBe(1);
  const purged = await post(aiSettingsPaths.change, { action: 'purge', revision: 1 });
  expect(purged.json()).toMatchObject({ primary: null, capabilities: { language: false } });
  expect(new SecretStore(path, storageKey).load()).toEqual({
    revision: 2,
    credentials: {},
    purged: true,
  });
});

it('requires scoped admin authorization, persists removal and restores fallback only on reset', async () => {
  app = buildApp(config());
  const capture = app.sessions.create();
  const viewer = app.sessions.pair(capture.pairingCode);
  expect((await post(aiSettingsPaths.settings, {}, capture.token)).statusCode).toBe(401);
  expect(
    (await post(aiSettingsPaths.change, { action: 'purge', revision: 0 }, viewer.token)).statusCode,
  ).toBe(401);
  expect(
    (await post(aiSettingsPaths.settings, {}, token, 'https://unrelated.test')).statusCode,
  ).toBe(403);
  const response = await post(aiSettingsPaths.change, {
    action: 'remove',
    provider: 'groq',
    revision: 0,
  });
  expect(response.json()).toMatchObject({
    credentials: { groq: 'removed' },
    capabilities: { language: false },
  });
  await app.close();
  app = buildApp(config());
  const persisted = await post(aiSettingsPaths.settings);
  expect(persisted.json()).toMatchObject({
    credentials: { groq: 'removed' },
    capabilities: { audio: false },
  });
  const reset = await post(aiSettingsPaths.change, { action: 'reset', revision: 1 });
  expect(reset.json()).toMatchObject({
    credentials: { groq: 'environment' },
    capabilities: { audio: true },
  });
});

it('uses native Claude and Gemini adapters and reuses stored speech credentials', async () => {
  const requests = mockProviders();
  app = buildApp(config());
  const save = (revision: number, primary: string, speech: string | null, key: string) =>
    post(aiSettingsPaths.change, { action: 'save', revision, primary, speech, key });
  expect((await save(0, 'groq', null, 'fictional-groq')).statusCode).toBe(200);
  expect((await save(1, 'gemini', null, 'fictional-gemini')).json().capabilities.audio).toBe(true);
  expect((await save(2, 'claude', null, 'fictional-claude')).json().capabilities).toMatchObject({
    captions: true,
    vision: true,
    audio: false,
  });
  expect((await save(3, 'claude', 'gemini', 'fictional-claude')).json().capabilities.audio).toBe(
    true,
  );
  expect(
    requests.some(
      (entry) =>
        entry.headers.get('x-goog-api-key') === 'fictional-gemini' &&
        JSON.stringify(entry.data).includes('audio/wav'),
    ),
  ).toBe(true);
  expect(
    requests.some(
      (entry) =>
        entry.headers.get('x-api-key') === 'fictional-claude' && !!entry.data?.output_config,
    ),
  ).toBe(true);
});

it('fails closed on corrupted storage and the offline purge leaves other files intact', async () => {
  const store = new SecretStore(path, storageKey);
  store.save({ revision: 1, primary: 'openai', credentials: { openai: openAiKey } });
  const unrelated = join(directory, 'unrelated');
  await writeFile(unrelated, 'keep');
  purgeSecretFiles(path);
  expect(await readFile(unrelated, 'utf8')).toBe('keep');
  expect(store.load().revision).toBe(0);
  await writeFile(path, 'unrelated-contents', { mode: 0o600 });
  expect(() => purgeSecretFiles(path)).toThrow();
  app = buildApp(config());
  expect((await post(aiSettingsPaths.capabilities)).json().configuration).toBe('unavailable');
});

it('tests a draft without saving it and restores the verified model after a restart', async () => {
  const requests = mockProviders();
  app = buildApp(config());
  const draft = {
    action: 'test',
    revision: 0,
    primary: 'openai',
    speech: null,
    key: openAiKey,
    model: 'fixture-model',
  };
  expect((await post(aiSettingsPaths.change, draft)).statusCode).toBe(200);
  expect(requests.filter(({ data }) => data).every(({ data }) => data?.model === draft.model)).toBe(
    true,
  );
  expect((await post(aiSettingsPaths.settings)).json()).toMatchObject({
    revision: 0,
    primary: 'groq',
  });
  await expect(readFile(path)).rejects.toMatchObject({ code: 'ENOENT' });
  expect((await post(aiSettingsPaths.change, { ...draft, model: 'not-available' })).json()).toEqual(
    {
      reason: 'model-unavailable',
    },
  );
  expect((await post(aiSettingsPaths.change, { ...draft, model: 'bad model' })).statusCode).toBe(
    400,
  );
  expect((await post(aiSettingsPaths.change, { ...draft, action: 'save' })).json()).toMatchObject({
    revision: 1,
    primary: 'openai',
    model: draft.model,
  });
  await app.close();
  app = buildApp(config());
  const provider = app.sessions.providers(app.sessions.create().sessionId)?.language;
  expect(provider).toBeTruthy();
  for await (const _text of provider!.stream(
    { system: 'Synthetic', text: 'Synthetic' },
    new AbortController().signal,
  )) {
    expect(_text).toBe('ready');
  }
  expect(requests.at(-1)?.data?.model).toBe(draft.model);
});

it('sends only the custom credential to the exact operator-approved endpoint', async () => {
  const endpoint = 'https://provider.example.test/v1';
  const requests = mockProviders();
  app = buildApp(config(endpoint));
  const draft = {
    action: 'save',
    revision: 0,
    primary: 'openai',
    speech: null,
    model: 'fixture-model',
  };
  expect((await post(aiSettingsPaths.change, { ...draft, key: openAiKey })).statusCode).toBe(200);
  requests.length = 0;
  const custom = { ...draft, revision: 1, endpoint };
  const missing = await post(aiSettingsPaths.change, custom);
  expect(aiSettingsFailureSchema.parse(missing.json())).toEqual({ reason: 'missing-key' });
  expect(missing.statusCode).toBe(422);
  expect(
    (
      await post(aiSettingsPaths.change, {
        ...custom,
        endpoint: 'https://other.example.test/v1',
        key: 'custom-fixture-key',
      })
    ).json(),
  ).toEqual({ reason: 'endpoint-not-allowed' });
  expect(requests).toHaveLength(0);
  const saved = await post(aiSettingsPaths.change, { ...custom, key: 'custom-fixture-key' });
  expect(saved.json()).toMatchObject({
    endpoint,
    custom: { endpoint, credential: 'saved' },
    capabilities: { audio: false },
  });
  expect(saved.body).not.toContain('custom-fixture-key');
  expect(requests).toHaveLength(4);
  for (const { target, headers } of requests) {
    expect(target.toString()).toBe(endpoint + '/chat/completions');
    expect(headers.get('authorization')).toBe('Bearer custom-fixture-key');
  }
  await app.close();
  app = buildApp(config('https://replacement.example.test/v1'));
  expect((await post(aiSettingsPaths.settings)).json()).toMatchObject({
    capabilities: { configuration: 'unavailable', language: false },
    custom: { credential: 'missing' },
  });
});
