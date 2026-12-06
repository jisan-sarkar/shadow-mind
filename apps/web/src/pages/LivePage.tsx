import { Link } from 'react-router-dom';
import {
  AnswerActions,
  AnswerSources,
  SessionInstructions,
  AnswerBehavior,
  AnswerMode,
  AskComposer,
  ConversationFeed,
  AnswerVoice,
} from '@shadow-mind/ui';
import type { AskRequest } from '@shadow-mind/ui';
import '@shadow-mind/ui/ask.css';
import { liveSourceLabels, providerIssueMessage } from '@shadow-mind/shared';
import { lazy, memo, Suspense, useEffect, useState } from 'react';
import type { AnswerPreferences, LiveSnapshot, LiveView } from '@shadow-mind/shared';
import { AppearanceSettings } from '../components/AppearanceSettings';
import { PairingForm } from '../components/PairingForm';
import { useFeedScroll } from '../hooks/useFeedScroll';
import { useSession } from '../session/useSession';

const AnswerContent = lazy(() => import('../components/AnswerContent'));
const notices = {
  provider: 'The AI provider could not complete the latest request.',
  'usage-limit': 'A personal usage limit was reached. Review Usage settings.',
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
  source,
  attachmentCount,
  documentCount,
  parentId,
  knowledgeProfile,
  knowledgeSources,
  knowledgeUnavailable,
  knowledgeContextChanged,
  request,
  disabled,
  audioBlocked,
}: LiveSnapshot['cards'][number] & {
  request: AskRequest;
  disabled: boolean;
  audioBlocked: boolean;
}) {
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
        {source && (
          <p className="muted answer-source">
            {liveSourceLabels[source]}
            {attachmentCount && attachmentCount > 1 ? ` · ${attachmentCount} attachments` : ''}
            {documentCount ? ` · ${documentCount} document${documentCount === 1 ? '' : 's'}` : ''}
            {parentId && ' · Answer variant'}
          </p>
        )}
        {status !== 'completed' && <p className="muted answer-status">{cardStatus[status]}</p>}
        {text && (
          <Suspense fallback={<p className="fallback-answer">{text}</p>}>
            <AnswerContent text={text} />
          </Suspense>
        )}
        <AnswerSources
          profile={knowledgeProfile}
          sources={knowledgeSources}
          unavailable={knowledgeUnavailable}
          changed={knowledgeContextChanged}
        />
        <AnswerActions
          card={{ id, question, text, status, createdAt }}
          request={request}
          disabled={disabled}
        />
        {status === 'completed' && <AnswerVoice text={text} audioBlocked={audioBlocked} />}
      </article>
    </li>
  );
});

