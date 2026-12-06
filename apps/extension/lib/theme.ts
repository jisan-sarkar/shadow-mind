import { useEffect, useRef, useState } from 'react';
import {
  answerSizes,
  defaultAppearance,
  overlaySizes,
  readAppearance,
  themes,
} from '@shadow-mind/shared';
import type { Appearance } from '@shadow-mind/shared';

export const themeKey = 'appearance';
export const overlayGeometryKey = 'overlayGeometry';

export function readOverlayGeometry(value: unknown, appearance: unknown) {
  if (!value || typeof value !== 'object') return undefined;
  const saved = value as Record<string, unknown>;
  const { x, y, width } = saved;
  if (
    typeof x !== 'number' ||
    !Number.isFinite(x) ||
    x < 0 ||
    x > 100000 ||
    typeof y !== 'number' ||
    !Number.isFinite(y) ||
    y < 0 ||
    y > 100000 ||
    typeof width !== 'number' ||
    !Number.isFinite(width) ||
    width < 280 ||
    width > 600 ||
    saved.overlaySize !== readAppearance(appearance).overlaySize ||
    saved.overlayReset !== overlayResetToken(appearance)
  )
    return undefined;
  return { x: Math.round(x), y: Math.round(y), width: Math.round(width) };
}

// Local overlay reset generation, carried with the appearance record in one write.
export function overlayResetToken(value: unknown): string | undefined {
  if (!value || typeof value !== 'object' || !('overlayReset' in value)) return undefined;
  return typeof value.overlayReset === 'string' ? value.overlayReset : undefined;
}

export const overlayDimensions = {
  compact: [300, 440],
  medium: [360, 440],
  large: [480, 440],
} as const;

function readStoredAppearance(value: unknown): Appearance {
  if (value === undefined || themes.some((theme) => theme === value)) return readAppearance(value);
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid appearance preferences.');
  const saved = value as Record<string, unknown>;
  if (
    (saved.theme !== undefined && !themes.some((theme) => theme === saved.theme)) ||
    (saved.answerSize !== undefined && !answerSizes.some((size) => size === saved.answerSize)) ||
    (saved.overlaySize !== undefined && !overlaySizes.some((size) => size === saved.overlaySize))
  )
    throw new Error('Invalid appearance preferences.');
  return readAppearance(value);
}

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
        try {
          setAppearance({ ...readStoredAppearance(changes[themeKey].newValue), theme: 'dark' });
          setAppearanceReady(true);
          setAppearanceLoadFailed(false);
        } catch {
          setAppearanceReady(false);
          setAppearanceLoadFailed(true);
        }
      }
    };
    chrome.storage.onChanged.addListener(change);
    void chrome.storage.local
      .get(themeKey)
      .then((result) => {
        if (current && !changed) {
          setAppearance({ ...readStoredAppearance(result[themeKey]), theme: 'dark' });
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

  function selectAppearance(
    patch: Partial<Pick<Appearance, 'answerSize' | 'overlaySize' | 'overlayOpacity'>>,
    resetGeometry = false,
  ) {
    const write = writes.current
      .catch(() => {})
      .then(async () => {
        const stored = await chrome.storage.local.get(themeKey);
        const next: Appearance = {
          ...readStoredAppearance(stored[themeKey]),
          ...patch,
          theme: 'dark',
        };
        const token = resetGeometry ? crypto.randomUUID() : overlayResetToken(stored[themeKey]);
        await chrome.storage.local.set({
          [themeKey]: { ...next, ...(token && { overlayReset: token }) },
        });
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
