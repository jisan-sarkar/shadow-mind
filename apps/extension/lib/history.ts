import { historyAccessPath, knowledgeCredentialSchema } from '@shadow-mind/shared';
import { knowledgeCredential } from './knowledge';
import { LIVE_VIEWER_URL, SERVER_URL } from './api';

export async function openHistory(page: 'history' | 'context' | 'settings' | 'data' = 'history') {
  const credential = await knowledgeCredential(true);
  if (!credential) throw new Error('Could not authorize the companion.');
  const response = await fetch(new URL(historyAccessPath, SERVER_URL), {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${credential}` },
    body: JSON.stringify({
      scope: page === 'context' ? 'context' : page === 'settings' ? 'ai' : undefined,
    }),
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok)
    throw new Error('Could not authorize the companion. Check the backend connection.');
  const body = (await response.json()) as { ticket?: unknown };
  const ticket = knowledgeCredentialSchema.parse(body.ticket);
  const url = new URL(page === 'data' ? '/settings?section=data' : '/' + page, LIVE_VIEWER_URL);
  url.hash = ticket;
  await chrome.tabs.create({ url: url.href });
}

export async function popupHistory(command: unknown) {
  const credential = await knowledgeCredential(true);
  if (!credential) throw new Error('Could not access saved history.');
  const response = await fetch(new URL('/api/history/popup', SERVER_URL), {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${credential}` },
    body: JSON.stringify(command),
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error('Could not complete the history request. Check the backend connection.');
  return await response.json() as unknown;
}
