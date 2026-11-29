export function allowedTab(url: string | undefined): boolean {
  if (!url) return false;
  try {
    return new URL(url).origin === 'https://meet.google.com';
  } catch {
    return false;
  }
}

// Chrome's tabCapture stream ID is mandatory; never fall back to microphone or desktop.
export function openTabStream(streamId: string, kind: 'audio' | 'video'): Promise<MediaStream> {
  const source = { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } };
  return navigator.mediaDevices.getUserMedia({
    audio: kind === 'audio' ? (source as unknown as MediaTrackConstraints) : false,
    video: kind === 'video' ? (source as unknown as MediaTrackConstraints) : false,
  });
}
export function stopStream(stream: MediaStream | null): void {
  stream?.getTracks().forEach((track) => track.stop());
}
