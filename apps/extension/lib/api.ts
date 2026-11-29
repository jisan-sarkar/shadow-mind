import { API_PATHS, PROTOCOL_VERSION, createSessionResponseSchema } from '@shadow-mind/shared';

// Loopback-only until deployment configuration and TLS are reviewed.
export const SERVER_URL = 'http://127.0.0.1:3000';
export const SOCKET_URL = `ws://127.0.0.1:3000${API_PATHS.websocket}`;

export async function createSession(signal: AbortSignal) {
  const response = await fetch(`${SERVER_URL}${API_PATHS.sessions}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ version: PROTOCOL_VERSION, authorizedUse: true }),
    credentials: 'omit', cache: 'no-store', redirect: 'error', signal,
  });
  if (!response.ok) throw new Error('Session creation failed');
  return createSessionResponseSchema.parse(await response.json());
}
