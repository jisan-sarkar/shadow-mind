import { maxAttachmentBytes, maxAttachments } from '@shadow-mind/shared';
import type { VisualFrame } from '@shadow-mind/shared';
import { base64 } from '../capture/audio-processor';
import type { Attachment } from '../lib/messaging';

const lifetimeMs = 300_000;

export class ScreenshotQueue {
  #entries = new Map<
    string,
    { info: Attachment; image: Blob; timeout: ReturnType<typeof setTimeout> }
  >();
  constructor(private readonly changed: () => void) {}
  get items(): Attachment[] {
    return [...this.#entries.values()].map(({ info }) => info);
  }
  add(frame: VisualFrame, thumbnail: string) {
    if (this.#entries.size >= maxAttachments)
      throw new Error('Remove an attachment before adding another.');
    const bytes = Uint8Array.from(atob(frame.data), (char) => char.charCodeAt(0));
    if (bytes.length > maxAttachmentBytes || frame.mimeType !== 'image/jpeg')
      throw new Error('Screenshot too large or unavailable.');
    const id = crypto.randomUUID();
    this.#entries.set(id, {
      info: { id, thumbnail },
      image: new Blob([bytes], { type: 'image/jpeg' }),
      timeout: setTimeout(() => this.remove([id]), lifetimeMs),
    });
    this.changed();
  }
  remove(ids: readonly string[] = [...this.#entries.keys()]) {
    for (const id of ids) {
      const entry = this.#entries.get(id);
      if (!entry) continue;
      clearTimeout(entry.timeout);
      this.#entries.delete(id);
    }
    this.changed();
  }
  async frame(id: string): Promise<VisualFrame | undefined> {
    const entry = this.#entries.get(id);
    if (!entry) return;
    const bytes = await entry.image.arrayBuffer();
    if (this.#entries.get(id) !== entry) return;
    return { mimeType: 'image/jpeg', data: base64(new Uint8Array(bytes)) };
  }
}
