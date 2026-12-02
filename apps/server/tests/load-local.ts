import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import type { LanguageProvider } from '../src/providers/types.js';
import { CONNECTION_LIMITS } from '../src/realtime/connections.js';
import { RuntimeClient } from './runtime-client.js';

const durationSeconds = Number(process.argv[2] ?? 60);
const liveMode = process.argv.includes('--live');
assert(Number.isInteger(durationSeconds) && durationSeconds >= 5 && durationSeconds <= 300);
const origin = 'http://127.0.0.1:5173';
const clients: RuntimeClient[] = [];
const viewers: RuntimeClient[] = [];
const captures: RuntimeClient[] = [];
const latencies: number[] = [];
let running = 0;
let peakJobs = 0;
let rejected = 0;
let peakRss = process.memoryUsage.rss();
const baselineRss = peakRss;

const language: LanguageProvider = {
  async *stream(input, signal) {
    if (input.json) {
      const { transcript } = JSON.parse(input.text) as { transcript: string };
      yield JSON.stringify({ kind: 'answer', question: transcript, confidence: 1 });
      return;
    }
    running++;
    peakJobs = Math.max(peakJobs, running);
    try {
      for (let index = 0; index < 4; index++) {
        await delay(60, undefined, { signal });
        yield 'Synthetic feedback. '.repeat(100);
      }
    } finally {
      running--;
    }
  },
};
const server = buildApp(loadConfig({ NODE_ENV: 'test', LOG_LEVEL: 'silent' }), {
  language,
  speech: null,
  media: liveMode,
  vision: false,
  live: liveMode,
});
const address = await server.listen({ host: '127.0.0.1', port: 0 });
const stats = setInterval(() => {
  peakRss = Math.max(peakRss, process.memoryUsage.rss());
}, 100);

async function connect(token: string) {
  const client = await RuntimeClient.open(address, origin);
  clients.push(client);
  assert.equal((await client.request({ type: 'auth', token })).type, 'auth.ok');
  return client;
}

async function practice(client: RuntimeClient, signal: AbortSignal) {
  const started = performance.now();
  const response = await client.request({ type: 'input.manual', text: 'Synthetic load prompt' });
  if (response.type === 'error') {
    assert.equal(response.error.code, 'BACKPRESSURE');
    rejected++;
    return;
  }
  assert.equal(response.type, 'ack');
  const finished = await client.waitFor((event) => event.type === 'assistant.finished', signal);
  assert(finished.type === 'assistant.finished' && finished.status === 'completed');
  latencies.push(performance.now() - started);
}

async function liveQuestion(index: number, batch: number, signal: AbortSignal) {
  const capture = captures[index]!;
  const viewer = viewers[index]!;
  const question = `How would you measure synthetic service ${batch}?`;
  const started = performance.now();
  const completed = viewer.waitFor(
    (event) =>
      event.type === 'live.snapshot' &&
      event.live.cards.some((card) => card.question === question && card.status === 'completed'),
    signal,
  );
  const response = await capture.request({
    type: 'input.caption',
    utteranceId: randomUUID(),
    text: question,
    final: true,
    automatic: true,
  });
  assert.equal(response.type, 'ack');
  const result = await completed;
  assert(result.type === 'live.snapshot');
  assert.equal(result.live.cards.filter((card) => card.question === question).length, 1);
  latencies.push(performance.now() - started);
}

try {
  for (let index = 0; index < CONNECTION_LIMITS.maxPerIp / 2; index++) {
    const created = server.sessions.create();
    const paired = server.sessions.pair(created.pairingCode);
    captures.push(await connect(created.token));
    viewers.push(await connect(paired.token));
    if (liveMode) {
      assert.equal((await viewers.at(-1)!.request({ type: 'live.sync' })).type, 'live.snapshot');
      assert.equal(
        (await captures.at(-1)!.request({ type: 'live.enable', authorizedUse: true })).type,
        'ack',
      );
      assert.equal(
        (
          await captures.at(-1)!.request({
            type: 'capture.state',
            state: 'active',
            source: 'captions',
            authorizedUse: true,
          })
        ).type,
        'ack',
      );
    }
  }
  await assert.rejects(RuntimeClient.open(address, origin), /429/);
  const start = performance.now();
  const interval = liveMode ? 21_000 : 9_000;
  for (let elapsed = 0; elapsed < durationSeconds * 1000; elapsed += interval) {
    if (elapsed > 0) await delay(Math.max(0, start + elapsed - performance.now()));
    const signal = AbortSignal.timeout(5000);
    if (liveMode) {
      await Promise.all(
        viewers.map((_viewer, index) => liveQuestion(index, elapsed / interval, signal)),
      );
    } else {
      const ordered = elapsed % 18000 === 0 ? viewers : [...viewers].reverse();
      await Promise.all(ordered.map((viewer) => practice(viewer, signal)));
    }
    await Promise.all(
      clients.map(async (client) => {
        assert.equal((await client.request({ type: 'ping' })).type, 'pong');
      }),
    );
  }
  await delay(Math.max(0, start + durationSeconds * 1000 - performance.now()));
  assert.equal(peakJobs, 4);
  assert.equal(running, 0);
  assert.equal(rejected, liveMode ? 0 : latencies.length);
  for (const viewer of viewers) {
    const snapshot = await viewer.request({ type: 'session.sync' });
    assert.equal(snapshot.type, 'session.snapshot');
    assert(snapshot.snapshot.answers.every((answer) => answer.status === 'completed'));
    assert.equal((await viewer.request({ type: 'session.end' })).type, 'ack');
  }
  assert.equal(server.sessions.size, 0);
  latencies.sort((a, b) => a - b);
  const p95 = latencies[Math.ceil(latencies.length * 0.95) - 1] ?? 0;
  const mib = (bytes: number) => Math.round(bytes / (1024 * 1024));
  console.log(
    `${durationSeconds}s synthetic ${liveMode ? 'Live Answers' : 'practice'} load: ${clients.length} clients, ${latencies.length} completed, ` +
      `${rejected} backpressure responses, ${peakJobs} peak jobs, ${Math.round(p95)} ms p95 completion, ` +
      `${mib(baselineRss)} MiB baseline RSS, ${mib(peakRss)} MiB peak RSS, zero sessions after cleanup.`,
  );
} finally {
  clearInterval(stats);
  for (const client of clients) client.socket.terminate();
  await server.close();
}
