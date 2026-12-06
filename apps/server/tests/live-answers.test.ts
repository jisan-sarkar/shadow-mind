import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { liveSnapshotSchema, maxLiveCards, defaultAnswerPreferences } from '@shadow-mind/shared';
import type { LiveSnapshot, Transcript } from '@shadow-mind/shared';
import { LiveAnswers } from '../src/live/answers.js';

function input(text: string, source: Transcript['source'] = 'remote_audio'): Transcript {
  return { id: randomUUID(), text, source, timestamp: Date.now(), final: true };
}

it('preserves split Unicode characters in automatic and explicit answer streams', async () => {
  const question = 'How do HTTP caches handle revalidation?';
  const live = new LiveAnswers(
    {
      async *stream(request) {
        if (request.json) yield JSON.stringify({ kind: 'answer', question });
        else {
          yield 'Result: \uD83D';
          yield '\uDE00.';
        }
      },
    },
    () => {},
    () => true,
  );
  const id = randomUUID();
  try {
    live.arm(id);
    await live.accept(id, input(question));
    expect(live.snapshot(id).cards[0]).toMatchObject({
      status: 'completed',
      text: 'Result: 😀.',
    });
    const explicit = live.submitAnalysis(id, {
      text: question,
      images: [],
      ask: { source: 'ask' },
    });
    await vi.waitFor(() =>
      expect(live.snapshot(id).cards[0]).toMatchObject({
        id: explicit,
        status: 'completed',
        text: 'Result: 😀.',
      }),
    );
  } finally {
    live.end(id);
  }
});

it('reports an empty automatic answer as a provider failure', async () => {
  const question = 'How do HTTP caches handle revalidation?';
  const live = new LiveAnswers(
    {
      async *stream(request) {
        if (request.json) yield JSON.stringify({ kind: 'answer', question });
        else yield '   ';
      },
    },
    () => {},
    () => true,
  );
  const id = randomUUID();
  try {
    live.arm(id);
    await live.accept(id, input(question));
    expect(live.snapshot(id)).toMatchObject({
      notice: 'provider',
      cards: [{ status: 'failed' }],
    });
  } finally {
    live.end(id);
  }
});

it('keeps selected-text analysis running when automatic audio capture is turned off', async () => {
  const question = 'How do HTTP caches handle revalidation?';
  const finishSelection = Promise.withResolvers<void>();
  const finishAutomatic = Promise.withResolvers<void>();
  const live = new LiveAnswers(
    {
      async *stream(request, signal) {
        if (request.json) {
          yield JSON.stringify({ kind: 'answer', question });
        } else if (request.system.startsWith('Help with this explicitly submitted material')) {
          yield 'Selected ';
          await finishSelection.promise;
          yield 'answer.';
        } else {
          yield 'Automatic ';
          await finishAutomatic.promise;
          signal.throwIfAborted();
        }
      },
    },
    () => {},
    () => true,
  );
  const id = randomUUID();
  live.arm(id);
  live.setSpeech(id, 'tab_audio');
  const automatic = live.accept(id, input(question));
  const selectionId = live.submitAnalysis(id, { text: 'Cache-Control: max-age=60', images: [] });
  await vi.waitFor(() => expect(live.snapshot(id).cards).toHaveLength(2));
  live.setSpeech(id, 'off');
  expect(live.snapshot(id).cards).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: selectionId, status: 'streaming' }),
      expect.objectContaining({ question, status: 'cancelled' }),
    ]),
  );
  finishAutomatic.resolve();
  finishSelection.resolve();
  await automatic;
  await vi.waitFor(() =>
    expect(live.snapshot(id).cards).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: selectionId, status: 'completed', text: 'Selected answer.' }),
      ]),
    ),
  );
});

