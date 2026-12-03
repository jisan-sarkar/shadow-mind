import { LIMITS, needsProviderSettings, providerIssueMessage } from '@shadow-mind/shared';
import type { CaptureSource, ServerEvent } from '@shadow-mind/shared';
import { createSession } from '../lib/api';
import { RealtimeClient } from '../lib/websocket';
import { RealtimeRequestError } from '../lib/realtime-error';
import { CaptureManager } from '../capture/capture-manager';
import { captureFrame } from '../capture/frame-capture';
import { normalizeCaption } from '../captions/caption-adapter';
import { CaptionUpdates } from '../captions/visible-captions';
import type { CaptionLine } from '../captions/visible-captions';
import { initialStatus, mayCapture } from './session-state';
import type { SessionStatus } from './session-state';
import type { MeetingDocument, WorkerCommand } from '../lib/messaging';

const audioBackpressureNotice =
  'The server skipped an audio segment because transcription was busy.';

function captureFailure(error: unknown): string {
  if (error instanceof RealtimeRequestError && error.providerIssue)
    return providerIssueMessage[error.providerIssue];
  switch (error instanceof Error ? error.message : '') {
    case 'RATE_LIMITED':
      return 'Capture stopped because a request limit was reached.';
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
  #client = new RealtimeClient(
    (event) => this.#receive(event),
    () => this.#lost(),
  );
  #operation: AbortController | null = null;
  #expiry: ReturnType<typeof setTimeout> | undefined;
  #epoch = 0;
  #busy = false;
  #ending = false;
  #publishedActivity = 0;
  #intentId: string | null = null;
  #speechActivation: string | undefined;
  #imageMeeting: MeetingDocument | null = null;
  #visionActivation: string | null = null;
  #visionOperation = false;
  #captionTimer: ReturnType<typeof setTimeout> | undefined;
  #captionController: AbortController | null = null;
  #reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  #reconnectAttempts = 0;
  #indicator: Promise<boolean | void> = Promise.resolve();
  constructor(
    private readonly mediaEnabled: boolean,
    private readonly changed: (status: SessionStatus) => void | Promise<boolean>,
    private readonly readCaption?: (meeting: MeetingDocument) => Promise<CaptionLine[]>,
    private readonly confirmMeeting?: (meeting: MeetingDocument) => Promise<boolean>,
  ) {
    this.#state = initialStatus(mediaEnabled);
  }
  get status(): SessionStatus {
    const status = { ...this.#state, visionGrant: this.#visionActivation ?? undefined };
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
  }
  #stopLocal(): void {
    this.#epoch++;
    this.#intentId = null;
    this.#speechActivation = undefined;
    this.#operation?.abort();
    this.#operation = null;
    this.#audio.stop();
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
        void this.#pause('Live captions stopped. Check the meeting tab before resuming.');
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
          if (!update.final) continue;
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
  #reset(notice = ''): void {
    this.#stopLocal();
    this.#clearReconnect();
    this.#reconnectAttempts = 0;
    this.#client.close();
    this.#token = null;
    this.#visionActivation = null;
    this.#imageMeeting = null;
    this.#meeting = null;
    if (this.#expiry !== undefined) clearTimeout(this.#expiry);
    this.#expiry = undefined;
    this.#state = { ...initialStatus(this.mediaEnabled), notice };
    this.#publish();
  }
  #lost(): void {
    this.#stopLocal();
    this.#visionActivation = null;
    this.#imageMeeting = null;
    if (this.#ending) return;
    const lost = 'Connection lost. Capture stopped.';
    this.#patch({
      phase: this.#token ? 'disconnected' : 'idle',
      vision: 'off',
      profileAttached: false,
      viewerMode: undefined,
      notice: this.#state.cleanupPending
        ? 'Capture stopped. Waiting to confirm server cleanup.'
        : lost,
    });
    this.#scheduleReconnect();
  }
  #clearReconnect(): void {
    clearTimeout(this.#reconnectTimer);
    this.#reconnectTimer = undefined;
  }
  #scheduleReconnect(): void {
    if (this.#reconnectTimer || !this.#token || this.#state.phase !== 'disconnected') return;
    const delay = LIMITS.reconnectDelaysMs[this.#reconnectAttempts];
    if (
      delay === undefined ||
      !this.#state.expiresAt ||
      Date.now() + delay >= this.#state.expiresAt
    )
      return;
    this.#reconnectTimer = setTimeout(() => {
      this.#reconnectTimer = undefined;
      this.#reconnectAttempts++;
      void this.execute({ type: 'reconnect' })
        .catch(() => {})
        .finally(() => this.#scheduleReconnect());
    }, delay);
  }
  #receive(event: ServerEvent): void {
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
      if (!event.mode && this.#state.viewerMode) {
        this.#stopLocal();
        this.#visionActivation = null;
        this.#imageMeeting = null;
        this.#patch({ vision: 'off', profileAttached: false });
      }
      this.#patch({
        viewerPaired: event.paired,
        viewerMode: event.mode,
        ...(event.paired && { pairingCode: null, pairingExpiresAt: null }),
      });
      return;
    }
    if (event.type === 'auth.ok') {
      // A new connection cannot resume local capture.
      const capture = event.snapshot.captureState === 'idle' ? 'idle' : 'paused';
      if (capture !== this.#state.capture) this.#patch({ capture });
      return;
    }
    if (event.type === 'session.ended') {
      this.#reset(event.reason === 'expired' ? 'Session expired.' : 'Session ended.');
      return;
    }
    if (event.type === 'error' && !event.requestId && event.error.providerIssue) {
      const { providerIssue } = event.error;
      const notice = providerIssueMessage[providerIssue];
      this.#patch({ notice, providerIssue });
      if (event.source === 'remote_audio' && needsProviderSettings(providerIssue))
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
      this.#stopLocal();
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
  async #create(): Promise<void> {
    if (this.#state.phase !== 'idle') throw new Error('End the current session first');
    const epoch = ++this.#epoch;
    const controller = new AbortController();
    this.#operation = controller;
    this.#patch({ phase: 'connecting', notice: '' });
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const result = await createSession(controller.signal);
      if (epoch !== this.#epoch) throw new Error('Cancelled');
      this.#token = result.token;
      this.#patch({
        pairingCode: result.pairingCode,
        pairingExpiresAt: result.pairingExpiresAt,
        expiresAt: result.expiresAt,
      });
      this.#expiry = setTimeout(
        () => this.#reset('Session expired.'),
        Math.max(0, result.expiresAt - Date.now()),
      );
      await this.#client.connect(result.token);
      if (epoch !== this.#epoch) throw new Error('Cancelled');
      this.#patch({ phase: 'ready' });
      void this.#watchPairing(result.token);
    } catch {
      if (epoch === this.#epoch) {
        if (this.#token) this.#lost();
        else this.#reset('Session creation failed.');
      }
      throw new Error('Session not connected');
    } finally {
      clearTimeout(timer);
      if (this.#operation === controller) this.#operation = null;
    }
  }
  async #reconnect(): Promise<void> {
    if (
      !this.#token ||
      this.#state.phase !== 'disconnected' ||
      !this.#state.expiresAt ||
      Date.now() >= this.#state.expiresAt
    )
      throw new Error('Session unavailable');
    this.#clearReconnect();
    const epoch = ++this.#epoch;
    const token = this.#token;
    this.#patch({ phase: 'connecting', notice: '' });
    try {
      await this.#client.connect(token);
      if (epoch !== this.#epoch) throw new Error('Cancelled');
      this.#reconnectAttempts = 0;
      if (this.#state.cleanupPending) {
        await this.#end();
        return;
      }
      this.#patch({ phase: 'ready' });
      void this.#watchPairing(token);
    } catch (error) {
      if (epoch === this.#epoch) {
        if (error instanceof Error && error.message === 'UNAUTHENTICATED')
          this.#reset('Session expired or ended. Create a new authorized session.');
        else this.#lost();
      }
      throw new Error('Reconnect failed');
    }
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
      this.#visionActivation = null;
      this.#imageMeeting = null;
      this.#patch({ vision: 'off', profileAttached: false });
    }
    if (!sourceChange && this.#state.viewerMode === 'live') {
      this.#meeting = null;
      this.#patch({ tabId: null });
    }
    const epoch = this.#epoch;
    if (notice) this.#patch({ notice });
    if (this.#state.phase === 'connecting') {
      this.#client.close();
      this.#patch({ phase: this.#token ? 'disconnected' : 'idle' });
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
    if (this.#ending) return;
    this.#ending = true;
    this.#clearReconnect();
    this.#stopLocal();
    try {
      if (this.#client.ready) {
        await this.#client.request({ type: 'session.end' });
        this.#reset('Session ended.');
      } else if (!this.#token) {
        this.#reset('Disconnected.');
      } else {
        this.#pendingCleanup();
      }
    } catch {
      if (this.#token) this.#pendingCleanup();
    } finally {
      this.#ending = false;
      if (this.#state.cleanupPending) this.#scheduleReconnect();
    }
  }
  #pendingCleanup(): void {
    this.#client.close();
    this.#patch({
      phase: 'disconnected',
      cleanupPending: true,
      notice: 'Capture stopped. Waiting to confirm server cleanup.',
    });
  }
  async #renew(): Promise<void> {
    if (
      this.#state.phase !== 'ready' ||
      !this.#client.ready ||
      this.#state.capture === 'active' ||
      this.#visionActivation
    )
      throw new Error('Pause capture before reconnecting the companion');
    const epoch = this.#epoch;
    const reply = await this.#client.request({ type: 'pairing.renew' });
    if (epoch !== this.#epoch || reply.type !== 'pairing.issued')
      throw new Error('Pairing cancelled');
    this.#patch({
      viewerPaired: false,
      viewerMode: undefined,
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
  async #activate(tabId: number, intentId: string, source: CaptureSource): Promise<number> {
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
  async execute(command: WorkerCommand): Promise<SessionStatus> {
    if (command.type === 'status') return this.status;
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
      const stopping: Promise<unknown>[] = [];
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
    if (command.type === 'end') {
      await this.#end();
      return this.status;
    }
    if (this.#busy || this.#ending) throw new Error('Another operation is running');
    if (command.type === 'prepare-capture') {
      if (
        !this.#state.viewerMode ||
        !this.#state.mediaEnabled ||
        this.#state.phase !== 'ready' ||
        this.#state.cleanupPending ||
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
    this.#busy = true;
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
          await this.#create();
          break;
        case 'renew':
          await this.#renew();
          break;
        case 'reconnect':
          await this.#reconnect();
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
      this.#busy = false;
    }
  }
  dispose(): void {
    this.#reset();
  }
}
