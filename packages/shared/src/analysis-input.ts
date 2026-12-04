import { z } from 'zod';
import { visualFrameSchema } from './schemas.js';

export const maxAttachments = 3;
export const maxAttachmentBytes = 225 * 1024;
export const maxSelectionChars = 4000;
export const maxAttachmentInstructionChars = 500;

export const boundedFrame = visualFrameSchema.refine(
  ({ data }) =>
    (data.length * 3) / 4 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0) <=
    maxAttachmentBytes,
);

export const analysisInputSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('selection'),
    text: z
      .string()
      .min(1)
      .max(maxSelectionChars)
      .refine((text) => text.trim().length > 0),
  }),
  z.strictObject({
    kind: z.literal('screenshots'),
    images: z.array(boundedFrame).min(1).max(maxAttachments),
    instruction: z.string().trim().min(1).max(maxAttachmentInstructionChars).optional(),
  }),
]);
export type AnalysisInput = z.infer<typeof analysisInputSchema>;
