import {
  API_PATHS,
  PROTOCOL_VERSION,
  apiErrorResponseSchema,
  pairingCodeSchema,
  viewerSessionResponseSchema,
} from '@shadow-mind/shared';
import type { ViewerSessionResponse } from '@shadow-mind/shared';

export async function pairSession(
  code: string,
  signal: AbortSignal,
): Promise<ViewerSessionResponse> {
  if (!pairingCodeSchema.safeParse(code).success)
    throw new Error('Enter a valid eight-character pairing code.');
  return requestViewerSession(API_PATHS.pair, { pairingCode: code }, signal);
}

export function createPracticeSession(signal: AbortSignal): Promise<ViewerSessionResponse> {
  return requestViewerSession(API_PATHS.practiceSessions, { authorizedUse: true }, signal);
}

async function requestViewerSession(
  path: string,
  payload: { pairingCode: string } | { authorizedUse: true },
  signal: AbortSignal,
): Promise<ViewerSessionResponse> {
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
    const response = await fetch(path, {
      method: 'POST',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ version: PROTOCOL_VERSION, ...payload }),
      signal: controller.signal,
    });
    const data: unknown = await response.json();
    if (!response.ok) {
      const error = apiErrorResponseSchema.safeParse(data);
      if (error.success && error.data.error.code === 'RATE_LIMITED')
        throw new Error('Too many attempts. Try again later.');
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
