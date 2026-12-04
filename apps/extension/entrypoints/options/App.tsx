import {
  AiConfiguration,
  AnswerBehavior,
  AnswerVoice,
  ServerStatus,
  settingsSections,
} from '@shadow-mind/ui';
import '@shadow-mind/ui/ask.css';
import { CaptureSettings } from '../../components/CaptureSettings';
import { ShortcutSettings } from '../../components/ShortcutSettings';
import { openHistory } from '../../lib/history';
import { useEffect, useState } from 'react';
import {
  answerSizes,
  answerPreferencesKey,
  answerPreferencesSchema,
  defaultAnswerPreferences,
  defaultIntelligenceSettings,
  defaultAppearance,
  overlaySizes,
} from '@shadow-mind/shared';
import type { AnswerPreferences, AiSettings } from '@shadow-mind/shared';
import { aiSettingsClient } from '../../lib/ai-settings';
import { themes, useExtensionTheme } from '../../lib/theme';
import { SERVER_URL } from '../../lib/api';
import { popupCommand } from '../../lib/messaging';
import type { SessionStatus } from '../../session/session-state';

const categories = [
  ...settingsSections.slice(0, 3),
  ['context', 'Context'] as const,
  ...settingsSections.slice(3),
];
type Category = (typeof categories)[number][0];
const anchors: Record<Category, string> = {
  ai: 'ai',
  context: 'knowledge-heading',
  capture: 'capture',
  behavior: 'answer-behavior-heading',
  shortcuts: 'shortcut-heading',
  appearance: 'appearance',
  voice: 'voice',
  data: 'history-heading',
  server: 'about',
};

function selectedCategory(): Category {
  const hash = location.hash.slice(1);
  return categories.find(([key]) => key === hash || anchors[key] === hash)?.[0] ?? 'ai';
}

function CompanionLink({
  page,
  label,
}: {
  page: Parameters<typeof openHistory>[0];
  label: string;
}) {
  const [state, setState] = useState<'idle' | 'opening' | 'failed'>('idle');
  return (
    <div className="companion-link">
      <button
        type="button"
        disabled={state === 'opening'}
        onClick={async () => {
          setState('opening');
          try {
            await openHistory(page);
            setState('idle');
          } catch {
            setState('failed');
          }
        }}
      >
        {state === 'opening' ? 'Opening Web Companion…' : label}
      </button>
      {state === 'failed' && (
        <p role="alert">
          Could not open Web Companion. Check the backend connection and try again.
        </p>
      )}
    </div>
  );
}

