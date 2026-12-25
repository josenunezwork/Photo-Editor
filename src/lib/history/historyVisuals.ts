/**
 * Visual history data deliberately lives outside the command timeline. A 112px
 * longest edge keeps individual composites legible in the dock while the 32 MiB
 * LRU ceiling remains 6.25% of the 512 MiB undo budget and retains roughly 250
 * maximum-sized UTF-16 data-URL thumbnails, comfortably covering the 121-state timeline.
 */
export const HISTORY_THUMBNAIL_MAX_EDGE = 112;
export const HISTORY_THUMBNAIL_CACHE_MAX_BYTES = 32 * 1024 * 1024;

export interface HistoryThumbnail {
  dataUrl: string;
  /** Retained UTF-16 image-string bytes, not the short-lived encoder Blob. */
  memoryBytes: number;
}

export type HistoryThumbnailStatus = 'ready' | 'unavailable' | 'pending' | 'placeholder';

export interface HistoryThumbnailCapture {
  readonly dataUrl: string;
}

type ChangeListener = () => void;

const keptPictures = new WeakMap<object, ReadonlyMap<string, HistoryThumbnail>>();

/**
 * A document-scoped LRU. It never captures synchronously from a history push:
 * callers schedule exact-current-state readback after the canvas has rendered.
 */
export class HistoryThumbnailCache {
  private readonly entries = new Map<string, HistoryThumbnail>();
  private readonly failed = new Set<string>();
  private readonly pending = new Map<string, AbortController>();
  private scheduled: {
    cancel: () => void;
    capture: (signal: AbortSignal) => Promise<HistoryThumbnailCapture | null>;
    key: string;
  } | null = null;
  /** The one coalesced automatic capture that may be aborted by a newer edit. */
  private automaticCaptureKey: string | null = null;
  private byteCeiling = HISTORY_THUMBNAIL_CACHE_MAX_BYTES;
  private readonly onChange: ChangeListener;

  /** `history` brings back the pictures kept for it: a state gone by cannot be photographed a second time. */
  constructor(onChange: ChangeListener = () => undefined, history: object | null = null) {
    this.onChange = onChange;
    for (const [key, entry] of (history && keptPictures.get(history)) ?? []) this.entries.set(key, entry);
  }

  /** Keeps the pictures while another photo is in front. They live as long as the history they show. */
  keepFor(history: object): void {
    if (this.entries.size > 0) keptPictures.set(history, new Map(this.entries));
  }

  get memoryBytes(): number {
    let total = 0;
    for (const entry of this.entries.values()) total += entry.memoryBytes;
    return total;
  }

  setByteCeiling(byteCeiling: number): void {
    const safeCeiling = Number.isFinite(byteCeiling)
      ? Math.max(0, Math.floor(byteCeiling))
      : 0;
    if (safeCeiling === this.byteCeiling) return;
    this.byteCeiling = safeCeiling;
    this.evictToFit(0);
    this.onChange();
  }

  thumbnail(key: string): HistoryThumbnail | null {
    const entry = this.entries.get(key) ?? null;
    if (!entry) return null;
    // Refresh insertion order so the least-recently-shown thumbnail is evicted.
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry;
  }

  status(key: string): HistoryThumbnailStatus {
    if (this.entries.has(key)) return 'ready';
    if (this.pending.has(key)) return 'pending';
    return this.failed.has(key) ? 'unavailable' : 'placeholder';
  }

  /** A state may become current after a prior unavailable readback. */
  allowRetry(key: string): void {
    if (this.failed.delete(key)) this.onChange();
  }

  request(key: string, capture: (signal: AbortSignal) => Promise<HistoryThumbnailCapture | null>): void {
    if (this.entries.has(key) || this.pending.has(key) || this.failed.has(key) || this.byteCeiling <= 0) return;
    const controller = new AbortController();
    this.pending.set(key, controller);
    this.onChange();

    void capture(controller.signal).then((captured) => {
      if (controller.signal.aborted || this.pending.get(key) !== controller) return;
      this.pending.delete(key);
      if (this.automaticCaptureKey === key) this.automaticCaptureKey = null;
      if (!captured || !captured.dataUrl) {
        this.failed.add(key);
        this.onChange();
        return;
      }

      const memoryBytes = captured.dataUrl.length * 2;
      if (memoryBytes > this.byteCeiling) {
        this.failed.add(key);
        this.onChange();
        return;
      }
      this.evictToFit(memoryBytes);
      this.entries.set(key, Object.freeze({ dataUrl: captured.dataUrl, memoryBytes }));
      this.onChange();
    }).catch(() => {
      if (controller.signal.aborted || this.pending.get(key) !== controller) return;
      this.pending.delete(key);
      if (this.automaticCaptureKey === key) this.automaticCaptureKey = null;
      this.failed.add(key);
      this.onChange();
    });
  }

