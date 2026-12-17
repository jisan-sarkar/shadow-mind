import { tokenSchema } from '@shadow-mind/shared';
import qrcode from 'qrcode-generator';

// The fragment is not sent to the HTTP server or included in HTTP referrers.
// Never build this URL from the capture credential or the legacy pairing code.
export function sessionInvitationUrl(viewerUrl: string, code: string): string {
  const invitation = tokenSchema.parse(code);
  const url = new URL(viewerUrl);
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search
  )
    throw new Error('Invalid companion URL');
  if (url.protocol === 'http:' && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
    throw new Error('Invitation requires HTTPS');
  url.hash = 'join=' + invitation;
  return url.href;
}

// Encode exactly the same URL as the copy action. No remote QR service,
// network request, HTML injection, or credential-bearing image URL.
export function invitationQr(url: string): { size: number; path: string } {
  const qr = qrcode(0, 'M');
  qr.addData(url, 'Byte');
  qr.make();
  const modules = qr.getModuleCount();
  let path = '';
  for (let row = 0; row < modules; row++)
    for (let column = 0; column < modules; column++)
      if (qr.isDark(row, column)) path += `M${column + 4} ${row + 4}h1v1h-1z`;
  return { size: modules + 8, path };
}
