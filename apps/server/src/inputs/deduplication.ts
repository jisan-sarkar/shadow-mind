// Bounded idempotency helper; never stores raw content or media.
export class RecentIds {
  readonly #ids = new Set<string>();
  constructor(private readonly capacity = 256) {}
  has(id: string): boolean {
    return this.#ids.has(id);
  }
  add(id: string): void {
    this.#ids.add(id);
    if (this.#ids.size > this.capacity) {
      const oldest = this.#ids.values().next().value;
      if (oldest !== undefined) this.#ids.delete(oldest);
    }
  }
  clear(): void {
    this.#ids.clear();
  }
}
