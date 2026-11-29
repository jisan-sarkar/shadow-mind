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
  async transcribe(wav: Uint8Array, signal: AbortSignal): Promise<string> {
    const form = new FormData();
    form.set('model', this.settings.model);
    form.set('response_format', 'json');
    form.set('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), 'segment.wav');
    const response = await this.#transport.post('audio/transcriptions', form, signal);
    let body = '';
    for await (const part of readProviderText(response, 64 * 1024)) body += part;
    const parsed = z
      .object({ text: z.string().max(LIMITS.maxTextChars) })
      .safeParse(JSON.parse(body));
    if (!parsed.success) throw new AppError('PROVIDER_UNAVAILABLE');
    return parsed.data.text.trim();
  }
}
