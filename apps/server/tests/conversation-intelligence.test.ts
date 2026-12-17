import { randomUUID } from 'node:crypto';
import {
  defaultAnswerPreferences,
  defaultIntelligenceSettings,
  maxConversationEntries,
  answerPreferencesSchema,
} from '@shadow-mind/shared';
import type { LiveSnapshot, Transcript } from '@shadow-mind/shared';
import { expect, it, vi } from 'vitest';
import { LiveAnswers } from '../src/live/answers.js';
import { assessQuestion, completionWait, questionKind } from '../src/live/question-intake.js';
import { conversationMemory } from '../src/live/conversation-memory.js';
import { visuallySimilar } from '../src/inputs/visual-context.js';
import { hasSpeechLevel } from '../src/inputs/transcription.js';

function entry(text: string, final = true): Transcript {
  return { id: randomUUID(), text, final, source: 'caption', timestamp: Date.now() };
}
it.each([
  ['How do indexes work?', 'clear'],
  ['Write a function that reverses a linked list.', 'clear'],
  ['I’d like to know why this cache was selected.', 'uncertain'],
  ['ধন্যবাদ।', 'ignore'],
  ['আজকে আবহাওয়া ভালো।', 'ignore'],
  ['SQL আর NoSQL এর পার্থক্য কী?', 'uncertain'],
  ['Could you explain why the index is used for', 'incomplete'],
  ['Given an array that might contain duplicates.', 'incomplete'],
  ['I implemented the cache last spring.', 'ignore'],
  ['The weather is beautiful today.', 'ignore'],
  ['Can you hear me?', 'ignore'],
  ['Why?', 'clear'],
  ['How?', 'clear'],
])('checks the local intake of %s', (text, expected) => {
  expect(assessQuestion(text, true)).toBe(expected);
});
it('preserves a Bengali answer language independently of the transcription language', () => {
  expect(
    answerPreferencesSchema.parse({
      ...defaultAnswerPreferences,
      language: 'বাংলা',
      intelligence: { ...defaultIntelligenceSettings, transcriptionLanguage: 'en' },
    }),
  ).toMatchObject({ language: 'বাংলা', intelligence: { transcriptionLanguage: 'en' } });
  expect(assessQuestion('Explique les différences entre les deux méthodes.', false, 'fr')).toBe(
    'uncertain',
  );
});

it('collects unpunctuated continuations, rejects filler, and accepts a reformulation', async () => {
  const calls = vi.fn();
  const live = new LiveAnswers(
    {
      async *stream(input) {
        calls(input);
        if (input.json) {
          yield JSON.stringify({ kind: 'answer', question: JSON.parse(input.text).transcript });
        } else yield 'A fixture answer.';
      },
    },
    () => {},
    () => true,
  );
  const id = randomUUID();
  live.arm(id);
  const pending = live.accept(id, entry('How do you handle requests if'));
  expect(live.snapshot(id).cards).toHaveLength(0);
  live.accept(id, entry('the network drops'));
  live.accept(id, entry('during a write?'));
  await pending;
  expect(live.snapshot(id).cards[0]?.question).toBe(
    'How do you handle requests if the network drops during a write?',
  );
  const corrected = live.accept(id, entry('What happens with'));
  live.accept(id, entry('Actually, how do transaction retries work?'));
  await corrected;
  expect(live.snapshot(id).cards[0]?.question).toBe('how do transaction retries work?');
  await live.accept(id, entry('What if'));
  const count = calls.mock.calls.length;
  await live.accept(id, entry('Thank you.'));
  expect(calls).toHaveBeenCalledTimes(count);
  live.end(id);
});

