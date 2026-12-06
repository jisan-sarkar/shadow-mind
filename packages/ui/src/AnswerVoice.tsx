import { useEffect, useId, useState } from 'react';

type VoiceState = 'ready' | 'playing' | 'paused' | 'unavailable';
let active: { id: string; stop: () => void } | undefined;
const voicePreferencesKey = 'shadow-mind.voice-playback';
const rates = [0.75, 1, 1.25, 1.5, 2];

const previewIcons = {
  play: 'M8 5v14l11-7z',
  pause: 'M8 5v14M16 5v14',
  stop: 'M6 6h12v12H6z',
  refresh: 'M20 8a9 9 0 0 0-15-2L3 9m0-6v6h6M4 16a9 9 0 0 0 15 2l2-3m0 6v-6h-6',
  alert: 'M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18M12 7v6m0 3h.01',
  info: 'M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18M12 11v5m0-9h.01',
  audio: 'M3 9v6h4l5 4V5L7 9H3zM16 8a6 6 0 0 1 0 8M19 5a10 10 0 0 1 0 14',
} as const;

function PreviewIcon({ name }: { name: keyof typeof previewIcons }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={previewIcons[name]} />
    </svg>
  );
}

function storedVoice(strict = false) {
  try {
    const value = JSON.parse(localStorage.getItem(voicePreferencesKey) ?? '{}') as {
      voice?: unknown;
      speed?: unknown;
    };
    if (
      strict &&
      (!value ||
        typeof value !== 'object' ||
        Array.isArray(value) ||
        (value.voice !== undefined && typeof value.voice !== 'string') ||
        (value.speed !== undefined &&
          (typeof value.speed !== 'number' || !rates.includes(value.speed))))
    )
      throw new Error('Invalid voice preferences');
    return {
      voice: typeof value.voice === 'string' ? value.voice : '',
      speed: typeof value.speed === 'number' && rates.includes(value.speed) ? value.speed : 1,
    };
  } catch (error) {
    if (strict) throw error;
    return { voice: '', speed: 1 };
  }
}

