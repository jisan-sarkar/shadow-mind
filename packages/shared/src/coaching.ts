import { z } from 'zod';
import { maxPracticeAnswerChars, practiceTrackSchema } from './practice.js';

export const coachingRubricVersion = 1;

export const coachingRubrics = {
  behavioral: [
    {
      label: 'Context and ownership',
      anchors: [
        'No situation or role',
        'Situation or role is vague',
        'Clear situation and personal responsibility',
        'Clear stakes, constraints, and personal responsibility',
      ],
      followup: 'What was at stake, and which part were you personally responsible for?',
    },
    {
      label: 'Action and reasoning',
      anchors: [
        'No personal action described',
        'Action named without reasoning',
        'Specific personal action with reasoning',
        'Specific actions with trade-offs and a clear rationale',
      ],
      followup: 'What did you do yourself, and why did you choose that approach?',
    },
    {
      label: 'Outcome and learning',
      anchors: [
        'No outcome or learning',
        'Generic outcome or lesson',
        'Concrete outcome and connection to a lesson',
        'Concrete evidence of the result and how the lesson changed later behavior',
      ],
      followup: 'What happened as a result, and what would you do differently next time?',
    },
  ],
  'technical-communication': [
    {
      label: 'Problem framing',
      anchors: [
        'No problem stated',
        'Problem is vague or relies on jargon',
        'Clear, understandable problem and context',
        'Accessible framing with clear stakes and constraints',
      ],
      followup: 'How would you explain the problem and why it mattered to a nontechnical teammate?',
    },
    {
      label: 'Reasoning and trade-offs',
      anchors: [
        'No reasoning or decision',
        'Choice stated with little explanation',
        'Reasoned choice with a relevant constraint or alternative',
        'Clear comparison of alternatives and their consequences',
      ],
      followup: 'What alternative did you consider, and which trade-off mattered most?',
    },
    {
      label: 'Verification and outcome',
      anchors: [
        'No outcome or verification',
        'Outcome stated without a check',
        'Concrete verification and result',
        'Evidence of the result with limitations or a follow-up check',
      ],
      followup: 'What signal showed that your approach worked, and what could that signal miss?',
    },
  ],
} as const;

export const coachingDimensionSchema = z.union([z.literal(0), z.literal(1), z.literal(2)]);
export const coachingScoreSchema = z.union([coachingDimensionSchema, z.literal(3)]);
export const coachingScoresSchema = z.tuple([
  coachingScoreSchema,
  coachingScoreSchema,
  coachingScoreSchema,
]);
export const coachingSourceSchema = z.enum(['self', 'ai']);
const stepSchema = z.number().int().min(0).max(4);
const answerSchema = z.string().max(maxPracticeAnswerChars).trim().min(1);
const responseSchema = z.strictObject({
  step: stepSchema,
  question: z.string().min(1).max(350),
  text: answerSchema,
});
export const coachingGradeSchema = z.strictObject({
  score: coachingScoreSchema,
  explanation: z.string().trim().min(1).max(350),
  evidence: z
    .strictObject({
      step: stepSchema,
      excerpt: z.string().trim().min(1).max(250),
    })
    .nullable(),
});
export const coachingGradesSchema = z.tuple([
  coachingGradeSchema,
  coachingGradeSchema,
  coachingGradeSchema,
]);

const actionSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('start'), track: practiceTrackSchema }),
  z.strictObject({ kind: z.literal('sync') }),
  z.strictObject({ kind: z.literal('answer'), step: stepSchema, text: answerSchema }),
  z.strictObject({
    kind: z.literal('followup'),
    step: stepSchema,
    dimension: coachingDimensionSchema,
  }),
  z.strictObject({ kind: z.literal('followup-ai'), step: stepSchema }),
  z.strictObject({ kind: z.literal('assess'), scores: coachingScoresSchema }),
  z.strictObject({ kind: z.literal('assess-ai') }),
  z.strictObject({ kind: z.literal('retry'), text: answerSchema, score: coachingScoreSchema }),
  z.strictObject({ kind: z.literal('retry-ai'), text: answerSchema }),
  z.strictObject({ kind: z.literal('cancel'), id: z.uuidv4() }),
]);
export { actionSchema as coachingActionSchema };

export const coachingRoundSchema = z.strictObject({
  track: practiceTrackSchema,
  rubricVersion: z.literal(coachingRubricVersion),
  startedAt: z.number().int().nonnegative(),
  revision: z.number().int().nonnegative(),
  responses: z.array(responseSchema).max(5),
  next: z.discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('answer'),
      step: stepSchema,
      question: z.string().min(1).max(350),
    }),
    z.strictObject({ kind: z.literal('followup'), step: stepSchema }),
    z.strictObject({ kind: z.literal('review') }),
    z.strictObject({
      kind: z.literal('retry'),
      dimension: coachingDimensionSchema,
      question: z.string().min(1).max(350),
    }),
    z.strictObject({ kind: z.literal('complete') }),
  ]),
  assessment: z
    .strictObject({ source: coachingSourceSchema, grades: coachingGradesSchema })
    .nullable(),
  retry: coachingGradeSchema.nullable(),
  job: z.strictObject({ id: z.uuidv4() }).nullable(),
  notice: z.enum(['failed', 'rate-limited', 'cancelled']).nullable(),
});

export type CoachingAction = z.infer<typeof actionSchema>;
export type CoachingRound = z.infer<typeof coachingRoundSchema>;
export type CoachingResponse = z.infer<typeof responseSchema>;
export type CoachingGrade = z.infer<typeof coachingGradeSchema>;
export type CoachingScore = z.infer<typeof coachingScoreSchema>;
export type CoachingScores = z.infer<typeof coachingScoresSchema>;
export type CoachingDimension = z.infer<typeof coachingDimensionSchema>;

export function coachingRetryDimension(
  grades: readonly [CoachingGrade, CoachingGrade, CoachingGrade],
): CoachingDimension {
  const dimensions = [0, 1, 2] as const;
  return dimensions.reduce((lowest, next) =>
    grades[next].score < grades[lowest].score ? next : lowest,
  );
}

export const progressAttemptSchema = z.strictObject({
  id: z.uuidv4(),
  date: z.number().int().nonnegative().max(8_640_000_000_000_000),
  track: practiceTrackSchema,
  rubricVersion: z.number().int().positive(),
  source: coachingSourceSchema,
  scores: coachingScoresSchema,
  retryScore: coachingScoreSchema.nullable(),
});

export type ProgressAttempt = z.infer<typeof progressAttemptSchema>;
