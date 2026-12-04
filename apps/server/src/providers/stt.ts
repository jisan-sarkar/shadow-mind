import { observeUsage } from '../history/usage.js';
import type { LanguageHint } from '@shadow-mind/shared';
import { LIMITS } from '@shadow-mind/shared';
import { z } from 'zod';
import { AppError } from '../lib/errors.js';
import { ProviderTransport, readProviderText } from './types.js';
import type { ProviderSettings, SpeechProvider } from './types.js';

export class CompatibleSpeechProvider implements SpeechProvider {
  readonly #transport: ProviderTransport;
  constructor(private readonly settings: ProviderSettings) {
    this.#transport = new ProviderTransport(settings);
  }
  async transcribe(wav: Uint8Array, signal: AbortSignal, language?: LanguageHint): Promise<string> {
    const form = new FormData();
    form.set('model', this.settings.model);
    if (language) {
      if (this.settings.model === 'gpt-transcribe') form.append('languages[]', language);
      else form.set('language', language);
    }
    form.set('response_format', 'json');
    form.set('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'segment.wav');
    const response = await this.#transport.post('audio/transcriptions', form, signal);
    let body = '';
    for await (const part of readProviderText(response, 64 * 1024)) body += part;
    const value: unknown = JSON.parse(body);
    observeUsage(value);
    const parsed = z.object({ text: z.string().max(LIMITS.maxTextChars) }).safeParse(value);
    if (!parsed.success) throw new AppError('PROVIDER_UNAVAILABLE');
    return parsed.data.text.trim();
  }
}
