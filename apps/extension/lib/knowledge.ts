import {
  knowledgeCatalogSchema,
  knowledgeCredentialSchema,
  knowledgePath,
} from '@shadow-mind/shared';
import { SERVER_URL } from './api';

const storageKey = `shadow-mind-knowledge:${SERVER_URL}`;

export async function knowledgeCredential(create = false) {
  const read = async () => {
    const stored = await chrome.storage.local.get(storageKey);
    return knowledgeCredentialSchema.safeParse(stored[storageKey]).data;
  };
  if (!create) return read();
  return navigator.locks.request(storageKey, async () => {
    const existing = await read();
    if (existing) return existing;
    const token = Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('');
    await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
    await chrome.storage.local.set({ [storageKey]: token });
    return token;
  });
}

export async function readKnowledgeCatalog() {
  const token = await knowledgeCredential();
  if (!token) return null;
  const response = await fetch(new URL(knowledgePath, SERVER_URL), {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
    body: JSON.stringify({ type: 'catalog' }),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) {
    throw new Error(
      'Could not access the knowledge library. Check the backend connection and allowed extension origin.',
    );
  }
  return knowledgeCatalogSchema.parse(await response.json());
}
