import { useEffect, useState } from 'react';
import { answerSizes, defaultAppearance, themes } from '@shadow-mind/shared';
import type { Appearance } from '@shadow-mind/shared';
import { appearanceChanged, readWebAppearance, saveWebAppearance } from '../lib/storage';

export function AppearanceSettings({ expanded = false }: { expanded?: boolean }) {
  const [appearance, setAppearance] = useState(readWebAppearance);
  const [error, setError] = useState(false);
  useEffect(() => {
    const refresh = () => setAppearance(readWebAppearance());
    window.addEventListener(appearanceChanged, refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener(appearanceChanged, refresh);
      window.removeEventListener('storage', refresh);
    };
  }, []);
  function save(next: Appearance) {
    try {
      saveWebAppearance(next);
      setError(false);
    } catch {
      setError(true);
    }
  }
  return (
    <details className="viewer-appearance" open={expanded || undefined}>
      <summary>{expanded ? 'Theme and reading size' : 'Appearance'}</summary>
      <label>
        Theme
        <select
          value={appearance.theme}
          onChange={(event) => {
            const theme = themes.find((choice) => choice === event.currentTarget.value);
            if (theme) save({ ...appearance, theme });
          }}
        >
          <option value="system">System</option>
          <option value="light">Light</option>
          <option value="dark">Dark</option>
        </select>
      </label>
      <label>
        Answer font size
        <select
          value={appearance.answerSize}
          onChange={(event) => {
            const answerSize = answerSizes.find((choice) => choice === event.currentTarget.value);
            if (answerSize) save({ ...appearance, answerSize });
          }}
        >
          <option value="small">Small</option>
          <option value="medium">Medium</option>
          <option value="large">Large</option>
        </select>
      </label>
      <button type="button" onClick={() => save(defaultAppearance)}>
        Reset appearance
      </button>
      {expanded && (
        <p className="appearance-preview">
          Answer preview. Clear labels and readable code <code>return result</code>.
        </p>
      )}
      {error && <p role="alert">Could not save appearance.</p>}
    </details>
  );
}
