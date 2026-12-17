import { askActionSchema, askFailure, maxAskText, maxAttachments } from '@shadow-mind/shared';
import type { AskAction } from '@shadow-mind/shared';
import { analysisInputSchema } from '@shadow-mind/shared';
import type { AnalysisInput } from '@shadow-mind/shared';
import { ScreenshotQueue } from './screenshot-queue';
import { applyLiveDelta, needsProviderSettings, providerIssueMessage } from '@shadow-mind/shared';
import type { CaptureSource, LiveControls, LiveSnapshot, ServerEvent } from '@shadow-mind/shared';
import { createSession, endSession } from '../lib/api';
import { RealtimeClient } from '../lib/websocket';
import { RealtimeRequestError } from '../lib/realtime-error';
import { CaptureManager } from '../capture/capture-manager';
import { LiveVideo } from '../capture/live-video';
import type { FrameMask } from '../capture/live-video';
import { meetingPlatform, openTabStream, stopStream } from '../capture/tab-capture';
import { captureFrame } from '../capture/frame-capture';
import { normalizeCaption } from '../captions/caption-adapter';
import { CaptionUpdates } from '../captions/visible-captions';
import type { CaptionLine } from '../captions/visible-captions';
import { hasLiveGrant, initialStatus, mayCapture } from './session-state';
import type { SessionStatus } from './session-state';
import type {
  KnowledgeSelection,
  LiveInputs,
  MeetingDocument,
  OverlayRender,
  WorkerCommand,
} from '../lib/messaging';

const audioBackpressureNotice =
  'The server skipped an audio segment because transcription was busy.';

function captureFailure(error: unknown): string {
  if (error instanceof RealtimeRequestError && error.providerIssue)
    return providerIssueMessage[error.providerIssue];
  switch (error instanceof Error ? error.message : '') {
    case 'RATE_LIMITED':
      return 'Capture stopped because a request limit was reached.';
    case 'USAGE_LIMIT':
      return 'Capture stopped because a personal usage limit was reached. Review Usage settings.';
    case 'PROVIDER_UNAVAILABLE':
      return 'Capture stopped because the media provider is unavailable or disabled.';
    case 'BACKPRESSURE':
      return 'Capture stopped because the server is busy.';
    default:
      return 'Capture stopped. Check the tab and connection before starting again.';
  }
}

