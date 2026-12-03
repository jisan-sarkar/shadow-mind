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
    if (input.system.startsWith('Extract the authorized screenshot')) {
      await delay(100, undefined, { signal });
      yield JSON.stringify({
        readable: true,
        question: 'What does CacheStore do?',
        excerpt: 'What does CacheStore do? CacheStore retains recent keys.',
        references: ['CacheStore'],
        confidence: 1,
      });
      return;
    }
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
    if (input.system.startsWith('Give concise guidance for the authorized session')) {
      if (input.image) {
        yield 'Visual evidence from the authorized screenshot.';
        return;
      }
      if (input.text.includes('synthetic layout')) {
        yield (
          '### Worked example\n\n' +
          'A practical explanation with enough text to exercise wrapping. '.repeat(14)
        );
        await delay(30, undefined, { signal });
        yield (
          '\n\n| Item | Value |\n| --- | --- |\n| Key | ' +
          'wide'.repeat(42) +
          ' |\n\n```js\nconst value = "' +
          'long-code'.repeat(55) +
          '";\n```'
        );
        return;
      }
      yield '• Start with a definition.';
      await delay(input.text.includes('slow') ? 30_000 : 20, undefined, { signal });
      yield '\n• Give a concrete example.';
      return;
    }
  },
};
const config = loadConfig({
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  WS_ALLOWED_ORIGINS: `http://127.0.0.1:${process.env.SHADOW_MIND_TEST_VIEWER_PORT ?? '5173'}`,
});
const app = buildApp(
  config,
  { language, speech: null, media: true, vision: true, live: true },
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
