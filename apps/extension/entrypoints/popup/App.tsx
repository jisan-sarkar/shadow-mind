import { AskComposer, ConversationFeed, PopupAskIcon } from '@shadow-mind/ui';
import { InputPermissionsDialog, SessionOptions } from '../../components/SessionOptions';
import type { SessionPermission } from '../../components/SessionOptions';
import type { AskRequest } from '@shadow-mind/ui';
import '@shadow-mind/ui/ask.css';
import { AnalysisTools } from '../../components/AnalysisTools';
import {
  CaptureTile,
  ConnectedFooter,
  ConnectedHeader,
  ConnectedIcon,
  ConnectedMode,
  ManualCaptureStrip,
  MasterTile,
  QuickCommandsDialog,
} from '../../components/ConnectedPopup';
import '../../assets/connected-popup.css';
import { BeforeConnection } from '../../components/BeforeConnection';
import {
  SessionCreating,
  SessionCreationFailed,
  SessionDisconnected,
  SessionEndDialog,
  SessionEnded,
  SessionEnding,
  SessionHeader,
  SessionIcon,
  SessionReady,
  SessionShareDialog,
} from '../../components/SessionReady';
import '../../assets/session-ready.css';
import type { Readiness } from '../../components/BeforeConnection';
import '../../assets/before-connection.css';
import {
  aiCapabilitiesSchema,
  defaultAnswerPreferences,
  needsProviderSettings,
  providerIssueMessage,
} from '@shadow-mind/shared';
import type { KnowledgeCatalog, LiveSnapshot, ProviderIssue } from '@shadow-mind/shared';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CaptureSource } from '@shadow-mind/shared';
import { AUDIO_LEVEL_BARS } from '../../capture/audio-processor';
import { readAiCapabilities } from '../../lib/ai-settings';
import { readPersonalProvider } from '../../lib/personal-provider';
import { PopupPages } from '../../components/PopupPages';
import type { PopupPage } from '../../components/PopupPages';
import { readKnowledgeCatalog } from '../../lib/knowledge';
import { useExtensionTheme } from '../../lib/theme';
import { openHistory } from '../../lib/history';
import { checkServerHealth, LIVE_VIEWER_URL } from '../../lib/api';
import { invitationQr, sessionInvitationUrl } from '../../lib/session-invitation';
import type { SessionInvitation } from '../../components/SessionReady';
import { popupCommand } from '../../lib/messaging';
import { commands, isShortcut } from '../../lib/commands';
import type { MeetingDocument, PopupCommand, SessionFeed } from '../../lib/messaging';
import { hasLiveGrant, initialStatus } from '../../session/session-state';
import type { SessionStatus } from '../../session/session-state';

const RecentAnswers = lazy(() => import('../../components/RecentAnswers'));
const SingleAnswerReader = lazy(() => import('../../components/RecentAnswers').then((module) => ({ default: module.SingleAnswerReader })));

const sourceLabels: Record<CaptureSource, string> = {
  captions: 'Visible captions',
  tab_audio: 'Tab audio',
  selection: 'Selected text',
  frame: 'One tab frame',
};
const silence = Array<number>(AUDIO_LEVEL_BARS).fill(0);

function approvedSourceHost(url: string): string {
  try {
    return new URL(url).hostname || 'Approved tab';
  } catch {
    return 'Approved tab';
  }
}

function duration(milliseconds: number): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  return `${Math.floor(seconds / 60)
    .toString()
    .padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`;
}

