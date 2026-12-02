import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import type { LanguageProvider } from '../src/providers/types.js';
import { CONNECTION_LIMITS } from '../src/realtime/connections.js';
import { RuntimeClient } from './runtime-client.js';

const durationSeconds = Number(process.argv[2] ?? 60);
assert(Number.isInteger(durationSeconds) && durationSeconds >= 5 && durationSeconds <= 300);
const origin = 'http://127.0.0.1:5173';
const clients: RuntimeClient[] = [];
const viewers: RuntimeClient[] = [];
const latencies: number[] = [];
let running = 0;
let peakJobs = 0;
let rejected = 0;
let peakRss = process.memoryUsage.rss();
const baselineRss = peakRss;

const language: LanguageProvider = {
  async *stream(_input, signal) {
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
  media: false,
  vision: false,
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

try {
  for (let index = 0; index < CONNECTION_LIMITS.maxPerIp / 2; index++) {
    const created = server.sessions.create(true);
    const paired = server.sessions.pair(created.pairingCode);
    await connect(created.token);
    viewers.push(await connect(paired.token));
  }
  await assert.rejects(RuntimeClient.open(address, origin), /429/);
  const start = performance.now();
  for (let elapsed = 0; elapsed < durationSeconds * 1000; elapsed += 9000) {
    // Eight sessions every nine seconds stay below the separate provider call budget.
    if (elapsed > 0) await delay(Math.max(0, start + elapsed - performance.now()));
    const signal = AbortSignal.timeout(5000);
    const ordered = elapsed % 18000 === 0 ? viewers : [...viewers].reverse();
    await Promise.all(ordered.map((viewer) => practice(viewer, signal)));
    await Promise.all(
      clients.map(async (client) => {
        assert.equal((await client.request({ type: 'ping' })).type, 'pong');
      }),
    );
  }
  await delay(Math.max(0, start + durationSeconds * 1000 - performance.now()));
  assert.equal(peakJobs, 4);
  assert.equal(running, 0);
  assert.equal(rejected, latencies.length);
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
    `${durationSeconds}s synthetic load: ${clients.length} clients, ${latencies.length} completed, ` +
      `${rejected} backpressure responses, ${peakJobs} peak jobs, ${Math.round(p95)} ms p95 completion, ` +
      `${mib(baselineRss)} MiB baseline RSS, ${mib(peakRss)} MiB peak RSS, zero sessions after cleanup.`,
  );
} finally {
  clearInterval(stats);
  for (const client of clients) client.socket.terminate();
  await server.close();
}
