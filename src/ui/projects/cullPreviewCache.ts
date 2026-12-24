import type { PixelBuffer } from '@/lib/export/exportFormats';
import type { LibraryDocumentRef } from '@/lib/library/types';

export type CullPreviewPixels = PixelBuffer & {
  readonly previewKind?: 'raster' | 'saved-composite';
};

/**
 * Cull keeps decoded previews only for the current visit. A 12 MP RGBA preview is
 * 46 MiB, so a count limit would not bound the actual resident memory; the cap holds
 * four of them: the photo on screen, the next two and the one before.
 */
export const MAX_CULL_PREVIEW_CACHE_BYTES = 192 * 1024 * 1024;

type CacheEntry = {
  readonly pixels: CullPreviewPixels;
  readonly retainedBytes: number;
};

type PendingLoad = {
  promise: Promise<CullPreviewPixels | null>;
  controller: AbortController;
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
  private readonly handleIds = new WeakMap<FileSystemFileHandle, number>();
  private nextHandleId = 0;
  private retainedBytes = 0;
  /** The keys around the current photo, most wanted first. */
  private windowKeys: readonly string[] = [];
  private disposed = false;

  constructor(private readonly maxBytes = MAX_CULL_PREVIEW_CACHE_BYTES) {}

  /** Source identity survives metadata edits but never aliases a replacement handle. */
  keyFor(document: Pick<LibraryDocumentRef, 'source'>): string | null {
    if (document.source.kind === 'snapshot') {
      return `snapshot:${document.source.tileDocumentId}`;
    }
    if (document.source.kind === 'folder') {
      return `folder:${document.source.grantId}:${document.source.path}`;
    }
    if (document.source.kind !== 'handle') {
      return null;
    }
    const handle = document.source.handle;
    let id = this.handleIds.get(handle);
    if (id === undefined) {
      id = ++this.nextHandleId;
      this.handleIds.set(handle, id);
    }
    return `handle:${id.toString()}`;
  }

  get(key: string): CullPreviewPixels | null {
    const entry = this.entries.get(key);
    if (!entry) {
      return null;
    }
    // Delete then reinsert so Map iteration stays least- to most-recent.
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.pixels;
  }

  load(key: string, loader: (signal: AbortSignal) => Promise<CullPreviewPixels | null>): Promise<CullPreviewPixels | null> {
    if (this.disposed) {
      return Promise.resolve(null);
    }
    const cached = this.get(key);
    if (cached) {
      return Promise.resolve(cached);
    }
    const pending = this.inFlight.get(key);
    if (pending) {
      return pending.promise;
    }

    const controller = new AbortController();
    let loaded: Promise<CullPreviewPixels | null>;
    try {
      loaded = loader(controller.signal);
    } catch (error) {
      return Promise.reject(error);
    }
    const promise = loaded.then((pixels) => {
      if (pixels && !this.disposed && this.inFlight.get(key) === request) {
        this.set(key, pixels);
      }
      return pixels;
    });
    const request: PendingLoad = { promise, controller };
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

  /** `keys` run from most to least wanted; a full cache gives up the least wanted first. */
  cancelOutside(keys: ReadonlySet<string>): void {
    this.windowKeys = [...keys];
    for (const [key, pending] of this.inFlight) {
      if (!keys.has(key)) {
        pending.controller.abort();
        this.inFlight.delete(key);
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    for (const pending of this.inFlight.values()) pending.controller.abort();
    this.entries.clear();
    this.inFlight.clear();
    this.retainedBytes = 0;
  }

  /** Test-only observability: the precise retained backing-buffer total. */
  get retainedByteLength(): number {
    return this.retainedBytes;
  }

  private invalidate(key: string): void {
    this.removeEntry(key);
    this.inFlight.get(key)?.controller.abort();
    this.inFlight.delete(key);
  }

  private set(key: string, pixels: CullPreviewPixels): void {
    // A subarray can be only a few bytes while retaining a giant backing store.
    // Account for that backing store so this cache cannot hide a large buffer.
    const retainedBytes = pixels.data.buffer.byteLength;
    if (retainedBytes > this.maxBytes) {
      return;
    }
    this.removeEntry(key);
    while (this.retainedBytes + retainedBytes > this.maxBytes) {
      const victim = this.leastWanted();
      // A photo two steps away must not push out the very next one.
      if (victim === undefined || this.rank(victim) < this.rank(key)) {
        return;
      }
      this.removeEntry(victim);
    }
    this.entries.set(key, { pixels, retainedBytes });
    this.retainedBytes += retainedBytes;
  }

  private rank(key: string): number {
    const index = this.windowKeys.indexOf(key);
    return index < 0 ? Number.POSITIVE_INFINITY : index;
  }

  /** Outside the window the least recently used goes first, since Map iteration starts with it. */
  private leastWanted(): string | undefined {
    let victim: string | undefined;
    for (const key of this.entries.keys()) {
      if (victim === undefined || this.rank(key) > this.rank(victim)) victim = key;
    }
    return victim;
  }

  private removeEntry(key: string): void {
    const entry = this.entries.get(key);
    if (entry) {
      this.entries.delete(key);
      this.retainedBytes -= entry.retainedBytes;
    }
  }
}
