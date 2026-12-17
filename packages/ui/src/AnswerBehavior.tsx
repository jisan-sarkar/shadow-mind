import { useId } from 'react';
import {
  answerPreferencesSchema,
  defaultAnswerPreferences,
  defaultIntelligenceSettings,
  speechLanguages,
} from '@shadow-mind/shared';
import type { AnswerPreferences, IntelligenceSettings } from '@shadow-mind/shared';

export function AnswerBehavior({
  preferences = defaultAnswerPreferences,
  change,
  disabled,
  compact = false,
  extensionLayout = false,
}: {
  preferences?: AnswerPreferences | undefined;
  change: (preferences: AnswerPreferences) => void;
  disabled?: boolean | undefined;
  compact?: boolean;
  extensionLayout?: boolean;
}) {
  const prefix = useId();
  const intelligence = preferences.intelligence ?? defaultIntelligenceSettings;
  function changeIntelligence<K extends keyof IntelligenceSettings>(
    key: K,
    value: IntelligenceSettings[K],
  ) {
    change({ ...preferences, intelligence: { ...intelligence, [key]: value } });
  }
  const hints = Object.entries(speechLanguages).map(([code, name]) => (
    <option key={code} value={code}>
      {name}
    </option>
  ));
  const toneField = (
    <>
      <label htmlFor={prefix + 'tone'}>Response tone</label>
      <select
        id={prefix + 'tone'}
        value={preferences.tone}
        onChange={({ currentTarget }) =>
          change({ ...preferences, tone: currentTarget.value as AnswerPreferences['tone'] })
        }
      >
        <option value="professional">Professional</option>
        <option value="conversational">Conversational</option>
        <option value="technical">Technical</option>
        <option value="simple">Simple</option>
      </select>
    </>
  );

  if (compact && extensionLayout) {
    const toggle = (
      key:
        | 'useContext'
        | 'suppressDuplicates'
        | 'formatAnswers'
        | 'includeVoiceContext'
        | 'ignoreOwnSpeech',
      title: string,
      help: string,
    ) => (
      <label className="b09-toggle">
        <span className="b09-toggle-copy">
          <strong>{title}</strong>
          <small id={prefix + key + '-help'}>{help}</small>
        </span>
        <input
          type="checkbox"
          role="switch"
          aria-label={title}
          aria-describedby={prefix + key + '-help'}
          checked={intelligence[key]}
          disabled={key === 'ignoreOwnSpeech' && !intelligence.includeVoiceContext}
          onChange={({ currentTarget }) => changeIntelligence(key, currentTarget.checked)}
        />
        <span className="b09-switch" aria-hidden="true" />
      </label>
    );
    const textField = (
      key: 'language' | 'programmingLanguage',
      label: string,
      placeholder: string,
      help: string,
    ) => (
      <div className="behavior-field">
        <label htmlFor={prefix + key}>{label}</label>
        <input
          id={prefix + key}
          type="text"
          maxLength={30}
          defaultValue={preferences[key]}
          key={preferences[key]}
          placeholder={placeholder}
          aria-describedby={prefix + key + '-help'}
          onBlur={({ currentTarget }) => {
            const value = currentTarget.value.trim();
            if (value === preferences[key]) {
              currentTarget.value = value;
              return;
            }
            const next = { ...preferences, [key]: value };
            if (!answerPreferencesSchema.safeParse(next).success) {
              currentTarget.value = preferences[key];
              return;
            }
            change(next);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              event.currentTarget.blur();
            }
          }}
        />
        <small id={prefix + key + '-help'}>{help}</small>
      </div>
    );
    const languageField = (
      key: 'transcriptionLanguage' | 'detectionLanguage',
      title: string,
      help: string,
    ) => (
      <div className="behavior-field">
        <label htmlFor={prefix + key}>{title}</label>
        <select
          id={prefix + key}
          value={intelligence[key]}
          aria-describedby={prefix + key + '-help'}
          onChange={({ currentTarget }) =>
            changeIntelligence(key, currentTarget.value as IntelligenceSettings[typeof key])
          }
        >
          {hints}
        </select>
        <small id={prefix + key + '-help'}>{help}</small>
      </div>
    );
    return (
      <>
        <section
          className="behavior-response-card b09-response"
          aria-labelledby={prefix + 'response'}
        >
          <div className="b09-head">
            <h3 id={prefix + 'response'}>Response preferences</h3>
            <p>Default behavior for new sessions.</p>
          </div>
          <fieldset disabled={disabled}>
            <div className="behavior-field b09-mode-field">
              <span id={prefix + 'mode-label'}>Answer mode</span>
              <div
                className="b09-mode"
                role="radiogroup"
                aria-labelledby={prefix + 'mode-label'}
                aria-describedby={prefix + 'mode-help'}
              >
                {(
                  [
                    ['automatic', 'Automatic'],
                    ['on-demand', 'On-demand'],
                  ] as const
                ).map(([value, label]) => (
                  <label key={value}>
                    <input
                      type="radio"
                      name={prefix + 'mode'}
                      value={value}
                      checked={preferences.mode === value}
                      onChange={() => change({ ...preferences, mode: value })}
                    />
                    {label}
                  </label>
                ))}
              </div>
              <small id={prefix + 'mode-help'}>
                {preferences.mode === 'automatic'
                  ? 'Generate answers when relevant questions are detected from authorized inputs.'
                  : 'Detect questions, but generate answers only when requested.'}
              </small>
            </div>
            <div className="behavior-preference-grid">
              <div className="behavior-field">
                <label htmlFor={prefix + 'length'}>Response length</label>
                <select
                  id={prefix + 'length'}
                  value={preferences.length}
                  onChange={({ currentTarget }) =>
                    change({
                      ...preferences,
                      length: currentTarget.value as AnswerPreferences['length'],
                    })
                  }
                >
                  <option value="concise">Concise</option>
                  <option value="balanced">Balanced</option>
                  <option value="detailed">Detailed</option>
                </select>
              </div>
              <div className="behavior-field">{toneField}</div>
              {textField(
                'language',
                'Answer language',
                'Automatic',
                'Language of the generated answer.',
              )}
              {languageField(
                'transcriptionLanguage',
                'Transcription language',
                'Language spoken in the captured tab audio.',
              )}
            </div>
            <div className="b09-line" />
            {toggle(
              'useContext',
              'Use current session context',
              'Use the ongoing conversation to improve answer relevance.',
            )}
          </fieldset>
        </section>
        <details className="behavior-advanced-card b09-advanced">
          <summary>
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              aria-hidden="true"
            >
              <path d="M4 7h16M4 17h16M8 4v6M16 14v6" />
            </svg>
            <span>
              <strong>Advanced settings</strong>
              <small>Question detection, formatting and voice context</small>
            </span>
            <svg
              className="b09-chevron"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              aria-hidden="true"
            >
              <path d="m6 9 6 6 6-6" />
            </svg>
          </summary>
          <fieldset className="b09-advanced-body" disabled={disabled}>
            <div className="b09-group">
              <h4>Question detection</h4>
              <div className="behavior-preference-grid">
                <div className="behavior-field">
                  <label htmlFor={prefix + 'sensitivity'}>Detection sensitivity</label>
                  <select
                    id={prefix + 'sensitivity'}
                    value={intelligence.sensitivity}
                    aria-describedby={prefix + 'sensitivity-help'}
                    onChange={({ currentTarget }) =>
                      changeIntelligence(
                        'sensitivity',
                        currentTarget.value as IntelligenceSettings['sensitivity'],
                      )
                    }
                  >
                    <option value="conservative">Conservative</option>
                    <option value="balanced">Balanced</option>
                    <option value="responsive">Responsive</option>
                  </select>
                  <small id={prefix + 'sensitivity-help'}>
                    {
                      {
                        conservative:
                          'Prioritize clearer questions and reduce unnecessary detections.',
                        balanced: 'Balance question detection and unnecessary responses.',
                        responsive:
                          'Detect more potential questions, including less explicit ones.',
                      }[intelligence.sensitivity]
                    }
                  </small>
                </div>
                {languageField(
                  'detectionLanguage',
                  'Question detection language',
                  'Language of questions to detect in the conversation.',
                )}
              </div>
              {toggle(
                'suppressDuplicates',
                'Prevent duplicate automatic answers',
                'Reduce repeated automatic answers.',
              )}
            </div>
            <div className="b09-line" />
            <div className="b09-group">
              <h4>Answer formatting</h4>
              {textField(
                'programmingLanguage',
                'Preferred programming language',
                'Any',
                'Preference for code examples and technical answers.',
              )}
              {toggle(
                'formatAnswers',
                'Adaptive answer formatting',
                'Adapt answer structure to the question.',
              )}
            </div>
            <div className="b09-line" />
            <div className="b09-group">
              <h4>Voice question context</h4>
              {toggle(
                'includeVoiceContext',
                'Include my recorded questions',
                'Add transcribed voice questions to session context.',
              )}
              {toggle(
                'ignoreOwnSpeech',
                'Exclude from automatic context',
                intelligence.includeVoiceContext
                  ? 'Exclude your recorded questions from automatic answer context.'
                  : 'Available when recorded questions are included.',
              )}
            </div>
          </fieldset>
        </details>
      </>
    );
  }

  if (compact) {
    return (
      <>
        <fieldset
          className="ask-behavior compact-behavior behavior-response-card"
          disabled={disabled}
        >
          <legend>Response preferences</legend>
          <p className="behavior-section-description">
            Choose your default response style and language.
          </p>
          <div className="behavior-preference-grid">
            <div className="behavior-field">
              <label htmlFor={prefix + 'mode'}>Answer mode</label>
              <select
                id={prefix + 'mode'}
                value={preferences.mode}
                onChange={({ currentTarget }) =>
                  change({ ...preferences, mode: currentTarget.value as AnswerPreferences['mode'] })
                }
              >
                <option value="automatic">Automatic</option>
                <option value="on-demand">On-demand</option>
              </select>
            </div>
            <div className="behavior-field">
              <label htmlFor={prefix + 'length'}>Response length</label>
              <select
                id={prefix + 'length'}
                value={preferences.length}
                onChange={({ currentTarget }) =>
                  change({
                    ...preferences,
                    length: currentTarget.value as AnswerPreferences['length'],
                  })
                }
              >
                <option value="concise">Concise</option>
                <option value="balanced">Balanced</option>
                <option value="detailed">Detailed</option>
              </select>
            </div>
            <div className="behavior-field">
              <label htmlFor={prefix + 'tone'}>Response tone</label>
              <select
                id={prefix + 'tone'}
                value={preferences.tone}
                onChange={({ currentTarget }) =>
                  change({ ...preferences, tone: currentTarget.value as AnswerPreferences['tone'] })
                }
              >
                <option value="professional">Professional</option>
                <option value="conversational">Conversational</option>
                <option value="technical">Technical</option>
                <option value="simple">Simple</option>
              </select>
            </div>
            <div className="behavior-field">
              <label htmlFor={prefix + 'language'}>Answer language</label>
              <input
                id={prefix + 'language'}
                maxLength={30}
                defaultValue={preferences.language}
                key={preferences.language}
                placeholder="Automatic"
                onBlur={({ currentTarget }) =>
                  change({ ...preferences, language: currentTarget.value })
                }
              />
            </div>
            <div className="behavior-field">
              <label htmlFor={prefix + 'transcription'}>Transcription language</label>
              <select
                id={prefix + 'transcription'}
                value={intelligence.transcriptionLanguage}
                onChange={({ currentTarget }) =>
                  changeIntelligence(
                    'transcriptionLanguage',
                    currentTarget.value as IntelligenceSettings['transcriptionLanguage'],
                  )
                }
              >
                {hints}
              </select>
            </div>
          </div>

          <div className="behavior-context">
            <label htmlFor={prefix + 'context'} className="behavior-context-label">
              <input
                id={prefix + 'context'}
                type="checkbox"
                checked={intelligence.useContext}
                onChange={({ currentTarget }) =>
                  changeIntelligence('useContext', currentTarget.checked)
                }
              />
              <span>Use current session context</span>
            </label>
            <p>Make answers more relevant using the conversation in this session.</p>
          </div>
        </fieldset>

        <details className="behavior-advanced-card">
          <summary>
            <span className="behavior-advanced-summary">
              <strong>Advanced settings</strong>
              <span>Fine-tune detection, formatting and response behavior.</span>
            </span>
          </summary>
          <fieldset className="behavior-advanced-content" disabled={disabled}>
            <div className="behavior-advanced-fields">
              <div className="behavior-field">
                <label htmlFor={prefix + 'programming'}>Programming language</label>
                <input
                  id={prefix + 'programming'}
                  maxLength={30}
                  defaultValue={preferences.programmingLanguage}
                  key={preferences.programmingLanguage}
                  placeholder="Any"
                  onBlur={({ currentTarget }) =>
                    change({ ...preferences, programmingLanguage: currentTarget.value })
                  }
                />
              </div>
              <div className="behavior-field">
                <label htmlFor={prefix + 'sensitivity'}>Question sensitivity</label>
                <select
                  id={prefix + 'sensitivity'}
                  value={intelligence.sensitivity}
                  onChange={({ currentTarget }) =>
                    changeIntelligence(
                      'sensitivity',
                      currentTarget.value as IntelligenceSettings['sensitivity'],
                    )
                  }
                >
                  <option value="conservative">Conservative</option>
                  <option value="balanced">Balanced</option>
                  <option value="responsive">Responsive</option>
                </select>
              </div>
              <div className="behavior-field">
                <label htmlFor={prefix + 'detection'}>Question detection language</label>
                <select
                  id={prefix + 'detection'}
                  value={intelligence.detectionLanguage}
                  onChange={({ currentTarget }) =>
                    changeIntelligence(
                      'detectionLanguage',
                      currentTarget.value as IntelligenceSettings['detectionLanguage'],
                    )
                  }
                >
                  {hints}
                </select>
              </div>
            </div>
            <div className="behavior-advanced-toggles">
              {(
                [
                  ['suppressDuplicates', 'Prevent duplicate automatic answers'],
                  ['formatAnswers', 'Adapt the answer structure to the question'],
                  ['includeVoiceContext', 'Include my recorded voice questions in this session'],
                  ['ignoreOwnSpeech', 'Exclude my recorded voice questions from automatic context'],
                ] as const
              ).map(([key, label]) => (
                <label key={key}>
                  <input
                    type="checkbox"
                    checked={intelligence[key]}
                    disabled={key === 'ignoreOwnSpeech' && !intelligence.includeVoiceContext}
                    onChange={({ currentTarget }) => changeIntelligence(key, currentTarget.checked)}
                  />
                  {label}
                </label>
              ))}
            </div>
          </fieldset>
        </details>
      </>
    );
  }

  return (
    <fieldset className="ask-behavior" disabled={disabled}>
      <legend>AI Behavior</legend>
      <label htmlFor={prefix + 'mode'}>Default answer mode</label>
      <select
        id={prefix + 'mode'}
        value={preferences.mode}
        onChange={({ currentTarget }) =>
          change({ ...preferences, mode: currentTarget.value as AnswerPreferences['mode'] })
        }
      >
        <option value="automatic">Automatic</option>
        <option value="on-demand">On-demand</option>
      </select>
      <label htmlFor={prefix + 'length'}>Response length</label>
      <select
        id={prefix + 'length'}
        value={preferences.length}
        onChange={({ currentTarget }) =>
          change({ ...preferences, length: currentTarget.value as AnswerPreferences['length'] })
        }
      >
        <option value="concise">Concise</option>
        <option value="balanced">Balanced</option>
        <option value="detailed">Detailed</option>
      </select>
      <label htmlFor={prefix + 'language'}>Answer language</label>
      <input
        id={prefix + 'language'}
        maxLength={30}
        defaultValue={preferences.language}
        key={preferences.language}
        placeholder="Automatic"
        onBlur={({ currentTarget }) => change({ ...preferences, language: currentTarget.value })}
      />
      <details className="ask-intelligence">
        <summary>More response options</summary>
        <div className="ask-behavior">
          {toneField}
          <label htmlFor={prefix + 'programming'}>Programming language</label>
          <input
            id={prefix + 'programming'}
            maxLength={30}
            defaultValue={preferences.programmingLanguage}
            key={preferences.programmingLanguage}
            placeholder="Any"
            onBlur={({ currentTarget }) =>
              change({ ...preferences, programmingLanguage: currentTarget.value })
            }
          />
        </div>
      </details>
      <details className="ask-intelligence">
        <summary>Advanced answer behavior</summary>
        <fieldset>
          <label>
            Question sensitivity
            <select
              value={intelligence.sensitivity}
              onChange={({ currentTarget }) =>
                changeIntelligence(
                  'sensitivity',
                  currentTarget.value as IntelligenceSettings['sensitivity'],
                )
              }
            >
              <option value="conservative">Conservative</option>
              <option value="balanced">Balanced</option>
              <option value="responsive">Responsive</option>
            </select>
          </label>
          <label>
            Transcription language
            <select
              value={intelligence.transcriptionLanguage}
              onChange={({ currentTarget }) =>
                changeIntelligence(
                  'transcriptionLanguage',
                  currentTarget.value as IntelligenceSettings['transcriptionLanguage'],
                )
              }
            >
              {hints}
            </select>
          </label>
          <label>
            Question detection language
            <select
              value={intelligence.detectionLanguage}
              onChange={({ currentTarget }) =>
                changeIntelligence(
                  'detectionLanguage',
                  currentTarget.value as IntelligenceSettings['detectionLanguage'],
                )
              }
            >
              {hints}
            </select>
          </label>
          {(
            [
              ['suppressDuplicates', 'Prevent duplicate automatic answers'],
              ['useContext', 'Use session conversation context'],
              ['formatAnswers', 'Adapt the answer structure to the question'],
              ['includeVoiceContext', 'Include my recorded voice questions in this session'],
              ['ignoreOwnSpeech', 'Exclude my recorded voice questions from automatic context'],
            ] as const
          ).map(([key, label]) => (
            <label key={key}>
              <input
                type="checkbox"
                checked={intelligence[key]}
                disabled={key === 'ignoreOwnSpeech' && !intelligence.includeVoiceContext}
                onChange={({ currentTarget }) => changeIntelligence(key, currentTarget.checked)}
              />
              {label}
            </label>
          ))}
        </fieldset>
      </details>
    </fieldset>
  );
}