it('collects captured speech in On-demand mode and generates only once on request', async () => {
  const calls = vi.fn();
  const live = new LiveAnswers(
    {
      async *stream(request) {
        calls(request);
        yield 'Synthetic generated answer.';
      },
    },
    () => {},
    () => true,
  );
  const id = randomUUID();
  live.arm(id);
  live.setPreferences(id, { ...defaultAnswerPreferences, mode: 'on-demand' });
  await live.accept(id, input('How do caches handle invalidation?'));
  await live.accept(id, input('I appreciate the explanation.'));
  expect(calls).not.toHaveBeenCalled();
  expect(live.snapshot(id).cards).toHaveLength(0);
  const answerId = await live.generate(id);
  await vi.waitFor(() =>
    expect(live.snapshot(id).cards).toMatchObject([
      { id: answerId, source: 'on-demand', status: 'completed' },
    ]),
  );
  expect(calls).toHaveBeenCalledTimes(1);
  await expect(live.generate(id)).rejects.toThrow('NO_ANSWER_CONTEXT');
  live.setPreferences(id, defaultAnswerPreferences);
  expect(live.snapshot(id).cards).toHaveLength(1);
});

it('dismisses only the selected on-demand question and rejects stale generation', async () => {
  const calls = vi.fn();
  const live = new LiveAnswers(
    {
      async *stream(request) {
        calls(request);
        yield 'Synthetic answer.';
      },
    },
    () => {},
    () => true,
  );
  const id = randomUUID();
  try {
    live.arm(id);
    live.setPreferences(id, { ...defaultAnswerPreferences, mode: 'on-demand' });
    await live.accept(id, input('How do caches handle invalidation?'));
    const first = live.snapshot(id).conversation?.candidate?.id;
    expect(first).toBeTruthy();
    expect(() => live.dismissDetected(id, randomUUID())).toThrow('NO_ANSWER_CONTEXT');
    live.dismissDetected(id, first!);
    expect(live.snapshot(id).conversation?.candidate).toBeUndefined();
    expect(live.snapshot(id).cards).toHaveLength(0);
    expect(calls).not.toHaveBeenCalled();
    await live.accept(id, input('How do database indexes work?'));
    const second = live.snapshot(id).conversation?.candidate?.id;
    expect(second).toBeTruthy();
    expect(second).not.toBe(first);
    await expect(live.generate(id, undefined, undefined, first)).rejects.toThrow('NO_ANSWER_CONTEXT');
    expect(() => live.dismissDetected(id, first!)).toThrow('NO_ANSWER_CONTEXT');
    await live.generate(id, undefined, undefined, second);
    expect(live.snapshot(id).cards[0]).toMatchObject({ source: 'on-demand' });
  } finally {
    live.end(id);
  }
});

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

