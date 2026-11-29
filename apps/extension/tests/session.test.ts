import { describe, expect, it } from 'vitest';
import { initialStatus, mayCapture } from '../session/session-state';

describe('capture gating', () => {
  const ready = { ...initialStatus(true), phase: 'ready' as const, expiresAt: 2000, tabId: 1 };
  it('requires an explicit integration gate', () => { expect(mayCapture({ ...ready, mediaEnabled: false }, 1000)).toBe(false); });
  it('requires an authenticated connection and a bound tab', () => {
    expect(mayCapture({ ...ready, phase: 'disconnected' }, 1000)).toBe(false);
    expect(mayCapture({ ...ready, tabId: null }, 1000)).toBe(false);
  });
  it('rejects expired sessions', () => { expect(mayCapture(ready, 2000)).toBe(false); });
  it('permits a valid explicitly enabled session', () => { expect(mayCapture(ready, 1000)).toBe(true); });
  it('defaults to no session or credential', () => { expect(initialStatus()).toMatchObject({ phase: 'idle', mediaEnabled: false, pairingCode: null, tabId: null }); });
});
