/**
 * Small in-process LRU of agent chat image bytes by S3 key. Keys are never rewritten (a new
 * upload gets a new key), so an entry can only go stale by being deleted, which also evicts it.
 */
export class ImageBytesCache {
  readonly #entries = new Map<string, Uint8Array>();
  #bytes = 0;

  constructor(readonly maxBytes: number) {}

  get size() {
    return this.#entries.size;
  }

  get totalBytes() {
    return this.#bytes;
  }

  get(key: string): Uint8Array | undefined {
    const bytes = this.#entries.get(key);
    if (!bytes) return undefined;
    // Re-insert: Map order is the recency order.
    this.#entries.delete(key);
    this.#entries.set(key, bytes);
    return bytes;
  }

  set(key: string, bytes: Uint8Array) {
    this.delete(key);
    if (bytes.byteLength > this.maxBytes) return;
    this.#entries.set(key, bytes);
    this.#bytes += bytes.byteLength;
    for (const [oldest, value] of this.#entries) {
      if (this.#bytes <= this.maxBytes) break;
      this.#entries.delete(oldest);
      this.#bytes -= value.byteLength;
    }
  }

  delete(key: string) {
    const bytes = this.#entries.get(key);
    if (!bytes) return;
    this.#entries.delete(key);
    this.#bytes -= bytes.byteLength;
  }
}
