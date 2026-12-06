import { describe, expect, it, vi } from 'vitest';
import { AUDIO_LEVEL_BARS, audioChunk, audioLevels, pcm16 } from '../capture/audio-processor';
import { allowedOverlayTab, allowedTab, openTabStream } from '../capture/tab-capture';
import { CaptureManager } from '../capture/capture-manager';
import { LiveVideo } from '../capture/live-video';
import { captureFrame } from '../capture/frame-capture';
import { normalizeVisibleFrame } from '../capture/visible-frame';
import { audioChunkSchema, LIMITS } from '@shadow-mind/shared';
import {
  parseScreenshotQuality,
  readScreenshotQuality,
  saveScreenshotQuality,
} from '../lib/capture-preferences';

it('displays only measured audio activity and keeps silent intervals flat', () => {
  const samples = new Float32Array(AUDIO_LEVEL_BARS * 2);
  samples[2] = 0.5;
  samples[3] = -0.5;
  expect(audioLevels(samples)).toEqual(
    Array.from({ length: AUDIO_LEVEL_BARS }, (_, i) => (i === 1 ? 1 : 0)),
  );
});

describe('authorized media utilities', () => {
  it('allows ordinary overlay pages without extending capture permissions', () => {
    for (const url of [
      'https://example.org/learn',
      'http://localhost:5173/',
      'https://meet.google.com/landing',
    ]) {
      expect(allowedOverlayTab(url)).toBe(true);
      expect(allowedTab(url)).toBe(false);
    }
    for (const url of [
      'chrome://extensions',
      'chrome-extension://abc/popup.html',
      'https://chromewebstore.google.com/detail/example',
      'https://chrome.google.com/webstore/detail/example',
      'file:///tmp/example.html',
      'https://user:secret@example.org/',
    ])
      expect(allowedOverlayTab(url)).toBe(false);
    expect(allowedOverlayTab(undefined)).toBe(false);
  });
  it('restricts capture to the exact Google Meet origin', () => {
    expect(allowedTab('https://meet.google.com/abc-defg-hij')).toBe(true);
    expect(allowedTab('https://meet.google.com/')).toBe(false);
    expect(allowedTab('https://meet.google.com/landing')).toBe(false);
    expect(allowedTab('https://meet.google.com.example.com/')).toBe(false);
    expect(allowedTab('https://operator:secret@meet.google.com/abc-defg-hij')).toBe(false);
    expect(allowedTab('http://meet.google.com/')).toBe(false);
    expect(allowedTab(undefined)).toBe(false);
  });
  it('accepts Zoom Web App meeting join and start pages', () => {
    expect(allowedTab('https://app.zoom.us/wc/12345678901/join?from=browser')).toBe(true);
    expect(allowedTab('https://app.zoom.us/wc/12345678901/start/')).toBe(true);
  });
  it('limits Teams capture to commercial meeting links', () => {
    expect(
      allowedTab('https://teams.microsoft.com/l/meetup-join/19%3ameeting_synthetic%40thread.v2/0'),
    ).toBe(true);
    expect(allowedTab('https://teams.microsoft.com/meet/123456789?p=synthetic')).toBe(true);
    expect(
      allowedTab('https://teams.microsoft.com/l/meetup-join/19:meeting_test@thread.skype/0'),
    ).toBe(true);
    expect(
      allowedTab('https://teams.microsoft.com/l/meetup-join/19%3ameeting_a%2Fb%40thread.v2/0'),
    ).toBe(false);
    expect(allowedTab('https://teams.microsoft.com/v2/')).toBe(false);
    expect(allowedTab('https://teams.live.com/meet/123456789')).toBe(false);
    expect(allowedTab('https://teams.microsoft.com.test/meet/123456789')).toBe(false);
  });
  it.each([
    'https://app.zoom.us/wc',
    'https://app.zoom.us/profile',
    'https://app.zoom.us/wc/not-a-meeting/join',
    'https://app.zoom.us/wc/12345678901/join/extra',
    'http://app.zoom.us/wc/12345678901/join',
    'https://app.zoom.us.example.com/wc/12345678901/join',
    'https://zoom.us/wc/12345678901/join',
  ])('rejects unsupported Zoom URL %s', (url) => {
    expect(allowedTab(url)).toBe(false);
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
  it('stops every track if Chrome opens a stream after its acquisition deadline', async () => {
    vi.useFakeTimers();
    const opening = Promise.withResolvers<Pick<MediaStream, 'getTracks'>>();
    const audio = vi.fn();
    const video = vi.fn();
    vi.stubGlobal('navigator', {
      mediaDevices: { getUserMedia: () => opening.promise },
    });
    try {
      const timedOut = expect(openTabStream('synthetic-stream', 'both')).rejects.toThrow(
        'Tab capture timed out',
      );
      await vi.advanceTimersByTimeAsync(8000);
      await timedOut;
      opening.resolve({
        getTracks: () => [{ stop: audio }, { stop: video }] as unknown as MediaStreamTrack[],
      });
      await opening.promise;
      expect(audio).toHaveBeenCalledOnce();
      expect(video).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it('restores audio through one direct route and releases media even if disconnection throws', async () => {
    const stop = vi.fn();
    const close = vi.fn(async () => {});
    const portClose = vi.fn();
    const destination = {};
    const sourceConnect = vi.fn();
    const worklet = {
      port: {
        onmessage: null as ((event: { data: Float32Array }) => void) | null,
        close: portClose,
      },
      connect: vi.fn(),
      disconnect: vi.fn(() => {
        throw new Error('Already disconnected');
      }),
    };
    const track = { readyState: 'live', stop, addEventListener: vi.fn() };
    const getUserMedia = vi.fn(async () => ({ getTracks: () => [track] }));
    vi.stubGlobal('navigator', {
      mediaDevices: { getUserMedia },
    });
    vi.stubGlobal('chrome', { runtime: { getURL: (path: string) => path } });
    vi.stubGlobal(
      'AudioContext',
      class {
        sampleRate = LIMITS.audioSampleRate;
        state = 'running';
        destination = destination;
        audioWorklet = { addModule: async () => {} };
        createMediaStreamSource() {
          return { connect: sourceConnect };
        }
        resume = async () => {};
        close = close;
      },
    );
    vi.stubGlobal(
      'AudioWorkletNode',
      class {
        constructor() {
          return worklet;
        }
      },
    );
    const manager = new CaptureManager();
    try {
      const submit = vi.fn(async () => {});
      await manager.start('synthetic-stream', submit, () => {});
      expect(getUserMedia).toHaveBeenCalledExactlyOnceWith({
        audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: 'synthetic-stream' } },
        video: false,
      });
      expect(sourceConnect.mock.calls).toEqual([[destination], [worklet]]);
      expect(worklet.connect).toHaveBeenCalledExactlyOnceWith(destination);
      // Stop before the queued submission microtask runs.
      worklet.port.onmessage?.({ data: new Float32Array(3200) });
      expect(() => manager.stop()).not.toThrow();
      await Promise.resolve();
      expect(submit).not.toHaveBeenCalled();
      expect(stop).toHaveBeenCalledOnce();
      expect(worklet.port.onmessage).toBeNull();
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

describe('visual capture boundaries', () => {
  it('releases a stream that contains no video track', async () => {
    const stop = vi.fn();
    const video = { muted: false, srcObject: null, pause: vi.fn() };
    vi.stubGlobal('document', { createElement: () => video });
    const capture = new LiveVideo();
    try {
      const stream = {
        getVideoTracks: () => [],
        getTracks: () => [{ stop }],
      } as unknown as MediaStream;
      await expect(capture.start(stream, vi.fn())).rejects.toThrow('No video track');
      expect(stop).toHaveBeenCalledOnce();
      expect(video.srcObject).toBeNull();
      capture.stop();
      expect(stop).toHaveBeenCalledOnce();
    } finally {
      capture.stop();
      vi.unstubAllGlobals();
    }
  });

  it('does not acquire a native stream for an already cancelled frame', async () => {
    const getUserMedia = vi.fn();
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
    try {
      await expect(captureFrame('synthetic-stream', AbortSignal.abort())).rejects.toThrow(
        'Cancelled',
      );
      expect(getUserMedia).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('rejects a screenshot budget above the shared frame limit before decoding', async () => {
    await expect(
      normalizeVisibleFrame('data:image/jpeg;base64,AAAA', LIMITS.maxFrameBytes + 1),
    ).rejects.toThrow('Screenshot too large or unavailable');
  });
});

describe('screenshot quality preferences', () => {
  it.each([
    ['compact', 'compact'],
    ['balanced', 'balanced'],
    ['detailed', 'detailed'],
    ['unknown', 'balanced'],
    [null, 'balanced'],
  ] as const)('parses %s as %s', (input, expected) => {
    expect(parseScreenshotQuality(input)).toBe(expected);
  });

  it('reads the saved screenshot quality', async () => {
    vi.stubGlobal('chrome', {
      storage: {
        local: {
          get: vi.fn().mockResolvedValue({ 'shadow-mind.screenshot-quality': 'detailed' }),
        },
      },
    });
    try {
      await expect(readScreenshotQuality()).resolves.toBe('detailed');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('uses the balanced default when local storage cannot be read', async () => {
    vi.stubGlobal('chrome', {
      storage: {
        local: {
          get: vi.fn().mockRejectedValue(new Error('Storage unavailable')),
        },
      },
    });
    try {
      await expect(readScreenshotQuality()).resolves.toBe('balanced');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('saves the selected screenshot quality to extension storage', async () => {
    const set = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('chrome', { storage: { local: { set } } });
    try {
      await saveScreenshotQuality('compact');
      expect(set).toHaveBeenCalledExactlyOnceWith({
        'shadow-mind.screenshot-quality': 'compact',
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('surfaces storage failures so the settings UI can report them', async () => {
    vi.stubGlobal('chrome', {
      storage: {
        local: {
          set: vi.fn().mockRejectedValue(new Error('Storage unavailable')),
        },
      },
    });
    try {
      await expect(saveScreenshotQuality('detailed')).rejects.toThrow('Storage unavailable');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
