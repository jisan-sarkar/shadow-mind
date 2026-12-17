import { LIMITS } from '@shadow-mind/shared';
import type { VisualFrame } from '@shadow-mind/shared';
import { base64 } from './audio-processor';
import { openTabStream, stopStream } from './tab-capture';

// One explicitly requested tab-scoped frame. No video recording or continuous stream.
export async function captureFrame(streamId: string, signal: AbortSignal): Promise<VisualFrame> {
  if (signal.aborted) throw new Error('Cancelled');
  const stream = await openTabStream(streamId, 'video');
  const video = document.createElement('video');
  const stop = () => {
    stopStream(stream);
    video.pause();
    video.srcObject = null;
  };
  signal.addEventListener('abort', stop, { once: true });
  try {
    if (signal.aborted) throw new Error('Cancelled');
    video.muted = true;
    video.srcObject = stream;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        video.play(),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => reject(new Error('Frame timed out')), 3000);
        }),
      ]);
    } finally {
      if (timeout !== undefined) clearTimeout(timeout);
    }
    if (signal.aborted || !video.videoWidth || !video.videoHeight)
      throw new Error('Frame unavailable');
    const scale = Math.min(
      1,
      LIMITS.maxFrameWidth / video.videoWidth,
      LIMITS.maxFrameHeight / video.videoHeight,
    );
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.floor(video.videoHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    stop();
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.7),
    );
    if (
      signal.aborted ||
      !blob ||
      blob.type !== 'image/jpeg' ||
      !blob.size ||
      blob.size > LIMITS.maxFrameBytes
    )
      throw new Error('Frame rejected');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    try {
      if (signal.aborted) throw new Error('Cancelled');
      return { mimeType: 'image/jpeg', data: base64(bytes) };
    } finally {
      bytes.fill(0);
    }
  } finally {
    signal.removeEventListener('abort', stop);
    stop();
  }
}
