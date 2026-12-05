import { useEffect, useState } from 'react';
import { shortcutGroups } from '../lib/commands';

type ShortcutGroup = keyof typeof shortcutGroups;

const primaryCaptureCommands = ['audio-toggle', 'video-toggle', 'capture-and-answer'];
const secondaryCaptureCommands = ['capture-attachment', 'analyze-selection'];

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

  const renderGroup = (group: ShortcutGroup, commandIds?: readonly string[]) => (
    <div
      className="shortcut-command-group"
      key={group + (commandIds ? commandIds.join('-') : '-all')}
    >
      <h4>{group}</h4>
      <dl className="shortcut-list">
        {Object.entries(shortcutGroups[group])
          .filter(([id]) => !commandIds || commandIds.includes(id))
          .map(([id, command]) => {
            const assigned = assignments?.[id] ?? '';
            const state = unavailable
              ? 'unavailable'
              : assignments === null
                ? 'loading'
                : assigned
                  ? 'assigned'
                  : 'unassigned';

            return (
              <div key={id}>
                <dt>{command.name}</dt>
                <dd className="shortcut-description">{command.description}</dd>
                <dd className="shortcut-binding">
                  <kbd data-state={state}>
                    {unavailable
                      ? 'Unavailable'
                      : assignments === null
                        ? 'Loading…'
                        : assigned || 'Unassigned'}
                  </kbd>
                </dd>
              </div>
            );
          })}
      </dl>
    </div>
  );

  return (
    <section className="shortcut-settings" aria-labelledby="shortcut-heading">
      <header className="shortcut-page-heading">
        <div>
          <h2 id="shortcut-heading">Keyboard Shortcuts</h2>
          <p>Quick access to the actions you use most.</p>
        </div>
        <div className="actions">
          <button
            className="primary"
            type="button"
            onClick={() => {
              setOpenError(false);
              void chrome.tabs
                .create({ url: 'chrome://extensions/shortcuts' })
                .catch(() => setOpenError(true));
            }}
          >
            Manage Shortcuts
          </button>
        </div>
      </header>

      {unavailable && <p role="alert">Chrome could not report shortcut assignments.</p>}
      {openError && (
        <p role="alert">
          Could not open Chrome shortcuts. Enter <code>chrome://extensions/shortcuts</code> in the
          address bar.
        </p>
      )}

      <div className="shortcut-core-card">
        <div className="shortcut-card-heading">
          <h3>Essential shortcuts</h3>
          <span>8 commands</span>
        </div>
        {renderGroup('Session')}
        {renderGroup('Capture', primaryCaptureCommands)}
      </div>

      <details className="shortcut-more-card">
        <summary>
          <span className="shortcut-more-copy">
            <strong>More shortcuts</strong>
            <small>Attachments, selected text and interface actions</small>
          </span>
          <span className="shortcut-more-count">5 more</span>
        </summary>
        <div className="shortcut-more-content">
          {renderGroup('Capture', secondaryCaptureCommands)}
          {renderGroup('Interface')}
        </div>
      </details>

      <p className="shortcut-page-note">Shortcut assignments are managed by Chrome.</p>
    </section>
  );
}
