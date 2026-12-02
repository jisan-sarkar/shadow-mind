import { describe, expect, it } from 'vitest';
import { initialStatus, mayCapture } from '../session/session-state';
import { localServerUrl } from '../lib/api';
import { privateServerOrigin } from '../lib/server-origin';

describe('capture gating', () => {
  const ready = { ...initialStatus(true), phase: 'ready' as const, expiresAt: 2000, tabId: 1 };
  it('requires an explicit integration gate', () => {
    expect(mayCapture({ ...ready, mediaEnabled: false }, 1000)).toBe(false);
  });
  it('requires an authenticated connection and a bound tab', () => {
    expect(mayCapture({ ...ready, phase: 'disconnected' }, 1000)).toBe(false);
    expect(mayCapture({ ...ready, tabId: null }, 1000)).toBe(false);
  });
  it('rejects expired sessions', () => {
    expect(mayCapture(ready, 2000)).toBe(false);
  });
  it('permits a valid explicitly enabled session', () => {
    expect(mayCapture(ready, 1000)).toBe(true);
  });
  it('defaults to no session or credential', () => {
    expect(initialStatus()).toMatchObject({
      phase: 'idle',
      mediaEnabled: false,
      pairingCode: null,
      tabId: null,
    });
  });
});

describe('local integration endpoint', () => {
  it('defaults to the direct development backend', () => {
    expect(localServerUrl()).toBe('http://127.0.0.1:3000');
  });
  it('supports the Compose gateway', () => {
    expect(localServerUrl('8080')).toBe('http://127.0.0.1:8080');
  });
  it.each(['', '80', '3000/path', 'https://untrusted.example', 3000])(
    'rejects unsupported port %j',
    (port) => {
      expect(() => localServerUrl(port)).toThrow('Invalid VITE_SERVER_PORT');
    },
  );
});

describe('private integration endpoint', () => {
  it('accepts one configured HTTPS origin', () => {
    expect(privateServerOrigin('https://interviews.example.com/')).toBe(
      'https://interviews.example.com',
    );
  });
  it.each([
    'http://interviews.example.com',
    'https://*.example.com',
    'https://interviews.example.com:8080',
    'https://interviews.example.com/live',
    'https://interviews.example.com/?session=123',
  ])('rejects unsafe configuration %s', (url) => {
    expect(() => privateServerOrigin(url)).toThrow('Invalid VITE_SERVER_ORIGIN');
  });
});
