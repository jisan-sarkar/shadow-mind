import { useEffect, useRef, useState } from 'react';
import { LIMITS, pairingCodeSchema } from '@shadow-mind/shared';

export function PairingForm({
  busy,
  notice,
  onPair,
}: {
  busy: boolean;
  notice: string;
  onPair: (code: string) => Promise<void>;
}) {
  const [code, setCode] = useState('');
  const [edited, setEdited] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!busy) input.current?.focus();
  }, [busy]);
  const valid = pairingCodeSchema.safeParse(code).success;
  const invalid = edited && code !== '' && !valid;
  return (
    <form
      className="pair-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy && valid) void onPair(code);
      }}
    >
      <label htmlFor="pair-code">Pairing code</label>
      <input
        ref={input}
        id="pair-code"
        name="pair-code"
        inputMode="numeric"
        autoComplete="off"
        spellCheck={false}
        placeholder="000 000"
        value={code}
        readOnly={busy}
        aria-invalid={invalid || undefined}
        aria-describedby={['pair-help', invalid && 'pair-validation', notice && 'pair-notice']
          .filter(Boolean)
          .join(' ')}
        onChange={(event) => {
          setCode(event.target.value.replace(/\s/g, '').slice(0, LIMITS.pairingCodeLength + 1));
          setEdited(true);
        }}
      />
      <p id="pair-help" className="muted">
        Enter the six-digit code from your extension.
      </p>
      {invalid && (
        <p id="pair-validation" className="error">
          Use exactly six digits.
        </p>
      )}
      {notice && (
        <p id="pair-notice" className="error" role="alert">
          {notice}
        </p>
      )}
      <button className="primary" type="submit" disabled={!valid || busy}>
        {busy ? 'Connecting…' : 'Connect'}
        <span aria-hidden="true">{busy ? '' : ' →'}</span>
      </button>
    </form>
  );
}
