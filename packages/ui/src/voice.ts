import { maxVoiceSeconds } from '@shadow-mind/shared';

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 16_384)
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 16_384));
  return btoa(binary);
}

export async function recordQuestion(
  signal: AbortSignal,
  onRecording: (stop: () => void) => void,
): Promise<string> {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined')
    throw new Error('Microphone recording is unavailable in this browser.');
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true },
  });
  const chunks: Blob[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abort: (() => void) | undefined;
  const release = () => stream.getTracks().forEach((track) => track.stop());
  try {
    signal.throwIfAborted();
    const recorder = new MediaRecorder(stream, { audioBitsPerSecond: 64_000 });
    const captured = new Promise<Blob>((resolve, reject) => {
      const stop = () => {
        if (recorder.state !== 'inactive') recorder.stop();
      };
      abort = () => {
        stop();
        release();
        reject(new DOMException('Recording cancelled', 'AbortError'));
      };
      signal.addEventListener('abort', abort, { once: true });
      recorder.addEventListener('error', () => reject(new Error('Microphone recording failed.')));
      recorder.addEventListener('dataavailable', ({ data }) => {
        if (data.size) chunks.push(data);
      });
      recorder.addEventListener(
        'stop',
        () => {
          release();
          resolve(new Blob(chunks, { type: recorder.mimeType }));
        },
        { once: true },
      );
      recorder.start();
      timer = setTimeout(stop, maxVoiceSeconds * 1000);
      onRecording(stop);
    });
    const file = await captured;
    signal.throwIfAborted();
    if (!file.size || file.size > 512 * 1024) throw new Error('Record a short question first.');
    const context = new OfflineAudioContext(1, 16_000, 16_000);
    const audio = await context.decodeAudioData(await file.arrayBuffer());
    const samples = Math.min(audio.length, 16_000 * maxVoiceSeconds);
    if (!samples) throw new Error('No speech was recorded.');
    const pcm = new DataView(new ArrayBuffer(samples * 2));
    const channels = Array.from({ length: audio.numberOfChannels }, (_, index) =>
      audio.getChannelData(index),
    );
    for (let index = 0; index < samples; index++) {
      let value = 0;
      for (const channel of channels) value += channel[index] ?? 0;
      const sample = Math.max(-1, Math.min(1, value / channels.length));
      pcm.setInt16(index * 2, sample < 0 ? sample * 32768 : sample * 32767, true);
    }
    signal.throwIfAborted();
    const bytes = new Uint8Array(pcm.buffer);
    try {
      return toBase64(bytes);
    } finally {
      bytes.fill(0);
    }
  } finally {
    clearTimeout(timer);
    if (abort) signal.removeEventListener('abort', abort);
    release();
    chunks.length = 0;
  }
}
