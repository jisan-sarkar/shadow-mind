import { useEffect, useState } from 'react';
import type { IntelligenceSettings } from '@shadow-mind/shared';
import {
  parseScreenshotQuality,
  readScreenshotQuality,
  saveScreenshotQuality,
} from '../lib/capture-preferences';
import type { ScreenshotQuality } from '../lib/capture-preferences';

type SampleInterval = NonNullable<IntelligenceSettings['visualSampleMs']>;

const qualityOptions: {
  value: ScreenshotQuality;
  label: string;
  description: string;
  recommended?: boolean;
}[] = [
  {
    value: 'compact',
    label: 'Data saving',
    description: 'Smaller images and lower data use.',
  },
  {
    value: 'balanced',
    label: 'Balanced',
    description: 'Clear detail with efficient uploads.',
    recommended: true,
  },
  {
    value: 'detailed',
    label: 'High quality',
    description: 'Preserves more image detail.',
  },
];

export function CaptureSettings({
  sampleInterval,
  onSampleInterval,
  preferencesReady,
  preferenceNotice,
  preferenceError,
}: {
  preferencesReady: boolean;
  sampleInterval: SampleInterval;
  onSampleInterval: (interval: SampleInterval) => void;
  preferenceNotice: string;
  preferenceError: boolean;
}) {
  const [quality, setQuality] = useState<ScreenshotQuality>('balanced');
  const [qualityNotice, setQualityNotice] = useState('');
  const [qualityLoading, setQualityLoading] = useState(true);
  const [qualitySaving, setQualitySaving] = useState(false);

  useEffect(() => {
    let active = true;
    void readScreenshotQuality().then((choice) => {
      if (!active) return;
      setQuality(choice);
      setQualityLoading(false);
    });
    return () => {
      active = false;
    };
  }, []);

  async function saveQuality(choice: ScreenshotQuality) {
    if (qualitySaving || qualityLoading || choice === quality) return;
    const previous = quality;
    setQuality(choice);
    setQualitySaving(true);
    setQualityNotice('Saving…');
    try {
      await saveScreenshotQuality(choice);
      setQualityNotice('Screenshot quality saved.');
    } catch {
      setQuality(previous);
      setQualityNotice('Could not save screenshot quality. Try again.');
    } finally {
      setQualitySaving(false);
    }
  }

  return (
    <section className="capture-settings" aria-labelledby="capture">
      <div className="capture-page-heading">
        <h2 id="capture">Capture</h2>
        <p>Manage screenshot quality and video sampling.</p>
      </div>

      <div className="capture-setting-section">
        <fieldset
          className="capture-quality-fieldset"
          aria-describedby="screenshot-quality-help"
          disabled={qualityLoading || qualitySaving}
        >
          <legend>Screenshot quality</legend>
          <p id="screenshot-quality-help" className="capture-setting-description">
            Applies to screenshots sent for analysis and attachments.
          </p>
          <div className="capture-quality-options">
            {qualityOptions.map((option) => (
              <label
                className="capture-quality-option"
                data-selected={quality === option.value}
                key={option.value}
              >
                <input
                  type="radio"
                  name="screenshot-quality"
                  value={option.value}
                  checked={quality === option.value}
                  onChange={() => void saveQuality(option.value)}
                />
                <span className="capture-quality-option-copy">
                  <span className="capture-quality-option-title">
                    <strong>{option.label}</strong>
                    {option.recommended && <span className="capture-recommended">Recommended</span>}
                  </span>
                  <span className="capture-quality-option-description">{option.description}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        {qualityLoading && (
          <p className="capture-feedback" role="status">
            Loading saved screenshot quality…
          </p>
        )}
        {qualityNotice && (
          <p
            className="capture-feedback"
            role={qualityNotice.startsWith('Could not') ? 'alert' : 'status'}
          >
            {qualityNotice}
          </p>
        )}
      </div>

      <div className="capture-setting-section">
        <div className="capture-setting-heading">
          <h3>Video sampling</h3>
          <p className="capture-setting-description">
            Choose how often visual context is sampled while video capture is active.
          </p>
        </div>
        <div className="capture-sampling-control">
          <label htmlFor="sample-interval">Sampling interval</label>
          <select
            id="sample-interval"
            value={sampleInterval}
            disabled={!preferencesReady}
            aria-describedby="sample-interval-help"
            onChange={(event) =>
              onSampleInterval(Number(event.currentTarget.value) as SampleInterval)
            }
          >
            <option value={1800}>Every 1.8 seconds</option>
            <option value={3000}>Every 3 seconds</option>
            <option value={5000}>Every 5 seconds</option>
          </select>
          <p id="sample-interval-help" className="capture-setting-description">
            Longer intervals use fewer visual samples.
          </p>
        </div>
        {!preferencesReady && (
          <p className="capture-feedback" role="status">
            Loading saved video sampling preference…
          </p>
        )}
        {preferenceNotice && (
          <p className="capture-feedback" role={preferenceError ? 'alert' : 'status'}>
            {preferenceNotice}
          </p>
        )}
      </div>

      <p className="capture-session-note">
        Audio, captions and video are controlled from the session popup. Creating a session does
        not automatically start capture.
      </p>
    </section>
  );
}
