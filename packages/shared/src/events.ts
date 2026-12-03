import { z } from 'zod';
import { liveCapabilitiesSchema, liveDeltaSchema, liveSnapshotSchema } from './live.js';
import { LIMITS, PROTOCOL_VERSION } from './constants.js';
import { coachingActionSchema, coachingRoundSchema } from './coaching.js';
import { practiceAnswersSchema, practiceTrackSchema } from './practice.js';
import {
  answerSchema,
  audioChunkSchema,
  captureSourceSchema,
  captureStateSchema,
  endReasonSchema,
  errorSchema,
  idSchema,
  pairingCodeSchema,
  roleSchema,
  sequenceSchema,
  sessionSnapshotSchema,
  textSchema,
  timestampSchema,
  tokenSchema,
  transcriptSchema,
  visualFrameSchema,
  viewerModeSchema,
} from './schemas.js';
import type { Role } from './schemas.js';

const version = z.literal(PROTOCOL_VERSION);
const request = { version, requestId: idSchema };
const update = { version, revision: sequenceSchema };

// Authentication is the first message on each connection. No role or session ID
// supplied by the client is trusted as proof of authorization.
export const clientEventSchema = z.discriminatedUnion('type', [
  z.strictObject({ ...request, type: z.literal('auth'), token: tokenSchema }),
  z.strictObject({ ...request, type: z.literal('ping') }),
  z.strictObject({ ...request, type: z.literal('session.sync') }),
  z.strictObject({ ...request, type: z.literal('session.end') }),
  z.strictObject({ ...request, type: z.literal('pairing.watch') }),
  z.strictObject({ ...request, type: z.literal('pairing.renew') }),
  z.strictObject({ ...request, type: z.literal('viewer.ready') }),
  z.strictObject({
    ...request,
    type: z.literal('capture.state'),
    state: captureStateSchema,
    source: captureSourceSchema.optional(),
    authorizedUse: z.literal(true).optional(),
    activation: idSchema.optional(),
    sourceChange: z.literal(true).optional(),
    speechOnly: z.literal(true).optional(),
  }),
  z.strictObject({
    ...request,
    type: z.literal('input.audio'),
    chunk: audioChunkSchema,
    activation: idSchema.optional(),
  }),
  z.strictObject({
    ...request,
    type: z.literal('input.caption'),
    utteranceId: idSchema,
    text: textSchema,
    final: z.boolean(),
    automatic: z.literal(true).optional(),
    activation: idSchema.optional(),
  }),
  z.strictObject({ ...request, type: z.literal('input.frame'), frame: visualFrameSchema }),
  z.strictObject({
    ...request,
    type: z.literal('vision.set'),
    activation: idSchema.nullable(),
  }),
  z.strictObject({
    ...request,
    type: z.literal('vision.share'),
    activation: idSchema,
    authorizedUse: z.literal(true),
    frame: visualFrameSchema,
  }),
  z.strictObject({
    ...request,
    type: z.literal('profile.set'),
    text: z.string().trim().min(1).max(4000).nullable(),
  }),
  z.strictObject({ ...request, type: z.literal('input.manual'), text: textSchema }),
  z.strictObject({
    ...request,
    type: z.literal('practice.debrief'),
    track: practiceTrackSchema,
    answers: practiceAnswersSchema,
  }),
  z.strictObject({ ...request, type: z.literal('live.enable'), authorizedUse: z.literal(true) }),
  z.strictObject({ ...request, type: z.literal('live.sync') }),
  z.strictObject({ ...request, type: z.literal('assistant.cancel'), answerId: idSchema }),
  z.strictObject({ ...request, type: z.literal('coach.action'), action: coachingActionSchema }),
]);

export const serverEventSchema = z.discriminatedUnion('type', [
  z.strictObject({
    ...request,
    type: z.literal('auth.ok'),
    role: roleSchema,
    snapshot: sessionSnapshotSchema,
  }),
  z.strictObject({ ...request, type: z.literal('pong') }),
  z.strictObject({ ...request, type: z.literal('ack') }),
  z.strictObject({
    version,
    type: z.literal('live.snapshot'),
    requestId: idSchema.optional(),
    live: liveSnapshotSchema,
  }),
  z.strictObject({ version, type: z.literal('live.delta'), delta: liveDeltaSchema }),
  z.strictObject({ version, type: z.literal('live.status'), armed: z.boolean() }),
  z.strictObject({
    version,
    type: z.literal('live.capabilities'),
    capabilities: liveCapabilitiesSchema,
  }),
  z.strictObject({
    version,
    type: z.literal('coach.snapshot'),
    requestId: idSchema.optional(),
    round: coachingRoundSchema,
  }),
  z.strictObject({
    version,
    type: z.literal('pairing.status'),
    requestId: idSchema.optional(),
    paired: z.boolean(),
    mode: viewerModeSchema.optional(),
  }),
  z.strictObject({
    ...request,
    type: z.literal('pairing.issued'),
    pairingCode: pairingCodeSchema,
    pairingExpiresAt: timestampSchema,
  }),
  z.strictObject({
    ...request,
    type: z.literal('session.snapshot'),
    snapshot: sessionSnapshotSchema,
  }),
  z.strictObject({
    version,
    type: z.literal('error'),
    requestId: idSchema.optional(),
    error: errorSchema,
    source: z.literal('remote_audio').optional(),
  }),
  z.strictObject({ ...update, type: z.literal('capture.updated'), state: captureStateSchema }),
  z.strictObject({
    ...update,
    type: z.literal('transcript.updated'),
    transcript: transcriptSchema,
  }),
  z.strictObject({
    ...update,
    type: z.literal('assistant.started'),
    answer: answerSchema.extend({ status: z.literal('streaming'), text: z.literal('') }),
  }),
  z.strictObject({
    ...update,
    type: z.literal('assistant.delta'),
    answerId: idSchema,
    delta: z.string().min(1).max(LIMITS.maxDeltaChars),
  }),
  z.strictObject({
    ...update,
    type: z.literal('assistant.finished'),
    answerId: idSchema,
    status: z.enum(['completed', 'cancelled', 'failed']),
  }),
  z.strictObject({ ...update, type: z.literal('session.ended'), reason: endReasonSchema }),
]);

export type ClientEvent = z.infer<typeof clientEventSchema>;
export type ServerEvent = z.infer<typeof serverEventSchema>;
export type ClientEventType = ClientEvent['type'];
export type ServerEventType = ServerEvent['type'];

const roleEvents = {
  capture: [
    'ping',
    'session.sync',
    'session.end',
    'pairing.watch',
    'pairing.renew',
    'live.enable',
    'capture.state',
    'input.audio',
    'input.caption',
    'input.frame',
    'vision.set',
    'vision.share',
    'profile.set',
    'assistant.cancel',
  ],
  viewer: [
    'ping',
    'session.sync',
    'session.end',
    'input.manual',
    'practice.debrief',
    'coach.action',
    'live.sync',
    'viewer.ready',
    'assistant.cancel',
  ],
} as const satisfies Record<Role, readonly ClientEventType[]>;

// Only for post-authentication authorization; lifecycle checks are separate.
export function isEventAllowed(role: Role, type: ClientEventType): boolean {
  const allowed: readonly ClientEventType[] = roleEvents[role];
  return allowed.includes(type);
}
