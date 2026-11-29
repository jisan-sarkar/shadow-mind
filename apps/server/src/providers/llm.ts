import { z } from 'zod';
import { AppError } from '../lib/errors.js';
import { ProviderTransport, readProviderText } from './types.js';
import type { GenerationInput, LanguageProvider, ProviderSettings } from './types.js';

const chunkSchema = z.object({
  choices: z
    .array(
      z.object({
        delta: z.object({ content: z.string().nullish() }),
        finish_reason: z.string().nullish(),
      }),
    )
    .max(1),
});

// SSE records, including CRLF and records split across network chunks.
export async function* decodeCompletion(response: Response): AsyncGenerator<string> {
  let pending = '';
  let data: string[] = [];
  let completed = false;
  for await (const chunk of readProviderText(response, 512 * 1024)) {
    pending += chunk;
    let newline: number;
    while ((newline = pending.indexOf('\n')) >= 0) {
      const line = pending.slice(0, newline).replace(/\r$/, '');
      pending = pending.slice(newline + 1);
      if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
      if (line !== '' || data.length === 0) continue;
      const record = data.join('\n');
      data = [];
      if (record.length > 64 * 1024) throw new AppError('PROVIDER_UNAVAILABLE');
      if (record === '[DONE]') {
        if (!completed) throw new AppError('PROVIDER_UNAVAILABLE');
        return;
      }
      let payload: unknown;
      try {
        payload = JSON.parse(record) as unknown;
      } catch {
        throw new AppError('PROVIDER_UNAVAILABLE');
      }
      const parsed = chunkSchema.safeParse(payload);
      if (!parsed.success) throw new AppError('PROVIDER_UNAVAILABLE');
      const choice = parsed.data.choices[0];
      if (completed && choice) throw new AppError('PROVIDER_UNAVAILABLE');
      if (choice?.delta.content) yield choice.delta.content;
      if (choice?.finish_reason === 'stop' || choice?.finish_reason === 'length') completed = true;
      else if (choice?.finish_reason) throw new AppError('PROVIDER_UNAVAILABLE');
    }
    if (pending.length > 64 * 1024 || data.join('\n').length > 64 * 1024)
      throw new AppError('PROVIDER_UNAVAILABLE');
  }
  throw new AppError('PROVIDER_UNAVAILABLE'); // truncated stream
}

export class CompatibleLanguageProvider implements LanguageProvider {
  readonly #transport: ProviderTransport;
  constructor(private readonly settings: ProviderSettings) {
    this.#transport = new ProviderTransport(settings);
  }
  async *stream(input: GenerationInput, signal: AbortSignal): AsyncGenerator<string> {
    const content = input.image
      ? [
          { type: 'text', text: input.text },
          {
            type: 'image_url',
            image_url: { url: `data:${input.image.mimeType};base64,${input.image.data}` },
          },
        ]
      : input.text;
    const response = await this.#transport.post(
      'chat/completions',
      JSON.stringify({
        model: this.settings.model,
        stream: true,
        max_completion_tokens: 1024,
        store: false,
        messages: [
          { role: 'system', content: input.system },
          { role: 'user', content },
        ],
      }),
      signal,
    );
    const mediaType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
    if (mediaType !== 'text/event-stream') {
      await response.body?.cancel().catch(() => {});
      throw new AppError('PROVIDER_UNAVAILABLE');
    }
    yield* decodeCompletion(response);
  }
}
