import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useSession } from '../session/useSession';
import { useLeaveViewer } from '../session/useLeaveViewer';
import { SessionHeader } from '../components/SessionHeader';
import { SessionControls } from '../components/SessionControls';
import { ConnectionBanner } from '../components/ConnectionBanner';
import { ManualInput } from '../components/ManualInput';
import { QuestionHistory } from '../components/QuestionHistory';
import { TranscriptPanel } from '../components/TranscriptPanel';

const guidanceAnnouncements = {
  streaming: 'Generating guidance.',
  completed: 'Guidance is ready.',
  cancelled: 'Guidance generation cancelled.',
  failed: 'Could not generate guidance.',
};

export default function SessionPage() {
  const [view, setView] = useState('practice');
  const main = useRef<HTMLElement>(null);
  useEffect(() => {
    main.current?.focus();
  }, []);
  const session = useSession();
  useLeaveViewer(session.mode === 'paired' ? session.leave : null);
  const navigate = useNavigate();
  const snapshot = session.snapshot;
  const latestAnswer = snapshot?.answers.at(-1);
  const disabled = session.phase !== 'ready' || session.busy || session.syncing;
  const generating = snapshot?.answers.some((answer) => answer.status === 'streaming') ?? false;
  if (session.mode === 'practice') return <Navigate to="/practice" replace />;
  if (session.mode === 'coach') return <Navigate to="/practice/coach" replace />;
  if (session.mode === 'live') return <Navigate to="/live" replace />;
  if (session.phase === 'idle' || session.phase === 'ended' || session.phase === 'pairing')
    return (
      <main ref={main} className="shell" id="main-content" tabIndex={-1}>
        <h1>Session unavailable</h1>
        <p role="status">{session.notice || 'Pair with the extension to open a session.'}</p>
        <Link className="primary link-button" to="/">
          Return to pairing
        </Link>
      </main>
    );
  return (
    <main ref={main} className="shell" id="main-content" tabIndex={-1}>
      <SessionHeader snapshot={snapshot} phase={session.phase} />
      <ConnectionBanner phase={session.phase} syncing={session.syncing} notice={session.notice} />
      {/* Orca classifies status bars as browser UI before checking their live attributes. */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {latestAnswer ? guidanceAnnouncements[latestAnswer.status] : ''}
      </div>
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
        <>
          <div className="workspace-tabs" role="group" aria-label="Workspace view">
            <button aria-pressed={view === 'practice'} onClick={() => setView('practice')}>
              Practice
            </button>
            <button aria-pressed={view === 'transcript'} onClick={() => setView('transcript')}>
              Transcript
            </button>
          </div>
          <div className="workspace-grid" data-view={view}>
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
            <TranscriptPanel entries={snapshot.transcripts} selected={view === 'transcript'} />
          </div>
        </>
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
