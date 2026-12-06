import { providerIssueSchema } from './provider-issues.js';
import {
  applyConversationDelta,
  conversationDeltaSchema,
  conversationSchema,
} from './conversation.js';
import { z } from 'zod';
import { idSchema, sequenceSchema, timestampSchema } from './schemas.js';
import { knowledgeSourceSchema, profileReferenceSchema } from './knowledge.js';

export const maxLiveQuestionChars = 600;
export const maxLiveAnswerChars = 2200;
export const maxLiveCards = 100;
export const liveQuestionKindSchema = z.enum([
  'general',
  'concept',
  'comparison',
  'code',
  'debugging',
  'math',
  'diagram',
  'multiple-choice',
  'system-design',
  'behavioral',
  'follow-up',
  'document',
  'visual-analysis',
]);
export const liveVisualDetailsSchema = z.strictObject({
  code: z.string().min(1).max(1200).optional(),
  choices: z.array(z.string().min(1).max(240)).max(8).optional(),
  constraints: z.array(z.string().min(1).max(240)).max(8).optional(),
});
export const liveQuestionSchema = z.strictObject({
  id: idSchema,
  sessionId: idSchema,
  inputIds: z.array(idSchema).max(6),
  original: z.string().min(1).max(4000),
  normalized: z.string().min(1).max(4000),
  status: z.enum([
    'received',
    'incomplete',
    'ambiguous',
    'validated',
    'queued',
    'generating',
    'completed',
    'cancelled',
    'failed',
  ]),
  source: z.enum(['speech', 'vision', 'combined']),
  intent: z.enum(['personal', 'guidance']).nullable(),
  classification: liveQuestionKindSchema.optional(),
  visualDetails: liveVisualDetailsSchema.optional(),
  confidence: z.number().min(0).max(1).nullable(),
  ambiguity: z.enum(['missing-context', 'low-confidence']).nullable(),
  visualEvidenceId: idSchema.optional(),
  visualFingerprint: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  contextIds: z.array(idSchema).max(2),
  revision: sequenceSchema,
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
export type LiveQuestion = z.infer<typeof liveQuestionSchema>;

export const liveCapabilitiesSchema = z.strictObject({
  speech: z.enum(['off', 'captions', 'tab_audio']),
  vision: z.enum(['off', 'ready', 'processing']),
});
export type LiveCapabilities = z.infer<typeof liveCapabilitiesSchema>;

export const liveCardSchema = z.strictObject({
  id: idSchema,
  question: z.string().min(1).max(maxLiveQuestionChars),
  text: z.string().max(maxLiveAnswerChars),
  status: z.enum(['streaming', 'completed', 'cancelled', 'failed']),
  createdAt: timestampSchema,
  source: z
    .enum([
      'speech',
      'vision',
      'combined',
      'screenshot',
      'screenshots',
      'selection',
      'ask',
      'on-demand',
    ])
    .optional(),
  attachmentCount: z.number().int().min(1).max(3).optional(),
  parentId: idSchema.optional(),
  documentCount: z.number().int().min(1).max(2).optional(),
  knowledgeProfile: profileReferenceSchema.optional(),
  knowledgeSources: z.array(knowledgeSourceSchema).max(4).optional(),
  knowledgeUnavailable: z.literal(true).optional(),
  knowledgeContextChanged: z.literal(true).optional(),
  classification: liveQuestionKindSchema.optional(),
});
export const liveSourceLabels = {
  speech: 'Audio',
  vision: 'Video',
  combined: 'Audio and video',
  screenshot: 'Screenshot',
  screenshots: 'Multiple Images',
  selection: 'Selected Text',
  ask: 'Ask AI',
  'on-demand': 'On-demand',
} as const;
export const liveNoticeSchema = z.enum([
  'provider',
  'rate-limit',
  'usage-limit',
  'busy',
  'unreadable',
  'incomplete',
  'truncated',
]);
export const liveSnapshotSchema = z.strictObject({
  revision: sequenceSchema,
  armed: z.boolean(),
  capabilities: liveCapabilitiesSchema.optional(),
  notice: liveNoticeSchema.nullable(),
  providerIssue: providerIssueSchema.optional(),
  historyTrimmed: z.literal(true).optional(),
  conversation: conversationSchema.optional(),
  cards: z.array(liveCardSchema).max(maxLiveCards),
});
export type LiveSnapshot = z.infer<typeof liveSnapshotSchema>;

export const liveDeltaSchema = z.strictObject({
  fromRevision: sequenceSchema,
  revision: sequenceSchema,
  armed: z.boolean(),
  capabilities: liveCapabilitiesSchema.optional(),
  notice: liveNoticeSchema.nullable(),
  providerIssue: providerIssueSchema.optional(),
  historyTrimmed: z.literal(true).optional(),
  conversation: conversationDeltaSchema.optional(),
  cards: z.array(liveCardSchema).max(maxLiveCards),
  order: z.array(idSchema).max(maxLiveCards).optional(),
});

export type LiveDelta = z.infer<typeof liveDeltaSchema>;

export function applyLiveDelta(live: LiveSnapshot, delta: LiveDelta): LiveSnapshot | undefined {
  if (delta.revision <= live.revision) return live;
  if (delta.fromRevision !== live.revision) return undefined;
  const cardsById = new Map(live.cards.map((card) => [card.id, card]));
  for (const card of delta.cards) cardsById.set(card.id, card);
  const order = delta.order ?? live.cards.map((card) => card.id);
  const orderedIds = new Set(order);
  const cards = order.map((id) => cardsById.get(id));
  if (
    orderedIds.size !== order.length ||
    cards.some((card) => card === undefined) ||
    new Set(delta.cards.map(({ id }) => id)).size !== delta.cards.length ||
    delta.cards.some(({ id }) => !orderedIds.has(id))
  )
    return undefined;
  const conversation = delta.conversation
    ? applyConversationDelta(live.conversation, delta.conversation)
    : live.conversation;
  if (delta.conversation && !conversation) return undefined;
  return {
    revision: delta.revision,
    armed: delta.armed,
    notice: delta.notice,
    ...(delta.providerIssue && { providerIssue: delta.providerIssue }),
    cards: cards as LiveSnapshot['cards'],
    ...(delta.capabilities && { capabilities: delta.capabilities }),
    ...(delta.historyTrimmed && { historyTrimmed: true }),
    ...(conversation && { conversation }),
  };
}
