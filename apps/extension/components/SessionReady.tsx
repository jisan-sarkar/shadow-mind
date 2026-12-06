import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';

const paths = {
  overlay: 'M3 4h18v16H3zM12 10h9v10',
  back: 'M15 6l-6 6 6 6',
  chevron: 'M9 6l6 6-6 6',
  shield: 'M12 3l8 3v6c0 5-8 9-8 9s-8-4-8-9V6z',
  spark: 'M12 3l2 7 7 2-7 2-2 7-2-7-7-2 7-2z',
  folder: 'M3 6h7l2 2h9v12H3z',
  monitor: 'M3 4h18v13H3zM12 17v4M8 21h8',
  arrow: 'M5 12h14m-7-7 7 7-7 7',
  external: 'M14 4h6v6m0-6-9 9M18 13v6H5V6h6',
  qr: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h-3zM18 18h3v3h-3zM20 14h1M14 20h1',
  copy: 'M8 8h12v12H8zM16 8V4H4v12h4',
  check: 'M5 12l4 4L19 6',
  link: 'M10 13a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-2 2M14 11a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l2-2',
  controls: 'M4 6h6m4 0h6M4 12h10m4 0h2M4 18h3m4 0h9M10 3v6m4 0v6m-7 0v6',
  power: 'M12 3v9M6 5a9 9 0 1 0 12 0',
  share: 'M12 16V3m-5 5 5-5 5 5M5 13v7h14v-7',
  close: 'M6 6l12 12M18 6 6 18',
  refresh: 'M20 7v5h-5M20 12a8 8 0 0 0-14-5L4 9M4 17v-5h5M4 12a8 8 0 0 0 14 5l2-2',
  wrench: 'M14 6a5 5 0 0 0-6 6l-6 6 4 4 6-6a5 5 0 0 0 6-6l-3 3-4-4 3-3',
  settings:
    'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM9 3h6l.8 2.5 2.6 1.5 2.6-.6 2 3.5-1.8 2v2.2l1.8 2-2 3.5-2.6-.6-2.6 1.5L15 23H9l-.8-2.5-2.6-1.5-2.6.6-2-3.5 1.8-2v-2.2L1 10l2-3.5 2.6.6 2.6-1.5Z',
  menu: 'M5 12h.01M12 12h.01M19 12h.01',
  history: 'M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5m4-1v5l3 2',
  help: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20m-3-13a3 3 0 1 1 5 2c-1.5 1-2 1.5-2 3m0 4h.01',
};

export function SessionIcon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}

