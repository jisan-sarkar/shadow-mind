import { defaultAppearance, readAppearance } from '@shadow-mind/shared';
import type { Appearance } from '@shadow-mind/shared';

const appearanceKey = 'shadow-mind.appearance';
export const appearanceChanged = 'shadow-mind-appearance';

export function readWebAppearance(): Appearance {
  try {
    const value = localStorage.getItem(appearanceKey);
    return readAppearance(value ? JSON.parse(value) : localStorage.getItem('shadow-mind.theme'));
  } catch {
    return defaultAppearance;
  }
}

export function saveWebAppearance(value: Appearance) {
  localStorage.setItem(appearanceKey, JSON.stringify(value));
  window.dispatchEvent(new Event(appearanceChanged));
}
