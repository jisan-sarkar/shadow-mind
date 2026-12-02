import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { practiceTrackSchema } from '@shadow-mind/shared';
import type {
  CoachingDimension,
  CoachingRound,
  CoachingScores,
  PracticeTrack,
} from '@shadow-mind/shared';
import { Coaching } from '../src/coaching/coaching.js';
import { loadConfig } from '../src/config.js';
import { AppError } from '../src/lib/errors.js';
import { CompatibleLanguageProvider } from '../src/providers/llm.js';

type Example = { opener: string; action: string; outcome: string; scores: CoachingScores };

// Fictional responses calibrated against the three rubric anchors. Missing, weak,
// mixed and strong responses are represented in both tracks.
const examples: Record<PracticeTrack, readonly Example[]> = {
  behavioral: [
    {
      opener: 'I do not recall a situation.',
      action: 'I cannot think of an action.',
      outcome: 'I do not know the result.',
      scores: [0, 0, 0],
    },
    {
      opener: 'Something went wrong in a club project.',
      action: 'We dealt with it.',
      outcome: 'It turned out okay.',
      scores: [1, 1, 1],
    },
    {
      opener: 'Our library club was preparing a sale. I was responsible for packing the books.',
      action: 'I made a packing list so nothing would be left behind.',
      outcome: 'I do not know the result.',
      scores: [2, 2, 0],
    },
    {
      opener:
        'Two volunteers called out before a time-limited library sale. I was the packing lead and had one cart for 80 books.',
      action:
        'I moved heavy books first so the cart would stay stable. I considered postponing but the venue had no spare dates.',
      outcome:
        'We set up 20 minutes early. I reused the load checklist at the next event and briefed the new lead.',
      scores: [3, 3, 3],
    },
    {
      opener: 'During a community mural project I tracked paint orders and had a fixed budget.',
      action: 'We took care of it.',
      outcome:
        'All five colors arrived by Friday. I learned to confirm delivery before scheduling the volunteers.',
      scores: [2, 1, 2],
    },
    {
      opener: 'A problem came up when organizing a picnic.',
      action:
        'I called the park office to get an alternate spot because our reservation had been lost.',
      outcome: 'I do not know how the picnic went.',
      scores: [1, 2, 0],
    },
    {
      opener:
        'I was responsible for reminders for a fiction workshop that needed five attendees to run and had one day left to fill two spots.',
      action: 'I did not take any action.',
      outcome: 'I did not check what happened.',
      scores: [3, 0, 0],
    },
    {
      opener: 'My role was to label boxes for a fictional donation drive.',
      action:
        'I tested a numbered label system and a color scheme. I picked numbers because it was easier to read them in low light.',
      outcome: 'It worked, as far as I could tell.',
      scores: [2, 3, 1],
    },
    {
      opener: 'I helped with an event once.',
      action:
        'I checked each registration against the room list because people were being sent to the wrong place.',
      outcome:
        'Wrong-room arrivals went from six to one. I briefed the next shift and we kept the cross-check the following week.',
      scores: [1, 2, 3],
    },
    {
      opener:
        'A bad weather forecast threatened our outdoor rehearsal. I owned scheduling and the only covered room could hold half the cast.',
      action: 'I split the cast into two groups to fit the room.',
      outcome: 'Both groups rehearsed. I learned to check indoor capacity in advance.',
      scores: [3, 2, 2],
    },
  ],
  'technical-communication': [
    {
      opener: 'I do not have an example.',
      action: 'I did not make a decision.',
      outcome: 'I did not check anything.',
      scores: [0, 0, 0],
    },
    {
      opener: 'The app had a performance problem.',
      action: 'We used a different method.',
      outcome: 'It seemed better.',
      scores: [1, 1, 1],
    },
    {
      opener:
        'A shop app took seconds to show its order list, which made staff wait between customers.',
      action: 'I paged orders to avoid loading thousands at once.',
      outcome: 'I did not measure the outcome.',
      scores: [2, 2, 0],
    },
    {
      opener:
        'A school check-in tool stalled during the morning rush, leaving teachers waiting. It had to work with slow Wi-Fi and an existing tablet.',
      action:
        'I compared sending the full list against sending just differences. Differences used less data but needed a local copy; we kept a full reload for recovery.',
      outcome:
        'We replayed 100 fictional check-ins on slow Wi-Fi and cut the median wait from 4 seconds to 1. We planned a separate test of reconnect behavior.',
      scores: [3, 3, 3],
    },
    {
      opener: 'A scheduling page allowed two people to book the same room.',
      action: 'We changed the booking code.',
      outcome:
        'I ran simultaneous bookings for 20 fictional pairs and saw only one reservation per room each time.',
      scores: [2, 1, 2],
    },
    {
      opener: 'The job had a cache issue.',
      action:
        'I cleared only the affected entries because a full reset would make every user wait.',
      outcome: 'I never checked the result.',
      scores: [1, 2, 0],
    },
    {
      opener:
        'A nonprofit had to publish 200 fictional listings on a slow connection before an event. Staff needed a reliable upload form on old laptops.',
      action: 'I did not select an approach.',
      outcome: 'I did not collect results.',
      scores: [3, 0, 0],
    },
    {
      opener: 'The report exported duplicate rows when the user retried.',
      action:
        'I compared a client-side guard with a server request identifier. The guard was cheap but lost on reload; the identifier also protected retries from a second tab.',
      outcome: 'People said it worked.',
      scores: [2, 3, 1],
    },
    {
      opener: 'Something was wrong with our alerts.',
      action:
        'I grouped repeat alerts by service because operators were reading copies of the same incident.',
      outcome:
        'The replay dropped from 40 alerts to 8. It covered one service, so we replayed a second service before rollout.',
      scores: [1, 2, 3],
    },
    {
      opener:
        'A ferry timetable page had to load on old phones over spotty Wi-Fi before riders reached the dock.',
      action: 'I compressed the schedule pictures so early downloads were smaller.',
      outcome: 'A throttled network test loaded the fixture in 2 seconds instead of 5.',
      scores: [3, 2, 2],
    },
  ],
};