export function SessionHeader({
  state,
  details,
  onSettings,
  onHistory,
  onSupport,
  onAbout,
  connectionNote = 'Connection status reflects the current extension session.',
  lifecycle,
  compact = false,
}: {
  compact?: boolean;
  state: 'Creating…' | 'Session active' | 'Failed' | 'Disconnected' | 'Reconnecting…';
  connectionNote?: string;
  lifecycle?: { label: string; tone: 'good' | 'warn' | 'bad' | 'pending' } | undefined;
  details: readonly (readonly [string, string])[];
  onSettings: () => void;
  onHistory: () => void;
  onSupport: () => void;
  onAbout: () => void;
}) {
  const [panel, setPanel] = useState<'details' | 'menu' | null>(null);
  const id = useId();
  const statusButton = useRef<HTMLButtonElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!panel) return;
    const trigger = panel === 'details' ? statusButton : menuButton;
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setPanel(null);
        trigger.current?.focus();
      }
    };
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setPanel(null);
    };
    document.addEventListener('keydown', escape);
    document.addEventListener('pointerdown', outside);
    return () => {
      document.removeEventListener('keydown', escape);
      document.removeEventListener('pointerdown', outside);
    };
  }, [panel]);
  return (
    <div ref={root} className="v617-session-header">
      <header className={lifecycle ? 'pre-header v617-lifecycle-header' : 'pre-header'}>
        <div className="pre-brand">
          <svg className="pre-brand-mark" viewBox="0 0 64 64" aria-hidden="true">
            <rect width="64" height="64" rx="18" fill="#f1f1f2" />
            <path
              d="M32 12 52 32 32 52 12 32Z M32 22 22 32 32 42 42 32Z"
              fill="#242425"
              fillRule="evenodd"
            />
          </svg>
          <strong>Shadow Mind</strong>
        </div>
        <div className="pre-header-actions">
          {lifecycle ? (
            <span className={'v617-lifecycle-status ' + lifecycle.tone} role="status">
              <i aria-hidden="true" />
              {lifecycle.label}
            </span>
          ) : (
            <button
              type="button"
              className={
                'pre-status ' +
                (state === 'Session active'
                  ? 'good'
                  : state === 'Failed'
                    ? 'bad'
                    : state === 'Disconnected'
                      ? 'warn'
                      : 'pending')
              }
              ref={statusButton}
              aria-label={
                (compact && state === 'Session active' ? 'Connected' : state) +
                '. View connection details'
              }
              aria-controls={id + '-details'}
              aria-expanded={panel === 'details'}
              onClick={() => setPanel(panel === 'details' ? null : 'details')}
            >
              <i aria-hidden="true" />
              {compact && state === 'Session active' ? 'Connected' : state}
            </button>
          )}
          <button
            type="button"
            className="icon"
            title="Settings"
            aria-label="Settings"
            onClick={onSettings}
          >
            <SessionIcon name="settings" />
          </button>
          <button
            type="button"
            className="icon"
            aria-label="More actions"
            title="More actions"
            ref={menuButton}
            aria-expanded={panel === 'menu'}
            aria-controls={id + '-menu'}
            onClick={() => setPanel(panel === 'menu' ? null : 'menu')}
          >
            <SessionIcon name="menu" />
          </button>
        </div>
      </header>
      <div
        id={id + '-details'}
        className="pre-details"
        hidden={lifecycle !== undefined || panel !== 'details'}
      >
        {details.map(([label, value]) => (
          <div key={label}>
            <span>{label}</span>
            <span className="v617-connection-value">{value}</span>
          </div>
        ))}
        <small className="pre-readiness-note">{connectionNote}</small>
      </div>
      <nav
        id={id + '-menu'}
        className={lifecycle ? 'pre-menu v617-lifecycle-menu' : 'pre-menu'}
        aria-label="More actions"
        hidden={panel !== 'menu'}
      >
        <button
          type="button"
          onClick={() => {
            setPanel(null);
            onHistory();
          }}
        >
          <SessionIcon name="history" /> Session history
        </button>
        <button
          type="button"
          onClick={() => {
            setPanel(null);
            onSupport();
          }}
        >
          <SessionIcon name="wrench" /> Troubleshooting
        </button>
        {!lifecycle && (
          <button
            type="button"
            onClick={() => {
              setPanel(null);
              onAbout();
            }}
          >
            <SessionIcon name="help" /> About &amp; Help
          </button>
        )}
      </nav>
    </div>
  );
}

// Invitation data must come from a real transport, or an isolated test harness.
// No key generation, join transport or QR encoding is performed by this view.
export type SessionInvitation = {
  url: string;
  qr: ReactNode;
  note?: string;
  local?: boolean;
};

