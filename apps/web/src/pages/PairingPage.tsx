import { Link, useNavigate } from 'react-router-dom';
import { PairingForm } from '../components/PairingForm';
import { ConnectionBanner } from '../components/ConnectionBanner';
import { useSession } from '../session/useSession';
export default function PairingPage() {
  const session = useSession();
  const navigate = useNavigate();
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
                : session.mode === 'practice'
                  ? '/practice'
                  : '/session'
            }
          >
            Open current session
          </Link>
        ) : (
          <PairingForm
            busy={session.phase === 'pairing'}
            onPair={async (code) => {
              const ok = await session.pair(code);
              if (ok) navigate('/session');
              return ok;
            }}
          />
        )}
        {session.mode === null && (
          <p>
            <Link className="secondary link-button" to="/practice">
              Start mock interview
            </Link>
          </p>
        )}
        <p className="privacy-note">
          Session credentials and content are held in memory. Refreshing closes this viewer; a new
          pairing may be required. No hidden assistance or recording.
        </p>
      </section>
    </main>
  );
}
