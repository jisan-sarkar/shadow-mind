export function meetingPlatform(url: string | undefined) {
  if (!url) return null;
  try {
    const { protocol, origin, pathname } = new URL(url);
    if (protocol !== 'https:') return null;
    if (origin === 'https://meet.google.com' && /^\/[a-z]{3}-[a-z]{4}-[a-z]{3}\/?$/.test(pathname))
      return 'meet';
    if (origin === 'https://app.zoom.us' && /^\/wc\/\d+\/(join|start)\/?$/.test(pathname))
      return 'zoom';
    if (
      origin === 'https://teams.microsoft.com' &&
      (/^\/l\/meetup-join\/19:meeting_[a-z0-9_=-]+@thread\.(?:v2|skype)\/0\/?$/i.test(
        decodeURIComponent(pathname),
      ) ||
        /^\/meet\/\d+\/?$/.test(pathname))
    )
      return 'teams';
  } catch {
    return null;
  }
  return null;
}

const approvedOrigins = new Set(
  (import.meta.env.VITE_APPROVED_CAPTURE_ORIGINS ?? '')
    .split(',')
    .map((origin: string) => origin.trim()),
);
const meetingOrigins = new Set([
  'https://meet.google.com',
  'https://app.zoom.us',
  'https://teams.microsoft.com',
]);

export function allowedTab(url: string | undefined): boolean {
  if (meetingPlatform(url)) return true;
  if (!url) return false;
  try {
    const parsed = new URL(url);
    const localFixture =
      import.meta.env.MODE === 'test' &&
      parsed.protocol === 'http:' &&
      ['127.0.0.1', 'localhost'].includes(parsed.hostname);
    return (
      !parsed.username &&
      !parsed.password &&
      !meetingOrigins.has(parsed.origin) &&
      (parsed.protocol === 'https:' || localFixture) &&
      approvedOrigins.has(parsed.origin)
    );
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
