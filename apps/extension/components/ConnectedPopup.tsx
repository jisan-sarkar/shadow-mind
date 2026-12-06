import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import { SessionIcon } from './SessionReady';

const icons = {
  audio: 'M3 10h4l5-4v12l-5-4H3zM16 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12',
  video: 'M3 5h18v12H3zM8 21h8M12 17v4',
  screenshot: 'M4 7h4l2-3h4l2 3h4v13H4zM12 10a3 3 0 1 0 0 6 3 3 0 0 0 0-6',
  pause: 'M9 5v14M15 5v14',
  play: 'M8 5v14l11-7z',
  chevron: 'm6 9 6 6 6-6',
  up: 'm6 15 6-6 6 6',
  sliders: 'M4 7h16M4 17h16M8 4v6M16 14v6',
  keyboard: 'M3 6h18v12H3zM6 10h.01M9 10h.01M12 10h.01M15 10h.01M18 10h.01M7 14h10',
  check: 'm5 12 4 4L19 6',
  spark: 'M12 3l2 7 7 2-7 2-2 7-2-7-7-2 7-2z',
  folder: 'M3 6h7l2 2h9v12H3z',
  text: 'M4 5h16M4 12h12M4 19h16',
};

export function ConnectedIcon({ name }: { name: keyof typeof icons }) {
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
      <path d={icons[name]} />
    </svg>
  );
}

type MenuAction = {
  label: string;
  icon: ReactNode;
  action: () => void;
  detail?: string;
  current?: boolean;
  trailingIcon?: ReactNode;
  disabled?: boolean;
};

function PopupMenu({
  id,
  label,
  actions,
  open,
  onClose,
  trigger,
  className = '',
}: {
  id: string;
  label: string;
  actions: MenuAction[];
  open: boolean;
  onClose: (restoreFocus?: boolean) => void;
  trigger: RefObject<HTMLButtonElement | null>;
  className?: string;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    panel.current
      ?.querySelector<HTMLButtonElement>('button:not(:disabled)')
      ?.focus({ preventScroll: true });
    const outside = (event: Event) => {
      if (
        event.target instanceof Node &&
        !panel.current?.contains(event.target) &&
        !trigger.current?.contains(event.target)
      )
        onClose();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose(true);
      } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        const buttons = Array.from(panel.current?.querySelectorAll('button:not(:disabled)') ?? []);
        const index = buttons.findIndex((button) => button === document.activeElement);
        if (index < 0 || !buttons.length) return;
        event.preventDefault();
        const next =
          event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? buttons.length - 1
              : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
        (buttons[next] as HTMLButtonElement | undefined)?.focus();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', key);
    };
  }, [open, onClose, trigger]);
  return (
    <div
      id={id}
      ref={panel}
      hidden={!open}
      className={'b04-popover ' + className}
      aria-label={label}
    >
      {actions.map(({ label, icon, detail, current, trailingIcon, disabled, action }) => (
        <button
          key={label}
          type="button"
          className={current ? 'current' : undefined}
          aria-label={detail ? label : undefined}
          aria-description={detail}
          disabled={disabled}
          onClick={() => {
            onClose(true);
            action();
          }}
        >
          {icon}
          {detail ? (
            <span>
              <strong>{label}</strong>
              <small>{detail}</small>
            </span>
          ) : (
            label
          )}
          {current && <ConnectedIcon name="check" />}
          {trailingIcon}
        </button>
      ))}
    </div>
  );
}

