import { languageFallback } from '../providers/fallback.js';
import { inputImages } from '../providers/types.js';
import type { GenerationInput, LanguageProvider } from '../providers/types.js';
import { currentPrices, currentRouting } from './usage.js';

export type AuthorizedRoute = {
  provider: LanguageProvider;
  maxInputCharacters: number;
  capabilities: { text: true; streaming: true };
};

export function selectRoute(
  input: GenerationInput,
  mode: ReturnType<typeof currentRouting>,
  alternative: AuthorizedRoute | undefined,
) {
  if (
    !alternative ||
    mode === 'fixed' ||
    mode === 'quality' ||
    inputImages(input).length ||
    input.json
  )
    return false;
  if (input.system.length + input.text.length > alternative.maxInputCharacters) return false;
  const complex =
    /(?:architecture|prove|debug|system design|race condition|implementation|knowledgeEvidence|documents":\[\{)/i.test(
      input.text,
    );
  return mode === 'speed' || mode === 'cost' || !complex;
}

export function routeLanguage(
  primary: LanguageProvider,
  alternative: AuthorizedRoute | undefined,
  timeout: number,
  ids?: { provider: string; primary: string; alternative: string },
): LanguageProvider {
  if (!alternative) return primary;
  const alternate = languageFallback(alternative.provider, primary, timeout);
  return {
    stream(input, signal) {
      const mode = currentRouting();
      let allowed = true;
      if (mode === 'cost') {
        const today = new Date().toISOString().slice(0, 10);
        const price = (model?: string) =>
          currentPrices()
            .filter(
              (item) =>
                item.provider === ids?.provider && item.model === model && item.effective <= today,
            )
            .sort((a, b) => b.effective.localeCompare(a.effective))[0];
        const primaryPrice = price(ids?.primary);
        const lightPrice = price(ids?.alternative);
        allowed = Boolean(
          primaryPrice &&
          lightPrice &&
          lightPrice.input <= primaryPrice.input &&
          lightPrice.output <= primaryPrice.output &&
          (lightPrice.input < primaryPrice.input || lightPrice.output < primaryPrice.output),
        );
      }
      return (allowed && selectRoute(input, mode, alternative) ? alternate : primary).stream(
        input,
        signal,
      );
    },
  };
}
