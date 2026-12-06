export const screenshotQualityKey = 'shadow-mind.screenshot-quality';
export const screenshotQualities = { compact: 0.64, balanced: 0.78, detailed: 0.89 } as const;
export type ScreenshotQuality = keyof typeof screenshotQualities;

export function parseScreenshotQuality(value: unknown): ScreenshotQuality {
  return typeof value === 'string' && Object.hasOwn(screenshotQualities, value)
    ? (value as ScreenshotQuality)
    : 'balanced';
}

// Settings must distinguish a failed read from an absent preference.
// Capture callers retain the safe default when storage is unavailable.
export function parseStoredScreenshotQuality(value: unknown): ScreenshotQuality {
  if (
    value !== undefined &&
    (typeof value !== 'string' || !Object.hasOwn(screenshotQualities, value))
  )
    throw new Error('Saved screenshot quality is invalid.');
  return parseScreenshotQuality(value);
}

export async function readStoredScreenshotQuality(): Promise<ScreenshotQuality> {
  const stored = await chrome.storage.local.get(screenshotQualityKey);
  return parseStoredScreenshotQuality(stored[screenshotQualityKey]);
}

export async function readScreenshotQuality(): Promise<ScreenshotQuality> {
  try {
    return await readStoredScreenshotQuality();
  } catch {
    return 'balanced';
  }
}

export async function saveScreenshotQuality(value: ScreenshotQuality) {
  await chrome.storage.local.set({ [screenshotQualityKey]: value });
}
