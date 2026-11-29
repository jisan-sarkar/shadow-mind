import { Link, useNavigate } from 'react-router-dom';
import { useSession } from '../session/useSession';
import { SessionHeader } from '../components/SessionHeader';
import { SessionControls } from '../components/SessionControls';
import { ConnectionBanner } from '../components/ConnectionBanner';
import { ManualInput } from '../components/ManualInput';
import { QuestionHistory } from '../components/QuestionHistory';
import { TranscriptPanel } from '../components/TranscriptPanel';
export default function SessionPage() {
  const session = useSession();
  const navigate = useNavigate();
  const snapshot = session.snapshot;
  const disabled = session.phase !== 'ready' || session.busy || session.syncing;
  const generating = snapshot?.answers.some((answer) => answer.status === 'streaming') ?? false;
  if (session.phase === 'idle' || session.phase === 'ended' || session.phase === 'pairing')
    return (
      <main className="shell" id="main-content" tabIndex={-1}>
        <h1>Session unavailable</h1>
        <p role="status">{session.notice || 'Pair with the extension to open a session.'}</p>
        <Link className="primary link-button" to="/">
          Return to pairing
        </Link>
      </main>
    );
  return (
    <main className="shell" id="main-content" tabIndex={-1}>
      <SessionHeader snapshot={snapshot} phase={session.phase} />
      <ConnectionBanner phase={session.phase} syncing={session.syncing} notice={session.notice} />
      <SessionControls
        phase={session.phase}
        busy={disabled}
        reconnect={() => {
          void session.reconnect();
        }}
        end={() => {
          if (
            window.confirm('End the session for both devices? Temporary content will be cleared.')
          )
            void session.end();
        }}
        leave={() => {
          if (window.confirm('Leave this viewer? The extension session may remain active.')) {
            session.leave();
            navigate('/');
          }
        }}
      />
      {snapshot ? (
        <div className="workspace-grid">
          <div className="workspace-main">
            <section className="panel" aria-labelledby="practice-title">
              <h2 id="practice-title">Ask for guidance</h2>
              <ManualInput
                disabled={disabled || generating}
                onSubmit={(text) => session.send({ type: 'input.manual', text })}
              />
            </section>
            <QuestionHistory
              answers={snapshot.answers}
              disabled={disabled}
              cancel={(answerId) => {
                void session.send({ type: 'assistant.cancel', answerId });
              }}
            />
          </div>
          <TranscriptPanel entries={snapshot.transcripts} revision={snapshot.revision} />
        </div>
      ) : (
        <p className="empty">Session content is hidden until the connection is restored.</p>
      )}
      <footer className="muted footer">
        Use only in permitted sessions. AI guidance may be inaccurate. No raw recordings are stored
        by this viewer.
      </footer>
    </main>
  );
}
