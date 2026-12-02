import type { ServerEvent } from '@shadow-mind/shared';
import { createSession } from '../lib/api';
import { RealtimeClient } from '../lib/websocket';
import { CaptureManager } from '../capture/capture-manager';
import { captureFrame } from '../capture/frame-capture';
import { normalizeCaption } from '../captions/caption-adapter';
import { initialStatus, mayCapture } from './session-state';
import type { SessionStatus } from './session-state';
import type { WorkerCommand } from '../lib/messaging';

function captureFailure(error: unknown): string {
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
  #intentId: string | null = null;
  constructor(
    private readonly mediaEnabled: boolean,
    private readonly changed: (status: SessionStatus) => void,
  ) {
    this.#state = initialStatus(mediaEnabled);
  }
  get status(): SessionStatus {
    const status = { ...this.#state };
    if (status.pairingExpiresAt !== null && Date.now() >= status.pairingExpiresAt)
      status.pairingCode = null;
    return status;
  }
  #publish(): void {
    this.changed(this.status);
  }
  #patch(patch: Partial<SessionStatus>): void {
    this.#state = { ...this.#state, ...patch };
    this.#publish();
  }
  #stopLocal(): void {
    this.#epoch++;
    this.#intentId = null;
    this.#operation?.abort();
    this.#operation = null;
    this.#audio.stop();
    if (this.#state.capture !== 'idle') this.#patch({ capture: 'paused' });
  }
  #reset(notice = ''): void {
    this.#stopLocal();
    this.#client.close();
    this.#token = null;
    if (this.#expiry !== undefined) clearTimeout(this.#expiry);
    this.#expiry = undefined;
    this.#state = { ...initialStatus(this.mediaEnabled), notice };
    this.#publish();
  }
  #lost(): void {
    this.#stopLocal();
    if (this.#ending) return;
    const lost = 'Connection lost. Capture stopped. Reconnect explicitly.';
    this.#patch({
      phase: this.#token ? 'disconnected' : 'idle',
      notice: this.#state.notice ? `${this.#state.notice} ${lost}` : lost,
    });
  }
  #receive(event: ServerEvent): void {
    if (event.type === 'pairing.status' && event.paired && !this.#state.viewerPaired) {
      this.#patch({ viewerPaired: true, pairingCode: null, pairingExpiresAt: null });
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
    if (
      event.type === 'error' &&
      !event.requestId &&
      this.#state.capture === 'active' &&
      (event.error.code === 'RATE_LIMITED' || event.error.code === 'PROVIDER_UNAVAILABLE')
    ) {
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
  async #create(tabId: number): Promise<void> {
    if (this.#state.phase !== 'idle') throw new Error('End the current session first');
    const epoch = ++this.#epoch;
    const controller = new AbortController();
    this.#operation = controller;
    this.#patch({ phase: 'connecting', tabId, notice: '' });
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
    const epoch = ++this.#epoch;
    const token = this.#token;
    this.#patch({ phase: 'connecting', notice: '' });
    try {
      await this.#client.connect(token);
      if (epoch !== this.#epoch) throw new Error('Cancelled');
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
  async #pause(notice?: string): Promise<void> {
    this.#stopLocal();
    const epoch = this.#epoch;
    if (notice) this.#patch({ notice });
    if (this.#state.phase === 'connecting') {
      this.#client.close();
      this.#patch({ phase: this.#token ? 'disconnected' : 'idle' });
    }
    if (this.#client.ready) {
      try {
        const reply = await this.#client.request({ type: 'capture.state', state: 'paused' });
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
    this.#stopLocal();
    try {
      if (this.#client.ready) await this.#client.request({ type: 'session.end' });
    } finally {
      this.#reset('Session closed locally.');
      this.#ending = false;
    }
  }
  #canActivate(): boolean {
    return (
      mayCapture(this.#state, Date.now()) && this.#client.ready && this.#state.capture !== 'active'
    );
  }
  async #activate(tabId: number, intentId: string): Promise<number> {
    if (!this.#canActivate() || this.#state.tabId !== tabId || this.#intentId !== intentId)
      throw new Error('Capture unavailable');
    this.#intentId = null;
    const epoch = ++this.#epoch;
    try {
      const reply = await this.#client.request({ type: 'capture.state', state: 'active' });
      if (reply.type !== 'ack') throw new Error('Activation rejected');
      this.#checkCaptureEpoch(epoch);
    } catch (error) {
      if (epoch === this.#epoch) await this.#pause(captureFailure(error));
      throw new Error('Activation cancelled');
    }
    this.#patch({ capture: 'active', notice: '' });
    return epoch;
  }
  #checkCaptureEpoch(epoch: number): void {
    if (epoch !== this.#epoch || !mayCapture(this.#state, Date.now()))
      throw new Error('Capture stopped');
  }
  async #submit(command: Parameters<RealtimeClient['request']>[0], epoch: number): Promise<void> {
    this.#checkCaptureEpoch(epoch);
    if (this.#state.capture !== 'active') throw new Error('Capture stopped');
    if ((await this.#client.request(command)).type !== 'ack') throw new Error('Input rejected');
  }
  async execute(command: WorkerCommand): Promise<SessionStatus> {
    if (command.type === 'status') return this.status;
    if (command.type === 'tab-gone') {
      if (this.#state.tabId === command.tabId) await this.#end();
      return this.status;
    }
    if (command.type === 'pause') {
      await this.#pause();
      return this.status;
    }
    if (command.type === 'end') {
      await this.#end();
      return this.status;
    }
    if (this.#busy || this.#ending) throw new Error('Another operation is running');
    if (command.type === 'prepare-capture') {
      if (!this.#canActivate()) throw new Error('Capture unavailable');
      this.#intentId = command.intentId;
      return this.status;
    }
    this.#busy = true;
    try {
      switch (command.type) {
        case 'create':
          await this.#create(command.tabId);
          break;
        case 'reconnect':
          await this.#reconnect();
          break;
        case 'start': {
          const epoch = await this.#activate(command.tabId, command.intentId);
          try {
            this.#checkCaptureEpoch(epoch);
            await this.#audio.start(
              command.streamId,
              (chunk) => this.#submit({ type: 'input.audio', chunk }, epoch),
              (error) => {
                if (epoch === this.#epoch) void this.#pause(captureFailure(error));
              },
            );
          } catch (error) {
            if (epoch === this.#epoch) await this.#pause(captureFailure(error));
            throw new Error('Audio unavailable');
          }
          break;
        }
        case 'frame':
        case 'caption': {
          const epoch = await this.#activate(command.tabId, command.intentId);
          this.#checkCaptureEpoch(epoch);
          const controller = new AbortController();
          this.#operation = controller;
          let notice: string | undefined;
          try {
            if (command.type === 'frame') {
              const frame = await captureFrame(command.streamId, controller.signal);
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
