import { setTimeout as delay } from 'node:timers/promises';
import { AppError } from '../lib/errors.js';

export type ProviderSettings = {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
};
export type ImageContext = { mimeType: 'image/jpeg'; data: string };
export type GenerationInput = {
  system: string;
  text: string;
  image?: ImageContext;
  maxOutputTokens?: number;
  temperature?: number;
  json?: true;
};
export interface LanguageProvider {
  stream(input: GenerationInput, signal: AbortSignal): AsyncIterable<string>;
}
export interface SpeechProvider {
  transcribe(wav: Uint8Array, signal: AbortSignal): Promise<string>;
}

export class ProviderRequestRejected extends AppError {
  constructor() {
    super('PROVIDER_UNAVAILABLE');
  }
}

export class ProviderTransport {
  #retryAt = 0;

  constructor(private readonly settings: ProviderSettings) {}

  async post(path: string, body: string | FormData, signal: AbortSignal): Promise<Response> {
    signal.throwIfAborted();
    if (Date.now() < this.#retryAt) throw new AppError('RATE_LIMITED');
    const { baseUrl, apiKey, timeoutMs } = this.settings;
    const headers: Record<string, string> = {};
    if (apiKey) headers.authorization = `Bearer ${apiKey}`;
    if (typeof body === 'string') headers['content-type'] = 'application/json';
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
    const send = () =>
      fetch(`${baseUrl}/${path}`, {
        method: 'POST',
        headers,
        body,
        redirect: 'manual',
        signal: deadline,
      });
    let response: Response;
    try {
      response = await send();
    } catch (error) {
      deadline.throwIfAborted();
      if (!(error instanceof TypeError)) throw error;
      await delay(150, undefined, { signal: deadline });
      return this.#check(await send());
    }
    if ([502, 503, 504].includes(response.status)) {
      await response.body?.cancel().catch(() => {});
      await delay(150, undefined, { signal: deadline });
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
      this.#retryAt = Math.max(this.#retryAt, now + boundedDelay);
    }
    await response.body?.cancel().catch(() => {});
    if (response.status >= 300 && response.status < 500 && ![408, 429].includes(response.status))
      throw new ProviderRequestRejected();
    throw new AppError(response.status === 429 ? 'RATE_LIMITED' : 'PROVIDER_UNAVAILABLE');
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
