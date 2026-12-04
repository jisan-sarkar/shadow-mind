import { AppError } from '../lib/errors.js';
import { inputImages, ProviderRequestRejected } from './types.js';
import type { LanguageProvider, SpeechProvider } from './types.js';

function retryable(error: unknown): boolean {
  if (error instanceof AppError)
    return error.code === 'PROVIDER_UNAVAILABLE' || error.code === 'RATE_LIMITED';
  return error instanceof TypeError || (error instanceof Error && error.name === 'TimeoutError');
}

function deadlines(signal: AbortSignal, timeoutMs: number) {
  const overall = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
  const first = AbortSignal.any([overall, AbortSignal.timeout(Math.floor(timeoutMs * 0.6))]);
  return { overall, first };
}

export function languageFallback(
  primary: LanguageProvider,
  secondary: LanguageProvider,
  timeoutMs: number,
): LanguageProvider {
  return {
    async *stream(input, signal) {
      if (inputImages(input).length) {
        yield* primary.stream(input, signal);
        return;
      }
      const overall = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
      const firstDeadline = new AbortController();
      const first = AbortSignal.any([overall, firstDeadline.signal]);
      const timer = setTimeout(() => firstDeadline.abort(), Math.floor(timeoutMs * 0.6));
      timer.unref();
      let emitted = false;
      try {
        for await (const chunk of primary.stream(input, first)) {
          first.throwIfAborted();
          if (!emitted && chunk.length > 0) clearTimeout(timer);
          emitted ||= chunk.length > 0;
          yield chunk;
        }
        if (!emitted) throw new AppError('PROVIDER_UNAVAILABLE');
      } catch (error) {
        overall.throwIfAborted();
        if (error instanceof ProviderRequestRejected) throw error;
        if (emitted || (!first.aborted && !retryable(error))) throw error;
        for await (const chunk of secondary.stream(input, overall)) {
          overall.throwIfAborted();
          yield chunk;
        }
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

export function speechFallback(
  primary: SpeechProvider,
  secondary: SpeechProvider,
  timeoutMs: number,
): SpeechProvider {
  return {
    async transcribe(wav, signal, language) {
      const { overall, first } = deadlines(signal, timeoutMs);
      try {
        const text = await primary.transcribe(wav, first, language);
        first.throwIfAborted();
        return text;
      } catch (error) {
        overall.throwIfAborted();
        if (error instanceof ProviderRequestRejected) throw error;
        if (!first.aborted && !retryable(error)) throw error;
        const text = await secondary.transcribe(wav, overall, language);
        overall.throwIfAborted();
        return text;
      }
    },
  };
}
