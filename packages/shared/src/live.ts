import { z } from 'zod';
import { idSchema, sequenceSchema, timestampSchema } from './schemas.js';

export const maxLiveQuestionChars = 600;

export const liveCardSchema = z.strictObject({
  id: idSchema,
  question: z.string().min(1).max(maxLiveQuestionChars),
  text: z.string().max(2200),
  status: z.enum(['streaming', 'completed', 'cancelled', 'failed']),
  createdAt: timestampSchema,
});
export const liveNoticeSchema = z.enum(['provider', 'rate-limit', 'busy']);
export const liveSnapshotSchema = z.strictObject({
  revision: sequenceSchema,
  armed: z.boolean(),
  notice: liveNoticeSchema.nullable(),
  cards: z.array(liveCardSchema).max(12),
});
export type LiveSnapshot = z.infer<typeof liveSnapshotSchema>;
