import { useEffect, useRef, useState } from 'react';
import '../assets/capture-v617.css';
import type { IntelligenceSettings } from '@shadow-mind/shared';
import {
  parseStoredScreenshotQuality,
  readStoredScreenshotQuality,
  saveScreenshotQuality,
  screenshotQualityKey,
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

function SaveStatusIcon({ status }: { status: string }) {
  const path =
    status === 'saved'
      ? 'm5 12 4 4L19 6'
      : status === 'saving' || status === 'loading'
        ? 'M20 7v5h-5M20 12a8 8 0 0 0-14-5L4 9M4 17v-5h5M4 12a8 8 0 0 0 14 5l2-2'
        : 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20ZM12 11v5M12 7h.01';
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  );
}

function QualityIcon({ quality }: { quality: ScreenshotQuality }) {
  const path =
    quality === 'compact'
      ? 'M4 9h5V4m11 5h-5V4M4 15h5v5m11-5h-5v5'
      : quality === 'detailed'
        ? 'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5M9 12h6m-3-3v6'
        : 'M4 7h16M4 17h16M8 4v6M16 14v6';
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  );
}

// Keep this state in the Settings page, so switching categories cannot lose an
// in-flight write or replace an unread preference with a guessed saved value.
export function useCaptureQuality() {
  const [quality, setQuality] = useState<ScreenshotQuality | undefined>();
  const [phase, setPhase] = useState<
    'loading' | 'idle' | 'saving' | 'saved' | 'load-error' | 'save-error'
  >('loading');
  const [attempt, setAttempt] = useState(0);
  const writing = useRef(false);
  useEffect(() => {
    let active = true;
    let changed = false;
    setPhase('loading');
    const onStorageChange = (
      changes: Record<string, chrome.storage.StorageChange>,
      area: string,
    ) => {
      if (!active || area !== 'local' || !changes[screenshotQualityKey] || writing.current) return;
      changed = true;
      try {
        setQuality(parseStoredScreenshotQuality(changes[screenshotQualityKey].newValue));
        setPhase('idle');
      } catch {
        setQuality(undefined);
        setPhase('load-error');
      }
    };
    chrome.storage.onChanged.addListener(onStorageChange);
    void readStoredScreenshotQuality().then(
      (choice) => {
        if (!active || changed) return;
        setQuality(choice);
        setPhase('idle');
      },
      () => {
        if (!active || changed) return;
        setQuality(undefined);
        setPhase('load-error');
      },
    );
    return () => {
      active = false;
      chrome.storage.onChanged.removeListener(onStorageChange);
    };
  }, [attempt]);

  async function save(choice: ScreenshotQuality) {
    if (writing.current || quality === undefined || phase === 'loading' || choice === quality)
      return;
    writing.current = true;
    const previous = quality;
    setQuality(choice);
    setPhase('saving');
    try {
      await saveScreenshotQuality(choice);
      setPhase('saved');
    } catch {
      setQuality(previous);
      setPhase('save-error');
    } finally {
      writing.current = false;
    }
  }
  function retry() {
    if (writing.current) return;
    setPhase('loading');
    setAttempt((n) => n + 1);
  }
  return { quality, phase, save, retry };
}

