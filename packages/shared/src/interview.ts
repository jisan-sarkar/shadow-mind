import { z } from 'zod';
import { idSchema } from './schemas.js';

export const interviewTopics = [
  'General technical',
  'Behavioral',
  'Programming',
  'Frontend',
  'Backend',
  'System design',
  'Databases',
  'DevOps',
  'Role-specific',
  'Custom',
] as const;

export const interviewSetupSchema = z.strictObject({
  topic: z.enum(interviewTopics),
  role: z.string().trim().max(100),
  experience: z.enum(['early-career', 'mid-level', 'senior']),
  difficulty: z.enum(['introductory', 'standard', 'challenging']),
  mode: z.enum(['guided', 'simulation']),
  language: z.string().trim().max(60),
  count: z.number().int().min(2).max(8),
  profile: idSchema.optional(),
  background: z.string().trim().max(2500),
  job: z.string().trim().max(2500),
  instructions: z.string().trim().max(600),
  authorized: z.literal(true),
});
export type InterviewSetup = z.input<typeof interviewSetupSchema>;

export const interviewActionSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('status') }),
  z.strictObject({ action: z.literal('setup'), setup: interviewSetupSchema }),
  z.strictObject({
    action: z.literal('respond'),
    id: idSchema,
    number: z.number().int().min(1).max(8),
    answer: z.string().trim().min(1).max(2200),
  }),
  z.strictObject({
    action: z.literal('skip'),
    id: idSchema,
    number: z.number().int().min(1).max(8),
  }),
  z.strictObject({ action: z.literal('hint'), id: idSchema }),
  z.strictObject({ action: z.literal('next'), id: idSchema }),
  z.strictObject({ action: z.literal('pause'), id: idSchema }),
  z.strictObject({ action: z.literal('resume'), id: idSchema }),
  z.strictObject({ action: z.literal('finish'), id: idSchema }),
  z.strictObject({ action: z.literal('discard'), id: idSchema }),
]);
export type InterviewCommand = z.input<typeof interviewActionSchema>;
export type InterviewState = {
  id: string;
  status: 'active' | 'paused' | 'between' | 'ready' | 'complete';
  mode: InterviewSetup['mode'];
  count: number;
  question: string;
  responses: { id: string; question: string; answer: string | null; at: number }[];
  hint?: string;
  guidance?: string;
  feedback?: string;
  archived?: boolean;
  questionUnavailable?: 'provider' | 'usage-limit';
};
