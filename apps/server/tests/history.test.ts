import { randomBytes, randomUUID } from 'node:crypto';
import { readFile, readdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultHistorySettings, millisecondsPerDay } from '@shadow-mind/shared';
import type { UsageRecord } from '@shadow-mind/shared';
import { it, expect } from 'vitest';
import { Archive } from '../src/history/archive.js';
import { aggregate, exportArchive, search } from '../src/history/queries.js';
import {
  Meter,
  normalizeUsage,
  observeUsage,
  priceUsage,
  startAttempt,
} from '../src/history/usage.js';
import { routeLanguage, selectRoute } from '../src/history/routing.js';

const secret = () => randomBytes(32).toString('hex');
const account = (archive: Archive, key: string) =>
  archive.authorized(archive.redeem(archive.access(key)));
const attempt = (overrides: Partial<UsageRecord> = {}): UsageRecord => ({
  id: randomUUID(),
  sessionId: randomUUID(),
  at: Date.now(),
  provider: 'local',
  model: 'sample',
  kind: 'ask',
  status: 'completed',
  durationMs: 90,
  firstTextMs: 15,
  input: 1000,
  output: 500,
  cached: 500,
  reasoning: 200,
  cost: null,
  ...overrides,
});

it('opts in, retains encrypted text across restart, searches it and isolates dashboard owners', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'shadow-history-'));
  const key = secret();
  const session = randomUUID();
  let archive = new Archive(directory);
  try {
    const owner = account(archive, key);
    expect(archive.installation(key)).toBe(owner);
    expect(archive.entries(archive.installation(secret()))).toEqual([]);
    const ticket = archive.access(key);
    archive.redeem(ticket);
    expect(() => archive.redeem(ticket)).toThrow('UNAUTHENTICATED');
    expect(archive.settings(owner)).toEqual(defaultHistorySettings);
    const optedOutSession = randomUUID();
    archive.bind(optedOutSession, key);
    archive.settings(owner, { ...defaultHistorySettings, historyDays: 7, transcripts: true });
    archive.observe(
      optedOutSession,
      {
        armed: true,
        revision: 1,
        notice: null,
        cards: [
          {
            id: randomUUID(),
            question: 'Opt-out fixture',
            text: 'Private fixture',
            status: 'completed',
            createdAt: Date.now(),
          },
        ],
      },
      'automatic',
    );
    archive.end(optedOutSession, true);
    expect(archive.entries(owner)).toEqual([]);
    archive.bind(session, key);
    archive.state(session, true);
    archive.observe(
      session,
      {
        armed: true,
        revision: 1,
        notice: null,
        cards: [
          {
            id: randomUUID(),
            question: 'How does OrchidCache work?',
            text: 'The α-cache expires in three minutes.',
            status: 'completed',
            createdAt: Date.now(),
            source: 'ask',
          },
        ],
        conversation: {
          entries: [
            {
              id: randomUUID(),
              text: 'ব্যক্তিগত fixture',
              source: 'caption',
              speaker: 'unknown',
              final: true,
              timestamp: Date.now(),
            },
          ],
        },
      },
      'automatic',
      'Test profile',
    );
    archive.end(session, true);
    archive.close();
    const files = await readdir(join(directory, 'index'));
    expect(files).toHaveLength(1);
    expect((await readFile(join(directory, 'index', files[0]!))).includes('OrchidCache')).toBe(
      false,
    );
    archive = new Archive(directory);
    const after = account(archive, key);
    expect(search(archive, after, { type: 'list', query: 'three minutes' }).rows[0]).toMatchObject({
      id: session,
      status: 'completed',
      match: { source: 'ask' },
    });
    expect(search(archive, after, { type: 'list', query: 'ব্যক্তিগত' }).rows[0]?.match?.view).toBe(
      'transcript',
    );
    expect(() => archive.read(account(archive, secret()), session)).toThrow('SESSION_UNAVAILABLE');
    const row = archive.read(after, session);
    archive.write(after, { ...row, title: 'Renamed', summary: 'Synthetic summary' });
    archive.clear(after, 'transcripts');
    expect(archive.read(after, session)).toMatchObject({ title: 'Renamed', transcript: [] });
    expect(archive.read(after, session).summary).toBeUndefined();
    archive.delete(after, [session]);
    expect(search(archive, after, { type: 'list' }).rows).toEqual([]);
  } finally {
    archive.close();
    await rm(directory, { recursive: true, force: true });
  }
});