  /**
   * Coalesces automatic history captures to the newest state. A rapid edit
   * stream retains any completed thumbnails, while replacing both the prior
   * idle task and its in-flight automatic readback with the newest state.
   */
  schedule(key: string, capture: (signal: AbortSignal) => Promise<HistoryThumbnailCapture | null>): void {
    if (this.entries.has(key) || this.pending.has(key) || this.failed.has(key) || this.byteCeiling <= 0) return;
    this.cancelScheduledCapture();

    const scheduled: {
      cancel: () => void;
      capture: (signal: AbortSignal) => Promise<HistoryThumbnailCapture | null>;
      key: string;
    } = {
      cancel: () => undefined,
      capture,
      key,
    };
    scheduled.cancel = scheduleIdle(() => {
      if (this.scheduled !== scheduled) return;
      this.scheduled = null;
      this.automaticCaptureKey = key;
      this.request(key, capture);
    });
    this.scheduled = scheduled;
  }

  /** Cancels the sole queued/automatic capture without discarding completed entries. */
  cancelScheduledCapture(): void {
    this.scheduled?.cancel();
    this.scheduled = null;
    if (this.automaticCaptureKey) {
      const key = this.automaticCaptureKey;
      this.automaticCaptureKey = null;
      const controller = this.pending.get(key);
      // The settled promise ignores an aborted controller, so the entry must go here or the
      // state reads 'pending' forever and `request` refuses it when it becomes current again.
      if (controller) {
        controller.abort();
        this.pending.delete(key);
        this.onChange();
      }
    }
  }

  /** Drops entries whose timeline commands have been retired by depth/memory admission. */
  retain(keys: ReadonlySet<string>): void {
    let changed = false;
    for (const key of this.entries.keys()) {
      if (!keys.has(key)) {
        this.entries.delete(key);
        changed = true;
      }
    }
    for (const key of this.failed) {
      if (!keys.has(key)) {
        this.failed.delete(key);
        changed = true;
      }
    }
    for (const [key, controller] of this.pending) {
      if (!keys.has(key)) {
        controller.abort();
        this.pending.delete(key);
        if (this.automaticCaptureKey === key) this.automaticCaptureKey = null;
        changed = true;
      }
    }
    if (this.scheduled && !keys.has(this.scheduled.key)) {
      this.scheduled.cancel();
      this.scheduled = null;
      changed = true;
    }
    if (changed) this.onChange();
  }

  clear(): void {
    this.cancelScheduledCapture();
    for (const controller of this.pending.values()) controller.abort();
    const changed = this.entries.size > 0 || this.pending.size > 0 || this.failed.size > 0;
    this.entries.clear();
    this.pending.clear();
    this.failed.clear();
    if (changed) this.onChange();
  }

  private evictToFit(incomingBytes: number): void {
    while (this.entries.size > 0 && this.memoryBytes + incomingBytes > this.byteCeiling) {
      const oldest = this.entries.keys().next().value as string | undefined;
      if (!oldest) break;
      this.entries.delete(oldest);
    }
  }
}

function scheduleIdle(work: () => void): () => void {
  if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(work, { timeout: 1_000 });
    return () => window.cancelIdleCallback(id);
  }

  const id = globalThis.setTimeout(work, 0);
  return () => globalThis.clearTimeout(id);
}

const commandThumbnailIds = new WeakMap<object, string>();
let nextCommandThumbnailId = 1;

/** Command identity survives undo/redo; index alone does not survive branching. */
export function historyThumbnailKey(documentId: string, command: object | null, entryIndex: number): string {
  if (command === null) return documentId + ':opened:' + entryIndex.toString();
  let id = commandThumbnailIds.get(command);
  if (!id) {
    id = 'command-' + nextCommandThumbnailId.toString();
    nextCommandThumbnailId += 1;
    commandThumbnailIds.set(command, id);
  }
  return documentId + ':' + id;
}
