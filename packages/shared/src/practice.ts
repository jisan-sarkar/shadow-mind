import { z } from 'zod';

export const practiceTracks = {
  behavioral: {
    label: 'Behavioral',
    questions: [
      'Tell me about a time you took ownership of a difficult problem.',
      'Describe a disagreement with a teammate and how you handled it.',
      'Tell me about a setback and what you changed afterward.',
    ],
    rubric: [
      'Give enough context to understand the situation and your responsibility.',
      'Describe the specific actions you took and why.',
      'Explain the outcome and what you learned.',
    ],
  },
  'technical-communication': {
    label: 'Technical communication',
    questions: [
      'Explain a technical decision you made to someone outside your team.',
      'Describe how you compared two options and chose between them.',
      'Walk through how you diagnosed a problem and verified your fix.',
    ],
    rubric: [
      'State the problem and explain unfamiliar terms.',
      'Explain your reasoning, including constraints and trade-offs.',
      'Describe how you checked the outcome.',
    ],
  },
} as const;

export const practiceTrackSchema = z.enum(['behavioral', 'technical-communication']);
export type PracticeTrack = z.infer<typeof practiceTrackSchema>;
export const maxPracticeAnswerChars = 1500;
const practiceAnswerSchema = z.string().max(maxPracticeAnswerChars).trim().min(1);
export const practiceAnswersSchema = z.tuple([
  practiceAnswerSchema,
  practiceAnswerSchema,
  practiceAnswerSchema,
]);
