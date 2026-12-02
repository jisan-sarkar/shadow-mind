import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { liveSnapshotSchema } from '@shadow-mind/shared';
import type { LiveSnapshot, Transcript } from '@shadow-mind/shared';
import { LiveAnswers } from '../src/live/answers.js';

function input(text: string, source: Transcript['source'] = 'remote_audio'): Transcript {
  return { id: randomUUID(), text, source, timestamp: Date.now(), final: true };
}

it('skips stale captured audio even when the transcription finishes just now', async () => {
  const stream = vi.fn(async function* () {
    yield '{"kind":"ignore"}';
  });
  const live = new LiveAnswers(
    { stream },
    () => {},
    () => true,
  );
  const id = randomUUID();
  live.arm(id);
  await live.accept(id, input('How does this request recover?'), Date.now() - 13_000);
  expect(stream).not.toHaveBeenCalled();
  expect(live.snapshot(id).notice).toBe('busy');
});

it('replaces a failed attempt with a usable retry of the same question', async () => {
  const question = 'How do you handle overlapping database transactions?';
  let attempts = 0;
  const live = new LiveAnswers(
    {
      async *stream(request) {
        if (request.json) {
          yield JSON.stringify({ kind: 'answer', question });
          return;
        }
        if (++attempts === 1) {
          yield 'Check';
          throw new Error('Synthetic provider interruption');
        }
        yield 'Check isolation and retry rules.';
      },
    },
    () => {},
    () => true,
  );
  const id = randomUUID();
  live.arm(id);
  await live.accept(id, input(question));
  const originalId = live.snapshot(id).cards[0]?.id;
  await live.accept(id, input(question));
  expect(live.snapshot(id).cards).toMatchObject([{ id: originalId, status: 'completed' }]);
});

it('updates the original answer card when a later clause completes the prompt', async () => {
  const prefix = 'What happens if the connection drops';
  const suffix = 'during a request and then returns?';
  const live = new LiveAnswers(
    {
      async *stream(request) {
        if (request.json) yield JSON.stringify({ kind: 'answer', question: prefix });
        else yield 'Synthetic answer.';
      },
    },
    () => {},
    () => true,
  );
  const id = randomUUID();
  live.arm(id);
  await live.accept(id, input(prefix));
  const originalId = live.snapshot(id).cards[0]?.id;
  await live.accept(id, input(suffix));
  expect(live.snapshot(id).cards).toMatchObject([
    { id: originalId, question: `${prefix} ${suffix}`, status: 'completed' },
  ]);
});

it('keeps an extended question within the viewer contract while answering the full text', async () => {
  const prefix = 'What happens if the connection drops';
  const suffix = `during ${'a long request, '.repeat(43)}and then returns?`;
  const fullQuestion = `${prefix} ${suffix}`;
  const answerPrompts: string[] = [];
  const live = new LiveAnswers(
    {
      async *stream(request) {
        if (request.json) yield JSON.stringify({ kind: 'answer', question: prefix });
        else {
          answerPrompts.push((JSON.parse(request.text) as { question: string }).question);
          yield 'Synthetic answer.';
        }
      },
    },
    () => {},
    () => true,
  );
  const id = randomUUID();
  live.arm(id);
  await live.accept(id, input(prefix));
  const originalId = live.snapshot(id).cards[0]?.id;
  await live.accept(id, input(suffix));
  expect(liveSnapshotSchema.safeParse(live.snapshot(id)).success).toBe(true);
  expect(live.snapshot(id).cards).toMatchObject([
    { id: originalId, question: expect.stringMatching(/…$/), status: 'completed' },
  ]);
  expect(answerPrompts.at(-1)).toBe(fullQuestion);
});

it.each([
  ['Describe a choice you made with incomplete information', false, 'actual outcome'],
  ['Walk me through the migration you ran', true, 'actual outcome'],
  ['How did you verify the result?', false, 'checks you actually ran'],
] as const)(
  'grounds answers about personal history in participant-supplied facts (%s)',
  async (question, personalExperience, expected) => {
    const stream = vi.fn(async function* () {
      yield JSON.stringify({ kind: 'answer', question, personalExperience });
    });
    const live = new LiveAnswers(
      { stream },
      () => {},
      () => true,
    );
    const id = randomUUID();
    live.arm(id);
    await live.accept(id, input(question));
    expect(stream).toHaveBeenCalledOnce();
    expect(stream.mock.calls).toEqual([
      [expect.objectContaining({ json: true }), expect.any(AbortSignal)],
    ]);
    expect(live.snapshot(id).cards).toMatchObject([
      { question, status: 'completed', text: expect.stringContaining(expected) },
    ]);
  },
);