export default function App() {
  useExtensionTheme();
  const [configurationNotice, setConfigurationNotice] = useState('');
  const [providerConfiguration, setProviderConfiguration] = useState<
    'checking' | 'configured' | 'missing' | 'unavailable' | 'disabled'
  >('checking');
  const [serverStatus, setServerStatus] = useState<'checking' | 'reachable' | 'unavailable'>(
    'checking',
  );
  const [readinessRetry, setReadinessRetry] = useState(0);
  const [status, setStatus] = useState(initialStatus());
  const invitation = useMemo<SessionInvitation | undefined>(() => {
    if (status.phase !== 'ready' || !status.invitationCode) return undefined;
    try {
      const url = sessionInvitationUrl(LIVE_VIEWER_URL, status.invitationCode);
      const qr = invitationQr(url);
      const local = ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname);
      return {
        url,
        local,
        qr: (
          <svg
            viewBox={`0 0 ${qr.size} ${qr.size}`}
            role="img"
            aria-label="Scan to join the session"
            shapeRendering="crispEdges"
          >
            <rect width={qr.size} height={qr.size} fill="#fff" />
            <path d={qr.path} fill="#000" />
          </svg>
        ),
        note: local
          ? 'Local development link: other devices need a reachable HTTPS deployment.'
          : 'Share only with trusted participants. Viewers can use shared session controls.',
      };
    } catch {
      return undefined;
    }
  }, [status.phase, status.invitationCode]);
  const [loading, setLoading] = useState(true);
  const [feed, setFeed] = useState<SessionFeed>();
  const live: LiveSnapshot | null =
    status.phase === 'ready' && feed?.session === status.session ? (feed?.live ?? null) : null;
  const [nestedPage, setNestedPage] = useState<PopupPage>();
  const [screen, setScreen] = useState<'initial' | 'session' | 'actions' | 'ready'>('initial');
  const [retryQuestion, setRetryQuestion] = useState<{ session: string; text: string }>();
  const [shareOpen, setShareOpen] = useState(false);
  const [endConfirmOpen, setEndConfirmOpen] = useState(false);
  const shareButton = useRef<HTMLButtonElement>(null);
  const [consent, setConsent] = useState<{
    meeting: MeetingDocument;
    source: CaptureSource;
    input?: 'audio' | 'vision' | 'resume';
    session?: string;
  }>();
  const [profile, setProfile] = useState('');
  const [appliedProfile, setAppliedProfile] = useState<string>();
  const [instructionsDraft, setInstructionsDraft] = useState('');
  const [appliedInstructions, setAppliedInstructions] = useState<string>();
  const [audioPreference, setAudioPreference] = useState<'captions' | 'tab_audio'>();
  const [askConsentOpen, setAskConsentOpen] = useState(false);
  const askConsentDialog = useRef<HTMLDialogElement>(null);
  const [reviewPermissions, setReviewPermissions] = useState(false);
  const [permissionsDialogOpen, setPermissionsDialogOpen] = useState(false);
  const [analysisAuthorizationRequest, setAnalysisAuthorizationRequest] = useState(0);
  const consentOrigin = useRef<typeof screen>('session');
  const [library, setLibrary] = useState<KnowledgeCatalog>();
  const [profileChoice, setProfileChoice] = useState<string | null>();
  const [profilePreferenceReady, setProfilePreferenceReady] = useState(false);
  const [catalogReady, setCatalogReady] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const profilePreferenceKey = 'shadow-mind-pre-session-profile:' + LIVE_VIEWER_URL;
  const [askOpen, setAskOpen] = useState(false);
  const askPanel = useRef<HTMLDivElement>(null);
  const [shortcut, setShortcut] = useState<string>();
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [assignedKeys, setAssignedKeys] = useState<Record<string, string> | null>();
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState('');
  const [providerIssue, setProviderIssue] = useState<ProviderIssue>();
  const [checkingProvider, setCheckingProvider] = useState(false);
  const [now, setNow] = useState(Date.now);
  const running = useRef<{ pausing: boolean } | undefined>(undefined);
  const update = useRef(0);
  const sessionActionsButton = useRef<HTMLButtonElement>(null);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const shortcutsButton = useRef<HTMLButtonElement>(null);
  const permission = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let capabilityRequest: AbortController | undefined;
    let healthRequest: AbortController | undefined;
    const updates = new BroadcastChannel('shadow-mind-settings');
    const show = (configuration: 'configured' | 'missing' | 'unavailable' | 'disabled') => {
      setProviderConfiguration(configuration);
      const notices: Record<string, string> = {
        missing: providerIssueMessage['missing-configuration'],
        unavailable: providerIssueMessage['configuration-unavailable'],
        disabled: providerIssueMessage['disabled-capability'],
      };
      setConfigurationNotice(notices[configuration] ?? '');
    };
    updates.onmessage = ({ data }) => {
      const result = aiCapabilitiesSchema.safeParse(data);
      if (result.success) {
        capabilityRequest?.abort();
        show(result.data.configuration);
      }
    };
    const refresh = () => {
      capabilityRequest?.abort();
      healthRequest?.abort();
      const capabilityController = new AbortController();
      const healthController = new AbortController();
      capabilityRequest = capabilityController;
      healthRequest = healthController;
      setProviderConfiguration('checking');
      setServerStatus('checking');
      void checkServerHealth(healthController.signal).then((reachable) => {
        if (!healthController.signal.aborted)
          setServerStatus(reachable ? 'reachable' : 'unavailable');
      });
      void Promise.all([readAiCapabilities(capabilityController.signal), readPersonalProvider()])
        .then(([{ configuration }, personal]) => {
          if (!capabilityController.signal.aborted) show(personal && configuration !== 'disabled' ? 'configured' : configuration);
        })
        .catch(() => {
          if (!capabilityController.signal.aborted) show('unavailable');
        });
    };
    refresh();
    window.addEventListener('focus', refresh);
    return () => {
      capabilityRequest?.abort();
      healthRequest?.abort();
      updates.close();
      window.removeEventListener('focus', refresh);
    };
  }, [readinessRetry]);
  useEffect(() => {
    if (!shortcutsOpen) return;
    let active = true;
    setAssignedKeys(undefined);
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setShortcutsOpen(false);
        shortcutsButton.current?.focus();
      }
    };
    window.addEventListener('keydown', closeOnEscape);
    void chrome.commands
      .getAll()
      .then((items) => {
        if (active)
          setAssignedKeys(
            Object.fromEntries(
              items.flatMap(({ name, shortcut }) => (name ? [[name, shortcut ?? '']] : [])),
            ),
          );
      })
      .catch(() => {
        if (active) setAssignedKeys(null);
      });
    return () => {
      active = false;
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [shortcutsOpen]);
  const openSettings = () => setNestedPage('settings');

  useEffect(() => {
    let active = true;
    void chrome.storage.local
      .get(profilePreferenceKey)
      .then((data) => {
        const saved: unknown = data[profilePreferenceKey];
        if (active && (saved === null || typeof saved === 'string')) {
          setProfileChoice((current) => (current === undefined ? saved : current));
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setProfilePreferenceReady(true);
      });
    return () => {
      active = false;
    };
  }, [profilePreferenceKey]);

  useEffect(() => {
    let active = true;
    let request = 0;
    const refresh = () => {
      const current = ++request;
      void readKnowledgeCatalog()
        .then((data) => {
          if (!active || current !== request) return;
          setLibrary(data ?? undefined);
          setCatalogError('');
        })
        .catch(() => {
          if (active && current === request) {
            setCatalogError('Could not load context profiles. Check the connection and retry.');
          }
        })
        .finally(() => {
          if (active && current === request) setCatalogReady(true);
        });
    };
    refresh();
    window.addEventListener('focus', refresh);
    return () => {
      active = false;
      window.removeEventListener('focus', refresh);
    };
  }, [readinessRetry]);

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
      setLoading(false);
      if (message.data.phase === 'idle' && message.data.outcome) {
        running.current = undefined;
        setBusy(false);
        setStarting(false);
        setCheckingProvider(false);
        setError('');
        setProviderIssue(undefined);
      }
      setNow(Date.now());
    };
    void popupCommand({ type: 'status' })
      .then((reply) => {
        if (!active) return;
        if (reply.ok) {
          setShortcut(reply.shortcut);
          if (revision === update.current) setStatus(reply.status);
        } else if (revision === update.current) {
          setError('Unable to read session status. Check the extension connection.');
        }
      })
      .catch(() => {
        if (active && revision === update.current)
          setError('Unable to read session status. Check the extension connection.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => {
      active = false;
      updates.close();
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    const session = status.session;
    if (status.phase !== 'ready' || !session) return;
    let active = true;
    let received = false;
    const answers = new BroadcastChannel('shadow-mind-answers');
    answers.onmessage = ({ data }: MessageEvent<SessionFeed>) => {
      if (data.session !== session) return;
      received = true;
      setFeed(data);
    };
    void popupCommand({ type: 'feed' })
      .then((reply) => {
        if (active && !received && reply.ok && reply.status.session === session)
          setFeed({ session, live: reply.live ?? null });
      })
      .catch(() => {});
    return () => {
      active = false;
      answers.close();
    };
  }, [status.phase, status.session]);

  async function run(command: PopupCommand) {
    const pausing = command.type === 'control' && command.action.type === 'pause';
    if (
      running.current &&
      command.type !== 'pause' &&
      command.type !== 'end' &&
      (!pausing || running.current.pausing)
    )
      return;
    const operation = { pausing };
    running.current = operation;
    setBusy(true);
    setStarting(command.type === 'connect');
    if (command.type === 'connect') setScreen('initial');
    setError('');
    setProviderIssue(undefined);
    setCheckingProvider(command.type === 'begin' || command.type === 'authorize-live');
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
      if (command.type === 'connect' && reply.status.phase === 'ready') setScreen('ready');
      return reply;
    } catch {
      if (running.current === operation)
        setError('Unable to complete the action. Check the connection and try again.');
    } finally {
      if (running.current === operation) {
        running.current = undefined;
        setBusy(false);
        setStarting(false);
        setCheckingProvider(false);
      }
    }
  }
  const act = (type: 'connect' | 'pause' | 'end' | 'renew') => {
    void run({ type });
  };
  const historyButton = (
    <button
      className="quiet"
      type="button"
      onClick={() => setNestedPage('history')}
    >
      Session history
    </button>
  );
  const openCompanion = (
    <a className="quiet" href={LIVE_VIEWER_URL} target="_blank" rel="noreferrer">
      Open companion ↗
    </a>
  );
  async function ask(source: CaptureSource) {
    const reply = await run({ type: 'inspect-meeting' });
    if (!reply?.meeting) return;
    setAcknowledged(false);
    consentOrigin.current = screen;
    setConsent({
      meeting: reply.meeting,
      source: source === 'captions' && !reply.captionsAvailable ? 'tab_audio' : source,
    });
  }
  async function dismissToolbarPopup() {
    // A standalone extension page is not a toolbar popup and must not be closed.
    const tab = await chrome.tabs.getCurrent().catch(() => undefined);
    if (!tab && !document.documentElement.hasAttribute('data-popup-tab')) window.close();
  }

  async function openOverlay() {
    const reply = await run({ type: 'inspect-overlay' });
    if (!reply?.meeting) return;
    const opened = await run({ type: 'enable-overlay', meeting: reply.meeting });
    if (!opened) return;
    // Only dismiss after the worker accepts the document-bound overlay launch.
    await dismissToolbarPopup();
  }

  async function selectOverlay() {
    if (overlayVisible) {
      await run({ type: 'hide-overlay' });
      return;
    }
    await openOverlay();
  }
  async function askLive(input: 'audio' | 'vision' | 'resume') {
    const reply = await run({ type: 'inspect-live' });
    if (!reply?.meeting || !reply.status.session) return;
    if (hasLiveGrant(reply.status, reply.meeting, input)) {
      await run({
        type: 'authorize-live',
        meeting: reply.meeting,
        input,
        session: reply.status.session,
        authorized: true,
        reuseAuthorization: true,
      });
      return;
    }
    setAcknowledged(false);
    consentOrigin.current = screen;
    setConsent({
      meeting: reply.meeting,
      source:
        input === 'audio' || (input === 'resume' && status.controls?.paused?.audio)
          ? 'tab_audio'
          : 'frame',
      input,
      session: reply.status.session,
    });
  }
  function cancelConsent() {
    setConsent(undefined);
    setAcknowledged(false);
    setScreen(consentOrigin.current);
    requestAnimationFrame(() => sessionActionsButton.current?.focus());
  }
  async function confirm() {
    if (!consent || (!consent.input && !acknowledged) || busy) return;
    if (consent.input && consent.session !== status.session) {
      cancelConsent();
      setError('The session changed. Authorize the current session again.');
      return;
    }
    setConsent(undefined);
    setAcknowledged(false);
    setScreen('session');
    if (consent.input) {
      await run({
        type: 'authorize-live',
        meeting: consent.meeting,
        input: consent.input,
        ...(consent.session && { session: consent.session }),
        authorized: true,
      });
    } else {
      if (status.capture === 'active' && !(await run({ type: 'pause', sourceChange: true })))
        return;
      if (await run({ type: 'begin', ...consent, authorized: true })) {
        if (consent.source === 'captions' || consent.source === 'tab_audio')
          setAudioPreference(consent.source);
      }
    }
  }

  useEffect(() => {
    if (busy || !status.resumePrompt || status.phase !== 'ready' || !status.controls?.paused)
      return;
    void (async () => {
      if (await run({ type: 'resume-prompt', visible: false })) await askLive('resume');
    })();
  }, [busy, status.resumePrompt, status.phase]);

  const levels =
    status.activityAt && now - status.activityAt < 1200 && status.audioLevels?.length
      ? status.audioLevels
      : silence;
  const heard = status.activityAt !== undefined && now - status.activityAt < 8000;
  const active =
    status.capture === 'active' && status.phase === 'ready' && Boolean(status.viewerMode);
  const audioState = status.controls?.audio ?? (active ? 'active' : 'off');
  const visionState =
    status.controls?.vision ?? (status.vision && status.vision !== 'off' ? 'active' : 'off');
  const view = status.controls?.view ?? (status.viewerMode === 'live' ? 'companion' : undefined);
  const overlayVisible = status.overlayReady && view === 'overlay';
  const masterPaused = status.controls?.paused;
  const announcement =
    active && status.inputSince && status.source
      ? `Capture started. ${sourceLabels[status.source]}.`
      : status.phase === 'ready' && (status.startedAt ? 'Capture paused.' : 'Session active.');

  useEffect(() => {
    if (status.phase !== 'ready') {
      setConsent(undefined);
      setAcknowledged(false);
      setScreen('initial');
      setShareOpen(false);
      setEndConfirmOpen(false);
      setProfile('');
      setAppliedProfile(undefined);
      setInstructionsDraft('');
      setAppliedInstructions(undefined);
      setAudioPreference(undefined);
      setAskConsentOpen(false);
      setReviewPermissions(false);
      setPermissionsDialogOpen(false);
      setAskOpen(false);
      setShortcutsOpen(false);
    }
  }, [status.phase]);
  useEffect(() => {
    if (!status.askFocus) return;
    setScreen('session');
    setAskOpen(true);
    const frame = requestAnimationFrame(() => askPanel.current?.querySelector('textarea')?.focus());
    return () => cancelAnimationFrame(frame);
  }, [status.askFocus]);

  const askAuthorized = Boolean(status.session && status.popupAskAuthorized);
  useEffect(() => {
    const dialog = askConsentDialog.current;
    if (askConsentOpen && dialog && !dialog.open) dialog.showModal();
  }, [askConsentOpen]);
  useEffect(() => setAskConsentOpen(false), [status.session]);
  const selectedAudio =
    audioPreference ??
    (status.lastInput === 'tab_audio' || status.source === 'tab_audio' ? 'tab_audio' : 'captions');
  const manual = status.viewerMode === 'manual';
  const manualAudio =
    manual && active && (status.source === 'tab_audio' || status.source === 'captions');
  const askRequest = useCallback<AskRequest>(
    async (action) => {
      if (!status.session) throw new Error('Create or reconnect to a session first.');
      if (action.type !== 'stop' && !askAuthorized) {
        setAskOpen(true);
        setAskConsentOpen(true);
        throw new Error('Authorize Ask AI for this session, then retry the action.');
      }
      const reply = await popupCommand({ type: 'ask', action, session: status.session });
      if (!reply.ok) throw new Error(reply.message);
      return {
        ...(reply.analysisId && { analysisId: reply.analysisId }),
        ...(reply.transcript && { text: reply.transcript }),
      };
    },
    [status.session, askAuthorized],
  );
  async function attachmentCommand(command: PopupCommand) {
    if (status.phase !== 'ready' || masterPaused)
      throw new Error('Resume the active session before analyzing or attaching input.');
    if (!status.analysisAllowed) {
      setAnalysisAuthorizationRequest((value) => value + 1);
      throw new Error('Authorize on-demand analysis, then retry the attachment.');
    }
    const reply = await popupCommand(command);
    if (!reply.ok) throw new Error(reply.message);
  }
  const askComposer = (
    <AskComposer
      key={status.session ?? 'ask'}
      request={askRequest}
      live={live}
      compact
      popupStyle
      consentValue={askAuthorized}
      onRequestConsent={() => setAskConsentOpen(true)}
      onReviewPermissions={() => setPermissionsDialogOpen(true)}
      retryQuestion={retryQuestion?.session === status.session ? retryQuestion : undefined}
      analyzeFrame={
        visionState === 'active' && !busy ? () => run({ type: 'capture-answer' }) : undefined
      }
      disabled={
        (!askOpen && manual) ||
        Boolean(masterPaused) ||
        status.phase !== 'ready'
      }
      initialDraft={status.askDraft}
      focusSignal={status.askFocus}
      saveDraft={(draft) => {
        if (status.session)
          void popupCommand({ type: 'ask-draft', draft, session: status.session }).catch(() => {});
      }}
      externalImages={status.attachments?.length}
      capturedImages={status.attachments}
      previewCapturedImage={async (id) => {
        const reply = await popupCommand({ type: 'attachment-preview', id });
        if (!reply.ok) throw new Error(reply.message);
        if (!reply.preview) throw new Error('Screenshot preview unavailable.');
        return reply.preview.url;
      }}
      removeCapturedImage={async (id) => {
        const reply = await popupCommand({ type: 'attachment-remove', id });
        if (!reply.ok) throw new Error(reply.message);
      }}
      selection={status.askSelection}
      clearSelection={async () => {
        const reply = await popupCommand({ type: 'clear-selection' });
        if (!reply.ok) throw new Error(reply.message);
      }}
      screenshot={
        status.mediaEnabled
          ? () => attachmentCommand({ type: 'analyze-visible', attachment: true })
          : undefined
      }
      selectText={
        status.mediaEnabled
          ? () => attachmentCommand({ type: 'analyze-selection', attachment: true })
          : undefined
      }
      analyzeSelection={
        status.mediaEnabled
          ? () => attachmentCommand({ type: 'analyze-selection' })
          : undefined
      }
    />
  );
  const answerPreferences = status.controls?.answerPreferences ?? defaultAnswerPreferences;
  const updateAnswerMode = async (mode: 'automatic' | 'on-demand') => {
    const revision = ++update.current;
    const reply = await popupCommand({
      type: 'control',
      action: { type: 'answer-preferences', preferences: { ...answerPreferences, mode } },
    });
    if (!reply.ok) throw new Error(reply.message);
    if (revision === update.current && reply.status.controls) setStatus(reply.status);
  };
  const connectedProfile = status.controls?.knowledgeProfile;
  const profileOptions = (
    <>
      <option value="">General assistance</option>
      {library?.profiles.map(({ id, name }) => (
        <option key={id} value={id}>
          {name}
        </option>
      ))}
      {connectedProfile && !library?.profiles.some(({ id }) => id === connectedProfile.id) && (
        <option value={connectedProfile.id}>{connectedProfile.name}</option>
      )}
    </>
  );
  const selectProfile = (
    <div className="b06-profile-field">
      <div className="pre-profile-label">
        <label htmlFor="b06-profile">Context profile</label>
        <button
          type="button"
          className="pre-manage"
          onClick={() =>
            void openHistory('context').catch(() => setError('Could not open context profiles.'))
          }
        >
          Manage profiles <SessionIcon name="external" />
        </button>
      </div>
      <div className="v617-ended-select">
        <span aria-hidden="true">
          <ConnectedIcon name={connectedProfile ? 'folder' : 'spark'} />
        </span>
        <select
          id="b06-profile"
          aria-describedby="b06-profile-help"
          disabled={busy}
          value={connectedProfile?.id ?? ''}
          onChange={({ currentTarget }) =>
            void run({ type: 'knowledge-profile', profileId: currentTarget.value || null })
          }
        >
          {profileOptions}
        </select>
      </div>
      <p className="pre-helper" id="b06-profile-help" aria-live="polite">
        {connectedProfile
          ? 'Use the selected saved context profile.'
          : 'No additional profile context.'}
      </p>
    </div>
  );
  async function revokeAskPermission() {
    if (
      !status.session ||
      !(await run({ type: 'allow-popup-ask', session: status.session, authorized: false }))
    )
      return false;
    const streaming = live?.cards.find(
      ({ status, source }) => status === 'streaming' && source === 'ask',
    );
    if (streaming) {
      try {
        await askRequest({ type: 'stop', answerId: streaming.id });
      } catch {
        return false;
      }
    }
    return true;
  }
  async function revokeAnalysisPermission() {
    // The worker revokes the grant and removes all captured attachments/selection together.
    return Boolean(
      await run({ type: 'allow-analysis', authorized: false, session: status.session }),
    );
  }
  async function revokeContinuousInput(input: 'audio' | 'vision') {
    if (status.session && !(await run({ type: 'forget-live-authorization', session: status.session, input })))
      return false;
    if (!manual && !masterPaused && status.controls?.[input] === 'off') return true;
    if (manual && input === 'audio') return Boolean(await run({ type: 'pause', speechOnly: true }));
    if (input === 'vision' && !status.controls)
      return Boolean(await run({ type: 'vision', enabled: false }));
    if (!masterPaused)
      return Boolean(await run({ type: 'control', action: { type: input, enabled: false } }));
    // The existing protocol rejects input toggles while master-paused.
    // Resume the controls only (no authorize-live or capture operation), remove
    // the requested input, then restore the paused state of the remaining input.
    if (!(await run({ type: 'control', action: { type: 'resume' } }))) return false;
    let removed = false;
    try {
      removed = Boolean(await run({ type: 'control', action: { type: input, enabled: false } }));
    } finally {
      const paused = await run({ type: 'control', action: { type: 'pause' } });
      if (!paused) removed = false;
    }
    return removed;
  }
  const audioGranted = manual
    ? manualAudio
    : audioState === 'active' || audioState === 'authorization' || Boolean(masterPaused?.audio || status.liveGrants?.audio);
  const videoGranted =
    visionState === 'active' || visionState === 'authorization' || Boolean(masterPaused?.vision || status.liveGrants?.vision);
  const inputPermissions: SessionPermission[] = [
    {
      id: 'audio',
      label: 'Audio / captions',
      granted: audioGranted,
      suspended: Boolean(masterPaused?.audio),
      status: masterPaused?.audio
        ? 'Suspended'
        : manualAudio || audioState === 'active'
          ? 'Capturing'
          : audioState === 'authorization'
            ? 'Awaiting authorization'
            : status.liveGrants?.audio ? 'Authorized · Off' : 'Not authorized',
      revoke: () => revokeContinuousInput('audio'),
    },
    {
      id: 'video',
      label: 'Video sampling',
      granted: videoGranted,
      suspended: Boolean(masterPaused?.vision),
      status: masterPaused?.vision
        ? 'Suspended'
        : visionState === 'active'
          ? 'Capturing'
          : visionState === 'authorization'
            ? 'Awaiting authorization'
            : status.liveGrants?.vision ? 'Authorized · Off' : 'Not authorized',
      revoke: () => revokeContinuousInput('vision'),
    },
    {
      id: 'ask',
      label: 'Ask AI input',
      granted: askAuthorized,
      status: askAuthorized ? 'Authorized for this session' : 'Not authorized',
      revoke: revokeAskPermission,
    },
    {
      id: 'analysis',
      label: 'On-demand analysis',
      granted: Boolean(status.analysisAllowed),
      status: status.analysisAllowed ? 'Authorized' : 'Not authorized',
      revoke: revokeAnalysisPermission,
    },
  ];
  async function revokeAllPermissions() {
    let success = true;
    // Try every applicable revocation even if one command fails. Never report
    // all permissions revoked after a partial failure.
    for (const permission of inputPermissions) {
      if (!permission.granted) continue;
      try {
        if (!(await permission.revoke())) success = false;
      } catch {
        success = false;
      }
    }
    return success;
  }
  async function changeAudioPreference(source: 'captions' | 'tab_audio') {
    if (!manual) return false;
    if (manualAudio && !(await run({ type: 'pause', sourceChange: true }))) return false;
    setAudioPreference(source);
    return true;
  }
  const askLauncher = (
    <button
      type="button"
      className="ask-popup-launch"
      aria-expanded={askOpen}
      aria-controls="popup-ask-panel"
      onClick={() => setAskOpen((open) => !open)}
    >
      {askOpen ? 'Close Ask AI' : 'Ask AI'}
    </button>
  );
  const composerHidden = !askOpen && manual;
  const composerPanel = (
    <div ref={askPanel} id="popup-ask-panel" hidden={composerHidden}>
      {askComposer}
    </div>
  );
  const inputTools = (
    <AnalysisTools
      status={status}
      busy={busy}
      shortcut={shortcut}
      run={run}
      authorizationRequest={analysisAuthorizationRequest}
    />
  );
  const recentAnswers = (
    <ConversationFeed
      key={status.session ?? 'session-feed'}
      id="popup-session"
      popupStyle
      answerCount={live?.cards.length ?? 0}
      latestAnswerId={live?.cards.slice().sort((a, b) => b.createdAt - a.createdAt)[0]?.id}
      paused={Boolean(masterPaused)}
      conversation={live?.conversation}
    >
      <Suspense
        fallback={
          <p className="muted" role="status">
            Loading answers…
          </p>
        }
      >
        <RecentAnswers
          live={live}
          request={askRequest}
          disabled={Boolean(masterPaused)}
          audioBlocked={audioState === 'active' || audioState === 'authorization'}
          onRetry={(question) => {
            if (!status.session) return;
            setAskOpen(true);
            setRetryQuestion({ session: status.session, text: question });
          }}
        />
      </Suspense>
    </ConversationFeed>
  );

  const singleAnswer = (
    <Suspense fallback={<p className="muted" role="status">Loading answers…</p>}>
      <SingleAnswerReader
        key={status.session ?? 'session-reader'}
        live={live}
        request={askRequest}
        disabled={Boolean(masterPaused)}
        audioBlocked={audioState === 'active' || audioState === 'authorization'}
        onRetry={(question) => {
          if (!status.session) return;
          setAskOpen(true);
          setRetryQuestion({ session: status.session, text: question });
        }}
      />
    </Suspense>
  );
  const candidate = live?.conversation?.candidate;
  async function dismissCandidate() {
    if (!status.session || !candidate?.id) throw new Error('The detected question changed.');
    const reply = await popupCommand({ type: 'dismiss-question', session: status.session, candidateId: candidate.id });
    if (!reply.ok) throw new Error(reply.message);
  }
  const displayedProviderIssue = error ? providerIssue : status.providerIssue;
  const showProviderSettings =
    !consent && displayedProviderIssue && needsProviderSettings(displayedProviderIssue);
  const idleNotice = error || status.notice;
  const setupRequired =
    configurationNotice === providerIssueMessage['missing-configuration'] ||
    Boolean(displayedProviderIssue && needsProviderSettings(displayedProviderIssue));
  const cleanupUnconfirmed = status.outcome === 'cleanup-unconfirmed';
  const connectionFailed = Boolean(error || status.outcome === 'failed');
  let idleKind:
    | 'failed'
    | 'ended'
    | 'expired'
    | 'server-unavailable'
    | 'configuration-unavailable'
    | 'checking'
    | 'setup'
    | 'ready' = 'checking';
  if (connectionFailed) idleKind = 'failed';
  else if (status.outcome === 'ended' || cleanupUnconfirmed) idleKind = 'ended';
  else if (status.outcome === 'expired') idleKind = 'expired';
  else if (serverStatus === 'unavailable') idleKind = 'server-unavailable';
  else if (providerConfiguration === 'unavailable' && serverStatus === 'reachable')
    idleKind = 'configuration-unavailable';
  else if (serverStatus === 'checking' || providerConfiguration === 'checking')
    idleKind = 'checking';
  else if (setupRequired) idleKind = 'setup';
  else if (serverStatus === 'reachable' && providerConfiguration === 'configured')
    idleKind = 'ready';
  const idleTitle = {
    failed: 'Connection failed',
    ended: 'Session ended',
    expired: 'Session expired',
    'server-unavailable': 'Server unavailable',
    'configuration-unavailable': 'AI configuration unavailable',
    checking: 'Checking availability…',
    setup: 'Setup required',
    ready: 'Ready to assist',
  }[idleKind];
  const captureFrame =
    visionState === 'active' ? () => void run({ type: 'capture-answer' }) : undefined;
  const connectedLayout =
    status.phase === 'ready' &&
    status.viewerMode !== 'manual' &&
    !consent &&
    (screen === 'session' || (screen === 'initial' && status.viewerMode === 'live'));
  const manualLayout =
    status.phase === 'ready' && manual && !consent && screen !== 'actions';
  const workspaceLayout = connectedLayout || manualLayout;
  const optionsLayout = status.phase === 'ready' && (screen === 'actions' || Boolean(consent));
  const sessionChrome = workspaceLayout || optionsLayout;
  const showConfigurationPrompt =
    status.phase !== 'idle' &&
    configurationNotice &&
    !active &&
    !providerIssue &&
    !status.providerIssue;
  const configurationPrompt = showConfigurationPrompt && (
    <div className="stack configure-ai">
      <p className="notice" role="status">
        {configurationNotice}
      </p>
      <button className="quiet" type="button" onClick={openSettings}>
        Open Settings
      </button>
    </div>
  );
  const sessionNotices = (
    <>
      {checkingProvider && (
        <p className="notice" role="status">
          Checking AI provider availability…
        </p>
      )}
      {status.phase !== 'idle' &&
        (error ? (
          <p className="notice" role="alert">
            {error}
          </p>
        ) : (
          !consent &&
          status.notice && (
            <p className="notice" role="status">
              {status.notice}
            </p>
          )
        ))}
      {status.phase !== 'idle' && showProviderSettings && (
        <div className="stack configure-ai">
          {status.viewerMode && (
            <p className="muted">After saving a provider change, start a new session.</p>
          )}
          <button type="button" className="quiet" onClick={openSettings}>
            Open Settings
          </button>
        </div>
      )}
    </>
  );
  const openSupport = () =>
    void chrome.tabs
      .create({ url: chrome.runtime.getURL('options.html') + '#about' })
      .catch(() => setError('Could not open troubleshooting.'));
  const openAbout = () =>
    void chrome.tabs
      .create({ url: chrome.runtime.getURL('options.html') + '#about-help' })
      .catch(() => setError('Could not open About & Help.'));
  const openSessionHistory = () => setNestedPage('history');
  const validProfile = (id: string | null | undefined) =>
    id === null ||
    (typeof id === 'string' && library?.profiles.some((profile) => profile.id === id));
  const selectedProfile = validProfile(profileChoice)
    ? (profileChoice ?? null)
    : validProfile(library?.defaultId)
      ? (library?.defaultId ?? null)
      : null;
  const creationDisabled =
    busy ||
    serverStatus !== 'reachable' ||
    providerConfiguration !== 'configured' ||
    !catalogReady ||
    !profilePreferenceReady ||
    Boolean(catalogError);
  const rememberProfile = (id: string | null) => {
    setProfileChoice(id);
    void chrome.storage.local.set({ [profilePreferenceKey]: id }).catch(() => {
      setError('Could not remember your context profile.');
    });
  };
  const createPending = status.phase === 'connecting' || (status.phase === 'idle' && starting);
  // The current session manager invalidates a lost connection; it cannot
  // restore the former session. Never claim that reconnect will reuse it.
  const disconnected =
    status.phase === 'idle' &&
    status.outcome === 'failed' &&
    status.notice.startsWith('Connection lost.');
  const createFailed =
    !disconnected &&
    status.phase === 'idle' &&
    !starting &&
    status.outcome === 'failed' &&
    serverStatus === 'reachable' &&
    providerConfiguration === 'configured';
  const readyLauncher =
    status.phase === 'ready' &&
    !manual &&
    !consent &&
    (screen === 'ready' || (screen === 'initial' && !status.viewerMode));
  const nested = nestedPage && (
    <PopupPages
      key={nestedPage}
      initialPage={nestedPage}
      onClose={() => {
        setNestedPage(undefined);
        setReadinessRetry((value) => value + 1);
      }}
      active={status.phase === 'ready'}
      paused={Boolean(masterPaused)}
      busy={busy}
      permissions={inputPermissions}
      revokeAll={revokeAllPermissions}
      invitation={invitation}
      instructions={instructionsDraft}
      onInstructions={setInstructionsDraft}
      saveInstructions={async (text) => {
        if (!(await run({ type: 'control', action: { type: 'session-instructions', text } }))) return false;
        setAppliedInstructions(text);
        setInstructionsDraft(text);
        return true;
      }}
    />
  );
  if (nested && !workspaceLayout) return nested;
  if (createPending || createFailed || readyLauncher || disconnected) {
    const captureStatus = masterPaused
      ? 'Capture suspended'
      : `Audio ${audioState === 'active' ? 'on' : 'off'} · Video ${visionState === 'active' ? 'on' : 'off'}`;
    return (
      <main
        className={'popup pre-session v617-session' + (readyLauncher ? ' v617-compact-launcher' : '')}
      >
        <SessionHeader
          compact={readyLauncher}
          state={
            createPending
              ? 'Creating…'
              : disconnected
                ? 'Disconnected'
                : createFailed
                  ? 'Failed'
                  : 'Session active'
          }
          details={[
            [
              'Server',
              serverStatus === 'reachable'
                ? 'Available'
                : serverStatus === 'checking'
                  ? 'Checking…'
                  : 'Unavailable',
            ],
            [
              'Session',
              createPending ? 'Creating' : disconnected || createFailed ? 'Not active' : 'Active',
            ],
            ['Extension', readyLauncher ? 'Connected' : 'Not connected'],
            ['Continuous capture', readyLauncher ? captureStatus : 'Off'],
          ]}
          onSettings={openSettings}
          onHistory={openSessionHistory}
          onSupport={openSupport}
          onAbout={openAbout}
        />
        {createPending ? (
          <SessionCreating onCancel={() => act('end')} />
        ) : disconnected ? (
          <SessionDisconnected
            busy={creationDisabled}
            onCreate={() => {
              if (!creationDisabled) void run({ type: 'connect', profileId: selectedProfile });
            }}
            onSupport={openSupport}
          />
        ) : createFailed ? (
          <SessionCreationFailed
            busy={creationDisabled}
            notice={error || status.notice}
            onRetry={() => {
              if (!creationDisabled) void run({ type: 'connect', profileId: selectedProfile });
            }}
            onSupport={openSupport}
          />
        ) : (
          <SessionReady
            direct
            invitation={invitation}
            busy={busy}
            captureStatus={captureStatus}
            onOverlay={() => void openOverlay()}
            onWeb={() => {
              void (async () => {
                if (await run({ type: 'open-companion' })) setScreen('session');
              })();
            }}
            onContinue={() => void (async () => {
              if (status.viewerMode === 'live' || await run({ type: 'open-workspace' })) setScreen('session');
            })()}
            onEnd={() => setEndConfirmOpen(true)}
          />
        )}
        {readyLauncher && endConfirmOpen && (
          <SessionEndDialog
            onCancel={() => setEndConfirmOpen(false)}
            onConfirm={() => {
              setEndConfirmOpen(false);
              act('end');
            }}
          />
        )}
        {readyLauncher && error && (
          <div className="v617-error" role="alert" style={{ padding: '8px 12px' }}>
            {error}
            {error.startsWith('Browser-restricted') && (
              <button
                type="button"
                className="quiet"
                disabled={busy}
                onClick={() => void run({ type: 'open-companion' })}
              >
                Open Web Companion
              </button>
            )}
          </div>
        )}
      </main>
    );
  }
  if (status.phase === 'ending' || (status.phase === 'idle' && status.outcome === 'ended')) {
    const lifecycle =
      serverStatus === 'unavailable'
        ? ({ label: 'Offline', tone: 'bad' } as const)
        : serverStatus === 'checking' || providerConfiguration === 'checking'
          ? ({ label: 'Checking…', tone: 'pending' } as const)
          : providerConfiguration === 'configured'
            ? ({ label: 'Ready', tone: 'good' } as const)
            : ({ label: 'Needs setup', tone: 'warn' } as const);
    return (
      <main className="popup pre-session v617-session">
        <SessionHeader
          state="Session active"
          lifecycle={lifecycle}
          details={[]}
          onSettings={openSettings}
          onHistory={openSessionHistory}
          onSupport={openSupport}
          onAbout={openAbout}
        />
        {status.phase === 'ending' ? (
          <SessionEnding />
        ) : (
          <SessionEnded
            profiles={library?.profiles ?? []}
            profileId={selectedProfile}
            onProfile={rememberProfile}
            onCreate={() => {
              if (!creationDisabled) void run({ type: 'connect', profileId: selectedProfile });
            }}
            onManageProfiles={() =>
              void openHistory('context').catch(() => setError('Could not open context profiles.'))
            }
            onCompanion={() =>
              void chrome.tabs
                .create({ url: LIVE_VIEWER_URL })
                .catch(() => setError('Could not open Web Companion.'))
            }
            disabled={creationDisabled}
            error={error || catalogError}
          />
        )}
      </main>
    );
  }
  // The initial surface uses the actual server and configuration checks, never preview state.
  if (
    status.phase === 'idle' &&
    !starting &&
    (!status.outcome ||
      status.outcome === 'cancelled' ||
      (status.outcome === 'failed' && serverStatus === 'unavailable'))
  ) {
    const readiness: Readiness =
      serverStatus === 'unavailable'
        ? 'offline'
        : loading || serverStatus === 'checking' || providerConfiguration === 'checking'
          ? 'checking'
          : providerConfiguration === 'missing'
            ? 'setup'
            : providerConfiguration === 'configured'
              ? catalogReady && profilePreferenceReady
                ? 'ready'
                : 'checking'
              : 'ai-unavailable';

    return (
      <BeforeConnection
        readiness={readiness}
        server={serverStatus}
        configuration={providerConfiguration}
        library={library}
        profileId={selectedProfile}
        onProfile={rememberProfile}
        onCreate={() => {
          if (readiness !== 'ready' || busy || catalogError) return;
          void run({ type: 'connect', profileId: selectedProfile });
        }}
        onSettings={openSettings}
        onConfigure={() => setNestedPage('ai')}
        onTroubleshooting={() =>
          void chrome.tabs
            .create({ url: chrome.runtime.getURL('options.html') + '#about' })
            .catch(() => setError('Could not open troubleshooting.'))
        }
        onAbout={openAbout}
        onHistory={openSessionHistory}
        onManageProfiles={() =>
          void openHistory('context').catch(() => setError('Could not open context profiles.'))
        }
        onRetry={() => {
          setError('');
          setProviderIssue(undefined);
          setReadinessRetry((retry) => retry + 1);
        }}
        onCompanion={() =>
          void chrome.tabs
            .create({ url: LIVE_VIEWER_URL })
            .catch(() => setError('Could not open Web Companion.'))
        }
        busy={busy || Boolean(catalogError)}
        error={error || (readiness === 'ready' ? catalogError : '')}
      />
    );
  }
  return (
    <>
    <main
      hidden={Boolean(nested)}
      className={
        optionsLayout
          ? 'popup connected-popup b04-popup b06-popup'
          : workspaceLayout
            ? 'popup connected-popup b04-popup' + (connectedLayout ? ' adaptive-popup' : '')
            : 'popup'
      }
    >
      {sessionChrome ? (
        <ConnectedHeader
          shareButton={shareButton}
          moreButton={shortcutsButton}
          onShare={() => connectedLayout ? setNestedPage('share') : setShareOpen(true)}
          showShare={!optionsLayout && !connectedLayout}
          shareInMenu={connectedLayout}
          compactMenu={connectedLayout}
          statusLabel={masterPaused ? 'Paused' : 'Connected'}
          statusTone={masterPaused ? 'warn' : 'good'}
          onSettings={openSettings}
          onHistory={openSessionHistory}
          onQuickCommands={() => connectedLayout ? setNestedPage('shortcuts') : setShortcutsOpen((open) => !open)}
          onSupport={openSupport}
          onAbout={openAbout}
        />
      ) : (
        <header>
          <div className="popup-brand">
            <h1>
              <img src="/logo.svg" width="20" height="20" alt="" /> Shadow Mind
            </h1>
            {status.phase === 'ready' && status.viewerMode !== 'live' && (
              <p role="status" className="popup-status">
                {masterPaused
                  ? 'Paused'
                  : audioState === 'active' || visionState === 'active'
                    ? 'Capture active'
                    : 'Connected'}
              </p>
            )}
          </div>
          <div className="actions">
            {connectedLayout && (
              <button
                className="icon v617-share-action"
                type="button"
                ref={shareButton}
                aria-label="Share session"
                title="Share session"
                onClick={() => setShareOpen(true)}
              >
                <SessionIcon name="share" />
              </button>
            )}
            {status.phase === 'ready' && (
              <button
                className="icon"
                type="button"
                ref={shortcutsButton}
                aria-label="Keyboard shortcuts"
                title="Keyboard shortcuts"
                aria-expanded={shortcutsOpen}
                aria-controls="popup-shortcuts"
                onClick={() => setShortcutsOpen((open) => !open)}
              >
                <svg
                  aria-hidden="true"
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                >
                  <rect x="3" y="6" width="18" height="12" rx="2" />
                  <path d="M6 10h2m2 0h2m2 0h2m2 0h1M7 14h10" />
                </svg>
              </button>
            )}
            {status.phase === 'ready' &&
              (status.viewerMode ||
                screen === 'actions' ||
                connectedProfile ||
                library?.profiles.length) && (
                <button
                  className="icon"
                  ref={sessionActionsButton}
                  aria-label={screen === 'actions' ? 'Back to session' : 'Session actions'}
                  title={screen === 'actions' ? 'Back to session' : 'Session actions'}
                  onClick={() => {
                    setConsent(undefined);
                    setReviewPermissions(false);
                    setScreen(screen === 'actions' ? 'session' : 'actions');
                  }}
                >
                  <span aria-hidden="true">⋯</span>
                </button>
              )}
            <button
              ref={settingsButton}
              className="icon"
              aria-label="Settings"
              title="Settings"
              onClick={openSettings}
            >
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
      )}
      {shortcutsOpen && status.phase === 'ready' && !sessionChrome && (
        <section id="popup-shortcuts" className="shortcut-panel stack" aria-label="Quick commands">
          <div className="row">
            <strong>Quick commands</strong>
            <button
              type="button"
              className="quiet"
              onClick={() => {
                setShortcutsOpen(false);
                shortcutsButton.current?.focus();
              }}
            >
              Close
            </button>
          </div>
          <dl>
            {['assistant-toggle', 'capture-and-answer', 'audio-toggle', 'video-toggle']
              .filter(isShortcut)
              .map((id) => (
                <div className="row" key={id}>
                  <dt>{commands[id].name}</dt>
                  <dd>
                    {assignedKeys === undefined && 'Checking…'}
                    {assignedKeys === null && 'Unavailable'}
                    {assignedKeys &&
                      (assignedKeys[id] ? <kbd>{assignedKeys[id]}</kbd> : 'Unassigned')}
                  </dd>
                </div>
              ))}
          </dl>
          <button
            className="quiet"
            type="button"
            onClick={() =>
              void chrome.tabs
                .create({ url: chrome.runtime.getURL('options.html') + '#shortcut-heading' })
                .catch(() => setError('Could not open keyboard shortcuts.'))
            }
          >
            Manage shortcuts
          </button>
        </section>
      )}
      {shortcutsOpen && status.phase === 'ready' && sessionChrome && (
        <QuickCommandsDialog
          items={['assistant-toggle', 'audio-toggle', 'video-toggle', 'capture-and-answer']
            .filter(isShortcut)
            .map((id) => ({
              label: commands[id].name,
              key:
                assignedKeys === undefined
                  ? 'Checking…'
                  : assignedKeys === null
                    ? 'Unavailable'
                    : assignedKeys[id]?.replaceAll('+', ' + ') || 'Unassigned',
              assigned: Boolean(assignedKeys?.[id]),
            }))}
          onClose={() => setShortcutsOpen(false)}
          onManage={() => {
            setShortcutsOpen(false);
            void chrome.tabs
              .create({ url: chrome.runtime.getURL('options.html') + '#shortcut-heading' })
              .catch(() => setError('Could not open keyboard shortcuts.'));
          }}
        />
      )}
      {!workspaceLayout && configurationPrompt}
      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement || ''}
      </p>
      {status.phase === 'connecting' || (status.phase === 'idle' && starting) ? (
        <section className="stack centered lifecycle-view" aria-busy="true">
          <span className="lifecycle-symbol loading-symbol" aria-hidden="true" />
          <h2 role="status">Connecting…</h2>
          <p className="lifecycle-description">Establishing a connection to your server.</p>
          <button className="quiet" onClick={() => act('end')}>
            Cancel
          </button>
        </section>
      ) : loading ? (
        <section className="stack centered lifecycle-view" aria-busy="true">
          <span className="lifecycle-symbol loading-symbol" aria-hidden="true" />
          <h2 role="status">Checking session…</h2>
        </section>
      ) : status.phase === 'idle' ? (
        <section className="stack centered connect-view lifecycle-view">
          <span
            className="lifecycle-symbol"
            data-kind={cleanupUnconfirmed ? 'expired' : idleKind}
            aria-hidden="true"
          >
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              {idleKind === 'failed' ? (
                <path d="M3 3l18 18M8.5 16.5a5 5 0 0 1 7 0M12 20h.01M3 9a14 14 0 0 1 5-2.5M13 6a14 14 0 0 1 8 3" />
              ) : idleKind === 'ended' || idleKind === 'expired' ? (
                <path d="M5 12l4 4L19 6" />
              ) : idleKind === 'setup' ? (
                <path d="M15 3a6 6 0 0 0-5.5 8.4L3 18v3h3l2-2v-2h2l3-3A6 6 0 1 0 15 3zM16 8h.01" />
              ) : (
                <path d="M12 3v9M6 6a9 9 0 1 0 12 0" />
              )}
            </svg>
          </span>
          <h2>{idleTitle}</h2>
          <p
            className="lifecycle-description"
            role={
              connectionFailed || cleanupUnconfirmed || idleKind === 'server-unavailable'
                ? 'alert'
                : 'status'
            }
          >
            {idleNotice ||
              (idleKind === 'checking'
                ? 'Checking the backend and AI configuration.'
                : idleKind === 'server-unavailable'
                  ? 'Could not reach the Shadow Mind server. Check that it is running, then retry.'
                  : idleKind === 'configuration-unavailable'
                    ? 'The server is reachable, but AI configuration could not be checked.'
                    : setupRequired
                      ? 'Configure your AI provider to use AI assistance.'
                      : 'Start a new AI session.')}
          </p>
          {serverStatus === 'reachable' && (
            <p className="server-readiness" role="status">
              Server reachable
            </p>
          )}
          {serverStatus === 'unavailable' && (
            <button
              className="quiet"
              type="button"
              onClick={() => {
                setError('');
                setProviderIssue(undefined);
                setReadinessRetry((retry) => retry + 1);
              }}
            >
              Retry connection
            </button>
          )}
          {setupRequired && serverStatus !== 'unavailable' && (
            <button className="primary" type="button" onClick={openSettings}>
              Open Settings
            </button>
          )}
          {library?.profiles.length ? (
            <label className="knowledge-picker">
              Context profile
              <select
                aria-label="Context profile"
                value={(profileChoice === undefined ? library.defaultId : profileChoice) ?? ''}
                onChange={({ currentTarget }) => setProfileChoice(currentTarget.value || null)}
              >
                {profileOptions}
              </select>
            </label>
          ) : null}
          <button
            className={setupRequired ? undefined : 'primary'}
            disabled={
              busy || serverStatus !== 'reachable' || providerConfiguration !== 'configured'
            }
            onClick={() => {
              if (!library) return act('connect');
              void run({
                type: 'connect',
                profileId: profileChoice === undefined ? library.defaultId : profileChoice,
              });
            }}
          >
            Create session
          </button>
          {!setupRequired && idleKind === 'failed' && (
            <button className="quiet" type="button" onClick={openSettings}>
              Connection settings
            </button>
          )}
          {!setupRequired && configurationNotice && (
            <p className="lifecycle-description">{configurationNotice}</p>
          )}
          <div className="popup-footer">
            <small>No active session</small>
            {openCompanion}
            {historyButton}
          </div>
        </section>
      ) : screen === 'actions' && !consent ? (
        <SessionOptions
          key={status.session ?? 'session-options'}
          busy={busy}
          profile={selectProfile}
          extraActions={
            <div className="b06-actions">
              {!manual && (
                <button type="button" onClick={() => setScreen('ready')}>
                  <SessionIcon name="qr" /> Session link &amp; QR
                </button>
              )}
              {!active &&
                (!status.vision || status.vision === 'off') &&
                status.viewerMode &&
                status.mediaEnabled && (
                  <button type="button" disabled={busy} onClick={() => act('renew')}>
                    Reconnect companion
                  </button>
                )}
            </div>
          }
          instructionsActive={Boolean(status.controls?.sessionInstructions)}
          instructionsDraft={instructionsDraft}
          appliedInstructions={appliedInstructions}
          onInstructionsDraft={setInstructionsDraft}
          saveInstructions={async (text) => {
            if (!(await run({ type: 'control', action: { type: 'session-instructions', text } })))
              return false;
            setAppliedInstructions(text);
            setInstructionsDraft(text);
            return true;
          }}
          contextActive={Boolean(status.profileAttached)}
          contextDraft={profile}
          appliedContext={appliedProfile}
          onContextDraft={setProfile}
          saveContext={async (text) => {
            if (!(await run({ type: 'profile', text }))) return false;
            setAppliedProfile(text ?? '');
            setProfile(text ?? '');
            return true;
          }}
          canContext={status.viewerMode === 'live' && status.mediaEnabled}
          manual={manual}
          mediaEnabled={status.mediaEnabled}
          audioPreference={selectedAudio}
          onAudioPreference={changeAudioPreference}
          audioActive={Boolean(manualAudio)}
          enableAudio={() => void ask(selectedAudio)}
          selection={() => void ask('selection')}
          frame={() => void ask('frame')}
          permissions={inputPermissions}
          reviewPermissions={reviewPermissions}
          revokeAll={revokeAllPermissions}
          onBack={() => {
            setReviewPermissions(false);
            setScreen('session');
            requestAnimationFrame(() => sessionActionsButton.current?.focus());
          }}
        />
      ) : consent ? (
        <section className="stack b06-auth" aria-label="Capture authorization">
          <div className="b06-auth-nav">
            <button type="button" className="quiet back-button" onClick={cancelConsent}>
              <SessionIcon name="back" /> Authorization
            </button>
            <PopupAskIcon name="shield" />
          </div>
          <div className="b06-auth-icon">
            <ConnectedIcon
              name={
                consent.input === 'resume'
                  ? 'play'
                  : consent.input === 'vision'
                    ? 'video'
                    : consent.source === 'captions' || consent.source === 'selection'
                      ? 'text'
                      : consent.source === 'frame'
                        ? 'screenshot'
                        : 'audio'
              }
            />
          </div>
          <div>
            <h2>
              {consent.input === 'resume'
                ? 'Resume capture'
                : consent.input === 'vision'
                  ? 'Enable video sampling'
                  : consent.source === 'tab_audio'
                    ? 'Enable tab audio'
                    : consent.source === 'captions'
                      ? 'Enable visible captions'
                      : consent.source === 'selection'
                        ? 'Authorize selected text'
                        : 'Authorize frame analysis'}
            </h2>
            <p className="muted">
              {consent.input === 'resume'
                ? 'Resume the previously enabled inputs after obtaining renewed authorization.'
                : consent.input === 'vision'
                  ? 'Periodically capture visible frames from this tab for authorized AI assistance. Your permission applies only to this document during this session.'
                  : consent.source === 'tab_audio'
                    ? 'Continuously collect sound playing in this tab for authorized AI assistance. Supported meeting captions may also be used. Permission applies only to this document during this session.'
                    : consent.source === 'captions'
                      ? 'Collect available meeting captions from the approved tab.'
                      : consent.source === 'selection'
                        ? 'Use text explicitly selected in the approved tab.'
                        : 'Analyze one authorized visual frame.'}
            </p>
          </div>
          <div className="stack b06-source-card">
            <small>Approved source</small>
            <div className="b06-tab">
              <SessionIcon name="overlay" />
              <span>
                <strong dir="auto">{approvedSourceHost(consent.meeting.url)}</strong>
                <small>Inspected tab · Tab {consent.meeting.tabId}</small>
              </span>
            </div>
            <div className="b06-source-meta">
              <small>Input type</small>
              <span>
                {consent.input || consent.source === 'tab_audio' || consent.source === 'captions'
                  ? 'Continuous input'
                  : 'One-time action'}
              </span>
            </div>
            {consent.input === 'resume' && (
              <div className="b06-source-meta">
                <small>Previously enabled</small>
                <span>
                  {[masterPaused?.audio ? 'Audio' : '', masterPaused?.vision ? 'Video' : '']
                    .filter(Boolean)
                    .join(' · ') || 'None'}
                </span>
              </div>
            )}
          </div>
          {consent.input ? (
            <p className="muted">By enabling this input, you confirm that everyone has consented and this session permits AI assistance. You can turn it off or revoke permission at any time.</p>
          ) : (
          <label className="consent consent-check">
            <input
              ref={permission}
              type="checkbox"
              checked={acknowledged}
              onChange={(event) => setAcknowledged(event.target.checked)}
            />
            Everyone has consented to this input and the session permits AI assistance.
          </label>
          )}
          <div className="actions b06-auth-buttons">
            <button onClick={cancelConsent}>Cancel</button>
            <button className="primary" disabled={(!consent.input && !acknowledged) || busy} onClick={confirm}>
              {consent.input === 'resume'
                ? 'Resume capture'
                : consent.input === 'vision'
                  ? 'Enable video'
                  : consent.source === 'tab_audio'
                    ? 'Enable audio'
                    : consent.source === 'captions'
                      ? 'Enable captions'
                      : consent.source === 'selection'
                        ? 'Allow selected text'
                        : 'Allow frame analysis'}
            </button>
          </div>
        </section>
      ) : connectedLayout ? (
        <section className="stack live-popup" aria-label="Session controls">
          <div className="live-toolbar">
            <AnalysisTools
              authorizationRequest={analysisAuthorizationRequest}
              status={status}
              busy={busy}
              shortcut={shortcut}
              run={run}
              compact
              composerInputs
              captureControls={(['audio', 'vision'] as const).map((input) => {
                const state = input === 'audio' ? audioState : visionState;
                const label = input === 'audio' ? 'Audio' : 'Video';
                return (
                  <div className="input-control" key={input}>
                    <CaptureTile
                      input={input === 'audio' ? 'audio' : 'video'}
                      state={state}
                      paused={Boolean(masterPaused)}
                      disabled={busy || !status.mediaEnabled || status.viewerMode !== 'live'}
                      onToggle={() =>
                        state === 'active'
                          ? void run({ type: 'control', action: { type: input, enabled: false } })
                          : void askLive(input)
                      }
                    />
                    {state === 'authorization' && !masterPaused && (
                      <button
                        className="quiet"
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void run({ type: 'control', action: { type: input, enabled: false } })
                        }
                      >
                        Cancel {label}
                      </button>
                    )}
                  </div>
                );
              })}
              masterControl={
                <MasterTile
                  paused={Boolean(masterPaused)}
                  disabled={
                    !status.mediaEnabled ||
                    (busy && Boolean(masterPaused || running.current?.pausing))
                  }
                  onToggle={() => {
                    if (masterPaused?.audio || masterPaused?.vision) void askLive('resume');
                    else
                      void run({
                        type: 'control',
                        action: { type: masterPaused ? 'resume' : 'pause' },
                      });
                  }}
                />
              }
              captureAnswer={captureFrame}
              readingArea={singleAnswer}
              afterCapture={
                <>
                  {!masterPaused && (
                    <p className="sr-only" role="status">
                      Session active
                    </p>
                  )}
                  <ConnectedMode
                    directDestinations
                    captureStatus={
                      masterPaused
                        ? 'Session paused'
                        : audioState === 'active' && visionState === 'active'
                          ? 'Audio + video active'
                          : audioState === 'active'
                            ? 'Audio active'
                            : visionState === 'active'
                              ? 'Video active'
                              : 'Capture off'
                    }
                    mode={answerPreferences.mode}
                    question={live?.conversation?.candidate?.text ?? ''}
                    disabled={Boolean(masterPaused)}
                    generating={Boolean(live?.cards.some(({ status }) => status === 'streaming'))}
                    onMode={updateAnswerMode}
                    onGenerate={() => askRequest({ type: 'generate', authorizedUse: true, ...(candidate?.id && { candidateId: candidate.id }) })}
                    {...(candidate?.id && { onDismiss: dismissCandidate })}
                    onOverlay={() => void selectOverlay()}
                    onCompanion={() => void run({ type: 'open-companion' })}
                    onOptions={() => setNestedPage('instructions')}
                    overlayVisible={Boolean(overlayVisible)}
                    optionsButton={sessionActionsButton}
                  />
                </>
              }
            />
            {status.controls?.requestedView && (
              <p role="status">
                {status.controls.requestedView === 'overlay'
                  ? 'Open the overlay from a supported webpage.'
                  : 'Connecting to Web Companion…'}
              </p>
            )}
            {(status.takingScreenshot || status.vision === 'processing') && (
              <p role="status">Processing screenshot…</p>
            )}
            {sessionNotices}
          </div>
          {showConfigurationPrompt && (
            <p className="configuration-link" role="status">
              <span title={configurationNotice}>AI provider unavailable</span>
              <button
                className="quiet"
                type="button"
                onClick={() =>
                  void chrome.tabs
                    .create({ url: chrome.runtime.getURL('options.html#ai') })
                    .catch(() => setError('Could not open AI Configuration.'))
                }
              >
                Open AI Configuration
              </button>
            </p>
          )}
          {composerPanel}
          <ConnectedFooter
            profile={connectedProfile?.name ?? 'General assistance'}
            onOverlay={() => void selectOverlay()}
            onCompanion={() => void run({ type: 'open-companion' })}
            overlayVisible={Boolean(overlayVisible)}
            busy={busy}
            onEnd={() => setEndConfirmOpen(true)}
          />
        </section>
      ) : manualLayout ? (
        <section className="stack live-popup" aria-label="Session controls">
          <div className="live-toolbar">
            <ManualCaptureStrip
              source={status.source ?? status.lastInput}
              active={active}
              paused={Boolean(status.startedAt && !active)}
              time={duration(now - (status.startedAt ?? now))}
              levels={levels}
              disabled={busy || !status.mediaEnabled}
              onToggle={() => (active ? act('pause') : void ask(selectedAudio))}
            />
            {active && (
              <p className="sr-only" role="status">
                {status.inputSince ? 'Session active' : 'Starting capture…'}
              </p>
            )}
            {status.startedAt && !active && (
              <p className="b04-paused" role="status">
                <ConnectedIcon name="pause" /> Session paused · Capture suspended
              </p>
            )}
            {active && status.source === 'captions' && (
              <p className="capture-source">
                {heard ? 'Captions received' : 'Waiting for captions'}
              </p>
            )}
            {active &&
              status.source === 'captions' &&
              !heard &&
              status.inputSince &&
              now - (status.activityAt ?? status.inputSince) >= 8000 && (
                <button className="quiet" disabled={busy} onClick={() => void ask('tab_audio')}>
                  Switch to tab audio
                </button>
              )}
            <ConnectedMode
              mode={answerPreferences.mode}
              question={live?.conversation?.candidate?.text ?? ''}
              disabled={!status.controls || !active}
              generating={Boolean(live?.cards.some(({ status }) => status === 'streaming'))}
              onMode={updateAnswerMode}
              onGenerate={() => askRequest({ type: 'generate', authorizedUse: true })}
              onOverlay={() => {}}
              onCompanion={() =>
                void chrome.tabs
                  .create({ url: LIVE_VIEWER_URL })
                  .catch(() => setError('Could not open Web Companion.'))
              }
              onOptions={() => setScreen('actions')}
              optionsButton={sessionActionsButton}
              overlayVisible={false}
              overlayDisabled
            />
            {inputTools}
            {sessionNotices}
          </div>
          {recentAnswers}
          {askLauncher}
          {composerPanel}
          <ConnectedFooter
            profile={connectedProfile?.name ?? 'General assistance'}
            onEnd={() => setEndConfirmOpen(true)}
          />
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
              End Session
            </button>
          ) : (
            <button className="quiet" onClick={() => act('end')}>
              End Session
            </button>
          )}
          {openCompanion}
        </section>
      )}
      {!workspaceLayout && sessionNotices}
      {endConfirmOpen && workspaceLayout && (
        <SessionEndDialog
          onCancel={() => setEndConfirmOpen(false)}
          onConfirm={() => {
            setEndConfirmOpen(false);
            act('end');
          }}
        />
      )}
      {askConsentOpen && status.phase === 'ready' && (
        <dialog
          ref={askConsentDialog}
          className="b04-quick-dialog"
          aria-labelledby="ask-authorization-title"
          onCancel={(event) => {
            event.preventDefault();
            setAskConsentOpen(false);
          }}
        >
          <h2 id="ask-authorization-title">Authorize Ask AI</h2>
          <p>
            Confirm that everyone has consented and this session permits AI assistance.
            Submitted text, files and voice are sent to your configured AI provider.
          </p>
          <p className="muted">
            This permission lasts for the current session. Revoke it in Input permissions.
            Audio, video and captured page content require separate authorization.
          </p>
          <div className="row">
            <button type="button" onClick={() => setAskConsentOpen(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="primary"
              disabled={busy || Boolean(masterPaused)}
              onClick={() =>
                void (async () => {
                  if (!status.session) return;
                  if (await run({ type: 'allow-popup-ask', session: status.session, authorized: true })) {
                    setAskConsentOpen(false);
                    requestAnimationFrame(() => askPanel.current?.querySelector('textarea')?.focus());
                  }
                })()
              }
            >
              Confirm and continue
            </button>
          </div>
          {error && <p role="alert">{error}</p>}
        </dialog>
      )}
      {permissionsDialogOpen && status.phase === 'ready' && (
        <InputPermissionsDialog
          permissions={inputPermissions}
          busy={busy}
          revokeAll={revokeAllPermissions}
          onClose={() => setPermissionsDialogOpen(false)}
        />
      )}
      {shareOpen && workspaceLayout && (
        <SessionShareDialog
          inlineLink
          invitation={invitation}
          onClose={() => {
            setShareOpen(false);
            shareButton.current?.focus();
          }}
        />
      )}
    </main>
    {nested}
    </>
  );
}
