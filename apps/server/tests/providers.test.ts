import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { pcmToWav } from '../src/inputs/transcription.js';
import { CompatibleLanguageProvider } from '../src/providers/llm.js';
import { CompatibleSpeechProvider } from '../src/providers/stt.js';
import { languageFallback, speechFallback } from '../src/providers/fallback.js';
import { ClaudeProvider, GeminiProvider } from '../src/providers/native.js';

describe('compatible provider HTTP adapters', () => {
  let server: ReturnType<typeof createServer> | undefined;
  afterEach(async () => {
    const instance = server;
    if (!instance) return;
    server = undefined;
    const closed = new Promise<void>((resolve) => instance.close(() => resolve()));
    instance.closeAllConnections();
    await closed;
  });

  async function start(handler: (request: IncomingMessage, response: ServerResponse) => void) {
    const instance = createServer(handler);
    server = instance;
    await new Promise<void>((resolve) => instance.listen(0, '127.0.0.1', resolve));
    const address = instance.address();
    if (!address || typeof address === 'string') throw new Error('Missing test listener');
    return {
      baseUrl: `http://127.0.0.1:${address.port}/v1`,
      model: 'fixture-model',
      apiKey: 'synthetic-test-key',
      timeoutMs: 1000,
    };
  }

  async function readBody(request: IncomingMessage): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    return Buffer.concat(chunks);
  }

  const input = { system: 'Synthetic instruction', text: 'Synthetic request' };

  it.each(['openai', 'groq', 'gemini', 'claude'] as const)(
    'encodes ordered images and streams a response through the %s adapter',
    async (vendor) => {
      const images = [
        { mimeType: 'image/jpeg', data: 'Zmlyc3Q=' },
        { mimeType: 'image/png', data: 'c2Vjb25k' },
      ] as const;
      const text = { type: 'text', text: input.text };
      const bodies: unknown[] = [];
      const settings = await start((request, response) => {
        void readBody(request).then((body) => {
          bodies.push(JSON.parse(body.toString()));
          response.writeHead(200, { 'content-type': 'text/event-stream' });
          if (vendor === 'gemini') {
            response.end(
              'data: {"candidates":[{"content":{"parts":[{"text":"Synthetic"}]},"finishReason":"STOP"}]}\n\n',
            );
          } else if (vendor === 'claude') {
            response.end(
              'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Synthetic"}}\n\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}\n\ndata: {"type":"message_stop"}\n\n',
            );
          } else {
            response.end(
              'data: {"choices":[{"delta":{"content":"Synthetic"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
            );
          }
        });
      });
      const provider =
        vendor === 'gemini'
          ? new GeminiProvider(settings)
          : vendor === 'claude'
            ? new ClaudeProvider(settings)
            : new CompatibleLanguageProvider(settings, undefined, vendor === 'groq');
      await expect(
        Array.fromAsync(provider.stream({ ...input, images }, new AbortController().signal)),
      ).resolves.toEqual(['Synthetic']);
      if (vendor === 'gemini') {
        expect(bodies[0]).toMatchObject({
          contents: [
            {
              role: 'user',
              parts: [{ text: input.text }, ...images.map((image) => ({ inlineData: image }))],
            },
          ],
        });
      } else if (vendor === 'claude') {
        expect(bodies[0]).toMatchObject({
          messages: [
            {
              role: 'user',
              content: [
                ...images.map(({ mimeType, data }) => ({
                  type: 'image',
                  source: { type: 'base64', media_type: mimeType, data },
                })),
                text,
              ],
            },
          ],
        });
      } else {
        expect(bodies[0]).toMatchObject({
          messages: [
            { role: 'system', content: input.system },
            {
              role: 'user',
              content: [
                text,
                ...images.map(({ mimeType, data }) => ({
                  type: 'image_url',
                  image_url: { url: `data:${mimeType};base64,${data}` },
                })),
              ],
            },
          ],
        });
      }
    },
  );

  it.each([undefined, 64])('posts private streaming chat with output budget %s', async (budget) => {
    const settings = await start((request, response) => {
      void readBody(request).then((body) => {
        const expected = {
          model: 'fixture-model',
          stream: true,
          max_completion_tokens: budget ?? 1024,
          store: false,
          messages: [
            { role: 'system', content: input.system },
            { role: 'user', content: input.text },
          ],
        };
        if (
          request.url !== '/v1/chat/completions' ||
          request.method !== 'POST' ||
          request.headers.authorization !== 'Bearer synthetic-test-key' ||
          request.headers['content-type'] !== 'application/json' ||
          body.toString('utf8') !== JSON.stringify(expected)
        ) {
          response.writeHead(400).end();
          return;
        }
        response.writeHead(200, { 'content-type': 'Text/Event-Stream; charset=utf-8' });
        response.write('data: {"choices":[{"delta":{"content":"Synthetic "}}]}\n\n');
        response.end(
          'data: {"choices":[{"delta":{"content":"feedback"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
        );
      });
    });
    const provider = new CompatibleLanguageProvider(settings);
    await expect(
      Array.fromAsync(
        provider.stream(
          budget === undefined ? input : { ...input, maxOutputTokens: budget },
          new AbortController().signal,
        ),
      ),
    ).resolves.toEqual(['Synthetic ', 'feedback']);
  });

  it('reports usage counters and preserves an incomplete live stream as a failure', async () => {
    const settings = await start((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.end(
        [
          'data: {"choices":[{"delta":{"content":"Partial guidance."},"finish_reason":"length"}]}',
          'data: {"choices":[],"usage":{"prompt_tokens":21,"completion_tokens":40}}',
          'data: [DONE]',
        ].join('\n\n') + '\n\n',
      );
    });
    const metrics = { onRequest: vi.fn(), onUsage: vi.fn() };
    const provider = new CompatibleLanguageProvider(settings, metrics);
    const stream = provider.stream(
      { ...input, requireComplete: true },
      new AbortController().signal,
    );
    await expect(stream.next()).resolves.toEqual({ value: 'Partial guidance.', done: false });
    await expect(stream.next()).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
    expect(metrics.onRequest).toHaveBeenCalledOnce();
    expect(metrics.onUsage).toHaveBeenCalledWith({ prompt_tokens: 21, completion_tokens: 40 });
  });

  it('rejects similar but unsupported media types', async () => {
    const settings = await start((_request, response) => {
      response.writeHead(200, { 'content-type': 'application/text/event-stream' });
      response.end('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
    });
    const provider = new CompatibleLanguageProvider(settings);
    await expect(
      Array.fromAsync(provider.stream(input, new AbortController().signal)),
    ).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
  });

  it.each([302, 401])('keeps permanently rejected requests on the primary (%s)', async (status) => {
    const settings = await start((_request, response) => {
      response.writeHead(status, { location: '/different-endpoint' }).end();
    });
    const fallback = {
      stream: vi.fn(async function* () {
        yield 'Secondary text';
      }),
      transcribe: vi.fn().mockResolvedValue('Secondary text'),
    };
    const language = languageFallback(new CompatibleLanguageProvider(settings), fallback, 1000);
    const speech = speechFallback(new CompatibleSpeechProvider(settings), fallback, 1000);
    const signal = new AbortController().signal;
    await expect(Array.fromAsync(language.stream(input, signal))).rejects.toMatchObject({
      code: 'PROVIDER_UNAVAILABLE',
    });
    await expect(speech.transcribe(pcmToWav(Buffer.alloc(4)), signal)).rejects.toMatchObject({
      code: 'PROVIDER_UNAVAILABLE',
    });
    expect(fallback.stream).not.toHaveBeenCalled();
    expect(fallback.transcribe).not.toHaveBeenCalled();
  });

  it('requests complete JSON for coaching and rejects a truncated result', async () => {
    let calls = 0;
    const settings = await start((request, response) => {
      void readBody(request).then((body) => {
        const payload = JSON.parse(body.toString('utf8')) as Record<string, unknown>;
        if (
          payload.stream !== false ||
          JSON.stringify(payload.response_format) !== '{"type":"json_object"}'
        ) {
          response.writeHead(400).end();
          return;
        }
        calls++;
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(
          JSON.stringify({
            choices: [
              {
                finish_reason: calls === 1 ? 'stop' : 'length',
                message: { content: '{"dimension":2}' },
              },
            ],
          }),
        );
      });
    });
    const provider = new CompatibleLanguageProvider(settings);
    const request = () =>
      Array.fromAsync(provider.stream({ ...input, json: true }, new AbortController().signal));
    await expect(request()).resolves.toEqual(['{"dimension":2}']);
    await expect(request()).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
  });

  it.each(['seconds', 'HTTP date'])('honors Retry-After in %s', async (format) => {
    let calls = 0;
    const now = Math.floor(Date.now() / 1000) * 1000;
    const retryAfter = format === 'seconds' ? '7' : new Date(now + 7000).toUTCString();
    const settings = await start((_request, response) => {
      calls++;
      if (calls === 1) {
        response.writeHead(429, { 'retry-after': retryAfter }).end('private upstream details');
        return;
      }
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.end(
        'data: {"choices":[{"delta":{"content":"Synthetic"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
      );
    });
    const provider = new CompatibleLanguageProvider(settings);
    const request = () => Array.fromAsync(provider.stream(input, new AbortController().signal));
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    try {
      await expect(request()).rejects.toMatchObject({
        code: 'RATE_LIMITED',
        message: 'RATE_LIMITED',
      });
      clock.mockReturnValue(now + 6999);
      await expect(request()).rejects.toMatchObject({ code: 'RATE_LIMITED' });
      expect(calls).toBe(1);
      clock.mockReturnValue(now + 7000);
      await expect(request()).resolves.toEqual(['Synthetic']);
      expect(calls).toBe(2);
    } finally {
      clock.mockRestore();
    }
  });

  it('retries a 503 once before any stream begins', async () => {
    let calls = 0;
    const settings = await start((_request, response) => {
      if (++calls === 1) {
        response.writeHead(503).end();
        return;
      }
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.end(
        'data: {"choices":[{"delta":{"content":"Synthetic"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
      );
    });
    const provider = new CompatibleLanguageProvider(settings);
    await expect(
      Array.fromAsync(provider.stream(input, new AbortController().signal)),
    ).resolves.toEqual(['Synthetic']);
    expect(calls).toBe(2);
  });

  it('aborts an open response body when its deadline expires', async () => {
    const settings = await start((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.write('data: {"choices":[{"delta":{"content":"Synthetic"}}]}\n\n');
    });
    const provider = new CompatibleLanguageProvider(settings);
    const result = provider.stream(input, new AbortController().signal);
    await expect(result.next()).resolves.toEqual({ value: 'Synthetic', done: false });
    await expect(result.next()).rejects.toMatchObject({ name: 'TimeoutError' });
  });

  it('releases an open SSE response when the caller cancels', async () => {
    const closed = vi.fn();
    const settings = await start((_request, response) => {
      response.once('close', closed);
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.write('data: {"choices":[{"delta":{"content":"Synthetic"}}]}\n\n');
    });
    const controller = new AbortController();
    const provider = new CompatibleLanguageProvider({ ...settings, timeoutMs: 5000 });
    const result = provider.stream(input, controller.signal);
    await expect(result.next()).resolves.toEqual({ value: 'Synthetic', done: false });
    expect(closed).not.toHaveBeenCalled();
    const pending = result.next();
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await vi.waitFor(() => expect(closed).toHaveBeenCalledOnce());
  });

  it.each([
    ['fixture-model', 'language'],
    ['gpt-transcribe', 'languages[]'],
  ])('posts multipart WAV transcription for %s', async (model, languageField) => {
    const wav = pcmToWav(Buffer.alloc(320));
    const settings = await start((request, response) => {
      void readBody(request).then((body) => {
        if (
          request.url !== '/v1/audio/transcriptions' ||
          request.method !== 'POST' ||
          !request.headers['content-type']?.startsWith('multipart/form-data; boundary=') ||
          !body.includes(`name="model"\r\n\r\n${model}`) ||
          !body.includes(`name="${languageField}"\r\n\r\nbn`) ||
          !body.includes('name="response_format"\r\n\r\njson') ||
          !body.includes('filename="segment.wav"\r\nContent-Type: audio/wav') ||
          !body.includes(wav)
        ) {
          response.writeHead(400).end();
          return;
        }
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ text: ' Synthetic transcript ' }));
      });
    });
    const provider = new CompatibleSpeechProvider({ ...settings, model });
    await expect(provider.transcribe(wav, new AbortController().signal, 'bn')).resolves.toBe(
      'Synthetic transcript',
    );
  });
});
