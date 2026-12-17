import { providerIssueSchema } from './provider-issues.js';
import { z } from 'zod';
import { LIMITS } from './constants.js';

export const idSchema = z.uuidv4();
export const timestampSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const sequenceSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const textSchema = z
  .string()
  .max(LIMITS.maxTextChars)
  .refine((s) => s.trim().length > 0);
export const roleSchema = z.enum(['capture', 'viewer']);
export const captureStateSchema = z.enum(['idle', 'active', 'paused', 'unavailable']);
export const captureSourceSchema = z.enum(['captions', 'tab_audio', 'selection', 'frame']);
export const viewerModeSchema = z.enum(['live', 'manual']);
export const inputSourceSchema = z.enum(['remote_audio', 'caption', 'manual']);
export const endReasonSchema = z.enum(['requested', 'expired', 'disconnected', 'server_shutdown']);
export const errorCodeSchema = z.enum([
  'INVALID_MESSAGE',
  'UNSUPPORTED_VERSION',
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'SESSION_UNAVAILABLE',
  'PAIRING_UNAVAILABLE',
  'INVALID_STATE',
  'NO_ANSWER_CONTEXT',
  'ATTACHMENT_INVALID',
  'ATTACHMENT_EXPIRED',
  'VOICE_EMPTY',
  'RATE_LIMITED',
  'USAGE_LIMIT',
  'PAYLOAD_TOO_LARGE',
  'BACKPRESSURE',
  'PROVIDER_UNAVAILABLE',
  'INTERNAL_ERROR',
]);

// Shape checks only; tokens must be generated with a cryptographic RNG on the server.
export const tokenSchema = z.base64url().length(43);
export const pairingCodeSchema = z
  .string()
  .length(LIMITS.pairingCodeLength)
  .regex(/^[0-9]+$/);

function decodedBytes(value: string): number {
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
  return (value.length / 4) * 3 - padding;
}

function mediaSchema(maxBytes: number, alignment = 1) {
  return z
    .base64()
    .min(4)
    .max(4 * Math.ceil(maxBytes / 3))
    .refine((value) => {
      const size = decodedBytes(value);
      return value.length % 4 === 0 && size > 0 && size <= maxBytes && size % alignment === 0;
    }, 'Invalid media size or alignment');
}

export const audioChunkSchema = z.strictObject({
  format: z.literal('pcm_s16le'),
  sampleRate: z.literal(LIMITS.audioSampleRate),
  channels: z.literal(1),
  sequence: sequenceSchema,
  data: mediaSchema(LIMITS.maxAudioChunkBytes, 2),
});

export const visualFrameSchema = z.strictObject({
  mimeType: z.enum(['image/jpeg', 'image/png']),
  data: mediaSchema(LIMITS.maxFrameBytes),
});

export const transcriptSchema = z.strictObject({
  id: idSchema,
  source: inputSourceSchema,
  text: textSchema,
  final: z.boolean(),
  timestamp: timestampSchema,
});

export const answerStatusSchema = z.enum(['streaming', 'completed', 'cancelled', 'failed']);
export const answerSchema = z.strictObject({
  id: idSchema,
  question: textSchema,
  text: z.string().max(LIMITS.maxAnswerChars),
  status: answerStatusSchema,
  timestamp: timestampSchema,
});

export const sessionSnapshotSchema = z.strictObject({
  sessionId: idSchema,
  revision: sequenceSchema,
  expiresAt: timestampSchema,
  captureState: captureStateSchema,
  transcripts: z.array(transcriptSchema).max(LIMITS.maxTranscriptEntries),
  answers: z.array(answerSchema).max(LIMITS.maxHistory),
});

export const errorSchema = z.strictObject({
  code: errorCodeSchema,
  retryable: z.boolean(),
  providerIssue: providerIssueSchema.optional(),
});

export type Role = z.infer<typeof roleSchema>;
export type CaptureState = z.infer<typeof captureStateSchema>;
export type CaptureSource = z.infer<typeof captureSourceSchema>;
export type ViewerMode = z.infer<typeof viewerModeSchema>;
export type InputSource = z.infer<typeof inputSourceSchema>;
export type EndReason = z.infer<typeof endReasonSchema>;
export type ErrorCode = z.infer<typeof errorCodeSchema>;
export type AudioChunk = z.infer<typeof audioChunkSchema>;
export type VisualFrame = z.infer<typeof visualFrameSchema>;
export type Transcript = z.infer<typeof transcriptSchema>;
export type Answer = z.infer<typeof answerSchema>;
export type SessionSnapshot = z.infer<typeof sessionSnapshotSchema>;
export type ProtocolError = z.infer<typeof errorSchema>;
