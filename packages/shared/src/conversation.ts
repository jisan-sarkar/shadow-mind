import { z } from 'zod';
import { idSchema, timestampSchema } from './schemas.js';

export const speechLanguages = {
  '': 'Automatic',
  en: 'English',
  bn: 'Bengali',
  es: 'Spanish',
  fr: 'French',
  de: 'German',
  hi: 'Hindi',
  ar: 'Arabic',
  pt: 'Portuguese',
  ja: 'Japanese',
  zh: 'Chinese',
} as const;
export const languageHintSchema = z.enum([
  '',
  'en',
  'bn',
  'es',
  'fr',
  'de',
  'hi',
  'ar',
  'pt',
  'ja',
  'zh',
]);
export type LanguageHint = Exclude<z.infer<typeof languageHintSchema>, ''>;

export const intelligenceSettingsSchema = z.strictObject({
  sensitivity: z.enum(['conservative', 'balanced', 'responsive']),
  suppressDuplicates: z.boolean(),
  transcriptionLanguage: languageHintSchema,
  detectionLanguage: languageHintSchema,
  useContext: z.boolean(),
  formatAnswers: z.boolean(),
  visualSampleMs: z.union([z.literal(1800), z.literal(3000), z.literal(5000)]).optional(),
  includeVoiceContext: z.boolean(),
  ignoreOwnSpeech: z.boolean(),
});
export type IntelligenceSettings = z.infer<typeof intelligenceSettingsSchema>;
export const defaultIntelligenceSettings: IntelligenceSettings = {
  sensitivity: 'balanced',
  suppressDuplicates: true,
  transcriptionLanguage: '',
  detectionLanguage: '',
  useContext: true,
  formatAnswers: true,
  visualSampleMs: 1800,
  includeVoiceContext: false,
  ignoreOwnSpeech: true,
};

export const maxConversationEntries = 48;
export const maxConversationText = 840;
export const conversationSourceLabels = {
  caption: 'Meeting captions',
  remote_audio: 'Tab audio',
  voice: 'Voice question',
} as const;
export const conversationEntrySchema = z.strictObject({
  id: idSchema,
  source: z.enum(['caption', 'remote_audio', 'voice']),
  speaker: z.enum(['you', 'unknown']),
  text: z.string().min(1).max(maxConversationText),
  timestamp: timestampSchema,
  final: z.boolean(),
  question: z.literal(true).optional(),
});
export type ConversationEntry = z.infer<typeof conversationEntrySchema>;

export const transcriptionStatusSchema = z.enum([
  'listening',
  'transcribing',
  'paused',
  'unavailable',
]);
export type TranscriptionStatus = z.infer<typeof transcriptionStatusSchema>;

export const conversationSchema = z.strictObject({
  entries: z.array(conversationEntrySchema).max(maxConversationEntries),
  transcription: transcriptionStatusSchema.optional(),
  waiting: z.literal(true).optional(),
  candidate: z
    .strictObject({
      id: idSchema.optional(),
      text: z.string().min(1).max(600),
      source: z.enum(['speech', 'vision', 'combined']),
      timestamp: timestampSchema,
    })
    .optional(),
});
export type Conversation = z.infer<typeof conversationSchema>;

export const conversationDeltaSchema = conversationSchema.extend({
  order: z.array(idSchema).max(maxConversationEntries).optional(),
});
export type ConversationDelta = z.infer<typeof conversationDeltaSchema>;

export function applyConversationDelta(
  previous: Conversation | undefined,
  delta: ConversationDelta,
): Conversation | undefined {
  const entries = new Map((previous?.entries ?? []).map((entry) => [entry.id, entry]));
  for (const entry of delta.entries) entries.set(entry.id, entry);
  const order = delta.order ?? previous?.entries.map(({ id }) => id) ?? [];
  const orderedIds = new Set(order);
  const ordered = order.map((id) => entries.get(id));
  if (
    orderedIds.size !== order.length ||
    ordered.some((entry) => !entry) ||
    new Set(delta.entries.map(({ id }) => id)).size !== delta.entries.length ||
    delta.entries.some(({ id }) => !orderedIds.has(id))
  )
    return undefined;
  const { transcription, waiting, candidate } = delta;
  return {
    entries: ordered as ConversationEntry[],
    ...(transcription && { transcription }),
    ...(waiting && { waiting }),
    ...(candidate && { candidate }),
  };
}
