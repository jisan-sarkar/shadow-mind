import { providerIssueMessage } from '@shadow-mind/shared';
import { lazy, memo, Suspense, useEffect } from 'react';
import type { LiveSnapshot } from '@shadow-mind/shared';
import { PairingForm } from '../components/PairingForm';
import { useFeedScroll } from '../hooks/useFeedScroll';
import { useSession } from '../session/useSession';

const AnswerContent = lazy(() => import('../components/AnswerContent'));
const notices = {
  provider: 'The AI provider could not complete the latest request.',
  'rate-limit': 'A request limit was reached. Wait before sharing another question.',
  busy: 'The service is busy. Some input was skipped.',
  unreadable: 'The shared image was unclear. Share a clearer image from the extension.',
  incomplete: 'The question needs more context. Finish it aloud or share the full prompt.',
  truncated: 'The answer reached its length limit. The partial answer is shown below.',
};
const cardStatus = {
  streaming: 'Preparing answer',
  completed: '',
  cancelled: 'Answer interrupted',
  failed: 'Answer unavailable',
};
const timestamp = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

const AnswerEntry = memo(function AnswerEntry({
  id,
  question,
  text,
  status,
  createdAt,
}: LiveSnapshot['cards'][number]) {
  const date = new Date(createdAt);
  return (
    <li className="answer" data-answer-id={id}>
      <article aria-labelledby={`question-${id}`}>
        <div className="answer-heading">
          <h2 id={`question-${id}`}>{question}</h2>
          {!Number.isNaN(date.getTime()) && (
            <time dateTime={date.toISOString()}>{timestamp.format(date)}</time>
          )}
        </div>
        {status !== 'completed' && <p className="muted answer-status">{cardStatus[status]}</p>}
        {text && (
          <Suspense fallback={<p className="fallback-answer">{text}</p>}>
            <AnswerContent text={text} />
          </Suspense>
        )}
      </article>
    </li>
  );
});

export default function LivePage() {
  const session = useSession();
  const { live, phase, capture } = session;
  const showingFeed = phase === 'connected' || phase === 'reconnecting';
  const providerNotice = live?.providerIssue
    ? providerIssueMessage[live.providerIssue]
    : live?.notice
      ? notices[live.notice]
      : undefined;
  const feedNotice =
    phase === 'reconnecting' ? 'Connection lost. Trying to reconnect.' : providerNotice;
  const { viewport, list, atLatest, handleScroll, jumpToLatest } = useFeedScroll(
    showingFeed ? live : null,
    feedNotice,
  );
  useEffect(() => {
    if (showingFeed) viewport.current?.focus({ preventScroll: true });
  }, [showingFeed, viewport]);
  if (!showingFeed)
    return (
      <main className="pair-screen" id="main-content" tabIndex={-1}>
        <section
          className="pair-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pair-heading"
        >
          <img className="pair-logo" src="/logo.svg" width="54" height="54" alt="" />
          <h1>Shadow Mind</h1>
          <h2 id="pair-heading">Connect to your session</h2>
          <PairingForm
            busy={phase === 'connecting'}
            notice={session.notice}
            onPair={session.pair}
          />
        </section>
      </main>
    );

  const status =
    phase === 'reconnecting'
      ? 'Reconnecting'
      : live?.capabilities?.vision === 'processing'
        ? capture === 'active'
          ? 'Speech active · Processing image'
          : 'Processing image'
        : capture === 'active' && live?.armed
          ? 'Capture active'
          : live?.capabilities?.vision === 'ready'
            ? 'Vision ready'
            : capture === 'paused' && !live?.armed
              ? 'Capture paused'
              : 'Connected';
  const latest = live?.cards[0];
  const announcement = latest
    ? latest.status === 'completed'
      ? `Answer ready. ${latest.question}`
      : `${cardStatus[latest.status]}. ${latest.question}`
    : '';
  const hasEnabledInput =
    live?.capabilities &&
    (live.capabilities.speech !== 'off' || live.capabilities.vision !== 'off');
  return (
    <main className="live-shell" id="main-content" tabIndex={-1}>
      <header className="topbar">
        <h1 className="brand">
          <img src="/logo.svg" alt="" width="23" height="23" />
          Shadow Mind
        </h1>
        <div className="connection">
          <span
            className="connection-status"
            data-state={
              phase === 'reconnecting' || status === 'Capture paused' ? 'pending' : 'connected'
            }
            aria-live="polite"
          >
            {status}
          </span>
          <button
            type="button"
            disabled={session.ending}
            onClick={() => {
              if (window.confirm('End the session and clear temporary content?'))
                void session.disconnect();
            }}
          >
            {session.ending ? 'Disconnecting…' : 'Disconnect'}
          </button>
        </div>
      </header>
      <div
        className="feed"
        ref={viewport}
        onScroll={handleScroll}
        tabIndex={0}
        role="region"
        aria-label="Live answers"
      >
        <p className="sr-only" aria-live="polite" aria-atomic="true">
          {announcement}
        </p>
        {feedNotice && (
          <p className="feed-notice" role="status">
            {feedNotice}
          </p>
        )}
        {!latest && (
          <div className="empty-feed">
            <h2>Waiting for a question</h2>
            <p className="muted">
              {status === 'Capture paused'
                ? 'Resume in the extension when you’re ready.'
                : hasEnabledInput
                  ? 'Use an enabled capability in the extension to submit a question.'
                  : 'Turn on Speech or Vision in the extension.'}
            </p>
          </div>
        )}
        <ol className="answers" ref={list}>
          {live?.cards.map((card) => (
            <AnswerEntry key={card.id} {...card} />
          ))}
        </ol>
        {live?.historyTrimmed && <p className="feed-notice">Older answers have expired.</p>}
      </div>
      {!atLatest && (
        <button type="button" className="jump" onClick={jumpToLatest}>
          ↑ Jump to latest
        </button>
      )}
    </main>
  );
}
