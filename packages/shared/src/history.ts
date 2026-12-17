import { z } from 'zod';
import { idSchema, timestampSchema } from './schemas.js';
import { liveCardSchema } from './live.js';
import { conversationEntrySchema } from './conversation.js';
import { interviewActionSchema } from './interview.js';

export const historyPath = '/api/history';
export const historyAccessPath = '/api/history/access';
export const companionContextPath = '/api/history/context';
export const millisecondsPerDay = 86_400_000;
export const maxArchivedAnswers = 250;
export const maxArchivedTranscript = 600;
export const usageKinds = [
  'automatic',
  'on-demand',
  'ask',
  'screenshot',
  'screenshots',
  'selection',
  'voice',
  'transcription',
  'document',
  'classification',
  'visual-context',
  'regenerate',
  'refine',
  'summary',
  'meeting-summary',
  'practice',
] as const;
const kind = z.enum(usageKinds);
const days = z.union([z.literal(0), z.literal(7), z.literal(30), z.literal(90), z.literal(-1)]);
export const modelPriceSchema = z.strictObject({
  provider: z.string().trim().min(1).max(40),
  model: z.string().trim().min(1).max(128),
  input: z.number().min(0).max(100_000),
  output: z.number().min(0).max(100_000),
  cached: z.number().min(0).max(100_000).optional(),
  audioMinute: z.number().min(0).max(100_000).optional(),
  image: z.number().min(0).max(100_000).optional(),
  effective: z.iso.date(),
});
export const historySettingsSchema = z.strictObject({
  historyDays: days,
  usageDays: days,
  transcripts: z.boolean(),
  sessionLimit: z.number().int().min(0).max(500),
  dailyLimit: z.number().int().min(0).max(5000),
  dailyWarning: z.number().min(0).max(100_000),
  monthlyWarning: z.number().min(0).max(100_000),
  routing: z.enum(['fixed', 'balanced', 'speed', 'quality', 'cost']),
  prices: z.array(modelPriceSchema).max(20),
});
export const defaultHistorySettings: HistorySettings = {
  historyDays: 0,
  usageDays: 0,
  transcripts: false,
  sessionLimit: 0,
  dailyLimit: 0,
  dailyWarning: 0,
  monthlyWarning: 0,
  routing: 'fixed',
  prices: [],
};
export type HistorySettings = z.infer<typeof historySettingsSchema>;

