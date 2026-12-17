import type { LanguageHint } from '@shadow-mind/shared';
import type { ProviderIssue } from '@shadow-mind/shared';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import { AppError } from '../lib/errors.js';
import { startAttempt } from '../history/usage.js';

export type ProviderSettings = {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
};
export type ImageContext = {
  signature?: Uint8Array;
  mimeType: 'image/jpeg';
  data: string;
};
export type GenerationInput = {
  system: string;
  text: string;
  image?: ImageContext;
  images?: readonly ImageContext[];
  maxOutputTokens?: number;
  temperature?: number;
  json?: true;
  outputSchema?: object;
  requireComplete?: true;
  contextMs?: number;
};
export function inputImages(input: GenerationInput): readonly ImageContext[] {
  return input.images ?? (input.image ? [input.image] : []);
}
export interface LanguageProvider {
  stream(input: GenerationInput, signal: AbortSignal): AsyncIterable<string>;
}
export interface SpeechProvider {
  transcribe(wav: Uint8Array, signal: AbortSignal, language?: LanguageHint): Promise<string>;
}

export type ProviderCapability = 'language' | 'audio' | 'vision';

export type PipelineProviders = {
  language: LanguageProvider | null;
  speech: SpeechProvider | null;
  image?: LanguageProvider | null;
  media: boolean;
  vision: boolean;
  live?: boolean;
  liveLanguage?: LanguageProvider;
  validateCapability?: (capability: ProviderCapability) => Promise<void>;
  invalidateCapability?: (capability: ProviderCapability) => void;
  configurationIssue?: ProviderIssue;
};

export type ProviderSource<T> = T | null | ((sessionId: string) => T | null);
export function forSession<T>(source: ProviderSource<T>, id: string): T | null {
  return typeof source === 'function' ? (source as (id: string) => T | null)(id) : source;
}

export class ProviderOutputTruncated extends AppError {
  constructor() {
    super('PROVIDER_UNAVAILABLE');
  }
}

export class ProviderRequestRejected extends AppError {
  constructor(readonly status?: number) {
    super('PROVIDER_UNAVAILABLE');
  }
}

const rejectionSchema = z.object({
  error: z.object({
    code: z.unknown().optional(),
    type: z.unknown().optional(),
    details: z.array(z.object({ reason: z.unknown().optional() })).optional(),
  }),
});

async function rejectionCodes(response: Response): Promise<unknown[]> {
  let body = '';
  try {
    for await (const chunk of readProviderText(response, 8 * 1024)) body += chunk;
    const parsed = rejectionSchema.safeParse(JSON.parse(body));
    if (parsed.success) {
      const { code, type, details } = parsed.data.error;
      return [code, type, ...(details ?? []).map(({ reason }) => reason)];
    }
  } catch {
    // The HTTP status still provides a safe classification for an unreadable body.
  }
  return [];
}

const billingCodes = [
  'insufficient_quota',
  'billing_hard_limit_reached',
  'billing_not_active',
  'payment_required',
];

export class ProviderTransport {
  #retryAt = 0;
  #quotaExhausted = false;

  constructor(
    private readonly settings: ProviderSettings,
    private readonly authHeaders?: (key: string) => Record<string, string>,
  ) {}

  async post(path: string, body: string | FormData, signal: AbortSignal): Promise<Response> {
    signal.throwIfAborted();
    if (Date.now() < this.#retryAt) {
      if (this.#quotaExhausted) throw new ProviderRequestRejected(402);
      throw new AppError('RATE_LIMITED');
    }
    const { baseUrl, apiKey, timeoutMs } = this.settings;
    const headers: Record<string, string> = {};
    if (apiKey)
      Object.assign(headers, this.authHeaders?.(apiKey) ?? { authorization: `Bearer ${apiKey}` });
    if (typeof body === 'string') headers['content-type'] = 'application/json';
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
    const send = async () => {
      const attempt = startAttempt(baseUrl, this.settings.model);
      try {
        const result = await fetch(`${baseUrl}/${path}`, {
          method: 'POST',
          headers,
          body,
          redirect: 'manual',
          signal: deadline,
        });
        if (attempt && !result.ok)
          attempt.failure = result.status === 429 ? 'RATE_LIMITED' : 'PROVIDER_UNAVAILABLE';
        return result;
      } catch (error) {
        if (attempt) attempt.failure = 'PROVIDER_UNAVAILABLE';
        throw error;
      }
    };
    let response: Response;
    try {
      response = await send();
    } catch (error) {
      deadline.throwIfAborted();
      if (!(error instanceof TypeError)) throw error;
      await delay(120 + Math.floor(Math.random() * 80), undefined, { signal: deadline });
      return this.#check(await send());
    }
    if ([502, 503, 504].includes(response.status)) {
      await response.body?.cancel().catch(() => {});
      await delay(120 + Math.floor(Math.random() * 80), undefined, { signal: deadline });
      response = await send();
    }
    return this.#check(response);
  }

  async #check(response: Response): Promise<Response> {
    if (response.ok && response.body) return response;

    if (response.status === 429) {
      const now = Date.now();
      const retryAfter = response.headers.get('retry-after')?.trim() ?? '';
      const delayMs = /^\d+$/.test(retryAfter)
        ? Number(retryAfter) * 1000
        : Date.parse(retryAfter) - now;
      const boundedDelay = Number.isNaN(delayMs)
        ? 5000
        : Math.max(0, Math.min(delayMs, 86_400_000));
      const codes = await rejectionCodes(response);
      const exhausted = billingCodes.some((code) => codes.includes(code));
      if (now + boundedDelay >= this.#retryAt) {
        this.#retryAt = now + boundedDelay;
        this.#quotaExhausted = exhausted;
      }
      if (exhausted) throw new ProviderRequestRejected(402);
      throw new AppError('RATE_LIMITED');
    }
    if (response.status === 400) {
      const codes = await rejectionCodes(response);
      if (codes.includes('API_KEY_INVALID') || codes.includes('invalid_api_key'))
        throw new ProviderRequestRejected(401);
      if (billingCodes.some((code) => codes.includes(code))) throw new ProviderRequestRejected(402);
    } else await response.body?.cancel().catch(() => {});
    if (response.status === 408) throw new AppError('PROVIDER_UNAVAILABLE', 'timeout');
    if (response.status >= 300 && response.status < 500 && ![408, 429].includes(response.status))
      throw new ProviderRequestRejected(response.status);
    throw new AppError('PROVIDER_UNAVAILABLE');
  }
}

// Bound provider response bytes before decoding. Never include the body in errors.
export async function* readProviderText(
  response: Response,
  maxBytes: number,
): AsyncGenerator<string> {
  if (!response.body) throw new AppError('PROVIDER_UNAVAILABLE');
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) throw new AppError('PROVIDER_UNAVAILABLE');
      yield decoder.decode(value, { stream: true });
    }
    const tail = decoder.decode();
    if (tail) yield tail;
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