export function CaptureSettings({
  qualityState,
  sampleInterval,
  onSampleInterval,
  preferencesReady,
  preferencesSaving,
  preferenceNotice,
  preferenceError,
  retryPreferences,
}: {
  qualityState: ReturnType<typeof useCaptureQuality>;
  preferencesReady: boolean;
  preferencesSaving: boolean;
  sampleInterval: SampleInterval;
  onSampleInterval: (interval: SampleInterval) => void;
  preferenceNotice: string;
  preferenceError: boolean;
  retryPreferences: () => void;
}) {
  const { quality, phase, save, retry } = qualityState;
  const blocked =
    phase === 'loading' ||
    phase === 'saving' ||
    preferencesSaving ||
    (!preferencesReady && !preferenceError);
  const error = phase === 'load-error' || phase === 'save-error' || preferenceError;
  const saved = phase === 'saved' || preferenceNotice === 'Preferences saved.';
  const [showSaved, setShowSaved] = useState(saved);
  useEffect(() => {
    if (blocked || error || !saved) return;
    setShowSaved(true);
    const timer = window.setTimeout(() => setShowSaved(false), 3000);
    return () => window.clearTimeout(timer);
  }, [blocked, error, saved, phase, preferenceNotice]);
  const status = blocked
    ? phase === 'saving' || preferencesSaving
      ? 'saving'
      : 'loading'
    : error
      ? 'error'
      : saved && showSaved
        ? 'saved'
        : 'idle';
  const messages = [
    phase === 'load-error'
      ? 'Could not load screenshot quality.'
      : phase === 'save-error'
        ? 'Could not save screenshot quality. Try again.'
        : '',
    preferenceError ? preferenceNotice : '',
  ].filter(Boolean);
  const feedback =
    status === 'loading'
      ? 'Loading preferences…'
      : status === 'saving'
        ? 'Saving…'
        : status === 'error'
          ? messages.join(' ')
          : status === 'saved'
            ? 'Preferences saved.'
            : 'Changes save automatically';
  return (
    <section className="capture-settings b08-capture" aria-labelledby="capture">
      <div className="capture-page-heading">
        <h2 id="capture">Capture</h2>
        <p>Manage screenshot quality and video sampling.</p>
      </div>

      <div className="capture-setting-section">
        <div className="capture-setting-heading">
          <h3 id="screenshot-quality-heading">Screenshot quality</h3>
          <p id="screenshot-quality-help" className="capture-setting-description">
            Choose the image quality for captured screenshots and screenshot attachments.
          </p>
        </div>
        <fieldset
          className="capture-quality-fieldset"
          aria-labelledby="screenshot-quality-heading"
          aria-describedby="screenshot-quality-help"
          disabled={blocked || quality === undefined}
        >
          <div className="capture-quality-options">
            {qualityOptions.map((option) => (
              <label
                className="capture-quality-option"
                data-selected={quality === option.value}
                key={option.value}
              >
                <span className="b08-choice-icon">
                  <QualityIcon quality={option.value} />
                </span>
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
                  onChange={() => void save(option.value)}
                />
              </label>
            ))}
          </div>
        </fieldset>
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
            value={preferencesReady ? sampleInterval : ''}
            disabled={!preferencesReady || blocked}
            aria-describedby="sample-interval-help"
            onChange={(event) =>
              onSampleInterval(Number(event.currentTarget.value) as SampleInterval)
            }
          >
            {!preferencesReady && <option value="">Preference unavailable</option>}
            <option value={1800}>Every 1.8 seconds</option>
            <option value={3000}>Every 3 seconds</option>
            <option value={5000}>Every 5 seconds</option>
          </select>
          <small id="sample-interval-help" className="capture-setting-description">
            {!preferencesReady
              ? 'Load the saved preference to choose an interval.'
              : sampleInterval === 1800
                ? 'More frequent visual updates for changing screen content.'
                : sampleInterval === 3000
                  ? 'A middle ground between update frequency and data usage.'
                  : 'Fewer visual samples, suitable for relatively static content.'}
          </small>
        </div>
      </div>

      <div className="capture-session-note b08-note">
        <svg
          viewBox="0 0 24 24"
          width="20"
          height="20"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M12 3l8 3v6c0 5-8 9-8 9s-8-4-8-9V6z" />
        </svg>
        <div>
          <strong>Capture is always opt-in</strong>
          <p>
            These preferences do not activate capture. Audio, captions and video are controlled from
            your session.
          </p>
        </div>
      </div>
      <div className="b08-save" data-state={status}>
        <span role={status === 'error' ? 'alert' : 'status'} aria-live="polite">
          <SaveStatusIcon status={status} />
          <span>{feedback}</span>
        </span>
        {phase === 'load-error' && (
          <button type="button" disabled={blocked} onClick={retry}>
            Retry quality
          </button>
        )}
        {!preferencesReady && preferenceError && (
          <button type="button" disabled={blocked} onClick={retryPreferences}>
            Retry preferences
          </button>
        )}
      </div>
    </section>
  );
}
