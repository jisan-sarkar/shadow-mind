import { RequestLimiter } from '../src/sessions/session.routes.js';
import { setTimeout as delay } from 'node:timers/promises';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { AppError } from '../src/lib/errors.js';
import { registerShutdown } from '../src/lib/shutdown.js';
import type { LanguageProvider } from '../src/providers/types.js';

// Synthetic test process, never loads .env or constructs a real provider.
const language: LanguageProvider = {
  async *stream(input, signal) {
    signal.throwIfAborted();
    if (input.system.startsWith('Classify English transcript data')) {
      const { transcript } = JSON.parse(input.text) as { transcript: string };
      if (transcript.includes('synthetic rate limit')) throw new AppError('RATE_LIMITED');
      yield JSON.stringify(
        transcript.startsWith('What ')
          ? { kind: 'answer', question: transcript }
          : { kind: 'ignore' },
      );
      return;
    }
    if (input.system.startsWith('Generate concise talking points')) {
      yield '• Start with a definition.';
      await delay(input.text.includes('slow') ? 30_000 : 20, undefined, { signal });
      yield '\n• Give a concrete example.';
      return;
    }
    if (input.text.includes('Synthetic clipboard fixture')) {
      yield '```js\nconst fixture = 1;\n```';
      return;
    }
    if (input.text.includes('Synthetic provider failure')) throw new AppError('RATE_LIMITED');
    if (input.system.includes('Select one follow-up')) {
      if (input.text.includes('Cancel this coaching request'))
        await delay(30_000, undefined, { signal });
      yield '{"dimension":2}';
      return;
    }
    if (input.system.includes('Score the three dimensions')) {
      const { responses } = JSON.parse(input.text) as {
        responses: Array<{ step: number; text: string }>;
      };
      yield JSON.stringify({
        grades: [0, 2, 1].map((score, index) => ({
          score,
          explanation: 'Synthetic rubric feedback.',
          evidence: { step: index, excerpt: responses[index]?.text },
        })),
      });
      return;
    }
    if (input.system.includes('Score only the given rubric')) {
      const { response } = JSON.parse(input.text) as { response: { text: string } };
      yield JSON.stringify({
        score: 2,
        explanation: 'Synthetic retry feedback.',
        evidence: { step: 0, excerpt: response.text },
      });
      return;
    }
    yield 'Synthetic ';
    await delay(input.text.includes('Cancel this synthetic') ? 30_000 : 100, undefined, { signal });
    yield 'practice feedback.';
  },
};
const config = loadConfig({
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  WS_ALLOWED_ORIGINS: `http://127.0.0.1:${process.env.SHADOW_MIND_TEST_VIEWER_PORT ?? '5173'}`,
});
const app = buildApp(
  config,
  { language, speech: null, media: true, vision: false, live: true },
  undefined,
  new RequestLimiter(60, 60),
);
// Keep the loopback creation quota available for the public API regression tests.
app.post('/api/test/live-session', (_request, reply) =>
  reply.code(201).send(app.sessions.create()),
);
await app.listen({
  host: '127.0.0.1',
  port: Number(process.env.SHADOW_MIND_TEST_SERVER_PORT ?? 3000),
});
registerShutdown(app, 5000);
