import { observeUsage, tracingUsage } from '../history/usage.js';
import { inputImages } from './types.js';
import { z } from 'zod';
import { AppError } from '../lib/errors.js';
import { ProviderOutputTruncated, ProviderTransport, readProviderText } from './types.js';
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
const jsonCompletionSchema = z.object({
  choices: z.tuple([
    z.object({
      finish_reason: z.literal('stop'),
      message: z.object({ content: z.string().min(1) }),
    }),
  ]),
});

const usageSchema = z.object({
  prompt_tokens: z.number().int().nonnegative(),
  completion_tokens: z.number().int().nonnegative(),
});
const observedUsageSchema = z.object({
  usage: usageSchema.nullish(),
  x_groq: z.object({ usage: usageSchema.nullish() }).optional(),
});

function readUsage(payload: unknown) {
  const result = observedUsageSchema.safeParse(payload);
  return result.success ? (result.data.usage ?? result.data.x_groq?.usage ?? undefined) : undefined;
}

export type LanguageMetrics = {
  onRequest(): void;
  onUsage(usage: z.infer<typeof usageSchema>): void;
};

// SSE records, including CRLF and records split across network chunks.
export async function* decodeCompletion(
  response: Response,
  requireComplete = false,
  metrics?: LanguageMetrics,
): AsyncGenerator<string> {
  let pending = '';
  let data: string[] = [];
  let finishReason: 'stop' | 'length' | undefined;
  let usage: z.infer<typeof usageSchema> | undefined;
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
        if (usage) metrics?.onUsage(usage);
        if (!finishReason) throw new AppError('PROVIDER_UNAVAILABLE');
        if (requireComplete && finishReason === 'length') throw new ProviderOutputTruncated();
        return;
      }
      let payload: unknown;
      try {
        payload = JSON.parse(record) as unknown;
      } catch {
        throw new AppError('PROVIDER_UNAVAILABLE');
      }
      observeUsage(payload);
      const parsed = chunkSchema.safeParse(payload);
      if (!parsed.success) throw new AppError('PROVIDER_UNAVAILABLE');
      const choice = parsed.data.choices[0];
      if (finishReason && choice) throw new AppError('PROVIDER_UNAVAILABLE');
      if (metrics) usage = readUsage(payload) ?? usage;
      if (choice?.delta.content) yield choice.delta.content;
      if (choice?.finish_reason === 'stop' || choice?.finish_reason === 'length')
        finishReason = choice.finish_reason;
      else if (choice?.finish_reason) throw new AppError('PROVIDER_UNAVAILABLE');
    }
    if (pending.length > 64 * 1024 || data.join('\n').length > 64 * 1024)
      throw new AppError('PROVIDER_UNAVAILABLE');
  }
  throw new AppError('PROVIDER_UNAVAILABLE'); // truncated stream
}

export class CompatibleLanguageProvider implements LanguageProvider {
  readonly #transport: ProviderTransport;
  constructor(
    private readonly settings: ProviderSettings,
    private readonly metrics?: LanguageMetrics,
    private readonly useTemperature = true,
  ) {
    this.#transport = new ProviderTransport(settings);
  }
  async *stream(input: GenerationInput, signal: AbortSignal): AsyncGenerator<string> {
    const images = inputImages(input);
    const content = images.length
      ? [
          { type: 'text', text: input.text },
          ...images.map((image) => ({
            type: 'image_url',
            image_url: { url: `data:${image.mimeType};base64,${image.data}` },
          })),
        ]
      : input.text;
    this.metrics?.onRequest();
    const response = await this.#transport.post(
      'chat/completions',
      JSON.stringify({
        model: this.settings.model,
        stream: !input.json,
        ...(!input.json &&
          tracingUsage() &&
          new URL(this.settings.baseUrl).hostname === 'api.openai.com' && {
            stream_options: { include_usage: true },
          }),
        ...(input.json ? { response_format: { type: 'json_object' } } : {}),
        max_completion_tokens: input.maxOutputTokens ?? 1024,
        ...(!this.useTemperature || input.temperature === undefined
          ? {}
          : { temperature: input.temperature }),
        store: false,
        messages: [
          { role: 'system', content: input.system },
          { role: 'user', content },
        ],
      }),
      signal,
    );
    const mediaType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
    if (input.json && mediaType === 'application/json') {
      let raw = '';
      for await (const chunk of readProviderText(response, 128 * 1024)) raw += chunk;
      let body: unknown;
      try {
        body = JSON.parse(raw);
      } catch {
        throw new AppError('PROVIDER_UNAVAILABLE');
      }
      observeUsage(body);
      const usage = this.metrics && readUsage(body);
      if (usage) this.metrics?.onUsage(usage);
      const result = jsonCompletionSchema.safeParse(body);
      if (!result.success) throw new AppError('PROVIDER_UNAVAILABLE');
      yield result.data.choices[0].message.content;
      return;
    }
    if (input.json || mediaType !== 'text/event-stream') {
      await response.body?.cancel().catch(() => {});
      throw new AppError('PROVIDER_UNAVAILABLE');
    }
    yield* decodeCompletion(response, input.requireComplete, this.metrics);
  }
}
