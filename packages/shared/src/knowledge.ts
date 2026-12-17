import { z } from 'zod';
import { answerPreferencesSchema, askDocumentSchema, maxDocumentText } from './ask.js';
import { idSchema, timestampSchema } from './schemas.js';

export const knowledgePath = '/api/knowledge';
export const knowledgeCredentialSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const maxKnowledgeProfiles = 20;
export const maxKnowledgeDocuments = 24;
export const maxKnowledgeInstructions = 2000;
export const maxKnowledgeDocumentBytes = 256 * 1024;
export const maxKnowledgeDocumentText = 32_000;
export const knowledgeUploadSchema = askDocumentSchema.extend({
  data: z
    .base64()
    .min(4)
    .max(Math.ceil(maxKnowledgeDocumentBytes / 3) * 4)
    .refine(
      (data) =>
        (data.length * 3) / 4 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0) <=
        maxKnowledgeDocumentBytes,
    ),
});

export const profileInputSchema = z.strictObject({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(300).default(''),
  purpose: z.string().trim().max(240).default(''),
  role: z.string().trim().max(120).default(''),
  level: z.string().trim().max(100).default(''),
  domain: z.string().trim().max(120).default(''),
  stack: z.string().trim().max(480).default(''),
  background: z.string().trim().max(6000).default(''),
  resume: z.string().trim().max(maxDocumentText).default(''),
  jobDescription: z.string().trim().max(maxDocumentText).default(''),
  instructions: z.string().trim().max(maxKnowledgeInstructions).default(''),
  preferences: answerPreferencesSchema
    .pick({ length: true, tone: true, language: true, programmingLanguage: true })
    .partial()
    .default({}),
  documentIds: z.array(idSchema).max(maxKnowledgeDocuments).default([]),
  retrieval: z.boolean().default(true),
});
export const contextProfileSchema = profileInputSchema.extend({
  id: idSchema,
  revision: z.number().int().positive().safe(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
export const profileReferenceSchema = contextProfileSchema.pick({
  id: true,
  name: true,
  revision: true,
  retrieval: true,
});
export const documentMetadataSchema = z.strictObject({
  id: idSchema,
  name: askDocumentSchema.shape.name,
  extension: z.string().max(12),
  size: z.number().int().nonnegative(),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
  status: z.enum(['processing', 'ready', 'failed']),
  enabled: z.boolean(),
  error: z.enum(['unsupported', 'extraction-failed', 'interrupted', 'no-text']).optional(),
});
export const librarySchema = z.strictObject({
  profiles: z.array(contextProfileSchema).max(maxKnowledgeProfiles),
  documents: z.array(documentMetadataSchema).max(maxKnowledgeDocuments),
  defaultId: idSchema.nullable(),
  instructions: z.string().max(maxKnowledgeInstructions),
});
export const knowledgeCatalogSchema = z.strictObject({
  profiles: z.array(profileReferenceSchema).max(maxKnowledgeProfiles),
  defaultId: idSchema.nullable(),
});
export type KnowledgeCatalog = z.infer<typeof knowledgeCatalogSchema>;
export const knowledgeSourceSchema = z.strictObject({
  id: z.string().regex(/^S[1-4]$/),
  documentId: idSchema,
  name: documentMetadataSchema.shape.name,
  section: z.string().min(1).max(140),
  excerpt: z.string().min(1).max(240),
});

export const knowledgeCommandSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('catalog') }),
  z.strictObject({ type: z.literal('list') }),
  z.strictObject({
    type: z.literal('save-profile'),
    id: idSchema.optional(),
    revision: z.number().int().positive().optional(),
    profile: profileInputSchema,
  }),
  z.strictObject({ type: z.literal('duplicate-profile'), id: idSchema }),
  z.strictObject({ type: z.literal('delete-profile'), id: idSchema }),
  z.strictObject({ type: z.literal('default-profile'), id: idSchema.nullable() }),
  z.strictObject({
    type: z.literal('instructions'),
    text: z.string().trim().max(maxKnowledgeInstructions),
  }),
  z.strictObject({ type: z.literal('upload'), document: knowledgeUploadSchema }),
  z.strictObject({ type: z.literal('preview'), id: idSchema }),
  z.strictObject({
    type: z.literal('rename-document'),
    id: idSchema,
    name: askDocumentSchema.shape.name,
  }),
  z.strictObject({ type: z.literal('enable-document'), id: idSchema, enabled: z.boolean() }),
  z.strictObject({ type: z.literal('delete-document'), id: idSchema }),
  z.strictObject({ type: z.literal('reprocess'), id: idSchema }),
]);
export const knowledgeReplySchema = librarySchema.extend({
  preview: z
    .strictObject({
      document: documentMetadataSchema,
      text: z.string().max(maxKnowledgeDocumentText),
    })
    .optional(),
});
export type KnowledgeReply = z.infer<typeof knowledgeReplySchema>;
export type KnowledgeCommand = z.input<typeof knowledgeCommandSchema>;
export type ProfileInput = z.output<typeof profileInputSchema>;
export type ContextProfile = z.infer<typeof contextProfileSchema>;
export type ProfileReference = z.infer<typeof profileReferenceSchema>;
export type KnowledgeSource = z.infer<typeof knowledgeSourceSchema>;
export type DocumentMetadata = z.infer<typeof documentMetadataSchema>;
