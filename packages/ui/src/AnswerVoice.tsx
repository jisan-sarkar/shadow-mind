import { useEffect, useId, useState } from 'react';

type VoiceState = 'ready' | 'playing' | 'paused' | 'unavailable';
let active: { id: string; stop: () => void } | undefined;
const voicePreferencesKey = 'shadow-mind.voice-playback';
const rates = [0.75, 1, 1.25, 1.5, 2];

function storedVoice() {
  try {
    const value = JSON.parse(localStorage.getItem(voicePreferencesKey) ?? '{}') as {
      voice?: unknown;
      speed?: unknown;
    };
    return {
      voice: typeof value.voice === 'string' ? value.voice : '',
      speed: typeof value.speed === 'number' && rates.includes(value.speed) ? value.speed : 1,
    };
  } catch {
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
}: {
  text: string;
  audioBlocked?: boolean;
  remember?: boolean;
  initiallyOpen?: boolean;
  summaryLabel?: string;
  summaryDescription?: string;
  className?: string;
  id?: string;
}) {
  const id = useId();
  const [state, setState] = useState<VoiceState>('ready');
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [voiceURI, setVoice] = useState('');
  const [speed, setSpeed] = useState(1);
  const [open, setOpen] = useState(initiallyOpen);
  const [saveNotice, setSaveNotice] = useState('');
  const engine =
    typeof window !== 'undefined' && 'speechSynthesis' in window
      ? window.speechSynthesis
      : undefined;

  useEffect(() => {
    if (!open || !engine) return;
    const persisted = storedVoice();
    setVoice(persisted.voice);
    setSpeed(persisted.speed);
    const load = () => setVoices(engine.getVoices().filter(({ localService }) => localService));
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
  }, [engine, id, open]);

  useEffect(() => {
    if (audioBlocked && active?.id === id) active.stop();
  }, [audioBlocked, id]);

  if (!engine || !text.trim())
    return remember ? (
      <div id={elementId} className={['answer-voice', className].filter(Boolean).join(' ')}>
        <div className="answer-voice-summary">
          <span className="answer-voice-title">
            {summaryLabel ?? 'Voice playback'}
          </span>
          {summaryDescription && <small>{summaryDescription}</small>}
        </div>
        <p>This browser does not expose a local speech engine.</p>
      </div>
    ) : null;
  const rememberVoice = (voice: string, rate: number) => {
    if (!remember) return;
    try {
      localStorage.setItem(voicePreferencesKey, JSON.stringify({ voice, speed: rate }));
      setSaveNotice('Voice preference saved.');
    } catch {
      setSaveNotice('Could not save the voice preference.');
    }
  };
  const play = () => {
    const voice =
      voices.find(({ voiceURI: uri }) => uri === voiceURI) ??
      voices.find(({ lang }) => lang === document.documentElement.lang) ??
      voices[0];
    if (!voice) return setState('unavailable');
    active?.stop();
    const readable = text
      .replace(/\x60{3}[\s\S]*?\x60{3}/g, ' Code example omitted. ')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/[#*_`]/g, '');
    const utterance = new SpeechSynthesisUtterance(readable);
    utterance.voice = voice;
    utterance.lang = voice.lang;
    utterance.rate = speed;
    const stop = () => {
      active = undefined;
      engine.cancel();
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
              setVoice(e.target.value);
              rememberVoice(e.target.value, speed);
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
              setSpeed(next);
              rememberVoice(voiceURI, next);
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
