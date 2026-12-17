import { LIMITS } from '@shadow-mind/shared';
import type { AudioChunk } from '@shadow-mind/shared';
import { AppError } from '../lib/errors.js';

export const SEGMENT_BYTES = LIMITS.audioSampleRate * 2 * 4; // four seconds of mono PCM

export function pcmToWav(pcm: Buffer, limit = SEGMENT_BYTES): Buffer {
  if (pcm.length === 0 || pcm.length > limit || pcm.length % 2 !== 0)
    throw new AppError('INVALID_MESSAGE');
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(pcm.length + 36, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(LIMITS.audioSampleRate, 24);
  header.writeUInt32LE(LIMITS.audioSampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

export function hasSpeechLevel(pcm: Uint8Array): boolean {
  let audible = 0;
  const view = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  // Inspect every fourth sample. Isolated spikes and silence do not merit transcription.
  for (let offset = 0; offset + 1 < pcm.length; offset += 8) {
    if (Math.abs(view.getInt16(offset, true)) >= 64 && ++audible >= 64) return true;
  }
  return false;
}

export class AudioSegment {
  #parts: Buffer[] = [];
  #size = 0;
  #last = -1;
  push(chunk: AudioChunk): Buffer | null {
    const pcm = Buffer.from(chunk.data, 'base64');
    if (pcm.length === 0 || pcm.length > LIMITS.maxAudioChunkBytes || pcm.length % 2 !== 0) {
      pcm.fill(0);
      throw new AppError('INVALID_MESSAGE');
    }
    if (chunk.sequence <= this.#last) {
      pcm.fill(0);
      throw new AppError('INVALID_MESSAGE');
    }
    // Gaps discard partial audio rather than fabricating contiguous speech.
    if (chunk.sequence !== this.#last + 1) this.clear(false);
    this.#last = chunk.sequence;
    // A valid chunk can straddle the segment boundary. Keep its remainder for
    // the next contiguous segment instead of discarding the accumulated speech.
    const available = SEGMENT_BYTES - this.#size;
    const remainder = pcm.length > available ? Buffer.from(pcm.subarray(available)) : undefined;
    if (remainder) pcm.fill(0, available);
    const part = pcm.subarray(0, Math.min(pcm.length, available));
    this.#parts.push(part);
    this.#size += part.length;
    if (this.#size < SEGMENT_BYTES) return null;
    let combined: Buffer | undefined;
    try {
      combined = Buffer.concat(this.#parts);
      if (!hasSpeechLevel(combined)) return null;
      return pcmToWav(combined);
    } finally {
      combined?.fill(0);
      this.clear(false);
      if (remainder) {
        this.#parts.push(remainder);
        this.#size = remainder.length;
      }
    }
  }
  clear(resetSequence = true): void {
    for (const part of this.#parts) part.fill(0);
    this.#parts = [];
    this.#size = 0;
    if (resetSequence) this.#last = -1;
  }
}
