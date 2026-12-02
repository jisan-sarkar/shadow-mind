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
function setup(media = true) {
  const sessions = new SessionService();
  const id = sessions.create(true).sessionId;
  sessions.updateCaptureState(id, 'active');
  const language = new MockLanguageProvider();
  const speech = new MockSpeechProvider();
  const events: ServerEvent[] = [];
  const pipeline = new InputPipeline(
    sessions,
    { language, speech, media, vision: false },
    (_id, event) => events.push(event),
  );
  return { sessions, id, pipeline, language, speech, events };
}

describe('bounded input handling', () => {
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
      create: { width: 1281, height: 2, channels: 3, background: '#ffffff' },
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
          error: { code: 'RATE_LIMITED', retryable: true },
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
