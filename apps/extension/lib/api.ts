import {
  API_PATHS,
  PROTOCOL_VERSION,
  createLiveSessionResponseSchema,
  createSessionResponseSchema,
} from '@shadow-mind/shared';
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
    const result: unknown = await response.json();
    return (
      result !== null && typeof result === 'object' && 'status' in result && result.status === 'ok'
    );
  } catch {
    return false;
  }
}

const socketUrl = new URL(API_PATHS.websocket, SERVER_URL);
socketUrl.protocol = socketUrl.protocol === 'https:' ? 'wss:' : 'ws:';
export const SOCKET_URL = socketUrl.toString();

async function requestSession(signal: AbortSignal, intent: 'pair' | 'live') {
  const response = await fetch(`${SERVER_URL}${API_PATHS.sessions}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ version: PROTOCOL_VERSION, intent }),
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    signal,
  });
  if (response.status === 403) throw new Error('FORBIDDEN');
  if (response.status === 429) throw new Error('RATE_LIMITED');
  if (!response.ok) throw new Error('Session creation failed');
  return response.json() as Promise<unknown>;
}

export async function createSession(signal: AbortSignal) {
  return createSessionResponseSchema.parse(await requestSession(signal, 'pair'));
}

export async function createLiveSession(signal: AbortSignal) {
  return createLiveSessionResponseSchema.parse(await requestSession(signal, 'live'));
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
