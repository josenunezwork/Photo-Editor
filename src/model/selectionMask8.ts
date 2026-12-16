import type { Document } from './Document';
import { selectionRetainedBuffer, type Selection, type SelectionBounds, type SelectionRetainedBuffer } from './Selection';
import {
  attachSelectionBlockSummary,
  getSelectionBlockSummary,
  type SelectionBlockSummary,
} from './selectionBlockSummary';

// 8-bit selection snapshots for undo history (docs/adr/0258-draft-8-bit-selection-masks-in-undo-history.md, phase 1).
//
// A live selection stays a Float32 mask. Once a selection command's endpoint document stops being the live document,
// its mask is held as one byte per pixel (round to nearest, the same rounding the canvas uses for its R8 upload), so
// a 24 MP history step keeps 23 MB instead of 92 MB. Decoding goes through a 256-entry table, so a decoded mask
// re-encodes to the same bytes and repeated Undo/Redo cycles are byte-stable.

export interface SelectionMask8Snapshot {
  readonly width: number;
  readonly height: number;
  readonly bounds: SelectionBounds | null;
  readonly feather: number;
  /** The source selection's marching-ants block summary, when it had one; the `>= 0.5` threshold survives rounding. */
  readonly blockSummary: SelectionBlockSummary | null;
  /**
   * The raster window `bytes` covers, row-major at its own width. Absent or null means the full mask (width * height).
   * Set when the selection's bounds cover under 3/4 of the raster: everything outside the bounds is zero by contract
   * and is not stored.
   */
  readonly storage?: SelectionBounds | null;
  readonly bytes: Uint8Array;
}

/** Bytes a snapshot must hold: the storage window's area, else the full raster. */
export function selectionMask8ExpectedLength(snapshot: Pick<SelectionMask8Snapshot, 'width' | 'height' | 'storage'>): number {
  const { storage } = snapshot;
  if (!storage) return snapshot.width * snapshot.height;
  return isValidStorageWindow(storage, snapshot.width, snapshot.height) ? storage.w * storage.h : -1;
}

/** True for an integer window that lies wholly inside the raster and has area. */
function isValidStorageWindow(window: SelectionBounds, width: number, height: number): boolean {
  const { x, y, w, h } = window;
  if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(w) || !Number.isInteger(h)) return false;
  return x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= width && y + h <= height;
}

const CROP_AREA_FRACTION = 0.75;

function cropWindow(selection: Selection): SelectionBounds | null {
  const { bounds, width, height } = selection;
  if (!bounds) return null;
  const { x, y, w, h } = bounds;
  if (selection.data.length !== width * height) return null;
  if (!isValidStorageWindow(bounds, width, height)) return null;
  if (w * h >= width * height * CROP_AREA_FRACTION) return null;
  return { x, y, w, h };
}

const DECODE_TABLE = (() => {
  const table = new Float32Array(256);
  for (let value = 0; value < 256; value += 1) table[value] = value / 255;
  return table;
})();

