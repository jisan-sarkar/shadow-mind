import { useState } from 'react';
import type { ReactNode } from 'react';
import { PopupAskIcon, PopupAskMenu } from './PopupAskControls';
import { refinementLabels } from '@shadow-mind/shared';
import type { AskAction, LiveSnapshot } from '@shadow-mind/shared';
import type { AskRequest } from './AskComposer';

export function AnswerActions({
  card,
  request,
  disabled,
  popupStyle = false,
  compact = false,
  voice,
}: {
  card: LiveSnapshot['cards'][number];
  request: AskRequest;
  disabled?: boolean | undefined;
  popupStyle?: boolean | undefined;
  compact?: boolean | undefined;
  voice?: ReactNode;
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
  if (popupStyle) {
    const busy = disabled || pending;
    return (
      <div className="b05-answer-actions">
        <div className="b05-answer-tools">
          {card.status !== 'failed' && (
            <button
              type="button"
              aria-label="Copy answer"
              title="Copy answer"
              disabled={!card.text}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(card.text);
                  setNotice('Copied.');
                } catch {
                  setNotice('Could not copy this answer.');
                }
              }}
            >
              <PopupAskIcon name="copy" />
            </button>
          )}
          {card.status === 'streaming' && (
            <button
              type="button"
              aria-label="Stop answer"
              title="Stop generation"
              disabled={pending}
              onClick={async () => {
                setPending(true);
                try {
                  await request({ type: 'stop', answerId: card.id });
                } catch (error) {
                  setNotice(error instanceof Error ? error.message : 'Could not stop generation.');
                } finally {
                  setPending(false);
                }
              }}
            >
              <PopupAskIcon name="stop" />
            </button>
          )}
          {card.status === 'completed' && (
            <>
              {!compact && (
                <button
                  type="button"
                  aria-label="Regenerate answer"
                  title="Regenerate answer"
                  disabled={busy}
                  onClick={() => void refine('regenerate')}
                >
                  <PopupAskIcon name="refresh" />
                </button>
              )}
              <PopupAskMenu label="More answer actions" kind="answer">
                {(close) => (
                  <>
                    {compact && (
                      <button
                        type="button"
                        aria-label="Regenerate answer"
                        disabled={busy}
                        onClick={() => {
                          close();
                          void refine('regenerate');
                        }}
                      >
                        <PopupAskIcon name="refresh" /> Regenerate
                      </button>
                    )}
                    {(
                      [
                        ['shorten', 'short'],
                        ['expand', 'long'],
                        ['simplify', 'text'],
                        ['explain', 'bulb'],
                      ] as const
                    ).map(([operation, icon]) => (
                      <button
                        key={operation}
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          close();
                          void refine(operation);
                        }}
                      >
                        <PopupAskIcon name={icon} /> {refinementLabels[operation]}
                      </button>
                    ))}
                    {voice}
                  </>
                )}
              </PopupAskMenu>
            </>
          )}
        </div>
        {notice && <small role="status">{notice}</small>}
      </div>
    );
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
