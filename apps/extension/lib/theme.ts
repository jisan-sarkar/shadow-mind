import { useEffect, useRef, useState } from 'react';
import { defaultAppearance, readAppearance } from '@shadow-mind/shared';
import type { Appearance } from '@shadow-mind/shared';

export const themeKey = 'appearance';

// Local overlay reset generation, carried with the appearance record in one write.
export function overlayResetToken(value: unknown): string | undefined {
  if (!value || typeof value !== 'object' || !('overlayReset' in value)) return undefined;
  return typeof value.overlayReset === 'string' ? value.overlayReset : undefined;
}

export const overlayDimensions = { compact: [300, 340], medium: [380, 450], large: [480, 540] } as const;

export function useExtensionTheme() {
  const [appearance, setAppearance] = useState<Appearance>({ ...defaultAppearance, theme: 'dark' });
  const writes = useRef(Promise.resolve());
  const [appearanceReady, setAppearanceReady] = useState(false);
  const [appearanceLoadFailed, setAppearanceLoadFailed] = useState(false);
  const [readAttempt, setReadAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    let changed = false;
    setAppearanceReady(false);
    setAppearanceLoadFailed(false);
    const change = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (current && area === 'local' && changes[themeKey]) {
        changed = true;
        setAppearance({ ...readAppearance(changes[themeKey].newValue), theme: 'dark' });
        setAppearanceReady(true);
        setAppearanceLoadFailed(false);
      }
    };
    chrome.storage.onChanged.addListener(change);
    void chrome.storage.local
      .get(themeKey)
      .then((result) => {
        if (current && !changed) {
          setAppearance({ ...readAppearance(result[themeKey]), theme: 'dark' });
          setAppearanceReady(true);
        }
      })
      .catch(() => {
        if (current && !changed) setAppearanceLoadFailed(true);
      });
    return () => {
      current = false;
      chrome.storage.onChanged.removeListener(change);
    };
  }, [readAttempt]);
  useEffect(() => {
    document.documentElement.dataset.theme = 'dark';
    document.documentElement.dataset.answerSize = appearance.answerSize;
  }, [appearance]);

  function selectAppearance(patch: Partial<Pick<Appearance, 'answerSize' | 'overlaySize'>>, resetGeometry = false) {
    const write = writes.current
      .catch(() => {})
      .then(async () => {
        const stored = await chrome.storage.local.get(themeKey);
        const next: Appearance = {
          ...readAppearance(stored[themeKey]),
          ...patch,
          theme: 'dark',
        };
        const token = resetGeometry ? crypto.randomUUID() : overlayResetToken(stored[themeKey]);
        await chrome.storage.local.set({ [themeKey]: { ...next, ...(token && { overlayReset: token }) } });
        setAppearance({ ...next, theme: 'dark' });
      });
    writes.current = write;
    return write;
  }

  return {
    appearance,
    appearanceReady,
    appearanceLoadFailed,
    selectAppearance,
    retryAppearance: () => setReadAttempt((attempt) => attempt + 1),
  };
}
