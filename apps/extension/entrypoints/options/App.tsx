import {
  AiConfiguration,
  AnswerBehavior,
  AnswerVoice,
  settingsSections,
  SettingsNavIcon,
} from '@shadow-mind/ui';
import '@shadow-mind/ui/ask.css';
import '../../assets/ai-v617.css';
import '../../assets/behavior-v617.css';
import '../../assets/preferences-v617.css';
import '../../assets/support-v617.css';
import { CaptureSettings, useCaptureQuality } from '../../components/CaptureSettings';
import { ShortcutSettings } from '../../components/ShortcutSettings';
import { AboutHelp, SupportIcon, Troubleshooting } from '../../components/SupportInterfaces';
import { openHistory } from '../../lib/history';
import { useEffect, useRef, useState } from 'react';
import {
  answerSizes,
  answerPreferencesKey,
  answerPreferencesSchema,
  defaultAnswerPreferences,
  defaultIntelligenceSettings,
  defaultAppearance,
  overlaySizes,
} from '@shadow-mind/shared';
import type {
  AnswerPreferences,
  AiSettings,
  Appearance,
  IntelligenceSettings,
} from '@shadow-mind/shared';
import { aiSettingsClient } from '../../lib/ai-settings';
import { overlayDimensions, useExtensionTheme } from '../../lib/theme';
import { SERVER_URL } from '../../lib/api';
import { popupCommand } from '../../lib/messaging';
import type { SessionStatus } from '../../session/session-state';

type SettingSection = (typeof settingsSections)[number];
type Category = Exclude<SettingSection[0], 'voice'>;
const categories = settingsSections.filter(
  (section): section is Exclude<SettingSection, readonly ['voice', 'Voice playback']> =>
    section[0] !== 'voice',
);
const anchors: Record<Category, string> = {
  ai: 'ai',
  capture: 'capture',
  behavior: 'answer-behavior-heading',
  shortcuts: 'shortcut-heading',
  appearance: 'appearance',
  data: 'history-heading',
  server: 'about',
};

function selectedCategory(): Category {
  const hash = location.hash.slice(1);
  if (['context', 'knowledge-heading'].includes(hash)) return 'behavior';
  if (hash === 'voice') return 'appearance';
  if (hash === 'about-help') return 'server';
  return categories.find(([key]) => key === hash || anchors[key] === hash)?.[0] ?? 'ai';
}

