import { Link, useNavigate } from 'react-router-dom';
import { useState } from 'react';
import { PairingForm } from '../components/PairingForm';
import { ConnectionBanner } from '../components/ConnectionBanner';
import { useSession } from '../session/useSession';
export default function PairingPage() {
  const session = useSession();
  const navigate = useNavigate();
  const [live, setLive] = useState(true);
  return (
    <main className="pair-shell" id="main-content" tabIndex={-1}>
      <section className="panel pair-panel" aria-labelledby="pair-title">
        <p className="eyebrow">Companion workspace</p>
        <h1 id="pair-title">Connect your session</h1>
        <p className="muted">
          Create a session in the Shadow Mind extension, then enter its pairing code here.
        </p>
        <ConnectionBanner phase={session.phase} syncing={session.syncing} notice={session.notice} />
        {['ready', 'disconnected', 'connecting'].includes(session.phase) ? (
          <Link
            className="primary link-button"
            to={
              session.mode === 'coach'
                ? '/practice/coach'
                : session.mode === 'live'
                  ? '/live'
                  : session.mode === 'practice'
                    ? '/practice'
                    : '/session'
            }
          >
            Open current session
          </Link>
        ) : (
          <>
            <label>
              Session mode
              <select
                disabled={session.phase === 'pairing'}
                value={live ? 'live' : 'manual'}
                onChange={(event) => setLive(event.target.value === 'live')}
              >
                <option value="live">Live Answers</option>
                <option value="manual">Manual workspace</option>
              </select>
            </label>
            <PairingForm
              busy={session.phase === 'pairing'}
              onPair={async (code) => {
                const ok = await (live ? session.pairLive(code) : session.pair(code));
                if (ok) navigate(live ? '/live' : '/session');
                return ok;
              }}
            />
          </>
        )}
        {session.mode === null && (
          <div className="actions">
            <Link className="secondary link-button" to="/practice">
              Start mock interview
            </Link>
          </div>
        )}
        <p className="privacy-note">
          Session credentials and content are held in memory. Refreshing closes this viewer; a new
          pairing may be required. No hidden assistance or recording.
        </p>
      </section>
    </main>
  );
}
