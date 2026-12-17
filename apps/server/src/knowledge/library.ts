import { createHash, randomUUID } from 'node:crypto';
import {
  knowledgeUploadSchema,
  contextProfileSchema,
  documentMetadataSchema,
  knowledgeCommandSchema,
  maxKnowledgeDocumentBytes,
  maxKnowledgeDocumentText,
  maxKnowledgeDocuments,
  maxKnowledgeInstructions,
  maxKnowledgeProfiles,
  profileReferenceSchema,
} from '@shadow-mind/shared';
import type { ContextProfile, KnowledgeReply, ProfileReference } from '@shadow-mind/shared';
import { z } from 'zod';
import { EmptyDocument, extractDocument, supportsDocument } from '../inputs/documents.js';
import { AppError } from '../lib/errors.js';
import { profileContext, retrieveKnowledge } from './retrieval.js';
import { KnowledgeStorage } from './storage.js';

const storedDocumentSchema = documentMetadataSchema.extend({
  checksum: z.string().length(64),
  upload: knowledgeUploadSchema,
  text: z.string().max(maxKnowledgeDocumentText),
});
const storeSchema = z.strictObject({
  version: z.literal(1),
  profiles: z.array(contextProfileSchema).max(maxKnowledgeProfiles),
  documents: z.array(storedDocumentSchema).max(maxKnowledgeDocuments),
  defaultId: z.uuid().nullable(),
  instructions: z.string().max(maxKnowledgeInstructions),
});
type Store = z.infer<typeof storeSchema>;
type Document = z.infer<typeof storedDocumentSchema>;
type Command = z.output<typeof knowledgeCommandSchema>;
type Owner = { id: string; key: Buffer };

function ownerFor(credential: string): Owner {
  return {
    id: createHash('sha256').update('knowledge-owner:').update(credential).digest('hex'),
    key: createHash('sha256').update('knowledge-encryption:').update(credential).digest(),
  };
}

const publicDocumentSchema = z.object(documentMetadataSchema.shape);

function metadata(document: Document) {
  return publicDocumentSchema.parse(document);
}

function listed(store: Store): KnowledgeReply {
  return {
    profiles: store.profiles,
    documents: store.documents.map(metadata),
    defaultId: store.defaultId,
    instructions: store.instructions,
  };
}

function profileAt(store: Store, id: string): ContextProfile {
  const profile = store.profiles.find((item) => item.id === id);
  if (!profile) throw new AppError('INVALID_STATE');
  return profile;
}

function documentAt(store: Store, id: string): Document {
  const document = store.documents.find((item) => item.id === id);
  if (!document) throw new AppError('INVALID_STATE');
  return document;
}

export type SessionKnowledge = {
  owner: string;
  profile: () => ProfileReference | undefined;
  resolve: (question: string) => {
    profile?: ProfileReference;
    preferences?: ContextProfile['preferences'];
    globalInstructions: string;
    profileInstructions?: string;
    background?: ReturnType<typeof profileContext>;
    evidence: ReturnType<typeof retrieveKnowledge>;
  };
};

export class KnowledgeLibrary {
  readonly #storage: KnowledgeStorage;
  readonly #cache = new Map<string, Store>();
  readonly #jobs = new Map<string, Promise<void>>();
  readonly #controller = new AbortController();
  readonly #listeners = new Set<(owner: string) => void>();

  constructor(directory: string) {
    this.#storage = new KnowledgeStorage(directory);
  }

  onChange(listener: (owner: string) => void) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  async close() {
    this.#controller.abort();
    await Promise.allSettled(this.#jobs.values());
    this.#cache.clear();
    this.#listeners.clear();
  }

  #load(owner: Owner): Store {
    const existing = this.#cache.get(owner.id);
    if (existing) return existing;
    const stored = this.#storage.load(owner.id, owner.key);
    if (stored === undefined)
      return { version: 1, profiles: [], documents: [], defaultId: null, instructions: '' };
    const store = storeSchema.parse(stored);
    store.documents = store.documents.map((document) =>
      document.status === 'processing' && !this.#jobs.has(document.id)
        ? { ...document, status: 'failed', error: 'interrupted' }
        : document,
    );
    this.#remember(owner, store);
    return store;
  }

