import { z } from 'zod';

export const aiProviders = ['groq', 'openai', 'gemini', 'claude'] as const;
export const aiProviderSchema = z.enum(aiProviders);
export const speechProviderSchema = aiProviderSchema.exclude(['claude']);
export type AiProvider = z.infer<typeof aiProviderSchema>;
export type SpeechProviderId = z.infer<typeof speechProviderSchema>;

export const aiCapabilitiesSchema = z.strictObject({
  configuration: z.enum(['configured', 'missing', 'unavailable', 'disabled']),
  settingsEnabled: z.boolean(),
  language: z.boolean(),
  captions: z.boolean(),
  audio: z.boolean(),
  vision: z.boolean(),
});

const revision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const aiSettingsSchema = z.strictObject({
  revision,
  source: z.enum(['saved', 'environment', 'none']),
  primary: aiProviderSchema.nullable(),
  speech: speechProviderSchema.nullable(),
  credentials: z.record(aiProviderSchema, z.enum(['saved', 'environment', 'removed', 'missing'])),
  capabilities: aiCapabilitiesSchema,
});
export type AiSettings = z.infer<typeof aiSettingsSchema>;

const key = z
  .string()
  .trim()
  .min(1)
  .max(4096)
  .regex(/^[\x21-\x7e]+$/);
export const aiSettingsCommandSchema = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('save'),
    revision,
    primary: aiProviderSchema,
    speech: speechProviderSchema.nullable(),
    key: key.optional(),
    speechKey: key.optional(),
  }),
  z.strictObject({ action: z.literal('remove'), revision, provider: aiProviderSchema }),
  z.strictObject({ action: z.literal('reset'), revision }),
  z.strictObject({ action: z.literal('purge'), revision }),
]);
export type AiSettingsCommand = z.input<typeof aiSettingsCommandSchema>;

export const aiSettingsPaths = {
  capabilities: '/api/ai/capabilities',
  settings: '/api/ai/settings',
  change: '/api/ai/settings/change',
} as const;
