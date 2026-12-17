import { useState } from 'react';
import { maxKnowledgeInstructions } from '@shadow-mind/shared';
import type { KnowledgeSource, ProfileReference } from '@shadow-mind/shared';

export function AnswerSources({
  sources,
  unavailable,
  changed,
  profile,
  open,
}: {
  sources?: KnowledgeSource[] | undefined;
  unavailable?: true | undefined;
  changed?: true | undefined;
  profile?: ProfileReference | undefined;
  open?: ((documentId: string) => void) | undefined;
}) {
  return (
    <>
      {profile && (
        <small className="answer-knowledge" dir="auto">
          Context profile · {profile.name}
        </small>
      )}
      {unavailable && (
        <p className="answer-knowledge" role="status">
          The knowledge library was unavailable for this answer.
        </p>
      )}
      {changed && (
        <p className="answer-knowledge" role="status">
          The profile or source excerpts changed since the original answer.
        </p>
      )}
      {!!sources?.length && (
        <details className="answer-knowledge">
          <summary>Sources ({sources.length})</summary>
          <ol>
            {sources.map(({ id, name, section, excerpt, documentId }) => (
              <li key={id}>
                <strong dir="auto">
                  {id} · {name} · {section}
                </strong>
                <p dir="auto">{excerpt}</p>
                {open && (
                  <button type="button" onClick={() => open(documentId)}>
                    Open document
                  </button>
                )}
              </li>
            ))}
          </ol>
        </details>
      )}
    </>
  );
}

export function SessionInstructions({
  active,
  disabled,
  save,
}: {
  active?: boolean | undefined;
  disabled?: boolean | undefined;
  save: (text: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  const update = async (text: string) => {
    setPending(true);
    try {
      await save(text);
      setNotice(text ? 'Session instructions saved.' : 'Session instructions cleared.');
      if (!text) setDraft('');
    } catch {
      setNotice('Could not update session instructions.');
    } finally {
      setPending(false);
    }
  };

  return (
    <details className="session-instructions">
      <summary>Session instructions{active ? ' · Active' : ''}</summary>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void update(draft.trim());
        }}
      >
        <label>
          Directions for this session
          <textarea
            rows={3}
            dir="auto"
            value={draft}
            maxLength={maxKnowledgeInstructions}
            onChange={({ currentTarget }) => setDraft(currentTarget.value)}
          />
        </label>
        <small>
          {draft.length} / {maxKnowledgeInstructions}
        </small>
        <div className="ask-actions">
          <button type="submit" disabled={disabled || pending || !draft.trim()}>
            Save
          </button>
          {active && (
            <button type="button" disabled={disabled || pending} onClick={() => void update('')}>
              Clear
            </button>
          )}
        </div>
        <p role="status">{notice}</p>
      </form>
    </details>
  );
}
