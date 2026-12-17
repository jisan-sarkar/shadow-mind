import {
  API_PATHS,
  PROTOCOL_VERSION,
  apiErrorResponseSchema,
  createSessionResponseSchema,
  healthResponseSchema,
} from '@shadow-mind/shared';
import type { CreatePairingRequest } from '@shadow-mind/shared';
import { readPersonalProvider } from './personal-provider';
import { privateServerOrigin } from './server-origin';

// Only the two documented loopback entry points are accepted for development.
export function localServerUrl(port: unknown = '3000'): string {
  if (port !== '3000' && port !== '8080') throw new Error('Invalid VITE_SERVER_PORT');
  return `http://127.0.0.1:${port}`;
}

const configuredOrigin: string | undefined = import.meta.env.VITE_SERVER_ORIGIN;
const supervisedOrigin: string | undefined = import.meta.env.VITE_SUPERVISED_API_URL;
export const SERVER_URL =
  supervisedOrigin ||
  (configuredOrigin
    ? privateServerOrigin(configuredOrigin)
    : localServerUrl(import.meta.env.VITE_SERVER_PORT));
export const LIVE_VIEWER_URL =
  !supervisedOrigin && (configuredOrigin || SERVER_URL.endsWith(':8080'))
    ? `${SERVER_URL}/live`
    : 'http://127.0.0.1:5173/live';

export async function checkServerHealth(signal?: AbortSignal): Promise<boolean> {
  const timeout = AbortSignal.timeout(5000);
  try {
    const response = await fetch(new URL(API_PATHS.health, SERVER_URL), {
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!response.ok) return false;
    return healthResponseSchema.safeParse(await response.json()).success;
  } catch {
    return false;
  }
}

const socketUrl = new URL(API_PATHS.websocket, SERVER_URL);
socketUrl.protocol = socketUrl.protocol === 'https:' ? 'wss:' : 'ws:';
export const SOCKET_URL = socketUrl.toString();

export async function createSession(signal: AbortSignal) {
  const personalProvider = await readPersonalProvider();
  const request: CreatePairingRequest = { version: PROTOCOL_VERSION, intent: 'pair', ...(personalProvider && { personalProvider }) };
  const response = await fetch(`${SERVER_URL}${API_PATHS.sessions}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(request),
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    signal,
  });
  if (!response.ok) {
    const error = apiErrorResponseSchema.safeParse(await response.json().catch(() => null));
    if (error.success) throw new Error(error.data.error.code);
    // Proxies may return a status without the backend's structured error body.
    if (response.status === 403) throw new Error('FORBIDDEN');
    if (response.status === 429) throw new Error('RATE_LIMITED');
    throw new Error('Session creation failed');
  }
  const result = createSessionResponseSchema.safeParse(await response.json().catch(() => null));
  if (!result.success) throw new Error('Invalid session response');
  return result.data;
}

export async function endSession(token: string): Promise<void> {
  const response = await fetch(`${SERVER_URL}${API_PATHS.endSession}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: '{}',
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(4000),
  });
  if (response.status !== 204 && response.status !== 401) throw new Error('Session cleanup failed');
}