it('deduplicates a paraphrased automatic trigger and replays while preserving follow-ups', async () => {
  const live = new LiveAnswers(
    {
      async *stream(input) {
        if (input.json) {
          yield JSON.stringify({ kind: 'answer', question: JSON.parse(input.text).transcript });
        } else yield 'A fixture answer.';
      },
    },
    () => {},
    () => true,
  );
  const id = randomUUID();
  live.arm(id);
  const initial = entry('What is a cache?');
  await live.accept(id, initial, initial.timestamp);
  const duplicate = {
    ...entry('Could you explain what is a cache?'),
    source: 'remote_audio' as const,
  };
  await live.accept(id, duplicate, duplicate.timestamp);
  const followUp = entry('What are the disadvantages of a cache?');
  await live.accept(id, followUp, followUp.timestamp);
  live.setPreferences(id, {
    ...defaultAnswerPreferences,
    intelligence: { ...defaultIntelligenceSettings, suppressDuplicates: false },
  });
  expect(live.accept(id, followUp, followUp.timestamp)).toBeUndefined();
  expect(live.snapshot(id).cards.map(({ question }) => question)).toEqual([
    followUp.text,
    initial.text,
  ]);
  live.end(id);
});
it('waits longer for unfinished questions and selects useful response structures', () => {
  expect(completionWait('How does the database work?', 'balanced')).toBe(0);
  expect(completionWait('How does the database work if', 'conservative')).toBeGreaterThan(
    completionWait('How does the database work if', 'responsive'),
  );
  expect(questionKind('Design a scalable service for concurrent requests')).toBe('system-design');
  expect(questionKind('Explain the previous answer')).toBe('follow-up');
});
it('replaces interim rows, isolates sessions, and expires the oldest transcript entries', async () => {
  const provider = {
    stream: async function* () {
      yield 'Synthetic response.';
    },
  };
  const live = new LiveAnswers(
    provider,
    () => {},
    () => true,
  );
  const id = randomUUID();
  live.arm(id);
  const partial = entry('How do concurrent', false);
  live.rememberTranscript(id, partial);
  live.rememberTranscript(id, { ...partial, text: 'How do concurrent indexes work?' });
  expect(live.snapshot(id).conversation?.entries).toHaveLength(1);
  const final = { ...partial, text: 'How do concurrent indexes work?', final: true };
  live.rememberTranscript(id, final);
  await live.accept(id, final, Date.now());
  expect(live.snapshot(id).conversation?.entries).toMatchObject([
    { id: partial.id, final: true, question: true },
  ]);
  live.rememberVoice(id, 'Private voice draft.');
  expect(live.snapshot(id).conversation?.entries).toHaveLength(1);
  live.setPreferences(id, {
    ...defaultAnswerPreferences,
    intelligence: { ...defaultIntelligenceSettings, includeVoiceContext: true },
  });
  live.rememberVoice(id, 'My explicitly retained voice question.');
  expect(live.snapshot(id).conversation?.entries.at(-1)).toMatchObject({
    source: 'voice',
    speaker: 'you',
  });
  for (let i = 0; i < maxConversationEntries; i++)
    live.rememberTranscript(id, entry(`Synthetic segment ${i}.`));
  expect(live.snapshot(id).conversation?.entries).toHaveLength(maxConversationEntries);
  expect(live.snapshot(randomUUID()).conversation).toBeUndefined();
  live.end(id);
  expect(live.snapshot(id).conversation).toBeUndefined();
});
it('uses a classifier selectively for mixed-language questions and preserves explicit requests', async () => {
  const calls = vi.fn();
  const language = {
    async *stream(input: import('../src/providers/types.js').GenerationInput) {
      calls(input);
      if (input.json) {
        const { transcript } = JSON.parse(input.text) as { transcript: string };
        yield JSON.stringify({
          kind: 'answer',
          question: transcript,
          confidence: 0.93,
          classification: 'comparison',
        });
      } else yield 'Synthetic comparison.';
    },
  };
  const live = new LiveAnswers(
    language,
    () => {},
    () => true,
  );
  const id = randomUUID();
  live.arm(id);
  const now = Date.now();
  await live.accept(id, entry('Can you hear me?'), now);
  await live.accept(id, entry('The weather is beautiful.'), now);
  expect(calls).toHaveBeenCalledTimes(0);
  const question = 'SQL আর NoSQL এর পার্থক্য কী?';
  await live.accept(id, entry(question), now);
  await live.accept(id, entry(question), now);
  expect(calls).toHaveBeenCalledTimes(2);
  expect(calls.mock.calls[1]?.[0]).toMatchObject({ maxOutputTokens: 600 });
  expect(live.snapshot(id).cards).toMatchObject([{ question, classification: 'comparison' }]);
  live.submitAnalysis(id, { text: question, images: [], ask: { source: 'ask' } });
  await vi.waitFor(() => expect(live.snapshot(id).cards).toHaveLength(2));
  live.end(id);
});
it('applies the confidence setting without disabling explicit Ask AI', async () => {
  const text = 'I wonder whether retries would help.';
  const calls = vi.fn();
  const live = new LiveAnswers(
    {
      async *stream(input) {
        calls(input);
        if (input.json) {
          yield JSON.stringify({ kind: 'answer', question: text, confidence: 0.7 });
        } else yield 'A synthetic answer about retries.';
      },
    },
    () => {},
    () => true,
  );
  const id = randomUUID();
  live.arm(id);
  live.setPreferences(id, {
    ...defaultAnswerPreferences,
    intelligence: { ...defaultIntelligenceSettings, sensitivity: 'conservative' },
  });
  await live.accept(id, entry(text));
  expect(live.snapshot(id).cards).toHaveLength(0);
  live.setPreferences(id, {
    ...defaultAnswerPreferences,
    intelligence: { ...defaultIntelligenceSettings, sensitivity: 'responsive' },
  });
  await live.accept(id, entry(text));
  expect(live.snapshot(id).cards).toMatchObject([{ question: text, status: 'completed' }]);
  live.submitAnalysis(id, { text: 'Please clarify.', images: [], ask: { source: 'ask' } });
  await vi.waitFor(() =>
    expect(live.snapshot(id).cards[0]).toMatchObject({ source: 'ask', status: 'completed' }),
  );
  expect(calls).toHaveBeenCalledTimes(4);
  live.end(id);
});

