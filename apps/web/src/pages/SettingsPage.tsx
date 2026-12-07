import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AiConfiguration,
  AnswerBehavior,
  AnswerVoice,
  createAiSettingsClient,
  ServerStatus,
  SettingsNavigation,
  WorkspaceIcon,
  workspaceSettings,
  workspaceActions,
} from '@shadow-mind/ui';
import {
  defaultAnswerPreferences,
  answerPreferencesKey,
  answerPreferencesSchema,
} from '@shadow-mind/shared';
import { AppearanceSettings } from '../components/AppearanceSettings';
import { dashboardToken } from '../lib/history';
import { useSession } from '../session/useSession';
import { HistorySettingsPage } from './HistoryPage';

const aiClient = createAiSettingsClient('', dashboardToken);
const extraSections = [['voice', 'Voice playback'], ['server', 'Server & support']] as const;

export default function SettingsPage() {
  const [params] = useSearchParams();
  const { hash, state } = useLocation();
  const navigate = useNavigate();
  const section = params.get('section');
  const key = section === 'data' ? 'privacy' : section;
  const current = [...workspaceSettings, ...workspaceActions, ...extraSections].find(([id]) => id === key);
  const { phase, controls, setPreferences, capture } = useSession();
  const title = useRef<HTMLHeadingElement>(null);
  const destination = typeof state?.returnTo === 'string' && /^\/(?!\/)/.test(state.returnTo) && !state.returnTo.startsWith('/settings') ? state.returnTo : '/live';
  const close = () => navigate(destination, { replace: true });
  const back = () => {
    if (key === 'server') { open('ai'); return; }
    if (key === 'voice') { open('appearance'); return; }
    if (state?.returnMenu === 'settings' || state?.returnMenu === 'more') {
      navigate(destination, { replace: true, state: { reopenMenu: state.returnMenu } });
    } else if (current) open();
    else close();
  };
  const open = (id?: string) => { setNotice(''); navigate('/settings' + (id ? '?section=' + id : ''), { state }); };
  const [preferences, setDefaults] = useState(() => {
    try {
      return answerPreferencesSchema.parse(
        JSON.parse(localStorage.getItem(answerPreferencesKey) ?? 'null'),
      );
    } catch {
      return defaultAnswerPreferences;
    }
  });
  const [notice, setNotice] = useState('');
  const audioBlocked =
    controls?.audio === 'active' ||
    controls?.audio === 'authorization' ||
    (capture === 'active' && !controls) ||
    phase === 'reconnecting';
  useEffect(() => { title.current?.focus({ preventScroll: true }); }, [key]);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        navigate(destination, { replace: true });
      }
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [destination, navigate]);
  if (section === 'capture') return <Navigate to="/live" replace />;
  if (section === 'history') return <Navigate to="/history" replace />;
  return (
    <main id="main-content" tabIndex={-1} className="history-shell management-shell settings-page">
      <header className="sm-web-settings-header">
        <button className="icon" type="button" aria-label="Back" onClick={back}><WorkspaceIcon name="back" /></button>
        <h1 ref={title} tabIndex={-1}>{current?.[1] ?? 'Settings'}</h1>
        <button className="icon" type="button" aria-label="Return to workspace" onClick={close}><WorkspaceIcon name="close" /></button>
      </header>
      {!current ? <SettingsNavigation onSelect={open} /> : (
        <div className="settings-content" key={current[0]}>
          {current[0] === 'ai' ? (
            <>
            <p>Provider administration, saved history and global context require separate authorization from the extension on this browser.</p>
            <AiConfiguration key={hash} client={aiClient}>
              <Link to="/usage?view=settings">Usage limits and model routing</Link>
              <Link to="/practice">Interview practice</Link>
              <button type="button" onClick={() => open('server')}>Server &amp; support</button>
            </AiConfiguration>
            </>
          ) : (
            <section aria-labelledby="settings-section-title">
              <h2 id="settings-section-title" className="sr-only">{current[1]}</h2>
              {current[0] === 'behavior' && (
                <>
                  <p>
                    {phase === 'connected'
                      ? 'Applies to this session and future companion sessions on this device.'
                      : 'Applies to future companion sessions on this device.'}
                  </p>
                  <AnswerBehavior
                    preferences={controls?.answerPreferences ?? preferences}
                    change={async (next) => {
                      const parsed = answerPreferencesSchema.safeParse(next);
                      if (!parsed.success) {
                        setNotice('Enter a valid language name.');
                        return;
                      }
                      try {
                        if (phase === 'connected') await setPreferences(parsed.data);
                        else
                          localStorage.setItem(answerPreferencesKey, JSON.stringify(parsed.data));
                        setDefaults(parsed.data);
                        setNotice('Answer preferences saved.');
                      } catch {
                        setNotice('Could not save answer preferences.');
                      }
                    }}
                  />
                  <Link to="/context?view=instructions">Global instructions</Link>
                  <Link to="/context">Context profiles and documents</Link>
                </>
              )}
              {current[0] === 'appearance' && (
                <>
                  <p>
                    Applies to this browser companion. Set the extension’s appearance separately.
                  </p>
                  <AppearanceSettings expanded />
                  <button type="button" onClick={() => open('voice')}>Voice playback</button>
                </>
              )}
              {current[0] === 'voice' && (
                <>
                  <p>
                    Shadow Mind uses local voices provided by your browser. Voice defaults apply to
                    answers played in this companion.
                  </p>
                  <AnswerVoice
                    text="This is how Shadow Mind answers sound with the selected voice and speed."
                    remember
                    audioBlocked={audioBlocked}
                  />
                </>
              )}
              {current[0] === 'privacy' && <><p>Request or stop capture from the workspace. Approval of new capture sources must be completed in the Shadow Mind extension.</p><HistorySettingsPage /></>}
              {current[0] === 'share' && <p role="status">{phase === 'connected' ? 'Open Share session in the Shadow Mind extension to copy the invitation link or scan the QR code. Invitation creation stays with the session owner.' : 'Create or connect to a session in the Shadow Mind extension to get an invitation link.'}</p>}
              {current[0] === 'shortcuts' && <><p>Keyboard shortcuts are managed by Chrome for the installed Shadow Mind extension.</p><p>Open Shadow Mind → More actions → Keyboard shortcuts to view actual assignments and manage shortcuts.</p></>}
              {current[0] === 'server' && (
                <>
                  <ServerStatus endpoint={location.origin}>
                    <div className="history-actions">
                      <a href="https://github.com/jisan-sarkar/shadow-mind">Repository</a>
                      <a href="https://github.com/jisan-sarkar/shadow-mind/blob/dev/docs/release.md">
                        Documentation
                      </a>
                      <a href="https://github.com/jisan-sarkar/shadow-mind/releases">
                        Release notes
                      </a>
                      <a href="https://github.com/jisan-sarkar/shadow-mind/blob/dev/docs/privacy.md">
                        Privacy
                      </a>
                    </div>
                  </ServerStatus>
                </>
              )}
              {notice && <p role="status">{notice}</p>}
            </section>
          )}
        </div>
      )}
      <footer className="sm-web-settings-footer"><span role="status">{phase === 'connected' ? 'Session connected' : 'No active session'}</span><button type="button" onClick={close}>Workspace</button></footer>
    </main>
  );
}
