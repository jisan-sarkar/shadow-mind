import type { SessionStatus } from '../session/session-state';
export function PairingCode({ status }: { status: SessionStatus }) {
  const code = status.pairingCode;
  if (!code || !status.pairingExpiresAt || Date.now() >= status.pairingExpiresAt) return null;
  return (
    <section>
      <h2>Pair companion</h2>
      <output className="code">{code}</output>
      <p>Share only with your authorized companion. Single use; expires in five minutes.</p>
    </section>
  );
}
