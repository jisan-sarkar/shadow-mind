import { useEffect, useRef, useState } from 'react';
import { commands } from '../lib/commands';
import '../assets/shortcuts-v617.css';

type ShortcutId = keyof typeof commands;
type ShortcutItem = { id: ShortcutId; icon: string };

const essentialShortcuts = [
  { id: 'assistant-toggle', icon: 'session' },
  { id: 'generate-answer', icon: 'answer' },
  { id: 'stop-generation', icon: 'stop' },
  { id: 'regenerate-answer', icon: 'regenerate' },
  { id: 'end-session', icon: 'power' },
  { id: 'audio-toggle', icon: 'audio' },
  { id: 'video-toggle', icon: 'video' },
  { id: 'capture-and-answer', icon: 'screenshot' },
] as const satisfies readonly ShortcutItem[];

const moreShortcuts = [
  { id: 'capture-attachment', icon: 'attachment' },
  { id: 'analyze-selection', icon: 'selection' },
  { id: 'focus-ask', icon: 'ask' },
  { id: 'toggle-overlay', icon: 'overlay' },
  { id: 'open-companion', icon: 'companion' },
] as const satisfies readonly ShortcutItem[];

const iconPaths: Record<string, string[]> = {
  chevron: ['m6 9 6 6 6-6'],
  shield: ['M12 3l8 3v6c0 5-8 9-8 9s-8-4-8-9V6z'],
  copy: ['M8 8h12v12H8zM16 8V4H4v12h4'],
  keyboard: [
    'M4 6h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z',
    'M6 10h.01M9 10h.01M12 10h.01M15 10h.01M18 10h.01M7 14h10',
  ],
  session: ['M9 6v12l10-6-10-6Z', 'M5 6v12'],
  answer: [
    'M12 3 13.8 9.2 20 11l-6.2 1.8L12 19l-1.8-6.2L4 11l6.2-1.8L12 3Z',
    'm19 14 .8 2.2L22 17l-2.2.8L19 20l-.8-2.2L16 17l2.2-.8L19 14Z',
  ],
  stop: ['M6 6h12v12H6z'],
  regenerate: ['M20 7v5h-5', 'M20 12a8 8 0 0 0-14-5L4 9', 'M4 17v-5h5', 'M4 12a8 8 0 0 0 14 5l2-2'],
  power: ['M12 2v10', 'M5.6 5.6a9 9 0 1 0 12.8 0'],
  audio: [
    'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Z',
    'M5 11v1a7 7 0 0 0 14 0v-1',
    'M12 19v3',
    'M8 22h8',
  ],
  video: [
    'M3 7a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z',
    'm16 10 5-3v10l-5-3',
  ],
  screenshot: [
    'M8 3H5a2 2 0 0 0-2 2v3',
    'M16 3h3a2 2 0 0 1 2 2v3',
    'M21 16v3a2 2 0 0 1-2 2h-3',
    'M8 21H5a2 2 0 0 1-2-2v-3',
  ],
  attachment: ['m8 12.5 6.7-6.7a3.2 3.2 0 0 1 4.5 4.5l-8.5 8.5a5 5 0 0 1-7.1-7.1l8.1-8.1'],
  selection: ['M4 5h16M12 5v14M8 19h8'],
  ask: ['M4 4h16v13H9l-5 4z'],
  overlay: ['M4 4h16v16H4z', 'M4 9h16', 'M9 9v11'],
  companion: ['M3 5h18v12H3z', 'M8 21h8', 'M12 17v4'],
  info: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z', 'M12 11v5', 'M12 7h.01'],
  external: ['M14 4h6v6', 'm20 4-9 9', 'M18 13v6a1 1 0 0 1-1 1H5a2 2 0 0 1-2-2V7a1 1 0 0 1 1-1h6'],
};

function ShortcutIcon({ name }: { name: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {(iconPaths[name] ?? []).map((path, index) => (
        <path key={index} d={path} />
      ))}
    </svg>
  );
}

const managerAddress = 'chrome://extensions/shortcuts';

type AssignmentState =
  { status: 'loading' | 'unavailable' } | { status: 'ready'; bindings: Record<string, string> };

