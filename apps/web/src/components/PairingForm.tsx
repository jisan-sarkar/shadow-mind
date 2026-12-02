import { useEffect, useRef, useState } from 'react';
import { LIMITS, pairingCodeSchema } from '@shadow-mind/shared';

export function PairingForm({
  busy,
  onPair,
}: {
  busy: boolean;
  onPair: (code: string) => Promise<boolean>;
}) {
  const [code, setCode] = useState('');
  const [consent, setConsent] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const wasBusy = useRef(false);
  useEffect(() => {
    if (wasBusy.current && !busy) input.current?.focus();
    wasBusy.current = busy;
  }, [busy]);
  const valid = pairingCodeSchema.safeParse(code).success;
  return (
    <form
      className="form-stack"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid && consent && !busy) void onPair(code);
      }}
    >
      <label htmlFor="pair-code">Pairing code</label>
      <input
        ref={input}
        id="pair-code"
        className="code-input"
        autoComplete="off"
        inputMode="numeric"
        spellCheck={false}
        maxLength={LIMITS.pairingCodeLength + 1}
        value={code}
        onChange={(event) => setCode(event.target.value.replace(/ /g, ''))}
        disabled={busy}
        aria-describedby="pair-help"
        required
      />
      <p id="pair-help" className="muted">
        Enter the six-digit code shown in the extension.
      </p>
      <label className="consent">
        <input
          type="checkbox"
          checked={consent}
          onChange={(event) => setConsent(event.target.checked)}
          disabled={busy}
          required
        />{' '}
        <span>
          I will use this session only for practice, accessibility or disclosed assistance with
          appropriate consent.
        </span>
      </label>
      <button className="primary" type="submit" disabled={!valid || !consent || busy}>
        {busy ? 'Connecting…' : 'Connect session'}
      </button>
    </form>
  );
}
