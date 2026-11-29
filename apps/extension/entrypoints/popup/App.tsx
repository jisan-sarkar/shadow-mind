import { useEffect, useState } from 'react';
import { CaptureControls } from '../../components/CaptureControls';
import { PairingCode } from '../../components/PairingCode';
import { SessionStatus } from '../../components/SessionStatus';
import { Settings } from '../../components/Settings';
import { popupCommand } from '../../lib/messaging';
import type { PopupCommand } from '../../lib/messaging';
import { initialStatus } from '../../session/session-state';

export default function App() {
  const [status, setStatus] = useState(initialStatus());
  const [authorized, setAuthorized] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    async function refresh() {
      try {
        const reply = await popupCommand({ type: 'status' });
        if (active && reply.ok) setStatus(reply.status);
      } catch {
        if (active) setError('Unable to read session status.');
      }
    }
    void refresh();
    const timer = setInterval(() => {
      void refresh();
    }, 1000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);
  async function run(command: PopupCommand) {
    setBusy(true);
    setError('');
    try {
      const reply = await popupCommand(command);
      if (reply.ok) setStatus(reply.status);
      else setError(reply.message);
    } catch {
      setError('Operation failed.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <main>
      <h1>Shadow Mind</h1>
      <p>Only for mock interviews, accessibility and disclosed, permitted assistance.</p>
      <SessionStatus status={status} />
      {status.phase === 'idle' && (
        <section>
          <label>
            <input
              type="checkbox"
              checked={authorized}
              onChange={(event) => setAuthorized(event.target.checked)}
            />{' '}
            All participants have been informed and consented; this session permits AI assistance
            and the selected media.
          </label>
          <button
            disabled={!authorized || busy}
            onClick={() => {
              void run({ type: 'create', authorized });
              setAuthorized(false);
            }}
          >
            Create authorized session
          </button>
        </section>
      )}
      <PairingCode status={status} />
      <CaptureControls
        status={status}
        busy={busy}
        run={(command) => {
          void run(command);
        }}
      />
      {error && <p role="alert">{error}</p>}
      <Settings enabled={status.mediaEnabled} />
    </main>
  );
}