it('keeps a completed answer when a later clause materially changes the question', async () => {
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
    { question: `${prefix} ${suffix}`, status: 'completed' },
    { id: originalId, question: prefix, status: 'completed' },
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
    { question: expect.stringMatching(/…$/), status: 'completed' },
    { id: originalId, question: prefix, status: 'completed' },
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

it('keeps authorized conversation context during a master pause and blocks new requests', async () => {
  const prompts: string[] = [];
  const live = new LiveAnswers(
    {
      async *stream(request) {
        if (request.json) {
          prompts.push(request.text);
          const { transcript } = JSON.parse(request.text) as { transcript: string };
          yield JSON.stringify({ kind: 'answer', question: transcript });
        } else {
          yield 'Synthetic answer.';
        }
      },
    },
    () => {},
    () => true,
  );
  const id = randomUUID();
  const first = 'How do access tokens expire?';
  const second = 'What happens when a refresh request fails?';
  live.arm(id);
  await live.accept(id, input(first));
  const original = live.snapshot(id).cards[0]?.id;
  live.pause(id, true, true);
  expect(live.accept(id, input('How can we recover?'))).toBeUndefined();
  expect(prompts).toHaveLength(1);
  live.arm(id);
  await live.accept(id, input(second));
  expect(prompts.at(-1)).toContain(first);
  expect(live.snapshot(id).cards).toMatchObject([
    { question: second, status: 'completed' },
    { id: original, question: first, status: 'completed' },
  ]);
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
  await live.accept(id, input('I wonder why the parser stops.'));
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

it('rejects unreadable visual evidence and cancels only the disabled input source', async () => {
  const image = { mimeType: 'image/jpeg' as const, data: 'synthetic normalized frame' };
  const provider = {
    async *stream(
      request: Parameters<import('../src/providers/types.js').LanguageProvider['stream']>[0],
      signal: AbortSignal,
    ) {
      if (request.image && request.json) {
        yield '{"readable":false}';
      } else if (request.json) {
        const { transcript } = JSON.parse(request.text) as { transcript: string };
        yield JSON.stringify({ kind: 'answer', question: transcript, confidence: 1 });
      } else {
        signal.throwIfAborted();
        yield 'A supported answer.';
      }
    },
  };
  const live = new LiveAnswers(
    provider,
    () => {},
    () => true,
  );
  const id = randomUUID();
  live.setVision(id, true);
  live.setSpeech(id, 'captions');
  live.submitImage(id, image, Date.now());
  await vi.waitFor(() =>
    expect(live.snapshot(id)).toMatchObject({
      notice: 'unreadable',
      capabilities: { speech: 'captions', vision: 'ready' },
      cards: [],
    }),
  );
  live.setVision(id, false);
  await live.accept(id, input('What is a thread?', 'caption'));
  expect(live.snapshot(id)).toMatchObject({
    capabilities: { speech: 'captions', vision: 'off' },
    cards: [{ source: 'speech', status: 'completed' }],
  });
  live.setVision(id, true);
  live.setSpeech(id, 'off');
  expect(live.snapshot(id).capabilities).toEqual({ speech: 'off', vision: 'ready' });
  live.end(id);
});

it('processes Speech while visual extraction is stalled and keeps Speech active when Vision stops', async () => {
  const extractionStarted = Promise.withResolvers<void>();
  const extractionStopped = Promise.withResolvers<void>();
  const live = new LiveAnswers(
    {
      async *stream({ image, json, text }, signal) {
        if (image && json) {
          extractionStarted.resolve();
          try {
            await new Promise<void>((resolve) =>
              signal.addEventListener('abort', () => resolve(), { once: true }),
            );
            signal.throwIfAborted();
          } finally {
            extractionStopped.resolve();
          }
          return;
        }
        if (json)
          yield JSON.stringify({
            kind: 'answer',
            question: JSON.parse(text).transcript,
            confidence: 1,
          });
        else yield 'Speech answer.';
      },
    },
    () => {},
    () => true,
  );
  const id = randomUUID();
  live.setVision(id, true);
  live.setSpeech(id, 'captions');
  live.submitImage(id, { mimeType: 'image/jpeg', data: 'fixture' }, Date.now());
  await extractionStarted.promise;
  await live.accept(id, input('What is a thread?', 'caption'));
  expect(live.snapshot(id)).toMatchObject({
    capabilities: { speech: 'captions', vision: 'processing' },
    cards: [{ source: 'speech', status: 'completed', text: 'Speech answer.' }],
  });
  live.setVision(id, false);
  await extractionStopped.promise;
  expect(live.snapshot(id)).toMatchObject({
    capabilities: { speech: 'captions', vision: 'off' },
    cards: [{ source: 'speech', status: 'completed' }],
  });
  live.end(id);
});

it('waits briefly for a same-utterance continuation before streaming', async () => {
  const prefix = 'What happens if the connection drops';
  const suffix = 'during a request and then returns?';
  const question = `${prefix} ${suffix}`;
  const live = new LiveAnswers(
    {
      async *stream({ json, text }) {
        if (json) yield JSON.stringify({ kind: 'answer', question: JSON.parse(text).transcript });
        else yield 'The timing changes the recovery behavior.';
      },
    },
    () => {},
    () => true,
  );
  const id = randomUUID();
  live.arm(id);
  const first = live.accept(id, input(prefix));
  live.accept(id, input(suffix));
  await first;
  expect(live.snapshot(id).cards).toMatchObject([{ question, status: 'completed' }]);
  live.end(id);
});

it('retains the newest 100 answers and reports when older ones expire', async () => {
  vi.useFakeTimers();
  const live = new LiveAnswers(
    {
      async *stream({ json, text }) {
        if (json) yield JSON.stringify({ kind: 'answer', question: JSON.parse(text).transcript });
        else yield 'A synthetic response.';
      },
    },
    () => {},
    () => true,
  );
  const id = randomUUID();
  try {
    live.arm(id);
    for (let index = 0; index <= maxLiveCards; index++) {
      if (index % 10 === 0) vi.setSystemTime(Date.now() + 61_000);
      await live.accept(id, input(`What are the constraints for synthetic case ${index}?`));
    }
    const snapshot = liveSnapshotSchema.parse(live.snapshot(id));
    expect(snapshot.historyTrimmed).toBe(true);
    expect(snapshot.cards).toHaveLength(maxLiveCards);
    expect(snapshot.cards[0]?.question).toContain('case 100?');
    expect(snapshot.cards.at(-1)?.question).toContain('case 1?');
  } finally {
    live.end(id);
    vi.useRealTimers();
  }
});

it('reuses grounded screenshot text and retains the original image for math or diagrams', async () => {
  const observed: boolean[] = [];
  const live = new LiveAnswers(
    {
      async *stream({ image, json }) {
        if (json) {
          const diagram = image?.data === 'diagram';
          const question = diagram ? 'How is the flow routed?' : 'What did the notice say?';
          yield JSON.stringify({
            readable: true,
            question,
            excerpt: question,
            confidence: 1,
            references: [],
            kind: diagram ? 'diagram' : 'general',
            imageNeeded: false,
          });
        } else {
          observed.push(Boolean(image));
          yield 'The response follows from the authorized evidence.';
        }
      },
    },
    () => {},
    () => true,
  );
  const id = randomUUID();
  live.setVision(id, true);
  for (const data of ['text', 'diagram']) {
    live.submitImage(id, { mimeType: 'image/jpeg', data }, Date.now());
    await vi.waitFor(() => expect(live.snapshot(id).capabilities?.vision).toBe('ready'));
  }
  expect(observed).toEqual([false, true]);
  live.end(id);
});

it('keeps separate answers for different screenshots that share the same wording', async () => {
  const question = 'Which value is returned?';
  const live = new LiveAnswers(
    {
      async *stream({ image, json }) {
        if (json) {
          yield JSON.stringify({
            readable: true,
            question,
            excerpt: `${question} return ${image?.data}`,
            confidence: 1,
            references: [],
          });
        } else yield `The result is ${image?.data}.`;
      },
    },
    () => {},
    () => true,
  );
  const id = randomUUID();
  live.setVision(id, true);
  for (const data of ['1', '2', '2']) {
    live.submitImage(id, { mimeType: 'image/jpeg', data }, Date.now());
    await vi.waitFor(() => expect(live.snapshot(id).capabilities?.vision).toBe('ready'));
  }
  expect(live.snapshot(id).cards).toMatchObject([
    { question, text: 'The result is 2.' },
    { question, text: 'The result is 1.' },
  ]);
  live.end(id);
});

it('uses live frames for referenced speech and generates a standalone shortcut answer', async () => {
  const screenQuestion = 'What does this diagram show?';
  const spoken = 'How would you explain this diagram?';
  const extract = vi.fn(async function* (request) {
    if (!request.json) {
      yield 'Synthetic visual answer.';
      return;
    }
    yield JSON.stringify({
      readable: true,
      question: screenQuestion,
      excerpt: screenQuestion + ' A diagram with a cache and database.',
      references: ['cache'],
      confidence: 1,
      kind: 'diagram',
    });
  });
  const live = new LiveAnswers(
    {
      async *stream(request) {
        if (request.json) yield JSON.stringify({ kind: 'answer', question: spoken });
        else yield 'Synthetic answer.';
      },
    },
    () => {},
    () => true,
    undefined,
    { stream: extract },
  );
  const id = randomUUID();
  live.setVision(id, true);
  live.setSpeech(id, 'tab_audio');
  live.setVisualContext(id, { mimeType: 'image/jpeg', data: 'synthetic-frame' }, Date.now());
  expect(extract).not.toHaveBeenCalled();
  expect(live.snapshot(id).cards).toHaveLength(0);
  await live.accept(id, input(spoken));
  expect(live.snapshot(id).cards).toMatchObject([{ question: spoken, source: 'combined' }]);
  await live.accept(id, input(spoken, 'caption'));
  expect(extract.mock.calls.filter(([request]) => request.json)).toHaveLength(1);
  expect(live.snapshot(id).cards).toHaveLength(1);
  live.submitImage(id, { mimeType: 'image/jpeg', data: 'synthetic-frame' }, Date.now(), true);
  await vi.waitFor(() =>
    expect(live.snapshot(id).cards[0]).toMatchObject({
      question: screenQuestion,
      source: 'vision',
      status: 'completed',
    }),
  );
});