it('bounds contextual memory and selects relevant exact excerpts', () => {
  const cards: LiveSnapshot['cards'] = Array.from({ length: 80 }, (_, i) => ({
    id: randomUUID(),
    question: i % 2 ? 'How does PostgreSQL lock rows?' : 'What is a CSS grid?',
    text: 'The fixture code is `SELECT FOR UPDATE`. ' + 'x'.repeat(2_000),
    source: 'ask',
    status: 'completed',
    createdAt: Date.now(),
  }));
  const memory = conversationMemory('Explain PostgreSQL row locks.', cards, [], Date.now());
  expect(memory.answers).toHaveLength(3);
  expect(
    memory.answers.every(
      ({ question, answer }) =>
        question.includes('PostgreSQL') &&
        answer.includes('SELECT FOR UPDATE') &&
        answer.length <= 520,
    ),
  ).toBe(true);
});
it('filters silence and preserves meaningful pixel changes', () => {
  expect(hasSpeechLevel(Buffer.alloc(128_000))).toBe(false);
  expect(hasSpeechLevel(Buffer.alloc(128_000, 1))).toBe(true);
  const background = new Uint8Array(576).fill(50);
  const drift = new Uint8Array(576).fill(50);
  drift[16] = 60;
  expect(visuallySimilar(background, drift)).toBe(true);
  drift[16] = 95;
  expect(visuallySimilar(background, drift)).toBe(false);
});

