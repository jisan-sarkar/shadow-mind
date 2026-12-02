import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { PairingForm } from '../components/PairingForm';
import { ConnectionBanner } from '../components/ConnectionBanner';
import { TranscriptPanel } from '../components/TranscriptPanel';
import { useSession } from '../session/useSession';
import { useLeaveViewer } from '../session/useLeaveViewer';

const notices = {
  provider: 'The AI provider could not complete the latest request.',
  'rate-limit':
    'A request limit was reached. Allow the limit to reset before sharing another question.',
  busy: 'The server is busy. Some input was skipped to avoid stale guidance.',
};
const cardStatus = {
  streaming: 'Preparing answer',
  completed: 'Answer ready',
  cancelled: 'Answer interrupted',
  failed: 'Answer unavailable',
};

export default function LivePage() {
  const session = useSession();
  const heading = useRef<HTMLHeadingElement>(null);
  useLeaveViewer(session.mode === 'live' ? session.leave : null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  const live = session.live;
  const connected = session.mode === 'live' && session.phase === 'ready';
  const [latest, ...history] = live?.cards ?? [];
  const state =
    session.phase === 'connecting'
      ? 'Connecting Live Answers'
      : session.phase === 'disconnected'
        ? 'Disconnected'
        : !live?.armed
          ? 'Live answering off'
          : session.snapshot?.captureState === 'active'
            ? 'Capture active'
            : 'Ready for shared captions';

  return (
    <main id="main-content" className="shell" tabIndex={-1}>
      <h1 tabIndex={-1} ref={heading}>
        Live Answers
      </h1>
      <ConnectionBanner phase={session.phase} syncing={session.syncing} notice={session.notice} />
      {session.mode && session.mode !== 'live' ? (
        <p>
          Close the current session before pairing Live Answers.{' '}
          <Link to="/">Back to companion</Link>
        </p>
      ) : !session.mode || session.phase === 'pairing' ? (
        <section className="panel" aria-label="Connect Live Answers">
          <p>
            Enter the code from the extension. Use Start session in the extension after pairing.
          </p>
          <PairingForm busy={session.phase === 'pairing'} onPair={session.pairLive} />
        </section>
      ) : (
        <>
          <p aria-live="polite" aria-atomic="true">
            {state}
          </p>
          <p className="sr-only" aria-live="polite" aria-atomic="true">
            {connected &&
              latest &&
              (latest.status === 'streaming'
                ? `Detected question. ${latest.question}`
                : `${cardStatus[latest.status]}. ${latest.question} ${latest.text}`)}
          </p>
          {live?.notice && <p role="status">{notices[live.notice]}</p>}
          <div className="actions">
            {session.phase === 'disconnected' && (
              <>
                <button className="primary" onClick={() => void session.reconnect()}>
                  Reconnect viewer
                </button>
                <button className="secondary" onClick={session.leave}>
                  Leave viewer
                </button>
              </>
            )}
            {connected && (
              <button
                className="danger"
                disabled={session.busy || session.syncing}
                onClick={() => {
                  if (window.confirm('End the session and clear temporary content?'))
                    void session.end();
                }}
              >
                End live session
              </button>
            )}
          </div>
          {connected && (
            <div className="workspace-grid">
              <div className="workspace-main">
                <section className="panel" aria-labelledby="live-question">
                  <h2 id="live-question">{latest?.question ?? 'Waiting for a question'}</h2>
                  {latest ? (
                    <>
                      <p className="muted" aria-live="polite" aria-atomic="true">
                        {cardStatus[latest.status]}
                      </p>
                      <p className="practice-text">{latest.text}</p>
                    </>
                  ) : (
                    <p className="muted">
                      {live?.armed
                        ? 'Answers appear here as soon as a complete interview question is detected.'
                        : 'Start the session in the extension to begin.'}
                    </p>
                  )}
                </section>
                {history.length > 0 && (
                  <section className="panel" aria-labelledby="recent-answers">
                    <h2 id="recent-answers">Recent answers</h2>
                    {history.map((card) => (
                      <details key={card.id}>
                        <summary>{card.question}</summary>
                        {card.status !== 'completed' && (
                          <p className="muted">{cardStatus[card.status]}</p>
                        )}
                        {card.text && <p className="practice-text">{card.text}</p>}
                      </details>
                    ))}
                  </section>
                )}
              </div>
              <TranscriptPanel entries={session.snapshot?.transcripts ?? []} selected live />
            </div>
          )}
        </>
      )}
    </main>
  );
}