export default function App() {
  const [category, setCategory] = useState(selectedCategory);
  useEffect(() => {
    const navigate = () => {
      setCategory(selectedCategory());
      setAnswerSettingsNotice('');
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', navigate);
    return () => window.removeEventListener('hashchange', navigate);
  }, []);
  const [previewBlocked, setPreviewBlocked] = useState(true);
  const [answerPreferences, setAnswerPreferences] = useState(defaultAnswerPreferences);
  const [answerSettingsNotice, setAnswerSettingsNotice] = useState('');
  useEffect(() => {
    void chrome.storage.local
      .get(answerPreferencesKey)
      .then((stored) => {
        const parsed = answerPreferencesSchema.safeParse(stored[answerPreferencesKey]);
        if (parsed.success) setAnswerPreferences(parsed.data);
      })
      .catch(() => {});
  }, []);
  useEffect(() => {
    let active = true;
    let updated = false;
    const status = new BroadcastChannel('shadow-mind-session');
    const apply = (value: SessionStatus) =>
      setPreviewBlocked(
        value.controls?.audio === 'active' ||
          value.controls?.audio === 'authorization' ||
          Boolean(value.startedAt && (value.source === 'tab_audio' || value.source === 'captions')),
      );
    status.onmessage = ({ data }: MessageEvent<SessionStatus>) => {
      updated = true;
      apply(data);
    };
    void popupCommand({ type: 'status' })
      .then((reply) => {
        if (active && !updated && reply.ok) apply(reply.status);
      })
      .catch(() => {});
    return () => {
      active = false;
      status.close();
    };
  }, []);
  async function saveAnswerPreferences(preferences: AnswerPreferences) {
    const parsed = answerPreferencesSchema.safeParse(preferences);
    if (!parsed.success) {
      setAnswerSettingsNotice('Enter a valid language name.');
      return;
    }
    try {
      await chrome.storage.local.set({ [answerPreferencesKey]: parsed.data });
      setAnswerPreferences(parsed.data);
      setAnswerSettingsNotice('Preferences saved.');
    } catch {
      setAnswerSettingsNotice('Could not save answer preferences.');
    }
  }
  const { appearance, theme, selectTheme, selectAppearance } = useExtensionTheme();
  const [appearanceNotice, setAppearanceNotice] = useState('');
  function appearanceError() {
    setAppearanceNotice('Could not save appearance.');
  }
  function providerChanged(value: AiSettings['capabilities']) {
    const updates = new BroadcastChannel('shadow-mind-settings');
    updates.postMessage(value);
    updates.close();
  }

  return (
    <main>
      <header className="brand">
        <img src="/logo.svg" alt="" width="40" height="40" />
        <div>
          <p>Shadow Mind</p>
          <h1>Settings</h1>
        </div>
      </header>
      <div className="options-layout">
        <nav className="options-nav" aria-label="Settings categories">
          {categories.map(([key, label]) => (
            <a
              key={key}
              href={'#' + anchors[key]}
              aria-current={category === key ? 'page' : undefined}
            >
              {label}
            </a>
          ))}
        </nav>
        <div className="options-content">
          {category === 'ai' && (
            <AiConfiguration
              client={aiSettingsClient}
              onChange={providerChanged}
              advanced={
                <CompanionLink
                  page="settings"
                  label="Authorize AI configuration in Web Companion"
                />
              }
            />
          )}
          {category === 'capture' && (
            <>
              <CaptureSettings
                sampleInterval={answerPreferences.intelligence?.visualSampleMs ?? 1800}
                onSampleInterval={(visualSampleMs) =>
                  void saveAnswerPreferences({
                    ...answerPreferences,
                    intelligence: {
                      ...(answerPreferences.intelligence ?? defaultIntelligenceSettings),
                      visualSampleMs,
                    },
                  })
                }
              />
              {answerSettingsNotice && <p role="status">{answerSettingsNotice}</p>}
            </>
          )}
          {category === 'appearance' && (
            <section aria-labelledby="appearance">
              <h2 id="appearance">Appearance</h2>
              <p>
                Applies to the extension popup and in-tab overlay. Set the companion’s appearance
                separately.
              </p>
              <fieldset>
                <legend>Theme</legend>
                <div className="themes">
                  {themes.map((choice) => (
                    <label key={choice}>
                      <input
                        type="radio"
                        name="theme"
                        value={choice}
                        checked={theme === choice}
                        onChange={() => void selectTheme(choice).catch(appearanceError)}
                      />
                      {choice[0]!.toUpperCase() + choice.slice(1)}
                    </label>
                  ))}
                </div>
              </fieldset>
              <label htmlFor="answer-size">Answer font size</label>
              <select
                id="answer-size"
                value={appearance.answerSize}
                onChange={(event) => {
                  const value = answerSizes.find((size) => size === event.currentTarget.value);
                  if (value) void selectAppearance({ answerSize: value }).catch(appearanceError);
                }}
              >
                <option value="small">Small</option>
                <option value="medium">Medium</option>
                <option value="large">Large</option>
              </select>
              <label htmlFor="overlay-size">Default overlay size</label>
              <select
                id="overlay-size"
                value={appearance.overlaySize}
                onChange={(event) => {
                  const value = overlaySizes.find((size) => size === event.currentTarget.value);
                  if (value) void selectAppearance({ overlaySize: value }).catch(appearanceError);
                }}
              >
                <option value="compact">Compact</option>
                <option value="medium">Medium</option>
                <option value="large">Large</option>
              </select>
              <div className="actions">
                <button
                  type="button"
                  onClick={() => void selectAppearance(defaultAppearance).catch(appearanceError)}
                >
                  Reset appearance
                </button>
              </div>
              <p className="appearance-preview">
                Answer preview. A cache keeps frequently used data close at hand.
              </p>
              {appearanceNotice && <p role="alert">{appearanceNotice}</p>}
            </section>
          )}
          {category === 'behavior' && (
            <section aria-labelledby="answer-behavior-heading">
              <h2 id="answer-behavior-heading">Answer behavior</h2>
              <p>
                Changes are saved for future extension sessions and applied to your active session
                when connected.
              </p>
              <AnswerBehavior
                preferences={answerPreferences}
                change={(value) => void saveAnswerPreferences(value)}
              />
              {answerSettingsNotice && <p role="status">{answerSettingsNotice}</p>}
            </section>
          )}
          {category === 'context' && (
            <section aria-labelledby="knowledge-heading">
              <h2 id="knowledge-heading">Context</h2>
              <p>
                Manage profiles, documents, and global instructions in Web Companion. Choose a
                profile for your session from the popup.
              </p>
              <CompanionLink page="context" label="Open Context in companion" />
            </section>
          )}
          {category === 'voice' && (
            <section aria-labelledby="voice">
              <h2 id="voice">Voice playback</h2>
              <p>
                Local voice preferences apply when playing completed answers in the extension popup.
              </p>
              <AnswerVoice
                text="This is how Shadow Mind answers sound with the selected voice and speed."
                remember
                audioBlocked={previewBlocked}
              />
            </section>
          )}
          {category === 'data' && (
            <section aria-labelledby="history-heading">
              <h2 id="history-heading">Data and privacy</h2>
              <p>Choose what to retain, export sessions, or delete stored records.</p>
              <CompanionLink page="data" label="Manage data and privacy" />
            </section>
          )}
          {category === 'shortcuts' && <ShortcutSettings />}
          {category === 'server' && (
            <section aria-labelledby="about">
              <h2 id="about">Server and about</h2>
              <ServerStatus endpoint={SERVER_URL} version={chrome.runtime.getManifest().version}>
                <div className="actions">
                  <a
                    href="https://github.com/jisan-sarkar/shadow-mind"
                    target="_blank"
                    rel="noreferrer"
                  >
                    GitHub repository
                  </a>
                  <a
                    href="https://github.com/jisan-sarkar/shadow-mind/releases"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Releases
                  </a>
                </div>
              </ServerStatus>
            </section>
          )}
        </div>
      </div>
    </main>
  );
}
