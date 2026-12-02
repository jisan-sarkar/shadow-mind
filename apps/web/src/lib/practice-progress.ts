import { progressAttemptSchema } from '@shadow-mind/shared';
import type { ProgressAttempt } from '@shadow-mind/shared';

const databaseName = 'shadow-mind-practice-progress';
const storeName = 'attempts';
const lifetimeMs = 90 * 24 * 60 * 60 * 1000;
const maxAttempts = 100;

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName, { keyPath: 'id' });
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
  });
}

async function update(change?: (store: IDBObjectStore) => void): Promise<ProgressAttempt[]> {
  const database = await open();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(storeName, 'readwrite');
      transaction.onabort = () => reject(transaction.error ?? new Error('Storage unavailable'));
      const store = transaction.objectStore(storeName);
      change?.(store);
      const request = store.openCursor();
      const candidates: ProgressAttempt[] = [];
      let retained: ProgressAttempt[] = [];
      const cutoff = Date.now() - lifetimeMs;
      request.onsuccess = () => {
        const cursor = request.result;
        if (cursor) {
          const attempt = progressAttemptSchema.safeParse(cursor.value);
          if (!attempt.success || attempt.data.date < cutoff) cursor.delete();
          else candidates.push(attempt.data);
          cursor.continue();
          return;
        }
        candidates.sort((a, b) => b.date - a.date || a.id.localeCompare(b.id));
        retained = candidates.slice(0, maxAttempts);
        for (const attempt of candidates.slice(maxAttempts)) store.delete(attempt.id);
      };
      transaction.oncomplete = () => resolve(retained);
    });
  } finally {
    database.close();
  }
}

export const readProgress = () => update();
export async function saveProgress(attempt: ProgressAttempt): Promise<void> {
  const validated = progressAttemptSchema.parse(attempt);
  await update((store) => store.put(validated));
}
export const deleteProgress = (id: string) => update((store) => store.delete(id));
export const clearProgress = () => update((store) => store.clear());
