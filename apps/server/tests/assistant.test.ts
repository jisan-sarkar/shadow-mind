import { randomUUID } from 'node:crypto';
import { LIMITS, PROTOCOL_VERSION, serverEventSchema } from '@shadow-mind/shared';
import type { ServerEvent } from '@shadow-mind/shared';
import { describe, expect, it, vi } from 'vitest';
import { decodeCompletion } from '../src/providers/llm.js';
import { Assistant } from '../src/assistant/assistant.js';
import { InputPipeline } from '../src/inputs/input-pipeline.js';
import { SessionService } from '../src/sessions/session.service.js';
import { MockLanguageProvider } from './mocks/llm.js';
import { loadConfig } from '../src/config.js';
import { AppError } from '../src/lib/errors.js';

async function collect(response: Response) {
  let text = '';
  for await (const delta of decodeCompletion(response)) text += delta;
  return text;
}
function fixture() {
  const sessions = new SessionService();
  const id = sessions.create(true).sessionId;
  const events: ServerEvent[] = [];
  const provider = new MockLanguageProvider();
  const assistant = new Assistant(sessions, provider, (_id, event) =>
    events.push(serverEventSchema.parse(event)),
  );
  const input = async () => ({ system: 'Synthetic practice', text: 'Synthetic input' });
  return { sessions, id, events, provider, assistant, input };
}

