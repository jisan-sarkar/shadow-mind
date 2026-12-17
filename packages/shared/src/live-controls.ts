import { z } from 'zod';
import { sequenceSchema } from './schemas.js';
import { answerPreferencesSchema } from './ask.js';
import { maxKnowledgeInstructions, profileReferenceSchema } from './knowledge.js';

export const liveViewSchema = z.enum(['overlay', 'companion']);
export const liveInputStateSchema = z.enum([
  'off',
  'authorization',
  'active',
  'paused',
  'unavailable',
]);
export const liveControlsSchema = z.strictObject({
  revision: sequenceSchema,
  view: liveViewSchema,
  requestedView: liveViewSchema.optional(),
  audio: liveInputStateSchema,
  vision: liveInputStateSchema,
  profileAttached: z.boolean(),
  knowledgeProfile: profileReferenceSchema.nullable().optional(),
  sessionInstructions: z.boolean().optional(),
  answerPreferences: answerPreferencesSchema.optional(),
  paused: z.strictObject({ audio: z.boolean(), vision: z.boolean() }).optional(),
});
export const liveControlActionSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('pause') }),
  z.strictObject({ type: z.literal('resume') }),
  z.strictObject({ type: z.literal('view'), view: liveViewSchema }),
  z.strictObject({ type: z.literal('audio'), enabled: z.boolean() }),
  z.strictObject({ type: z.literal('vision'), enabled: z.boolean() }),
  z.strictObject({ type: z.literal('answer-preferences'), preferences: answerPreferencesSchema }),
  z.strictObject({
    type: z.literal('session-instructions'),
    text: z.string().trim().max(maxKnowledgeInstructions),
  }),
]);
export type LiveControls = z.infer<typeof liveControlsSchema>;
export type LiveControlAction = z.infer<typeof liveControlActionSchema>;
export type LiveView = z.infer<typeof liveViewSchema>;