it('uses only eligible retained transcript text for titles and clears derived metadata', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'shadow-history-privacy-'));
  const archive = new Archive(directory);
  const key = secret();
  const session = randomUUID();
  try {
    const owner = account(archive, key);
    archive.settings(owner, { ...defaultHistorySettings, historyDays: 7 });
    archive.bind(session, key);
    const old = {
      id: randomUUID(),
      text: 'Unretained private transcript',
      source: 'caption' as const,
      speaker: 'unknown' as const,
      final: true,
      timestamp: Date.now() - 1000,
    };
    archive.settings(owner, { ...archive.settings(owner), transcripts: true });
    const retained = { ...old, id: randomUUID(), text: 'Retained fixture', timestamp: Date.now() };
    archive.observe(
      session,
      {
        armed: true,
        revision: 1,
        notice: null,
        cards: [],
        conversation: { entries: [old, retained] },
      },
      'automatic',
    );
    archive.end(session, true);
    const row = archive.read(owner, session);
    expect(row.title).toBe(retained.text);
    expect(row.transcript).toEqual([retained]);
    const item = {
      task: 'Fixture task',
      assignee: null,
      due: null,
      priority: null,
      completed: false,
    };
    archive.write(owner, {
      ...row,
      summary: 'Derived fixture',
      actions: [
        { ...item, id: randomUUID(), origin: 'ai' },
        { ...item, id: randomUUID(), origin: 'edited' },
        { ...item, id: randomUUID(), origin: 'manual' },
      ],
    });
    archive.clear(owner, 'transcripts');
    expect(archive.read(owner, session)).toMatchObject({
      title: 'Untitled session',
      transcript: [],
      actions: [{ origin: 'manual' }],
    });
    expect(archive.read(owner, session).summary).toBeUndefined();
  } finally {
    archive.close();
    await rm(directory, { recursive: true, force: true });
  }
});

it('paginates search, applies expiry and exports only authorized text with CSV formula protection', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'shadow-history-'));
  const archive = new Archive(directory);
  try {
    const owner = account(archive, secret());
    archive.settings(owner, { ...defaultHistorySettings, historyDays: 7 });
    const now = Date.now();
    const id = randomUUID();
    const session = {
      id,
      title: 'Example',
      startedAt: now,
      endedAt: now,
      durationMs: 20,
      status: 'completed' as const,
      mode: 'automatic' as const,
      cards: [
        {
          id: randomUUID(),
          question: '=IMPORTXML("test")',
          text: 'বাংলা and `code`',
          status: 'completed' as const,
          createdAt: now,
        },
      ],
      transcript: [],
    };
    archive.write(owner, session);
    for (let i = 0; i < 17; i++)
      archive.write(owner, { ...session, id: randomUUID(), startedAt: now - i * 1000 });
    archive.write(owner, {
      ...session,
      id: randomUUID(),
      title: 'Expired',
      startedAt: now - 8 * millisecondsPerDay,
      endedAt: now - 8 * millisecondsPerDay,
    });
    archive.flush();
    expect(search(archive, owner, { type: 'list', page: 0 })).toMatchObject({
      more: true,
      rows: expect.any(Array),
    });
    expect(search(archive, owner, { type: 'list', page: 1 }).rows).toHaveLength(3);
    expect(search(archive, owner, { type: 'list', query: 'Expired' }).rows).toEqual([]);
    for (const format of ['txt', 'md', 'json', 'csv'] as const) {
      const output = exportArchive(archive.read(owner, id), [], {
        type: 'export',
        id,
        format,
        scope: 'session',
        timestamps: false,
        labels: false,
        sources: false,
        usage: false,
      });
      expect(output.filename).toMatch(new RegExp(format + '$'));
      expect(output.content).toContain('বাংলা');
      expect(output.content).not.toMatch(/apiKey|authorization/i);
      if (format === 'csv') expect(output.content).toContain('"\'=IMPORTXML');
    }
  } finally {
    archive.close();
    await rm(directory, { recursive: true, force: true });
  }
});

