import { useEffect, useState } from 'react';
import { shortcutGroups } from '../lib/commands';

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
  return (
    <section aria-labelledby="shortcut-heading">
      <h2 id="shortcut-heading">Keyboard Shortcuts</h2>
      <p>
        View actual browser assignments. Customize or assign unused commands in Chrome, then return
        here to see the changes.
      </p>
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
      {unavailable && <p role="alert">Chrome could not report shortcut assignments.</p>}
      {Object.entries(shortcutGroups).map(([name, entries]) => (
        <fieldset className="shortcut-group" key={name}>
          <legend>{name}</legend>
          <dl className="shortcut-list">
            {Object.entries(entries).map(([id, command]) => (
              <div key={id}>
                <dt>{command.name}</dt>
                <dd>
                  <kbd>
                    {unavailable
                      ? 'Unavailable'
                      : assignments === null
                        ? 'Loading…'
                        : assignments[id] || 'Unassigned'}
                  </kbd>
                </dd>
                <dd>{command.description}</dd>
              </div>
            ))}
          </dl>
        </fieldset>
      ))}
      {openError && (
        <p role="alert">
          Could not open Chrome shortcuts. Open <code>chrome://extensions/shortcuts</code> in the
          address bar.
        </p>
      )}
    </section>
  );
}
