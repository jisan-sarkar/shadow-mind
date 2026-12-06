import { z } from 'zod';
import { providerIssueSchema } from './provider-issues.js';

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
export const aiModelSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9._:/@-]+$/);
export const aiEndpointSchema = z.string().max(2048).url();

export const aiSettingsSchema = z.strictObject({
  revision,
  source: z.enum(['saved', 'environment', 'none']),
  primary: aiProviderSchema.nullable(),
  speech: speechProviderSchema.nullable(),
  model: z.string().max(128).nullable().optional(),
  endpoint: aiEndpointSchema.optional(),
  custom: z
    .strictObject({
      endpoint: aiEndpointSchema,
      credential: z.enum(['saved', 'missing']),
    })
    .optional(),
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
// Personal credentials are never a shared-server administration command.
export const personalProviderSchema = z.strictObject({
  primary: aiProviderSchema,
  key,
  model: aiModelSchema.optional(),
  speech: speechProviderSchema.nullable().optional(),
  speechKey: key.optional(),
}).refine((value) => value.primary !== 'claude'
  ? value.speech === undefined && value.speechKey === undefined
  : value.speech ? Boolean(value.speechKey) : value.speechKey === undefined);
export type PersonalProvider = z.infer<typeof personalProviderSchema>;
export const personalProviderTestPath = '/api/ai/personal/test';

export const aiSettingsCommandSchema = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.enum(['save', 'test']),
    revision,
    primary: aiProviderSchema,
    speech: speechProviderSchema.nullable(),
    model: aiModelSchema.optional(),
    endpoint: aiEndpointSchema.optional(),
    key: key.optional(),
    speechKey: key.optional(),
  }),
  z.strictObject({ action: z.literal('remove'), revision, provider: aiProviderSchema }),
  z.strictObject({ action: z.literal('remove-custom'), revision }),
  z.strictObject({ action: z.literal('reset'), revision }),
  z.strictObject({ action: z.literal('purge'), revision }),
]);
export type AiSettingsCommand = z.input<typeof aiSettingsCommandSchema>;

export const aiSettingsErrorReasonSchema = z.enum([
  'missing-key',
  'conflict',
  'busy',
  'storage',
  'disabled',
  'endpoint-not-allowed',
]);
export type AiSettingsErrorReason = z.infer<typeof aiSettingsErrorReasonSchema>;
export const aiSettingsFailureSchema = z.strictObject({
  reason: z.union([aiSettingsErrorReasonSchema, providerIssueSchema]),
});
export type AiSettingsFailure = z.infer<typeof aiSettingsFailureSchema>;

export const aiSettingsPaths = {
  capabilities: '/api/ai/capabilities',
  settings: '/api/ai/settings',
  change: '/api/ai/settings/change',
} as const;
