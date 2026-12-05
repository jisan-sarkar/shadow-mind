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
}: {
  preferences?: AnswerPreferences | undefined;
  change: (preferences: AnswerPreferences) => void;
  disabled?: boolean | undefined;
  compact?: boolean;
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
  return (
    <fieldset
      className={compact ? 'ask-behavior compact-behavior' : 'ask-behavior'}
      disabled={disabled}
    >
      <legend>{compact ? 'Response preferences' : 'AI Behavior'}</legend>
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
      {compact && (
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
          <label className="context-preference">
            <input
              type="checkbox"
              checked={intelligence.useContext}
              onChange={({ currentTarget }) =>
                changeIntelligence('useContext', currentTarget.checked)
              }
            />
            Use session conversation context
          </label>
        </>
      )}
      <details className="ask-intelligence">
        <summary>More response options</summary>
        <div className="ask-behavior">
          {!compact && (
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
          )}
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
          {!compact && (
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
          )}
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
          )
            .filter(([key]) => !compact || key !== 'useContext')
            .map(([key, label]) => (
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
