import { useEffect, useState } from 'react';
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
  selection: ['M5 4v16', 'M5 7h13', 'M5 12h10', 'M5 17h13'],
  ask: [
    'M20 11.5a7.5 7.5 0 0 1-7.5 7.5H7l-4 2v-5.5A7.5 7.5 0 1 1 20 11.5Z',
    'M9 10h.01M15 10h.01M9 14h6',
  ],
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
      strokeWidth="1.8"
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

export function ShortcutSettings() {
  const [assignments, setAssignments] = useState<Record<string, string> | null>(null);
  const [openError, setOpenError] = useState(false);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    let current = true;
    let revision = 0;
    const refresh = () => {
      const request = ++revision;
      if (!chrome.commands?.getAll) {
        setUnavailable(true);
        return;
      }
      void chrome.commands
        .getAll()
        .then((result) => {
          if (!current || request !== revision) return;
          setUnavailable(false);
          setAssignments(
            Object.fromEntries(
              result.flatMap(({ name, shortcut }) => (name ? [[name, shortcut ?? '']] : [])),
            ),
          );
        })
        .catch(() => {
          if (current && request === revision) setUnavailable(true);
        });
    };

    refresh();
    window.addEventListener('focus', refresh);
    return () => {
      current = false;
      window.removeEventListener('focus', refresh);
    };
  }, []);

  const openShortcutManager = () => {
    setOpenError(false);
    void chrome.tabs
      .create({ url: 'chrome://extensions/shortcuts' })
      .catch(() => setOpenError(true));
  };

  const renderRows = (items: readonly ShortcutItem[]) => (
    <dl className="shortcut-list">
      {items.map(({ id, icon }) => {
        const assigned = assignments?.[id] ?? '';
        const state = unavailable
          ? 'unavailable'
          : assignments === null
            ? 'loading'
            : assigned
              ? 'assigned'
              : 'unassigned';
        const binding = unavailable
          ? 'Unavailable'
          : assignments === null
            ? 'Loading…'
            : assigned || 'Unassigned';

        return (
          <div className="shortcut-row" data-command-id={id} key={id}>
            <span className="shortcut-row-icon">
              <ShortcutIcon name={icon} />
            </span>
            <div className="shortcut-row-copy">
              <dt>{commands[id].name}</dt>
              <dd>{commands[id].description}</dd>
            </div>
            <dd className="shortcut-row-binding">
              <kbd data-state={state} aria-label={assigned ? `Shortcut: ${assigned}` : binding}>
                {binding}
              </kbd>
            </dd>
          </div>
        );
      })}
    </dl>
  );

  return (
    <section className="shortcut-settings b10-shortcuts" aria-labelledby="shortcut-heading">
      <header className="shortcut-page-heading">
        <div className="shortcut-heading-main">
          <span className="shortcut-heading-icon">
            <ShortcutIcon name="keyboard" />
          </span>
          <div className="shortcut-heading-copy">
            <h2 id="shortcut-heading">Keyboard Shortcuts</h2>
            <p>Quick access to session actions.</p>
          </div>
        </div>
      </header>
      <section className="b10-assignment" aria-label="Browser assignments">
        <div className="b10-assignment-top">
          <div className="b10-assignment-copy">
            <strong>Browser assignments</strong>
            <small role="status">{unavailable ? 'Could not read assignments' : assignments === null ? 'Reading browser shortcuts…' : Object.keys(commands).filter((id) => Boolean(assignments[id])).length + ' of ' + Object.keys(commands).length + ' commands assigned'}</small>
          </div>
          <button className="primary shortcut-manage-button" type="button" onClick={openShortcutManager}>
            Manage Shortcuts <ShortcutIcon name="external" />
          </button>
        </div>
        <small>Change key assignments in your browser.</small>
      </section>

      {unavailable && (
        <p className="shortcut-feedback" role="alert">
          Chrome could not load shortcut assignments. You can still manage them in Chrome.
        </p>
      )}
      {openError && (
        <p className="shortcut-feedback" role="alert">
          Could not open Chrome shortcuts. Enter <code>chrome://extensions/shortcuts</code> in the
          address bar.
        </p>
      )}

      <div className="shortcut-essential-card">
        <h3>Essential shortcuts</h3>
        <section className="b10-group" aria-label="Session"><h4>Session</h4>{renderRows(essentialShortcuts.slice(0, 5))}</section>
        <section className="b10-group" aria-label="Capture"><h4>Capture</h4>{renderRows(essentialShortcuts.slice(5))}</section>
      </div>

      <details className="shortcut-more-card">
        <summary>
          <span className="shortcut-more-copy">
            <strong>More shortcuts</strong>
            <small>5 additional commands</small>
          </span>
        </summary>
        <div className="shortcut-more-content">
          <section className="b10-group" aria-label="Capture"><h4>Capture</h4>{renderRows(moreShortcuts.slice(0, 2))}</section>
          <section className="b10-group" aria-label="Interface"><h4>Interface</h4>{renderRows(moreShortcuts.slice(2))}</section>
        </div>
      </details>

      <div className="shortcut-page-note">
        <ShortcutIcon name="info" />
        <p>
          To assign or change shortcuts, use{' '}
          <button className="shortcut-inline-link" type="button" onClick={openShortcutManager}>
            Chrome's extension shortcuts manager
          </button>
          .
        </p>
      </div>
    </section>
  );
}
