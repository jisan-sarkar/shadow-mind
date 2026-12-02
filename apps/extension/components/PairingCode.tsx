import { useState } from 'react';

export function PairingCode({ code, expiry, now }: { code: string; expiry: number; now: number }) {
  const [notice, setNotice] = useState('');
  const remaining = Math.max(0, Math.ceil((expiry - now) / 1000));
  const minutes = String(Math.floor(remaining / 60)).padStart(2, '0');
  const seconds = String(remaining % 60).padStart(2, '0');
  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setNotice('Code copied.');
    } catch {
      setNotice('Select the code to copy it.');
    }
  }
  return (
    <div className="stack pairing-code">
      <span className="muted">Your pairing code</span>
      <div className="code-row">
        <output className="code" aria-label="Pairing code">
          {code.slice(0, 3)} {code.slice(3)}
        </output>
        <button className="icon" type="button" aria-label="Copy code" onClick={() => void copy()}>
          <svg
            aria-hidden="true"
            width="17"
            height="17"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          >
            <rect x="8" y="8" width="11" height="12" rx="2" />
            <path d="M15 8V6a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h1" />
          </svg>
        </button>
      </div>
      <span className="muted">
        Expires in {minutes}:{seconds}
      </span>
      <span className="waiting-strip" role="status">
        {notice || 'Waiting for companion'}
      </span>
    </div>
  );
}
