export type Theme = 'system' | 'light' | 'dark';
const key = 'shadow-mind.theme';
export function readTheme(): Theme {
  try {
    const value = localStorage.getItem(key);
    return value === 'light' || value === 'dark' ? value : 'system';
  } catch {
    return 'system';
  }
}
export function writeTheme(theme: Theme): void {
  try {
    localStorage.setItem(key, theme);
  } catch {
    /* Preferences are optional. */
  }
}
