import { useState } from 'react';
import { refinementLabels } from '@shadow-mind/shared';
import type { AskAction, LiveSnapshot } from '@shadow-mind/shared';
import type { AskRequest } from './AskComposer';

export function AnswerActions({
  card,
  request,
  disabled,
}: {
  card: LiveSnapshot['cards'][number];
  request: AskRequest;
  disabled?: boolean | undefined;
}) {
  const [notice, setNotice] = useState('');
  const [pending, setPending] = useState(false);
  async function refine(operation: Extract<AskAction, { type: 'refine' }>['operation']) {
    setPending(true);
    setNotice('');
    try {
      await request({ type: 'refine', operation, answerId: card.id, authorizedUse: true });
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not refine the answer.');
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="ask-answer-actions">
      {card.text && (
        <button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(card.text);
              setNotice('Copied.');
            } catch {
              setNotice('Could not copy this answer.');
            }
          }}
        >
          Copy
        </button>
      )}
      {card.status === 'completed' && (
        <>
          <button
            type="button"
            disabled={disabled || pending}
            onClick={() => void refine('regenerate')}
          >
            Regenerate
          </button>
          <details>
            <summary>{pending ? 'Refining…' : 'Refine'}</summary>
            <div className="ask-bar">
              {Object.entries(refinementLabels)
                .filter(([operation]) => operation !== 'regenerate')
                .map(([operation, label]) => (
                  <button
                    key={operation}
                    type="button"
                    disabled={disabled || pending}
                    onClick={() => void refine(operation as keyof typeof refinementLabels)}
                  >
                    {label}
                  </button>
                ))}
            </div>
          </details>
        </>
      )}
      {notice && <small role="status">{notice}</small>}
    </div>
  );
}
