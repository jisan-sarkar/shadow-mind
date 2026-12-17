import { z } from 'zod';
import { LIMITS } from './constants.js';
import { boundedFrame, maxAttachments, maxSelectionChars } from './analysis-input.js';
import { intelligenceSettingsSchema } from './conversation.js';
import { idSchema } from './schemas.js';

export const answerModeSchema = z.enum(['automatic', 'on-demand']);
export const answerPreferencesSchema = z.strictObject({
  mode: answerModeSchema,
  intelligence: intelligenceSettingsSchema.optional(),
  length: z.enum(['concise', 'balanced', 'detailed']),
  tone: z.enum(['professional', 'conversational', 'technical', 'simple']),
  language: z
    .string()
    .trim()
    .max(30)
    .regex(/^[\p{L}\p{M} -]*$/u),
  programmingLanguage: z
    .string()
    .trim()
    .max(30)
    .regex(/^[\p{L}\d .+#-]*$/u),
});
export type AnswerPreferences = z.infer<typeof answerPreferencesSchema>;
export const defaultAnswerPreferences: AnswerPreferences = {
  mode: 'automatic',
  length: 'balanced',
  tone: 'professional',
  language: '',
  programmingLanguage: '',
};
export const answerPreferencesKey = 'shadow-mind-answer-preferences';

export const maxAskText = 4000;
export const maxDocuments = 2;
export const maxDocumentBytes = 96 * 1024;
export const maxDocumentText = 14_000;
export const maxVoiceSeconds = 14;
export const maxVoiceBytes = maxVoiceSeconds * LIMITS.audioSampleRate * 2;
const encoded = (budget: number) =>
  z
    .base64()
    .min(4)
    .max(Math.ceil(budget / 3) * 4)
    .refine(
      (data) =>
        (data.length * 3) / 4 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0) <= budget,
    );
export const askDocumentSchema = z.strictObject({
  name: z
    .string()
    .min(1)
    .max(120)
    .regex(/^[^\p{C}/\\]+$/u),
  data: encoded(maxDocumentBytes),
});
export type AskDocument = z.infer<typeof askDocumentSchema>;

export const askInputSchema = z
  .strictObject({
    text: z.string().max(maxAskText),
    selection: z.string().max(maxSelectionChars).optional(),
    images: z.array(boundedFrame).max(maxAttachments),
    documents: z.array(askDocumentSchema).max(maxDocuments),
  })
  .refine(({ text, selection, images, documents }) =>
    Boolean(text.trim() || selection?.trim() || images.length || documents.length),
  );
export type AskInput = z.infer<typeof askInputSchema>;
export const refinementSchema = z.enum(['regenerate', 'shorten', 'expand', 'simplify', 'explain']);
export const refinementLabels = {
  regenerate: 'Regenerate',
  shorten: 'Shorten',
  expand: 'Expand',
  simplify: 'Simplify',
  explain: 'Explain further',
} as const;

export const askActionSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('submit'),
    input: askInputSchema,
    authorizedUse: z.literal(true),
  }),
  z.strictObject({
    type: z.literal('generate'),
    authorizedUse: z.literal(true),
    candidateId: idSchema.optional(),
  }),
  z.strictObject({ type: z.literal('stop'), answerId: idSchema }),
  z.strictObject({
    type: z.literal('refine'),
    answerId: idSchema,
    operation: refinementSchema,
    authorizedUse: z.literal(true),
  }),
  z.strictObject({
    type: z.literal('voice'),
    pcm: encoded(maxVoiceBytes),
    authorizedUse: z.literal(true),
  }),
]);
export type AskAction = z.infer<typeof askActionSchema>;

export function askFailure(code: string): string {
  const messages: Record<string, string> = {
    NO_ANSWER_CONTEXT: 'No new question or useful captured context is available.',
    ATTACHMENT_INVALID: 'A document is unreadable, unsupported, or exceeds the extraction limit.',
    ATTACHMENT_EXPIRED: 'The original input expired. Attach it again in Ask AI.',
    VOICE_EMPTY: 'No speech was recognized. Record a short question and try again.',
    BACKPRESSURE: 'Wait for the current request to finish, then try again.',
    USAGE_LIMIT: 'A personal usage limit was reached. Review Usage settings.',
    RATE_LIMITED: 'The request limit was reached. Wait briefly and try again.',
    PAYLOAD_TOO_LARGE: 'These attachments exceed the upload limit. Remove a file and retry.',
    INVALID_STATE:
      'The request is unavailable in the current session state. Check Pause and the selected mode.',
    INVALID_MESSAGE: 'Check the question and attached files, then try again.',
    FORBIDDEN: 'This interface is not authorized to make the request.',
  };
  return messages[code] ?? 'Could not complete the request. Check the connection and try again.';
}
