import {
  API_PATHS,
  PROTOCOL_VERSION,
  apiErrorResponseSchema,
  pairingCodeSchema,
  viewerSessionResponseSchema,
  tokenSchema,
} from '@shadow-mind/shared';
import type { ViewerSessionResponse } from '@shadow-mind/shared';

export async function pairSession(
  code: string,
  signal: AbortSignal,
  handoff: boolean | 'invitation' = false,
): Promise<ViewerSessionResponse> {
  if (!(handoff ? tokenSchema : pairingCodeSchema).safeParse(code).success)
    throw new Error(handoff ? 'Invalid session link.' : 'Enter a valid six-digit pairing code.');
  if (
    location.protocol !== 'https:' &&
    !(
      location.protocol === 'http:' &&
      ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
    )
  ) {
    throw new Error('A secure connection is required.');
  }
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal.aborted) abort();
  else signal.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(abort, 8000);
  try {
    const path =
      handoff === 'invitation' ? API_PATHS.join : handoff ? API_PATHS.handoff : API_PATHS.pair;
    const response = await fetch(path, {
      method: 'POST',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        version: PROTOCOL_VERSION,
        ...(handoff ? { code } : { pairingCode: code }),
      }),
      signal: controller.signal,
    });
    const data: unknown = await response.json();
    if (!response.ok) {
      const error = apiErrorResponseSchema.safeParse(data);
      if (error.success) throw new Error(error.data.error.code);
      throw new Error('Session request failed.');
    }
    const result = viewerSessionResponseSchema.safeParse(data);
    if (!result.success || result.data.expiresAt <= Date.now())
      throw new Error('Session unavailable. Create a new session.');
    return result.data;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', abort);
  }
}

export async function endSession(token: string): Promise<void> {
  const response = await fetch(API_PATHS.endSession, {
    method: 'POST',
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: '{}',
    signal: AbortSignal.timeout(4000),
  });
  if (response.status !== 204 && response.status !== 401) throw new Error('Session cleanup failed');
}
