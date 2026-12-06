import { useEffect, useState } from 'react';
import '../assets/capture-v617.css';
import type { IntelligenceSettings } from '@shadow-mind/shared';
import { readScreenshotQuality, saveScreenshotQuality } from '../lib/capture-preferences';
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
    description: 'Smaller uploads for simple text and diagrams.',
  },
  {
    value: 'balanced',
    label: 'Balanced',
    description: 'Clear detail with efficient data usage.',
    recommended: true,
  },
  {
    value: 'detailed',
    label: 'High quality',
    description: 'Preserve more detail in dense text and complex visuals.',
  },
];

function QualityIcon({ quality }: { quality: ScreenshotQuality }) {
  const path = quality === 'compact'
    ? 'M4 9h5V4m11 5h-5V4M4 15h5v5m11-5h-5v5'
    : quality === 'detailed'
      ? 'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5M9 12h6m-3-3v6'
      : 'M4 6h16M4 12h16M4 18h16M8 3v6m8 0v6m-6 0v6';
  return <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path} /></svg>;
}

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
    <section className="capture-settings b08-capture" aria-labelledby="capture">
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
            Choose the image quality for captured screenshots and screenshot attachments.
          </p>
          <div className="capture-quality-options">
            {qualityOptions.map((option) => (
              <label
                className="capture-quality-option"
                data-selected={quality === option.value}
                key={option.value}
              >
                <span className="b08-choice-icon"><QualityIcon quality={option.value} /></span>
                <span className="capture-quality-option-copy">
                  <span className="capture-quality-option-title">
                    <strong>{option.label}</strong>
                    {option.recommended && <span className="capture-recommended">Recommended</span>}
                  </span>
                  <span className="capture-quality-option-description">{option.description}</span>
                </span>
                <input
                  type="radio"
                  name="screenshot-quality"
                  value={option.value}
                  checked={quality === option.value}
                  onChange={() => void saveQuality(option.value)}
                />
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
            Control how frequently visual context is sampled while video is active.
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
            {sampleInterval === 1800 ? 'More frequent visual updates for changing screen content.' : sampleInterval === 3000 ? 'A middle ground between update frequency and data usage.' : 'Fewer visual samples, suitable for relatively static content.'}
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

      <div className="capture-session-note b08-note">
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true"><path d="M12 3l8 3v6c0 5-8 9-8 9s-8-4-8-9V6z" /></svg>
        <div><strong>Capture is always opt-in</strong><p>These preferences do not activate capture. Audio, captions and video are controlled from your session.</p></div>
      </div>
    </section>
  );
}
