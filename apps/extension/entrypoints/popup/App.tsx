import { needsProviderSettings, providerIssueMessage } from '@shadow-mind/shared';
import type { ProviderIssue } from '@shadow-mind/shared';
import { useEffect, useRef, useState } from 'react';
import type { CaptureSource } from '@shadow-mind/shared';
import { AUDIO_LEVEL_BARS } from '../../capture/audio-processor';
import { PairingCode } from '../../components/PairingCode';
import { readAiCapabilities } from '../../lib/ai-settings';
import { useExtensionTheme } from '../../lib/theme';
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
  useExtensionTheme();
  const [configurationNotice, setConfigurationNotice] = useState('');
  const [status, setStatus] = useState(initialStatus());
  const [screen, setScreen] = useState<'session' | 'actions'>('session');
  const [consent, setConsent] = useState<{ meeting: MeetingDocument; source: CaptureSource }>();
  const [preview, setPreview] = useState<{ id: string; url: string; grant: string }>();
  const [profile, setProfile] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [providerIssue, setProviderIssue] = useState<ProviderIssue>();
  const [checkingProvider, setCheckingProvider] = useState(false);
  const [now, setNow] = useState(Date.now);
  const running = useRef<object | undefined>(undefined);
  const update = useRef(0);
  const sessionActionsButton = useRef<HTMLButtonElement>(null);
  const permission = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => {
      void readAiCapabilities(controller.signal)
        .then(({ configuration }) => {
          const notices: Record<string, string> = {
            missing: providerIssueMessage['missing-configuration'],
            unavailable: providerIssueMessage['configuration-unavailable'],
          };
          setConfigurationNotice(notices[configuration] ?? '');
        })
        .catch(() => {});
    };
    refresh();
    window.addEventListener('focus', refresh);
    return () => {
      controller.abort();
      window.removeEventListener('focus', refresh);
    };
  }, []);
  const openSettings = () =>
    void chrome.runtime.openOptionsPage().catch(() => setError('Could not open Settings.'));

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

  useEffect(() => {
    if (!preview) return;
    const discard = () => {
      void popupCommand({ type: 'discard-image', previewId: preview.id }).catch(() => {});
    };
    const timeout = setTimeout(() => {
      setPreview(undefined);
      setError('The screenshot preview expired. Capture it again to share.');
    }, 30_000);
    window.addEventListener('pagehide', discard);
    return () => {
      clearTimeout(timeout);
      window.removeEventListener('pagehide', discard);
      discard();
    };
  }, [preview]);
  useEffect(() => {
    if (preview && (status.phase !== 'ready' || status.visionGrant !== preview.grant))
      setPreview(undefined);
  }, [preview, status.phase, status.visionGrant]);

  async function run(command: PopupCommand) {
    if (running.current && command.type !== 'pause' && command.type !== 'end') return;
    const operation = {};
    running.current = operation;
    setBusy(true);
    setError('');
    setProviderIssue(undefined);
    setCheckingProvider(command.type === 'begin' || (command.type === 'vision' && command.enabled));
    const revision = ++update.current;
    try {
      const reply = await popupCommand(command);
      if (running.current !== operation) return;
      if (!reply.ok) {
        setError(reply.message);
        setProviderIssue(reply.providerIssue);
        return;
      }
      if (revision === update.current) setStatus(reply.status);
      return reply;
    } catch {
      if (running.current === operation)
        setError('Unable to complete the action. Check the connection and try again.');
    } finally {
      if (running.current === operation) {
        running.current = undefined;
        setBusy(false);
        setCheckingProvider(false);
      }
    }
  }
  const act = (type: 'connect' | 'pause' | 'end' | 'reconnect' | 'renew') => {
    void run({ type });
  };
  const openCompanion = (
    <a className="quiet" href={LIVE_VIEWER_URL} target="_blank" rel="noreferrer">
      Open companion ↗
    </a>
  );
  async function ask(source: CaptureSource) {
    const reply = await run({ type: 'inspect-meeting' });
    if (!reply?.meeting) return;
    setAcknowledged(false);
    setScreen('session');
    setConsent({
      meeting: reply.meeting,
      source: source === 'captions' && !reply.captionsAvailable ? 'tab_audio' : source,
    });
  }
  async function confirm() {
    if (!consent || !acknowledged) return;
    setConsent(undefined);
    if (consent.source === 'frame' && status.viewerMode === 'live') {
      const result = await run({
        type: 'preview-image',
        meeting: consent.meeting,
        authorized: true,
      });
      if (result?.preview && result.status.visionGrant)
        setPreview({ ...result.preview, grant: result.status.visionGrant });
    } else {
      if (status.capture === 'active' && !(await run({ type: 'pause', sourceChange: true })))
        return;
      void run({ type: 'begin', ...consent, authorized: true });
    }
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

  const displayedProviderIssue = error ? providerIssue : status.providerIssue;
  const showProviderSettings =
    displayedProviderIssue && needsProviderSettings(displayedProviderIssue);
  return (
    <main className="popup">
      <header>
        <h1>
          <span className="mark" aria-hidden="true" />
          Shadow Mind
        </h1>
        <div className="actions">
          {(status.viewerMode || screen === 'actions') && (
            <button
              className="icon"
              ref={sessionActionsButton}
              aria-label={screen === 'actions' ? 'Back to session' : 'Session actions'}
              title={screen === 'actions' ? 'Back to session' : 'Session actions'}
              onClick={() => {
                setConsent(undefined);
                setPreview(undefined);
                setScreen(screen === 'actions' ? 'session' : 'actions');
              }}
            >
              <span aria-hidden="true">⋯</span>
            </button>
          )}
          <button className="icon" aria-label="Settings" title="Settings" onClick={openSettings}>
            <svg
              aria-hidden="true"
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M9.5 3.5h5l.5 2.4 1.5.9 2.4-.8 2.5 4.3-1.9 1.6v1.8l1.9 1.6-2.5 4.3-2.4-.8-1.5.9-.5 2.3h-5L9 19.7l-1.5-.9-2.4.8-2.5-4.3 1.9-1.6v-1.8l-1.9-1.6L5.1 6l2.4.8L9 5.9z" />
              <circle cx="12" cy="12.8" r="3" />
            </svg>
          </button>
        </div>
      </header>
      {configurationNotice && !active && !(providerIssue || status.providerIssue) && (
        <div className="stack configure-ai">
          <p className="notice" role="status">
            {configurationNotice}
          </p>
          <button className="quiet" type="button" onClick={openSettings}>
            Open Settings
          </button>
        </div>
      )}
      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement || ''}
      </p>
      {screen === 'actions' ? (
        <section className="stack" aria-label="Session actions">
          <h2>Session actions</h2>
          {status.viewerMode && status.phase === 'ready' && status.mediaEnabled && (
            <div className="stack">
              {status.viewerMode === 'manual' && (
                <button disabled={busy} onClick={() => void ask('captions')}>
                  Use visible captions
                </button>
              )}
              {status.viewerMode === 'manual' && (
                <button disabled={busy} onClick={() => void ask('tab_audio')}>
                  Use tab audio
                </button>
              )}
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
              {status.viewerMode === 'live' && (
                <>
                  {active && status.source === 'captions' && (
                    <button type="button" disabled={busy} onClick={() => void ask('tab_audio')}>
                      Use tab audio
                    </button>
                  )}
                  <label htmlFor="session-profile">Optional session context</label>
                  <p className="muted" id="profile-use">
                    Relevant text may be sent to the AI provider.
                  </p>
                  <textarea
                    id="session-profile"
                    aria-describedby="profile-use"
                    rows={3}
                    maxLength={4000}
                    value={profile}
                    onChange={(event) => setProfile(event.target.value)}
                    placeholder="Paste relevant skills, CV excerpts or a job description"
                  />
                  <button
                    type="button"
                    disabled={busy || !profile.trim()}
                    onClick={async () => {
                      if (await run({ type: 'profile', text: profile.trim() })) setProfile('');
                    }}
                  >
                    Attach to this session
                  </button>
                  {status.profileAttached && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void run({ type: 'profile', text: null })}
                    >
                      Clear attached context
                    </button>
                  )}
                </>
              )}
              {!active && (!status.vision || status.vision === 'off') && (
                <button disabled={busy} onClick={() => act('renew')}>
                  Reconnect companion
                </button>
              )}
            </div>
          )}
        </section>
      ) : preview ? (
        <section className="stack" aria-label="Screenshot preview">
          <h2>Review screenshot</h2>
          <img
            className="screenshot-preview"
            src={preview.url}
            alt="Screenshot of the approved tab"
          />
          <div className="actions">
            <button disabled={busy} onClick={() => setPreview(undefined)}>
              Cancel
            </button>
            <button
              className="primary"
              disabled={busy}
              onClick={async () => {
                await run({ type: 'share-image', previewId: preview.id });
                setPreview(undefined);
              }}
            >
              Share screenshot
            </button>
          </div>
        </section>
      ) : consent ? (
        <section className="stack" aria-label="Capture authorization">
          <h2>Authorize {sourceLabels[consent.source].toLowerCase()}</h2>
          {consent.source === 'tab_audio' && (
            <p className="muted">Tab audio includes everything playing in the approved tab.</p>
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
                sessionActionsButton.current?.focus();
              }}
            >
              Cancel
            </button>
            <button className="primary" disabled={!acknowledged || busy} onClick={confirm}>
              {consent.source === 'frame' && status.viewerMode === 'live'
                ? 'Preview screenshot'
                : 'Start capture'}
            </button>
          </div>
        </section>
      ) : status.phase === 'idle' ? (
        <section className="stack centered connect-view">
          <h2>Connect companion</h2>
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
      ) : status.viewerMode === 'live' ? (
        <section className="stack" aria-label="Session controls">
          <h2>
            {active ? (status.inputSince ? 'Speech active' : 'Starting Speech') : 'Connected'}
          </h2>
          <button
            type="button"
            disabled={busy || !status.mediaEnabled}
            aria-pressed={active}
            onClick={() =>
              active ? void run({ type: 'pause', speechOnly: true }) : void ask('captions')
            }
          >
            {active ? 'Speech on' : 'Speech off'}
          </button>
          {active && (
            <p className="muted">
              {status.source === 'captions'
                ? heard
                  ? 'Captions received'
                  : 'Waiting for captions'
                : 'Collecting tab audio'}
            </p>
          )}
          {active &&
            status.source === 'captions' &&
            !heard &&
            status.inputSince &&
            now - status.inputSince >= 8000 && (
              <button type="button" disabled={busy} onClick={() => void ask('tab_audio')}>
                Use tab audio
              </button>
            )}
          <button
            type="button"
            disabled={busy || !status.mediaEnabled}
            aria-pressed={Boolean(status.vision && status.vision !== 'off')}
            onClick={() =>
              void run({ type: 'vision', enabled: !status.vision || status.vision === 'off' })
            }
          >
            {status.vision && status.vision !== 'off' ? 'Vision on' : 'Vision off'}
          </button>
          {status.vision === 'ready' && (
            <button type="button" disabled={busy} onClick={() => void ask('frame')}>
              Share Image
            </button>
          )}
          {status.vision === 'processing' && <p role="status">Processing shared image</p>}
          {(active || status.vision === 'ready' || status.vision === 'processing') && (
            <button type="button" disabled={busy} onClick={() => act('pause')}>
              Pause all
            </button>
          )}
          <button type="button" className="danger" onClick={() => act('end')}>
            End
          </button>
          {openCompanion}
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
      {checkingProvider && (
        <p className="notice" role="status">
          Checking AI provider availability…
        </p>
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
      {showProviderSettings && (
        <div className="stack configure-ai">
          {status.viewerMode && (
            <p className="muted">After saving a provider change, start a new session.</p>
          )}
          <button type="button" className="quiet" onClick={openSettings}>
            Open Settings
          </button>
        </div>
      )}
    </main>
  );
}
