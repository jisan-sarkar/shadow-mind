import { useEffect, useRef, useState } from 'react';
import type { CaptureSource } from '@shadow-mind/shared';
import { AUDIO_LEVEL_BARS } from '../../capture/audio-processor';
import { PairingCode } from '../../components/PairingCode';
import { Settings } from '../../components/Settings';
import { LIVE_VIEWER_URL } from '../../lib/api';
import { popupCommand } from '../../lib/messaging';
import type { MeetingDocument, PopupCommand } from '../../lib/messaging';
import { initialStatus } from '../../session/session-state';
import type { SessionStatus } from '../../session/session-state';

const sourceLabels: Record<CaptureSource, string> = {
  captions: 'Visible captions',
  tab_audio: 'Tab audio',
  selection: 'Selected text',
  frame: 'One tab frame',
};
const silence = Array<number>(AUDIO_LEVEL_BARS).fill(0);

function duration(milliseconds: number): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  return `${Math.floor(seconds / 60)
    .toString()
    .padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`;
}

export default function App() {
  const [status, setStatus] = useState(initialStatus());
  const [screen, setScreen] = useState<'session' | 'settings'>('session');
  const [consent, setConsent] = useState<{ meeting: MeetingDocument; source: CaptureSource }>();
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now);
  const running = useRef(false);
  const update = useRef(0);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const permission = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (consent) permission.current?.focus();
  }, [consent]);

  useEffect(() => {
    let active = true;
    const revision = update.current;
    const updates = new BroadcastChannel('shadow-mind-session');
    updates.onmessage = (message: MessageEvent<SessionStatus>) => {
      update.current++;
      setStatus(message.data);
      setNow(Date.now());
    };
    void popupCommand({ type: 'status' })
      .then((reply) => {
        if (active && revision === update.current && reply.ok) setStatus(reply.status);
      })
      .catch(() => {
        if (active) setError('Unable to read session status. Reopen the popup to retry.');
      });
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => {
      active = false;
      updates.close();
      clearInterval(timer);
    };
  }, []);

  async function run(command: PopupCommand) {
    if (running.current && command.type !== 'pause' && command.type !== 'end') return;
    running.current = true;
    setBusy(true);
    setError('');
    const revision = ++update.current;
    try {
      const reply = await popupCommand(command);
      if (!reply.ok) {
        setError(reply.message);
        return;
      }
      if (revision === update.current) setStatus(reply.status);
      return reply;
    } catch {
      setError('Unable to complete the action. Check the connection and try again.');
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  const act = (type: 'connect' | 'pause' | 'end' | 'reconnect' | 'renew') => {
    void run({ type });
  };
  const openCompanion = (
    <a
      className="quiet"
      href={
        new URL(
          status.viewerMode === 'manual'
            ? '/session'
            : status.viewerMode === 'live'
              ? '/live'
              : '/',
          LIVE_VIEWER_URL,
        ).href
      }
      target="_blank"
      rel="noreferrer"
    >
      Open companion ↗
    </a>
  );
  async function ask(source: CaptureSource) {
    if (status.capture === 'active') {
      if (!(await run({ type: 'pause' }))) return;
    }
    const reply = await run({ type: 'inspect-meeting' });
    if (!reply?.meeting) return;
    setAcknowledged(false);
    setScreen('session');
    setConsent({ meeting: reply.meeting, source });
  }
  function confirm() {
    if (!consent || !acknowledged) return;
    setConsent(undefined);
    void run({ type: 'begin', ...consent, authorized: true });
  }

  const code = status.pairingExpiresAt && status.pairingExpiresAt > now ? status.pairingCode : null;
  const levels =
    status.activityAt && now - status.activityAt < 1200 && status.audioLevels?.length
      ? status.audioLevels
      : silence;
  const heard = status.activityAt !== undefined && now - status.activityAt < 8000;
  const active =
    status.capture === 'active' && status.phase === 'ready' && Boolean(status.viewerMode);
  const announcement = status.cleanupPending
    ? 'Waiting to confirm session cleanup.'
    : status.phase === 'disconnected'
      ? 'Connection lost.'
      : code
        ? 'Pairing code available.'
        : active && status.inputSince && status.source
          ? `Capture started. ${sourceLabels[status.source]}.`
          : status.viewerMode && (status.startedAt ? 'Capture paused.' : 'Companion connected.');

  return (
    <main className="popup">
      <header>
        <h1>
          <span className="mark" aria-hidden="true" />
          Shadow Mind
        </h1>
        <button
          className="icon"
          ref={settingsButton}
          aria-label={screen === 'settings' ? 'Back to session' : 'Settings'}
          onClick={() => {
            setConsent(undefined);
            setScreen(screen === 'settings' ? 'session' : 'settings');
          }}
        >
          <svg
            aria-hidden="true"
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          >
            <path d="M4 8h16M4 16h16" />
            <circle cx="15" cy="8" r="2.5" className="knob" />
            <circle cx="9" cy="16" r="2.5" className="knob" />
          </svg>
        </button>
      </header>
      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement || ''}
      </p>
      {screen === 'settings' ? (
        <Settings enabled={status.mediaEnabled}>
          {status.viewerMode && status.phase === 'ready' && status.mediaEnabled && (
            <div className="stack">
              <button disabled={busy} onClick={() => void ask('captions')}>
                Use visible captions
              </button>
              <button disabled={busy} onClick={() => void ask('tab_audio')}>
                Use tab audio
              </button>
              {status.viewerMode === 'manual' && (
                <>
                  <button disabled={busy} onClick={() => void ask('selection')}>
                    Share selected text
                  </button>
                  <button disabled={busy} onClick={() => void ask('frame')}>
                    Share one tab frame
                  </button>
                </>
              )}
              {!active && (
                <button disabled={busy} onClick={() => act('renew')}>
                  Reconnect companion
                </button>
              )}
            </div>
          )}
        </Settings>
      ) : consent ? (
        <section className="stack" aria-label="Capture authorization">
          <h2>Authorize {sourceLabels[consent.source].toLowerCase()}</h2>
          {consent.source === 'tab_audio' && (
            <p className="muted">Tab audio includes everything playing in the meeting tab.</p>
          )}
          <label className="consent">
            <input
              ref={permission}
              type="checkbox"
              checked={acknowledged}
              onChange={(event) => setAcknowledged(event.target.checked)}
            />
            Everyone has consented to this input and the session permits AI assistance.
          </label>
          <div className="actions">
            <button
              onClick={() => {
                setConsent(undefined);
                settingsButton.current?.focus();
              }}
            >
              Cancel
            </button>
            <button className="primary" disabled={!acknowledged || busy} onClick={confirm}>
              Start capture
            </button>
          </div>
        </section>
      ) : status.phase === 'idle' ? (
        <section className="stack centered connect-view">
          <h2>Connect companion</h2>
          <span className="empty-code" aria-hidden="true">
            – – – – – –
          </span>
          <button className="primary" disabled={busy} onClick={() => act('connect')}>
            {busy ? 'Connecting…' : 'Connect'}
          </button>
        </section>
      ) : status.cleanupPending || status.phase !== 'ready' ? (
        <section className="stack centered">
          <h2>
            {status.cleanupPending
              ? 'Ending session'
              : status.phase === 'connecting'
                ? 'Connecting…'
                : 'Connection lost'}
          </h2>
          {status.phase === 'disconnected' && (
            <button className="primary" disabled={busy} onClick={() => act('reconnect')}>
              Retry connection
            </button>
          )}
          {!status.cleanupPending && (
            <button className="quiet" onClick={() => act('end')}>
              Disconnect
            </button>
          )}
        </section>
      ) : !status.viewerMode ? (
        <section className="stack centered" aria-label="Pair companion">
          {!code && (
            <h2>{status.viewerPaired ? 'Waiting for companion' : 'Pairing code expired'}</h2>
          )}
          {code && status.pairingExpiresAt && (
            <PairingCode code={code} expiry={status.pairingExpiresAt} now={now} />
          )}
          {!code && (
            <button className="primary" disabled={busy} onClick={() => act('renew')}>
              {status.viewerPaired ? 'Reconnect companion' : 'Get a new code'}
            </button>
          )}
          <div className="pairing-footer">
            {openCompanion}
            <button className="quiet" onClick={() => act('end')}>
              {status.startedAt ? 'End' : 'Disconnect'}
            </button>
          </div>
        </section>
      ) : active ? (
        <section className="stack active-view">
          <div className="row">
            <h2 className="active-label">
              {status.inputSince ? 'Session active' : 'Starting capture…'}
            </h2>
            <time>{duration(now - (status.startedAt ?? now))}</time>
          </div>
          <div className="activity-panel">
            {status.source === 'tab_audio' && (
              <div
                className="meter"
                role="img"
                aria-label={
                  levels.some((level) => level > 0) ? 'Audio detected' : 'No tab audio detected'
                }
              >
                {levels.map((level, index) => (
                  <i key={index} style={{ height: `${3 + 28 * level}px` }} />
                ))}
              </div>
            )}
            {status.source === 'captions' && (
              <p className="input-activity">
                {heard ? 'Captions received' : 'Waiting for captions'}
              </p>
            )}
            <div className="row muted">
              <span>Input source</span>
              <strong>{status.source && sourceLabels[status.source]}</strong>
            </div>
          </div>
          {status.source === 'captions' &&
            !heard &&
            status.inputSince &&
            now - (status.activityAt ?? status.inputSince) >= 8000 && (
              <button className="quiet" disabled={busy} onClick={() => void ask('tab_audio')}>
                Switch to tab audio
              </button>
            )}
          <div className="actions">
            <button onClick={() => act('pause')}>Pause</button>
            <button className="danger" onClick={() => act('end')}>
              End
            </button>
          </div>
          {openCompanion}
        </section>
      ) : (
        <section className="stack centered">
          <span className="ready-icon" aria-hidden="true">
            ✓
          </span>
          <h2>{status.startedAt ? 'Paused' : 'Connected'}</h2>
          <p className="muted">
            {!status.mediaEnabled
              ? 'Media is disabled in this extension build.'
              : status.startedAt
                ? 'Capture is off.'
                : 'Ready for an authorized session'}
          </p>
          <button
            className="primary"
            disabled={busy || !status.mediaEnabled}
            onClick={() => void ask(status.lastInput ?? 'captions')}
          >
            {status.startedAt ? 'Resume' : 'Start session'}
          </button>
          {status.startedAt ? (
            <button className="danger" onClick={() => act('end')}>
              End
            </button>
          ) : (
            <button className="quiet" onClick={() => act('end')}>
              Disconnect
            </button>
          )}
          {openCompanion}
        </section>
      )}
      {error ? (
        <p className="notice" role="alert">
          {error}
        </p>
      ) : (
        status.notice && (
          <p className="notice" role="status">
            {status.notice}
          </p>
        )
      )}
    </main>
  );
}
