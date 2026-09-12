import type { PixelBuffer } from '@/lib/export/encode';

/**
 * Cull keeps decoded previews only for the current visit. A 4K RGBA preview is
 * 48 MiB, so a count limit would not bound the actual resident memory.
 */
export const MAX_CULL_PREVIEW_CACHE_BYTES = 96 * 1024 * 1024;

type CacheEntry = {
  readonly pixels: PixelBuffer;
  readonly retainedBytes: number;
};

type PendingLoad = {
  promise: Promise<PixelBuffer | null>;
  active: boolean;
};

/**
 * Byte-bounded LRU shared by snapshot composites and handle previews. It also
 * coalesces concurrent reads for the same key, including current-load versus
 * prefetch. Values larger than the cap are returned to the caller but are never
 * retained here; the preview state remains the sole owner while it is visible.
 */
export class CullPreviewCache {
  private readonly entries = new Map<string, CacheEntry>();
  private readonly inFlight = new Map<string, PendingLoad>();
  private retainedBytes = 0;
  private disposed = false;

  constructor(private readonly maxBytes = MAX_CULL_PREVIEW_CACHE_BYTES) {}

  get(key: string): PixelBuffer | null {
    const entry = this.entries.get(key);
    if (!entry) {
      return null;
    }
    // Delete then reinsert so Map iteration stays least- to most-recent.
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.pixels;
  }

  load(key: string, loader: () => Promise<PixelBuffer | null>): Promise<PixelBuffer | null> {
    const cached = this.get(key);
    if (cached) {
      return Promise.resolve(cached);
    }
    const pending = this.inFlight.get(key);
    if (pending) {
      return pending.promise;
    }

    const request = { active: true } as PendingLoad;
    const promise = loader().then((pixels) => {
      if (pixels && !this.disposed && request.active && this.inFlight.get(key) === request) {
        this.set(key, pixels);
      }
      return pixels;
    });
    request.promise = promise;
    this.inFlight.set(key, request);
    const finish = () => {
      if (this.inFlight.get(key) === request) {
        this.inFlight.delete(key);
      }
    };
    void promise.then(finish, finish);
    return promise;
  }

  /** Retire previews and pending results for documents no longer in Cull. */
  prune(validKeys: ReadonlySet<string>): void {
    for (const key of new Set([...this.entries.keys(), ...this.inFlight.keys()])) {
      if (!validKeys.has(key)) {
        this.invalidate(key);
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    this.entries.clear();
    for (const request of this.inFlight.values()) {
      request.active = false;
    }
    this.inFlight.clear();
    this.retainedBytes = 0;
  }

  /** Test-only observability: the precise retained backing-buffer total. */
  get retainedByteLength(): number {
    return this.retainedBytes;
  }

  private invalidate(key: string): void {
    this.removeEntry(key);
    const pending = this.inFlight.get(key);
    if (pending) {
      pending.active = false;
      this.inFlight.delete(key);
    }
  }

  private set(key: string, pixels: PixelBuffer): void {
    // A subarray can be only a few bytes while retaining a giant backing store.
    // Account for that backing store so this cache cannot hide a large buffer.
    const retainedBytes = pixels.data.buffer.byteLength;
    if (retainedBytes > this.maxBytes) {
      return;
    }
    this.removeEntry(key);
    while (this.retainedBytes + retainedBytes > this.maxBytes) {
      const oldest = this.entries.keys().next().value as string | undefined;
      if (!oldest) {
        break;
      }
      this.removeEntry(oldest);
    }
    this.entries.set(key, { pixels, retainedBytes });
    this.retainedBytes += retainedBytes;
  }

  private removeEntry(key: string): void {
    const entry = this.entries.get(key);
    if (entry) {
      this.entries.delete(key);
      this.retainedBytes -= entry.retainedBytes;
    }
  }
}
