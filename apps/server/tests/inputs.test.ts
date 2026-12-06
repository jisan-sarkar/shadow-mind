import { randomUUID } from 'node:crypto';
import { LIMITS, PROTOCOL_VERSION } from '@shadow-mind/shared';
import type { ServerEvent } from '@shadow-mind/shared';
import { describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';
import { AudioSegment, pcmToWav, SEGMENT_BYTES } from '../src/inputs/transcription.js';
import { validateFrame } from '../src/inputs/visual-context.js';
import { InputPipeline } from '../src/inputs/input-pipeline.js';
import { SessionService } from '../src/sessions/session.service.js';
import { MockSpeechProvider } from './mocks/stt.js';
import { MockLanguageProvider } from './mocks/llm.js';
import { AppError } from '../src/lib/errors.js';

const envelope = () => ({ version: PROTOCOL_VERSION, requestId: randomUUID() });
const chunk = (sequence: number, fill = 1) => ({
  format: 'pcm_s16le' as const,
  sampleRate: LIMITS.audioSampleRate,
  channels: 1 as const,
  sequence,
  data: Buffer.alloc(6400, fill).toString('base64'),
});
function setup(media = true, live = false) {
  const sessions = new SessionService();
  const created = sessions.create();
  const { sessionId: id } = sessions.authenticate(created.token);
  sessions.updateCaptureState(id, 'active');
  const language = new MockLanguageProvider();
  const speech = new MockSpeechProvider();
  const events: ServerEvent[] = [];
  const pipeline = new InputPipeline(
    sessions,
    { language, speech, media, vision: false, live },
    (_id, event) => events.push(event),
  );
  return { sessions, id, pipeline, language, speech, events };
}

describe('bounded input handling', () => {
  it('transcribes one queued segment in order and reports overflow', async () => {
    const { pipeline, id, sessions, speech } = setup();
    const first = Promise.withResolvers<string>();
    const transcribe = vi
      .spyOn(speech, 'transcribe')
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce('Second segment');
    const send = (start: number, fill: number) => {
      for (let i = start; i < start + 20; i++)
        pipeline.handle(id, { ...envelope(), type: 'input.audio', chunk: chunk(i, fill) });
    };
    try {
      send(0, 1);
      send(20, 2);
      expect(() => send(40, 3)).toThrow('BACKPRESSURE');
      await vi.waitFor(() => expect(transcribe).toHaveBeenCalledOnce());
      first.resolve('First segment');
      await vi.waitFor(() => {
        expect(sessions.snapshotById(id)?.transcripts.map(({ text }) => text)).toEqual([
          'First segment',
          'Second segment',
        ]);
      });
      expect(transcribe).toHaveBeenCalledTimes(2);
      for (const [wav] of transcribe.mock.calls) expect(wav.every((byte) => byte === 0)).toBe(true);
    } finally {
      first.resolve('');
      pipeline.close();
      sessions.close();
    }
  });

  it('bounds the global backlog and admits queued sessions in order', async () => {
    const { pipeline, id, sessions, speech } = setup();
    const segments = Array.from({ length: 6 }, () => Promise.withResolvers<string>());
    const order: number[] = [];
    vi.spyOn(speech, 'transcribe').mockImplementation(async (wav) => {
      order.push(wav[44]!);
      return segments[order.length - 1]!.promise;
    });
    try {
      for (const [index, session] of [
        id,
        ...Array.from({ length: 12 }, () => sessions.create().sessionId),
      ].entries()) {
        sessions.updateCaptureState(session, 'active');
        const submit = () => {
          for (let sequence = 0; sequence < 20; sequence++)
            pipeline.handle(session, {
              ...envelope(),
              type: 'input.audio',
              chunk: chunk(sequence, index + 1),
            });
        };
        if (index === 12) expect(submit).toThrow('BACKPRESSURE');
        else submit();
      }
      await vi.waitFor(() => expect(order).toEqual([1, 2, 3, 4]));
      segments[2]!.resolve('Third segment');
      await vi.waitFor(() => expect(order).toEqual([1, 2, 3, 4, 5]));
      segments[0]!.resolve('First segment');
      await vi.waitFor(() => expect(order).toEqual([1, 2, 3, 4, 5, 6]));
    } finally {
      pipeline.close();
      sessions.close();
      for (const segment of segments) segment.resolve('');
    }
  });

  it.each(['pause', 'disconnect', 'end', 'expiry'] as const)(
    'discards a queued audio segment on %s',
    async (reason) => {
      const { pipeline, id, sessions, speech, events } = setup();
      const first = Promise.withResolvers<string>();
      const transcribe = vi.spyOn(speech, 'transcribe').mockReturnValue(first.promise);
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        for (let sequence = 0; sequence < 40; sequence++)
          pipeline.handle(id, { ...envelope(), type: 'input.audio', chunk: chunk(sequence) });
        await Promise.resolve();
        expect(transcribe).toHaveBeenCalledOnce();
        if (reason === 'end') pipeline.end(id);
        else if (reason !== 'expiry') pipeline.pause(id, reason === 'disconnect');
        await vi.advanceTimersByTimeAsync(8000);
        first.resolve('First segment');
        await Promise.resolve();
        await Promise.resolve();
        expect(transcribe).toHaveBeenCalledOnce();
        expect(events.filter((event) => event.type === 'error')).toEqual(
          reason === 'expiry'
            ? [expect.objectContaining({ error: { code: 'BACKPRESSURE', retryable: true } })]
            : [],
        );
      } finally {
        first.resolve('');
        pipeline.close();
        sessions.close();
        vi.useRealTimers();
      }
    },
  );

  it.each([false, true])(
    'uses audio capture time when STT finishes late (disconnected: %s)',
    async (disconnected) => {
      const { pipeline, id, sessions, speech, language } = setup(true, true);
      const capturedAt = Date.now();
      const clock = vi.spyOn(Date, 'now').mockReturnValue(capturedAt);
      const transcribed = Promise.withResolvers<string>();
      const transcribe = vi.spyOn(speech, 'transcribe').mockReturnValue(transcribed.promise);
      vi.spyOn(language, 'stream').mockImplementation(async function* (request) {
        if (!request.json) {
          yield 'Synthetic answer.';
          return;
        }
        const { transcript } = JSON.parse(request.text) as { transcript: string };
        yield transcript.endsWith('?')
          ? JSON.stringify({ kind: 'answer', question: transcript })
          : '{"kind":"incomplete"}';
      });
      try {
        pipeline.enableLive(id);
        pipeline.handle(id, {
          ...envelope(),
          type: 'input.caption',
          utteranceId: randomUUID(),
          automatic: true,
          final: true,
          text: 'How can our distributed team measure browser Cache eviction performance',
        });
        for (let i = 0; i < 20; i++)
          pipeline.handle(id, { ...envelope(), type: 'input.audio', chunk: chunk(i) });
        await vi.waitFor(() => expect(transcribe).toHaveBeenCalledOnce(), { timeout: 1200 });
        clock.mockReturnValue(capturedAt + 6_000);
        if (disconnected) pipeline.pause(id, true);
        transcribed.resolve(
          'can our distributed team measure browser cache eviction performance quickly?',
        );
        if (disconnected) {
          await new Promise<void>((resolve) => queueMicrotask(resolve));
          expect(sessions.snapshotById(id)?.transcripts).toHaveLength(1);
          expect(pipeline.live.snapshot(id).cards).toEqual([]);
        } else {
          await vi.waitFor(() =>
            expect(pipeline.live.snapshot(id).cards).toMatchObject([
              {
                question:
                  'How can our distributed team measure browser Cache eviction performance quickly?',
                status: 'completed',
              },
            ]),
          );
          expect(sessions.snapshotById(id)?.transcripts).toHaveLength(2);
        }
      } finally {
        pipeline.close();
        sessions.close();
        clock.mockRestore();
      }
    },
  );

  it('keeps caption wording for covered text and still transcribes other segments', async () => {
    const { pipeline, id, sessions, speech } = setup(true, true);
    try {
      const caption = {
        ...envelope(),
        type: 'input.caption' as const,
        utteranceId: randomUUID(),
        automatic: true as const,
        final: true,
        text: 'How would you measure end to end latency?',
      };
      const transcribe = vi.spyOn(speech, 'transcribe').mockResolvedValueOnce(caption.text);
      pipeline.enableLive(id);
      pipeline.handle(id, caption);
      for (let i = 0; i < 20; i++)
        pipeline.handle(id, { ...envelope(), type: 'input.audio', chunk: chunk(i) });
      await vi.waitFor(() => expect(transcribe).toHaveBeenCalledOnce());
      expect(sessions.snapshotById(id)?.transcripts).toMatchObject([{ source: 'caption' }]);
      for (let i = 20; i < 40; i++)
        pipeline.handle(id, { ...envelope(), type: 'input.audio', chunk: chunk(i) });
      await vi.waitFor(() => expect(transcribe).toHaveBeenCalledTimes(2), { timeout: 1200 });
      expect(sessions.snapshotById(id)?.transcripts).toMatchObject([
        { source: 'caption' },
        { source: 'remote_audio' },
      ]);
      pipeline.handle(id, { ...caption, utteranceId: randomUUID(), text: 'Synthetic transcript' });
      expect(sessions.snapshotById(id)?.transcripts).toHaveLength(2);
      pipeline.pause(id);
      pipeline.enableLive(id);
      pipeline.handle(id, {
        ...caption,
        utteranceId: randomUUID(),
        text: 'How would you measure the [inaudible]',
      });
      for (let i = 0; i < 20; i++)
        pipeline.handle(id, { ...envelope(), type: 'input.audio', chunk: chunk(i) });
      await vi.waitFor(() => expect(transcribe).toHaveBeenCalledTimes(3), { timeout: 1200 });
    } finally {
      pipeline.close();
      sessions.close();
    }
  });
  it('writes a valid mono PCM WAV header', () => {
    const wav = pcmToWav(Buffer.alloc(6400));
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
    expect(wav.readUInt32LE(24)).toBe(16000);
    expect(wav.readUInt32LE(40)).toBe(6400);
  });
  it('rejects unaligned audio', () =>
    expect(() => pcmToWav(Buffer.alloc(3))).toThrow('INVALID_MESSAGE'));
  it('assembles one four-second segment and rejects repeated sequences', () => {
    const segment = new AudioSegment();
    for (let i = 0; i < 19; i++) expect(segment.push(chunk(i))).toBeNull();
    expect(segment.push(chunk(19))?.length).toBe(SEGMENT_BYTES + 44);
    expect(() => segment.push(chunk(19))).toThrow('INVALID_MESSAGE');
    segment.clear();
    expect(segment.push(chunk(0))).toBeNull();
  });
  it('preserves contiguous PCM when a valid chunk crosses the segment boundary', () => {
    const segment = new AudioSegment();
    const short = (sequence: number, fill: number) => ({
      ...chunk(sequence),
      data: Buffer.alloc(3200, fill).toString('base64'),
    });
    for (let i = 0; i < 19; i++) expect(segment.push(chunk(i))).toBeNull();
    expect(segment.push(short(19, 1))).toBeNull();
    const first = segment.push(chunk(20, 2))!;
    expect(first.length).toBe(SEGMENT_BYTES + 44);
    expect(first.subarray(44, -3200).every((byte) => byte === 1)).toBe(true);
    expect(first.subarray(-3200).every((byte) => byte === 2)).toBe(true);
    for (let i = 21; i < 40; i++) expect(segment.push(chunk(i, 3))).toBeNull();
    const second = segment.push(short(40, 3))!;
    expect(second.length).toBe(SEGMENT_BYTES + 44);
    expect(second.subarray(44, 44 + 3200).every((byte) => byte === 2)).toBe(true);
    expect(second.subarray(44 + 3200).every((byte) => byte === 3)).toBe(true);
    segment.clear();
  });
  it('discards incomplete audio on a sequence gap', () => {
    const segment = new AudioSegment();
    for (let i = 0; i < 19; i++) segment.push(chunk(i));
    expect(segment.push(chunk(21))).toBeNull();
  });
  it('skips digital silence and still transcribes the next complete segment', async () => {
    const { pipeline, id, sessions, speech } = setup();
    for (let i = 0; i < 20; i++)
      pipeline.handle(id, { ...envelope(), type: 'input.audio', chunk: chunk(i, 0) });
    await new Promise<void>((resolve) => queueMicrotask(resolve));
    expect(speech.calls).toBe(0);
    expect(sessions.snapshotById(id)?.transcripts).toEqual([]);
    for (let i = 20; i < 40; i++)
      pipeline.handle(id, { ...envelope(), type: 'input.audio', chunk: chunk(i) });
    await vi.waitFor(() => expect(speech.calls).toBe(1));
    pipeline.close();
    sessions.close();
  });
  it('rejects a false image signature', async () => {
    await expect(validateFrame({ mimeType: 'image/jpeg', data: 'AAAA' })).rejects.toThrow(
      'INVALID_MESSAGE',
    );
  });
  it('decodes and normalizes a synthetic PNG', async () => {
    const image = await sharp({
      create: { width: 16, height: 16, channels: 3, background: '#ffffff' },
    })
      .png()
      .toBuffer();
    const result = await validateFrame({ mimeType: 'image/png', data: image.toString('base64') });
    expect(result.mimeType).toBe('image/jpeg');
    expect((await sharp(Buffer.from(result.data, 'base64')).metadata()).format).toBe('jpeg');
  });
  it('rejects images exceeding dimension bounds', async () => {
    const image = await sharp({
      create: {
        width: LIMITS.maxFrameWidth + 1,
        height: 2,
        channels: 3,
        background: '#ffffff',
      },
    })
      .png()
      .toBuffer();
    await expect(
      validateFrame({ mimeType: 'image/png', data: image.toString('base64') }),
    ).rejects.toThrow('INVALID_MESSAGE');
  });
  it('rejects images above the shared height limit even when pixel count is small', async () => {
    const image = await sharp({
      create: {
        width: 2,
        height: LIMITS.maxFrameHeight + 1,
        channels: 3,
        background: '#ffffff',
      },
    })
      .png()
      .toBuffer();
    await expect(
      validateFrame({ mimeType: 'image/png', data: image.toString('base64') }),
    ).rejects.toThrow('INVALID_MESSAGE');
  });

  it('rejects capture input when media is disabled or paused', () => {
    const { pipeline, id, sessions } = setup(false);
    const event = {
      ...envelope(),
      type: 'input.caption' as const,
      utteranceId: randomUUID(),
      text: 'Synthetic',
      final: true,
    };
    expect(() => pipeline.handle(id, event)).toThrow('PROVIDER_UNAVAILABLE');
    sessions.updateCaptureState(id, 'paused');
    expect(() => pipeline.handle(id, event)).toThrow('INVALID_STATE');
    pipeline.close();
    sessions.close();
  });
  it('upserts captions, ignores finalized repeats, and does not invoke the LLM', () => {
    const { pipeline, id, sessions, language, events } = setup();
    const event = {
      ...envelope(),
      type: 'input.caption' as const,
      utteranceId: randomUUID(),
      text: 'Synthetic',
      final: false,
    };
    pipeline.handle(id, event);
    pipeline.handle(id, { ...event, text: 'Synthetic final', final: true });
    pipeline.handle(id, { ...event, text: 'Repeated', final: true });
    expect(sessions.snapshotById(id)?.transcripts).toMatchObject([
      { text: 'Synthetic final', final: true },
    ]);
    expect(events).toHaveLength(2);
    expect(language.calls).toHaveLength(0);
    pipeline.close();
    sessions.close();
  });
  it('transcribes synthetic audio without automatically generating an answer', async () => {
    const { pipeline, id, sessions, language, speech } = setup();
    for (let i = 0; i < 20; i++)
      pipeline.handle(id, { ...envelope(), type: 'input.audio', chunk: chunk(i) });
    await vi.waitFor(() =>
      expect(sessions.snapshotById(id)?.transcripts).toMatchObject([
        { text: 'Synthetic transcript', source: 'remote_audio' },
      ]),
    );
    expect(speech.calls).toBe(1);
    expect(language.calls).toHaveLength(0);
    pipeline.close();
    sessions.close();
  });
  it('discards queued audio work on pause', async () => {
    const { pipeline, id, sessions, speech } = setup();
    for (let i = 0; i < 20; i++)
      pipeline.handle(id, { ...envelope(), type: 'input.audio', chunk: chunk(i) });
    pipeline.pause(id);
    sessions.updateCaptureState(id, 'paused');
    await new Promise<void>((resolve) => queueMicrotask(resolve));
    expect(speech.calls).toBe(0);
    expect(sessions.snapshotById(id)?.transcripts).toEqual([]);
    pipeline.close();
    sessions.close();
  });
  it('reports a transcription rate limit without publishing a transcript', async () => {
    const { pipeline, id, sessions, speech, events } = setup();
    vi.spyOn(speech, 'transcribe').mockRejectedValue(new AppError('RATE_LIMITED'));
    for (let i = 0; i < 20; i++)
      pipeline.handle(id, { ...envelope(), type: 'input.audio', chunk: chunk(i) });
    await vi.waitFor(() =>
      expect(events).toEqual([
        {
          type: 'error',
          version: PROTOCOL_VERSION,
          error: { code: 'RATE_LIMITED', retryable: true, providerIssue: 'rate-limit' },
          source: 'remote_audio',
        },
      ]),
    );
    expect(sessions.snapshotById(id)?.transcripts).toEqual([]);
    pipeline.close();
    sessions.close();
  });

  it('rejects further audio when the session provider budget is exhausted', async () => {
    const now = vi.spyOn(Date, 'now');
    let time = now();
    now.mockImplementation(() => time);
    const { pipeline, id, sessions, speech } = setup();
    function sendSegment(segment: number) {
      for (let index = 0; index < 20; index++)
        pipeline.handle(id, {
          ...envelope(),
          type: 'input.audio',
          chunk: chunk(segment * 20 + index),
        });
    }
    try {
      for (let segment = 0; segment < 200; segment++) {
        sendSegment(segment);
        await new Promise<void>((resolve) => setImmediate(resolve));
        time += 4000;
      }
      expect(speech.calls).toBe(200);
      expect(() => sendSegment(200)).toThrow('RATE_LIMITED');
      expect(speech.calls).toBe(200);
    } finally {
      pipeline.close();
      sessions.close();
      now.mockRestore();
    }
  });
});
