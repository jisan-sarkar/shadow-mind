import { useState } from 'react';
import {
  answerPreferencesSchema,
  defaultAnswerPreferences,
  maxKnowledgeInstructions,
  speechLanguages,
} from '@shadow-mind/shared';
import type { AnswerPreferences } from '@shadow-mind/shared';

export function SessionAnswerPreferences({
  preferences = defaultAnswerPreferences,
  instructions,
  instructionsActive = false,
  disabled,
  savePreferences,
  saveInstructions,
  onApplied,
}: {
  preferences?: AnswerPreferences | undefined;
  instructions: string;
  instructionsActive?: boolean | undefined;
  disabled?: boolean | undefined;
  savePreferences: (value: AnswerPreferences) => Promise<unknown>;
  saveInstructions: (value: string) => Promise<unknown>;
  onApplied: () => void;
}) {
  const [length, setLength] = useState(preferences.length);
  const [language, setLanguage] = useState(preferences.language);
  const [tone, setTone] = useState(preferences.tone);
  const [draft, setDraft] = useState(instructions);
  const [clearRequested, setClearRequested] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const languages = [...new Set(['', ...Object.values(speechLanguages), language])]
    .filter((value) => value.length <= 30 || value === language);
  async function apply() {
    if (disabled || busy) return;
    const next = answerPreferencesSchema.safeParse({ ...preferences, length, language, tone });
    if (!next.success) {
      setNotice('Enter valid answer preferences.');
      return;
    }
    setBusy(true);
    setNotice('');
    try {
      if (length !== preferences.length || language !== preferences.language || tone !== preferences.tone) {
        if (await savePreferences(next.data) === false) throw new Error('Could not apply answer preferences.');
      }
      if (clearRequested || (draft.trim() && draft !== instructions)) {
        if (await saveInstructions(clearRequested ? '' : draft.trim()) === false) throw new Error('Could not apply session instructions.');
      }
      onApplied();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not apply preferences. Review and retry.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="sm-session-preferences" onSubmit={(event) => { event.preventDefault(); void apply(); }}>
      <fieldset disabled={disabled || busy}>
        <label className="sm-preference-row">
          <span>Answer length</span>
          <select value={length} onChange={(event) => setLength(event.currentTarget.value as AnswerPreferences['length'])}>
            <option value="concise">Concise</option>
            <option value="balanced">Balanced</option>
            <option value="detailed">Detailed</option>
          </select>
        </label>
        <label className="sm-preference-row">
          <span>Language</span>
          <select value={language} onChange={(event) => setLanguage(event.currentTarget.value)}>
            {languages.map((value) => <option key={value} value={value}>{value || 'Automatic'}</option>)}
          </select>
        </label>
        <label className="sm-preference-row">
          <span>Tone</span>
          <select value={tone} onChange={(event) => setTone(event.currentTarget.value as AnswerPreferences['tone'])}>
            <option value="professional">Professional</option>
            <option value="conversational">Conversational</option>
            <option value="technical">Technical</option>
            <option value="simple">Simple</option>
          </select>
        </label>
        <label className="sm-preference-instructions">
          Session instructions
          <textarea rows={4} maxLength={maxKnowledgeInstructions} value={draft}
            placeholder="Add custom instructions…" onChange={(event) => { setDraft(event.currentTarget.value); setClearRequested(false); }} />
        </label>
        {instructionsActive && !instructions && !clearRequested && <small role="status">Session instructions are active. Enter new instructions to replace them, or clear them explicitly.</small>}
        {instructionsActive && <button type="button" onClick={() => { setDraft(''); setClearRequested(true); }}>
          {clearRequested ? 'Instructions will be cleared on Apply' : 'Clear session instructions'}
        </button>}
        <button type="submit" className="primary">{busy ? 'Applying…' : 'Apply preferences'}</button>
      </fieldset>
      {notice && <p role="alert">{notice}</p>}
    </form>
  );
}
