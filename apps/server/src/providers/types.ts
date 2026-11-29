import { AppError } from '../lib/errors.js';

export type ProviderSettings = {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
};
export type ImageContext = { mimeType: 'image/jpeg'; data: string };
export type GenerationInput = { system: string; text: string; image?: ImageContext };
export interface LanguageProvider {
  stream(input: GenerationInput, signal: AbortSignal): AsyncIterable<string>;
}
export interface SpeechProvider {
  transcribe(wav: Uint8Array, signal: AbortSignal): Promise<string>;
}

export async function providerPost(
  settings: ProviderSettings,
  path: string,
  body: string | FormData,
  signal: AbortSignal,
  json = false,
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (settings.apiKey) headers.authorization = `Bearer ${settings.apiKey}`;
  if (json) headers['content-type'] = 'application/json';
  const response = await fetch(`${settings.baseUrl}/${path}`, {
    method: 'POST',
    headers,
    body,
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(settings.timeoutMs)]),
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => {});
    throw new AppError('PROVIDER_UNAVAILABLE');
  }
  return response;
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