export function SessionShare({
  invitation,
  heading = 'Share session',
  inlineLink = false,
}: {
  invitation?: SessionInvitation | undefined;
  heading?: string;
  inlineLink?: boolean;
}) {
  const [qrOpen, setQrOpen] = useState(true);
  const [notice, setNotice] = useState('');
  const id = useId();
  const details = useRef<HTMLDetailsElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const copied = notice === 'Session link copied.';
  useEffect(() => {
    if (!inlineLink || !copied) return;
    const timer = setTimeout(() => setNotice(''), 2000);
    return () => clearTimeout(timer);
  }, [inlineLink, copied]);
  async function copy() {
    if (!invitation) return;
    try {
      await navigator.clipboard.writeText(invitation.url);
      setNotice('Session link copied.');
    } catch {
      if (details.current) details.current.open = true;
      input.current?.focus();
      input.current?.select();
      setNotice('Copy the selected link manually.');
    }
  }
  return (
    <section
      className={'v617-share' + (inlineLink ? ' v617-compact-share' : '')}
      aria-label="Session invitation"
    >
      <div className="v617-share-head">
        {heading === 'Invite link' ? <strong>{heading}</strong> : <h3>{heading}</h3>}
        {!inlineLink && (
          <button
            type="button"
            className="icon"
            aria-label={qrOpen ? 'Hide QR code' : 'Show QR code'}
            title={qrOpen ? 'Hide QR code' : 'Show QR code'}
            aria-controls={id}
            aria-expanded={qrOpen}
            disabled={!invitation}
            onClick={() => setQrOpen(!qrOpen)}
          >
            <SessionIcon name="qr" />
          </button>
        )}
      </div>
      {inlineLink && (
        <div className="v617-url v617-inline-link">
          <SessionIcon name="link" />
          <input
            ref={input}
            aria-label="Session invitation URL"
            readOnly
            value={invitation?.url ?? ''}
            title={invitation?.url}
            placeholder="Invitation unavailable"
            onClick={(event) => event.currentTarget.select()}
          />
          <button
            type="button"
            className="v617-inline-copy"
            aria-label="Copy session link"
            title={copied ? 'Session link copied' : 'Copy session link'}
            disabled={!invitation}
            onClick={() => void copy()}
          >
            <SessionIcon name={copied ? 'check' : 'copy'} />
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      )}
      <div className="v617-qr-row">
        <div id={id} className="v617-qr" hidden={!qrOpen}>
          {invitation ? (
            invitation.qr
          ) : (
            <div className="v617-qr-unavailable" aria-label="QR code unavailable">
              <SessionIcon name="qr" />
              <small>Not available</small>
            </div>
          )}
        </div>
        <div className="v617-join-copy">
          {qrOpen && invitation && (
            <strong>{inlineLink && invitation.local ? 'Local session only' : 'Scan to join'}</strong>
          )}
          <small>
            {invitation
              ? inlineLink
                ? invitation.local
                  ? 'Other devices need a reachable HTTPS link to join.'
                  : "Use your phone's camera to open this session."
                : 'Anyone with the link can join until the session ends.'
              : 'Session invitations are not available with the current connection.'}
          </small>
          {inlineLink && invitation && !invitation.local && (
            <small>Anyone with the link can join.</small>
          )}
          {!inlineLink && (
            <button
              type="button"
              className="v617-copy-button"
              disabled={!invitation}
              onClick={() => void copy()}
            >
              <SessionIcon name="copy" /> Copy session link
            </button>
          )}
        </div>
      </div>
      {!inlineLink && (
        <details className="v617-full-link" ref={details}>
          <summary>Show full link</summary>
          <div className="v617-url">
            <input
              ref={input}
              aria-label="Session invitation URL"
              readOnly
              value={invitation?.url ?? ''}
              title={invitation?.url}
              placeholder="Invitation unavailable"
              onClick={(event) => event.currentTarget.select()}
            />
          </div>
        </details>
      )}
      <span className={inlineLink && copied ? 'sr-only' : 'v617-copy-status'} role="status">
        {notice}
      </span>
      {!inlineLink && (
        <small className="v617-local-note">
          {invitation?.note ?? 'Remote joining requires the live backend.'}
        </small>
      )}
    </section>
  );
}

export function SessionReady({
  invitation,
  onOverlay,
  onWeb,
  onContinue,
  onEnd,
  captureStatus,
  busy,
  direct = false,
}: {
  invitation?: SessionInvitation | undefined;
  direct?: boolean;
  onOverlay: () => void;
  onWeb: () => void;
  onContinue: () => void;
  onEnd: () => void;
  captureStatus: string;
  busy: boolean;
}) {
  return (
    <>
      <section className="v617-session-content v617-ready">
        <h2>{direct ? 'Open session' : 'Session ready'}</h2>
        <div className={'v617-launch-actions' + (direct ? ' v617-direct-launch' : '')}>
          <button
            className={direct ? undefined : 'primary'}
            type="button"
            disabled={busy}
            onClick={onOverlay}
          >
            <SessionIcon name="overlay" />
            <span>{direct ? 'Tab Overlay' : 'Open overlay'}</span>
            <SessionIcon name="arrow" />
          </button>
          <button type="button" disabled={busy} onClick={onWeb}>
            <SessionIcon name="monitor" />
            <span>{direct ? 'Web Companion' : 'Open Web Companion'}</span>
            <SessionIcon name="external" />
          </button>
          {!direct && (
            <button className="quiet v617-continue" type="button" onClick={onContinue}>
              Continue in popup <SessionIcon name="arrow" />
            </button>
          )}
        </div>
        <SessionShare
          invitation={invitation}
          inlineLink={direct}
          heading={direct ? 'Connect another device' : 'Share session'}
        />
      </section>
      {direct ? (
        <footer className="v617-session-footer v617-compact-footer">
          {captureStatus !== 'Audio off · Video off' && (
            <span className="v617-compact-capture" role="status">
              {captureStatus}
            </span>
          )}
          <button className="quiet v617-session-controls" type="button" onClick={onContinue}>
            <SessionIcon name="controls" /> Session controls
          </button>
          <button className="quiet" type="button" onClick={onEnd}>
            <SessionIcon name="power" /> End session
          </button>
        </footer>
      ) : (
        <SessionFooter captureStatus={captureStatus} onEnd={onEnd} />
      )}
    </>
  );
}

