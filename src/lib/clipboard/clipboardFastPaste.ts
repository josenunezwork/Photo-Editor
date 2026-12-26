import type { CopiedRegion } from './pastePlacement';

export interface FastPastePixelBuffer {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

/**
 * In-app clipboard copy source that lets an immediate paste (`Cmd+C` -> `Cmd+V`) place the exact same
 * pixels (or GPU-duplicate a plain single raster layer) without waiting for 24 MP PNG encode, system
 * pasteboard round-trip, and PNG decode. The PNG write to `navigator.clipboard` still finishes in the
 * background for other apps.
 */
export type FastPasteSource =
  | {
      readonly kind: 'gpu-layer';
      readonly documentId: string;
      readonly layerId: string;
      readonly sourceRevision: number;
      readonly width: number;
      readonly height: number;
      readonly region: CopiedRegion | null;
    }
  | {
      readonly kind: 'pixels';
      readonly pixels: FastPastePixelBuffer;
      readonly region: CopiedRegion | null;
    };

export interface FastPasteCarrier {
  readonly source: FastPasteSource;
  readonly fallback: () => Promise<Blob | null>;
}

interface PendingSlot {
  readonly promise: Promise<FastPasteSource | null>;
  resolve: (value: FastPasteSource | null) => void;
  settled: boolean;
}

let activeSlot: PendingSlot | null = null;
const fileCarriers = new WeakMap<File, FastPasteCarrier>();

/** Starts a fast-paste slot for an in-flight copy. `set` returns true when it actually published `source` into the slot. */
export function beginFastPasteCopy(): {
  readonly isSettled: () => boolean;
  readonly set: (source: FastPasteSource) => boolean;
  readonly clear: () => void;
} {
  if (activeSlot && !activeSlot.settled) {
    activeSlot.settled = true;
    activeSlot.resolve(null);
  }
  let resolveFn!: (value: FastPasteSource | null) => void;
  const promise = new Promise<FastPasteSource | null>((resolve) => { resolveFn = resolve; });
  const slot: PendingSlot = { promise, resolve: resolveFn, settled: false };
  activeSlot = slot;
  return {
    isSettled() {
      return slot.settled;
    },
    set(source) {
      if (slot.settled) return false;
      slot.settled = true;
      slot.resolve(source);
      return true;
    },
    clear() {
      if (!slot.settled) {
        slot.settled = true;
        slot.resolve(null);
      }
      if (activeSlot === slot) activeSlot = null;
    },
  };
}

/** Clears any pending in-flight fast-paste slot (e.g. when a newer copy begins). */
export function clearPendingFastPasteCopy(): void {
  if (activeSlot && !activeSlot.settled) {
    activeSlot.settled = true;
    activeSlot.resolve(null);
  }
  activeSlot = null;
}

/** Returns the fast-paste source for the currently in-flight copy, or `null` when none is active. */
export function pendingFastPasteCopy(): Promise<FastPasteSource | null> | null {
  return activeSlot ? activeSlot.promise : null;
}

/** Attaches a fast-paste carrier to a synthetic File passed into `openImage`, so callers without fast-paste support ignore it. */
export function attachFastPasteCarrier(file: File, carrier: FastPasteCarrier): File {
  fileCarriers.set(file, carrier);
  return file;
}

/** Returns true when `file` carries an in-app fast-paste source. */
export function hasFastPasteCarrier(file: File): boolean {
  return fileCarriers.has(file);
}

/** Reads and consumes the fast-paste carrier attached to `file`, if any. */
export function takeFastPasteCarrier(file: File): FastPasteCarrier | null {
  const carrier = fileCarriers.get(file) ?? null;
  if (carrier) fileCarriers.delete(file);
  return carrier;
}