function CompanionLink({
  page,
  label,
  behaviorTile = false,
  privacyRow,
}: {
  page: Parameters<typeof openHistory>[0];
  label: string;
  behaviorTile?: boolean;
  privacyRow?: { title: string; description: string; icon: 'database' | 'history' | 'folder' };
}) {
  const [state, setState] = useState<'idle' | 'opening' | 'failed'>('idle');
  return (
    <div
      className={privacyRow ? 'b12-nav-row' : behaviorTile ? 'b09-context-link' : 'companion-link'}
    >
      <button
        type="button"
        className={privacyRow ? 'b12-row b12-link' : behaviorTile ? 'b09-link' : undefined}
        aria-label={privacyRow ? label : undefined}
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
        {privacyRow ? (
          <>
            <SupportIcon name={privacyRow.icon} />
            <span className="b12-row-copy">
              <strong>{state === 'opening' ? 'Opening Web Companion…' : privacyRow.title}</strong>
              <small>{privacyRow.description}</small>
            </span>
            <SupportIcon name="external" />
          </>
        ) : behaviorTile ? (
          <>
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M4 7h16M4 17h16M8 4v6M16 14v6" />
            </svg>
            <span>
              <strong>{state === 'opening' ? 'Opening Web Companion…' : label}</strong>
              <small>Manage profiles, documents and global instructions.</small>
            </span>
            <SupportIcon name="external" />
          </>
        ) : state === 'opening' ? (
          'Opening Web Companion…'
        ) : (
          label
        )}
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
  const [aboutRequested, setAboutRequested] = useState(location.hash === '#about-help');
  useEffect(() => {
    const navigate = () => {
      setCategory(selectedCategory());
      setAboutRequested(location.hash === '#about-help');
      setBehaviorResetOpen(false);
      setAppearanceResetOpen(false);
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', navigate);
    return () => window.removeEventListener('hashchange', navigate);
  }, []);
  const [previewBlocked, setPreviewBlocked] = useState(true);
  const [answerPreferences, setAnswerPreferences] = useState(defaultAnswerPreferences);
  const [preferencesReady, setPreferencesReady] = useState(false);
  const [preferencesSaving, setPreferencesSaving] = useState(false);
  const [preferenceReadAttempt, setPreferenceReadAttempt] = useState(0);
  const qualityState = useCaptureQuality();
  const [answerSettingsNotice, setAnswerSettingsNotice] = useState('');
  const [behaviorResetOpen, setBehaviorResetOpen] = useState(false);
  const behaviorResetDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!behaviorResetOpen || category !== 'behavior') return;
    const dialog = behaviorResetDialog.current;
    if (!dialog) return;
    dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, [behaviorResetOpen, category]);
  useEffect(() => {
    if (category !== 'behavior') setBehaviorResetOpen(false);
  }, [category]);
  const [behaviorSavedVisible, setBehaviorSavedVisible] = useState(false);
  const [preferencesError, setPreferencesError] = useState(false);
  const saves = useRef(Promise.resolve());
  const revision = useRef(0);
  const persisted = useRef(defaultAnswerPreferences);
  const latestPreferences = useRef(defaultAnswerPreferences);
  useEffect(() => {
    if (answerSettingsNotice !== 'Preferences saved.') {
      setBehaviorSavedVisible(false);
      return;
    }
    setBehaviorSavedVisible(true);
    const timeout = window.setTimeout(() => setBehaviorSavedVisible(false), 3000);
    return () => window.clearTimeout(timeout);
  }, [answerSettingsNotice, preferencesSaving]);
  useEffect(() => {
    let active = true;
    setPreferencesReady(false);
    setPreferencesError(false);
    setAnswerSettingsNotice('');
    void chrome.storage.local
      .get(answerPreferencesKey)
      .then((stored) => {
        if (!active) return;
        const value: unknown = stored[answerPreferencesKey];
        const parsed = answerPreferencesSchema.safeParse(
          value === undefined ? defaultAnswerPreferences : value,
        );
        if (!parsed.success) throw new Error('Saved answer preferences are invalid.');
        persisted.current = parsed.data;
        latestPreferences.current = parsed.data;
        setAnswerPreferences(parsed.data);
        setPreferencesReady(true);
      })
      .catch(() => {
        if (!active) return;
        setPreferencesError(true);
        setAnswerSettingsNotice('Could not load preferences. Retry the saved preference read.');
      });
    return () => {
      active = false;
    };
  }, [preferenceReadAttempt]);
  useEffect(() => {
    let active = true;
    let updated = false;
    const status = new BroadcastChannel('shadow-mind-session');
    const apply = (value: SessionStatus) =>
      setPreviewBlocked(
        value.controls?.audio === 'active' ||
          value.controls?.audio === 'authorization' ||
          (value.capture === 'active' &&
            (value.source === 'tab_audio' || value.source === 'captions')),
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
  function saveAnswerPreferences(preferences: AnswerPreferences, restoreBehavior = false) {
    if (!preferencesReady) return;
    const parsed = answerPreferencesSchema.safeParse(preferences);
    if (!parsed.success) {
      setPreferencesError(true);
      setAnswerSettingsNotice('Enter valid answer preferences.');
      return;
    }
    const previous = latestPreferences.current;
    const topChanges = Object.fromEntries(
      Object.entries(parsed.data).filter(
        ([key, value]) =>
          key !== 'intelligence' &&
          (restoreBehavior || !Object.is(value, previous[key as keyof AnswerPreferences])),
      ),
    );
    const previousIntelligence = previous.intelligence ?? defaultIntelligenceSettings;
    const intelligenceChanges = Object.fromEntries(
      Object.entries(parsed.data.intelligence ?? {}).filter(([key, value]) =>
        restoreBehavior
          ? key !== 'visualSampleMs'
          : !Object.is(value, previousIntelligence[key as keyof IntelligenceSettings]),
      ),
    );
    const current = ++revision.current;
    latestPreferences.current = parsed.data;
    setAnswerPreferences(parsed.data);
    setPreferencesError(false);
    setAnswerSettingsNotice('Saving preferences…');
    setPreferencesSaving(true);
    saves.current = saves.current.then(async () => {
      try {
        // Merge only this operation's fields into the latest stored record.
        // Chrome storage has no compare-and-swap, so concurrent windows are still not atomic.
        const stored = await chrome.storage.local.get(answerPreferencesKey);
        const raw: unknown = stored[answerPreferencesKey];
        const baseline = answerPreferencesSchema.parse(
          raw === undefined ? defaultAnswerPreferences : raw,
        );
        const intelligence = {
          ...(baseline.intelligence ?? defaultIntelligenceSettings),
          ...intelligenceChanges,
        };
        if (
          !Object.hasOwn(intelligenceChanges, 'visualSampleMs') &&
          baseline.intelligence?.visualSampleMs === undefined
        )
          delete intelligence.visualSampleMs;
        const next = answerPreferencesSchema.parse({
          ...baseline,
          ...topChanges,
          ...(Object.keys(intelligenceChanges).length ? { intelligence } : {}),
        });
        await chrome.storage.local.set({ [answerPreferencesKey]: next });
        persisted.current = next;
        if (revision.current === current) {
          latestPreferences.current = next;
          setAnswerPreferences(next);
          setAnswerSettingsNotice('Preferences saved.');
        }
      } catch {
        if (revision.current !== current) return;
        latestPreferences.current = persisted.current;
        setAnswerPreferences(persisted.current);
        setPreferencesError(true);
        setAnswerSettingsNotice('Could not save answer preferences. Try again.');
      } finally {
        if (revision.current === current) setPreferencesSaving(false);
      }
    });
  }
  function restoreBehaviorDefaults() {
    if (!preferencesReady || preferencesSaving) return;
    const current = latestPreferences.current;
    const interval = current.intelligence?.visualSampleMs;
    saveAnswerPreferences(
      {
        ...current,
        mode: defaultAnswerPreferences.mode,
        length: defaultAnswerPreferences.length,
        tone: defaultAnswerPreferences.tone,
        language: defaultAnswerPreferences.language,
        programmingLanguage: defaultAnswerPreferences.programmingLanguage,
        intelligence: {
          ...current.intelligence,
          sensitivity: defaultIntelligenceSettings.sensitivity,
          suppressDuplicates: defaultIntelligenceSettings.suppressDuplicates,
          transcriptionLanguage: defaultIntelligenceSettings.transcriptionLanguage,
          detectionLanguage: defaultIntelligenceSettings.detectionLanguage,
          useContext: defaultIntelligenceSettings.useContext,
          formatAnswers: defaultIntelligenceSettings.formatAnswers,
          includeVoiceContext: defaultIntelligenceSettings.includeVoiceContext,
          ignoreOwnSpeech: defaultIntelligenceSettings.ignoreOwnSpeech,
          ...(interval === undefined ? {} : { visualSampleMs: interval }),
        },
      },
      true,
    );
    setBehaviorResetOpen(false);
  }
  const { appearance, appearanceReady, appearanceLoadFailed, selectAppearance, retryAppearance } =
    useExtensionTheme();
  const [appearanceNotice, setAppearanceNotice] = useState('');
  const [appearanceError, setAppearanceError] = useState(false);
  const [appearanceSaving, setAppearanceSaving] = useState(false);
  const [appearanceResetOpen, setAppearanceResetOpen] = useState(false);
  const appearanceResetDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!appearanceResetOpen || category !== 'appearance') return;
    const dialog = appearanceResetDialog.current;
    if (!dialog) return;
    dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, [appearanceResetOpen, category]);
  useEffect(() => {
    if (category !== 'appearance') setAppearanceResetOpen(false);
  }, [category]);
  useEffect(() => {
    if (appearanceNotice !== 'Appearance saved.') return;
    const timer = window.setTimeout(() => setAppearanceNotice(''), 3000);
    return () => window.clearTimeout(timer);
  }, [appearanceNotice]);
  async function saveAppearance(
    patch: Partial<Pick<Appearance, 'answerSize' | 'overlaySize' | 'overlayOpacity'>>,
    resetGeometry = false,
  ) {
    if (!appearanceReady || appearanceSaving) return;
    setAppearanceSaving(true);
    setAppearanceError(false);
    setAppearanceNotice('Saving appearance…');
    try {
      await selectAppearance(patch, resetGeometry);
      setAppearanceNotice('Appearance saved.');
    } catch {
      setAppearanceError(true);
      setAppearanceNotice('Could not save appearance. Previous selection retained. Try again.');
    } finally {
      setAppearanceSaving(false);
    }
  }
  function providerChanged(value: AiSettings['capabilities']) {
    const updates = new BroadcastChannel('shadow-mind-settings');
    updates.postMessage(value);
    updates.close();
  }
  const categoryLabel = categories.find(([key]) => key === category)?.[1] ?? 'Settings';
  const renderSettingsLinks = () =>
    categories.map(([key, label]) => (
      <a
        key={key}
        href={'#' + anchors[key]}
        aria-current={category === key ? 'page' : undefined}
        onClick={(event) => {
          event.currentTarget.closest('details')?.removeAttribute('open');
        }}
      >
        <SettingsNavIcon section={key} />
        <span>{label}</span>
      </a>
    ));

  return (
    <main>
      <header className="brand">
        <img src="/logo.svg" alt="" width="40" height="40" />
        <div>
          <p>Shadow Mind</p>
          <h1>Settings</h1>
          <p className="settings-description">Configure your AI assistant.</p>
        </div>
      </header>
      <div
        className={category === 'behavior' ? 'options-layout behavior-layout' : 'options-layout'}
      >
        <nav className="options-nav options-nav-desktop" aria-label="Settings categories">
          {renderSettingsLinks()}
        </nav>
        <details className="options-nav-mobile">
          <summary>
            <span>Settings</span>
            <strong>{categoryLabel}</strong>
          </summary>
          <nav className="options-nav" aria-label="Settings categories">
            {renderSettingsLinks()}
          </nav>
        </details>
        <div className="options-content">
          {category === 'ai' && (
            <div className="b07-ai-scope">
              <AiConfiguration
                client={aiSettingsClient}
                onChange={providerChanged}
                extensionLayout
                troubleshooting={
                  <a className="quiet" href="#about">
                    Troubleshooting
                  </a>
                }
                advanced={
                  <CompanionLink
                    page="settings"
                    label="Authorize AI configuration in Web Companion"
                  />
                }
              />
            </div>
          )}
          {category === 'capture' && (
            <>
              <CaptureSettings
                qualityState={qualityState}
                preferencesReady={preferencesReady}
                preferencesSaving={preferencesSaving}
                retryPreferences={() => setPreferenceReadAttempt((n) => n + 1)}
                sampleInterval={answerPreferences.intelligence?.visualSampleMs ?? 1800}
                preferenceNotice={answerSettingsNotice}
                preferenceError={preferencesError}
                onSampleInterval={(visualSampleMs) => {
                  if (qualityState.phase === 'saving' || preferencesSaving) return;
                  void saveAnswerPreferences({
                    ...answerPreferences,
                    intelligence: {
                      ...(answerPreferences.intelligence ?? defaultIntelligenceSettings),
                      visualSampleMs,
                    },
                  });
                }}
              />
            </>
          )}
          {category === 'appearance' && (
            <section className="b11-preferences" aria-labelledby="appearance">
              <header className="b11-heading">
                <h2 id="appearance">Preferences</h2>
                <p>Personalize reading comfort and voice playback.</p>
              </header>
              <section className="b11-appearance" aria-labelledby="b11-appearance-heading">
                <div>
                  <h3 id="b11-appearance-heading">Appearance</h3>
                  <small>Adjust how answers and the overlay are displayed.</small>
                </div>
                <fieldset disabled={!appearanceReady || appearanceSaving || appearanceResetOpen}>
                  <legend id="b11-font-label">Answer font size</legend>
                  <div className="b11-options" role="group" aria-labelledby="b11-font-label">
                    {answerSizes.map((size, index) => (
                      <button
                        type="button"
                        key={size}
                        aria-label={size + ' answer font size'}
                        aria-pressed={appearanceReady && appearance.answerSize === size}
                        onClick={() => void saveAppearance({ answerSize: size })}
                      >
                        <span className="b11-aa" style={{ fontSize: [21, 23, 25][index] }}>
                          Aa
                        </span>
                        <strong>
                          {size === 'small' ? 'Small' : size === 'medium' ? 'Medium' : 'Large'}
                        </strong>
                        <small>{[14, 16, 18][index]}px</small>
                      </button>
                    ))}
                  </div>
                </fieldset>
                <div className="b11-sample">
                  <small>Answer preview</small>
                  <div
                    className="b11-answer"
                    style={{
                      fontSize:
                        appearance.answerSize === 'small'
                          ? 14
                          : appearance.answerSize === 'large'
                            ? 18
                            : 16,
                    }}
                  >
                    <strong>What is a cache?</strong>
                    <p>A cache stores frequently accessed data in a faster storage layer.</p>
                  </div>
                </div>
                <div className="b11-divider" />
                <fieldset disabled={!appearanceReady || appearanceSaving || appearanceResetOpen}>
                  <legend id="b11-overlay-label">Default overlay size</legend>
                  <div
                    className="b11-options b11-overlays"
                    role="group"
                    aria-labelledby="b11-overlay-label"
                  >
                    {overlaySizes.map((size) => {
                      const [width, height] = overlayDimensions[size];
                      const w = width * 0.09,
                        h = height * 0.09,
                        x = 92 - w,
                        y = 68 - h;
                      const selected = appearanceReady && appearance.overlaySize === size;
                      return (
                        <button
                          type="button"
                          key={size}
                          aria-label={size + ' overlay size'}
                          aria-pressed={selected}
                          onClick={() => void saveAppearance({ overlaySize: size }, true)}
                        >
                          <svg viewBox="0 0 100 76" aria-hidden="true">
                            <rect
                              x="2"
                              y="2"
                              width="96"
                              height="72"
                              rx="5"
                              fill="var(--panel)"
                              stroke="var(--control-border)"
                            />
                            <path d="M2 12H98" stroke="var(--border)" />
                            {[7, 12, 17].map((n) => (
                              <circle key={n} cx={n} cy="7" r="1.2" fill="var(--muted)" />
                            ))}
                            {[23, 30, 37, 44, 51, 58].map((n) => (
                              <rect
                                key={n}
                                x="9"
                                y={n}
                                width="38"
                                height="2"
                                rx="1"
                                fill="var(--border)"
                              />
                            ))}
                            <rect
                              x={x}
                              y={y}
                              width={w}
                              height={h}
                              rx="3"
                              fill="var(--soft)"
                              stroke={selected ? 'var(--accent)' : 'var(--control-border)'}
                              strokeWidth="1.2"
                            />
                            <path
                              d={'M' + (x + 4) + ' ' + (y + 8) + 'H88'}
                              stroke={selected ? 'var(--accent)' : 'var(--control-border)'}
                            />
                            {[15, 21, 27].map((n) => (
                              <rect
                                key={n}
                                x={x + 4}
                                y={y + n}
                                width={w - 8}
                                height="2"
                                rx="1"
                                fill="var(--control-border)"
                              />
                            ))}
                          </svg>
                          <strong>
                            {size === 'compact'
                              ? 'Compact'
                              : size === 'medium'
                                ? 'Medium'
                                : 'Large'}
                          </strong>
                          <small>
                            {width} px wide · {height} px max height
                          </small>
                        </button>
                      );
                    })}
                  </div>
                  <small>
                    Height adapts to the answer. Drag the header or resize the width during a
                    session.
                  </small>
                </fieldset>
                <div className="b11-divider" />
                <fieldset disabled={!appearanceReady || appearanceSaving || appearanceResetOpen}>
                  <legend>Overlay background opacity</legend>
                  <label htmlFor="overlay-opacity">
                    Background opacity · {appearance.overlayOpacity ?? 85}%
                  </label>
                  <select
                    id="overlay-opacity"
                    value={appearance.overlayOpacity ?? 85}
                    onChange={(event) =>
                      void saveAppearance({ overlayOpacity: Number(event.target.value) })
                    }
                  >
                    {[75, 80, 85, 90, 95, 100].map((opacity) => (
                      <option key={opacity} value={opacity}>
                        {opacity}%{opacity === 85 ? ' (default)' : opacity === 100 ? ' (solid)' : ''}
                      </option>
                    ))}
                  </select>
                  <small>Only the background changes. Text and capture indicators stay readable.</small>
                </fieldset>
              </section>
              <AnswerVoice
                id="voice"
                extensionLayout
                remember
                initiallyOpen={location.hash === '#voice'}
                text="This is how Shadow Mind answers sound with the selected voice and speed."
                audioBlocked={previewBlocked}
              />
              <div className="b11-footer">
                <p
                  className="b11-feedback"
                  data-state={
                    appearanceLoadFailed || appearanceError
                      ? 'error'
                      : !appearanceReady
                        ? 'loading'
                        : appearanceSaving
                          ? 'saving'
                          : appearanceNotice
                            ? 'saved'
                            : 'idle'
                  }
                  role={appearanceLoadFailed || appearanceError ? 'alert' : 'status'}
                >
                  <SupportIcon
                    name={
                      appearanceLoadFailed || appearanceError
                        ? 'alert'
                        : appearanceSaving || !appearanceReady
                          ? 'refresh'
                          : appearanceNotice === 'Appearance saved.'
                            ? 'check'
                            : 'circle'
                    }
                  />
                  <span>
                    {!appearanceReady
                      ? appearanceLoadFailed
                        ? 'Could not load appearance. Retry preferences.'
                        : 'Loading appearance…'
                      : appearanceSaving
                        ? 'Saving…'
                        : appearanceNotice || 'Changes save automatically'}
                  </span>
                </p>
                {appearanceLoadFailed && (
                  <button type="button" onClick={retryAppearance}>
                    Retry preferences
                  </button>
                )}
                <button
                  type="button"
                  className="quiet"
                  disabled={!appearanceReady || appearanceSaving || appearanceResetOpen}
                  onClick={() => setAppearanceResetOpen(true)}
                >
                  Restore appearance defaults
                </button>
              </div>
              {appearanceResetOpen && (
                <dialog
                  ref={appearanceResetDialog}
                  className="b11-reset-confirm"
                  aria-labelledby="b11-reset-title"
                  aria-label="Restore appearance defaults"
                  onCancel={(event) => {
                    event.preventDefault();
                    setAppearanceResetOpen(false);
                  }}
                >
                  <h2 id="b11-reset-title">Restore appearance defaults?</h2>
                  <p>
                    Reset answer size, overlay size, background opacity and saved overlay positioning. Voice and other
                    preferences will remain unchanged.
                  </p>
                  <div className="actions">
                    <button type="button" onClick={() => setAppearanceResetOpen(false)}>
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="primary"
                      onClick={() => {
                        setAppearanceResetOpen(false);
                        void saveAppearance(
                          {
                            answerSize: defaultAppearance.answerSize,
                            overlaySize: defaultAppearance.overlaySize,
                            overlayOpacity: 85,
                          },
                          true,
                        );
                      }}
                    >
                      Restore defaults
                    </button>
                  </div>
                </dialog>
              )}
            </section>
          )}
          {category === 'behavior' && (
            <section
              className="behavior-page b09-behavior"
              aria-labelledby="answer-behavior-heading"
            >
              <header className="behavior-page-heading">
                <div>
                  <h2 id="answer-behavior-heading">AI Behavior</h2>
                  <p>Personalize how Shadow Mind understands and responds.</p>
                </div>
              </header>
              <AnswerBehavior
                preferences={answerPreferences}
                change={saveAnswerPreferences}
                disabled={!preferencesReady || preferencesSaving || behaviorResetOpen}
                compact
                extensionLayout
              />
              <div id="knowledge-heading">
                <CompanionLink page="context" label="Context & instructions" behaviorTile />
              </div>
              <div className="b09-footer">
                <p
                  className="behavior-save-status b09-feedback"
                  role={preferencesError ? 'alert' : 'status'}
                  data-state={
                    preferencesSaving
                      ? 'saving'
                      : preferencesError
                        ? 'error'
                        : !preferencesReady
                          ? 'loading'
                          : behaviorSavedVisible
                            ? 'saved'
                            : 'idle'
                  }
                  aria-live="polite"
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.75"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path
                      d={
                        preferencesSaving || (!preferencesReady && !preferencesError)
                          ? 'M20 7v5h-5M20 12a8 8 0 0 0-14-5L4 9M4 17v-5h5M4 12a8 8 0 0 0 14 5l2-2'
                          : behaviorSavedVisible && !preferencesError
                            ? 'm5 12 4 4L19 6'
                            : 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20ZM12 11v5M12 7h.01'
                      }
                    />
                  </svg>
                  <span>
                    {preferencesError
                      ? answerSettingsNotice
                      : preferencesSaving
                        ? 'Saving…'
                        : !preferencesReady
                          ? 'Loading preferences…'
                          : behaviorSavedVisible
                            ? 'Preferences saved.'
                            : 'Changes save automatically'}
                  </span>
                </p>
                {!preferencesReady && preferencesError && (
                  <button type="button" onClick={() => setPreferenceReadAttempt((n) => n + 1)}>
                    Retry preferences
                  </button>
                )}
                <button
                  className="quiet"
                  type="button"
                  disabled={!preferencesReady || preferencesSaving}
                  onClick={() => setBehaviorResetOpen(true)}
                >
                  Restore defaults
                </button>
              </div>
              {behaviorResetOpen && (
                <dialog
                  ref={behaviorResetDialog}
                  className="b09-reset-confirm"
                  aria-labelledby="b09-reset-title"
                  onCancel={(event) => {
                    event.preventDefault();
                    setBehaviorResetOpen(false);
                  }}
                >
                  <h2 id="b09-reset-title">Restore AI Behavior defaults?</h2>
                  <p>
                    Only AI Behavior preferences will be reset. Capture settings, appearance, voice
                    playback, saved AI credentials and context profiles will not be affected.
                  </p>
                  <div className="actions">
                    <button type="button" onClick={() => setBehaviorResetOpen(false)}>
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="primary"
                      disabled={preferencesSaving}
                      onClick={restoreBehaviorDefaults}
                    >
                      Restore defaults
                    </button>
                  </div>
                </dialog>
              )}
            </section>
          )}
          {category === 'data' && (
            <section className="b12-support" aria-labelledby="history-heading">
              <header className="b12-heading">
                <span className="b12-mark">
                  <SupportIcon name="shield" />
                </span>
                <div>
                  <h2 id="history-heading">Privacy</h2>
                  <p>Understand and manage your information.</p>
                </div>
              </header>
              <section className="b12-panel" aria-labelledby="b12-your-data">
                <div>
                  <h3 id="b12-your-data">Your data</h3>
                  <p className="b12-hint">
                    Manage retained information through your authorized Web Companion account.
                  </p>
                </div>
                <div className="b12-list">
                  {(
                    [
                      [
                        'Retention and deletion',
                        'Review retention policies and deletion controls.',
                        'data',
                        'Manage data and privacy',
                        'database',
                      ],
                      [
                        'Session history and exports',
                        'Review, export or delete retained sessions without starting capture.',
                        'history',
                        'Open session history',
                        'history',
                      ],
                      [
                        'Context documents',
                        'Manage documents and reusable profiles.',
                        'context',
                        'Manage context documents',
                        'folder',
                      ],
                    ] as const
                  ).map(([title, description, page, label, icon]) => (
                    <CompanionLink
                      key={page}
                      page={page}
                      label={label}
                      privacyRow={{ title, description, icon }}
                    />
                  ))}
                </div>
              </section>
              <section className="b12-panel" aria-labelledby="b12-processing">
                <h3 id="b12-processing">Privacy and processing</h3>
                <div className="b12-facts">
                  {(
                    [
                      [
                        'Authorized capture',
                        'Media collection requires explicit authorization and appropriate participant consent.',
                        'shield',
                      ],
                      [
                        'Shared sessions',
                        'People with an active invitation may see shared answers and session context. Share invitation links and QR codes only with intended participants; guests do not receive provider credentials or capture control.',
                        'shield',
                      ],
                      [
                        'AI provider processing',
                        'Authorized inputs and relevant context may be sent to your configured provider.',
                        'cpu',
                      ],
                      [
                        'Local preferences',
                        'Appearance, screenshot quality, answer behavior and voice playback preferences stay in your browser profile.',
                        'drive',
                      ],
                      [
                        'Provider credentials',
                        'Managed API credentials are encrypted in the backend store.',
                        'key',
                      ],
                    ] as const
                  ).map(([title, description, icon]) => (
                    <div className="b12-row" key={title}>
                      <SupportIcon name={icon} />
                      <div className="b12-row-copy">
                        <strong>{title}</strong>
                        <small>{description}</small>
                      </div>
                    </div>
                  ))}
                </div>
                <a
                  className="b12-row b12-link"
                  href="https://github.com/jisan-sarkar/shadow-mind/blob/dev/docs/privacy.md"
                  target="_blank"
                  rel="noreferrer noopener"
                >
                  <SupportIcon name="book" />
                  <span className="b12-row-copy">
                    <strong>Read privacy documentation</strong>
                  </span>
                  <SupportIcon name="external" />
                </a>
              </section>
              <p className="b12-note">
                <SupportIcon name="info" />
                <span>
                  Review your AI provider’s data policies before sharing sensitive information.
                  Ending a session cannot recall information already sent to a provider.
                </span>
              </p>
            </section>
          )}
          {category === 'shortcuts' && <ShortcutSettings />}
          {category === 'server' && (
            <Troubleshooting
              endpoint={SERVER_URL}
              version={chrome.runtime.getManifest().version}
              about={
                <AboutHelp
                  version={chrome.runtime.getManifest().version}
                  initiallyOpen={aboutRequested}
                />
              }
            />
          )}
        </div>
      </div>
    </main>
  );
}
