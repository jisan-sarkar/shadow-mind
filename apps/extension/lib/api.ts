import { API_PATHS, PROTOCOL_VERSION, createSessionResponseSchema } from '@shadow-mind/shared';

// Only the two documented loopback entry points are accepted. No arbitrary remote URL.
export function localServerUrl(port: unknown = '3000'): string {
  if (port !== '3000' && port !== '8080') throw new Error('Invalid VITE_SERVER_PORT');
  return `http://127.0.0.1:${port}`;
}

export const SERVER_URL = localServerUrl(import.meta.env.VITE_SERVER_PORT);
const socketUrl = new URL(API_PATHS.websocket, SERVER_URL);
socketUrl.protocol = 'ws:';
export const SOCKET_URL = socketUrl.toString();

export async function createSession(signal: AbortSignal) {
  const response = await fetch(`${SERVER_URL}${API_PATHS.sessions}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ version: PROTOCOL_VERSION, authorizedUse: true }),
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    signal,
  });
  if (!response.ok) throw new Error('Session creation failed');
  return createSessionResponseSchema.parse(await response.json());
}