export function AnswerVoice({
  text,
  audioBlocked = false,
  remember = false,
  initiallyOpen = remember,
  summaryLabel,
  summaryDescription,
  className,
  id: elementId,
  extensionLayout = false,
}: {
  text: string;
  audioBlocked?: boolean;
  remember?: boolean;
  initiallyOpen?: boolean;
  summaryLabel?: string;
  summaryDescription?: string;
  className?: string;
  id?: string;
  extensionLayout?: boolean;
}) {
  const id = useId();
  const [state, setState] = useState<VoiceState>('ready');
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [voiceURI, setVoice] = useState('');
  const [speed, setSpeed] = useState(1);
  const [open, setOpen] = useState(initiallyOpen);
  const [saveNotice, setSaveNotice] = useState('');
  const [loadFailed, setLoadFailed] = useState(false);
  const [readAttempt, setReadAttempt] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const engine =
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof SpeechSynthesisUtterance === 'function'
      ? window.speechSynthesis
      : undefined;

  useEffect(() => {
    if (!open || !engine) return;
    setLoaded(false);
    setLoadFailed(false);
    try {
      const persisted = storedVoice(extensionLayout);
      setVoice(persisted.voice);
      setSpeed(persisted.speed);
      setLoaded(true);
    } catch {
      setLoadFailed(true);
    }
    const load = () => {
      try {
        setVoices(engine.getVoices().filter(({ localService }) => localService));
      } catch {
        setVoices([]);
      }
    };
    const stop = () => {
      if (active?.id === id) active.stop();
    };
    load();
    engine.addEventListener('voiceschanged', load);
    window.addEventListener('pagehide', stop);
    return () => {
      engine.removeEventListener('voiceschanged', load);
      window.removeEventListener('pagehide', stop);
      stop();
    };
  }, [engine, id, open, readAttempt, extensionLayout]);

  useEffect(() => {
    if (audioBlocked && active?.id === id) active.stop();
  }, [audioBlocked, id]);

  if ((!engine || !text.trim()) && !extensionLayout)
    return remember ? (
      <div id={elementId} className={['answer-voice', className].filter(Boolean).join(' ')}>
        <div className="answer-voice-summary">
          <span className="answer-voice-title">{summaryLabel ?? 'Voice playback'}</span>
          {summaryDescription && <small>{summaryDescription}</small>}
        </div>
        <p>This browser does not expose a local speech engine.</p>
      </div>
    ) : null;
  const rememberVoice = (voice: string, rate: number) => {
    if (!remember) return true;
    try {
      localStorage.setItem(voicePreferencesKey, JSON.stringify({ voice, speed: rate }));
      setSaveNotice('Voice preference saved.');
      setSaveFailed(false);
      return true;
    } catch {
      setSaveNotice('Could not save the voice preference. Previous selection retained.');
      setSaveFailed(true);
      return false;
    }
  };
  const play = () => {
    if (!engine || audioBlocked || !text.trim() || (extensionLayout && (!loaded || loadFailed)))
      return;
    let available: SpeechSynthesisVoice[];
    try {
      available = engine.getVoices().filter(({ localService }) => localService);
    } catch {
      setState('unavailable');
      return;
    }
    const voice =
      available.find(({ voiceURI: uri }) => uri === voiceURI) ??
      available.find(({ lang }) => lang === document.documentElement.lang) ??
      available[0];
    if (!voice) return setState('unavailable');
    active?.stop();
    const readable = text
      .replace(/\x60{3}[\s\S]*?\x60{3}/g, ' Code example omitted. ')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/[#*_`]/g, '');
    let utterance: SpeechSynthesisUtterance;
    try {
      utterance = new SpeechSynthesisUtterance(readable);
      utterance.voice = voice;
      utterance.lang = voice.lang;
      utterance.rate = speed;
    } catch {
      setState('unavailable');
      return;
    }
    const stop = () => {
      active = undefined;
      try {
        engine.cancel();
      } catch {
        /* Browser speech engine became unavailable. */
      }
      setState('ready');
    };
    active = { id, stop };
    utterance.onend = () => {
      if (active?.stop !== stop) return;
      active = undefined;
      setState('ready');
    };
    utterance.onerror = () => {
      if (active?.stop !== stop) return;
      active = undefined;
      setState('unavailable');
    };
    setState('playing');
    try {
      engine.speak(utterance);
    } catch {
      active = undefined;
      setState('unavailable');
    }
  };

  if (extensionLayout) {
    const playing = state === 'playing' || state === 'paused';
    const blocked = !loaded || loadFailed;
    const status = !engine
      ? 'unavailable'
      : audioBlocked
        ? 'blocked'
        : loadFailed
          ? 'load-error'
          : !loaded
            ? 'loading'
            : !voices.length
              ? 'no-voices'
              : state === 'unavailable'
                ? 'failed'
                : state;
    const description = {
      unavailable: 'This browser does not provide a local speech engine.',
      blocked: 'Turn off session audio capture before playing answers to prevent audio feedback.',
      'load-error': 'Could not load voice preferences.',
      loading: 'Loading voice preferences…',
      'no-voices': 'No local browser voices are available.',
      failed: 'The selected voice could not play the preview.',
      playing: 'Playing preview…',
      paused: 'Playback paused.',
      ready: '',
    }[status];
    function choose(voice: string, rate: number) {
      if (
        blocked ||
        !rates.includes(rate) ||
        (voice &&
          voice !== voiceURI &&
          !voices.some((item) => item.voiceURI === voice && item.localService))
      )
        return;
      if (active?.id === id) active.stop();
      if (rememberVoice(voice, rate)) {
        setVoice(voice);
        setSpeed(rate);
        setState('ready');
      }
    }
    return (
      <details
        id={elementId}
        className="answer-voice b11-voice"
        open={open}
        onToggle={(event) => setOpen(event.currentTarget.open)}
      >
        <summary>
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            aria-hidden="true"
          >
            <path d="M3 9v6h4l5 4V5L7 9H3zM16 8a6 6 0 0 1 0 8M19 5a10 10 0 0 1 0 14" />
          </svg>
          <span className="b11-voice-copy">
            <strong>Voice playback</strong>
            <small>Local voice, speed and preview</small>
          </span>
          <svg
            className="b11-chevron"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            aria-hidden="true"
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </summary>
        {open && (
          <div className="b11-voice-content">
            {engine && (
              <>
                <div className="b11-field">
                  <label htmlFor={id + '-voice'}>Voice and language</label>
                  <select
                    id={id + '-voice'}
                    value={voices.some((voice) => voice.voiceURI === voiceURI) ? voiceURI : ''}
                    disabled={blocked || !voices.length}
                    onChange={(event) => choose(event.currentTarget.value, speed)}
                  >
                    <option value="">Default local voice</option>
                    {voices.map((voice) => (
                      <option key={voice.voiceURI} value={voice.voiceURI}>
                        {voice.name} · {voice.lang}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="b11-field">
                  <span id={id + '-speed'}>Playback speed</span>
                  <div className="b11-speeds" role="group" aria-labelledby={id + '-speed'}>
                    {rates.map((rate) => (
                      <button
                        type="button"
                        key={rate}
                        disabled={blocked}
                        aria-pressed={speed === rate}
                        onClick={() => choose(voiceURI, rate)}
                      >
                        {rate}×
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}
            {description && (
              <p
                className="b11-voice-status"
                data-state={status}
                role={status === 'failed' || status === 'load-error' ? 'alert' : 'status'}
              >
                <PreviewIcon
                  name={
                    ['failed', 'blocked', 'unavailable', 'no-voices', 'load-error'].includes(
                      status,
                    )
                      ? 'alert'
                      : status === 'playing'
                        ? 'audio'
                        : 'info'
                  }
                />
                <span>{description}</span>
              </p>
            )}
            {loadFailed && (
              <button type="button" onClick={() => setReadAttempt((attempt) => attempt + 1)}>
                Retry voice preferences
              </button>
            )}
            {engine && (
              <div className="b11-play-controls">
                <button
                  className="primary"
                  type="button"
                  disabled={audioBlocked || !voices.length || blocked}
                  onClick={play}
                >
                  <PreviewIcon name={playing ? 'refresh' : 'play'} />
                  {playing ? 'Replay' : state === 'unavailable' ? 'Retry preview' : 'Play preview'}
                </button>
                {playing && (
                  <>
                    <button
                      type="button"
                      disabled={audioBlocked}
                      onClick={() => {
                        if (active?.id !== id || audioBlocked) return;
                        try {
                          if (state === 'paused') engine.resume();
                          else engine.pause();
                          setState(state === 'paused' ? 'playing' : 'paused');
                        } catch {
                          active?.stop();
                          setState('unavailable');
                        }
                      }}
                    >
                      <PreviewIcon name={state === 'paused' ? 'play' : 'pause'} />
                      {state === 'paused' ? 'Resume' : 'Pause'}
                    </button>
                    <button
                      type="button"
                      aria-label="Stop playback"
                      title="Stop playback"
                      onClick={() => {
                        if (active?.id === id) active.stop();
                      }}
                    >
                      <PreviewIcon name="stop" />
                    </button>
                  </>
                )}
              </div>
            )}
            {engine && <small>Uses local browser voices, not an external speech service.</small>}
            {saveNotice && (
              <p
                className="b11-voice-status"
                data-state={saveFailed ? 'failed' : 'saved'}
                role={saveFailed ? 'alert' : 'status'}
              >
                {saveNotice}
              </p>
            )}
          </div>
        )}
      </details>
    );
  }
  if (!engine) return null;

  return (
    <details
      id={elementId}
      className={['answer-voice', className].filter(Boolean).join(' ')}
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>
        <span className="answer-voice-summary">
          <span className="answer-voice-title">
            {summaryLabel ?? (remember ? 'Voice preferences and preview' : 'Voice playback')}
          </span>
          {summaryDescription && <small>{summaryDescription}</small>}
        </span>
      </summary>
      <div className="voice-controls">
        {audioBlocked && (
          <p>
            Turn session audio off before playing answers to avoid feeding playback into capture.
          </p>
        )}
        <label>
          Voice and language
          <select
            value={voiceURI}
            onChange={(e) => {
              if (rememberVoice(e.target.value, speed)) setVoice(e.target.value);
            }}
            disabled={!voices.length}
          >
            <option value="">Default local voice</option>
            {voices.map((voice) => (
              <option key={voice.voiceURI} value={voice.voiceURI}>
                {voice.name} · {voice.lang}
              </option>
            ))}
          </select>
        </label>
        <label>
          Playback speed
          <select
            value={speed}
            onChange={(e) => {
              const next = Number(e.target.value);
              if (rememberVoice(voiceURI, next)) setSpeed(next);
            }}
          >
            {rates.map((rate) => (
              <option key={rate} value={rate}>
                {rate}×
              </option>
            ))}
          </select>
        </label>
        <button type="button" disabled={audioBlocked || !voices.length} onClick={play}>
          {state === 'playing' || state === 'paused'
            ? 'Replay'
            : remember
              ? 'Play preview'
              : 'Play answer'}
        </button>
        {(state === 'playing' || state === 'paused') && (
          <>
            <button
              type="button"
              onClick={() => {
                if (active?.id !== id) return;
                if (state === 'paused') engine.resume();
                else engine.pause();
                setState(state === 'paused' ? 'playing' : 'paused');
              }}
            >
              {state === 'paused' ? 'Resume playback' : 'Pause playback'}
            </button>
            <button
              type="button"
              onClick={() => {
                if (active?.id === id) active.stop();
              }}
            >
              Stop playback
            </button>
          </>
        )}
        <span role="status">
          {!voices.length
            ? 'No local speech voice is available.'
            : state === 'unavailable'
              ? 'The selected voice could not play this answer.'
              : state === 'playing'
                ? 'Playing answer.'
                : state === 'paused'
                  ? 'Playback paused.'
                  : ''}
        </span>
        {saveNotice && <span role="status">{saveNotice}</span>}
      </div>
    </details>
  );
}
