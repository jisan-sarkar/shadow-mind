import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import type { ArchivedSession, InterviewSetup } from '@shadow-mind/shared';
import type { LanguageProvider } from '../src/providers/types.js';
import { Interviews } from '../src/history/interview.js';
import { summarizeMeeting } from '../src/history/review.js';
import { AppError } from '../src/lib/errors.js';

const setup: InterviewSetup = {
  topic: 'Backend',
  mode: 'guided',
  experience: 'mid-level',
  difficulty: 'standard',
  count: 2,
  role: 'Fixture',
  language: 'TypeScript',
  background: '',
  job: '',
  instructions: '',
  authorized: true,
};

it('keeps submitted practice answers through provider failure and retries only the next question', async () => {
  let calls = 0;
  const model: LanguageProvider = {
    async *stream() {
      calls++;
      if (calls === 1)
        yield JSON.stringify({ question: 'What is the retry budget?', guidance: null });
      else if (calls === 2) throw new AppError('PROVIDER_UNAVAILABLE');
      else
        yield JSON.stringify({
          question: 'Which metric confirms the budget?',
          guidance: 'Show a signal.',
        });
    },
  };
  const services = {
    language: () => model,
    profile: () => ({ context: '' }),
    retention: false,
    archive: () => false,
  };
  const interviews = new Interviews();
  const signal = AbortSignal.timeout(3000);
  const first = await interviews.run('fixture', { action: 'setup', setup }, services, signal);
  const id = first!.id;
  await expect(
    interviews.run('different-owner', { action: 'next', id }, services, signal),
  ).rejects.toThrow('SESSION_UNAVAILABLE');
  expect(interviews.voiceCounter('different-owner', id)).toBeUndefined();
  const waiting = await interviews.run(
    'fixture',
    { action: 'respond', id, number: 1, answer: 'Allow at most three attempts.' },
    services,
    signal,
  );
  expect(waiting).toMatchObject({
    status: 'between',
    questionUnavailable: 'provider',
    responses: [{ answer: 'Allow at most three attempts.' }],
  });
  const retry = await interviews.run('fixture', { action: 'next', id }, services, signal);
  expect(retry).toMatchObject({
    status: 'active',
    question: 'Which metric confirms the budget?',
    guidance: 'Show a signal.',
  });
  expect(retry?.responses).toHaveLength(1);
  expect(calls).toBe(3);
});

it('keeps exact transcript citations and omits fabricated or partial-word action fields', async () => {
  const id = randomUUID();
  const text = 'Miranda agreed to draft the checklist by Friday.';
  const session: ArchivedSession = {
    id: randomUUID(),
    title: 'Fictional meeting',
    startedAt: Date.now(),
    endedAt: Date.now(),
    durationMs: 0,
    status: 'completed',
    mode: 'on-demand',
    cards: [],
    transcript: [
      { id, text, timestamp: Date.now(), source: 'caption', speaker: 'unknown', final: true },
    ],
  };
  const result = await summarizeMeeting(
    session,
    {
      async *stream() {
        yield JSON.stringify({
          text: 'A draft was agreed.',
          evidence: [{ id, excerpt: text }],
          actions: [
            {
              task: 'Draft the checklist',
              assignee: 'Mira',
              due: 'Friday',
              priority: 'High',
              citation: { id, excerpt: text },
            },
            {
              task: 'Deploy the checklist',
              assignee: null,
              due: null,
              priority: null,
              citation: { id, excerpt: 'Without any delay' },
            },
          ],
        });
      },
    },
    AbortSignal.timeout(3000),
  );
  expect(result.actions).toMatchObject([
    {
      task: 'Draft the checklist',
      assignee: null,
      due: 'Friday',
      priority: null,
      citation: { id, excerpt: text },
    },
  ]);
});
