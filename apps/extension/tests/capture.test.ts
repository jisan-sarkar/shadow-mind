import { describe, expect, it } from 'vitest';
import { audioChunk, pcm16 } from '../capture/audio-processor';
import { allowedTab } from '../capture/tab-capture';
import { audioChunkSchema, LIMITS } from '@shadow-mind/shared';

describe('authorized media utilities', () => {
  it('restricts capture to the exact Google Meet origin', () => {
    expect(allowedTab('https://meet.google.com/abc-defg-hij')).toBe(true);
    expect(allowedTab('https://meet.google.com.example.com/')).toBe(false);
    expect(allowedTab('http://meet.google.com/')).toBe(false);
    expect(allowedTab(undefined)).toBe(false);
  });
  it('encodes clamped signed little-endian PCM', () => {
    expect([...pcm16(new Float32Array([-2, 0, 2, NaN]))]).toEqual([0,128,0,0,255,127,0,0]);
  });
  it('produces a schema-compatible 200 ms audio chunk', () => {
    const chunk = audioChunk(new Float32Array(3200), 0);
    expect(audioChunkSchema.safeParse(chunk).success).toBe(true);
    expect(atob(chunk.data).length).toBe(LIMITS.maxAudioChunkBytes);
  });
  it('rejects empty and oversized chunks', () => {
    expect(() => audioChunk(new Float32Array(0), 0)).toThrow();
    expect(() => audioChunk(new Float32Array(3201), 0)).toThrow();
  });
});
