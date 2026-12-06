import { useId } from 'react';
import {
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

  if (compact) {
    return (
      <>
        <fieldset
          className="ask-behavior compact-behavior behavior-response-card"
          disabled={disabled}
        >
          <legend>Response preferences</legend>
          <p className="behavior-section-description">
            {extensionLayout ? 'Default behavior for new sessions.' : 'Choose your default response style and language.'}
          </p>
          <div className="behavior-preference-grid">
            {extensionLayout ? (
              <div className="behavior-field b09-mode-field">
                <span id={prefix + 'mode-label'}>Answer mode</span>
                <div className="b09-mode" role="radiogroup" aria-labelledby={prefix + 'mode-label'} aria-describedby={prefix + 'mode-help'}>
                  {([['automatic', 'Automatic'], ['on-demand', 'On-demand']] as const).map(([value, label]) => (
                    <label key={value}>
                      <input type="radio" name={prefix + 'mode'} value={value} checked={preferences.mode === value} onChange={() => change({ ...preferences, mode: value })} />
                      {label}
                    </label>
                  ))}
                </div>
                <small id={prefix + 'mode-help'}>{preferences.mode === 'automatic' ? 'Generate answers when relevant questions are detected from authorized inputs.' : 'Detect questions, but generate answers only when requested.'}</small>
              </div>
            ) : (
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
            )}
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
