import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { HistorySettings, UsageRecord } from '@shadow-mind/shared';
import { normalizeError } from '../lib/errors.js';
import type { GenerationInput, LanguageProvider, SpeechProvider } from '../providers/types.js';
import type { LanguageHint } from '@shadow-mind/shared';

type Tokens = Partial<Pick<UsageRecord, 'input' | 'output' | 'cached' | 'reasoning'>>;
type Attempt = {
  provider: string;
  model: string;
  started: number;
  at: number;
  tokens: Tokens;
  failure?: string;
};
type Context = {
  attempts: Attempt[];
  routing: HistorySettings['routing'];
  prices: HistorySettings['prices'];
  before: () => void;
  times: number;
};
const active = new AsyncLocalStorage<Context>();
export const currentPrices = () => active.getStore()?.prices ?? [];
export const tracingUsage = () => Boolean(active.getStore());
export const currentRouting = () => active.getStore()?.routing ?? 'fixed';

export function providerIdentity(baseUrl: string) {
  const host = new URL(baseUrl).hostname;
  return (
    (
      {
        'api.openai.com': 'openai',
        'api.groq.com': 'groq',
        'generativelanguage.googleapis.com': 'gemini',
        'api.anthropic.com': 'claude',
      } as Record<string, string>
    )[host] ?? 'compatible'
  );
}

