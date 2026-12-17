import { LIMITS } from '@shadow-mind/shared';
import type { AudioChunk } from '@shadow-mind/shared';

export const AUDIO_LEVEL_BARS = 11;

export function audioLevels(samples: Float32Array): number[] {
  return Array.from({ length: AUDIO_LEVEL_BARS }, (_, index) => {
    const start = Math.floor((samples.length * index) / AUDIO_LEVEL_BARS);
    const end = Math.floor((samples.length * (index + 1)) / AUDIO_LEVEL_BARS);
    let sum = 0;
    for (let offset = start; offset < end; offset++) {
      const sample = samples[offset]!;
      if (Number.isFinite(sample)) sum += sample * sample;
    }
    const rms = Math.sqrt(sum / Math.max(1, end - start));
    return rms > 0.005 ? Math.min(1, rms * 4) : 0;
  });
}

export function pcm16(samples: Float32Array): Uint8Array {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  samples.forEach((sample, i) => {
    const v = Number.isFinite(sample) ? Math.max(-1, Math.min(1, sample)) : 0;
    view.setInt16(i * 2, Math.round(v * (v < 0 ? 32768 : 32767)), true);
  });
  return bytes;
}
export function base64(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192)
    text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}
export function audioChunk(samples: Float32Array, sequence: number): AudioChunk {
  if (!samples.length || samples.length * 2 > LIMITS.maxAudioChunkBytes)
    throw new Error('Invalid audio chunk');
  return {
    format: 'pcm_s16le',
    sampleRate: LIMITS.audioSampleRate,
    channels: 1,
    sequence,
    data: base64(pcm16(samples)),
  };
}
