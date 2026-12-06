import { useEffect, useId, useRef, useState } from 'react';
import type { RefObject } from 'react';
import {
  LIMITS,
  defaultAnswerPreferences,
  maxAskText,
  maxAttachments,
  maxDocuments,
  maxVoiceSeconds,
} from '@shadow-mind/shared';
import type { AnswerPreferences, AskAction, Conversation, LiveSnapshot } from '@shadow-mind/shared';
import {
  documentAccept,
  encodeDocument,
  encodeImage,
  imageAccept,
  isImage,
  validateFile,
} from './files';
import { recordQuestion } from './voice';
import { PopupAskIcon, PopupAskMenu } from './PopupAskControls';

export type AskRequest = (action: AskAction) => Promise<{ analysisId?: string; text?: string }>;

export function AnswerMode({
  preferences = defaultAnswerPreferences,
  change,
  request,
  disabled,
  conversation,
  workspaceStyle = false,
}: {
  preferences?: AnswerPreferences | undefined;
  change: (preferences: AnswerPreferences) => Promise<unknown>;
  request: AskRequest;
  disabled?: boolean | undefined;
  conversation?: Conversation | undefined;
  workspaceStyle?: boolean;
}) {
  const [notice, setNotice] = useState('');
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  async function run(action: () => Promise<unknown>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setNotice('');
    try {
      await action();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not update answer mode.');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <div className="ask-mode">
      <label>
        {workspaceStyle ? <span className="sr-only">Answer mode</span> : 'Answer mode '}
        <select
          value={preferences.mode}
          disabled={disabled || busy}
          onChange={(event) => {
            const mode = event.currentTarget.value === 'on-demand' ? 'on-demand' : 'automatic';
            void run(() => change({ ...preferences, mode }));
          }}
        >
          <option value="automatic">{workspaceStyle ? 'Automatic answers' : 'Automatic'}</option>
          <option value="on-demand">{workspaceStyle ? 'On-demand answers' : 'On-demand'}</option>
        </select>
      </label>
      {preferences.mode === 'on-demand' && (
        <button
          type="button"
          disabled={disabled || busy}
          onClick={() => void run(() => request({ type: 'generate', authorizedUse: true }))}
        >
          Generate Answer
        </button>
      )}
      {preferences.mode === 'on-demand' && conversation?.candidate && (
        <p dir="auto" className="question-preview">
          <strong>Latest question</strong> {conversation.candidate.text}
        </p>
      )}
      {conversation?.waiting && !conversation.candidate && (
        <small role="status">Waiting for question completion…</small>
      )}
      {notice && <small role="status">{notice}</small>}
    </div>
  );
}

export function AskComposer({
  request,
  live,
  disabled,
  screenshot,
  selectText,
  analyzeSelection,
  externalImages = 0,
  capturedImages,
  previewCapturedImage,
  removeCapturedImage,
  selection,
  clearSelection,
  initialDraft = '',
  saveDraft,
  focusSignal,
  compact,
  popupStyle = false,
  analyzeFrame,
  retryQuestion,
  consentValue,
  onConsentChange,
  onRequestConsent,
  onReviewPermissions,
  imagePickerRef,
  onSessionContext,
  onAnswerPreferences,
}: {
  request: AskRequest;
  live: LiveSnapshot | null;
  disabled?: boolean | undefined;
  screenshot?: (() => Promise<unknown>) | undefined;
  selectText?: (() => Promise<unknown>) | undefined;
  analyzeSelection?: (() => Promise<unknown>) | undefined;
  externalImages?: number | undefined;
  capturedImages?: { id: string }[] | undefined;
  previewCapturedImage?: ((id: string) => Promise<string>) | undefined;
  removeCapturedImage?: ((id: string) => Promise<unknown>) | undefined;
  selection?: string | undefined;
  clearSelection?: (() => Promise<unknown>) | undefined;
  initialDraft?: string | undefined;
  saveDraft?: ((text: string) => void) | undefined;
  focusSignal?: number | undefined;
  compact?: boolean | undefined;
  popupStyle?: boolean | undefined;
  analyzeFrame?: (() => Promise<unknown>) | undefined;
  retryQuestion?: { text: string } | undefined;
  consentValue?: boolean | undefined;
  onConsentChange?: ((authorized: boolean) => void) | undefined;
  onRequestConsent?: (() => void) | undefined;
  onReviewPermissions?: (() => void) | undefined;
  imagePickerRef?: RefObject<HTMLInputElement | null> | undefined;
  onSessionContext?: (() => void) | undefined;
  onAnswerPreferences?: (() => void) | undefined;
}) {
  const [draft, setDraft] = useState(initialDraft);
  const [files, setFiles] = useState<File[]>([]);
  const [preview, setPreview] = useState<{
    name: string;
    url?: string;
    text?: string;
    capturedId?: string;
  }>();
  const [localConsent, setLocalConsent] = useState(false);
  const consent = consentValue ?? localConsent;
  const setConsent = (value: boolean) => {
    setLocalConsent(value);
    onConsentChange?.(value);
  };
  const [voiceReview, setVoiceReview] = useState<string>();
  const consentControl = useRef<HTMLInputElement>(null);
  const handledRetry = useRef<{ text: string } | undefined>(undefined);
  const permission = useRef(consent);
  permission.current = consent;
  const disabledNow = useRef(disabled);
  disabledNow.current = disabled;
  const [submitted, setSubmitted] = useState<string>();
  const [pending, setPending] = useState(false);
  const [recording, setRecording] = useState<'permission' | 'recording' | 'transcribing'>();
  const [started, setStarted] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [notice, setNotice] = useState('');
  const stopVoice = useRef<(() => void) | undefined>(undefined);
  const voice = useRef<AbortController | undefined>(undefined);
  const operation = useRef(false);
  const draftValue = useRef(initialDraft);
  const picker = useRef<HTMLInputElement>(null);
  const previewTrigger = useRef<HTMLButtonElement | null>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const heading = useId();
  const active =
    live?.cards.find(
      ({ status, source }) =>
        status === 'streaming' && (source === 'ask' || source === 'on-demand'),
    ) ?? live?.cards.find(({ status }) => status === 'streaming');
  const submittedCard = live?.cards.find(({ id }) => id === submitted);
  const hasInput = Boolean(draft.trim() || files.length || externalImages || selection);
  const imageCount = files.filter(isImage).length + externalImages;
  const blocked = Boolean(disabled || pending || recording || submitted || (popupStyle && active));
  useEffect(() => {
    if (focusSignal) textarea.current?.focus();
  }, [focusSignal]);
  useEffect(() => {
    if (!retryQuestion || handledRetry.current === retryQuestion || blocked) return;
    handledRetry.current = retryQuestion;
    if (!draftValue.current.trim() || draftValue.current === retryQuestion.text) {
      draftValue.current = retryQuestion.text;
      setDraft(retryQuestion.text);
      saveDraft?.(retryQuestion.text);
      setNotice('Review the question and reattach any original material before sending.');
    } else {
      setNotice(
        'Your existing draft is preserved. Clear it before restoring a different question.',
      );
    }
    textarea.current?.focus();
  }, [retryQuestion, blocked, saveDraft]);
  useEffect(() => {
    if (popupStyle && voiceReview !== undefined && !recording) textarea.current?.focus();
  }, [popupStyle, voiceReview, recording]);
  useEffect(() => {
    if (preview?.capturedId && !capturedImages?.some(({ id }) => id === preview.capturedId))
      setPreview(undefined);
  }, [capturedImages, preview]);
  useEffect(() => {
    if (!consent) voice.current?.abort();
  }, [consent]);
  useEffect(
    () => () => {
      permission.current = false;
      voice.current?.abort();
    },
    [],
  );
  useEffect(() => {
    if (disabled) voice.current?.abort();
  }, [disabled]);
  useEffect(() => {
    if (!started) return;
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 250);
    return () => clearInterval(timer);
  }, [started]);
  useEffect(() => {
    if (!submittedCard || submittedCard.status === 'streaming') return;
    if (submittedCard.status === 'completed') {
      setDraft('');
      draftValue.current = '';
      saveDraft?.('');
      setFiles([]);
      setPreview(undefined);
      setVoiceReview(undefined);
    } else {
      setNotice(
        submittedCard.status === 'cancelled'
          ? 'Generation stopped. Your draft is available.'
          : 'Generation did not complete. Your draft is available to retry.',
      );
    }
    setSubmitted(undefined);
  }, [submittedCard, saveDraft]);

  function closePreview() {
    setPreview(undefined);
    previewTrigger.current?.focus({ preventScroll: true });
  }
  function edit(text: string) {
    draftValue.current = text;
    setDraft(text);
    saveDraft?.(text);
  }
  async function run(fn: () => Promise<unknown>) {
    if (operation.current) return;
    operation.current = true;
    setPending(true);
    setNotice('');
    try {
      await fn();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not send the request.');
    } finally {
      operation.current = false;
      setPending(false);
    }
  }
  function selectFiles(newFiles: File[]) {
    if (blocked) return;
    try {
      for (const file of newFiles) validateFile(file);
      const combined = [...files, ...newFiles];
      if (
        popupStyle &&
        combined.some((file, index) =>
          combined
            .slice(0, index)
            .some(
              (other) =>
                other.name === file.name &&
                other.size === file.size &&
                other.lastModified === file.lastModified,
            ),
        )
      )
        throw new Error('Already attached.');
      const images = combined.filter(isImage).length + externalImages;
      if (
        images > maxAttachments ||
        combined.filter((file) => !isImage(file)).length > maxDocuments
      )
        throw new Error('Attach up to three images and two documents.');
      setFiles(combined);
      setNotice('');
    } catch (error) {
      setNotice((error as Error).message);
    }
  }
  function submit() {
    if (blocked || !hasInput || (popupStyle && active)) return;
    if (!consent) {
      onRequestConsent?.();
      return;
    }
    void run(async () => {
      if (imageCount > maxAttachments)
        throw new Error(
          'Attach up to three images or screenshots. Remove an attachment and retry.',
        );
      const images = [];
      const documents = [];
      if (files.length) setNotice('Preparing attachments…');
      for (const file of files) {
        if (isImage(file)) images.push(await encodeImage(file));
        else documents.push(await encodeDocument(file));
      }
      const input = {
        text:
          draft.trimEnd() || (externalImages || selection ? 'Analyze the attached material.' : ''),
        images,
        documents,
      };
      if (new TextEncoder().encode(JSON.stringify(input)).length > LIMITS.maxWireBytes - 256)
        throw new Error(
          'These attachments exceed the combined upload limit. Remove a file and retry.',
        );
      if (!permission.current || disabledNow.current)
        throw new Error('AI input is no longer authorized. Review permissions and try again.');
      setNotice('Submitting to the configured AI provider…');
      const reply = await request({ type: 'submit', input, authorizedUse: true });
      if (reply.analysisId) setSubmitted(reply.analysisId);
      else if (popupStyle)
        throw new Error('Submission was not confirmed. Your draft is preserved.');
      setNotice('');
    });
  }
  async function voiceQuestion() {
    if (voice.current || operation.current || disabled) return;
    if (!consent) {
      onRequestConsent?.();
      return;
    }
    const controller = new AbortController();
    voice.current = controller;
    setRecording('permission');
    setNotice('');
    try {
      const pcm = await recordQuestion(controller.signal, (stop) => {
        stopVoice.current = stop;
        setRecording('recording');
        setStarted(Date.now());
      });
      controller.signal.throwIfAborted();
      setStarted(0);
      setRecording('transcribing');
      const { text } = await request({ type: 'voice', pcm, authorizedUse: true });
      controller.signal.throwIfAborted();
      if (!text) throw new Error('No speech was recognized.');
      const combined = [draftValue.current, text].filter(Boolean).join('\n');
      if (combined.length > maxAskText)
        throw new Error('Shorten your draft before inserting the transcription.');
      if (popupStyle) setVoiceReview(draftValue.current);
      edit(combined);
      textarea.current?.focus();
    } catch (error) {
      if (!controller.signal.aborted)
        setNotice(
          error instanceof DOMException && error.name === 'NotAllowedError'
            ? 'Microphone permission was denied. Allow microphone access and try again.'
            : error instanceof Error
              ? error.message
              : 'Voice transcription failed.',
        );
    } finally {
      voice.current = undefined;
      stopVoice.current = undefined;
      setStarted(0);
      setElapsed(0);
      setRecording(undefined);
    }
  }

  return (
    <form
      className={
        popupStyle
          ? 'ask-composer ask-compact b05-composer'
          : compact
            ? 'ask-composer ask-compact'
            : 'ask-composer'
      }
      aria-labelledby={heading + '-label'}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && preview) {
          event.stopPropagation();
          closePreview();
        }
      }}
    >
      <label
        htmlFor={heading}
        id={heading + '-label'}
        className={popupStyle ? 'ask-heading sr-only' : 'ask-heading'}
      >
        Ask AI
      </label>
      {popupStyle && voiceReview !== undefined && (
        <div className="b05-review" role="status">
          <span>
            <PopupAskIcon name="check" /> Transcription ready
          </span>
          <button
            type="button"
            disabled={blocked}
            onClick={() => {
              edit(voiceReview);
              setVoiceReview(undefined);
              textarea.current?.focus();
            }}
          >
            Discard
          </button>
          <small>Review and edit your question before sending.</small>
        </div>
      )}
      {files.length > 0 && (
        <ul
          className={popupStyle ? 'ask-files b05-chips' : 'ask-files'}
          aria-label="Attached files"
        >
          {files.map((file, index) => (
            <li
              className={popupStyle ? 'b05-chip' : undefined}
              key={`${file.name}:${file.lastModified}:${index}`}
            >
              <button
                type="button"
                className={popupStyle ? 'b05-chip-preview' : undefined}
                title={popupStyle ? 'Preview ' + file.name : undefined}
                aria-label={
                  popupStyle
                    ? file.name + ' · ' + Math.max(1, Math.ceil(file.size / 1024)) + ' KiB'
                    : undefined
                }
                disabled={blocked}
                onClick={async (event) => {
                  previewTrigger.current = event.currentTarget;
                  if (isImage(file)) {
                    try {
                      const image = await encodeImage(file);
                      setPreview({ name: file.name, url: `data:image/jpeg;base64,${image.data}` });
                    } catch (error) {
                      setNotice(
                        error instanceof Error ? error.message : 'Image preview unavailable.',
                      );
                    }
                  } else
                    setPreview({
                      name: file.name,
                      text: /\.(pdf|docx)$/i.test(file.name)
                        ? 'Text is extracted securely when you send this file.'
                        : await file.slice(0, 1500).text(),
                    });
                }}
              >
                {popupStyle ? (
                  <>
                    <PopupAskIcon name={isImage(file) ? 'image' : 'file'} />
                    <span>
                      <strong>{file.name}</strong>
                      <small>
                        {isImage(file) ? 'Image' : 'Document'} ·{' '}
                        {Math.max(1, Math.ceil(file.size / 1024))} KiB
                      </small>
                    </span>
                  </>
                ) : (
                  <>
                    {file.name} · {Math.max(1, Math.ceil(file.size / 1024))} KiB
                  </>
                )}
              </button>
              <button
                type="button"
                disabled={blocked}
                className={popupStyle ? 'b05-chip-remove' : undefined}
                aria-label={`Remove ${file.name}`}
                onClick={() => {
                  setFiles(files.filter((_, position) => position !== index));
                  setPreview(undefined);
                }}
              >
                {popupStyle ? <PopupAskIcon name="close" /> : '×'}
              </button>
            </li>
          ))}
          <li>
            <button
              type="button"
              disabled={blocked}
              onClick={() => {
                setFiles([]);
                setPreview(undefined);
              }}
            >
              Clear files
            </button>
          </li>
        </ul>
      )}
      {popupStyle && !!capturedImages?.length && (
        <div className="b05-chips" aria-label="Captured screenshot attachments">
          {capturedImages.map(({ id }, index) => (
            <div key={id} className="b05-chip">
              <button
                type="button"
                className="b05-chip-preview"
                disabled={blocked || !previewCapturedImage}
                aria-label={'Inspect attached screenshot ' + (index + 1)}
                onClick={(event) => {
                  previewTrigger.current = event.currentTarget;
                  void run(async () => {
                    if (!previewCapturedImage) return;
                    const url = await previewCapturedImage(id);
                    setPreview({ name: 'Screenshot ' + (index + 1), url, capturedId: id });
                  });
                }}
              >
                <PopupAskIcon name="image" />
                <span>
                  <strong>Screenshot {index + 1}</strong>
                  <small>Image</small>
                </span>
              </button>
              <button
                type="button"
                className="b05-chip-remove"
                aria-label={'Remove attached screenshot ' + (index + 1)}
                disabled={blocked || !removeCapturedImage}
                onClick={() =>
                  void run(async () => {
                    await removeCapturedImage?.(id);
                    if (preview?.capturedId === id) setPreview(undefined);
                  })
                }
              >
                <PopupAskIcon name="close" />
              </button>
            </div>
          ))}
        </div>
      )}
      {selection && (
        <div className={popupStyle ? 'ask-selection b05-chip' : 'ask-selection'}>
          {popupStyle ? (
            <button
              type="button"
              className="b05-chip-preview"
              disabled={blocked}
              onClick={(event) => {
                previewTrigger.current = event.currentTarget;
                setPreview({ name: 'Selected text', text: selection });
              }}
            >
              <PopupAskIcon name="text" />
              <span>
                <strong>Selected text</strong>
                <small>{selection.length} characters</small>
              </span>
            </button>
          ) : (
            <span>Selected text · {selection.length} characters</span>
          )}{' '}
          <button
            type="button"
            disabled={blocked}
            aria-label="Remove selection"
            className={popupStyle ? 'b05-chip-remove' : undefined}
            onClick={() =>
              void run(async () => {
                await clearSelection?.();
                if (preview?.name === 'Selected text') setPreview(undefined);
              })
            }
          >
            {popupStyle ? <PopupAskIcon name="close" /> : 'Remove selection'}
          </button>
        </div>
      )}
      {externalImages > 0 && (!popupStyle || !capturedImages?.length) && (
        <small>
          {externalImages} captured screenshot{externalImages === 1 ? '' : 's'} attached
        </small>
      )}
      {preview && (
        <section className="ask-preview" aria-label={preview.name}>
          {preview.url ? <img src={preview.url} alt={preview.name} /> : <pre>{preview.text}</pre>}
          <button type="button" onClick={closePreview}>
            Close preview
          </button>
        </section>
      )}
      <textarea
        id={heading}
        ref={textarea}
        hidden={popupStyle && Boolean(recording)}
        rows={Math.min(4, Math.max(compact ? 1 : 2, draft.split('\n').length))}
        placeholder={
          popupStyle
            ? disabled
              ? 'Resume your session to ask AI'
              : onRequestConsent
                ? 'Ask Shadow Mind…'
                : 'Ask about your session…'
            : 'Ask anything about your current session…'
        }
        maxLength={maxAskText}
        value={draft}
        disabled={popupStyle ? blocked || Boolean(active) : pending || Boolean(submitted)}
        onChange={({ currentTarget }) => edit(currentTarget.value)}
        onKeyDown={(event) => {
          if (
            event.key !== 'Enter' ||
            event.shiftKey ||
            event.nativeEvent.isComposing ||
            event.keyCode === 229
          )
            return;
          event.preventDefault();
          submit();
        }}
      />
      {!onRequestConsent && (
        <label className="ask-consent">
          <input
            type="checkbox"
            ref={consentControl}
            checked={consent}
            onChange={({ currentTarget }) => {
              permission.current = currentTarget.checked;
              setConsent(currentTarget.checked);
              if (!currentTarget.checked) voice.current?.abort();
            }}
          />
          Everyone has consented and this session permits AI assistance.{' '}
          {compact
            ? 'Text, files and voice go to your AI provider.'
            : 'Submitted content and voice are sent to the configured provider.'}
        </label>
      )}
      {popupStyle && recording === 'recording' && (
        <div className="b05-record" aria-label="Microphone recording">
          <div className="b05-record-top">
            <span>
              <i /> Recording
            </span>
            <span>
              {elapsed}s / {maxVoiceSeconds}s
            </span>
          </div>
          <progress value={elapsed} max={maxVoiceSeconds} aria-label="Recording duration" />
          <small>Microphone recording · Stop to review before sending.</small>
        </div>
      )}
      <div
        className={
          popupStyle ? (recording ? 'ask-bar b05-record-actions' : 'ask-bar b05-tools') : 'ask-bar'
        }
      >
        {imagePickerRef && (
          <input hidden type="file" ref={imagePickerRef} accept={imageAccept} disabled={blocked || imageCount >= maxAttachments} onChange={({ currentTarget }) => {
            selectFiles(Array.from(currentTarget.files ?? []));
            currentTarget.value = '';
          }} />
        )}
        <input
          hidden
          type="file"
          multiple
          ref={picker}
          accept={`${documentAccept},${imageAccept}`}
          onChange={({ currentTarget }) => {
            selectFiles(Array.from(currentTarget.files ?? []));
            currentTarget.value = '';
          }}
        />
        <button
          type="button"
          hidden={popupStyle && Boolean(recording)}
          aria-label="Attach file"
          title="Attach file"
          disabled={blocked || (popupStyle && Boolean(active))}
          onClick={() => picker.current?.click()}
        >
          {popupStyle ? <PopupAskIcon name="attach" /> : compact ? 'File' : 'Attach file'}
        </button>
        {!popupStyle && screenshot && (
          <button
            type="button"
            disabled={blocked || !consent || imageCount >= maxAttachments}
            onClick={() => void run(screenshot)}
          >
            Screenshot
          </button>
        )}
        {!popupStyle && selectText && (
          <button
            type="button"
            aria-label="Attach selection"
            disabled={blocked || !consent}
            onClick={() => void run(selectText)}
          >
            {compact ? 'Selection' : 'Attach selection'}
          </button>
        )}
        {!recording && (
          <button
            type="button"
            aria-label="Record question"
            title="Record question"
            disabled={blocked || (!consent && !onRequestConsent) || (popupStyle && Boolean(active))}
            onClick={() => void voiceQuestion()}
          >
            {popupStyle ? <PopupAskIcon name="mic" /> : compact ? 'Record' : 'Record question'}
          </button>
        )}
        {popupStyle && !recording && (
          <>
            <PopupAskMenu
              label="More input tools"
              kind="input"
              disabled={blocked || Boolean(active)}
            >
              {(close) => (
                <>
                  <button
                    type="button"
                    disabled={(!screenshot && !imagePickerRef) || (!imagePickerRef && !consent && !onRequestConsent) || imageCount >= maxAttachments}
                    onClick={() => {
                      close();
                      if (screenshot) void run(screenshot);
                      else imagePickerRef?.current?.click();
                    }}
                  >
                    <PopupAskIcon name="shot" /> Attach screenshot
                  </button>
                  {!imagePickerRef && <>
                  <button
                    type="button"
                    disabled={!selectText || (!consent && !onRequestConsent)}
                    onClick={() => {
                      close();
                      if (selectText) void run(selectText);
                    }}
                  >
                    <PopupAskIcon name="text" /> Attach selected text
                  </button>
                  {analyzeSelection && (
                    <button
                      type="button"
                      disabled={!consent && !onRequestConsent}
                      onClick={() => {
                        close();
                        void run(analyzeSelection);
                      }}
                    >
                      <PopupAskIcon name="text" /> Analyze selected text
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!analyzeFrame || (!consent && !onRequestConsent)}
                    onClick={() => {
                      close();
                      if (analyzeFrame) void run(analyzeFrame);
                    }}
                  >
                    <PopupAskIcon name="video" /> Analyze video frame
                  </button>
                  </>}
                  {onSessionContext && (
                    <button type="button" onClick={() => { close(); onSessionContext(); }}>
                      <PopupAskIcon name="file" /> Session context
                    </button>
                  )}
                  {onAnswerPreferences && (
                    <button type="button" onClick={() => { close(); onAnswerPreferences(); }}>
                      <PopupAskIcon name="text" /> Answer preferences
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      close();
                      if (onReviewPermissions) onReviewPermissions();
                      else consentControl.current?.focus();
                    }}
                  >
                    <PopupAskIcon name="shield" /> Review permissions
                  </button>
                  <small>Images: 3 · Documents: 2, 96 KiB each</small>
                </>
              )}
            </PopupAskMenu>
            <span className="b05-spacer" />
          </>
        )}
        {recording && popupStyle && (
          <button className="quiet" type="button" onClick={() => voice.current?.abort()}>
            {recording === 'transcribing' ? 'Discard transcription' : 'Cancel'}
          </button>
        )}
        {recording === 'recording' && (
          <button
            type="button"
            className={popupStyle ? 'primary' : undefined}
            aria-label={popupStyle ? 'Stop recording' : undefined}
            onClick={() => {
              setStarted(0);
              setRecording('transcribing');
              stopVoice.current?.();
            }}
          >
            {popupStyle ? (
              <>
                <PopupAskIcon name="stop" /> Stop &amp; review
              </>
            ) : (
              'Stop recording'
            )}
          </button>
        )}
        {recording && !popupStyle && (
          <button type="button" onClick={() => voice.current?.abort()}>
            {recording === 'transcribing' ? 'Discard transcription' : 'Cancel voice'}
          </button>
        )}
        {active && (
          <button
            type="button"
            className={popupStyle ? 'b05-stop' : undefined}
            aria-label="Stop Generation"
            title="Stop generation"
            disabled={pending}
            onClick={() => void run(() => request({ type: 'stop', answerId: active.id }))}
          >
            {popupStyle ? (
              <>
                <PopupAskIcon name="stop" />
                <span className="sr-only">Stop Generation</span>
              </>
            ) : (
              'Stop Generation'
            )}
          </button>
        )}
        {(!popupStyle || (!active && !recording)) && (
          <button
            type="submit"
            className={popupStyle ? 'primary ask-send' : 'primary'}
            aria-label="Send"
            title="Send question"
            disabled={
              blocked ||
              !hasInput ||
              (!consent && !onRequestConsent) ||
              Boolean(
                live?.cards.some(
                  ({ status, source }) =>
                    status === 'streaming' && (source === 'ask' || source === 'on-demand'),
                ),
              )
            }
          >
            {popupStyle ? <PopupAskIcon name="arrow" /> : 'Send'}
          </button>
        )}
      </div>
      <small role="status" className={popupStyle && notice ? 'b05-feedback' : undefined}>
        {recording === 'recording'
          ? `Recording microphone · ${elapsed}s`
          : recording === 'permission'
            ? 'Waiting for microphone permission…'
            : recording === 'transcribing'
              ? 'Transcribing voice question…'
              : notice}
      </small>
    </form>
  );
}