export class SessionManager {
  #state: SessionStatus;
  #token: string | null = null;
  #meeting: MeetingDocument | null = null;
  #audio = new CaptureManager();
  #video = new LiveVideo();
  #liveMeeting: MeetingDocument | null = null;
  #overlay: MeetingDocument | null = null;
  #companionMode: SessionStatus['viewerMode'];
  #feed: LiveSnapshot | null = null;
  #queue = new ScreenshotQueue(() => this.#patch({ attachments: this.#queue.items }));
  #analysisOperation: object | null = null;
  #overlayDraft = '';
  #attachmentResult: {
    cardId: string;
    ids: string[];
    selection?: string | undefined;
    draft?: string | undefined;
    overlay?: boolean;
  } | null = null;
  #rendering = false;
  #renderPending = false;
  #overlayStarting = false;
  #companionOpening = false;
  #feedRequest: Promise<void> | null = null;
  #missingFeedRevision = -1;
  #videoTimer: ReturnType<typeof setTimeout> | undefined;
  #videoEpoch = 0;
  #audioNative = false;
  #pendingStream: MediaStream | undefined;
  #videoNative = false;
  #shortcutRequest: object | null = null;
  #liveIntent: {
    id: string;
    input: 'audio' | 'vision';
    controls: LiveControls;
    inputs: LiveInputs;
    previous: LiveInputs;
  } | null = null;
  #client = new RealtimeClient(
    (event) => this.#receive(event),
    () => this.#lost(),
  );
  #operation: AbortController | null = null;
  #expiry: ReturnType<typeof setTimeout> | undefined;
  #epoch = 0;
  #busy: object | null = null;
  #ending = false;
  #publishedActivity = 0;
  #intentId: string | null = null;
  #speechActivation: string | undefined;
  #imageMeeting: MeetingDocument | null = null;
  #visionActivation: string | null = null;
  #visionOperation = false;
  #captionTimer: ReturnType<typeof setTimeout> | undefined;
  #captionController: AbortController | null = null;
  #validation: Promise<void> | null = null;
  #indicator: Promise<boolean | void> = Promise.resolve();
  constructor(
    private readonly mediaEnabled: boolean,
    private readonly changed: (status: SessionStatus) => void | Promise<boolean>,
    private readonly readCaption?: (meeting: MeetingDocument) => Promise<CaptionLine[]>,
    private readonly confirmMeeting?: (meeting: MeetingDocument) => Promise<boolean>,
    private readonly platform?: {
      confirmOverlay?: (meeting: MeetingDocument) => Promise<boolean>;
      render: (meeting: MeetingDocument, data: OverlayRender | null) => Promise<boolean>;
      openCompanion: (code?: string, invitation?: boolean) => Promise<boolean>;
      mask: (meeting: MeetingDocument) => Promise<FrameMask | undefined>;
    },
    private readonly feedChanged?: (
      session: string | undefined,
      snapshot: LiveSnapshot | null,
    ) => void,
  ) {
    this.#state = initialStatus(mediaEnabled);
  }
  get feed(): LiveSnapshot | null {
    return this.#feed;
  }
  get preparedInputs(): LiveInputs | undefined {
    return this.#liveIntent?.inputs;
  }
  get status(): SessionStatus {
    const analysisPending = Boolean(
      this.#analysisOperation ||
      this.#feed?.cards.some(
        ({ source, status }) =>
          status === 'streaming' &&
          (source === 'selection' ||
            source === 'screenshot' ||
            source === 'screenshots' ||
            source === 'ask' ||
            source === 'on-demand'),
      ),
    );
    const status = {
      ...this.#state,
      analysisPending,
      visionGrant: this.#visionActivation ?? undefined,
    };
    if (
      status.phase !== 'ready' ||
      (status.pairingExpiresAt !== null && Date.now() >= status.pairingExpiresAt)
    )
      status.pairingCode = null;
    return status;
  }
  #publish(): void {
    this.#indicator = Promise.resolve(this.changed(this.status)).catch(() => false);
  }
  #patch(patch: Partial<SessionStatus>): void {
    this.#state = { ...this.#state, ...patch };
    this.#publish();
    if (
      'capture' in patch ||
      'inputSince' in patch ||
      'vision' in patch ||
      'controls' in patch ||
      'notice' in patch ||
      'attachments' in patch ||
      'askSelection' in patch ||
      'takingScreenshot' in patch
    )
      this.#renderOverlay();
  }
  #stopLocal(): void {
    this.#epoch++;
    this.#intentId = null;
    this.#speechActivation = undefined;
    this.#operation?.abort();
    this.#operation = null;
    this.#audio.stop();
    this.#pendingStream?.getAudioTracks().forEach((track) => track.stop());
    this.#audioNative = false;
    this.#stopCaptions();
    if (this.#state.capture !== 'idle' || this.#state.liveArmed)
      this.#patch({
        capture: 'paused',
        liveArmed: false,
        audioLevels: [],
        activityAt: undefined,
        inputSince: undefined,
      });
  }
  #stopCaptions(): void {
    this.#captionController?.abort();
    this.#captionController = null;
    clearTimeout(this.#captionTimer);
    this.#captionTimer = undefined;
    if (this.#state.captionsActive) this.#patch({ captionsActive: false });
  }
  #startCaptions(meeting: MeetingDocument): void {
    const read = this.readCaption;
    if (
      !read ||
      !mayCapture(this.#state, Date.now()) ||
      !this.#sameMeeting(meeting) ||
      !this.#client.ready ||
      this.#captionController
    )
      throw new Error('Live captions unavailable');
    const controller = new AbortController();
    this.#captionController = controller;
    const updates = new CaptionUpdates();
    const pending = new Map<string, ReturnType<CaptionUpdates['update']>[number]>();
    controller.signal.addEventListener('abort', () => pending.clear(), { once: true });
    let sending = false;
    let baseline: Map<number, string> | undefined;
    const fail = () => {
      if (!controller.signal.aborted) {
        if (this.#state.source === 'tab_audio') this.#stopCaptions();
        else void this.#pause('Live captions stopped. Check the meeting tab before resuming.');
      }
    };
    const send = async () => {
      if (sending) return;
      sending = true;
      try {
        for (const [key, update] of [...pending].slice(0, 4)) {
          pending.delete(key);
          controller.signal.throwIfAborted();
          const reply = await this.#client.request({
            type: 'input.caption',
            automatic: true,
            ...(this.#speechActivation && { activation: this.#speechActivation }),
            ...update,
          });
          if (reply.type !== 'ack') throw new Error('Caption rejected');
          if (!controller.signal.aborted) this.#patch({ activityAt: Date.now() });
        }
      } catch {
        fail();
      } finally {
        sending = false;
      }
    };
    const poll = async () => {
      try {
        const lines = await read(meeting);
        controller.signal.throwIfAborted();
        baseline ??= new Map(lines.map(({ key, text }) => [key, text]));
        const freshLines = lines.flatMap((line) => {
          const original = baseline?.get(line.key);
          if (!original) return [line];
          if (line.text === original) return [];
          if (!line.text.startsWith(`${original} `)) return [line];
          return [{ ...line, text: line.text.slice(original.length).trimStart() }];
        });
        for (const update of updates.update(freshLines, Date.now())) {
          if (!update.final && !this.#state.liveArmed) continue;
          if (!pending.has(update.utteranceId) && pending.size >= 32)
            throw new Error('Caption queue full');
          pending.set(update.utteranceId, update);
        }
        void send();
        if (!controller.signal.aborted) this.#captionTimer = setTimeout(() => void poll(), 300);
      } catch {
        fail();
      }
    };
    this.#patch({ captionsActive: true, notice: '' });
    void this.#indicator.then((shown) => {
      if (shown === false) fail();
      else if (!controller.signal.aborted) void poll();
    });
  }
  #reset(notice = '', outcome?: SessionStatus['outcome']): void {
    this.#stopLocal();
    this.#stopVideo();
    this.#removeOverlay();
    this.#feed = null;
    this.#analysisOperation = null;
    this.#attachmentResult = null;
    this.#overlayDraft = '';
    this.#queue.remove();
    this.#feedRequest = null;
    this.#missingFeedRevision = -1;
    this.feedChanged?.(this.#state.session, null);
    this.#liveMeeting = null;
    this.#companionMode = undefined;
    this.#liveIntent = null;
    this.#busy = null;
    this.#validation = null;
    this.#client.close();
    this.#token = null;
    this.#visionActivation = null;
    this.#imageMeeting = null;
    this.#meeting = null;
    if (this.#expiry !== undefined) clearTimeout(this.#expiry);
    this.#expiry = undefined;
    this.#state = { ...initialStatus(this.mediaEnabled), notice, ...(outcome && { outcome }) };
    this.#publish();
  }
  #lost(): void {
    if (this.#state.phase !== 'ready') return;
    const token = this.#token;
    this.#reset('Connection lost. Create a session when the backend is reachable.', 'failed');
    if (token) void endSession(token).catch(() => {});
  }
  async #validate(): Promise<void> {
    if (this.#state.phase !== 'ready') return;
    if (!this.#state.expiresAt || this.#state.expiresAt <= Date.now()) {
      this.#reset('Session expired.', 'expired');
      return;
    }
    if (!this.#validation) {
      const token = this.#token;
      const validation = this.#client.check().catch((error: unknown) => {
        if (token !== this.#token || this.#state.phase !== 'ready') return;
        if (error instanceof RealtimeRequestError && error.message === 'UNAUTHENTICATED')
          this.#reset('Session expired or ended.', 'expired');
        else this.#lost();
      });
      this.#validation = validation;
      void validation.finally(() => {
        if (this.#validation === validation) this.#validation = null;
      });
    }
    await this.#validation;
  }
  #receive(event: ServerEvent): void {
    if (event.type === 'live.controls') {
      this.#applyControls(event.controls);
      return;
    }
    if (event.type === 'live.snapshot' || event.type === 'live.delta') {
      if (event.type === 'live.snapshot') this.#storeFeed(event.live);
      else {
        const updated = this.#feed && applyLiveDelta(this.#feed, event.delta);
        if (updated) this.#storeFeed(updated);
        else {
          this.#missingFeedRevision = Math.max(this.#missingFeedRevision, event.delta.revision);
          void this.#syncFeed();
        }
      }
      return;
    }
    if (event.type === 'live.capabilities') {
      const vision = this.#visionActivation ? event.capabilities.vision : 'off';
      if (this.#state.vision !== vision) this.#patch({ vision });
      return;
    }
    if (event.type === 'live.status') {
      if (this.#state.liveArmed !== event.armed) this.#patch({ liveArmed: event.armed });
      return;
    }
    if (event.type === 'pairing.status') {
      this.#companionMode = event.mode;
      if (!event.mode && this.#state.viewerMode && !this.#overlay && !this.#liveMeeting && !this.#state.workspaceReady) {
        this.#stopLocal();
        this.#visionActivation = null;
        this.#imageMeeting = null;
        this.#patch({ vision: 'off', profileAttached: false });
      }
      this.#patch({
        viewerPaired: event.paired,
        viewerMode: event.mode ?? (this.#overlay || this.#liveMeeting || this.#state.workspaceReady ? 'live' : undefined),
        ...(event.paired && { pairingCode: null, pairingExpiresAt: null }),
      });
      return;
    }
    if (event.type === 'auth.ok') {
      if (event.controls) this.#applyControls(event.controls);
      // A new connection cannot resume local capture.
      const capture = event.snapshot.captureState === 'idle' ? 'idle' : 'paused';
      if (capture !== this.#state.capture) this.#patch({ capture });
      return;
    }
    if (event.type === 'session.ended') {
      switch (event.reason) {
        case 'expired':
          this.#reset('Session expired.', 'expired');
          break;
        case 'disconnected':
          this.#reset('Connection lost. Create a session when the backend is reachable.', 'failed');
          break;
        case 'server_shutdown':
          this.#reset(
            'The backend stopped. Create a session when it is reachable again.',
            'failed',
          );
          break;
        case 'requested':
          this.#reset('Session ended.', 'ended');
          break;
      }
      return;
    }
    if (event.type === 'error' && !event.requestId && event.error.code === 'USAGE_LIMIT') {
      const notice = captureFailure(new Error(event.error.code));
      if (event.source === 'remote_audio' && this.#state.capture === 'active')
        void this.#pause(notice);
      else this.#patch({ notice: 'A personal usage limit was reached. Review Usage settings.' });
      return;
    }
    if (event.type === 'error' && !event.requestId && event.error.providerIssue) {
      const { providerIssue } = event.error;
      const notice = providerIssueMessage[providerIssue];
      this.#patch({ notice, providerIssue });
      if (
        event.source === 'remote_audio' &&
        needsProviderSettings(providerIssue) &&
        !this.#state.captionsActive
      )
        void this.#pause(notice);
      return;
    }
    if (
      event.type === 'error' &&
      !event.requestId &&
      event.error.code === 'BACKPRESSURE' &&
      this.#state.capture === 'active'
    ) {
      this.#showAudioBackpressure();
      return;
    }
    if (
      event.type === 'error' &&
      !event.requestId &&
      this.#state.capture === 'active' &&
      (event.error.code === 'RATE_LIMITED' || event.error.code === 'PROVIDER_UNAVAILABLE')
    ) {
      if (event.source === 'remote_audio' && event.error.retryable) {
        const notice = 'Transcription missed an audio segment. Capture is still active.';
        if (this.#state.notice !== notice) this.#patch({ notice });
        return;
      }
      void this.#pause(captureFailure(new Error(event.error.code)));
      return;
    }
    if (event.type === 'capture.updated' && event.state !== 'active') {
      if (this.#state.capture !== 'paused') this.#stopLocal();
      if (event.state === 'paused' && this.#state.capture === 'idle')
        this.#patch({ capture: 'paused' });
    }
    // Transcript and answer contents are never retained by the capture client.
  }
  #sameMeeting({ tabId, url, documentId }: MeetingDocument): boolean {
    return (
      this.#meeting?.tabId === tabId &&
      this.#meeting.url === url &&
      this.#meeting.documentId === documentId
    );
  }
  async #create(knowledge?: KnowledgeSelection, archiveCredential?: string): Promise<void> {
    if (this.#state.phase !== 'idle') throw new Error('End the current session first');
    const epoch = ++this.#epoch;
    const controller = new AbortController();
    this.#operation = controller;
    this.#state = { ...initialStatus(this.mediaEnabled), phase: 'connecting' };
    this.#publish();
    let timedOut = false;
    const deadline = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 5000);
    try {
      const result = await createSession(controller.signal);
      clearTimeout(deadline);
      if (epoch !== this.#epoch) {
        void endSession(result.token).catch(() => {});
        return;
      }
      this.#token = result.token;
      if (result.expiresAt <= Date.now()) throw new Error('UNAUTHENTICATED');
      this.#patch({
        session: result.sessionId,
        pairingCode: result.pairingCode,
        pairingExpiresAt: result.pairingExpiresAt,
        expiresAt: result.expiresAt,
      });
      this.#expiry = setTimeout(
        () => this.#reset('Session expired.', 'expired'),
        Math.max(0, result.expiresAt - Date.now()),
      );
      await this.#client.connect(result.token, result.sessionId);
      if (epoch !== this.#epoch) return;
      if (!this.#client.ready) throw new Error('Connection closed');
      if (archiveCredential) {
        await this.#client
          .request({ type: 'history.attach', credential: archiveCredential })
          .catch(() => {});
        if (epoch !== this.#epoch) return;
      }
      if (knowledge)
        await this.#selectKnowledge(knowledge).catch(() => {
          if (epoch === this.#epoch)
            this.#patch({ notice: 'Connected without a knowledge profile.' });
        });
      if (epoch !== this.#epoch) return;
      if (!this.#client.ready) throw new Error('Connection closed');
      this.#patch({
        phase: 'ready',
        ...(result.invitationCode && { invitationCode: result.invitationCode }),
      });
      void this.#watchPairing(result.token);
      if (this.feedChanged) void this.#syncFeed();
    } catch (error) {
      if (epoch !== this.#epoch) return;
      const token = this.#token;
      const reason = error instanceof Error ? error.message : '';
      const notice =
        reason === 'USAGE_LIMIT'
          ? 'A personal usage limit was reached. Review Usage settings.'
          : reason === 'RATE_LIMITED'
            ? 'Too many attempts. Wait a minute and try again.'
            : reason === 'FORBIDDEN'
              ? 'The backend blocked this extension. Check the allowed origins.'
              : reason === 'UNSUPPORTED_VERSION'
                ? 'Extension and backend versions are incompatible. Update them together.'
                : reason === 'UNAUTHENTICATED'
                  ? 'Session expired or authentication failed. Create a new session.'
                  : timedOut || reason.includes('timed out')
                    ? 'Connection timed out. Check the backend and try again.'
                    : 'Could not connect. Check that the backend is running and allows this extension.';
      this.#reset(notice, 'failed');
      if (token) void endSession(token).catch(() => {});
    } finally {
      clearTimeout(deadline);
      if (this.#operation === controller) this.#operation = null;
    }
  }
  async #selectKnowledge({ credential, profileId }: KnowledgeSelection) {
    if (!this.#client.ready) throw new Error('Connect to a session before selecting a profile.');
    await this.#client.request({ type: 'knowledge.select', credential, profileId });
  }
  async #watchPairing(token: string): Promise<void> {
    try {
      const event = await this.#client.request({ type: 'pairing.watch' });
      if (token === this.#token && event.type === 'pairing.status') this.#receive(event);
    } catch {
      // Older servers reject the optional subscription. The code still expires locally.
    }
  }
  async #pause(notice?: string, sourceChange?: true, speechOnly = true): Promise<void> {
    this.#stopLocal();
    if (!speechOnly) {
      this.#stopVideo();
      this.#liveIntent = null;
      this.#visionActivation = null;
      this.#imageMeeting = null;
      this.#patch({ vision: 'off', profileAttached: false });
    }
    if (!sourceChange && this.#state.viewerMode === 'live' && !this.#state.controls) {
      this.#meeting = null;
      this.#patch({ tabId: null });
    }
    const epoch = this.#epoch;
    if (notice) this.#patch({ notice });
    if (this.#state.phase === 'connecting') {
      await this.#end();
      return;
    }
    if (this.#client.ready) {
      try {
        const reply = await this.#client.request({
          type: 'capture.state',
          state: 'paused',
          ...(sourceChange && { sourceChange }),
          ...(speechOnly && this.#state.viewerMode === 'live' && { speechOnly: true }),
        });
        if (reply.type !== 'ack') throw new Error('Pause rejected');
      } catch {
        if (epoch === this.#epoch) {
          this.#client.close();
          this.#lost();
        }
      }
    }
  }
  async #end(): Promise<void> {
    if (this.#ending || this.#state.phase === 'idle') return;
    this.#ending = true;
    const token = this.#token;
    const connected = this.#state.phase === 'ready' && this.#client.ready;
    this.#visionActivation = null;
    this.#liveIntent = null;
    this.#patch({ phase: 'ending', notice: '' });
    this.#stopLocal();
    this.#stopVideo();
    this.#removeOverlay();
    try {
      if (!token) return;
      if (connected) {
        try {
          await this.#client.request({ type: 'session.end' });
          return;
        } catch {
          if (token !== this.#token) return;
        }
      }
      this.#client.close();
      await endSession(token);
    } catch {
      if (this.#state.phase === 'ending')
        this.#reset(
          'Capture stopped. The backend could not confirm session cleanup.',
          'cleanup-unconfirmed',
        );
    } finally {
      if (this.#state.phase === 'ending')
        this.#reset(
          connected || token ? 'Session ended.' : 'Connection cancelled.',
          connected || token ? 'ended' : 'cancelled',
        );
      this.#ending = false;
    }
  }
  async #renew(): Promise<void> {
    if (
      this.#state.phase !== 'ready' ||
      !this.#client.ready ||
      this.#state.capture === 'active' ||
      this.#visionActivation
    )
      throw new Error('Pause capture before reconnecting the companion');
    const token = this.#token;
    const reply = await this.#client.request({ type: 'pairing.renew' });
    // Revoking the old viewer can stop local input and advance the capture
    // epoch before the server returns the replacement code.
    if (
      !token ||
      token !== this.#token ||
      this.#state.phase !== 'ready' ||
      this.#ending ||
      !this.#client.ready ||
      reply.type !== 'pairing.issued'
    )
      throw new Error('Pairing cancelled');
    this.#patch({
      viewerPaired: false,
      viewerMode: this.#overlay || this.#liveMeeting ? 'live' : undefined,
      pairingCode: reply.pairingCode,
      pairingExpiresAt: reply.pairingExpiresAt,
      notice: '',
    });
  }
  #canActivate(): boolean {
    return (
      mayCapture(this.#state, Date.now()) && this.#client.ready && this.#state.capture !== 'active'
    );
  }
  async #activate(
    tabId: number,
    intentId: string,
    source: CaptureSource,
    withCaptions = false,
    authorizationRevision?: number,
  ): Promise<number> {
    if (!this.#canActivate() || this.#state.tabId !== tabId || this.#intentId !== intentId)
      throw new Error('Capture unavailable');
    this.#intentId = null;
    const epoch = ++this.#epoch;
    try {
      const mode = this.#state.viewerMode;
      if (!mode) throw new Error('Connect the companion first');
      if (mode === 'live' && source !== 'frame') {
        const live = await this.#client.request({ type: 'live.enable', authorizedUse: true });
        if (live.type !== 'ack') throw new Error('Live Answers unavailable');
        this.#checkCaptureEpoch(epoch);
        this.#patch({ liveArmed: true });
      }
      const activation = mode === 'live' ? intentId : undefined;
      const reply = await this.#client.request({
        type: 'capture.state',
        state: 'active',
        source,
        authorizedUse: true,
        ...(activation && { activation }),
        ...(withCaptions && { withCaptions: true as const }),
        ...(authorizationRevision !== undefined && { authorizationRevision }),
      });
      if (reply.type !== 'ack') throw new Error('Activation rejected');
      this.#checkCaptureEpoch(epoch);
      this.#speechActivation = activation;
      this.#patch({
        capture: 'active',
        source,
        inputSince: undefined,
        activityAt: undefined,
        audioLevels: [],
        notice: '',
        providerIssue: undefined,
      });
      if ((await this.#indicator) === false) throw new Error('Capture indicator unavailable');
      this.#checkCaptureEpoch(epoch);
    } catch (error) {
      if (epoch === this.#epoch) {
        if (error instanceof RealtimeRequestError && error.providerIssue)
          this.#patch({ providerIssue: error.providerIssue });
        await this.#pause(captureFailure(error));
      }
      if (error instanceof RealtimeRequestError && error.providerIssue) throw error;
      throw new Error('Activation cancelled');
    }
    return epoch;
  }
  #inputReady(epoch: number): void {
    this.#checkCaptureEpoch(epoch);
    const now = Date.now();
    const source = this.#state.source;
    if (source === 'captions' || source === 'tab_audio')
      this.#patch({ inputSince: now, startedAt: this.#state.startedAt ?? now, lastInput: source });
  }
  #checkCaptureEpoch(epoch: number): void {
    if (epoch !== this.#epoch || !mayCapture(this.#state, Date.now()))
      throw new Error('Capture stopped');
  }
  async #checkMediaDocument(epoch: number): Promise<void> {
    this.#checkCaptureEpoch(epoch);
    const meeting = this.#meeting;
    if (!meeting || (this.confirmMeeting && !(await this.confirmMeeting(meeting))))
      throw new Error('Meeting changed');
    this.#checkCaptureEpoch(epoch);
  }
  #showAudioBackpressure(): void {
    if (this.#state.notice !== audioBackpressureNotice)
      this.#patch({ notice: audioBackpressureNotice });
  }
  async #submit(command: Parameters<RealtimeClient['request']>[0], epoch: number): Promise<void> {
    this.#checkCaptureEpoch(epoch);
    if (this.#state.capture !== 'active') throw new Error('Capture stopped');
    try {
      if ((await this.#client.request(command)).type !== 'ack') throw new Error('Input rejected');
    } catch (error) {
      if (
        command.type !== 'input.audio' ||
        !(error instanceof Error) ||
        error.message !== 'BACKPRESSURE'
      )
        throw error;
      this.#checkCaptureEpoch(epoch);
      this.#showAudioBackpressure();
    }
  }
  #applyControls(controls: LiveControls): void {
    if ((this.#state.controls?.revision ?? -1) >= controls.revision) return;
    if (controls.paused && !this.#state.controls?.paused) {
      this.#stopLocal();
      this.#stopVideo();
      this.#liveIntent = null;
      this.#visionActivation = null;
      this.#imageMeeting = null;
    }
    const audioUnavailable = ['off', 'paused', 'unavailable'].includes(controls.audio);
    const visionUnavailable = ['off', 'paused', 'unavailable'].includes(controls.vision);
    if (
      audioUnavailable &&
      this.#state.controls?.audio !== controls.audio &&
      (this.#state.capture === 'active' || this.#audioNative || this.#pendingStream)
    )
      this.#stopLocal();
    if (visionUnavailable && this.#state.controls?.vision !== controls.vision) {
      this.#visionActivation = null;
      this.#imageMeeting = null;
      this.#stopVideo();
    }
    this.#patch({
      controls,
      ...(!controls.paused && { resumePrompt: false }),
      profileAttached: controls.profileAttached,
      ...(visionUnavailable && { vision: 'off' }),
    });
    if (
      controls.requestedView === 'overlay' &&
      !this.#overlay &&
      this.#liveMeeting &&
      this.#state.phase === 'ready'
    )
      void this.#mountOverlay(this.#liveMeeting).catch(() => {});
  }

  #syncFeed(): Promise<void> {
    if (!this.#feedRequest && this.#state.phase === 'ready') {
      const token = this.#token;
      const requestedRevision = this.#missingFeedRevision;
      const request = this.#client
        .request({ type: 'live.sync' })
        .then((reply) => {
          if (token === this.#token && reply.type === 'live.snapshot') this.#storeFeed(reply.live);
        })
        .catch(() => {});
      this.#feedRequest = request;
      void request.finally(() => {
        if (this.#feedRequest !== request) return;
        this.#feedRequest = null;
        // Coalesce gaps, but don't lose a newer gap observed while refreshing.
        // A failed request alone must not create an unbounded retry loop.
        if (
          token === this.#token &&
          this.#missingFeedRevision > requestedRevision &&
          this.#missingFeedRevision > (this.#feed?.revision ?? -1)
        )
          void this.#syncFeed();
      });
    }
    return this.#feedRequest ?? Promise.resolve();
  }

  async #refreshFeed(): Promise<void> {
    if (this.#feed && this.#missingFeedRevision <= this.#feed.revision) return;
    const token = this.#token;
    const pending = this.#feedRequest;
    await this.#syncFeed();
    // An explicit refresh may have joined an earlier request that just failed.
    // Give it one fresh attempt, without retrying across a session change.
    if (
      pending &&
      token === this.#token &&
      this.#state.phase === 'ready' &&
      (!this.#feed || this.#missingFeedRevision > this.#feed.revision)
    )
      await this.#syncFeed();
  }

  #storeFeed(live: LiveSnapshot): void {
    if (this.#feed && live.revision <= this.#feed.revision) return;
    const pending = this.status.analysisPending;
    this.#feed = live;
    if (live.revision >= this.#missingFeedRevision) this.#missingFeedRevision = -1;
    this.#settleAttachments();
    if (pending !== this.status.analysisPending) {
      if (pending && this.#state.notice === 'Analyzing input…') this.#state.notice = '';
      this.#publish();
    }
    this.feedChanged?.(this.#state.session, live);
    this.#renderOverlay();
  }

  #renderOverlay(): void {
    const meeting = this.#overlay;
    const platform = this.platform;
    if (!meeting || !platform) return;
    if (this.#rendering) {
      this.#renderPending = true;
      return;
    }
    this.#rendering = true;
    const live = this.#feed;
    const processing = this.#state.vision === 'processing';
    void platform
      .render(meeting, {
        visible: this.#state.controls?.view === 'overlay',
        session: this.#state.session,
        live,
        ...(this.#state.controls && { controls: this.#state.controls }),
        audio: this.#state.capture === 'active' && this.#state.inputSince !== undefined,
        vision: this.#videoNative && Boolean(this.#visionActivation),
        capturing: Boolean(this.#shortcutRequest) || processing,
        analyzing: Boolean(this.status.analysisPending),
        ...(this.#state.askFocus && { askFocus: this.#state.askFocus }),
        askDraft: this.#overlayDraft,
        askSelection: Boolean(this.#state.askSelection),
        askAttachments: this.#queue.items,
        analysisAllowed: Boolean(this.#state.analysisAllowed),
        notice:
          this.#state.notice ||
          (live?.notice === 'unreadable'
            ? 'The screenshot was unreadable.'
            : live?.notice === 'incomplete'
              ? 'No complete question was found.'
              : live?.notice === 'busy'
                ? 'The service is busy.'
                : ''),
      })
      .then((shown) => {
        if (!shown && this.#overlay === meeting) void this.#overlayGone();
      })
      .catch(() => {
        if (this.#overlay === meeting) void this.#overlayGone();
      })
      .finally(() => {
        this.#rendering = false;
        if (this.#renderPending) {
          this.#renderPending = false;
          this.#renderOverlay();
        }
      });
  }

  #boundCapture(): boolean {
    const controls = this.#state.controls;
    return Boolean(this.#liveIntent || this.#audioNative || this.#videoNative ||
      controls?.paused?.audio || controls?.paused?.vision ||
      controls?.audio === 'active' || controls?.vision === 'active');
  }

  async #mountOverlay(meeting: MeetingDocument, select = false): Promise<void> {
    if (
      this.#overlayStarting ||
      !this.platform ||
      !this.#client.ready ||
      this.#state.phase !== 'ready' ||
      this.#state.viewerMode === 'manual'
    )
      throw new Error('Overlay unavailable');
    if (this.#liveMeeting && this.#liveMeeting.documentId !== meeting.documentId && this.#boundCapture())
      throw new Error('End capture on the other tab first');
    this.#overlayStarting = true;
    const confirmOverlay = this.platform.confirmOverlay ?? this.confirmMeeting;
    const token = this.#token;
    const current = () => token === this.#token && this.#state.phase === 'ready';
    try {
      if (!(await confirmOverlay?.(meeting)) || !current()) throw new Error('Meeting changed');
      if (this.#overlay?.documentId !== meeting.documentId) {
        if (this.#overlay) await this.#overlayGone();
        const mounted = await this.platform.render(meeting, {
          visible: false,
          session: this.#state.session,
          live: null,
          audio: false,
          vision: false,
          capturing: false,
          notice: '',
          askDraft: this.#overlayDraft,
        });
        if (!mounted || !(await confirmOverlay?.(meeting)) || !current()) {
          await this.platform.render(meeting, null);
          throw new Error('Overlay unavailable');
        }
        this.#overlay = meeting;
        const reply = await this.#client.request({ type: 'live.overlay', ready: true });
        if (!current() || this.#overlay !== meeting || reply.type !== 'live.snapshot')
          throw new Error('Overlay closed');
        // Keep media verification independent of the overlay document.
        const captureDocument = await this.confirmMeeting?.(meeting).catch(() => false);
        if (!current() || this.#overlay !== meeting) throw new Error('Overlay closed');
        if (captureDocument) this.#liveMeeting = meeting;
        this.#storeFeed(reply.live);
        this.#patch({ overlayReady: true, viewerMode: 'live' });
      }
      if (select)
        await this.#client.request({
          type: 'live.controls',
          action: { type: 'view', view: 'overlay' },
        });
    } catch (error) {
      if (current()) await this.#overlayGone();
      throw error;
    } finally {
      this.#overlayStarting = false;
    }
  }

  #removeOverlay(): void {
    const meeting = this.#overlay;
    this.#overlay = null;
    if (meeting) void this.platform?.render(meeting, null).catch(() => {});
  }

  async #overlayGone(): Promise<void> {
    if (!this.#overlay) return;
    this.#removeOverlay();
    this.#patch({
      overlayReady: false,
      viewerMode: this.#companionMode ?? (this.#liveMeeting || this.#state.workspaceReady ? 'live' : undefined),
    });
    if (this.#client.ready)
      await this.#client.request({ type: 'live.overlay', ready: false }).catch(() => {});
  }

  async #openCompanion(): Promise<void> {
    if (!this.platform || this.#companionOpening) return;
    this.#companionOpening = true;
    const token = this.#token;
    try {
      if (this.#state.phase === 'ready' && this.#state.invitationCode) {
        if (!(await this.platform.openCompanion(this.#state.invitationCode, true)))
          throw new Error('Could not open Web Companion');
        return;
      }
      await this.#client.request({
        type: 'live.controls',
        action: { type: 'view', view: 'companion' },
      });
      let code: string | undefined;
      if (!this.#companionMode) {
        const reply = await this.#client
          .request({ type: 'live.handoff' })
          .catch((error: unknown) => {
            if (!this.#state.viewerPaired) throw error;
            return null;
          });
        if (reply?.type === 'live.handoff') code = reply.code;
      }
      if (
        token !== this.#token ||
        this.#state.phase !== 'ready' ||
        !(await this.platform.openCompanion(code))
      )
        throw new Error('Could not open Web Companion');
    } finally {
      this.#companionOpening = false;
    }
  }

  #stopVideo(): void {
    this.#videoEpoch++;
    this.#videoNative = false;
    this.#pendingStream?.getVideoTracks().forEach((track) => track.stop());
    this.#shortcutRequest = null;
    if (this.#state.takingScreenshot) this.#patch({ takingScreenshot: false });
    clearTimeout(this.#videoTimer);
    this.#video.stop();
  }

  async #takeLiveFrame(shortcut: boolean): Promise<void> {
    const meeting = this.#liveMeeting;
    const activation = this.#visionActivation;
    const epoch = this.#videoEpoch;
    if (
      !this.platform ||
      !meeting ||
      !this.#videoNative ||
      !activation ||
      this.#state.controls?.vision !== 'active'
    )
      throw new Error('Enable Vision on the approved meeting tab first.');
    if (shortcut && (this.#shortcutRequest || this.#state.vision === 'processing')) return;
    const request = {};
    if (shortcut) {
      this.#shortcutRequest = request;
      this.#patch({ takingScreenshot: true, notice: '' });
    }
    try {
      const verified = await this.confirmMeeting?.(meeting);
      if (!verified) {
        if (epoch === this.#videoEpoch)
          await this.#pause(
            'Vision paused because access to the approved tab ended.',
            undefined,
            false,
          );
        return;
      }
      const mask = await this.platform.mask(meeting);
      if (epoch !== this.#videoEpoch || activation !== this.#visionActivation) return;
      const frame = await this.#video.frame(mask);
      if (!(await this.confirmMeeting?.(meeting))) {
        if (epoch === this.#videoEpoch)
          await this.#pause(
            'Vision paused because access to the approved tab ended.',
            undefined,
            false,
          );
        return;
      }
      if (
        epoch !== this.#videoEpoch ||
        activation !== this.#visionActivation ||
        (!shortcut && (this.#shortcutRequest || this.#state.vision === 'processing'))
      )
        return;
      await this.#client.request({
        type: 'vision.share',
        activation,
        authorizedUse: true,
        frame,
        purpose: shortcut ? 'shortcut' : 'context',
      });
    } catch (error) {
      if (epoch === this.#videoEpoch && shortcut)
        this.#patch({ notice: 'Could not capture this frame. Check Vision and try again.' });
      if (shortcut) throw error;
    } finally {
      if (this.#shortcutRequest === request) {
        this.#shortcutRequest = null;
        this.#patch({ takingScreenshot: false });
      }
    }
  }

  #sampleVideo(): void {
    const epoch = this.#videoEpoch;
    const next = async () => {
      if (!this.#videoNative || epoch !== this.#videoEpoch) return;
      await this.#takeLiveFrame(false).catch(() => {});
      if (this.#videoNative && epoch === this.#videoEpoch)
        this.#videoTimer = setTimeout(
          () => void next(),
          this.#state.controls?.answerPreferences?.intelligence?.visualSampleMs ?? 1800,
        );
    };
    void next();
  }

  async #prepareLive(command: Extract<WorkerCommand, { type: 'prepare-live' }>): Promise<void> {
    const epoch = this.#epoch;
    if (
      !this.mediaEnabled ||
      !this.platform ||
      this.#liveIntent ||
      !this.#client.ready ||
      this.#state.phase !== 'ready' ||
      this.#state.viewerMode !== 'live' ||
      !(await this.confirmMeeting?.(command.meeting)) ||
      epoch !== this.#epoch ||
      this.#liveIntent
    )
      throw new Error('Capture unavailable');
    const { meeting, input } = command;
    if (command.session !== undefined && command.session !== this.#state.session)
      throw new Error('The session changed. Review authorization again.');
    if (command.reuseAuthorization && !hasLiveGrant(this.#state, meeting, input))
      throw new Error('Capture authorization changed. Review permissions and try again.');
    if (this.#liveMeeting && this.#liveMeeting.documentId !== meeting.documentId && this.#boundCapture())
      throw new Error('End capture on the other tab first');
    const current = this.#state.controls?.[input];
    if (current !== 'authorization')
      await this.#client.request({ type: 'live.controls', action: { type: input, enabled: true } });
    const controls = this.#state.controls;
    if (epoch !== this.#epoch || this.#liveIntent || controls?.[input] !== 'authorization')
      throw new Error('Capture request changed');
    const previous = { audio: this.#audioNative, vision: this.#videoNative };
    this.#liveMeeting = meeting;
    this.#patch({ liveGrants: { ...this.#state.liveGrants, [input]: meeting } });
    this.#liveIntent = {
      id: command.intentId,
      input,
      controls,
      previous,
      inputs: {
        audio: input === 'audio' || previous.audio,
        vision: input === 'vision' || previous.vision,
      },
    };
    // Chrome permits one tab stream. Keep the logical session and the caption
    // observer running while replacing the underlying stream to add a track.
    if (previous.audio) {
      this.#audio.stop();
      this.#audioNative = false;
    }
    if (previous.vision) this.#stopVideo();
  }

  async #failLive(intentId: string): Promise<void> {
    const intent = this.#liveIntent;
    if (intent?.id !== intentId) return;
    this.#liveIntent = null;
    const token = this.#token;
    const current = () => token === this.#token && this.#state.phase === 'ready';
    if (!this.#client.ready || !current()) return;
    if (
      !this.#audioNative &&
      (intent.previous.audio || intent.input === 'audio') &&
      this.#state.source !== 'captions' &&
      (this.#state.capture === 'active' || this.#state.controls?.audio === 'authorization')
    )
      await this.#pause('Audio capture is unavailable.', undefined, true);
    if (!current()) return;
    if (
      !this.#videoNative &&
      (intent.previous.vision || intent.input === 'vision') &&
      this.#visionActivation
    ) {
      this.#visionActivation = null;
      await this.#client.request({ type: 'vision.set', activation: null }).catch(() => {
        if (current()) this.#lost();
      });
      if (!current()) return;
      this.#patch({ vision: 'off' });
    }
    for (const input of ['audio', 'vision'] as const) {
      if (!current()) return;
      if (
        (input === intent.input || intent.previous[input]) &&
        !(input === 'audio' ? this.#audioNative : this.#videoNative)
      ) {
        await this.#client
          .request({
            type: 'live.input-failed',
            input,
            revision: intent.controls.revision,
          })
          .catch(() => {});
      }
    }
  }

  async #startLive(command: Extract<WorkerCommand, { type: 'start-live' }>): Promise<void> {
    const intent = this.#liveIntent;
    const meeting = this.#liveMeeting;
    if (
      !intent ||
      intent.id !== command.intentId ||
      meeting?.documentId !== command.meeting.documentId
    )
      throw new Error('Capture cancelled');
    const current = () =>
      this.#liveIntent === intent &&
      this.#client.ready &&
      this.#state.phase === 'ready' &&
      this.#liveMeeting === meeting;
    const authorized = () => current() && this.#state.controls?.[intent.input] === 'authorization';
    if (!authorized()) throw new Error('Capture request changed');
    const audio =
      intent.inputs.audio && (intent.input === 'audio' || this.#state.controls?.audio === 'active');
    const vision =
      intent.inputs.vision &&
      (intent.input === 'vision' || this.#state.controls?.vision === 'active');
    const stream = await openTabStream(
      command.streamId,
      audio && vision ? 'both' : audio ? 'audio' : 'video',
    );
    if (!authorized()) {
      stopStream(stream);
      throw new Error('Capture cancelled');
    }
    this.#pendingStream = stream;
    let requestedInputError: unknown;
    try {
      if (!(await this.confirmMeeting?.(meeting)) || !authorized())
        throw new Error('Meeting changed');
      if (this.#state.controls?.audio === 'off')
        stream.getAudioTracks().forEach((track) => track.stop());
      if (this.#state.controls?.vision === 'off')
        stream.getVideoTracks().forEach((track) => track.stop());
      if (audio && (intent.input === 'audio' || this.#state.controls?.audio === 'active')) {
        const capture = new MediaStream(stream.getAudioTracks());
        try {
          if (!intent.previous.audio) {
            this.#nextAudioSequence = 0;
            this.#meeting = meeting;
            this.#intentId = intent.id;
            this.#patch({ tabId: meeting.tabId });
            const withCaptions = Boolean(meetingPlatform(meeting.url));
            await this.#activate(
              meeting.tabId,
              intent.id,
              'tab_audio',
              withCaptions,
              intent.controls.revision,
            );
            if (withCaptions) this.#startCaptions(meeting);
          }
          const epoch = this.#epoch;
          const activation = this.#speechActivation;
          if (!activation || this.#state.controls?.audio === 'off')
            throw new Error('Audio cancelled');
          const sequenceBase = this.#nextAudioSequence;
          await this.#audio.start(
            capture,
            async (chunk) => {
              await this.#checkMediaDocument(epoch);
              const sequence = sequenceBase + chunk.sequence;
              this.#nextAudioSequence = sequence + 2;
              await this.#submit(
                { type: 'input.audio', chunk: { ...chunk, sequence }, activation },
                epoch,
              );
            },
            (error) => {
              if (epoch !== this.#epoch) return;
              this.#audioNative = false;
              if (error === undefined)
                void this.#pause(
                  'Capture paused because Chrome ended tab access.',
                  undefined,
                  false,
                );
              else void this.#audioFailed(error);
            },
            (levels) => {
              const now = Date.now();
              if (epoch !== this.#epoch || now - this.#publishedActivity < 250) return;
              this.#publishedActivity = now;
              this.#patch({
                audioLevels: levels,
                ...(levels.some((level) => level > 0) && { activityAt: now }),
              });
            },
          );
          this.#checkCaptureEpoch(epoch);
          this.#audioNative = true;
          this.#inputReady(epoch);
          if (!intent.previous.audio)
            await this.#client.request({ type: 'live.input-ready', input: 'audio', activation });
        } catch (error) {
          stopStream(capture);
          if (!current()) throw error;
          this.#audio.stop();
          this.#audioNative = false;
          if (!(await this.#fallbackCaptions(meeting).catch(() => false))) {
            if (intent.input === 'audio') requestedInputError = error;
            else await this.#audioFailed(error);
          }
        }
      } else for (const track of stream.getAudioTracks()) track.stop();
      if (!current()) throw new Error('Capture cancelled');
      if (vision && (intent.input === 'vision' || this.#state.controls?.vision === 'active')) {
        const capture = new MediaStream(stream.getVideoTracks());
        try {
          if (!this.#visionActivation) await this.#enableLiveVision(intent.controls.revision);
          const activation = this.#visionActivation;
          if (!activation || this.#state.controls?.vision === 'off')
            throw new Error('Vision cancelled');
          if ((await this.#indicator) === false) throw new Error('Capture indicator unavailable');
          if (!current() || this.#visionActivation !== activation)
            throw new Error('Vision cancelled');
          await this.#video.start(capture, () => {
            if (this.#visionActivation === activation)
              void this.#pause('Capture paused because Chrome ended tab access.', undefined, false);
          });
          if (this.#visionActivation !== activation) throw new Error('Vision cancelled');
          this.#videoNative = true;
          if (!intent.previous.vision)
            await this.#client.request({ type: 'live.input-ready', input: 'vision', activation });
          if (current()) this.#sampleVideo();
        } catch (error) {
          stopStream(capture);
          if (!current()) throw error;
          this.#stopVideo();
          if (intent.input === 'vision') throw error;
          await this.#visionFailed();
        }
      } else for (const track of stream.getVideoTracks()) track.stop();
      if (requestedInputError) throw requestedInputError;
      if (!current()) throw new Error('Capture cancelled');
      this.#liveIntent = null;
      if (this.#audioNative || this.#videoNative) {
        const otherInput = intent.input === 'audio' ? 'vision' : 'audio';
        this.#patch({
          notice: '',
          ...(this.#state.controls?.[otherInput] !== 'unavailable' && {
            providerIssue: undefined,
          }),
        });
      }
    } catch (error) {
      if (!current()) {
        stopStream(stream);
        throw error;
      }
      for (const track of stream.getTracks()) {
        if (!(track.kind === 'audio' ? this.#audioNative : this.#videoNative)) track.stop();
      }
      if (error instanceof RealtimeRequestError && error.providerIssue)
        this.#patch({
          providerIssue: error.providerIssue,
          notice: providerIssueMessage[error.providerIssue],
        });
      throw error;
    } finally {
      if (this.#pendingStream === stream) this.#pendingStream = undefined;
    }
  }

  async #enableLiveVision(authorizationRevision: number): Promise<void> {
    const activation = crypto.randomUUID();
    this.#visionActivation = activation;
    this.#publish();
    try {
      await this.#client.request({ type: 'vision.set', activation, authorizationRevision });
    } catch (error) {
      if (this.#visionActivation === activation) this.#visionActivation = null;
      this.#publish();
      throw error;
    }
  }

  #nextAudioSequence = 0;
  async #fallbackCaptions(meeting: MeetingDocument): Promise<boolean> {
    const token = this.#token;
    const current = () =>
      token === this.#token && this.#state.phase === 'ready' && this.#liveMeeting === meeting;
    if (
      !meetingPlatform(meeting.url) ||
      !this.#client.ready ||
      !['authorization', 'active'].includes(this.#state.controls?.audio ?? '') ||
      !(await this.confirmMeeting?.(meeting)) ||
      !current()
    )
      return false;
    await this.#pause(undefined, true, true);
    if (!current() || !['authorization', 'active'].includes(this.#state.controls?.audio ?? ''))
      return false;
    const activation = crypto.randomUUID();
    this.#nextAudioSequence = 0;
    this.#meeting = meeting;
    this.#intentId = activation;
    this.#patch({ tabId: meeting.tabId });
    const epoch = await this.#activate(
      meeting.tabId,
      activation,
      'captions',
      false,
      this.#state.controls?.revision,
    );
    await this.#checkMediaDocument(epoch);
    this.#startCaptions(meeting);
    this.#inputReady(epoch);
    if (this.#state.controls?.audio === 'authorization')
      await this.#client.request({ type: 'live.input-ready', input: 'audio', activation });
    if (!current()) return false;
    this.#patch({ notice: 'Tab audio is unavailable. Using visible captions.' });
    return true;
  }

  async #audioFailed(error: unknown): Promise<void> {
    const meeting = this.#liveMeeting;
    const token = this.#token;
    if (meeting && (await this.#fallbackCaptions(meeting).catch(() => false))) return;
    if (token !== this.#token || this.#state.phase !== 'ready') return;
    const revision = this.#state.controls?.revision;
    await this.#pause(captureFailure(error));
    if (token === this.#token && this.#state.phase === 'ready' && revision !== undefined)
      await this.#client
        .request({ type: 'live.input-failed', input: 'audio', revision })
        .catch(() => {});
  }

  async #visionFailed(): Promise<void> {
    const token = this.#token;
    const revision = this.#state.controls?.revision;
    this.#stopVideo();
    await this.execute({ type: 'vision', enabled: false }).catch(() => {});
    if (token === this.#token && this.#state.phase === 'ready' && revision !== undefined)
      await this.#client
        .request({ type: 'live.input-failed', input: 'vision', revision })
        .catch(() => {});
  }

  async attachmentPreview(id: string) {
    const frame = await this.#queue.frame(id);
    return frame ? { id, url: `data:${frame.mimeType};base64,${frame.data}` } : undefined;
  }

  #settleAttachments() {
    const batch = this.#attachmentResult;
    if (!batch) return;
    const card = this.#feed?.cards.find(({ id }) => id === batch.cardId);
    if (!card || card.status === 'streaming') return;
    this.#attachmentResult = null;
    if (card.status === 'completed') {
      this.#queue.remove(batch.ids);
      if (batch.selection !== undefined && this.#state.askSelection === batch.selection)
        this.#patch({ askSelection: undefined });
      if (batch.overlay && this.#overlayDraft === batch.draft) this.#overlayDraft = '';
      if (!batch.overlay && batch.draft !== undefined && this.#state.askDraft === batch.draft)
        this.#patch({ askDraft: undefined });
    }
  }

  #checkAnalysis(session = this.#state.session) {
    if (
      !this.mediaEnabled ||
      !session ||
      this.#state.session !== session ||
      this.#state.phase !== 'ready'
    )
      throw new Error('Create or reconnect to a session first.');
    if (!this.#state.analysisAllowed)
      throw new Error('Allow on-demand analysis in the extension popup.');
    if (this.#state.controls?.paused) throw new Error('Resume the session before analyzing input.');
    if (this.status.analysisPending) throw new Error('Wait for the current analysis to finish.');
  }

  async #analyze(input: AnalysisInput, session: string) {
    this.#checkAnalysis(session);
    const parsed = analysisInputSchema.safeParse(input);
    if (!parsed.success)
      throw new Error('The selected input is empty or exceeds the allowed size.');
    const operation = {};
    this.#analysisOperation = operation;
    this.#patch({ notice: '' });
    try {
      const reply = await this.#client.request({
        type: 'input.analyze',
        input: parsed.data,
        authorizedUse: true,
      });
      return reply.type === 'ack' ? reply.analysisId : undefined;
    } catch (error) {
      if (error instanceof RealtimeRequestError && error.providerIssue) throw error;
      switch (error instanceof Error ? error.message : '') {
        case 'RATE_LIMITED':
          throw new Error('Analysis limit reached. Wait briefly and try again.');
        case 'USAGE_LIMIT':
          throw new Error(askFailure('USAGE_LIMIT'));
        case 'BACKPRESSURE':
          throw new Error('The backend is busy. Wait for the current analysis to finish.');
        case 'INVALID_STATE':
          throw new Error('Resume or reopen the session before analyzing input.');
        case 'INVALID_MESSAGE':
        case 'PAYLOAD_TOO_LARGE':
          throw new Error('The backend could not validate this input. Try a smaller capture.');
        default:
          throw new Error('Could not submit the analysis. Check the backend and try again.');
      }
    } finally {
      if (this.#analysisOperation === operation) {
        this.#analysisOperation = null;
        this.#publish();
      }
    }
  }

  async ask(
    action: AskAction,
    meeting?: MeetingDocument,
    expectedSession?: string,
    requirePopupAuthorization = false,
  ) {
    if (
      meeting &&
      (this.#overlay?.documentId !== meeting.documentId ||
        this.#overlay.tabId !== meeting.tabId ||
        this.#overlay.url !== meeting.url)
    )
      throw new Error('The approved overlay is unavailable.');
    const session = this.#state.session;
    if (this.#state.phase !== 'ready' || !session)
      throw new Error('Create or reconnect to a session first.');
    if (expectedSession !== undefined && expectedSession !== session)
      throw new Error('The session changed. Review your draft and try again.');
    if (action.type !== 'stop' && this.#state.controls?.paused)
      throw new Error('Resume the session first.');
    if (requirePopupAuthorization && action.type !== 'stop' && !this.#state.popupAskAuthorized)
      throw new Error('Authorize Ask AI for this session first.');
    let ids: string[] = [];
    const selection = this.#state.askSelection;
    const submittedDraft = meeting ? this.#overlayDraft : this.#state.askDraft;
    if (action.type === 'submit') {
      ids = this.#queue.items.map(({ id }) => id);
      if ((ids.length || selection) && !this.#state.analysisAllowed)
        throw new Error('Review on-demand input authorization before sending captured material.');
      if (action.input.images.length + ids.length > maxAttachments)
        throw new Error('Attach up to three images, including captured screenshots.');
      const queued = [];
      for (const id of ids) {
        const frame = await this.#queue.frame(id);
        if (!frame)
          throw new Error('A screenshot expired. Review your attachments before sending.');
        queued.push(frame);
      }
      action = {
        ...action,
        input: {
          ...action.input,
          images: [...queued, ...action.input.images],
          ...(selection && { selection }),
        },
      };
    }
    // Attachment decoding is asynchronous. Recheck the grant and exact queued material after it.
    if (
      action.type === 'submit' &&
      (ids.length || selection) &&
      (!this.#state.analysisAllowed ||
        ids.some((id) => !this.#queue.items.some((item) => item.id === id)) ||
        this.#state.askSelection !== selection)
    )
      throw new Error(
        'Captured material changed or authorization was revoked. Review attachments before sending.',
      );
    const parsed = askActionSchema.safeParse(action);
    if (!parsed.success) throw new Error('Check the question and attachments before sending.');
    if (
      this.#state.phase !== 'ready' ||
      this.#state.session !== session ||
      (action.type !== 'stop' && this.#state.controls?.paused) ||
      (requirePopupAuthorization && action.type !== 'stop' && !this.#state.popupAskAuthorized) ||
      (meeting &&
        (this.#overlay?.documentId !== meeting.documentId ||
          this.#overlay.tabId !== meeting.tabId ||
          this.#overlay.url !== meeting.url ||
          this.#state.controls?.view !== 'overlay'))
    )
      throw new Error('The session changed. Review your draft and try again.');
    const reply = await this.#client
      .request({ type: 'ask.action', action: parsed.data })
      .catch((error: unknown) => {
        if (error instanceof RealtimeRequestError && error.providerIssue) throw error;
        throw new Error(
          error instanceof Error && error.message === 'Message too large'
            ? askFailure('PAYLOAD_TOO_LARGE')
            : askFailure(error instanceof Error ? error.message : ''),
        );
      });
    if (this.#state.session !== session || this.#state.phase !== 'ready')
      throw new Error('The session changed. Review your draft and try again.');
    if (reply.type === 'ask.transcript') return { transcript: reply.text };
    if (reply.type === 'ack' && reply.analysisId) {
      if (action.type === 'submit') {
        this.#attachmentResult = {
          cardId: reply.analysisId,
          ids,
          selection,
          draft: submittedDraft,
          overlay: Boolean(meeting),
        };
        this.#settleAttachments();
      }
      return { analysisId: reply.analysisId };
    }
    return {};
  }

  async askShortcut(operation: 'generate' | 'stop' | 'regenerate', session: string) {
    const check = () => {
      if (!session || this.#state.session !== session || this.#state.phase !== 'ready')
        throw new Error('The session changed. Try the shortcut again.');
    };
    check();
    if (operation === 'generate')
      return this.ask({ type: 'generate', authorizedUse: true }, undefined, session);
    if (!this.#feed || this.#missingFeedRevision > this.#feed.revision) {
      await this.#refreshFeed();
      check();
      if (!this.#feed || this.#missingFeedRevision > this.#feed.revision)
        throw new Error('Could not synchronize answers. Try the shortcut again.');
    }
    const card = this.#feed?.cards.find(
      ({ status }) => status === (operation === 'stop' ? 'streaming' : 'completed'),
    );
    if (!card)
      throw new Error(
        operation === 'stop' ? 'No answer is generating.' : 'No completed answer is available.',
      );
    return this.ask(
      operation === 'stop'
        ? { type: 'stop', answerId: card.id }
        : { type: 'refine', operation: 'regenerate', answerId: card.id, authorizedUse: true },
      undefined,
      session,
    );
  }

  async execute(command: WorkerCommand): Promise<SessionStatus> {
    if (command.type === 'status') return this.status;
    if (command.type === 'feed') {
      await this.#refreshFeed();
      return this.status;
    }
    if (command.type === 'validate') {
      await this.#validate();
      return this.status;
    }
    if (command.type === 'end') {
      await this.#end();
      return this.status;
    }
    if (this.#ending) throw new Error('Session is ending');

    switch (command.type) {
      case 'knowledge-profile':
        await this.#selectKnowledge(command);
        return this.status;
      case 'ask':
      case 'ask-shortcut':
        return this.status;
      case 'dismiss-question': {
        if (
          this.#state.phase !== 'ready' ||
          command.session !== this.#state.session ||
          this.#state.controls?.paused
        )
          throw new Error('The session changed or is paused.');
        if (this.#feed?.conversation?.candidate?.id !== command.candidateId)
          throw new Error('The detected question changed. Review the current question.');
        await this.#client
          .request({ type: 'live.dismiss', candidateId: command.candidateId })
          .catch((error: unknown) => {
            throw new Error(askFailure(error instanceof Error ? error.message : ''));
          });
        return this.status;
      }
      case 'forget-live-authorization': {
        if (this.#state.phase !== 'ready' || command.session !== this.#state.session)
          throw new Error('The session changed. Review permissions again.');
        const grants = { ...this.#state.liveGrants };
        if (command.input) delete grants[command.input];
        this.#patch({ liveGrants: command.input ? grants : {} });
        return this.status;
      }
      case 'allow-popup-ask':
        if (
          this.#state.phase !== 'ready' ||
          !command.session ||
          command.session !== this.#state.session ||
          typeof command.authorized !== 'boolean'
        )
          throw new Error('Create or reconnect to the current session first.');
        if (command.authorized && this.#state.controls?.paused)
          throw new Error('Resume the session before authorizing Ask AI.');
        this.#patch({ popupAskAuthorized: command.authorized });
        return this.status;
      case 'ask-draft':
        if (
          this.#state.phase === 'ready' &&
          command.session === this.#state.session &&
          typeof command.draft === 'string' &&
          command.draft.length <= maxAskText
        )
          this.#patch({ askDraft: command.draft });
        return this.status;
      case 'ask-focus':
        this.#patch({ askFocus: (this.#state.askFocus ?? 0) + 1 });
        this.#renderOverlay();
        return this.status;
      case 'clear-selection':
        this.#patch({ askSelection: undefined });
        this.#renderOverlay();
        return this.status;
      case 'allow-analysis':
        if (
          !this.mediaEnabled ||
          this.#state.phase !== 'ready' ||
          (command.session !== undefined && command.session !== this.#state.session)
        )
          throw new Error('Create or reconnect to the current session first.');
        if (!command.authorized) {
          // Revoke before the queue callback publishes its next snapshot.
          this.#patch({ analysisAllowed: false, askSelection: undefined, notice: '' });
          this.#queue.remove();
        } else {
          if (this.#state.controls?.paused)
            throw new Error('Resume the session before authorizing analysis.');
          this.#patch({ analysisAllowed: true, notice: '' });
        }
        return this.status;
      case 'resume-prompt':
        this.#patch({ resumePrompt: command.visible && Boolean(this.#state.controls?.paused) });
        return this.status;
      case 'analysis-notice':
        this.#patch({ notice: command.message });
        return this.status;
      case 'analysis-image':
        this.#checkAnalysis(command.session);
        if (command.thumbnail) {
          this.#queue.add(command.frame, command.thumbnail);
          this.#patch({ notice: 'Screenshot added.' });
        } else
          await this.#analyze({ kind: 'screenshots', images: [command.frame] }, command.session);
        return this.status;
      case 'analysis-selection':
        if (command.attachment) {
          this.#checkAnalysis(command.session);
          this.#patch({ askSelection: command.text, notice: 'Selected text attached.' });
          this.#renderOverlay();
          return this.status;
        }
        await this.#analyze({ kind: 'selection', text: command.text }, command.session);
        return this.status;
      case 'attachment-preview':
        return this.status;
      case 'attachment-remove':
        if (this.#analysisOperation) throw new Error('Wait for the current upload to finish.');
        this.#queue.remove(command.id ? [command.id] : undefined);
        return this.status;
      case 'attachment-submit': {
        this.#checkAnalysis();
        const session = this.#state.session!;
        const ids = this.#queue.items.map(({ id }) => id);
        const images = await Promise.all(
          ids.map(async (id) => {
            const image = await this.#queue.frame(id);
            if (!image) throw new Error('An attachment expired. Review and submit again.');
            return image;
          }),
        );
        if (ids.some((id) => !this.#queue.items.some((item) => item.id === id)))
          throw new Error('An attachment expired. Review and submit again.');
        const cardId = await this.#analyze(
          {
            kind: 'screenshots',
            images,
            ...(command.instruction?.trim() && { instruction: command.instruction }),
          },
          session,
        );
        if (cardId && this.#state.session === session) {
          this.#attachmentResult = { cardId, ids };
          this.#settleAttachments();
        }
        return this.status;
      }
      case 'toggle-overlay':
        if (
          this.#overlay?.documentId === command.meeting.documentId &&
          this.#state.controls?.view === 'overlay'
        )
          await this.#overlayGone();
        else await this.#mountOverlay(command.meeting, true);
        return this.status;
      case 'overlay-action':
        if (
          command.session !== this.#state.session ||
          this.#overlay?.documentId !== command.meeting.documentId ||
          this.#overlay.tabId !== command.meeting.tabId ||
          this.#overlay.url !== command.meeting.url ||
          (command.action !== 'close' &&
            (this.#state.phase !== 'ready' ||
              this.#ending ||
              this.#state.controls?.view !== 'overlay'))
        )
          throw new Error('Overlay unavailable');
        if (command.action === 'close') await this.#overlayGone();
        else if (command.action === 'open-popup' || command.action === 'save-geometry') {
          // The background performs this action only after the document-bound check.
          if (this.#state.phase !== 'ready' || !this.#client.ready || this.#ending)
            throw new Error('Session unavailable');
        } else if (command.action === 'end-session') await this.#end();
        else if (command.action === 'capture') await this.#takeLiveFrame(true);
        else if (command.action === 'clear-selection')
          await this.execute({ type: 'clear-selection' });
        else if (command.action.type === 'ask-draft') {
          if (this.#state.phase === 'ready' && command.action.draft.length <= maxAskText)
            this.#overlayDraft = command.action.draft;
        } else if (command.action.type === 'remove-ask-attachment') {
          await this.execute({ type: 'attachment-remove', id: command.action.id });
        } else if (
          command.action.type === 'resume' &&
          (this.#state.controls?.paused?.audio || this.#state.controls?.paused?.vision)
        ) {
          // Renewed native capture must be authorized in the extension popup.
          await this.execute({ type: 'resume-prompt', visible: true });
        } else await this.execute({ type: 'control', action: command.action });
        return this.status;
      case 'control': {
        const token = this.#token;
        if (command.action.type === 'pause') {
          this.#stopLocal();
          this.#stopVideo();
          this.#liveIntent = null;
          this.#visionActivation = null;
          this.#imageMeeting = null;
          this.#patch({ vision: 'off' });
        }
        try {
          await this.#client.request({ type: 'live.controls', action: command.action });
        } catch (error) {
          if (command.action.type === 'pause' && this.#token === token) this.#lost();
          throw error;
        }
        return this.status;
      }
      case 'open-workspace': {
        if (this.#state.phase !== 'ready' || !this.#client.ready || this.#state.viewerMode === 'manual')
          throw new Error('Workspace unavailable');
        const token = this.#token;
        const reply = await this.#client.request({ type: 'live.workspace' });
        if (token !== this.#token || this.#state.phase !== 'ready' || reply.type !== 'live.snapshot')
          throw new Error('The session changed. Open the workspace again.');
        this.#storeFeed(reply.live);
        this.#patch({ workspaceReady: true, viewerMode: 'live' });
        return this.status;
      }
      case 'open-companion':
        await this.#openCompanion();
        return this.status;
      case 'hide-overlay':
        await this.#overlayGone();
        return this.status;
      case 'overlay-ready':
        await this.#mountOverlay(command.meeting, command.select);
        return this.status;
      case 'refresh-overlay':
        this.#renderOverlay();
        return this.status;
      case 'capture-answer':
        await this.#takeLiveFrame(true);
        return this.status;
      case 'prepare-live':
        await this.#prepareLive(command);
        return this.status;
      case 'start-live':
        await this.#startLive(command);
        return this.status;
      case 'cancel-live':
        await this.#failLive(command.intentId);
        return this.status;
    }
    if (
      command.type === 'vision' ||
      command.type === 'submit-image' ||
      command.type === 'profile'
    ) {
      if (
        !this.mediaEnabled ||
        this.#state.viewerMode !== 'live' ||
        this.#state.phase !== 'ready' ||
        !this.#client.ready ||
        this.#ending
      )
        throw new Error('Connect the companion first');
      if (command.type === 'profile') {
        if (
          command.text !== null &&
          (typeof command.text !== 'string' || !command.text.trim() || command.text.length > 4000)
        )
          throw new Error('Profile text is invalid');
        const token = this.#token;
        await this.#client.request({ type: 'profile.set', text: command.text });
        if (this.#token === token && this.#state.viewerMode === 'live')
          this.#patch({ profileAttached: command.text !== null });
      } else if (command.type === 'vision') {
        if (this.#visionOperation) throw new Error('Vision is busy');
        if (command.enabled === Boolean(this.#visionActivation)) return this.status;
        this.#visionOperation = true;
        const activation = command.enabled ? crypto.randomUUID() : null;
        this.#visionActivation = activation;
        try {
          await this.#client.request({ type: 'vision.set', activation });
          if (activation && this.#visionActivation === activation)
            this.#patch({ notice: '', providerIssue: undefined });
          if (!activation) {
            this.#imageMeeting = null;
            this.#patch({ vision: 'off' });
          }
        } catch (error) {
          if (this.#visionActivation === activation) this.#visionActivation = null;
          this.#imageMeeting = null;
          this.#patch({ vision: 'off' });
          const rejected =
            error instanceof Error &&
            [
              'PROVIDER_UNAVAILABLE',
              'INVALID_STATE',
              'RATE_LIMITED',
              'FORBIDDEN',
              'BACKPRESSURE',
            ].includes(error.message);
          if (!command.enabled || !rejected) {
            // A lost acknowledgement leaves the server grant unconfirmed.
            this.#client.close();
            this.#lost();
          }
          if (error instanceof RealtimeRequestError && error.providerIssue) {
            this.#patch({
              providerIssue: error.providerIssue,
              notice: providerIssueMessage[error.providerIssue],
            });
            throw error;
          }
          throw new Error(
            error instanceof Error && error.message === 'BACKPRESSURE'
              ? 'Vision is busy. Wait briefly and try again.'
              : 'Vision could not start. Check the session connection and try again.',
          );
        } finally {
          this.#visionOperation = false;
        }
      } else {
        if (
          !this.#visionActivation ||
          this.#visionActivation !== command.activation ||
          this.#state.vision !== 'ready' ||
          !this.confirmMeeting ||
          !(await this.confirmMeeting(command.meeting)) ||
          this.#visionActivation !== command.activation ||
          this.#ending
        )
          throw new Error('Enable Vision first');
        this.#imageMeeting = command.meeting;
        try {
          await this.#client.request({
            type: 'vision.share',
            activation: this.#visionActivation,
            authorizedUse: true,
            frame: command.frame,
          });
        } catch (error) {
          if (error instanceof RealtimeRequestError && error.providerIssue) throw error;
          const code = error instanceof Error ? error.message : '';
          throw new Error(
            code === 'BACKPRESSURE' || code === 'RATE_LIMITED'
              ? 'Vision is busy. Wait briefly and share the image again.'
              : 'Vision could not accept the screenshot. Check the tab and try again.',
          );
        }
      }
      return this.status;
    }
    if (command.type === 'tab-gone') {
      const grants = { ...this.#state.liveGrants };
      let changed = false;
      for (const input of ['audio', 'vision'] as const) {
        if (grants[input]?.tabId === command.tabId) {
          delete grants[input];
          changed = true;
        }
      }
      if (changed) this.#patch({ liveGrants: grants });
      if (this.#liveMeeting?.tabId === command.tabId) {
        this.#liveMeeting = null;
        this.#meeting = null;
        this.#patch({ tabId: null });
        await this.#overlayGone();
        await this.#pause('Capture paused because the approved tab changed.', undefined, false);
        return this.status;
      }
      const stopping: Promise<unknown>[] = [];
      if (this.#overlay?.tabId === command.tabId) stopping.push(this.#overlayGone());
      if (this.#imageMeeting?.tabId === command.tabId && this.#visionActivation) {
        this.#imageMeeting = null;
        stopping.push(this.execute({ type: 'vision', enabled: false }));
      }
      if (this.#state.tabId === command.tabId) {
        if (this.#state.viewerMode === 'live')
          stopping.push(this.#pause('Speech stopped because the tab changed.'));
        else stopping.push(this.#end());
      }
      await Promise.all(stopping);
      return this.status;
    }
    if (command.type === 'pause') {
      await this.#pause(
        undefined,
        command.sourceChange,
        Boolean(command.speechOnly || command.sourceChange),
      );
      return this.status;
    }
    if (this.#busy) throw new Error('Another operation is running');
    if (command.type === 'prepare-capture') {
      if (
        !this.#state.viewerMode ||
        !this.#state.mediaEnabled ||
        this.#state.phase !== 'ready' ||
        this.#state.capture === 'active' ||
        !this.#client.ready
      )
        throw new Error('Capture unavailable');
      if (this.#meeting && !this.#sameMeeting(command)) throw new Error('Meeting changed');
      this.#meeting = { tabId: command.tabId, url: command.url, documentId: command.documentId };
      this.#patch({ tabId: command.tabId });
      this.#intentId = command.intentId;
      return this.status;
    }
    const operation = {};
    this.#busy = operation;
    try {
      switch (command.type) {
        case 'start-captions': {
          const epoch = await this.#activate(command.tabId, command.intentId, 'captions');
          try {
            await this.#checkMediaDocument(epoch);
            if (!this.#meeting) throw new Error('Meeting unavailable');
            this.#startCaptions(this.#meeting);
            this.#inputReady(epoch);
          } catch (error) {
            if (epoch === this.#epoch) await this.#pause(captureFailure(error));
            throw error;
          }
          break;
        }
        case 'create':
          await this.#create(command.knowledge, command.archiveCredential);
          break;
        case 'renew':
          await this.#renew();
          break;
        case 'start': {
          const epoch = await this.#activate(command.tabId, command.intentId, 'tab_audio');
          try {
            await this.#checkMediaDocument(epoch);
            await this.#audio.start(
              command.streamId,
              async (chunk) => {
                if (chunk.sequence === 0) await this.#checkMediaDocument(epoch);
                await this.#submit(
                  {
                    type: 'input.audio',
                    chunk,
                    ...(this.#speechActivation && { activation: this.#speechActivation }),
                  },
                  epoch,
                );
              },
              (error) => {
                if (epoch === this.#epoch) void this.#pause(captureFailure(error));
              },
              (levels) => {
                const now = Date.now();
                if (epoch === this.#epoch && now - this.#publishedActivity >= 250) {
                  this.#publishedActivity = now;
                  this.#patch({
                    audioLevels: levels,
                    ...(levels.some((level) => level > 0) && { activityAt: now }),
                  });
                }
              },
            );
            this.#inputReady(epoch);
          } catch (error) {
            if (epoch === this.#epoch) await this.#pause(captureFailure(error));
            throw new Error('Audio unavailable');
          }
          break;
        }
        case 'frame':
        case 'caption': {
          const epoch = await this.#activate(
            command.tabId,
            command.intentId,
            command.type === 'frame' ? 'frame' : 'selection',
          );
          this.#checkCaptureEpoch(epoch);
          const controller = new AbortController();
          this.#operation = controller;
          let notice: string | undefined;
          try {
            if (command.type === 'frame') {
              await this.#checkMediaDocument(epoch);
              const frame = await captureFrame(command.streamId, controller.signal);
              await this.#checkMediaDocument(epoch);
              await this.#submit({ type: 'input.frame', frame }, epoch);
            } else {
              const text = normalizeCaption(command.text);
              if (!text) throw new Error('No selected caption');
              await this.#submit(
                { type: 'input.caption', utteranceId: crypto.randomUUID(), text, final: true },
                epoch,
              );
            }
          } catch (error) {
            notice = captureFailure(error);
            throw error;
          } finally {
            if (epoch === this.#epoch) await this.#pause(notice);
          }
          break;
        }
      }
      return this.status;
    } finally {
      if (this.#busy === operation) this.#busy = null;
    }
  }
  dispose(): void {
    this.#reset();
  }
}