const nullableCount = z.number().int().nonnegative().safe().nullable();
export const usageRecordSchema = z.strictObject({
  id: idSchema,
  sessionId: idSchema,
  at: timestampSchema,
  provider: z.string().max(40),
  model: z.string().max(128),
  kind,
  status: z.enum(['completed', 'failed', 'cancelled']),
  error: z.string().max(48).optional(),
  durationMs: z.number().nonnegative(),
  firstTextMs: z.number().nonnegative().nullable(),
  contextMs: z.number().nonnegative().optional(),
  input: nullableCount,
  output: nullableCount,
  cached: nullableCount,
  reasoning: nullableCount,
  audioSeconds: z.number().nonnegative().optional(),
  images: z.number().int().nonnegative().optional(),
  cost: z.number().nonnegative().nullable(),
  price: modelPriceSchema.optional(),
});
export type UsageRecord = z.infer<typeof usageRecordSchema>;
export const meetingCitationSchema = z.strictObject({
  id: idSchema,
  excerpt: z.string().trim().min(1).max(240),
});
export const actionItemTextSchema = z.strictObject({
  task: z.string().trim().min(1).max(300),
  assignee: z.string().trim().min(1).max(100).nullable(),
  due: z.string().trim().min(1).max(80).nullable(),
  priority: z.string().trim().min(1).max(40).nullable(),
});
export const actionItemSchema = actionItemTextSchema.extend({
  id: idSchema,
  origin: z.enum(['ai', 'edited', 'manual']),
  completed: z.boolean(),
  citation: meetingCitationSchema.optional(),
});
export const meetingSummarySchema = z.strictObject({
  text: z.string().trim().min(1).max(3500),
  sampled: z.boolean(),
  evidence: z.array(meetingCitationSchema).max(10),
});
export type MeetingAction = z.infer<typeof actionItemSchema>;
export const archivedSessionSchema = z.strictObject({
  id: idSchema,
  title: z.string().max(140),
  startedAt: timestampSchema,
  endedAt: timestampSchema.nullable(),
  durationMs: z.number().nonnegative(),
  status: z.enum(['active', 'paused', 'completed', 'interrupted', 'failed']),
  mode: z.enum(['automatic', 'on-demand']),
  profile: z.string().max(80).optional(),
  cards: z.array(liveCardSchema).max(maxArchivedAnswers),
  transcript: z.array(conversationEntrySchema).max(maxArchivedTranscript),
  summary: z.string().max(4800).optional(),
  meeting: meetingSummarySchema.optional(),
  actions: z.array(actionItemSchema).max(30).optional(),
  practice: z.literal(true).optional(),
});
export type ArchivedSession = z.infer<typeof archivedSessionSchema>;
const filters = {
  from: timestampSchema.optional(),
  to: timestampSchema.optional(),
  provider: z.string().max(40).optional(),
  model: z.string().max(128).optional(),
};
export const historyCommandSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('list'),
    query: z.string().trim().max(160).default(''),
    page: z.number().int().min(0).max(100).default(0),
    sort: z.enum(['newest', 'oldest', 'title']).default('newest'),
    category: z.enum(['session', 'practice']).optional(),
    profile: z.string().max(80).optional(),
    source: z.string().max(24).optional(),
    ...filters,
  }),
  z.strictObject({ type: z.literal('detail'), id: idSchema }),
  z.strictObject({
    type: z.literal('rename'),
    id: idSchema,
    title: z.string().trim().min(1).max(140),
  }),
  z.strictObject({ type: z.literal('delete'), ids: z.array(idSchema).min(1).max(40) }),
  z.strictObject({ type: z.literal('clear'), scope: z.enum(['sessions', 'transcripts', 'usage']) }),
  z.strictObject({
    type: z.literal('summary'),
    id: idSchema,
    regenerate: z.boolean().default(false),
  }),
  z.strictObject({ type: z.literal('meeting-summary'), id: idSchema }),
  z.strictObject({ type: z.literal('interview'), command: interviewActionSchema }),
  z.strictObject({ type: z.literal('practice-profiles') }),
  z.strictObject({
    type: z.literal('action-item'),
    id: idSchema,
    itemId: idSchema.optional(),
    value: actionItemTextSchema.extend({ completed: z.boolean() }).nullable(),
  }),
  z.strictObject({ type: z.literal('settings'), value: historySettingsSchema.optional() }),
  z.strictObject({ type: z.literal('update-settings'), value: historySettingsSchema.partial() }),
  z.strictObject({
    type: z.literal('usage'),
    ...filters,
    kind: kind.optional(),
    sessionId: idSchema.optional(),
    zone: z.string().max(80).default('UTC'),
    page: z.number().int().min(0).max(100).default(0),
  }),
  z.strictObject({
    type: z.literal('export'),
    id: idSchema,
    format: z.enum(['txt', 'md', 'json', 'csv']),
    scope: z.enum(['session', 'answers', 'transcript', 'summary', 'usage', 'actions']),
    selected: z.array(idSchema).max(maxArchivedAnswers).optional(),
    timestamps: z.boolean(),
    labels: z.boolean(),
    sources: z.boolean(),
    usage: z.boolean(),
    providers: z.boolean().default(true),
  }),
]);
export type HistoryCommand = z.input<typeof historyCommandSchema>;

export const popupHistoryListSchema = z.strictObject({
  rows: z.array(z.strictObject({
    id: idSchema, title: z.string().max(140), startedAt: timestampSchema,
    answers: z.number().int().nonnegative(),
  })).max(15),
  more: z.boolean(),
});
export const popupHistoryDetailSchema = archivedSessionSchema.pick({
  id: true, title: true, startedAt: true, cards: true,
});
export const popupHistorySettingsSchema = z.strictObject({
  days: days, count: z.number().int().nonnegative(),
});
