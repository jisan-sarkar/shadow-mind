import { describe, expect, it, vi } from 'vitest';
import { audioChunk, pcm16 } from '../capture/audio-processor';
import { allowedTab } from '../capture/tab-capture';
import { CaptureManager } from '../capture/capture-manager';
import { audioChunkSchema, LIMITS } from '@shadow-mind/shared';

describe('authorized media utilities', () => {
  it('restricts capture to the exact Google Meet origin', () => {
    expect(allowedTab('https://meet.google.com/abc-defg-hij')).toBe(true);
    expect(allowedTab('https://meet.google.com.example.com/')).toBe(false);
    expect(allowedTab('http://meet.google.com/')).toBe(false);
    expect(allowedTab(undefined)).toBe(false);
  });
  it('encodes clamped signed little-endian PCM', () => {
    expect([...pcm16(new Float32Array([-2, 0, 2, NaN]))]).toEqual([0, 128, 0, 0, 255, 127, 0, 0]);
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

describe('capture resource cleanup', () => {
  it('releases media even if audio graph disconnection throws', async () => {
    const stop = vi.fn();
    const close = vi.fn(async () => {});
    const portClose = vi.fn();
    const track = { readyState: 'live', stop, addEventListener: vi.fn() };
    vi.stubGlobal('navigator', {
      mediaDevices: { getUserMedia: async () => ({ getTracks: () => [track] }) },
    });
    vi.stubGlobal('chrome', { runtime: { getURL: (path: string) => path } });
    vi.stubGlobal(
      'AudioContext',
      class {
        sampleRate = LIMITS.audioSampleRate;
        state = 'running';
        destination = {};
        audioWorklet = { addModule: async () => {} };
        createMediaStreamSource() {
          return { connect: vi.fn() };
        }
        resume = async () => {};
        close = close;
      },
    );
    vi.stubGlobal(
      'AudioWorkletNode',
      class {
        port = { onmessage: null, close: portClose };
        connect = vi.fn();
        disconnect() {
          throw new Error('Already disconnected');
        }
      },
    );
    const manager = new CaptureManager();
    try {
      await manager.start(
        'synthetic-stream',
        async () => {},
        () => {},
      );
      expect(() => manager.stop()).not.toThrow();
      expect(stop).toHaveBeenCalledOnce();
      expect(portClose).toHaveBeenCalledOnce();
      expect(close).toHaveBeenCalledOnce();
      manager.stop();
      expect(stop).toHaveBeenCalledOnce();
    } finally {
      manager.stop();
      vi.unstubAllGlobals();
    }
  });
});