export function SessionShareDialog({
  onClose,
  invitation,
  inlineLink = false,
}: {
  onClose: () => void;
  invitation?: SessionInvitation | undefined;
  inlineLink?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      if (dialog?.open) dialog.close();
    };
  }, []);
  return (
    <dialog
      className="v617-share-dialog"
      ref={ref}
      aria-labelledby={id}
      onClose={() => {
        if (!ref.current?.open) onClose();
      }}
    >
      <div className="v617-dialog-head">
        <h2 id={id}>Share session</h2>
        <button
          className="icon"
          type="button"
          aria-label="Close share session"
          onClick={() => ref.current?.close()}
        >
          <SessionIcon name="close" />
        </button>
      </div>
      <SessionShare invitation={invitation} heading="Invite link" inlineLink={inlineLink} />
    </dialog>
  );
}

export function SessionCreating({
  onCancel,
  reconnecting = false,
  onEnd,
}: {
  onCancel: () => void;
  reconnecting?: boolean;
  onEnd?: () => void;
}) {
  return (
    <>
      <section className="v617-session-content">
        <div className="v617-session-loading" role="status">
          <span className="pre-spinner" aria-hidden="true" />
          <h2>{reconnecting ? 'Reconnecting session…' : 'Creating session…'}</h2>
          <p>
            {reconnecting
              ? 'Restoring the connection to your existing session.'
              : 'Establishing a secure session with your server.'}
          </p>
        </div>
        <div className="pre-progress" aria-hidden="true" />
        <div className="pre-actions">
          <button className="quiet pre-secondary" type="button" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </section>
      {reconnecting && onEnd && <SessionFooter captureStatus="Capture suspended" onEnd={onEnd} />}
    </>
  );
}

export function SessionCreationFailed({
  onRetry,
  onSupport,
  busy,
  notice,
}: {
  onRetry: () => void;
  onSupport: () => void;
  busy: boolean;
  notice: string;
}) {
  return (
    <section className="v617-session-content">
      <div className="pre-heading">
        <h2>Couldn’t create session</h2>
        <p>
          Your saved configuration and preferences are unchanged. Try again or check the server
          connection.
        </p>
      </div>
      {notice && (
        <p className="v617-error" role="alert">
          {notice}
        </p>
      )}
      <div className="pre-actions">
        <button className="primary" type="button" disabled={busy} onClick={onRetry}>
          <SessionIcon name="refresh" /> Try again
        </button>
        <button className="quiet pre-secondary" type="button" onClick={onSupport}>
          Troubleshooting <SessionIcon name="wrench" />
        </button>
      </div>
    </section>
  );
}

function SessionFooter({ captureStatus, onEnd }: { captureStatus: string; onEnd: () => void }) {
  return (
    <footer className="v617-session-footer">
      <span>{captureStatus}</span>
      <button className="quiet" type="button" onClick={onEnd}>
        End session
      </button>
    </footer>
  );
}

// The current transport can end an invalidated session but cannot restore it.
// Only an existing-session transport or the isolated UI fixture supplies onReconnect.
export function SessionDisconnected({
  onReconnect,
  onCreate,
  onSupport,
  onEnd,
  busy,
}: {
  onReconnect?: () => void;
  onCreate?: () => void;
  onSupport: () => void;
  onEnd?: () => void;
  busy: boolean;
}) {
  return (
    <>
      <section className="v617-session-content">
        <div className="pre-heading">
          <h2>Session disconnected</h2>
          <p>
            {onReconnect
              ? 'The connection to your session was interrupted. Reconnect to continue.'
              : 'Connection lost. The previous session is no longer connected. Create a new session to continue.'}
          </p>
        </div>
        <div className="v617-reconnect-note">
          <SessionIcon name="shield" />
          <div>
            <strong>
              {onReconnect ? 'Authorization required after reconnect' : 'Authorization required'}
            </strong>
            Capture will not restart automatically.
          </div>
        </div>
        <div className="pre-actions">
          <button
            className="primary"
            type="button"
            disabled={busy || (!onReconnect && !onCreate)}
            onClick={onReconnect ?? onCreate}
          >
            <SessionIcon name="refresh" /> {onReconnect ? 'Reconnect session' : 'Create session'}
          </button>
          <button className="quiet pre-secondary" type="button" onClick={onSupport}>
            Troubleshooting <SessionIcon name="wrench" />
          </button>
        </div>
      </section>
      {onEnd && <SessionFooter captureStatus="Capture suspended" onEnd={onEnd} />}
    </>
  );
}