export function ShortcutSettings() {
  const [state, setState] = useState<AssignmentState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [managerOpen, setManagerOpen] = useState(false);
  const [openError, setOpenError] = useState(false);
  const managerDialog = useRef<HTMLDialogElement>(null);
  const [opening, setOpening] = useState(false);
  const [copyNotice, setCopyNotice] = useState('');
  const manage = useRef<HTMLButtonElement>(null);
  const address = useRef<HTMLInputElement>(null);
  const retryFocus = useRef(false);

  useEffect(() => {
    let current = true;
    let revision = 0;
    const refresh = async () => {
      const request = ++revision;
      setState({ status: 'loading' });
      try {
        if (!chrome.commands?.getAll) throw new Error('Browser commands unavailable.');
        const result = await chrome.commands.getAll();
        if (!current || request !== revision) return;
        setState({
          status: 'ready',
          bindings: Object.fromEntries(
            result.flatMap(({ name, shortcut }) => (name ? [[name, shortcut ?? '']] : [])),
          ),
        });
      } catch {
        if (current && request === revision) setState({ status: 'unavailable' });
      }
    };
    const visible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    const focus = () => void refresh();
    void refresh();
    window.addEventListener('focus', focus);
    document.addEventListener('visibilitychange', visible);
    return () => {
      current = false;
      window.removeEventListener('focus', focus);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [attempt]);

  useEffect(() => {
    if (state.status === 'loading' || !retryFocus.current) return;
    retryFocus.current = false;
    manage.current?.focus();
  }, [state.status]);

  useEffect(() => {
    if (!managerOpen) return;
    const dialog = managerDialog.current;
    if (!dialog) return;
    dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, [managerOpen]);

  function showShortcutManager() {
    setCopyNotice('');
    setOpenError(false);
    setManagerOpen(true);
  }

  async function openShortcutManager() {
    if (opening) return;
    setOpening(true);
    setOpenError(false);
    setCopyNotice('');
    try {
      await chrome.tabs.create({ url: managerAddress });
      setManagerOpen(false);
    } catch {
      setOpenError(true);
    } finally {
      setOpening(false);
    }
  }

  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(managerAddress);
      setCopyNotice('Address copied.');
    } catch {
      address.current?.focus();
      address.current?.select();
      setCopyNotice('Could not copy automatically. Copy the selected address manually.');
    }
  }

  const assignedCount =
    state.status === 'ready'
      ? Object.keys(commands).filter((id) => Boolean(state.bindings[id])).length
      : null;
  const missingCount =
    state.status === 'ready'
      ? Object.keys(commands).filter((id) => !Object.hasOwn(state.bindings, id)).length
      : 0;
  const renderRows = (items: readonly ShortcutItem[]) => (
    <dl className="shortcut-list">
      {items.map(({ id, icon }) => {
        const assigned = state.status === 'ready' ? state.bindings[id] : undefined;
        // A missing command entry is unknown, not evidence that Chrome left it unassigned.
        const bindingState =
          state.status !== 'ready'
            ? state.status
            : assigned === undefined
              ? 'unavailable'
              : assigned
                ? 'assigned'
                : 'unassigned';
        const keys = assigned ? assigned.split(/\s*\+\s*/) : [];
        const label =
          bindingState === 'assigned'
            ? 'Shortcut: ' + assigned
            : bindingState === 'unassigned'
              ? 'Unassigned'
              : 'Assignment unknown';
        return (
          <div className="shortcut-row b10-row" data-command-id={id} key={id}>
            <span className="shortcut-row-icon">
              <ShortcutIcon name={icon} />
            </span>
            <div className="shortcut-row-copy">
              <dt>{commands[id].name}</dt>
              <dd>{commands[id].description}</dd>
            </div>
            <dd
              className="shortcut-row-binding b10-keys"
              data-state={bindingState}
              aria-label={label}
            >
              {bindingState === 'assigned' ? (
                keys.map((key, index) => <kbd key={index}>{key || '+'}</kbd>)
              ) : (
                <span className="b10-unassigned">
                  {bindingState === 'unassigned' ? 'Unassigned' : '—'}
                </span>
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );

  return (
    <section className="shortcut-settings b10-shortcuts" aria-labelledby="shortcut-heading">
      <header className="shortcut-page-heading">
        <div className="shortcut-heading-copy">
          <h2 id="shortcut-heading">Keyboard Shortcuts</h2>
          <p>Quick access to session actions.</p>
        </div>
      </header>
      <section className="b10-assignment" aria-label="Browser assignments">
        <div className="b10-assignment-top">
          <div className="b10-assignment-copy">
            <strong>Browser assignments</strong>
            <small role="status">
              {assignedCount === null
                ? state.status === 'loading'
                  ? 'Reading browser shortcuts…'
                  : 'Could not read assignments'
                : assignedCount +
                  ' of ' +
                  Object.keys(commands).length +
                  ' commands assigned' +
                  (missingCount ? ' · ' + missingCount + ' unknown' : '')}
            </small>
          </div>
          <button
            ref={manage}
            className="primary shortcut-manage-button"
            type="button"
            disabled={opening}
            onClick={showShortcutManager}
          >
            Manage shortcuts <ShortcutIcon name="external" />
          </button>
        </div>
        <small>Change key assignments in your browser.</small>
        {state.status === 'ready' && missingCount > 0 && (
          <div className="b10-status" data-state="unavailable" role="alert">
            <span>Some registered commands were not returned by Chrome.</span>
            <button
              type="button"
              className="quiet"
              onClick={() => {
                retryFocus.current = true;
                setState({ status: 'loading' });
                setAttempt((value) => value + 1);
              }}
            >
              Retry
            </button>
          </div>
        )}
        {state.status !== 'ready' && (
          <div
            className="b10-status"
            data-state={state.status}
            role={state.status === 'unavailable' ? 'alert' : 'status'}
          >
            <ShortcutIcon name={state.status === 'loading' ? 'regenerate' : 'info'} />
            <span>
              {state.status === 'loading'
                ? 'Loading assignments…'
                : 'Browser assignments are unavailable.'}
            </span>
            {state.status === 'unavailable' && (
              <button
                type="button"
                className="quiet"
                onClick={() => {
                  retryFocus.current = true;
                  setState({ status: 'loading' });
                  setAttempt((value) => value + 1);
                }}
              >
                Retry
              </button>
            )}
          </div>
        )}

      </section>
      <section className="shortcut-essential-card" aria-labelledby="shortcut-essential-heading">
        <h3 id="shortcut-essential-heading">Essential shortcuts</h3>
        <section className="b10-group" aria-label="Session">
          <h4>Session</h4>
          {renderRows(essentialShortcuts.slice(0, 5))}
        </section>
        <section className="b10-group" aria-label="Capture">
          <h4>Capture</h4>
          {renderRows(essentialShortcuts.slice(5))}
        </section>
      </section>
      <details className="shortcut-more-card b10-more">
        <summary>
          <ShortcutIcon name="keyboard" />
          <span className="shortcut-more-copy">
            <strong>More shortcuts</strong>
            <small>5 additional commands</small>
          </span>
          <span className="b10-chevron">
            <ShortcutIcon name="chevron" />
          </span>
        </summary>
        <div className="shortcut-more-content">
          <section className="b10-group" aria-label="Capture">
            <h4>Capture</h4>
            {renderRows(moreShortcuts.slice(0, 2))}
          </section>
          <section className="b10-group" aria-label="Interface">
            <h4>Interface</h4>
            {renderRows(moreShortcuts.slice(2))}
          </section>
        </div>
      </details>
      <p className="b10-permission">
        <ShortcutIcon name="shield" />
        <span>
          Shortcuts follow the same session permissions and capture authorization requirements as
          on-screen controls.
        </span>
      </p>
      <details className="b10-help">
        <summary>
          <ShortcutIcon name="info" /> Having trouble with shortcuts?{' '}
          <span className="b10-chevron">
            <ShortcutIcon name="chevron" />
          </span>
        </summary>
        <p>
          Check that the command is assigned, is not conflicting with another shortcut, and that the
          current session supports the requested action. Check assignments in{' '}
          <button
            type="button"
            className="shortcut-inline-link"
            disabled={opening}
            onClick={showShortcutManager}
          >
            browser settings
          </button>
          .
        </p>
      </details>
      {managerOpen && (
        <dialog
          ref={managerDialog}
          className="b10-manager-dialog"
          aria-labelledby="b10-manager-title"
          onCancel={(event) => {
            event.preventDefault();
            if (!opening) setManagerOpen(false);
          }}
        >
          <h2 id="b10-manager-title">Manage browser shortcuts</h2>
          <p>
            Open this address in Chrome to assign or change Shadow Mind shortcuts. The installed
            extension can read updated browser assignments when you return.
          </p>
          <div className="b10-address">
            <label htmlFor="shortcut-manager-address">Browser settings address</label>
            <input
              ref={address}
              id="shortcut-manager-address"
              readOnly
              value={managerAddress}
              onClick={(event) => event.currentTarget.select()}
            />
            <button type="button" onClick={() => void copyAddress()}>
              <ShortcutIcon name="copy" /> Copy address
            </button>
            {copyNotice && <small role="status">{copyNotice}</small>}
            {openError && (
              <p role="alert">Could not open Chrome shortcuts. Open this address manually.</p>
            )}
          </div>
          <div className="b10-manager-actions">
            <button type="button" disabled={opening} onClick={() => void openShortcutManager()}>
              {opening ? 'Opening…' : 'Open browser settings'}
            </button>
            <button
              className="primary"
              type="button"
              disabled={opening}
              onClick={() => setManagerOpen(false)}
            >
              Close
            </button>
          </div>
        </dialog>
      )}
    </section>
  );
}
