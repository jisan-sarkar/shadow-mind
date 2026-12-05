import { useState } from 'react';
import { Link, Navigate, useLocation, useSearchParams } from 'react-router-dom';
import {
  AiConfiguration,
  AnswerBehavior,
  AnswerVoice,
  createAiSettingsClient,
  ServerStatus,
  settingsSections,
  SettingsNavIcon,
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
const webSettings = settingsSections.filter(([key]) => key !== 'capture' && key !== 'shortcuts');

export default function SettingsPage() {
  const [params] = useSearchParams();
  const { hash } = useLocation();
  const section = params.get('section');
  const current = webSettings.find(([key]) => section === key) ?? webSettings[0]!;
  const { phase, controls, setPreferences, capture } = useSession();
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
  if (section === 'capture') return <Navigate to="/live" replace />;
  if (section === 'shortcuts') return <Navigate to="/settings?section=server" replace />;
  return (
    <main id="main-content" tabIndex={-1} className="history-shell management-shell settings-page">
      <header className="history-header">
        <h1>Settings</h1>
      </header>
      <div className="settings-layout">
        <nav aria-label="Settings categories">
          {webSettings.map(([key, label]) => (
            <Link
              key={key}
              to={'/settings?section=' + key}
              aria-current={key === current[0] ? 'page' : undefined}
              onClick={() => setNotice('')}
            >
              <SettingsNavIcon section={key} />
              <span>{label}</span>
            </Link>
          ))}
        </nav>
        <div className="settings-content" key={current[0]}>
          {current[0] === 'ai' ? (
            <AiConfiguration key={hash} client={aiClient}>
              <Link to="/usage?view=settings">Usage limits and model routing</Link>
            </AiConfiguration>
          ) : (
            <section aria-labelledby="settings-section-title">
              <h2 id="settings-section-title">{current[1]}</h2>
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
                </>
              )}
              {current[0] === 'appearance' && (
                <>
                  <p>
                    Applies to this browser companion. Set the extension’s appearance separately.
                  </p>
                  <AppearanceSettings expanded />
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
              {current[0] === 'data' && <HistorySettingsPage />}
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
      </div>
    </main>
  );
}