describe('provider configuration and streaming', () => {
  it('requires explicit enablement and rejects insecure remote endpoints', () => {
    expect(loadConfig({}).ai).toBeNull();
    expect(() =>
      loadConfig({
        AI_ENABLED: 'true',
        AI_BASE_URL: 'http://example.com/v1',
        AI_LLM_MODEL: 'test',
      }),
    ).toThrow('AI_BASE_URL');
    expect(() => loadConfig({ AI_MEDIA_ENABLED: 'true' })).toThrow('AI_ENABLED');
    expect(() =>
      loadConfig({
        AI_ENABLED: 'true',
        AI_BASE_URL: 'https://example.com/v1',
        AI_LLM_MODEL: 'test',
      }),
    ).toThrow('AI_API_KEY');
    expect(
      loadConfig({
        AI_ENABLED: 'true',
        AI_BASE_URL: 'http://127.0.0.1:8000/v1/',
        AI_LLM_MODEL: 'test',
      }).ai?.baseUrl,
    ).toBe('http://127.0.0.1:8000/v1');
  });
  it('parses fragmented SSE records and completion', async () => {
    const chunks = [
      'data: {"choices":[{"delta":{"content":"Syn',
      'thetic"},"finish_reason":null}]}\r\n\r\n',
      'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
    ];
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        for (const part of chunks) c.enqueue(new TextEncoder().encode(part));
        c.close();
      },
    });
    expect(await collect(new Response(body))).toBe('Synthetic');
  });
  it('rejects truncated provider responses', async () => {
    await expect(
      collect(new Response('data: {"choices":[{"delta":{"content":"partial"}}]}\n\n')),
    ).rejects.toThrow('PROVIDER_UNAVAILABLE');
  });
  it('rejects malformed JSON and content after a terminal SSE choice', async () => {
    await expect(collect(new Response('data: {bad json}\n\n'))).rejects.toThrow(
      'PROVIDER_UNAVAILABLE',
    );
    const terminal = 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n';
    const late = 'data: {"choices":[{"delta":{"content":"late"}}]}\n\n';
    await expect(collect(new Response(terminal + late + 'data: [DONE]\n\n'))).rejects.toThrow(
      'PROVIDER_UNAVAILABLE',
    );
  });
  it('accepts an empty usage choice after the terminal choice', async () => {
    const body =
      'data: {"choices":[{"delta":{"content":"Synthetic"},"finish_reason":"stop"}]}\n\n' +
      'data: {"choices":[],"usage":{}}\n\ndata: [DONE]\n\n';
    expect(await collect(new Response(body))).toBe('Synthetic');
  });
  it('streams revisioned answer updates and persists terminal state', async () => {
    const { assistant, sessions, id, events, input } = fixture();
    assistant.start(id, 'Practice', 'manual', input);
    await vi.waitFor(() => expect(events.at(-1)?.type).toBe('assistant.finished'));
    expect(events.map((event) => event.type)).toEqual([
      'assistant.started',
      'assistant.delta',
      'assistant.delta',
      'assistant.finished',
    ]);
    expect(sessions.snapshotById(id)?.answers).toMatchObject([
      { text: 'Synthetic feedback.', status: 'completed' },
    ]);
    expect(sessions.snapshotById(id)?.revision).toBe(4);
    assistant.close();
    sessions.close();
  });
  it('rejects overlapping jobs and cancels the matching answer', async () => {
    const { assistant, sessions, id, events } = fixture();
    let release: (() => void) | undefined;
    assistant.start(id, 'Practice', 'manual', async (signal) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      signal.throwIfAborted();
      return { system: '', text: '' };
    });
    await vi.waitFor(() => expect(events[0]?.type).toBe('assistant.started'));
    expect(() =>
      assistant.start(id, 'Other', 'manual', async () => ({ system: '', text: '' })),
    ).toThrow('BACKPRESSURE');
    const started = events[0];
    if (started?.type !== 'assistant.started') throw new Error('Missing answer');
    assistant.cancel(id, started.answer.id);
    release?.();
    await vi.waitFor(() =>
      expect(events.at(-1)).toMatchObject({ type: 'assistant.finished', status: 'cancelled' }),
    );
    assistant.close();
    sessions.close();
  });
  it('reports a provider rate limit and finishes the answer as failed', async () => {
    const { assistant, sessions, id, events, input, provider } = fixture();
    vi.spyOn(provider, 'stream').mockImplementation(async function* () {
      yield '';
      throw new AppError('RATE_LIMITED');
    });
    assistant.start(id, 'Practice', 'manual', input);
    await vi.waitFor(() =>
      expect(events.at(-1)).toMatchObject({ type: 'assistant.finished', status: 'failed' }),
    );
    expect(events).toContainEqual({
      type: 'error',
      version: PROTOCOL_VERSION,
      error: { code: 'RATE_LIMITED', retryable: true },
    });
    assistant.close();
    sessions.close();
  });
  it('caps answer length and delta size', async () => {
    const sessions = new SessionService();
    const id = sessions.create(true).sessionId;
    const events: ServerEvent[] = [];
    const assistant = new Assistant(
      sessions,
      new MockLanguageProvider(['x'.repeat(LIMITS.maxAnswerChars + 100)]),
      (_id, e) => events.push(serverEventSchema.parse(e)),
    );
    assistant.start(id, 'Practice', 'manual', async () => ({ system: '', text: '' }));
    await vi.waitFor(() => expect(events.at(-1)?.type).toBe('assistant.finished'));
    expect(sessions.snapshotById(id)?.answers[0]?.text.length).toBe(LIMITS.maxAnswerChars);
    assistant.close();
    sessions.close();
  });
  it('keeps captured history out of manual provider requests', async () => {
    const sessions = new SessionService();
    const id = sessions.create(true).sessionId;
    const language = new MockLanguageProvider();
    const events: ServerEvent[] = [];
    sessions.mutateSnapshot(id, (s) =>
      s.transcripts.push({
        id: randomUUID(),
        source: 'caption',
        text: 'private synthetic caption',
        final: true,
        timestamp: Date.now(),
      }),
    );
    const pipeline = new InputPipeline(
      sessions,
      { language, speech: null, media: false, vision: false },
      (_id, e) => events.push(e),
    );
    pipeline.handle(id, {
      version: PROTOCOL_VERSION,
      requestId: randomUUID(),
      type: 'input.manual',
      text: 'Synthetic practice question',
    });
    await vi.waitFor(() => expect(events.at(-1)?.type).toBe('assistant.finished'));
    expect(language.calls[0]?.text).toContain('Synthetic practice question');
    expect(language.calls[0]?.text).not.toContain('private synthetic caption');
    pipeline.close();
    sessions.close();
  });
});
