import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { maxAttachments, maxAttachmentInstructionChars } from '@shadow-mind/shared';
import type { PopupCommand, Reply } from '../lib/messaging';
import type { SessionStatus } from '../session/session-state';
import { ConnectedIcon } from './ConnectedPopup';

export function AnalysisTools({
  status,
  busy,
  shortcut,
  run,
  compact,
  captureControls,
  captureAnswer,
  masterControl,
  afterCapture,
  readingArea,
  authorizationRequest = 0,
  composerInputs = false,
}: {
  status: SessionStatus;
  busy: boolean;
  shortcut?: string | undefined;
  run: (command: PopupCommand) => Promise<Extract<Reply, { ok: true }> | undefined>;
  compact?: boolean;
  captureControls?: ReactNode;
  captureAnswer?: (() => void) | undefined;
  masterControl?: ReactNode;
  afterCapture?: ReactNode;
  readingArea?: ReactNode;
  authorizationRequest?: number;
  composerInputs?: boolean;
}) {
  const [grant, setGrant] = useState(false);
  const [pendingScreenshot, setPendingScreenshot] = useState<Extract<PopupCommand, { type: 'analyze-visible' }>>();
  const grantCheckbox = useRef<HTMLInputElement>(null);
  const handledAuthorization = useRef(0);
  const [preview, setPreview] = useState<{ id: string; url: string }>();
  const [instruction, setInstruction] = useState('');
  const items = status.attachments ?? [];
  const paused = Boolean(status.controls?.paused);
  const blocked = busy || paused || status.analysisPending;
  useEffect(() => {
    setGrant(false);
    setPendingScreenshot(undefined);
    setPreview(undefined);
    setInstruction('');
    handledAuthorization.current = authorizationRequest;
    // Reset local permission UI whenever the underlying session changes.
  }, [status.session]);
  useEffect(() => {
    if (authorizationRequest === handledAuthorization.current) return;
    handledAuthorization.current = authorizationRequest;
    if (!status.analysisAllowed && status.phase === 'ready' && !paused) setGrant(true);
  }, [authorizationRequest, status.analysisAllowed, status.phase, paused]);
  useEffect(() => {
    if (grant && !status.analysisAllowed) grantCheckbox.current?.focus({ preventScroll: true });
  }, [grant, status.analysisAllowed]);
  useEffect(() => {
    if (preview && !status.attachments?.some(({ id }) => id === preview.id)) setPreview(undefined);
    if (!status.attachments?.length) setInstruction('');
  }, [preview, status.attachments]);

  async function capture(command: PopupCommand) {
    if (!status.analysisAllowed) {
      if (command.type === 'analyze-visible' && !command.attachment) {
        const inspected = await run({ type: 'inspect-overlay' });
        if (!inspected?.meeting || !inspected.status.session) return;
        setPendingScreenshot({ ...command, meeting: inspected.meeting, session: inspected.status.session });
      }
      setGrant(true);
      return;
    }
    await run(command);
  }
  if (!status.mediaEnabled && !compact) return null;
  return (
    <section
      className={'analysis-tools stack' + (readingArea ? ' b04-analysis-workspace' : '')}
      aria-label={readingArea ? 'Connected workspace' : 'On-demand analysis'}
    >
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
          <ConnectedIcon name="screenshot" />
          {compact ? 'Screenshot' : 'Analyze screenshot'}
          {!compact && shortcut && <kbd>{shortcut}</kbd>}
        </button>
        {masterControl}
      </div>
      {afterCapture}
      {readingArea}
      <div className="analysis-actions secondary-inputs" hidden={!status.mediaEnabled || composerInputs}>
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
        <section
          className="stack analysis-consent b06-modal-auth"
          aria-label="On-demand analysis authorization"
        >
          <div className="b06-auth-icon">
            <ConnectedIcon name="screenshot" />
          </div>
          <h3>Authorize on-demand analysis</h3>
          <p>
            Share screenshots or explicitly selected text from the active eligible tab with the configured AI
            provider only when you invoke analysis.
          </p>
          <small>One-time actions · Permission is limited to the current session.</small>
          {pendingScreenshot?.meeting && <p>Screenshot source: {new URL(pendingScreenshot.meeting.url).hostname}. Confirm to analyze this tab now.</p>}
          <label className="consent-check">
            <input
              type="checkbox"
              ref={grantCheckbox}
              disabled={busy || paused || !status.session}
              onChange={(event) => {
                if (!event.currentTarget.checked) return;
                void run({
                  type: 'allow-analysis',
                  authorized: true,
                  session: status.session,
                }).then(async (reply) => {
                  if (reply?.status.analysisAllowed) {
                    setGrant(false);
                    const requested = pendingScreenshot;
                    setPendingScreenshot(undefined);
                    if (requested) await run(requested);
                  } else if (event.target.isConnected) event.target.checked = false;
                });
              }}
            />
            Everyone has consented and this session permits AI assistance.
          </label>
          <button type="button" className="quiet" disabled={busy} onClick={() => { setGrant(false); setPendingScreenshot(undefined); }}>
            Cancel
          </button>
        </section>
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
