import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  AnswerActions, AnswerSources, AnswerMode, AskComposer, AnswerVoice, PopupAskIcon,
  SessionAnswerPreferences, WorkspaceHeaderActions, WorkspaceIcon, useSingleAnswerReader,
} from '@shadow-mind/ui';
import type { AskRequest, WorkspaceMenu, WorkspaceSetting } from '@shadow-mind/ui';
import '@shadow-mind/ui/ask.css';
import { liveSourceLabels, providerIssueMessage, defaultAnswerPreferences } from '@shadow-mind/shared';
import { lazy, memo, Suspense, useEffect, useRef, useState } from 'react';
import type { LiveSnapshot } from '@shadow-mind/shared';
import type { ReactNode } from 'react';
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
  readOnly,
}: LiveSnapshot['cards'][number] & {
  request?: AskRequest | undefined;
  readOnly?: boolean;
  disabled: boolean;
  audioBlocked: boolean;
}) {
  const date = new Date(createdAt);
  return (
    <div className="answer sm-live-answer" data-answer-id={id}>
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
        {!readOnly && <AnswerSources
          profile={knowledgeProfile}
          sources={knowledgeSources}
          unavailable={knowledgeUnavailable}
          changed={knowledgeContextChanged}
        />}
        {request ? (
          <AnswerActions popupStyle compact card={{ id, question, text, status, createdAt }}
            request={request} disabled={disabled}
            voice={status === 'completed' && <AnswerVoice text={text} audioBlocked={audioBlocked} />} />
        ) : text && <button type="button" className="sm-copy" aria-label="Copy answer"
          onClick={() => void navigator.clipboard.writeText(text).catch(() => {})}><PopupAskIcon name="copy" /> Copy</button>}
      </article>
    </div>
  );
});


function CompanionReader({ live, request, disabled, audioBlocked, notice, invited }: {
  live: LiveSnapshot | null;
  request?: AskRequest | undefined;
  disabled: boolean;
  audioBlocked: boolean;
  notice?: string | undefined;
  invited: boolean;
}) {
  const { cards, index, card, unread, viewport, select } = useSingleAnswerReader(live);
  return (
    <section className="sm-reader" aria-label="Recent answers">
      <div className="sm-reader-heading">
        <span>{card ? index === 0 ? 'Latest answer' : 'Previous answer' : 'Answers'}</span>
        {index > 0 && <button type="button" className="sm-quiet" aria-label="Jump to latest" onClick={() => select(0)}>{unread ? 'New answer' : 'Latest'} <PopupAskIcon name="jump" /></button>}
      </div>
      {notice && <p className="feed-notice" role="status">{notice}</p>}
      <div className="sm-reader-frame" data-multiple={cards.length > 1}>
        <div className="sm-reader-viewport" ref={viewport} tabIndex={0} role="region" aria-label="Live answers">
          {card ? (
            <AnswerEntry key={card.id} {...card} request={request} readOnly={invited}
              disabled={disabled || cards.some((item) => item.status === 'streaming')} audioBlocked={audioBlocked} />
          ) : <div className="sm-empty-answer"><WorkspaceIcon name="ai" size={22} /><h2>No answers yet</h2><p>{invited ? 'Answers appear here from the connected session.' : 'Ask AI or turn on an authorized input.'}</p></div>}
        </div>
        {cards.length > 1 && <div className="sm-answer-navigation" role="group" aria-label="Answer navigation">
          <button type="button" aria-label="Newer answer" title="Newer answer" disabled={index === 0} onClick={() => select(index - 1)}><PopupAskIcon name="up" /></button>
          <span aria-live="polite" aria-label={`Answer ${index + 1} of ${cards.length}`}>{index + 1}/{cards.length}</span>
          <button type="button" aria-label="Older answer" title="Older answer" disabled={index === cards.length - 1} onClick={() => select(index + 1)}><PopupAskIcon name="down" /></button>
        </div>}
      </div>
      {live?.historyTrimmed && <small className="muted">Older answers have expired.</small>}
    </section>
  );
}