function createDecodedSelectionId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return `selection-${crypto.randomUUID()}`;
  return `selection-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export function encodeSelectionMask8(selection: Selection): SelectionMask8Snapshot {
  const { data } = selection;
  const storage = cropWindow(selection);
  let bytes: Uint8Array;
  if (storage) {
    bytes = new Uint8Array(storage.w * storage.h);
    let out = 0;
    for (let row = storage.y; row < storage.y + storage.h; row += 1) {
      const end = row * selection.width + storage.x + storage.w;
      for (let index = row * selection.width + storage.x; index < end; index += 1) {
        const value = data[index]!;
        // (v * 255 + 0.5) | 0 equals Math.round for 0 < v < 1; NaN becomes 0, exactly as maskToR8 does.
        bytes[out++] = value <= 0 ? 0 : value >= 1 ? 255 : (value * 255 + 0.5) | 0;
      }
    }
  } else {
    bytes = new Uint8Array(data.length);
    for (let index = 0; index < data.length; index += 1) {
      const value = data[index]!;
      bytes[index] = value <= 0 ? 0 : value >= 1 ? 255 : (value * 255 + 0.5) | 0;
    }
  }
  return {
    width: selection.width,
    height: selection.height,
    bounds: selection.bounds ? { ...selection.bounds } : null,
    feather: selection.feather,
    blockSummary: getSelectionBlockSummary(selection),
    ...(storage ? { storage } : {}),
    bytes,
  };
}

/** A new Selection (new id) whose mask is the snapshot's bytes through the decode table. */
export function decodeSelectionMask8(snapshot: SelectionMask8Snapshot): Selection {
  const { bytes, storage } = snapshot;
  const data = new Float32Array(snapshot.width * snapshot.height);
  if (storage) {
    if (!isValidStorageWindow(storage, snapshot.width, snapshot.height)) return finishDecode(snapshot, data);
    let read = 0;
    for (let row = storage.y; row < storage.y + storage.h; row += 1) {
      const end = row * snapshot.width + storage.x + storage.w;
      for (let index = row * snapshot.width + storage.x; index < end; index += 1) data[index] = DECODE_TABLE[bytes[read++] ?? 0]!;
    }
  } else {
    for (let index = 0; index < bytes.length; index += 1) data[index] = DECODE_TABLE[bytes[index]!]!;
  }
  return finishDecode(snapshot, data);
}

function finishDecode(snapshot: SelectionMask8Snapshot, data: Float32Array): Selection {
  const selection: Selection = {
    id: createDecodedSelectionId(),
    width: snapshot.width,
    height: snapshot.height,
    data,
    bounds: snapshot.bounds ? { ...snapshot.bounds } : null,
    feather: snapshot.feather,
  };
  if (snapshot.blockSummary) attachSelectionBlockSummary(selection, snapshot.blockSummary);
  return selection;
}

const endpointsByDocument = new WeakMap<Document, SelectionHistoryEndpoint>();

const identityMaps: Array<DocumentIdentityWeakMap<unknown>> = [];

/**
 * A WeakMap keyed by Document identity that also follows a selection history endpoint across compaction. Once an
 * endpoint is compacted, Undo/Redo may publish a decoded copy in place of the collected original; a plain
 * `WeakMap<Document, V>` would lose the original's entry there. Every document-identity side table whose entry must
 * survive that swap (published-command proofs, lineage, History checkpoints, save receipts) uses this instead.
 */
export class DocumentIdentityWeakMap<V> {
  private readonly byDocument = new WeakMap<Document, V>();
  private readonly byEndpoint = new WeakMap<SelectionHistoryEndpoint, V>();

  constructor() {
    identityMaps.push(this as DocumentIdentityWeakMap<unknown>);
  }

  has(document: Document): boolean {
    if (this.byDocument.has(document)) return true;
    const endpoint = endpointsByDocument.get(document);
    return endpoint !== undefined && this.byEndpoint.has(endpoint);
  }

  get(document: Document): V | undefined {
    if (this.byDocument.has(document)) return this.byDocument.get(document);
    const endpoint = endpointsByDocument.get(document);
    return endpoint ? this.byEndpoint.get(endpoint) : undefined;
  }

  set(document: Document, value: V): this {
    this.byDocument.set(document, value);
    const endpoint = endpointsByDocument.get(document);
    if (endpoint) this.byEndpoint.set(endpoint, value);
    return this;
  }

  delete(document: Document): boolean {
    const endpoint = endpointsByDocument.get(document);
    const removedEndpoint = endpoint ? this.byEndpoint.delete(endpoint) : false;
    return this.byDocument.delete(document) || removedEndpoint;
  }

  /** Copies the original's entry onto the endpoint, for entries set before the endpoint existed. */
  adopt(document: Document, endpoint: SelectionHistoryEndpoint): void {
    if (this.byDocument.has(document) && !this.byEndpoint.has(endpoint)) {
      this.byEndpoint.set(endpoint, this.byDocument.get(document) as V);
    }
  }
}

/** The endpoint a selection command produced or decoded for this exact document, if any. */
export function existingSelectionHistoryEndpoint(document: Document): SelectionHistoryEndpoint | null {
  return endpointsByDocument.get(document) ?? null;
}

/** The shared endpoint for this exact document, created on first use. */
export function selectionHistoryEndpoint(document: Document): SelectionHistoryEndpoint {
  const existing = endpointsByDocument.get(document);
  if (existing) return existing;
  const created = new SelectionHistoryEndpoint(document);
  endpointsByDocument.set(document, created);
  return created;
}

/**
 * One endpoint document of selection history commands. The command that produced a document (its Redo endpoint) and
 * the next selection command (its Undo endpoint) share one endpoint, so compacting it releases the Float32 mask from
 * both. `resolve()` returns the original Document while anything else still holds it, otherwise the decoded copy.
 */
export class SelectionHistoryEndpoint {
  private strong: Document | null;
  private weak: WeakRef<Document> | null = null;
  private shell: Document | null = null;
  private snapshot: SelectionMask8Snapshot | null = null;
  private readonly billed: Array<WeakRef<{ retainedSelectionBuffers?: readonly SelectionRetainedBuffer[] }>> = [];
  /** Decode count, for tests and the bench. */
  decodes = 0;

  constructor(document: Document) {
    this.strong = document;
  }

  get compacted(): boolean {
    return this.snapshot !== null;
  }

  /** True when this endpoint stands for this exact document object. */
  holds(document: Document | null): boolean {
    return document !== null && (this.strong === document || this.weak?.deref() === document);
  }

  /** The storage window of the compacted snapshot (null when it holds the full mask or is not compacted). */
  get snapshotStorage(): SelectionBounds | null {
    const storage = this.snapshot?.storage;
    return storage ? { ...storage } : null;
  }

  /** The bytes this endpoint keeps alive for history: the Uint8 snapshot once compacted, else the Float32 mask. */
  retainedBuffer(): SelectionRetainedBuffer | null {
    if (this.snapshot) return { buffer: this.snapshot.bytes.buffer, byteLength: this.snapshot.bytes.buffer.byteLength };
    return selectionRetainedBuffer(this.strong?.selection);
  }

  /** Records a command billed from this endpoint so compaction can re-bill it. */
  trackBilledCommand(command: { retainedSelectionBuffers?: readonly SelectionRetainedBuffer[] }): void {
    if (!this.snapshot) this.billed.push(new WeakRef(command));
  }

  resolve(): Document {
    if (this.strong) return this.strong;
    const cached = this.weak?.deref();
    if (cached) return cached;
    const decoded: Document = { ...this.shell!, selection: decodeSelectionMask8(this.snapshot!) };
    this.decodes += 1;
    this.weak = new WeakRef(decoded);
    endpointsByDocument.set(decoded, this);
    return decoded;
  }

  /**
   * Holds the endpoint as an 8-bit snapshot from now on. The original Document stays reachable only weakly; layers
   * and every other field stay shared through the shell. Returns false when there is no mask to compact.
   */
  compact(): boolean {
    const document = this.strong;
    if (!document || !document.selection) return false;
    const floatBuffer = document.selection.data.buffer;
    this.snapshot = encodeSelectionMask8(document.selection);
    for (const map of identityMaps) map.adopt(document, this);
    this.shell = { ...document, selection: null };
    this.weak = new WeakRef(document);
    this.strong = null;
    const replacement = this.retainedBuffer()!;
    for (const ref of this.billed.splice(0)) {
      const command = ref.deref();
      if (!command?.retainedSelectionBuffers) continue;
      command.retainedSelectionBuffers = command.retainedSelectionBuffers.map(
        (descriptor) => (descriptor.buffer === floatBuffer ? replacement : descriptor));
    }
    return true;
  }
}
