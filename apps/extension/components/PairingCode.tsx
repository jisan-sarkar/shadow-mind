import { useState } from 'react';
import type { SessionStatus } from '../session/session-state';
export function PairingCode({ status }: { status: SessionStatus }) {
  const [notice, setNotice] = useState('');
  if (status.viewerPaired)
    return (
      <section>
        <h2>Companion paired</h2>
      </section>
    );
  const code = status.pairingCode;
  if (!code || !status.pairingExpiresAt || Date.now() >= status.pairingExpiresAt) return null;
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setNotice('Code copied.');
    } catch {
      setNotice('Select the code to copy it.');
    }
  }
  return (
    <section>
      <h2>Pair companion</h2>
      <output className="code" aria-label="Pairing code">
        {code}
      </output>
      <button type="button" onClick={() => void copy(code)}>
        Copy code
      </button>
      <span role="status">{notice}</span>
      <p>Share only with your authorized companion. Single use; expires in five minutes.</p>
    </section>
  );
}