function CompanionDialog({ label, close, children }: { label: string; close: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    const previous = document.activeElement;
    element?.showModal();
    return () => {
      element?.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  return (
    <dialog ref={dialog} className="sm-confirm-dialog" aria-label={label} onCancel={(event) => { event.preventDefault(); close(); }}>
      {children}
    </dialog>
  );
}

export default function LivePage() {
  const session = useSession();
  const navigate = useNavigate();
  const location = useLocation();
  const [initialMenu] = useState<WorkspaceMenu | undefined>(() => location.state?.reopenMenu === 'settings' || location.state?.reopenMenu === 'more' ? location.state.reopenMenu : undefined);
  useEffect(() => {
    if (location.state?.reopenMenu) navigate(location.pathname + location.search + location.hash, { replace: true, state: null });
  }, [location, navigate]);
  const { live, phase, capture, controls, invited } = session;
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const [appliedInstructions, setAppliedInstructions] = useState('');
  const [contextOpen, setContextOpen] = useState(false);
  const [profile, setProfile] = useState('');
  const [profileNotice, setProfileNotice] = useState('');
  const [consentOpen, setConsentOpen] = useState(false);
  const [consent, setConsent] = useState(false);
  const [endOpen, setEndOpen] = useState(false);
  const [historical, setHistorical] = useState(() => sessionStorage.getItem('shadow-mind-history-follow-up') ?? '');
  const imagePicker = useRef<HTMLInputElement>(null);
  const optionsButton = useRef<HTMLButtonElement>(null);
  const preferencesTitle = useRef<HTMLHeadingElement>(null);
  const showingFeed = phase === 'connected' || phase === 'reconnecting';
  const controlsDisabled = phase !== 'connected' || session.ending || session.updating;
  const paused = Boolean(controls?.paused);
  const audioBlocked = phase !== 'connected' || controls?.audio === 'active' || controls?.audio === 'authorization' || (capture === 'active' && !controls);
  const providerNotice = live?.providerIssue ? providerIssueMessage[live.providerIssue] : live?.notice ? notices[live.notice] : undefined;
  const feedNotice = phase === 'reconnecting' ? 'Connection lost. Trying to reconnect.' : providerNotice;
  const preferences = controls?.answerPreferences ?? defaultAnswerPreferences;
  const open = (section: WorkspaceSetting | 'share' | 'shortcuts', menu: WorkspaceMenu) =>
    navigate('/settings?section=' + section, { state: { returnTo: '/live', returnMenu: menu } });
  function closePreferences() {
    setPreferencesOpen(false);
    requestAnimationFrame(() => optionsButton.current?.focus());
  }
  useEffect(() => {
    if (showingFeed && historical) sessionStorage.removeItem('shadow-mind-history-follow-up');
  }, [showingFeed, historical]);
  useEffect(() => {
    if (!showingFeed) {
      setConsent(false);
      setConsentOpen(false);
      setPreferencesOpen(false);
      setAppliedInstructions('');
      setContextOpen(false);
      setProfile('');
      setProfileNotice('');
      setEndOpen(false);
    }
  }, [showingFeed]);
  useEffect(() => {
    if (preferencesOpen || contextOpen) preferencesTitle.current?.focus();
  }, [preferencesOpen, contextOpen]);
  const status = phase === 'reconnecting' ? 'Reconnecting' : paused ? 'Paused' : showingFeed ? 'Connected' : phase === 'connecting' ? 'Connecting…' : 'Not connected';
  const captureStatus = paused ? 'Capture paused' : controls?.audio === 'authorization' || controls?.vision === 'authorization' ? 'Awaiting authorization' : controls?.audio === 'active' && controls?.vision === 'active' ? 'Audio + video active' : controls?.audio === 'active' || capture === 'active' ? 'Audio active' : controls?.vision === 'active' ? 'Video active' : 'Capture off';
  const header = (
    <header className="sm-companion-header sm-header-host">
      <h1><img src="/logo.svg" alt="" width="24" height="24" /> Shadow Mind</h1>
      <span className="sm-connection" data-connected={showingFeed && !paused && phase === 'connected'} role="status">{status}</span>
      {!invited && <WorkspaceHeaderActions initialMenu={initialMenu} onSettings={(section) => open(section, 'settings')} onShare={() => open('share', 'more')} onHistory={() => navigate('/history', { state: { returnTo: '/live', returnMenu: 'more' } })} onShortcuts={() => open('shortcuts', 'more')} />}
    </header>
  );
  if (!showingFeed) return (
    <main id="main-content" tabIndex={-1} className="sm-companion">
      {header}
      <div className="sm-empty-answer sm-disconnected">
        <WorkspaceIcon name="ai" size={26} />
        <h2>{phase === 'connecting' ? 'Connecting to your session…' : 'No active session'}</h2>
        <p role="status">{session.notice || (phase === 'connecting' ? 'Opening your session invitation.' : 'Open an active session link from the Shadow Mind extension.')}</p>
        {phase !== 'connecting' && <Link to="/history">Session history</Link>}
      </div>
    </main>
  );
  return (
    <main id="main-content" tabIndex={-1} className="sm-companion">
      <div className="sm-companion-workspace" hidden={preferencesOpen || contextOpen}>
        {header}
        {!invited && <>
          <section className="sm-session-controls" aria-label="Session controls">
            <div className="sm-capture-grid">
              {(['audio', 'vision'] as const).map((input) => {
                const legacyActive = input === 'audio' ? capture === 'active' : live?.capabilities?.vision === 'ready' || live?.capabilities?.vision === 'processing';
                const state = controls?.[input] ?? (legacyActive ? 'active' : 'off');
                const enabled = state === 'active' || state === 'authorization';
                return <button key={input} type="button" disabled={controlsDisabled || paused} aria-pressed={state === 'active'}
                  onClick={() => void session.setControl({ type: input, enabled: !enabled }).catch(() => {})}>
                  <span><PopupAskIcon name={input === 'audio' ? 'audio' : 'video'} />{input === 'audio' ? 'Audio' : 'Video'}</span>
                  <small>{phase === 'reconnecting' ? 'Unavailable' : state === 'active' ? 'On' : state === 'authorization' ? 'Authorize' : state === 'off' ? 'Off' : state}</small>
                </button>;
              })}
              <button type="button" title="Attach a screenshot from this device" disabled={controlsDisabled || paused || Boolean(live?.cards.some((card) => card.status === 'streaming'))} onClick={() => imagePicker.current?.click()}><PopupAskIcon name="shot" /><span>Screenshot</span></button>
              <button type="button" disabled={controlsDisabled} aria-pressed={paused} onClick={() => void session.setControl({ type: paused ? 'resume' : 'pause' }).catch(() => {})}><PopupAskIcon name={paused ? 'play' : 'pause'} /><span>{paused ? 'Resume' : 'Pause'}</span></button>
            </div>
            <div className="sm-mode-row">
              <span className="muted" role="status">{captureStatus}</span>
              <AnswerMode workspaceStyle preferences={preferences} conversation={live?.conversation}
                change={session.setPreferences} request={session.ask} disabled={controlsDisabled || paused} />
              <button ref={optionsButton} type="button" className="sm-quiet" aria-label="Answer preferences" disabled={controlsDisabled || paused} onClick={() => setPreferencesOpen(true)}><WorkspaceIcon name="behavior" size={19} /></button>
            </div>
            {session.notice && <p role="status" className="muted">{session.notice}</p>}
          </section>
        </>}
        <CompanionReader live={live} request={invited ? undefined : session.ask} invited={invited} disabled={controlsDisabled || paused} audioBlocked={audioBlocked} notice={feedNotice} />
        {!invited && <div className="sm-composer-wrap">
          <AskComposer compact popupStyle request={session.ask} live={live} imagePickerRef={imagePicker}
            consentValue={consent} onRequestConsent={() => setConsentOpen(true)} onReviewPermissions={() => setConsentOpen(true)}
            onSessionContext={() => { setProfileNotice(''); setContextOpen(true); }} onAnswerPreferences={() => setPreferencesOpen(true)}
            initialDraft={historical ? 'Question about a saved answer:\n\n' + historical + '\n\n' : undefined}
            saveDraft={(text) => { if (!text) setHistorical(''); }} disabled={phase !== 'connected' || session.ending || paused} />
        </div>}
        <footer className="sm-companion-footer">
          <span>Web Companion</span>
          <button className="sm-quiet sm-end" type="button" disabled={session.ending} onClick={() => setEndOpen(true)}>{invited ? 'Leave session' : session.ending ? 'Ending session…' : 'End session'}</button>
        </footer>
      </div>
      {preferencesOpen && !invited && <section className="sm-preferences-screen" aria-labelledby="sm-preferences-title" onKeyDown={(event) => { if (event.key === 'Escape') closePreferences(); }}>
        <header className="sm-web-settings-header">
          <button type="button" className="icon" aria-label="Back" onClick={closePreferences}><WorkspaceIcon name="back" /></button>
          <h2 id="sm-preferences-title" ref={preferencesTitle} tabIndex={-1}>Answer preferences</h2>
          <button type="button" className="icon" aria-label="Return to workspace" onClick={closePreferences}><WorkspaceIcon name="close" /></button>
        </header>
        <div className="sm-preferences-body">
          <SessionAnswerPreferences preferences={preferences} instructions={controls?.sessionInstructions ? appliedInstructions : ''} instructionsActive={Boolean(controls?.sessionInstructions)} disabled={controlsDisabled || paused}
            savePreferences={session.setPreferences} saveInstructions={async (text) => { await session.setControl({ type: 'session-instructions', text }); setAppliedInstructions(text); }} onApplied={closePreferences} />
        </div>
        <footer className="sm-web-settings-footer"><span>Session connected</span><button type="button" onClick={closePreferences}>Workspace</button></footer>
      </section>}
      {contextOpen && !invited && <section className="sm-preferences-screen" aria-labelledby="sm-context-title" onKeyDown={(event) => { if (event.key === 'Escape') setContextOpen(false); }}>
        <header className="sm-web-settings-header">
          <button type="button" className="icon" aria-label="Back" onClick={() => setContextOpen(false)}><WorkspaceIcon name="back" /></button>
          <h2 id="sm-context-title" ref={preferencesTitle} tabIndex={-1}>Session context</h2>
          <button type="button" className="icon" aria-label="Return to workspace" onClick={() => setContextOpen(false)}><WorkspaceIcon name="close" /></button>
        </header>
        <div className="sm-preferences-body">
          <form className="sm-session-preferences" onSubmit={(event) => {
            event.preventDefault();
            if (controlsDisabled || paused || !profile.trim()) return;
            void session.setProfile(profile.trim()).then(() => { setProfile(''); setContextOpen(false); }).catch(() => setProfileNotice('Could not attach context. Try again.'));
          }}>
            <fieldset disabled={controlsDisabled || paused}>
              <label className="sm-preference-instructions">Role and résumé context
                <textarea rows={4} maxLength={4000} value={profile} onChange={(event) => setProfile(event.currentTarget.value)} placeholder="Target role, job description or relevant résumé excerpts" />
              </label>
              <p className="muted">Relevant excerpts may be sent to the AI provider.</p>
              <button className="primary" type="submit" disabled={!profile.trim()}>Attach context</button>
              {controls?.profileAttached && <button type="button" onClick={() => void session.setProfile(null).then(() => { setProfile(''); setContextOpen(false); }).catch(() => setProfileNotice('Could not clear context.'))}>Clear context</button>}
            </fieldset>
            {profileNotice && <p role="alert">{profileNotice}</p>}
          </form>
          <Link to="/context">Context profiles and documents</Link>
        </div>
        <footer className="sm-web-settings-footer"><span>Session connected</span><button type="button" onClick={() => setContextOpen(false)}>Workspace</button></footer>
      </section>}
      {consentOpen && !invited && <CompanionDialog label="Review input permissions" close={() => setConsentOpen(false)}>
        <h2>AI input permissions</h2><p>Everyone must consent and this session must permit AI assistance. Submitted text, files and voice are sent to the configured AI provider.</p>
        <button type="button" onClick={() => { setConsent(!consent); setConsentOpen(false); }}>{consent ? 'Revoke permission' : 'I confirm everyone has consented'}</button>
        <button type="button" onClick={() => setConsentOpen(false)}>Cancel</button>
      </CompanionDialog>}
      {endOpen && <CompanionDialog label={invited ? 'Leave session' : 'End session'} close={() => setEndOpen(false)}>
        <h2>{invited ? 'Leave this display?' : 'End this session?'}</h2>
        <p>{invited ? 'The shared session will continue on other devices.' : 'Capture will stop and connected viewers will disconnect.'}</p>
        <button type="button" className="sm-end" disabled={session.ending} onClick={() => { setEndOpen(false); void session.disconnect(); }}>{invited ? 'Leave session' : 'End session'}</button>
        <button type="button" onClick={() => setEndOpen(false)}>Cancel</button>
      </CompanionDialog>}
    </main>
  );
}
