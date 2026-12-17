import {
  companionContextPath,
  historyPath,
  knowledgeCredentialSchema,
  knowledgeReplySchema,
} from '@shadow-mind/shared';
import type { HistoryCommand, KnowledgeCommand } from '@shadow-mind/shared';

const key = 'shadow-mind-dashboard';
let redemption: Promise<string | null> | undefined;
export function dashboardToken() {
  const ticket = knowledgeCredentialSchema.safeParse(location.hash.slice(1));
  if (ticket.success) {
    window.history.replaceState(window.history.state, '', location.pathname + location.search);
    redemption = fetch(historyPath + '/redeem', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${ticket.data}` },
      body: '{}',
      redirect: 'error',
      cache: 'no-store',
      credentials: 'omit',
      signal: AbortSignal.timeout(8000),
    })
      .then(async (response) => {
        if (!response.ok) return null;
        const value = (await response.json()) as { token?: unknown };
        const token = knowledgeCredentialSchema.parse(value.token);
        sessionStorage.setItem(key, token);
        return token;
      })
      .catch(() => null);
  }
  return redemption ?? Promise.resolve(sessionStorage.getItem(key));
}
export async function historyRequest<Result>(
  command: HistoryCommand,
  signal?: AbortSignal,
): Promise<Result> {
  return historyPost(
    historyPath,
    command,
    signal,
    ['summary', 'meeting-summary', 'interview'].includes(command.type) ? 40_000 : 10_000,
  );
}

export function practiceVoice(id: string, pcm: string, signal: AbortSignal) {
  return historyPost<{ text: string }>(
    historyPath + '/practice-voice',
    { id, input: { type: 'voice', pcm, authorizedUse: true } },
    signal,
    40_000,
  );
}

export async function contextRequest(command: Exclude<KnowledgeCommand, { type: 'catalog' }>) {
  try {
    return knowledgeReplySchema.parse(
      await historyPost(companionContextPath, command, undefined, 10000),
    );
  } catch (error) {
    if (error instanceof Error && /authoriz|access expired|forbidden/i.test(error.message))
      throw new Error('Open Context from Shadow Mind extension Settings to authorize this tab.');
    throw error;
  }
}

async function historyPost<Result>(
  path: string,
  command: object,
  signal: AbortSignal | undefined,
  timeoutMs: number,
): Promise<Result> {
  const token = await dashboardToken();
  if (!token) throw new Error('Open History from the extension to authorize this browser tab.');
  const timeout = AbortSignal.timeout(timeoutMs);
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(command),
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as {
      error?: { code?: string };
    } | null;
    if (response.status === 401) {
      sessionStorage.removeItem(key);
      redemption = undefined;
      throw new Error('History access expired. Reopen History from the extension.');
    }
    if (payload?.error?.code === 'USAGE_LIMIT')
      throw new Error('A personal usage limit was reached.');
    if (payload?.error?.code === 'VOICE_EMPTY') throw new Error('No speech was detected.');
    if (payload?.error?.code === 'PROVIDER_UNAVAILABLE')
      throw new Error(
        'The configured AI provider could not complete this request. Check AI Configuration or try again.',
      );
    if (payload?.error?.code === 'INVALID_STATE')
      throw new Error('This action is unavailable for the current session state.');
    if (response.status === 404) throw new Error('This session is unavailable or was deleted.');
    if (response.status === 403) throw new Error('This tab is not authorized for that action.');
    if (response.status === 413) throw new Error('This upload exceeds the size limit.');
    throw new Error('The request could not be completed. Try again shortly.');
  }
  return (await response.json()) as Result;
}
