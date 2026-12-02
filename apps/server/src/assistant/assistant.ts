import { randomUUID } from 'node:crypto';
import { LIMITS, PROTOCOL_VERSION } from '@shadow-mind/shared';
import type { ServerEvent, SessionSnapshot } from '@shadow-mind/shared';
import { AppError } from '../lib/errors.js';
import type { LanguageProvider, GenerationInput } from '../providers/types.js';
import type { SessionService } from '../sessions/session.service.js';
import { boundedDeltas } from './response-stream.js';

export type Publish = (sessionId: string, event: ServerEvent, viewerOnly?: true) => void;

type Job = { answerId: string; controller: AbortController; origin: 'manual' | 'visual' };

export class Assistant {
  readonly #jobs = new Map<string, Job>();
  #running = 0;
  constructor(
    private readonly sessions: SessionService,
    private readonly provider: LanguageProvider | null,
    private readonly publish: Publish,
  ) {}

  start(
    id: string,
    question: string,
    origin: Job['origin'],
    prepare: (signal: AbortSignal) => Promise<GenerationInput>,
  ): void {
    if (!this.provider) throw new AppError('PROVIDER_UNAVAILABLE');
    if (this.#jobs.has(id) || this.#running >= 4) throw new AppError('BACKPRESSURE');
    const job: Job = { answerId: randomUUID(), controller: new AbortController(), origin };
    const answer: Extract<ServerEvent, { type: 'assistant.started' }>['answer'] = {
      id: job.answerId,
      question,
      text: '',
      status: 'streaming',
      timestamp: Date.now(),
    };
    this.#jobs.set(id, job);
    this.#running++;
    // Defer publication so the gateway can acknowledge accepted work first.
    queueMicrotask(() => {
      void this.#run(id, job, answer, prepare).catch(() => {});
    });
  }

  #update(
    id: string,
    job: Job,
    apply: (snapshot: SessionSnapshot) => void,
    event: (revision: number) => ServerEvent,
  ): boolean {
    if (this.#jobs.get(id) !== job) return false;
    const updated = this.sessions.mutateSnapshot(id, apply);
    if (!updated) return false;
    this.publish(id, event(updated.revision));
    return true;
  }

  async #run(
    id: string,
    job: Job,
    answer: Extract<ServerEvent, { type: 'assistant.started' }>['answer'],
    prepare: (signal: AbortSignal) => Promise<GenerationInput>,
  ): Promise<void> {
    let started = false;
    let status: 'completed' | 'cancelled' | 'failed' = 'failed';
    try {
      if (job.controller.signal.aborted || this.#jobs.get(id) !== job) return;
      started = this.#update(
        id,
        job,
        (s) => {
          s.answers.push({ ...answer });
          if (s.answers.length > LIMITS.maxHistory) s.answers.shift();
        },
        (revision) => ({ version: PROTOCOL_VERSION, type: 'assistant.started', revision, answer }),
      );
      if (!started) return;
      const input = await prepare(job.controller.signal);
      job.controller.signal.throwIfAborted();
      if (!this.provider) throw new AppError('PROVIDER_UNAVAILABLE');
      let length = 0;
      for await (const chunk of this.provider.stream(input, job.controller.signal)) {
        job.controller.signal.throwIfAborted();
        for (const delta of boundedDeltas(chunk, LIMITS.maxAnswerChars - length)) {
          if (
            !this.#update(
              id,
              job,
              (s) => {
                const current = s.answers.find((a) => a.id === job.answerId);
                if (!current || current.status !== 'streaming') throw new AppError('INVALID_STATE');
                current.text += delta;
              },
              (revision) => ({
                version: PROTOCOL_VERSION,
                type: 'assistant.delta',
                revision,
                answerId: job.answerId,
                delta,
              }),
            )
          )
            return;
          length += delta.length;
        }
        if (length >= LIMITS.maxAnswerChars - 1) break;
      }
      status = length > 0 ? 'completed' : 'failed';
    } catch (error) {
      status = job.controller.signal.aborted ? 'cancelled' : 'failed';
      if (status === 'failed' && error instanceof AppError && error.code === 'RATE_LIMITED') {
        this.publish(
          id,
          {
            version: PROTOCOL_VERSION,
            type: 'error',
            error: { code: 'RATE_LIMITED', retryable: true },
          },
          true,
        );
      }
    } finally {
      try {
        if (started) {
          if (job.controller.signal.aborted) status = 'cancelled';
          this.#update(
            id,
            job,
            (s) => {
              const current = s.answers.find((a) => a.id === job.answerId);
              if (current) current.status = status;
            },
            (revision) => ({
              version: PROTOCOL_VERSION,
              type: 'assistant.finished',
              revision,
              answerId: job.answerId,
              status,
            }),
          );
        }
      } finally {
        if (this.#jobs.get(id) === job) this.#jobs.delete(id);
        this.#running--;
      }
    }
  }

  cancel(id: string, answerId: string): void {
    const job = this.#jobs.get(id);
    if (!job || job.answerId !== answerId) throw new AppError('INVALID_STATE');
    job.controller.abort();
  }
  abort(id: string, visualOnly = false): void {
    const job = this.#jobs.get(id);
    if (job && (!visualOnly || job.origin === 'visual')) job.controller.abort();
  }
  close(): void {
    for (const job of this.#jobs.values()) job.controller.abort();
  }
}