function reconciliationFixture() {
  const classifications: string[] = [];
  const live = new LiveAnswers(
    {
      async *stream(request) {
        if (!request.json) {
          yield 'Synthetic answer.';
          return;
        }
        const { transcript } = JSON.parse(request.text) as { transcript: string };
        classifications.push(transcript);
        yield /^(how|what|where)\b/i.test(transcript) && transcript.endsWith('?')
          ? JSON.stringify({ kind: 'answer', question: transcript })
          : '{"kind":"incomplete"}';
      },
    },
    () => {},
    () => true,
  );
  const id = randomUUID();
  live.arm(id);
  return { live, id, classifications };
}

it.each(['caption', 'remote_audio'] as const)(
  'reconciles the same question with %s arriving first',
  async (source) => {
    const { live, id, classifications } = reconciliationFixture();
    const caption = input('How does Cache eviction', 'caption');
    const audio = input('cache eviction work under load?');
    const samples =
      source === 'caption'
        ? [caption, audio]
        : [input('How does cache eviction'), input('Cache eviction work under load?', 'caption')];
    const now = Date.now();
    await live.accept(id, samples[0]!, now - 1000);
    await live.accept(id, samples[1]!, now);
    await live.accept(id, audio, now);
    expect(classifications).toHaveLength(2);
    expect(live.snapshot(id).cards).toMatchObject([
      { status: 'completed', question: 'How does Cache eviction work under load?' },
    ]);
  },
);

it('uses word order when the audio suffix is delivered before the caption prefix', async () => {
  const { live, id, classifications } = reconciliationFixture();
  const now = Date.now();
  await live.accept(id, input('cache eviction work under load?'), now - 1_000);
  await live.accept(id, input('How does Cache eviction', 'caption'), now);
  expect(classifications).toEqual([
    'cache eviction work under load?',
    'How does Cache eviction work under load?',
  ]);
  expect(live.snapshot(id).cards).toMatchObject([
    { status: 'completed', question: 'How does Cache eviction work under load?' },
  ]);
});

it.each([
  ['How does cache eviction', 'where is the log file?', 0, true],
  ['How does cache eviction', 'cache eviction work under load?', 5001, true],
  ['How does cache eviction', 'cache eviction work under load?', 0, false],
  ['How does cache eviction.', 'cache eviction work under load?', 0, true],
  ['cache eviction affect cache eviction', 'affect cache eviction affect cache eviction', 0, true],
  ['How does eviction', 'eviction work under load?', 0, true],
] as const)(
  'keeps unproven fragments separate (%s / %s)',
  async (caption, audio, delta, automatic) => {
    const { live, id, classifications } = reconciliationFixture();
    const now = Date.now();
    await live.accept(id, input(caption, 'caption'), automatic ? now - delta : undefined);
    await live.accept(id, input(audio), now);
    expect(classifications).toEqual([caption, audio]);
  },
);

it.each(['pause', 'end'] as const)('clears the retained fragment on %s', async (operation) => {
  const { live, id, classifications } = reconciliationFixture();
  const now = Date.now();
  await live.accept(id, input('How does cache eviction', 'caption'), now);
  live[operation](id);
  live.arm(id);
  await live.accept(id, input('cache eviction work under load?'), now);
  expect(classifications).toEqual(['How does cache eviction', 'cache eviction work under load?']);
});

it('keeps matching fragments in separate sessions isolated', async () => {
  const { live, id, classifications } = reconciliationFixture();
  const second = randomUUID();
  const now = Date.now();
  await live.accept(id, input('How does cache eviction', 'caption'), now);
  live.arm(second);
  await live.accept(second, input('cache eviction work under load?'), now);
  expect(classifications).toEqual(['How does cache eviction', 'cache eviction work under load?']);
});