export default function LivePage() {
  const session = useSession();
  const { live, phase, capture, controls } = session;
  const [profile, setProfile] = useState('');
  const [historical, setHistorical] = useState(
    () => sessionStorage.getItem('shadow-mind-history-follow-up') ?? '',
  );

  const [behaviorNotice, setBehaviorNotice] = useState('');
  async function changePreferences(preferences: AnswerPreferences) {
    setBehaviorNotice('');
    try {
      await session.setPreferences(preferences);
    } catch {
      setBehaviorNotice('Could not save the answer preferences.');
    }
  }
  const overlay = !session.invited && controls?.view === 'overlay';
  const controlsDisabled = phase !== 'connected' || session.ending || session.updating;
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
    !overlay,
  );
  useEffect(() => {
    if (showingFeed && !overlay) viewport.current?.focus({ preventScroll: true });
  }, [showingFeed, overlay, viewport]);
  useEffect(() => {
    if (showingFeed && historical) sessionStorage.removeItem('shadow-mind-history-follow-up');
  }, [showingFeed, historical]);
  if (!showingFeed)
    return (
      <main className="pair-screen" id="main-content" tabIndex={-1}>
        <section className="pair-dialog" aria-labelledby="pair-heading">
          <img className="pair-logo" src="/logo.svg" width="54" height="54" alt="" />
          <h1>Workspace</h1>
          <h2 id="pair-heading">Connect to your session</h2>
          {historical && <p>Pair a session to review and send your historical follow-up.</p>}
          <PairingForm
            busy={phase === 'connecting'}
            notice={session.notice}
            onPair={session.pair}
          />
          <p className="muted">
            Authorize tab audio and video in the extension after pairing. Ask AI supports explicit
            voice questions when speech recognition is available.
          </p>
          <div className="workspace-links">
            <Link to="/history">Session history</Link>
            <Link to="/practice">Practice</Link>
          </div>
        </section>
      </main>
    );

  const status =
    phase === 'reconnecting'
      ? 'Reconnecting'
      : controls?.paused
        ? 'Paused'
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
  if (session.invited) return (
    <main className="live-shell companion-reader" id="main-content" tabIndex={-1}>
      <header className="topbar">
        <h1 className="brand"><img src="/logo.svg" alt="" width="23" height="23" /> Shadow Mind</h1>
        <div className="connection">
          <span className="connection-status" role="status">{status}</span>
          <button type="button" onClick={() => { if (window.confirm('Leave this display?')) void session.disconnect(); }}>Leave</button>
        </div>
      </header>
      <div className="feed" ref={viewport} onScroll={handleScroll} tabIndex={0} role="region" aria-label="Live answers">
        <p className="sr-only" aria-live="polite">{announcement}</p>
        {feedNotice && <p className="feed-notice" role="status">{feedNotice}</p>}
        {!latest && <div className="empty-feed"><h2>Ready for your question</h2><p className="muted">Answers appear here from the connected session.</p></div>}
        <ol className="answers" ref={list}>
          {[...(live?.cards ?? [])].reverse().map(card => (
            <li className="answer" data-answer-id={card.id} key={card.id}>
              <article aria-labelledby={`question-${card.id}`}>
                <div className="answer-heading"><h2 id={`question-${card.id}`}>{card.question}</h2></div>
                {card.source && <p className="muted answer-source">{liveSourceLabels[card.source]}</p>}
                {card.status !== 'completed' && <p className="muted answer-status">{cardStatus[card.status]}</p>}
                {card.text && <Suspense fallback={<p className="fallback-answer">{card.text}</p>}><AnswerContent text={card.text}/></Suspense>}
              </article>
            </li>
          ))}
        </ol>
        {live?.historyTrimmed && <p className="feed-notice">Older answers have expired.</p>}
      </div>
      {!atLatest && <button type="button" className="jump" onClick={jumpToLatest}>↑ Jump to latest</button>}
    </main>
  );
  return (
    <main className="live-shell" id="main-content" tabIndex={-1}>
      <header className="topbar">
        <h1 className="brand">
          <img src="/logo.svg" alt="" width="23" height="23" />
          Workspace
        </h1>
        <div className="connection">
          <Link className="workspace-practice-link" to="/practice">
            Practice
          </Link>
          <span
            className="connection-status"
            data-state={
              phase === 'reconnecting' || status === 'Capture paused' || status === 'Paused'
                ? 'pending'
                : 'connected'
            }
            aria-live="polite"
          >
            {status}
          </span>
          <button
            type="button"
            disabled={session.ending}
            onClick={() => {
              if (
                window.confirm(
                  session.invited
                    ? 'Leave this session on this device?'
                    : 'End the session and clear temporary content?',
                )
              )
                void session.disconnect();
            }}
          >
            {session.invited ? 'Leave session' : session.ending ? 'Ending session…' : 'End Session'}
          </button>
        </div>
      </header>
      <section className="session-controls" aria-label="Session controls">
        <button
          className="session-master"
          type="button"
          disabled={controlsDisabled}
          onClick={() =>
            void session.setControl({ type: controls?.paused ? 'resume' : 'pause' }).catch(() => {})
          }
        >
          {controls?.paused ? 'Resume session' : 'Pause session'}
        </button>
        <label>
          Answer view
          <select
            value={session.invited ? 'companion' : (controls?.view ?? 'companion')}
            disabled={controlsDisabled || session.invited}
            onChange={(event) => {
              void session
                .setControl({ type: 'view', view: event.target.value as LiveView })
                .catch(() => {});
            }}
          >
            <option value="companion">Web Companion</option>
            <option value="overlay">In-Tab Overlay</option>
          </select>
        </label>
        {(['audio', 'vision'] as const).map((input) => {
          const legacyActive =
            input === 'audio'
              ? capture === 'active'
              : live?.capabilities?.vision === 'ready' ||
                live?.capabilities?.vision === 'processing';
          const state = controls?.[input] ?? (legacyActive ? 'active' : 'off');
          const enabled =
            phase === 'connected' && (state === 'active' || state === 'authorization');
          return (
            <button
              key={input}
              type="button"
              aria-pressed={phase === 'connected' && state === 'active'}
              disabled={controlsDisabled || Boolean(controls?.paused)}
              onClick={() =>
                void session.setControl({ type: input, enabled: !enabled }).catch(() => {})
              }
            >
              {input === 'audio' ? 'Audio' : 'Video'} ·{' '}
              {phase === 'reconnecting'
                ? 'Unavailable'
                : state === 'authorization'
                  ? 'Authorize in extension'
                  : state === 'active'
                    ? 'On'
                    : state}
            </button>
          );
        })}
        {controls?.knowledgeProfile && (
          <p className="muted" dir="auto">
            Context profile · {controls.knowledgeProfile.name}
          </p>
        )}
        {!session.invited && controls?.requestedView && (
          <div className="switch-status">
            <p role="status">
              {controls.requestedView === 'overlay'
                ? 'Open the extension on the meeting tab to switch to the overlay.'
                : 'Connecting to Web Companion…'}
            </p>
            <button
              type="button"
              disabled={controlsDisabled}
              onClick={() =>
                void session.setControl({ type: 'view', view: controls.view }).catch(() => {})
              }
            >
              Cancel switch
            </button>
          </div>
        )}
        <AnswerMode
          preferences={controls?.answerPreferences}
          conversation={live?.conversation}
          change={session.setPreferences}
          request={session.ask}
          disabled={controlsDisabled || Boolean(controls?.paused)}
        />
        <details className="session-options">
          <summary>Session options</summary>
          <div className="session-options-content">
            <AppearanceSettings />
            <SessionInstructions
              active={controls?.sessionInstructions}
              disabled={controlsDisabled}
              save={(text) => session.setControl({ type: 'session-instructions', text })}
            />
            <details>
              <summary>Role and résumé context</summary>
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  if (profile.trim())
                    void session
                      .setProfile(profile.trim())
                      .then(() => setProfile(''))
                      .catch(() => {});
                }}
              >
                <textarea
                  aria-label="Role and résumé context"
                  rows={3}
                  maxLength={4000}
                  placeholder="Target role, job description or relevant résumé excerpts"
                  value={profile}
                  onChange={(event) => setProfile(event.target.value)}
                />
                <p className="muted">Relevant excerpts may be sent to the AI provider.</p>
                <button type="submit" disabled={controlsDisabled || !profile.trim()}>
                  Attach context
                </button>
                {controls?.profileAttached && (
                  <button
                    type="button"
                    disabled={controlsDisabled}
                    onClick={() => void session.setProfile(null).catch(() => {})}
                  >
                    Clear context
                  </button>
                )}
              </form>
            </details>
            <details className="ask-preferences">
              <summary>Answer preferences</summary>
              <AnswerBehavior
                preferences={controls?.answerPreferences}
                change={(preferences) => void changePreferences(preferences)}
                disabled={controlsDisabled}
              />
              {behaviorNotice && <p role="status">{behaviorNotice}</p>}
            </details>
          </div>
        </details>
        {session.notice && <p role="status">{session.notice}</p>}
      </section>
      <ConversationFeed id="companion-session" conversation={live?.conversation}>
        {overlay ? (
          <p className="feed-notice">Live answers are displayed in the In-Tab Overlay.</p>
        ) : (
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
                <h2>No answers yet</h2>
                <p className="muted">
                  {status === 'Capture paused' || status === 'Paused'
                    ? 'Resume in the extension when you’re ready.'
                    : hasEnabledInput
                      ? 'Answers appear here when you ask a question or a question is detected.'
                      : 'Ask AI or enable a capture source in the extension.'}
                </p>
              </div>
            )}
            <ol className="answers" ref={list}>
              {[...(live?.cards ?? [])].reverse().map((card) => (
                <AnswerEntry
                  key={card.id}
                  {...card}
                  request={session.ask}
                  disabled={controlsDisabled || Boolean(controls?.paused)}
                  audioBlocked={
                    phase !== 'connected' ||
                    controls?.audio === 'active' ||
                    controls?.audio === 'authorization' ||
                    (capture === 'active' && !controls)
                  }
                />
              ))}
            </ol>
            {live?.historyTrimmed && <p className="feed-notice">Older answers have expired.</p>}
          </div>
        )}
        {!overlay && !atLatest && (
          <button type="button" className="jump" onClick={jumpToLatest}>
            ↑ Jump to latest
          </button>
        )}
      </ConversationFeed>
      <AskComposer
        request={session.ask}
        initialDraft={
          historical
            ? 'Follow-up about this selected historical answer:\n\n' + historical + '\n\n'
            : undefined
        }
        saveDraft={(text) => {
          if (!text) setHistorical('');
        }}
        live={live}
        disabled={phase !== 'connected' || session.ending || Boolean(controls?.paused)}
      />
    </main>
  );
}