export function SessionEndDialog({
  onCancel,
  onConfirm,
}: {
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  const id = useId();
  const descriptionId = useId();
  useEffect(() => {
    // V6.17 uses a regular viewport overlay, not a top-layer dialog. Preserve
    // modal accessibility explicitly: inert background and restored focus.
    const previous = document.activeElement;
    const siblings = Array.from(document.body.children)
      .filter((element): element is HTMLElement => element instanceof HTMLElement)
      .filter((element) => element !== ref.current);
    const inertStates = siblings.map((element) => [element, element.inert] as const);
    cancel.current?.focus();
    for (const [element] of inertStates) element.inert = true;
    return () => {
      for (const [element, inert] of inertStates) element.inert = inert;
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  return createPortal(
    <div
      className="v617-end-dialog"
      ref={ref}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          onCancel();
        } else if (event.key === 'Tab') {
          const first = cancel.current;
          const last = confirm.current;
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last?.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first?.focus();
          }
        }
      }}
    >
      <section
        className="v617-end-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        aria-describedby={descriptionId}
      >
        <h2 id={id}>End session for everyone?</h2>
        <p id={descriptionId}>
          Capture will stop, all connected viewers will disconnect, and the invitation will expire.
          Temporary session content will be cleared. Saved preferences and retained history are
          unchanged.
        </p>
        <div className="v617-end-actions">
          <button type="button" ref={cancel} onClick={onCancel}>
            Cancel
          </button>
          <button
            className="primary v617-destructive"
            type="button"
            ref={confirm}
            onClick={onConfirm}
          >
            End session
          </button>
        </div>
      </section>
    </div>,
    document.body,
  );
}

export function SessionEnding() {
  return (
    <section className="v617-session-content v617-terminal-content" aria-busy="true">
      <h2 role="status">Ending session…</h2>
      <p>Stopping capture and clearing the session.</p>
    </section>
  );
}

type EndedProfile = { id: string; name: string; starter?: boolean; description?: string };

export function SessionEnded({
  profiles,
  profileId,
  onProfile,
  onCreate,
  onManageProfiles,
  onCompanion,
  disabled,
  error,
}: {
  profiles: readonly EndedProfile[];
  profileId: string | null;
  onProfile: (id: string | null) => void;
  onCreate: () => void;
  onManageProfiles?: () => void;
  onCompanion: () => void;
  disabled: boolean;
  error?: string;
}) {
  const id = useId();
  const selected = profiles.find((profile) => profile.id === profileId);
  const starters = profiles.filter((profile) => profile.starter);
  const saved = profiles.filter((profile) => !profile.starter);
  const option = (profile: EndedProfile) => (
    <option key={profile.id} value={profile.id}>
      {profile.name}
    </option>
  );
  return (
    <section className="v617-session-content v617-terminal-content">
      <div className="v617-ended-heading">
        <h2>Session ended</h2>
        <p>Capture stopped and temporary session content cleared.</p>
      </div>
      <div className="v617-ended-profile">
        <div className="pre-profile-label">
          <label htmlFor={id}>Context profile</label>
          {onManageProfiles && (
            <button className="pre-manage" type="button" onClick={onManageProfiles}>
              Manage profiles <SessionIcon name="external" />
            </button>
          )}
        </div>
        <div className="v617-ended-select">
          <span aria-hidden="true">
            <SessionIcon name={selected ? 'folder' : 'spark'} />
          </span>
          <select
            id={id}
            aria-describedby={id + '-help'}
            value={profileId ?? ''}
            onChange={(event) => onProfile(event.currentTarget.value || null)}
          >
            <option value="">General assistance</option>
            {starters.length > 0 && (
              <optgroup label="Starter profiles">{starters.map(option)}</optgroup>
            )}
            {saved.length > 0 && <optgroup label="Your profiles">{saved.map(option)}</optgroup>}
          </select>
        </div>
        <p id={id + '-help'} className="pre-helper" aria-live="polite">
          {selected?.description ??
            (selected
              ? 'Use the selected saved context profile.'
              : 'Start without additional context.')}
        </p>
      </div>
      {error && (
        <p role="alert" className="v617-error">
          {error}
        </p>
      )}
      <button className="primary" type="button" disabled={disabled} onClick={onCreate}>
        Create session
      </button>
      <button className="quiet v617-terminal-companion" type="button" onClick={onCompanion}>
        Open Web Companion <SessionIcon name="external" />
      </button>
    </section>
  );
}