  #remember(owner: Owner, store: Store) {
    this.#cache.delete(owner.id);
    this.#cache.set(owner.id, store);
    if (this.#cache.size > 8) this.#cache.delete(this.#cache.keys().next().value!);
  }

  #save(owner: Owner, store: Store) {
    if (store.profiles.length || store.documents.length || store.instructions)
      this.#storage.save(owner.id, owner.key, store);
    else this.#storage.remove(owner.id);
    this.#remember(owner, store);
    for (const listener of this.#listeners) listener(owner.id);
    return listed(store);
  }

  select(credential: string, profileId: string | null): SessionKnowledge {
    const owner = ownerFor(credential);
    if (profileId !== null) profileAt(this.#load(owner), profileId);
    const current = (store: Store) => store.profiles.find((item) => item.id === profileId);
    return {
      owner: owner.id,
      profile: () => {
        if (profileId === null) return undefined;
        const profile = current(this.#load(owner));
        return (
          profile &&
          profileReferenceSchema.parse({
            id: profile.id,
            name: profile.name,
            revision: profile.revision,
            retrieval: profile.retrieval,
          })
        );
      },
      resolve: (question) => {
        const store = this.#load(owner);
        const profile = current(store);
        const eligible = profile?.retrieval
          ? store.documents.filter(
              (item) =>
                item.enabled && item.status === 'ready' && profile.documentIds.includes(item.id),
            )
          : [];
        return {
          globalInstructions: store.instructions,
          ...(profile && {
            profile: {
              id: profile.id,
              name: profile.name,
              revision: profile.revision,
              retrieval: profile.retrieval,
            },
            preferences: profile.preferences,
            background: profileContext(profile, question),
            profileInstructions: profile.instructions,
          }),
          evidence: retrieveKnowledge(question, eligible),
        };
      },
    };
  }

  catalog(credential: string) {
    const store = this.#load(ownerFor(credential));
    return {
      profiles: store.profiles.map(({ id, name, revision, retrieval }) => ({
        id,
        name,
        revision,
        retrieval,
      })),
      defaultId: store.defaultId,
    };
  }

  request(credential: string, command: Exclude<Command, { type: 'catalog' }>): KnowledgeReply {
    const owner = ownerFor(credential);
    const store = this.#load(owner);
    const now = Date.now();
    switch (command.type) {
      case 'list':
        return listed(store);
      case 'preview': {
        const document = documentAt(store, command.id);
        return {
          ...listed(store),
          preview: { document: metadata(document), text: document.text.replaceAll('\f', '\n\n') },
        };
      }
      case 'instructions':
        return this.#save(owner, { ...store, instructions: command.text });
      case 'default-profile':
        if (command.id !== null) profileAt(store, command.id);
        return this.#save(owner, { ...store, defaultId: command.id });
      case 'delete-profile':
        profileAt(store, command.id);
        return this.#save(owner, {
          ...store,
          defaultId: store.defaultId === command.id ? null : store.defaultId,
          profiles: store.profiles.filter(({ id }) => id !== command.id),
        });
      case 'save-profile': {
        const existing = command.id ? profileAt(store, command.id) : undefined;
        if (existing && existing.revision !== command.revision) throw new AppError('INVALID_STATE');
        if (!existing && store.profiles.length >= maxKnowledgeProfiles)
          throw new AppError('PAYLOAD_TOO_LARGE');
        const documentIds = [...new Set(command.profile.documentIds)];
        for (const id of documentIds) documentAt(store, id);
        const profile = {
          ...command.profile,
          documentIds,
          id: existing?.id ?? randomUUID(),
          revision: (existing?.revision ?? 0) + 1,
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
        };
        const profiles = existing
          ? store.profiles.map((item) => (item.id === profile.id ? profile : item))
          : [...store.profiles, profile];
        return this.#save(owner, { ...store, profiles });
      }
      case 'duplicate-profile': {
        if (store.profiles.length >= maxKnowledgeProfiles) throw new AppError('PAYLOAD_TOO_LARGE');
        const source = profileAt(store, command.id);
        const copy = {
          ...source,
          id: randomUUID(),
          name: `${source.name.slice(0, 73)} (copy)`,
          revision: 1,
          createdAt: now,
          updatedAt: now,
        };
        return this.#save(owner, { ...store, profiles: [...store.profiles, copy] });
      }
      case 'rename-document':
      case 'enable-document': {
        const document = documentAt(store, command.id);
        const updated =
          command.type === 'rename-document'
            ? { ...document, name: command.name, updatedAt: now }
            : { ...document, enabled: command.enabled, updatedAt: now };
        return this.#replace(owner, store, updated);
      }
      case 'delete-document': {
        documentAt(store, command.id);
        const profiles = store.profiles.map((profile) =>
          profile.documentIds.includes(command.id)
            ? {
                ...profile,
                documentIds: profile.documentIds.filter((id) => id !== command.id),
                revision: profile.revision + 1,
                updatedAt: now,
              }
            : profile,
        );
        return this.#save(owner, {
          ...store,
          profiles,
          documents: store.documents.filter(({ id }) => id !== command.id),
        });
      }
      case 'upload': {
        const { document: upload } = command;
        if (!supportsDocument(upload.name)) throw new AppError('ATTACHMENT_INVALID');
        const bytes = Buffer.from(upload.data, 'base64');
        const size = bytes.length;
        const checksum = createHash('sha256').update(bytes).digest('hex');
        bytes.fill(0);
        if (!size || size > maxKnowledgeDocumentBytes) throw new AppError('PAYLOAD_TOO_LARGE');
        if (
          store.documents.some(
            (document) =>
              document.checksum === checksum &&
              document.extension === upload.name.toLowerCase().split('.').at(-1),
          )
        )
          return listed(store);
        if (store.documents.length >= maxKnowledgeDocuments)
          throw new AppError('PAYLOAD_TOO_LARGE');
        const document: Document = {
          id: randomUUID(),
          name: upload.name,
          extension: upload.name.toLowerCase().split('.').at(-1)!,
          size,
          checksum,
          createdAt: now,
          updatedAt: now,
          status: 'processing',
          enabled: true,
          text: '',
          upload,
        };
        return this.#process(
          owner,
          { ...store, documents: [...store.documents, document] },
          document,
        );
      }
      case 'reprocess': {
        const document = documentAt(store, command.id);
        if (document.status !== 'failed' || this.#jobs.has(document.id))
          throw new AppError('INVALID_STATE');
        const retry = { ...document, status: 'processing' as const, updatedAt: now };
        delete retry.error;
        return this.#process(
          owner,
          {
            ...store,
            documents: store.documents.map((item) => (item.id === document.id ? retry : item)),
          },
          retry,
        );
      }
    }
  }

  #replace(owner: Owner, store: Store, document: Document) {
    const previous = documentAt(store, document.id);
    const contextChanged =
      previous.name !== document.name ||
      previous.enabled !== document.enabled ||
      previous.status !== document.status ||
      previous.text !== document.text;
    const profiles = contextChanged
      ? store.profiles.map((profile) =>
          profile.documentIds.includes(document.id)
            ? { ...profile, revision: profile.revision + 1, updatedAt: document.updatedAt }
            : profile,
        )
      : store.profiles;
    return this.#save(owner, {
      ...store,
      profiles,
      documents: store.documents.map((item) => (item.id === document.id ? document : item)),
    });
  }

  #process(owner: Owner, store: Store, document: Document) {
    if (this.#jobs.size >= 2 || this.#controller.signal.aborted) throw new AppError('BACKPRESSURE');
    const listed = this.#save(owner, store);
    const job = Promise.resolve()
      .then(async () => {
        let text = '';
        let error: Document['error'];
        try {
          text = (
            await extractDocument(document.upload, this.#controller.signal, {
              bytes: maxKnowledgeDocumentBytes,
              text: maxKnowledgeDocumentText,
              keepPages: true,
            })
          ).text;
        } catch (cause) {
          error = this.#controller.signal.aborted
            ? 'interrupted'
            : cause instanceof EmptyDocument
              ? 'no-text'
              : 'extraction-failed';
        }
        const latest = this.#load(owner);
        const current = latest.documents.find(({ id }) => id === document.id);
        if (current?.status !== 'processing') return;
        this.#replace(owner, latest, {
          ...current,
          text,
          status: error ? 'failed' : 'ready',
          updatedAt: Date.now(),
          ...(error && { error }),
        });
      })
      .catch(() => {
        // On the next read, an interrupted persisted upload is eligible for retry.
        this.#cache.delete(owner.id);
      })
      .finally(() => this.#jobs.delete(document.id));
    this.#jobs.set(document.id, job);
    return listed;
  }
}
