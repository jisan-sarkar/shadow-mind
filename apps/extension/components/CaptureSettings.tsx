import { useEffect, useState } from 'react';
import type { IntelligenceSettings } from '@shadow-mind/shared';
import {
  parseScreenshotQuality,
  readScreenshotQuality,
  saveScreenshotQuality,
} from '../lib/capture-preferences';
import type { ScreenshotQuality } from '../lib/capture-preferences';

type SampleInterval = NonNullable<IntelligenceSettings['visualSampleMs']>;

export function CaptureSettings({
  sampleInterval,
  onSampleInterval,
  preferencesReady,
}: {
  preferencesReady: boolean;
  sampleInterval: SampleInterval;
  onSampleInterval: (interval: SampleInterval) => void;
}) {
  const [quality, setQuality] = useState<ScreenshotQuality>('balanced');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    void readScreenshotQuality().then((choice) => {
      if (!active) return;
      setQuality(choice);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, []);

  async function save(choice: ScreenshotQuality) {
    setLoading(true);
    try {
      await saveScreenshotQuality(choice);
      setQuality(choice);
      setNotice('Screenshot quality saved.');
    } catch {
      setNotice('Could not save screenshot quality.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <section aria-labelledby="capture">
      <h2 id="capture">Capture</h2>
      <p>Manage how Shadow Mind receives information.</p>
      <div className="settings-group capture-policy">
        <h3>Audio & video</h3>
        <p>
          Authorize supported tab audio, captions and video for each session from the popup.
          Creating a session does not automatically start capture.
        </p>
        <p>Recorded voice questions are separate from continuous tab audio.</p>
      </div>
      <label htmlFor="screenshot-quality">Screenshot quality</label>
      <select
        id="screenshot-quality"
        value={quality}
        disabled={loading}
        onChange={(event) => void save(parseScreenshotQuality(event.currentTarget.value))}
      >
        <option value="compact">Data saving</option>
        <option value="balanced">Balanced (recommended)</option>
        <option value="detailed">High quality</option>
      </select>
      <p>Applies to screenshots for analysis and attachments.</p>
      {notice && <p role={notice.startsWith('Could not') ? 'alert' : 'status'}>{notice}</p>}
      <details>
        <summary>Advanced capture</summary>
        <label htmlFor="sample-interval">Video context sampling</label>
        <select
          id="sample-interval"
          value={sampleInterval}
          disabled={!preferencesReady}
          onChange={(event) =>
            onSampleInterval(Number(event.currentTarget.value) as SampleInterval)
          }
        >
          <option value={1800}>Every 1.8 seconds</option>
          <option value={3000}>Every 3 seconds</option>
          <option value={5000}>Every 5 seconds</option>
        </select>
        <p>Applies while video capture is on. A longer interval uses fewer visual samples.</p>
      </details>
    </section>
  );
}