it('assembles split final audio, deduplicates a caption and ignores partial text', async () => {
  const published: LiveSnapshot[] = [];
  const live = new LiveAnswers(
    {
      async *stream(request) {
        if (!request.json) {
          yield '• Discuss measurements.';
          return;
        }
        const { transcript } = JSON.parse(request.text) as { transcript: string };
        yield transcript.endsWith('?')
          ? JSON.stringify({ kind: 'answer', question: transcript })
          : '{"kind":"incomplete"}';
      },
    },
    (_id, snapshot) => published.push(structuredClone(snapshot)),
    () => true,
  );
  const id = randomUUID();
  expect(live.accept(id, input('What should I do?'))).toBeUndefined();
  live.arm(id);
  expect(live.accept(id, { ...input('This is partial'), final: false })).toBeUndefined();
  await live.accept(id, input('How would you'));
  expect(live.snapshot(id).cards).toEqual([]);
  await live.accept(id, input('measure latency?'));
  await live.accept(id, input('How would you measure latency?', 'caption'));
  expect(live.snapshot(id).cards).toMatchObject([
    { status: 'completed', question: 'How would you measure latency?' },
  ]);
  expect(published.some((snapshot) => snapshot.cards[0]?.status === 'streaming')).toBe(true);
});

it('removes partial answers on pause and rejects a late provider response after rearming', async () => {
  const completion = Promise.withResolvers<void>();
  const live = new LiveAnswers(
    {
      async *stream(request) {
        if (request.json) {
          yield '{"kind":"answer","question":"What is a cache?"}';
        } else {
          yield 'first fragment';
          await completion.promise;
          yield 'late text';
        }
      },
    },
    () => {},
    () => true,
  );
  const id = randomUUID();
  live.arm(id);
  const run = live.accept(id, input('What is a cache?'));
  await vi.waitFor(() => expect(live.snapshot(id).cards[0]?.text).toBe('first fragment'));
  live.pause(id);
  live.arm(id);
  completion.resolve();
  await run;
  expect(live.snapshot(id)).toMatchObject({ armed: true, cards: [] });
  live.end(id);
  expect(live.snapshot(id)).toMatchObject({ armed: false, cards: [] });
});

it('rejects a classifier-invented question', async () => {
  const live = new LiveAnswers(
    {
      async *stream() {
        yield '{"kind":"answer","question":"What is a cache?"}';
      },
    },
    () => {},
    () => true,
  );
  const id = randomUUID();
  live.arm(id);
  await live.accept(id, input('Thanks for joining.'));
  expect(live.snapshot(id)).toMatchObject({ cards: [], notice: 'provider' });
});

it('grounds harmless formatting differences and uses a bounded technical correction for answering', async () => {
  const answer = vi.fn();
  const live = new LiveAnswers(
    {
      async *stream(request) {
        if (request.json) {
          yield JSON.stringify({
            kind: 'answer',
            question: 'What is a cash?',
            confidence: 0.97,
            correctedQuestion: 'What is a cache?',
          });
        } else {
          answer(JSON.parse(request.text));
          yield 'Explain how a cache reuses data.';
        }
      },
    },
    () => {},
    () => true,
  );
  const id = randomUUID();
  live.arm(id);
  await live.accept(id, input('what is a cash'));
  expect(live.snapshot(id).cards[0]?.question).toBe('what is a cash');
  expect(answer).toHaveBeenCalledWith(expect.objectContaining({ question: 'What is a cache?' }));
});

it('processes queued follow-ups in order and passes earlier turns into classification', async () => {
  const release = Promise.withResolvers<void>();
  const turns: { transcript: string; context: string[] }[] = [];
  const live = new LiveAnswers(
    {
      async *stream(request) {
        if (!request.json) {
          await release.promise;
          yield '• Start with the observed behavior.';
          return;
        }
        const turn = JSON.parse(request.text) as (typeof turns)[number];
        turns.push(turn);
        yield JSON.stringify({ kind: 'answer', question: turn.transcript, confidence: 0.95 });
      },
    },
    () => {},
    () => true,
  );
  const id = randomUUID();
  live.arm(id);
  const first = live.accept(id, input('How does a cache work?'));
  await vi.waitFor(() => expect(live.snapshot(id).cards[0]?.status).toBe('streaming'));
  live.accept(id, input('What would affect its hit rate?'));
  live.accept(id, input('How would you measure that?'));
  release.resolve();
  await first;
  await vi.waitFor(() => expect(live.snapshot(id).cards).toHaveLength(3));
  expect(turns).toEqual([
    { transcript: 'How does a cache work?', context: [], source: 'remote_audio' },
    {
      transcript: 'What would affect its hit rate?',
      context: ['How does a cache work?'],
      source: 'remote_audio',
    },
    {
      transcript: 'How would you measure that?',
      context: ['How does a cache work?', 'What would affect its hit rate?'],
      source: 'remote_audio',
    },
  ]);
});
