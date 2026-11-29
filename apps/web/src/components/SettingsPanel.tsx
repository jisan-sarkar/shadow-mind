import type { Theme } from '../lib/storage';
export function SettingsPanel({
  theme,
  onChange,
}: {
  theme: Theme;
  onChange: (value: Theme) => void;
}) {
  return (
    <label className="theme-control">
      Appearance{' '}
      <select value={theme} onChange={(event) => onChange(event.target.value as Theme)}>
        <option value="system">System</option>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
      </select>
    </label>
  );
}
