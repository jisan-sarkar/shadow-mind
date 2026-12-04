import assert from 'node:assert/strict';
import sharp from 'sharp';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import type { LanguageProvider } from '../src/providers/types.js';
import { CONNECTION_LIMITS } from '../src/realtime/connections.js';
import { RuntimeClient } from './runtime-client.js';

const durationSeconds = Number(process.argv[2] ?? 60);
const mixedMode = process.argv.includes('--mixed');
const liveMode = mixedMode || process.argv.includes('--live');
assert(Number.isInteger(durationSeconds) && durationSeconds >= 5 && durationSeconds <= 1800);
const origin = 'http://127.0.0.1:5173';
const clients: RuntimeClient[] = [];
const viewers: RuntimeClient[] = [];
const captures: RuntimeClient[] = [];
const latencies: number[] = [];
const activations: string[] = [];
const visualActivations: string[] = [];
const firstText: number[] = [];
const modes = new Map<string, number[]>();
const latestCards = new Map<RuntimeClient, string>();
const cpuStart = process.cpuUsage();
let providerCalls = 0;
let validationBackpressure = 0;
let running = 0;
let peakJobs = 0;
let rejected = 0;
let peakRss = process.memoryUsage.rss();
const baselineRss = peakRss;

const language: LanguageProvider = {
  async *stream(input, signal) {
    providerCalls++;
    if (input.json && input.image) {
      yield JSON.stringify({
        readable: true,
        question: 'What does BenchmarkCache show?',
        excerpt: 'What does BenchmarkCache show? BenchmarkCache tracks requests.',
        references: ['BenchmarkCache'],
        confidence: 1,
      });
      return;
    }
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
        yield 'Synthetic feedback. '.repeat(12);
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
  vision: mixedMode,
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
  const mode = mixedMode
    ? index % 3 === 0
      ? 'vision'
      : index % 3 === 1
        ? 'combined'
        : 'speech'
    : 'speech';
  const visualQuestion = 'What does BenchmarkCache show?';
  const question =
    mode === 'vision'
      ? visualQuestion
      : `How would you measure synthetic ${mode === 'combined' ? 'BenchmarkCache' : 'service'} ${batch}?`;
  const began = Date.now();
  const started = performance.now();
  const first = viewer
    .waitFor(
      (event) =>
        (event.type === 'live.delta' || event.type === 'live.snapshot') &&
        (event.type === 'live.delta' ? event.delta : event.live).cards.some(
          (card) => card.question === question && card.createdAt >= began && !!card.text,
        ),
      signal,
    )
    .then(() => firstText.push(performance.now() - started));
  void first.catch(() => {});
  const completed = viewer
    .waitFor(
      (event) =>
        (event.type === 'live.delta' || event.type === 'live.snapshot') &&
        (event.type === 'live.delta' ? event.delta : event.live).cards.some(
          (card) =>
            card.question === question && card.status === 'completed' && card.createdAt >= began,
        ),
      signal,
    )
    .then((event) => ({ event, latency: performance.now() - started }));
  void completed.catch(() => {});
  if (mode !== 'speech') {
    const finishedFrame = viewer.waitFor(
      (event) =>
        (event.type === 'live.delta' || event.type === 'live.snapshot') &&
        (event.type === 'live.delta' ? event.delta : event.live).capabilities?.vision === 'ready',
      signal,
    );
    const bytes = await sharp({
      create: {
        width: 32,
        height: 32,
        channels: 3,
        background: { r: (batch * 71) % 251, g: (batch * 37 + 90) % 251, b: 130 },
      },
    })
      .png()
      .toBuffer();
    const frame = { mimeType: 'image/png' as const, data: bytes.toString('base64') };
    for (let attempt = 0; ; attempt++) {
      const reply = await capture.request({
        type: 'vision.share',
        authorizedUse: true,
        activation: visualActivations[index]!,
        frame,
      });
      if (reply.type === 'ack') break;
      assert(reply.type === 'error' && reply.error.code === 'BACKPRESSURE' && attempt < 3);
      validationBackpressure++;
      await delay(150, undefined, { signal });
    }
    await finishedFrame.catch(() => {
      throw new Error(`Visual fixture did not complete for client ${index} in batch ${batch}`);
    });
  }
  if (mode !== 'vision') {
    const response = await capture.request({
      type: 'input.caption',
      activation: activations[index]!,
      utteranceId: randomUUID(),
      text: question,
      final: true,
      automatic: true,
    });
    assert.equal(response.type, 'ack');
  }
  const { event: result, latency } = await completed.catch(() => {
    throw new Error(`Answer did not complete for ${mode} client ${index} in batch ${batch}`);
  });
  assert(result.type === 'live.snapshot' || result.type === 'live.delta');
  const snapshot = await viewer.request({ type: 'live.sync' });
  assert(snapshot.type === 'live.snapshot');
  const [latest, visual, previousCombinedBatch] = snapshot.live.cards;
  assert(latest && latest.question === question && latest.status === 'completed');
  assert.equal(latest.source, mode);
  if (mode === 'combined') {
    // The screenshot's visible question completes before this fixture submits the spoken one.
    assert(visual && visual.question === visualQuestion && visual.source === 'vision');
    assert.equal(visual.status, 'completed');
  }
  assert.equal((mode === 'combined' ? previousCombinedBatch : visual)?.id, latestCards.get(viewer));
  latestCards.set(viewer, latest.id);
  assert.equal(
    snapshot.live.cards.filter((card) => card.question === question && card.createdAt >= began)
      .length,
    1,
  );
  await first;
  latencies.push(latency);
  modes.set(mode, [...(modes.get(mode) ?? []), latency]);
}

try {
  for (let index = 0; index < CONNECTION_LIMITS.maxPerIp / 2; index++) {
    const created = server.sessions.create();
    const paired = server.sessions.pair(created.pairingCode);
    captures.push(await connect(created.token));
    viewers.push(await connect(paired.token));
    if (liveMode) {
      const activation = randomUUID();
      activations.push(activation);
      assert.equal((await viewers.at(-1)!.request({ type: 'live.sync' })).type, 'live.snapshot');
      if (mixedMode) {
        const visualActivation = randomUUID();
        visualActivations.push(visualActivation);
        assert.equal(
          (await captures.at(-1)!.request({ type: 'vision.set', activation: visualActivation }))
            .type,
          'ack',
        );
      }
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
            activation,
            authorizedUse: true,
          })
        ).type,
        'ack',
      );
    }
  }
  await assert.rejects(RuntimeClient.open(address, origin), /429/);
  const start = performance.now();
  const interval = mixedMode ? 32_000 : liveMode ? 21_000 : 9_000;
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
    if (durationSeconds >= 300 && elapsed > 0 && elapsed % (interval * 10) === 0)
      console.log(
        `At ${elapsed / 1000}s: ${latencies.length} completed across ${clients.length} sockets.`,
      );
  }
  await delay(Math.max(0, start + durationSeconds * 1000 - performance.now()));
  assert.equal(
    latencies.length + rejected,
    viewers.length * Math.ceil((durationSeconds * 1000) / interval),
  );
  assert.equal(peakJobs, liveMode ? 3 : 4);
  assert.equal(running, 0);
  assert.equal(rejected, liveMode ? 0 : latencies.length);
  for (const viewer of viewers) {
    const snapshot = await viewer.request({ type: 'session.sync' });
    assert.equal(snapshot.type, 'session.snapshot');
    assert(snapshot.snapshot.answers.every((answer) => answer.status === 'completed'));
    assert.equal((await viewer.request({ type: 'session.end' })).type, 'ack');
  }
  assert.equal(server.sessions.size, 0);
  const p95 = (values: number[]) =>
    Math.round([...values].sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1] ?? 0);
  const cpu = process.cpuUsage(cpuStart);
  const mib = (bytes: number) => Math.round(bytes / (1024 * 1024));
  console.log(
    `${durationSeconds}s synthetic ${mixedMode ? 'mixed Live Answers' : liveMode ? 'Live Answers' : 'practice'} load: ${clients.length} clients, ${latencies.length} completed, ` +
      `${rejected} backpressure responses, ${peakJobs} peak jobs, ${p95(latencies)} ms p95 completion, ` +
      `${mib(baselineRss)} MiB baseline RSS, ${mib(peakRss)} MiB peak RSS, zero sessions after cleanup.`,
  );
  console.log(
    `Synthetic provider calls ${providerCalls}, image validation backpressure ${validationBackpressure}, p95 first text ${p95(firstText)} ms, CPU ${Math.round((cpu.user + cpu.system) / 1000)} ms.`,
  );
  for (const [mode, values] of modes)
    console.log(`${mode}: ${values.length} completed, ${p95(values)} ms p95 completion.`);
} finally {
  clearInterval(stats);
  for (const client of clients) client.socket.terminate();
  await server.close();
}
