import type { AiProvider, SpeechProviderId } from '@shadow-mind/shared';
import { CompatibleLanguageProvider } from '../providers/llm.js';
import { CompatibleSpeechProvider } from '../providers/stt.js';
import { ClaudeProvider, GeminiProvider } from '../providers/native.js';
import type { LanguageProvider, SpeechProvider } from '../providers/types.js';

const catalog = {
  groq: {
    baseUrl: 'https://api.groq.com/openai/v1',
    language: 'qwen/qwen3.8-27b',
    speech: 'whisper-large-v3-turbo',
  },
  openai: {
    baseUrl: 'https://api.openai.com/v1',
    language: 'gpt-5.4-mini',
    speech: 'gpt-transcribe',
  },
  gemini: {
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    language: 'gemini-3.5-flash-lite',
    speech: 'gemini-3.5-flash-lite',
  },
  claude: { baseUrl: 'https://api.anthropic.com/v1', language: 'claude-haiku-5-5' },
} as const;

export function identifyProvider(baseUrl: string): AiProvider | undefined {
  return (Object.keys(catalog) as AiProvider[]).find(
    (provider) => catalog[provider].baseUrl === baseUrl,
  );
}

export const providerCatalog = {
  defaultModel(provider: AiProvider): string {
    return catalog[provider].language;
  },
  language(
    provider: AiProvider,
    apiKey: string,
    timeoutMs: number,
    model?: string,
    endpoint?: string,
  ): LanguageProvider {
    const entry = catalog[provider];
    const settings = {
      apiKey,
      timeoutMs,
      baseUrl: endpoint ?? entry.baseUrl,
      model: model ?? entry.language,
    };
    if (provider === 'gemini') return new GeminiProvider(settings);
    if (provider === 'claude') return new ClaudeProvider(settings);
    return new CompatibleLanguageProvider(settings, undefined, provider !== 'openai');
  },
  speech(
    provider: SpeechProviderId,
    apiKey: string,
    timeoutMs: number,
    model?: string,
  ): SpeechProvider {
    const entry = catalog[provider];
    const settings = { apiKey, timeoutMs, baseUrl: entry.baseUrl, model: model ?? entry.speech };
    if (provider === 'gemini') return new GeminiProvider(settings);
    return new CompatibleSpeechProvider(settings);
  },
};
