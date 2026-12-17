import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
    if (input.system.startsWith('Act as a mock interviewer')) {
      const { responses, setup } = JSON.parse(input.text) as {
        responses: unknown[];
        setup: { mode: string };
      };
      yield JSON.stringify({
        question: responses.length
          ? 'How would you verify a retry budget?'
          : 'How would you explain a retry budget?',
        guidance:
          responses.length && setup.mode === 'guided' ? 'Name the failure condition.' : null,
      });
      return;
    }
    if (input.system.startsWith('Provide qualitative interview practice feedback')) {
      yield '## Strengths\nThe answer uses a bounded retry budget.';
      return;
    }
    if (input.system.startsWith('Give one short interview practice hint')) {
      yield 'Start with why a limit matters.';
      return;
    }
    if (input.system.startsWith('Write a meeting review')) {
      const [{ id, text }] = JSON.parse(input.text) as { id: string; text: string }[];
      yield JSON.stringify({
        text: 'The fixture records a commitment to draft the retry checklist.',
        evidence: [{ id, excerpt: text }],
        actions: [
          {
            task: 'Draft the retry checklist',
            assignee: 'Mira',
            due: '2027-01-08',
            priority: 'urgent',
            citation: { id, excerpt: text },
          },
        ],
      });
      return;
    }
    if (input.system.startsWith('Summarize the explicitly selected session')) {
      yield '## Topics\nThe synthetic session used the OrchidCache example.';
      return;
    }
    if (input.system.startsWith('Answer the user’s request')) {
      const { message, detectedQuestion, refinement } = JSON.parse(input.text) as {
        message?: string;
        detectedQuestion?: string;
        refinement?: string;
      };
      if (refinement) {
        yield 'Refined synthetic answer.';
        return;
      }
      yield 'Synthetic Ask AI response.';
      await delay((message ?? detectedQuestion)?.includes('hold') ? 15_000 : 25, undefined, {
        signal,
      });
      yield '\n\nCompleted draft.';
      return;
    }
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
    if (input.system.startsWith('Classify transcript data')) {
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
      const { question } = JSON.parse(input.text) as { question: string };
      if (question.includes('synthetic rate limit')) throw new AppError('RATE_LIMITED');
      if (input.image) {
        yield 'Visual evidence from the authorized screenshot.';
        return;
      }
      if (question.includes('synthetic layout')) {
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
      const streamDelay = question.includes('view handoff')
        ? 1600
        : question.includes('slow')
          ? 30_000
          : 20;
      await delay(streamDelay, undefined, { signal });
      yield '\n• Give a concrete example.';
      return;
    }
  },
};
const historyDirectory = await mkdtemp(join(tmpdir(), 'shadow-e2e-data-'));
const config = loadConfig({
  KNOWLEDGE_DIRECTORY: historyDirectory,
  AI_SETTINGS_PATH: join(historyDirectory, 'ai-settings'),
  AI_ADMIN_TOKEN: 'b'.repeat(43),
  AI_SETTINGS_KEY: 'a'.repeat(43),
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  WS_ALLOWED_ORIGINS: `http://127.0.0.1:${process.env.SHADOW_MIND_TEST_VIEWER_PORT ?? '5173'},chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa`,
});
const app = buildApp(
  config,
  {
    language,
    speech: {
      async transcribe() {
        return 'Use a bounded retry budget.';
      },
    },
    media: true,
    vision: true,
    live: true,
  },
  undefined,
  new RequestLimiter(60, 60),
);
// Keep the loopback creation quota available for the public API regression tests.
app.post('/api/test/live-session', (_request, reply) =>
  reply.code(201).send(app.sessions.create()),
);
app.addHook('onClose', async () => {
  await rm(historyDirectory, { recursive: true, force: true });
});
await app.listen({
  host: '127.0.0.1',
  port: Number(process.env.SHADOW_MIND_TEST_SERVER_PORT ?? 3000),
});
registerShutdown(app, 5000);