export function ConnectedHeader({
  shareButton,
  moreButton,
  onShare,
  showShare = true,
  shareInMenu = false,
  compactMenu = false,
  statusLabel = 'Connected',
  statusTone = 'good',
  onSettings,
  onHistory,
  onQuickCommands,
  onSupport,
  onAbout,
}: {
  shareButton: RefObject<HTMLButtonElement | null>;
  moreButton?: RefObject<HTMLButtonElement | null>;
  onShare: () => void;
  showShare?: boolean;
  shareInMenu?: boolean;
  compactMenu?: boolean;
  statusLabel?: string;
  statusTone?: 'good' | 'warn' | 'pending';
  onSettings: () => void;
  onHistory: () => void;
  onQuickCommands: () => void;
  onSupport: () => void;
  onAbout: () => void;
}) {
  const [open, setOpen] = useState(false);
  const localTrigger = useRef<HTMLButtonElement>(null);
  const trigger = moreButton ?? localTrigger;
  const menuId = useId();
  const close = useCallback(
    (restoreFocus = false) => {
      setOpen(false);
      if (restoreFocus) trigger.current?.focus({ preventScroll: true });
    },
    [trigger],
  );
  return (
    <header className="pre-header b04-header">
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
        <span className={'pre-status ' + statusTone}>
          <i aria-hidden="true" />
          {statusLabel}
        </span>
        {showShare && (
          <button
            className="icon v617-share-action"
            type="button"
            ref={shareButton}
            aria-label="Share session"
            title="Share session"
            onClick={onShare}
          >
            <SessionIcon name="share" />
          </button>
        )}
        <button
          className="icon"
          type="button"
          aria-label="Settings"
          title="Settings"
          onClick={onSettings}
        >
          <SessionIcon name="settings" />
        </button>
        <button
          ref={trigger}
          className="icon"
          type="button"
          aria-label="More actions"
          title="More actions"
          aria-controls={menuId}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <SessionIcon name="menu" />
        </button>
      </div>
      <PopupMenu
        id={menuId}
        label="More actions"
        className="b04-more"
        open={open}
        onClose={close}
        trigger={trigger}
        actions={[
          ...(shareInMenu
            ? [{ label: 'Share session', icon: <SessionIcon name="share" />, action: onShare }]
            : []),
          { label: 'Session history', icon: <SessionIcon name="history" />, action: onHistory },
          {
            label: compactMenu ? 'Keyboard shortcuts' : 'Quick commands',
            icon: <ConnectedIcon name="keyboard" />,
            action: onQuickCommands,
          },
          ...(!compactMenu ? [
            { label: 'Troubleshooting', icon: <SessionIcon name="wrench" />, action: onSupport },
            { label: 'About & Help', icon: <SessionIcon name="help" />, action: onAbout },
          ] : []),
        ]}
      />
    </header>
  );
}

export function QuickCommandsDialog({
  items,
  onClose,
  onManage,
}: {
  items: readonly { label: string; key: string; assigned: boolean }[];
  onClose: () => void;
  onManage: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const title = useId();
  const description = useId();
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    closeButton.current?.focus();
    return () => {
      if (element.open) element.close();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      className="b04-quick-dialog"
      aria-labelledby={title}
      aria-describedby={description}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <h2 id={title}>Quick commands</h2>
      <p id={description}>Actual shortcut assignments in your installed extension.</p>
      <section className="b04-quick-panel">
        <dl>
          {items.map(({ label, key, assigned }) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{assigned ? <kbd>{key}</kbd> : key}</dd>
            </div>
          ))}
        </dl>
        <button className="quiet" type="button" onClick={onManage}>
          Manage shortcuts
        </button>
      </section>
      <div className="b04-quick-actions">
        <button className="primary" type="button" ref={closeButton} onClick={onClose}>
          Close
        </button>
      </div>
    </dialog>
  );
}

