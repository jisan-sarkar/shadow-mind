export function meetingPlatform(url: string | undefined) {
  if (!url) return null;
  try {
    const { protocol, origin, pathname, username, password } = new URL(url);
    if (protocol !== 'https:' || username || password) return null;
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

const configuredOrigins: string = import.meta.env.VITE_APPROVED_CAPTURE_ORIGINS ?? '';
const approvedOrigins = new Set(
  configuredOrigins.split(',').map((origin: string) => origin.trim()),
);
const meetingOrigins = new Set([
  'https://meet.google.com',
  'https://app.zoom.us',
  'https://teams.microsoft.com',
]);

export function approvedSelectionPatterns(): string[] {
  return [...new Set([...meetingOrigins, ...approvedOrigins])]
    .filter((origin) => {
      try {
        const url = new URL(origin);
        return (
          url.origin === origin &&
          (url.protocol === 'https:' ||
            (import.meta.env.MODE === 'test' &&
              url.protocol === 'http:' &&
              ['127.0.0.1', 'localhost'].includes(url.hostname)))
        );
      } catch {
        return false;
      }
    })
    .map((origin) => {
      const url = new URL(origin);
      return `${url.protocol}//${url.hostname}/*`;
    });
}

// Overlay presentation is user-initiated and does not grant capture permission.
export function allowedOverlayTab(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    if (
      parsed.username ||
      parsed.password ||
      !['http:', 'https:'].includes(parsed.protocol)
    ) return false;
    return (
      parsed.hostname !== 'chromewebstore.google.com' &&
      !(parsed.hostname === 'chrome.google.com' && /^\/webstore(?:\/|$)/.test(parsed.pathname))
    );
  } catch {
    return false;
  }
}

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
export function openTabStream(
  streamId: string,
  kind: 'audio' | 'video' | 'both',
): Promise<MediaStream> {
  const source = { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } };
  const opening = navigator.mediaDevices.getUserMedia({
    audio: kind !== 'video' ? (source as unknown as MediaTrackConstraints) : false,
    video: kind !== 'audio' ? (source as unknown as MediaTrackConstraints) : false,
  });
  return new Promise((resolve, reject) => {
    let timedOut = false;
    const deadline = setTimeout(() => {
      timedOut = true;
      reject(new Error('Tab capture timed out'));
    }, 8000);
    void opening.then(
      (stream) => {
        clearTimeout(deadline);
        if (timedOut) stopStream(stream);
        else resolve(stream);
      },
      (error) => {
        clearTimeout(deadline);
        reject(error);
      },
    );
  });
}
export function stopStream(stream: MediaStream | null): void {
  stream?.getTracks().forEach((track) => track.stop());
}