export function startAttempt(baseUrl: string, model: string) {
  const context = active.getStore();
  if (!context) return;
  context.before();
  const provider = providerIdentity(baseUrl);
  const attempt: Attempt = {
    provider,
    model,
    started: performance.now(),
    at: Date.now(),
    tokens: {},
  };
  context.attempts.push(attempt);
  return attempt;
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}
function count(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

export function normalizeUsage(value: unknown): Tokens {
  const body = object(value);
  const usage = object(body.usage ?? object(body.x_groq).usage ?? object(body.message).usage);
  const gemini = object(body.usageMetadata);
  const input = count(usage.prompt_tokens ?? usage.input_tokens ?? gemini.promptTokenCount);
  const output = count(
    usage.completion_tokens ?? usage.output_tokens ?? gemini.candidatesTokenCount,
  );
  const cached = count(
    object(usage.prompt_tokens_details).cached_tokens ??
      usage.cache_read_input_tokens ??
      gemini.cachedContentTokenCount,
  );
  const reasoning = count(
    object(usage.completion_tokens_details).reasoning_tokens ?? gemini.thoughtsTokenCount,
  );
  const claudeCache =
    usage.cache_read_input_tokens !== undefined || usage.cache_creation_input_tokens !== undefined;
  return {
    ...(input !== undefined && {
      input:
        input + (claudeCache ? (cached ?? 0) + (count(usage.cache_creation_input_tokens) ?? 0) : 0),
    }),
    ...(output !== undefined && {
      output: output + (gemini.thoughtsTokenCount !== undefined ? (reasoning ?? 0) : 0),
    }),
    ...(cached !== undefined && { cached }),
    ...(reasoning !== undefined && { reasoning }),
  };
}

export function observeUsage(value: unknown) {
  const attempt = active.getStore()?.attempts.at(-1);
  if (attempt) Object.assign(attempt.tokens, normalizeUsage(value));
}

export function priceUsage(row: UsageRecord, prices: HistorySettings['prices']): UsageRecord {
  const price = prices
    .filter(
      (entry) =>
        entry.provider === row.provider &&
        entry.model === row.model &&
        entry.effective <= new Date(row.at).toISOString().slice(0, 10),
    )
    .sort((a, b) => b.effective.localeCompare(a.effective))[0];
  if (!price) return row;
  let cost = 0;
  if (row.input !== null && row.output !== null) {
    const cached = Math.min(row.input, row.cached ?? 0);
    cost +=
      ((row.input - cached) * price.input +
        cached * (price.cached ?? price.input) +
        row.output * price.output) /
      1_000_000;
  } else if (!(
    (row.audioSeconds && price.audioMinute !== undefined) ||
    (row.images && price.image !== undefined)
  ))
    return row;
  if (row.audioSeconds && price.audioMinute !== undefined)
    cost += (row.audioSeconds / 60) * price.audioMinute;
  if (row.images && price.image !== undefined) cost += row.images * price.image;
  return { ...row, price, cost };
}

export type UsageTracker = {
  settings: () => HistorySettings;
  before: (sessionId: string) => void;
  record: (record: UsageRecord, prices: HistorySettings['prices']) => void;
};
export class Meter {
  constructor(private readonly tracker: (sessionId: string) => UsageTracker | undefined) {}

  #job(
    id: string,
    kind: UsageRecord['kind'],
    signal: AbortSignal,
    units: Pick<UsageRecord, 'audioSeconds' | 'images' | 'contextMs'>,
  ) {
    const target = this.tracker(id);
    if (!target) return;
    const settings = target.settings();
    const local = kind === 'document';
    const started = performance.now();
    const at = Date.now();
    const context: Context = {
      attempts: [],
      routing: settings.routing,
      prices: settings.prices,
      times: 0,
      before: () => {
        if (context.times++) target.before(id);
      },
    };
    if (!local) target.before(id);
    return {
      run: <T>(fn: () => T) => active.run(context, fn),
      finish: (first: number | null, error?: unknown, completed = false) => {
        if (settings.usageDays === 0) return;
        const attempts = context.attempts.length
          ? context.attempts
          : [
              {
                provider: local ? 'local' : 'unknown',
                model: local ? 'document parser' : 'unknown',
                started,
                at,
                tokens: {},
              } satisfies Attempt,
            ];
        attempts.forEach((attempt, index) => {
          const last = index === attempts.length - 1;
          const end = attempts[index + 1]?.started ?? performance.now();
          const reason =
            attempt.failure ??
            (!last
              ? 'PROVIDER_UNAVAILABLE'
              : error
                ? normalizeError(error).body.error.code
                : undefined);
          const status =
            last && (signal.aborted || (!completed && !error))
              ? 'cancelled'
              : reason
                ? 'failed'
                : 'completed';
          target.record(
            {
              id: randomUUID(),
              sessionId: id,
              at: attempt.at,
              provider: attempt.provider,
              model: attempt.model,
              kind,
              status,
              ...(reason && { error: reason }),
              durationMs: Math.max(0, end - attempt.started),
              firstTextMs: last && first !== null ? Math.max(0, first - attempt.started) : null,
              input: attempt.tokens.input ?? null,
              output: attempt.tokens.output ?? null,
              cached: attempt.tokens.cached ?? null,
              reasoning: attempt.tokens.reasoning ?? null,
              cost: local ? 0 : null,
              ...units,
            },
            settings.prices,
          );
        });
      },
    };
  }

  language(id: string, kind: UsageRecord['kind'], provider: LanguageProvider): LanguageProvider {
    const begin = (input: GenerationInput, signal: AbortSignal) =>
      this.#job(id, kind, signal, {
        images: input.images?.length ?? (input.image ? 1 : 0),
        ...(input.contextMs !== undefined && { contextMs: input.contextMs }),
      });
    return {
      async *stream(input: GenerationInput, signal: AbortSignal) {
        const job = begin(input, signal);
        if (!job) {
          yield* provider.stream(input, signal);
          return;
        }
        let error: unknown;
        let completed = false;
        let first: number | null = null;
        let iterator: AsyncIterator<string> | undefined;
        try {
          const stream = job.run(() => provider.stream(input, signal)[Symbol.asyncIterator]());
          iterator = stream;
          while (true) {
            const result = await job.run(() => stream.next());
            if (result.done) {
              completed = true;
              break;
            }
            if (first === null && result.value) first = performance.now();
            yield result.value;
          }
        } catch (cause) {
          error = cause;
          throw cause;
        } finally {
          try {
            await job.run(() => iterator?.return?.());
          } finally {
            job.finish(first, error, completed);
          }
        }
      },
    };
  }

  async task<T>(
    id: string,
    kind: UsageRecord['kind'],
    signal: AbortSignal,
    work: () => Promise<T>,
    units: Pick<UsageRecord, 'audioSeconds'> = {},
  ) {
    const job = this.#job(id, kind, signal, units);
    if (!job) return work();
    try {
      const result = await job.run(work);
      job.finish(null, undefined, true);
      return result;
    } catch (error) {
      job.finish(null, error);
      throw error;
    }
  }

  speech(
    id: string,
    kind: 'voice' | 'transcription',
    provider: SpeechProvider,
    wav: Uint8Array,
    signal: AbortSignal,
    language?: LanguageHint,
  ) {
    return this.task(id, kind, signal, () => provider.transcribe(wav, signal, language), {
      audioSeconds: Math.max(0, wav.length - 44) / 32000,
    });
  }
}