it('invalidates a detected question when the detection policy changes', async () => {
  const live = new LiveAnswers(
    {
      async *stream() {
        yield 'Fixture answer.';
      },
    },
    () => {},
    () => true,
  );
  const id = randomUUID();
  try {
    live.arm(id);
    live.setSpeech(id, 'captions');
    const onDemand = { ...defaultAnswerPreferences, mode: 'on-demand' as const };
    live.setPreferences(id, onDemand);
    const question = entry('What is a shared cache?');
    live.rememberTranscript(id, question);
    await live.accept(id, question, question.timestamp);
    expect(live.snapshot(id).conversation?.candidate?.text).toBe(question.text);
    live.setPreferences(id, {
      ...onDemand,
      intelligence: { ...defaultIntelligenceSettings, useContext: false },
    });
    expect(live.snapshot(id).conversation?.candidate).toBeUndefined();
    await expect(live.generate(id)).rejects.toMatchObject({ code: 'NO_ANSWER_CONTEXT' });
    expect(live.snapshot(id).conversation?.entries).toHaveLength(1);
  } finally {
    live.end(id);
  }
});

it('keeps the latest question across mode switches and clears it when the source stops', async () => {
  const live = new LiveAnswers(
    {
      async *stream() {
        yield 'Fixture answer.';
      },
    },
    () => {},
    () => true,
  );
  const id = randomUUID();
  live.arm(id);
  live.setSpeech(id, 'captions');
  const onDemand = { ...defaultAnswerPreferences, mode: 'on-demand' as const };
  live.setPreferences(id, onDemand);
  const question = entry('What is a shared cache?');
  live.rememberTranscript(id, question);
  await live.accept(id, question, question.timestamp);
  live.setPreferences(id, defaultAnswerPreferences);
  live.setPreferences(id, onDemand);
  expect(live.snapshot(id).conversation?.candidate?.text).toBe(question.text);
  live.setSpeech(id, 'off');
  expect(live.snapshot(id).conversation?.candidate).toBeUndefined();
  expect(live.snapshot(id).conversation?.entries).toHaveLength(1);
  await expect(live.generate(id)).rejects.toMatchObject({ code: 'NO_ANSWER_CONTEXT' });
  live.end(id);
});

it('reserves generation capacity for explicit requests under automatic load', async () => {
  const release = Promise.withResolvers<void>();
  const started = vi.fn();
  const live = new LiveAnswers(
    {
      async *stream(input) {
        if (input.system.startsWith('Give concise guidance')) {
          started();
          await release.promise;
        }
        yield 'Fixture answer.';
      },
    },
    () => {},
    () => true,
  );
  const sessions = Array.from({ length: 5 }, () => randomUUID());
  const background = sessions.map((id) => {
    live.arm(id);
    const question = entry('What does this worker do?');
    return live.accept(id, question, question.timestamp);
  });
  try {
    expect(started).toHaveBeenCalledTimes(3);
    const id = sessions[3]!;
    const answer = live.submitAnalysis(id, {
      text: 'Explain this job.',
      images: [],
      ask: { source: 'ask' },
    });
    await vi.waitFor(() =>
      expect(live.snapshot(id).cards[0]).toMatchObject({ id: answer, status: 'completed' }),
    );
    expect(started).toHaveBeenCalledTimes(3);
  } finally {
    for (const id of sessions) live.end(id);
    release.resolve();
    await Promise.all(background);
  }
});

it('extracts reference evidence on demand and caches unreadable unchanged frames', async () => {
  const extract = vi.fn(async function* () {
    yield '{"readable":false}';
  });
  const live = new LiveAnswers(
    {
      async *stream() {
        yield 'Fixture answer.';
      },
    },
    () => {},
    () => true,
    undefined,
    { stream: extract },
  );
  const id = randomUUID();
  live.setVision(id, true);
  const image = { mimeType: 'image/jpeg' as const, data: 'fixture' };
  live.setVisualContext(id, image, Date.now());
  expect(extract).not.toHaveBeenCalled();
  for (const text of ['How does this code handle reads?', 'What does this code do on writes?']) {
    live.setVisualContext(id, image, Date.now());
    const question = entry(text);
    await live.accept(id, question, question.timestamp);
  }
  expect(extract).toHaveBeenCalledOnce();
  expect(live.snapshot(id)).toMatchObject({ cards: [], notice: 'incomplete' });
  live.end(id);
});
