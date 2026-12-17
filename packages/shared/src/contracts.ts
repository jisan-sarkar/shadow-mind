import { z } from 'zod';
import { personalProviderSchema } from './ai-settings.js';
import { PROTOCOL_VERSION } from './constants.js';
import {
  errorSchema,
  idSchema,
  pairingCodeSchema,
  timestampSchema,
  tokenSchema,
} from './schemas.js';

// Liveness does not establish protocol compatibility, authentication or AI readiness.
export const healthResponseSchema = z.object({ status: z.literal('ok') });
export type HealthResponse = z.infer<typeof healthResponseSchema>;

// Acknowledgement is necessary but does not prove actual participant consent.
export const createSessionRequestSchema = z.strictObject({
  version: z.literal(PROTOCOL_VERSION),
  authorizedUse: z.literal(true),
});

export const createPairingRequestSchema = z.strictObject({
  version: z.literal(PROTOCOL_VERSION),
  intent: z.literal('pair'),
  personalProvider: personalProviderSchema.optional(),
});

export const createSessionResponseSchema = z.strictObject({
  sessionId: idSchema,
  role: z.literal('capture'),
  token: tokenSchema,
  pairingCode: pairingCodeSchema,
  pairingExpiresAt: timestampSchema,
  // Separate guest invitation capability; never accepted as an owner credential.
  invitationCode: tokenSchema.optional(),
  expiresAt: timestampSchema,
});

export const pairSessionRequestSchema = z.strictObject({
  version: z.literal(PROTOCOL_VERSION),
  pairingCode: pairingCodeSchema,
});

export const handoffRequestSchema = z.strictObject({
  version: z.literal(PROTOCOL_VERSION),
  code: tokenSchema,
});

export const viewerSessionResponseSchema = z.strictObject({
  sessionId: idSchema,
  role: z.literal('viewer'),
  token: tokenSchema,
  expiresAt: timestampSchema,
});
export const pairSessionResponseSchema = viewerSessionResponseSchema;

export const apiErrorResponseSchema = z.strictObject({ error: errorSchema });

export type CreatePairingRequest = z.infer<typeof createPairingRequestSchema>;
export type CreateSessionRequest = z.infer<typeof createSessionRequestSchema>;
export type CreateSessionResponse = z.infer<typeof createSessionResponseSchema>;
export type PairSessionRequest = z.infer<typeof pairSessionRequestSchema>;
export type PairSessionResponse = z.infer<typeof pairSessionResponseSchema>;
export type ViewerSessionResponse = z.infer<typeof viewerSessionResponseSchema>;
export type ApiErrorResponse = z.infer<typeof apiErrorResponseSchema>;
