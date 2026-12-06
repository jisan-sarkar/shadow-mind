import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { maxKnowledgeInstructions } from '@shadow-mind/shared';
import { PopupAskIcon } from '@shadow-mind/ui';
import { ConnectedIcon } from './ConnectedPopup';
import { SessionIcon } from './SessionReady';

export type SessionPermission = {
  id: 'audio' | 'video' | 'ask' | 'analysis';
  label: string;
  status: string;
  granted: boolean;
  suspended?: boolean | undefined;
  revoke: () => Promise<boolean> | boolean;
};
type AudioPreference = 'captions' | 'tab_audio';

function Disclosure({
  title,
  status,
  icon,
  children,
  initiallyOpen = false,
  id,
}: {
  title: string;
  status: string;
  icon: ReactNode;
  children: ReactNode;
  initiallyOpen?: boolean | undefined;
  id?: string | undefined;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  return (
    <details
      id={id}
      className="b06-disclosure"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        {icon}
        <span>
          <strong>{title}</strong>
          <small>{status}</small>
        </span>
        <ConnectedIcon name="chevron" />
      </summary>
      <div className="b06-detail-body">{children}</div>
    </details>
  );
}

export function SessionOptions({
  busy,
  profile,
  extraActions,
  instructionsActive,
  instructionsDraft,
  appliedInstructions,
  onInstructionsDraft,
  saveInstructions,
  contextActive,
  contextDraft,
  appliedContext,
  onContextDraft,
  saveContext,
  canContext,
  manual,
  mediaEnabled,
  audioPreference,
  onAudioPreference,
  audioActive,
  enableAudio,
  selection,
  frame,
  permissions,
  reviewPermissions,
  revokeAll,
  onBack,
}: {
  busy: boolean;
  profile: ReactNode;
  extraActions?: ReactNode;
  instructionsActive: boolean;
  instructionsDraft: string;
  appliedInstructions: string | undefined;
  onInstructionsDraft: (text: string) => void;
  saveInstructions: (text: string) => Promise<boolean>;
  contextActive: boolean;
  contextDraft: string;
  appliedContext: string | undefined;
  onContextDraft: (text: string) => void;
  saveContext: (text: string | null) => Promise<boolean>;
  canContext: boolean;
  manual: boolean;
  mediaEnabled: boolean;
  audioPreference: AudioPreference;
  onAudioPreference: (source: AudioPreference) => Promise<boolean>;
  audioActive: boolean;
  enableAudio: () => void;
  selection: () => void;
  frame: () => void;
  permissions: SessionPermission[];
  reviewPermissions: boolean;
  revokeAll: () => Promise<boolean>;
  onBack: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  const [confirmation, setConfirmation] = useState<
    'clear-context' | 'revoke-all' | 'discard-edits' | AudioPreference
  >();
  const confirmDialog = useRef<HTMLDialogElement>(null);
  const confirmTitle = useId();
  useEffect(() => {
    if (!confirmation) return;
    const dialog = confirmDialog.current;
    if (!dialog) return;
    dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, [confirmation]);
  const blocked = busy || pending;
  const instructionChanged = instructionsDraft !== (appliedInstructions ?? '');
  const contextChanged = contextDraft !== (appliedContext ?? '');
  const count = permissions.filter(({ granted }) => granted).length;
  async function perform(action: () => Promise<boolean> | boolean, success: string) {
    if (blocked) return;
    setPending(true);
    setNotice('');
    try {
      setNotice(
        (await action())
          ? success
          : 'The action could not be confirmed. Check the session status and try again.',
      );
    } catch {
      setNotice('Could not complete the action. Check the connection and try again.');
    } finally {
      setPending(false);
    }
  }
  const chooseSource = (source: AudioPreference) => {
    if (audioPreference === source) return;
    if (audioActive) setConfirmation(source);
    else
      void perform(
        () => onAudioPreference(source),
        'Source preference updated. Authorization is required to start capture.',
      );
  };
  return (
    <section className="stack b06-options" aria-label="Session actions">
      <button
        className="quiet back-button"
        type="button"
        disabled={pending}
        onClick={() => {
          if (instructionChanged || contextChanged) setConfirmation('discard-edits');
          else onBack();
        }}
      >
        <SessionIcon name="back" /> Back to session
      </button>
      <div>
        <h2>Session options</h2>
        <p className="muted">Changes apply only to the current session.</p>
      </div>
      <section className="b06-section" aria-label="Context">
        <h3>
          <ConnectedIcon name="folder" /> Context
        </h3>
        {profile}
        <div className="b06-group">
          <Disclosure
            title="Session instructions"
            status={
              instructionChanged
                ? 'Unsaved changes'
                : instructionsActive
                  ? 'Applied to this session'
                  : 'Optional response guidance'
            }
            icon={<PopupAskIcon name="file" />}
          >
            {instructionsActive && appliedInstructions === undefined && (
              <small>
                Instructions are active. Their saved text is not available in this popup. Enter
                replacement instructions or clear them.
              </small>
            )}
            <label className="sr-only" htmlFor="b06-instructions">
              Directions for this session
            </label>
            <textarea
              id="b06-instructions"
              rows={3}
              dir="auto"
              placeholder="How should AI respond during this session?"
              maxLength={maxKnowledgeInstructions}
              value={instructionsDraft}
              disabled={blocked}
              onChange={(event) => onInstructionsDraft(event.currentTarget.value)}
            />
            <div className="b06-count">
              <small>Temporary session instructions</small>
              <small>
                {instructionsDraft.length.toLocaleString()}/
                {maxKnowledgeInstructions.toLocaleString()}
              </small>
            </div>
            <div className="b06-actions">
              <button
                type="button"
                className="quiet"
                disabled={blocked || !instructionChanged}
                onClick={() => onInstructionsDraft(appliedInstructions ?? '')}
              >
                Discard changes
              </button>
              <button
                type="button"
                className="primary"
                disabled={blocked || !instructionChanged || !instructionsDraft.trim()}
                onClick={() =>
                  void perform(
                    () => saveInstructions(instructionsDraft.trim()),
                    'Session instructions saved.',
                  )
                }
              >
                Apply instructions
              </button>
              {instructionsActive && (
                <button
                  type="button"
                  className="quiet"
                  disabled={blocked}
                  onClick={() =>
                    void perform(() => saveInstructions(''), 'Session instructions cleared.')
                  }
                >
                  Clear instructions
                </button>
              )}
            </div>
          </Disclosure>
          {canContext && (
            <Disclosure
              title="Additional context"
              status={
                contextChanged
                  ? 'Unsaved draft'
                  : contextActive
                    ? 'Context attached'
                    : 'Role, résumé or project details'
              }
              icon={<PopupAskIcon name="file" />}
            >
              {contextActive && appliedContext === undefined && (
                <small>
                  Context is attached. The saved text is not available in this popup. Enter a
                  replacement or clear it.
                </small>
              )}
              <label className="sr-only" htmlFor="session-profile">
                Role and résumé context
              </label>
              <textarea
                id="session-profile"
                aria-describedby="profile-use"
                rows={4}
                dir="auto"
                maxLength={4000}
                placeholder="Add relevant background for this session…"
                value={contextDraft}
                disabled={blocked}
                onChange={(event) => onContextDraft(event.currentTarget.value)}
              />
              <div className="b06-count">
                <small>Temporary session context</small>
                <small>{contextDraft.length.toLocaleString()}/4,000</small>
              </div>
              <p className="muted" id="profile-use">
                Relevant information may be sent to your configured AI provider.
              </p>
              <div className="b06-actions">
                <button
                  type="button"
                  className="quiet"
                  disabled={blocked || (!contextActive && !contextDraft)}
                  onClick={() => setConfirmation('clear-context')}
                >
                  Clear context
                </button>
                <button
                  type="button"
                  className="primary"
                  disabled={blocked || !contextChanged || !contextDraft.trim()}
                  onClick={() =>
                    void perform(() => saveContext(contextDraft.trim()), 'Context applied.')
                  }
                >
                  Apply context
                </button>
              </div>
              <button
                type="button"
                className="quiet"
                disabled={blocked || !contextChanged}
                onClick={() => onContextDraft(appliedContext ?? '')}
              >
                Discard changes
              </button>
            </Disclosure>
          )}
        </div>
      </section>
      {mediaEnabled && (
        <section className="b06-section b06-bordered">
          <Disclosure
            title="Capture sources"
            status={
              manual
                ? audioPreference === 'captions'
                  ? 'Visible captions preferred'
                  : 'Tab audio preferred'
                : 'Tab audio and video'
            }
            icon={<ConnectedIcon name="screenshot" />}
          >
            <fieldset className="b06-source-options" disabled={blocked || !manual}>
              <legend>Audio source preference</legend>
              {(
                [
                  ['captions', 'Visible captions', 'Use available meeting captions.'],
                  ['tab_audio', 'Tab audio', 'Transcribe sound from the approved tab.'],
                ] as const
              ).map(([source, title, description]) => (
                <label key={source} className="b06-source-option">
                  <input
                    type="radio"
                    name="b06-audio"
                    checked={manual ? audioPreference === source : source === 'tab_audio'}
                    onChange={() => chooseSource(source)}
                  />
                  <span>
                    <strong>{title}</strong>
                    <small>{description}</small>
                  </span>
                </label>
              ))}
            </fieldset>
            <p className="muted">
              {manual
                ? 'Changing the preference does not activate capture. Authorization is required.'
                : 'Live sessions use tab audio, including available meeting captions. Manage continuous inputs from the session toolbar.'}
            </p>
            {manual && (
              <>
                <button type="button" disabled={blocked || audioActive} onClick={enableAudio}>
                  Enable selected source
                </button>
                <div className="b06-actions">
                  <button type="button" disabled={blocked} onClick={selection}>
                    Share selected text
                  </button>
                  <button type="button" disabled={blocked} onClick={frame}>
                    Share one tab frame
                  </button>
                </div>
              </>
            )}
          </Disclosure>
        </section>
      )}
      <section className="b06-section b06-bordered">
        <Disclosure
          id="b06Permissions"
          title="Input permissions"
          status={count + ' of 4 authorized'}
          icon={<PopupAskIcon name="shield" />}
          initiallyOpen={reviewPermissions}
        >
          <p className="muted">
            Authorization is not the same as active collection. Ask AI permission applies to this
            popup only.
          </p>
          <div className="b06-permissions">
            {permissions.map(({ id, label, status, granted, suspended, revoke }) => (
              <div className="b06-perm-row" key={id}>
                <div>
                  <strong>{label}</strong>
                  <small className={suspended ? 'b06-warning' : granted ? 'good' : 'muted'}>
                    {status}
                  </small>
                </div>
                {granted && (
                  <button
                    className="quiet danger-text"
                    type="button"
                    aria-label={'Revoke ' + label}
                    disabled={blocked}
                    onClick={() => void perform(revoke, label + ' permission revoked.')}
                  >
                    Revoke
                  </button>
                )}
              </div>
            ))}
            <button
              type="button"
              className="quiet danger-text b06-revoke-all"
              disabled={blocked || !count}
              onClick={() => setConfirmation('revoke-all')}
            >
              Revoke all input permissions
            </button>
          </div>
        </Disclosure>
      </section>
      {extraActions}
      {notice && (
        <p role="status" className="notice">
          {notice}
        </p>
      )}
      {confirmation && (
        <dialog
          ref={confirmDialog}
          className="v617-share-dialog b06-confirm-dialog"
          aria-labelledby={confirmTitle}
          onCancel={(event) => {
            event.preventDefault();
            setConfirmation(undefined);
          }}
        >
          <h2 id={confirmTitle}>
            {confirmation === 'discard-edits'
              ? 'Discard unsaved changes?'
              : confirmation === 'clear-context'
              ? 'Clear additional context?'
              : confirmation === 'revoke-all'
                ? 'Revoke all input permissions?'
                : 'Switch audio source?'}
          </h2>
          <p className="muted">
            {confirmation === 'discard-edits'
              ? 'Your unapplied changes will be discarded. Previously applied context will remain unchanged.'
              : confirmation === 'clear-context'
              ? 'This information will no longer be used for future answers in this session.'
              : confirmation === 'revoke-all'
                ? 'Active capture will stop and local input permissions will be revoked. Existing answers remain available.'
                : 'Current audio capture will stop. The new source requires separate authorization.'}
          </p>
          <div className="b06-actions">
            <button type="button" onClick={() => setConfirmation(undefined)}>
              Cancel
            </button>
            <button
              type="button"
              className={
                confirmation === 'revoke-all' ? 'primary v617-destructive' : 'primary'
              }
              disabled={blocked}
              onClick={() => {
                const selected = confirmation;
                setConfirmation(undefined);
                if (selected === 'discard-edits') {
                  onInstructionsDraft(appliedInstructions ?? '');
                  onContextDraft(appliedContext ?? '');
                  onBack();
                } else if (selected === 'clear-context')
                  void perform(() => saveContext(null), 'Context cleared.');
                else if (selected === 'revoke-all')
                  void perform(revokeAll, 'Input permissions revoked.');
                else
                  void perform(
                    () => onAudioPreference(selected),
                    'Source preference updated. Authorization is required.',
                  );
              }}
            >
              {confirmation === 'discard-edits'
                ? 'Discard changes'
                : confirmation === 'clear-context'
                  ? 'Clear context'
                  : confirmation === 'revoke-all'
                    ? 'Revoke all'
                    : 'Continue'}
            </button>
          </div>
        </dialog>
      )}
    </section>
  );
}

export function InputPermissionsDialog({
  permissions,
  busy,
  revokeAll,
  onClose,
}: {
  permissions: SessionPermission[];
  busy: boolean;
  revokeAll: () => Promise<boolean>;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [pending, setPending] = useState(false);
  const [confirmAll, setConfirmAll] = useState(false);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      if (dialog?.open) dialog.close();
    };
  }, []);
  const blocked = pending || busy;
  async function perform(action: () => Promise<boolean> | boolean, message: string) {
    if (blocked) return;
    setPending(true);
    setNotice('');
    try {
      setNotice(
        (await action())
          ? message
          : 'The action could not be confirmed. Review current permissions.',
      );
    } catch {
      setNotice('Could not complete the action. Review current permissions.');
    } finally {
      setPending(false);
      setConfirmAll(false);
    }
  }
  return (
    <dialog
      ref={ref}
      className="v617-share-dialog b06-permission-dialog"
      aria-labelledby={title}
      onClose={onClose}
      onCancel={(event) => {
        if (blocked) event.preventDefault();
      }}
    >
      <div className="v617-dialog-head">
        <h2 id={title}>Input permissions</h2>
        <button
          className="icon"
          type="button"
          aria-label="Close input permissions"
          disabled={blocked}
          onClick={() => ref.current?.close()}
        >
          <SessionIcon name="close" />
        </button>
      </div>
      <p className="muted">
        Permissions apply to the current session. Authorization does not necessarily mean collection
        is active. Ask AI authorization here applies only to this popup.
      </p>
      <div className="b06-permissions">
        {permissions.map(({ id, label, status, granted, suspended, revoke }) => (
          <div className="b06-perm-row" key={id}>
            <div>
              <strong>{label}</strong>
              <small className={suspended ? 'b06-warning' : granted ? 'good' : 'muted'}>
                {status}
              </small>
            </div>
            {granted && (
              <button
                type="button"
                className="quiet danger-text"
                disabled={blocked}
                aria-label={'Revoke ' + label}
                onClick={() => void perform(revoke, label + ' permission revoked.')}
              >
                Revoke
              </button>
            )}
          </div>
        ))}
        {!confirmAll && (
          <button
            type="button"
            className="quiet danger-text b06-revoke-all"
            disabled={blocked || !permissions.some(({ granted }) => granted)}
            onClick={() => setConfirmAll(true)}
          >
            Revoke all input permissions
          </button>
        )}
        {confirmAll && (
          <div className="b06-confirm">
            <strong>Revoke all permissions?</strong>
            <p className="muted">
              Active capture will stop and input permissions will be revoked. Existing answers
              remain available.
            </p>
            <div className="b06-actions">
              <button type="button" disabled={blocked} onClick={() => setConfirmAll(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="primary v617-destructive"
                disabled={blocked}
                onClick={() => void perform(revokeAll, 'Input permissions revoked.')}
              >
                Revoke all
              </button>
            </div>
          </div>
        )}
      </div>
      {notice && <p role="status">{notice}</p>}
    </dialog>
  );
}
