import { describe, expect, it } from 'vitest';
import { invitationQr, sessionInvitationUrl } from '../lib/session-invitation';

const code = 'a'.repeat(43);

describe('session invitation', () => {
  it('encodes the opaque invitation in a URL fragment rather than a query', () => {
    const url = new URL(sessionInvitationUrl('https://shadow.example/live', code));
    expect(url.origin).toBe('https://shadow.example');
    expect(url.pathname).toBe('/live');
    expect(url.search).toBe('');
    expect(url.hash).toBe('#join=' + code);
  });

  it('rejects legacy codes, credential-bearing URLs and insecure remote origins', () => {
    expect(() => sessionInvitationUrl('https://shadow.example/live', '012345')).toThrow();
    expect(() => sessionInvitationUrl('https://a:b@shadow.example/live', code)).toThrow();
    expect(() => sessionInvitationUrl('http://shadow.example/live', code)).toThrow();
    expect(sessionInvitationUrl('http://127.0.0.1:5173/live', code)).toContain('#join=');
  });

  it('generates local QR modules with a four-module quiet zone', () => {
    const url = sessionInvitationUrl('https://shadow.example/live', code);
    const qr = invitationQr(url);
    expect(qr.size).toBeGreaterThanOrEqual(29);
    expect(qr.path).toMatch(/^M4 4h1v1h-1z/);
    expect(invitationQr(url)).toEqual(qr);
    expect(invitationQr(sessionInvitationUrl('https://shadow.example/live', 'b'.repeat(43))))
      .not.toEqual(qr);
  });
});
