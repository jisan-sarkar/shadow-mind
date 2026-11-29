import type { ServerEvent } from '@shadow-mind/shared';
import { createSession } from '../lib/api';
import { RealtimeClient } from '../lib/websocket';
import { CaptureManager } from '../capture/capture-manager';
import { captureFrame } from '../capture/frame-capture';
import { normalizeCaption } from '../captions/caption-adapter';
import { initialStatus, mayCapture } from './session-state';
import type { SessionStatus } from './session-state';
import type { WorkerCommand } from '../lib/messaging';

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
    this.#patch({
      phase: this.#token ? 'disconnected' : 'idle',
      notice: 'Connection lost. Capture stopped. Reconnect explicitly.',
    });
  }
  #receive(event: ServerEvent): void {
    if (event.type === 'auth.ok') {
      // A new connection cannot resume local capture.
      const capture = event.snapshot.captureState === 'idle' ? 'idle' : 'paused';
      if (capture !== this.#state.capture) this.#patch({ capture });
      return;
    }
    if (event.type === 'session.ended') {
      this.#reset('Session ended.');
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
    this.#patch({ phase: 'connecting', notice: '' });
    try {
      await this.#client.connect(this.#token);
      if (epoch !== this.#epoch) throw new Error('Cancelled');
      this.#patch({ phase: 'ready' });
    } catch {
      if (epoch === this.#epoch) this.#lost();
      throw new Error('Reconnect failed');
    }
  }
  async #pause(): Promise<void> {
    this.#stopLocal();
    if (this.#state.phase === 'connecting') {
      this.#client.close();
      this.#patch({ phase: this.#token ? 'disconnected' : 'idle' });
    }
    if (this.#client.ready) {
      try {
        const reply = await this.#client.request({ type: 'capture.state', state: 'paused' });
        if (reply.type !== 'ack') throw new Error('Pause rejected');
      } catch {
        this.#client.close();
        this.#lost();
      }
    }
  }
  async #end(): Promise<void> {
    this.#stopLocal();
    try {
      if (this.#client.ready) await this.#client.request({ type: 'session.end' });
    } finally {
      this.#reset('Session closed locally.');
    }
  }
  async #activate(tabId: number): Promise<number> {
    if (
      !mayCapture(this.#state, Date.now()) ||
      this.#state.tabId !== tabId ||
      !this.#client.ready ||
      this.#state.capture === 'active'
    )
      throw new Error('Capture unavailable');
    const epoch = ++this.#epoch;
    try {
      const reply = await this.#client.request({ type: 'capture.state', state: 'active' });
      if (reply.type !== 'ack' || epoch !== this.#epoch) throw new Error('Activation cancelled');
    } catch {
      await this.#pause();
      throw new Error('Activation cancelled');
    }
    this.#patch({ capture: 'active', notice: '' });
    return epoch;
  }
  async #submit(command: Parameters<RealtimeClient['request']>[0], epoch: number): Promise<void> {
    if (
      epoch !== this.#epoch ||
      !mayCapture(this.#state, Date.now()) ||
      this.#state.capture !== 'active'
    )
      throw new Error('Capture stopped');
    if ((await this.#client.request(command)).type !== 'ack') throw new Error('Input rejected');
  }
  async execute(command: WorkerCommand): Promise<SessionStatus> {
    if (command.type === 'status') return this.status;
    if (command.type === 'pause') {
      await this.#pause();
      return this.status;
    }
    if (command.type === 'end') {
      await this.#end();
      return this.status;
    }
    if (this.#busy) throw new Error('Another operation is running');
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
          const epoch = await this.#activate(command.tabId);
          try {
            await this.#audio.start(
              command.streamId,
              (chunk) => this.#submit({ type: 'input.audio', chunk }, epoch),
              () => {
                void this.#pause();
              },
            );
          } catch {
            await this.#pause();
            throw new Error('Audio unavailable');
          }
          break;
        }
        case 'frame':
        case 'caption': {
          const epoch = await this.#activate(command.tabId);
          const controller = new AbortController();
          this.#operation = controller;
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
          } finally {
            await this.#pause();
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
