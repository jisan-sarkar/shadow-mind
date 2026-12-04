import { useEffect, useRef, useState } from 'react';
import { defaultAppearance, readAppearance } from '@shadow-mind/shared';
import type { Appearance } from '@shadow-mind/shared';

export const themeKey = 'appearance';

export function useExtensionTheme() {
  const [appearance, setAppearance] = useState<Appearance>({ ...defaultAppearance, theme: 'dark' });
  const writes = useRef(Promise.resolve());
  useEffect(() => {
    let current = true;
    let changed = false;
    const change = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (current && area === 'local' && changes[themeKey]) {
        changed = true;
        setAppearance({ ...readAppearance(changes[themeKey].newValue), theme: 'dark' });
      }
    };
    chrome.storage.onChanged.addListener(change);
    void chrome.storage.local
      .get(themeKey)
      .then((result) => {
        if (current && !changed)
          setAppearance({ ...readAppearance(result[themeKey]), theme: 'dark' });
      })
      .catch(() => {});
    return () => {
      current = false;
      chrome.storage.onChanged.removeListener(change);
    };
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = 'dark';
    document.documentElement.dataset.answerSize = appearance.answerSize;
  }, [appearance]);

  function selectAppearance(patch: Partial<Pick<Appearance, 'answerSize' | 'overlaySize'>>) {
    const write = writes.current
      .catch(() => {})
      .then(async () => {
        const stored = await chrome.storage.local.get(themeKey);
        const next = { ...readAppearance(stored[themeKey]), ...patch };
        await chrome.storage.local.set({ [themeKey]: next });
        setAppearance({ ...next, theme: 'dark' });
      });
    writes.current = write;
    return write;
  }

  return {
    appearance,
    selectAppearance,
  };
}