it('normalizes provider usage, preserves estimate pricing and measures separately retried attempts', async () => {
  expect(
    normalizeUsage({
      usage: {
        prompt_tokens: 100,
        completion_tokens: 20,
        prompt_tokens_details: { cached_tokens: 10 },
      },
    }),
  ).toEqual({ input: 100, output: 20, cached: 10 });
  expect(
    normalizeUsage({
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 4, thoughtsTokenCount: 2 },
    }),
  ).toEqual({ input: 10, output: 6, reasoning: 2 });
  expect(
    normalizeUsage({ usage: { input_tokens: 10, cache_read_input_tokens: 30, output_tokens: 5 } }),
  ).toEqual({ input: 40, output: 5, cached: 30 });
  const pricing = [
    { provider: 'local', model: 'sample', input: 2, output: 4, cached: 1, effective: '2000-01-01' },
  ];
  expect(priceUsage(attempt(), pricing).cost).toBeCloseTo(0.0035);
  expect(priceUsage(attempt({ model: 'unpriced' }), pricing).cost).toBeNull();
  const observations: UsageRecord[] = [];
  let counted = 0;
  const meter = new Meter(() => ({
    settings: () => ({ ...defaultHistorySettings, usageDays: 7 }),
    before: () => {
      counted++;
    },
    record: (row) => {
      observations.push(row);
    },
  }));
  for await (const text of meter
    .language(randomUUID(), 'ask', {
      async *stream() {
        const first = startAttempt('https://api.openai.com/v1', 'first')!;
        first.failure = 'RATE_LIMITED';
        startAttempt('https://api.groq.com/openai/v1', 'next');
        observeUsage({ usage: { prompt_tokens: 10, completion_tokens: 3 } });
        yield 'ok';
      },
    })
    .stream({ system: 'fixture', text: 'fixture' }, new AbortController().signal))
    expect(text).toBe('ok');
  expect(counted).toBe(2);
  expect(observations).toMatchObject([
    { provider: 'openai', model: 'first', status: 'failed' },
    { provider: 'groq', model: 'next', status: 'completed', input: 10, output: 3 },
  ]);
  expect(aggregate(observations, { type: 'usage', zone: 'Asia/Dhaka' })).toMatchObject({
    total: 2,
    cost: null,
    p95: null,
    unknownCost: 2,
    completed: 1,
    failed: 1,
  });
});

it('preserves the fixed model and excludes images, structured requests and oversized context from routing', () => {
  const route = {
    provider: {
      async *stream() {
        yield 'Sample';
      },
    },
    maxInputCharacters: 50,
    capabilities: { text: true, streaming: true },
  } as const;
  const input = { system: 'Rules', text: 'Define a B-tree.' };
  expect(selectRoute(input, 'fixed', route)).toBe(false);
  expect(selectRoute(input, 'balanced', route)).toBe(true);
  expect(selectRoute({ ...input, text: 'x'.repeat(55) }, 'speed', route)).toBe(false);
  expect(selectRoute({ ...input, json: true }, 'cost', route)).toBe(false);
  expect(
    selectRoute({ ...input, images: [{ mimeType: 'image/jpeg', data: 'test' }] }, 'speed', route),
  ).toBe(false);
});

it('uses the authorized alternative inside a real metered stream only when pricing favors it', async () => {
  const stub = (name: string) => ({
    async *stream() {
      yield name;
    },
  });
  const primary = stub('primary');
  const secondary = stub('alternative');
  const routed = routeLanguage(
    primary,
    {
      provider: secondary,
      maxInputCharacters: 500,
      capabilities: { text: true, streaming: true },
    },
    3000,
    { provider: 'compatible', primary: 'a', alternative: 'b' },
  );
  const date = '2024-01-01';
  const primaryPrice = { provider: 'compatible', model: 'a', input: 2, output: 4, effective: date };
  const alternativePrice = {
    provider: 'compatible',
    model: 'b',
    input: 1,
    output: 2,
    effective: date,
  };
  const run = async (settings: typeof defaultHistorySettings) => {
    const meter = new Meter(() => ({
      settings: () => settings,
      before: () => {},
      record: () => {},
    }));
    const result: string[] = [];
    for await (const chunk of meter
      .language(randomUUID(), 'ask', routed)
      .stream({ system: 'Fixture', text: 'Define a cache.' }, AbortSignal.timeout(3000)))
      result.push(chunk);
    return result.join('');
  };
  expect(
    await run({
      ...defaultHistorySettings,
      routing: 'cost',
      prices: [primaryPrice, alternativePrice],
    }),
  ).toBe('alternative');
  expect(await run({ ...defaultHistorySettings, routing: 'cost', prices: [primaryPrice] })).toBe(
    'primary',
  );
  expect(
    await run({
      ...defaultHistorySettings,
      routing: 'fixed',
      prices: [primaryPrice, alternativePrice],
    }),
  ).toBe('primary');
});

it('enforces request limits independently of analytics retention', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'shadow-history-'));
  const archive = new Archive(directory);
  try {
    const key = secret();
    const owner = account(archive, key);
    const session = randomUUID();
    archive.settings(owner, { ...defaultHistorySettings, dailyLimit: 1, sessionLimit: 1 });
    archive.bind(session, key);
    archive.enforce(session);
    const model = archive.meter.language(session, 'ask', {
      async *stream() {
        yield 'ok';
      },
    });
    const read = async () => {
      for await (const text of model.stream(
        { system: 'fixture', text: 'fixture' },
        AbortSignal.timeout(3000),
      ))
        expect(text).toBe('ok');
    };
    await read();
    expect(() => archive.enforce(session)).toThrow('USAGE_LIMIT');
    await expect(read()).rejects.toThrow('USAGE_LIMIT');
    expect(archive.usage(owner)).toEqual([]);
  } finally {
    archive.close();
    await rm(directory, { recursive: true, force: true });
  }
});
