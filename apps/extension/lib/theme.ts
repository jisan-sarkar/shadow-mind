import { useCallback, useEffect, useState } from 'react';

export const themes = ['system', 'light', 'dark'] as const;
export type Theme = (typeof themes)[number];
const key = 'appearance';

export function useExtensionTheme() {
  const [theme, setTheme] = useState<Theme>('system');
  const apply = useCallback((value: unknown) => {
    const next = value === 'light' || value === 'dark' ? value : 'system';
    setTheme(next);
    if (next === 'system') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = next;
  }, []);

  useEffect(() => {
    let current = true;
    let changed = false;
    const change = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (current && area === 'local' && changes[key]) {
        changed = true;
        apply(changes[key].newValue);
      }
    };
    chrome.storage.onChanged.addListener(change);
    void chrome.storage.local
      .get(key)
      .then((result) => {
        if (current && !changed) apply(result[key]);
      })
      .catch(() => {});
    return () => {
      current = false;
      chrome.storage.onChanged.removeListener(change);
    };
  }, [apply]);

  async function selectTheme(next: Theme) {
    apply(next);
    try {
      await chrome.storage.local.set({ [key]: next });
    } catch (error) {
      const saved = await chrome.storage.local
        .get(key)
        .catch(() => ({}) as Record<string, unknown>);
      apply(saved[key]);
      throw error;
    }
  }

  return { theme, selectTheme };
}
