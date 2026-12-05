import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { maxAttachments, maxAttachmentInstructionChars } from '@shadow-mind/shared';
import type { PopupCommand, Reply } from '../lib/messaging';
import type { SessionStatus } from '../session/session-state';

export function AnalysisTools({
  status,
  busy,
  shortcut,
  run,
  compact,
  captureControls,
  captureAnswer,
  masterControl,
}: {
  status: SessionStatus;
  busy: boolean;
  shortcut?: string | undefined;
  run: (command: PopupCommand) => Promise<Extract<Reply, { ok: true }> | undefined>;
  compact?: boolean;
  captureControls?: ReactNode;
  captureAnswer?: (() => void) | undefined;
  masterControl?: ReactNode;
}) {
  const [grant, setGrant] = useState(false);
  const [preview, setPreview] = useState<{ id: string; url: string }>();
  const [instruction, setInstruction] = useState('');
  const items = status.attachments ?? [];
  const paused = Boolean(status.controls?.paused);
  const blocked = busy || paused || status.analysisPending;
  useEffect(() => {
    if (preview && !status.attachments?.some(({ id }) => id === preview.id)) setPreview(undefined);
    if (!status.attachments?.length) setInstruction('');
  }, [preview, status.attachments]);

  async function capture(command: PopupCommand) {
    if (!status.analysisAllowed) {
      setGrant(true);
      return;
    }
    await run(command);
  }
  if (!status.mediaEnabled && !compact) return null;
  return (
    <section className="analysis-tools stack" aria-label="On-demand analysis">
      <div
        className={compact ? 'analysis-actions capture-grid' : 'analysis-actions'}
        role={compact ? 'group' : undefined}
        aria-label={compact ? 'Capture sources' : undefined}
      >
        {captureControls}
        <button
          disabled={!status.mediaEnabled || blocked || status.takingScreenshot}
          aria-label="Analyze screenshot"
          title="Analyze a screenshot"
          type="button"
          onClick={() => void capture({ type: 'analyze-visible' })}
        >
          <svg
            aria-hidden="true"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
          >
            <path d="M4 7h4l2-3h4l2 3h4v13H4z" />
            <circle cx="12" cy="13" r="3" />
          </svg>
          {compact ? 'Screenshot' : 'Analyze screenshot'}
          {!compact && shortcut && <kbd>{shortcut}</kbd>}
        </button>
        {masterControl}
      </div>
      <div className="analysis-actions secondary-inputs" hidden={!status.mediaEnabled}>
        {captureAnswer && (
          <button
            className="quiet"
            disabled={blocked || status.takingScreenshot || status.vision === 'processing'}
            type="button"
            aria-label="Analyze video frame"
            title="Analyze an approved video frame"
            onClick={captureAnswer}
          >
            Video frame
          </button>
        )}
        <button
          className={compact ? 'quiet' : undefined}
          disabled={blocked || items.length >= maxAttachments}
          type="button"
          aria-label="Attach image"
          onClick={() => void capture({ type: 'analyze-visible', attachment: true })}
        >
          Attach image
        </button>
        <button
          className="quiet"
          disabled={blocked}
          type="button"
          aria-label="Analyze selected text"
          onClick={() => void capture({ type: 'analyze-selection' })}
        >
          {compact ? 'Selected text' : 'Analyze selected text'}
        </button>
      </div>
      {grant && !status.analysisAllowed && (
        <div className="stack analysis-consent">
          <p>
            Send screenshots and selected text from approved tabs to your configured AI provider
            when you invoke an analysis.
          </p>
          <label>
            <input
              type="checkbox"
              disabled={busy}
              onChange={(event) => {
                if (!event.currentTarget.checked) return;
                void run({ type: 'allow-analysis', authorized: true }).then((reply) => {
                  if (reply?.status.analysisAllowed) setGrant(false);
                });
              }}
            />
            Everyone has consented and this session permits AI assistance.
          </label>
        </div>
      )}
      {status.analysisPending && (
        <p role="status" className="muted">
          Analyzing input…
        </p>
      )}
      {items.length > 0 && (
        <section className="attachment-tray stack" aria-label="Screenshot attachments">
          <div className="row">
            <h2>
              Attachments · {items.length}/{maxAttachments}
            </h2>
            <button
              type="button"
              className="quiet"
              disabled={busy}
              onClick={() => void run({ type: 'attachment-remove' })}
            >
              Clear all
            </button>
          </div>
          <ul className="attachment-list">
            {items.map(({ id, thumbnail }, index) => (
              <li key={id}>
                <button
                  type="button"
                  disabled={busy}
                  aria-label={`Preview screenshot ${index + 1}`}
                  onClick={() =>
                    void run({ type: 'attachment-preview', id }).then((reply) =>
                      setPreview(reply?.preview),
                    )
                  }
                >
                  <img src={thumbnail} alt="" />
                </button>
                <button
                  type="button"
                  className="quiet"
                  disabled={busy}
                  aria-label={`Remove screenshot ${index + 1}`}
                  onClick={() => void run({ type: 'attachment-remove', id })}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
          {preview && (
            <section className="stack" aria-label="Screenshot preview">
              <img
                className="screenshot-preview"
                src={preview.url}
                alt="Captured screenshot preview"
              />
              <button type="button" className="quiet" onClick={() => setPreview(undefined)}>
                Close preview
              </button>
            </section>
          )}
          <label htmlFor="attachment-instruction">Optional instruction</label>
          <textarea
            id="attachment-instruction"
            rows={2}
            disabled={blocked}
            maxLength={maxAttachmentInstructionChars}
            value={instruction}
            onChange={(event) => setInstruction(event.currentTarget.value)}
          />
          <button
            type="button"
            className="primary"
            disabled={blocked}
            onClick={() => void run({ type: 'attachment-submit', instruction })}
          >
            Send for analysis
          </button>
        </section>
      )}
    </section>
  );
}
