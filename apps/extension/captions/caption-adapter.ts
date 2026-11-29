import { LIMITS } from '@shadow-mind/shared';
export function normalizeCaption(text: string): string | null {
  const normalized = text.replace(/\s+/g, ' ').trim();
  return normalized.length > 0 && normalized.length <= LIMITS.maxTextChars ? normalized : null;
}
