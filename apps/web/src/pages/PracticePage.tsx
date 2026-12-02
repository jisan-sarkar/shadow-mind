import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { practiceTrackSchema, practiceTracks } from '@shadow-mind/shared';
import type { PracticeTrack } from '@shadow-mind/shared';
import { ConnectionBanner } from '../components/ConnectionBanner';
import { PracticeInterview } from '../components/PracticeInterview';
import { useSession } from '../session/useSession';

export default function PracticePage() {
  const session = useSession();
  const [track, setTrack] = useState<PracticeTrack>('behavioral');
  const main = useRef<HTMLElement>(null);
  const active = session.mode === 'practice' && session.phase !== 'pairing';
  const ended = session.phase === 'ended';

  useEffect(() => {
    main.current?.focus();
  }, [active, ended]);

  return (
    <main className="pair-shell" id="main-content" tabIndex={-1} ref={main}>
      <section className="panel pair-panel" aria-labelledby="practice-title">
        <h1 id="practice-title">Mock interview</h1>
        <ConnectionBanner phase={session.phase} syncing={session.syncing} notice={session.notice} />
        {session.mode === 'paired' ? (
          <Link to="/session">Return to your paired session</Link>
        ) : active ? (
          <>
            {session.phase === 'disconnected' && (
              <div className="actions">
                <button className="primary" onClick={() => void session.reconnect()}>
                  Reconnect
                </button>
                <button
                  className="secondary"
                  onClick={() => {
                    if (window.confirm('Discard this interview and clear your drafts?'))
                      session.leave();
                  }}
                >
                  Discard interview
                </button>
              </div>
            )}
            <PracticeInterview />
            {session.phase === 'ready' && (
              <button
                className="danger"
                disabled={session.busy || session.syncing}
                onClick={() => {
                  if (window.confirm('End this interview and clear your answers and feedback?'))
                    void session.end();
                }}
              >
                End interview
              </button>
            )}
          </>
        ) : (
          <form
            className="form-stack"
            onSubmit={(event) => {
              event.preventDefault();
              void session.startPractice(track);
            }}
          >
            <p>Answer three questions, then review your responses before ending the interview.</p>
            <fieldset disabled={session.phase === 'pairing'}>
              <legend>Interview track</legend>
              {practiceTrackSchema.options.map((id) => (
                <label className="check-row" key={id}>
                  <input
                    type="radio"
                    name="track"
                    checked={track === id}
                    onChange={() => setTrack(id)}
                  />
                  {practiceTracks[id].label}
                </label>
              ))}
            </fieldset>
            <label className="check-row">
              <input type="checkbox" required disabled={session.phase === 'pairing'} />
              I’m practicing in an authorized setting and have consent from anyone taking part.
            </label>
            <button className="primary" disabled={session.phase === 'pairing'}>
              {session.phase === 'pairing' ? 'Starting…' : 'Begin interview'}
            </button>
            <Link to="/">Back to pairing</Link>
          </form>
        )}
      </section>
    </main>
  );
}