assert(
  process.argv.includes('--live'),
  'Pass --live to send the fictional cases to the configured AI provider.',
);
const config = loadConfig();
assert(config.ai, 'Enable and configure the AI provider for the evaluation.');
const timeoutMs = config.ai.timeoutMs;
const provider = new CompatibleLanguageProvider({
  baseUrl: config.ai.baseUrl,
  apiKey: config.ai.apiKey,
  model: config.ai.llmModel,
  timeoutMs: config.ai.timeoutMs,
});

let passed = 0;
let rejected = 0;
let total = 0;
let cooldowns = 0;

async function completion(input: Parameters<CompatibleLanguageProvider['stream']>[0]) {
  for (;;) {
    try {
      let text = '';
      for await (const chunk of provider.stream(input, AbortSignal.timeout(timeoutMs))) {
        text += chunk;
        if (text.length > 16_000) throw new Error('Oversized response');
      }
      return { text };
    } catch (error) {
      if (!(error instanceof AppError) || error.code !== 'RATE_LIMITED')
        return { error: 'failed' } as const;
      if (cooldowns >= 4) return { error: 'rate-limited' } as const;
      cooldowns++;
      console.log('Provider rate limit reached. Pausing the synthetic evaluation for 65 seconds.');
      await delay(65_000);
    }
  }
}

for (const track of practiceTrackSchema.options) {
  for (const example of examples[track]) {
    total++;
    const result = Promise.withResolvers<CoachingRound>();
    const coaching = new Coaching(
      (_id, input, finish) => {
        const id = crypto.randomUUID();
        void completion(input).then(finish);
        return id;
      },
      () => {},
      (_id, round) => result.resolve(round),
    );
    const id = crypto.randomUUID();
    coaching.handle(id, { kind: 'start', track });
    const answers = [
      example.opener,
      example.action,
      example.action,
      example.outcome,
      example.outcome,
    ];
    for (const [step, text] of answers.entries()) {
      coaching.handle(id, { kind: 'answer', step, text });
      if (step === 0 || step === 2)
        coaching.handle(id, {
          kind: 'followup',
          step,
          dimension: (step === 0 ? 1 : 2) satisfies CoachingDimension,
        });
    }
    coaching.handle(id, { kind: 'assess-ai' });
    const { assessment } = await result.promise;
    if (!assessment) rejected++;
    else if (
      assessment.grades.every(
        ({ score }, dimension) => Math.abs(score - example.scores[dimension]!) <= 1,
      )
    )
      passed++;
    if (total < 20) await delay(12_000);
  }
}
console.log(
  `Rubric agreement: ${passed}/${total}. Rejected provider responses: ${rejected}. Rate-limit pauses: ${cooldowns}.`,
);
if (total !== 20 || passed < 18) process.exitCode = 1;