export function CaptureTile({
  input,
  state,
  paused,
  disabled,
  onToggle,
}: {
  input: 'audio' | 'video';
  state: string;
  paused: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  const label = input === 'audio' ? 'Audio' : 'Video';
  const value = paused
    ? 'Paused'
    : state === 'active'
      ? 'On'
      : state === 'off'
        ? 'Off'
        : state === 'authorization'
          ? 'Authorize'
          : state;
  return (
    <button
      type="button"
      disabled={disabled || paused}
      aria-label={label + ' · ' + value}
      aria-pressed={state === 'active' && !paused}
      title={label + ': ' + (paused ? 'paused' : state === 'active' ? 'turn off' : 'turn on')}
      onClick={onToggle}
    >
      <span className="b04-caption">
        <ConnectedIcon name={input} /> {label}
      </span>
      <span className="b04-small">{value}</span>
    </button>
  );
}

export function MasterTile({
  paused,
  disabled,
  onToggle,
}: {
  paused: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className={'master-control' + (paused ? ' primary' : '')}
      aria-label={paused ? 'Resume session' : 'Pause session'}
      disabled={disabled}
      onClick={onToggle}
    >
      <ConnectedIcon name={paused ? 'play' : 'pause'} />
      {paused ? 'Resume' : 'Pause'}
    </button>
  );
}

export function ConnectedMode({
  mode,
  question,
  disabled,
  generating,
  onMode,
  onGenerate,
  onDismiss,
  onOverlay,
  onCompanion,
  onOptions,
  optionsButton,
  overlayVisible,
  overlayDisabled = false,
  directDestinations = false,
  captureStatus,
}: {
  mode: 'automatic' | 'on-demand';
  question: string;
  disabled: boolean;
  generating: boolean;
  onMode: (mode: 'automatic' | 'on-demand') => Promise<unknown>;
  onGenerate: () => Promise<unknown>;
  onDismiss?: () => Promise<unknown>;
  onOverlay: () => void;
  onCompanion: () => void;
  onOptions: () => void;
  optionsButton?: RefObject<HTMLButtonElement | null>;
  overlayVisible: boolean;
  overlayDisabled?: boolean;
  directDestinations?: boolean;
  captureStatus?: string;
}) {
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  const trigger = useRef<HTMLButtonElement>(null);
  const questionId = useId();
  const viewId = useId();
  const close = useCallback((restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) trigger.current?.focus({ preventScroll: true });
  }, []);
  async function run(action: () => Promise<unknown>) {
    if (pending) return;
    setPending(true);
    setNotice('');
    try {
      await action();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not update answer mode.');
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      <div className={'b04-mode-line' + (directDestinations ? ' b04-direct-mode' : '')}>
        {directDestinations && (
          <span className="b04-capture-status" role="status">
            {captureStatus}
          </span>
        )}
        <select
          aria-label="Answer mode"
          value={mode}
          disabled={disabled || pending}
          onChange={(event) => {
            const value = event.currentTarget.value === 'on-demand' ? 'on-demand' : 'automatic';
            setExpanded(false);
            void run(() => onMode(value));
          }}
        >
          <option value="automatic">Automatic answers</option>
          <option value="on-demand">On-demand answers</option>
        </select>
        {!directDestinations && (
          <div className="b04-view-wrap">
            <button
              className="b04-view-button"
              ref={trigger}
              type="button"
              aria-label="Answer view"
              aria-controls={viewId}
              aria-expanded={open}
              onClick={() => setOpen(!open)}
            >
              <SessionIcon name="overlay" /> Answer view <ConnectedIcon name="chevron" />
            </button>
            <PopupMenu
              id={viewId}
              label="Answer view options"
              open={open}
              onClose={close}
              trigger={trigger}
              actions={[
                {
                  label: 'Popup',
                  detail: 'Read answers here',
                  icon: <SessionIcon name="overlay" />,
                  current: true,
                  action: () => {},
                },
                {
                  label: overlayVisible ? 'Hide overlay' : 'In-Tab Overlay',
                  detail: overlayDisabled
                    ? 'Unavailable for this session'
                    : 'Read within the approved tab',
                  icon: <SessionIcon name="overlay" />,
                  action: onOverlay,
                  disabled: overlayDisabled,
                },
                {
                  label: 'Web Companion',
                  detail: 'Open the full workspace',
                  icon: <SessionIcon name="external" />,
                  trailingIcon: <SessionIcon name="external" />,
                  action: onCompanion,
                },
              ]}
            />
          </div>
        )}
        <button
          className="icon"
          type="button"
          ref={optionsButton}
          aria-label="Session options"
          title="Session options"
          onClick={onOptions}
        >
          <ConnectedIcon name="sliders" />
        </button>
      </div>
      {mode === 'on-demand' && directDestinations && question && (
        <section className="b07-detected" aria-label="Detected question">
          <div className="b07-detected-heading">
            <small>Detected question</small>
            {onDismiss && (
              <button type="button" className="quiet" aria-label="Dismiss detected question" title="Dismiss question" disabled={disabled || pending || generating} onClick={() => void run(onDismiss)}>
                <SessionIcon name="close" />
              </button>
            )}
          </div>
          <p dir="auto">{question}</p>
          <button className="primary" type="button" aria-label="Generate Answer" disabled={disabled || pending || generating} onClick={() => void run(onGenerate)}>
            <ConnectedIcon name="spark" /> Generate answer
          </button>
        </section>
      )}
      {mode === 'on-demand' && !directDestinations && (
        <div className="b04-detected">
          <button
            type="button"
            className="b04-question-toggle"
            disabled={!question}
            aria-controls={questionId}
            aria-expanded={expanded && Boolean(question)}
            onClick={() => setExpanded(!expanded)}
          >
            <ConnectedIcon name={expanded ? 'up' : 'chevron'} />
            <span className="b04-question-text">
              <small>Detected question</small>
              <strong dir="auto">{question || 'Waiting for a question…'}</strong>
            </span>
          </button>
          <button
            className="primary"
            type="button"
            aria-label="Generate Answer"
            disabled={!question || disabled || pending || generating}
            onClick={() => void run(onGenerate)}
          >
            Generate
          </button>
          <div
            className="b04-question-full"
            id={questionId}
            hidden={!expanded || !question}
            dir="auto"
          >
            {question}
          </div>
        </div>
      )}
      {notice && (
        <p role="status" className="notice">
          {notice}
        </p>
      )}
    </>
  );
}

export function ConnectedFooter({
  profile,
  onEnd,
  onOverlay,
  onCompanion,
  overlayVisible,
  busy,
}: {
  profile: string;
  onEnd: () => void;
  onOverlay?: () => void;
  onCompanion?: () => void;
  overlayVisible?: boolean;
  busy?: boolean;
}) {
  return (
    <footer className="b04-footer">
      {onOverlay && onCompanion ? (
        <div className="b04-destinations">
          <button
            type="button"
            className="quiet"
            disabled={busy}
            aria-label={overlayVisible ? 'Hide overlay' : 'In-Tab Overlay'}
            onClick={onOverlay}
          >
            <SessionIcon name="overlay" />
            {overlayVisible ? 'Hide overlay' : 'Overlay'}
          </button>
          <button
            type="button"
            className="quiet"
            disabled={busy}
            aria-label="Web Companion"
            onClick={onCompanion}
          >
            <SessionIcon name="monitor" /> Companion
          </button>
        </div>
      ) : (
        <span className="b04-profile" title={profile + ' · Change in Session options'}>
          <ConnectedIcon name={profile === 'General assistance' ? 'spark' : 'folder'} />
          <span dir="auto">{profile}</span>
        </span>
      )}
      <button type="button" className="quiet" onClick={onEnd}>
        End session
      </button>
    </footer>
  );
}

export function ManualCaptureStrip({
  source,
  active,
  paused,
  time,
  levels,
  disabled,
  onToggle,
}: {
  source: 'tab_audio' | 'captions' | 'selection' | 'frame' | undefined;
  active: boolean;
  paused: boolean;
  time: string;
  levels: readonly number[];
  disabled: boolean;
  onToggle: () => void;
}) {
  const label =
    source === 'tab_audio'
      ? 'Tab audio'
      : source === 'captions'
        ? 'Visible captions'
        : source === 'selection'
          ? 'Selected text'
          : source === 'frame'
            ? 'One tab frame'
            : 'Choose an input source';
  const continuous = source === 'tab_audio' || source === 'captions';
  return (
    <div className="b04-manual">
      <div className="b04-manual-row">
        <ConnectedIcon
          name={source === 'tab_audio' ? 'audio' : source === 'captions' ? 'text' : 'screenshot'}
        />
        <strong>{label}</strong>
        <small className={active && continuous ? 'good' : 'muted'}>
          {paused
            ? 'Paused'
            : active && continuous
              ? 'Capturing'
              : source && !continuous
                ? 'One-time input'
                : 'Off'}
        </small>
        {continuous && <small className="muted">{time}</small>}
        <button
          type="button"
          className={'master-control' + (!active ? ' primary' : '')}
          disabled={disabled}
          onClick={onToggle}
          aria-label={active ? 'Pause' : paused ? 'Resume' : 'Start session'}
        >
          <ConnectedIcon name={active ? 'pause' : 'play'} />
          {active ? 'Pause' : paused ? 'Resume' : 'Start'}
        </button>
      </div>
      {source === 'tab_audio' && active && (
        <div
          className="b04-activity-meter"
          role="img"
          aria-label={
            levels.some((level) => level > 0) ? 'Audio detected' : 'No tab audio detected'
          }
        >
          {levels.map((level, index) => (
            <i key={index} style={{ height: Math.min(20, 3 + 28 * level) + 'px' }} />
          ))}
        </div>
      )}
    </div>
  );
}

export function ConnectedEmptyFeed({ paused = false }: { paused?: boolean } = {}) {
  return (
    <div className="b04-feed-empty">
      <span>
        <ConnectedIcon name="spark" />
      </span>
      <strong>No answers yet</strong>
      <p>
        {paused
          ? 'Resume the session to ask AI or enable capture.'
          : 'Ask AI or turn on an authorized input.'}
      </p>
    </div>
  );
}
