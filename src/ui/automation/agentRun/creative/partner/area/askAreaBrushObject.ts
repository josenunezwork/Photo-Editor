import { useSyncExternalStore } from 'react';
import { noteAskTurnAreaRead } from '@/ui/automation/agentRun/creative/partner/askTurnInputs';

/**
 * A rough Brush mark points at an object; it is not a precise mask. For a request about the object itself (recolour
 * it, cut it out or change its background, put it on its own layer) the mark is resolved to the object under it:
 *
 * 1. The seed is the marked pixel nearest the mark's weighted centre.
 * 2. The same on-device pick that a subject confirmation uses (the subject matte, else the point-prompted
 *    segmenter) outlines the object at that seed.
 * 3. The object replaces the mark only when it contains at least {@link BRUSH_OBJECT_MIN_CONTAINMENT} of the mark's
 *    weight and covers at most {@link BRUSH_OBJECT_MAX_COVERAGE} of the photo. A stroke spread across two objects,
 *    or one that found only the backdrop, keeps the mark exactly as brushed.
 *
 * When the outline came from the on-device object selector (askObjectSelector.ts), rule 3 also passes when the
 * object holds more than {@link BRUSH_MODEL_MIN_CENTRE_LINE} of the stroke's centre line: on a thin lamp arm most of
 * the painted width is wall even though the stroke follows the lamp, and that model mask is the lamp.
 *
 * Requests where the exact stroke is the point (remove dust here, blur this, crop to this), Point picks, editor
 * selections and keyboard boxes never come here, and neither does wording that names a part ("make the flap red").
 */
export const BRUSH_OBJECT_MIN_CONTAINMENT = 0.6;
export const BRUSH_OBJECT_MAX_COVERAGE = 0.6;
export const BRUSH_MODEL_MIN_CENTRE_LINE = 0.5;

type StrokePath = readonly Readonly<{ x: number; y: number }>[];
/** Object masks the on-device selector produced (the quick pick's masks never get the centre-line rule). */
const modelObjects = new WeakSet<Float32Array>();
export function noteAskAreaModelObject(mask: Float32Array): Float32Array {
  modelObjects.add(mask);
  return mask;
}

/** True for a mask the on-device object selector produced; only such a mask's outline is read again up close. */
export function isAskAreaModelObject(mask: Float32Array): boolean { return modelObjects.has(mask); }

/** Reads an object's outline again up close, or null to keep it (askAreaSegmentation.ts refinePickedObject). */
type RefineObject = (object: Float32Array, signal: AbortSignal) => Promise<Float32Array | null>;
type ResolveObject = (seed: Readonly<{ x: number; y: number }>, signal: AbortSignal) => Promise<Float32Array | null>;

interface BrushEntry {
  readonly width: number;
  readonly height: number;
  readonly resolve: ResolveObject;
  readonly path: StrokePath | null;
  readonly refine: RefineObject | null;
  /** The object as first found, for the outline shown at once. */
  first: Promise<Float32Array | null> | null;
  /** The object requests use: the first one, with its outline refined when that worked. */
  pending: Promise<Float32Array | null> | null;
}

const brushed = new WeakMap<Float32Array, BrushEntry>();
/** The one object outline being found right now; a newer stroke or Point click cancels it. */
let inflight: { readonly entry: BrushEntry; readonly abort: AbortController } | null = null;

/** Cancels the object outline still being found for an older stroke. Asked again later, that stroke starts over. */
export function cancelAskAreaBrushObjectResolution(): void {
  const current = inflight;
  inflight = null;
  if (!current) return;
  current.abort.abort();
  current.entry.pending = null;
  current.entry.first = null;
}

/** Records that `mask` came from a Brush stroke; `resolve` outlines the object at a seed point, run only on demand. */
export function noteAskAreaBrushStroke(mask: Float32Array, width: number, height: number, resolve: ResolveObject, path: StrokePath | null = null, refine: RefineObject | null = null): Float32Array {
  cancelAskAreaBrushObjectResolution();
  if (mask.length === width * height) brushed.set(mask, { width, height, resolve, path, refine, first: null, pending: null });
  return mask;
}

export function isAskAreaBrushStroke(mask: Float32Array | null | undefined): boolean {
  return mask != null && brushed.has(mask);
}

/** The marked pixel (weight at least one half) nearest the mark's weighted centre, or null for an empty mark. */
export function brushMarkSeed(mask: Float32Array, width: number): { x: number; y: number } | null {
  let total = 0, sx = 0, sy = 0;
  for (let i = 0; i < mask.length; i += 1) {
    const v = mask[i]!;
    if (v <= 0) continue;
    total += v;
    sx += v * (i % width);
    sy += v * Math.floor(i / width);
  }
  if (total <= 0) return null;
  const cx = sx / total, cy = sy / total;
  let best = -1, bestDistance = Infinity;
  for (let i = 0; i < mask.length; i += 1) {
    if (mask[i]! < 0.5) continue;
    const dx = (i % width) - cx, dy = Math.floor(i / width) - cy;
    const distance = dx * dx + dy * dy;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = i;
    }
  }
  return best < 0 ? null : { x: (best % width) + 0.5, y: Math.floor(best / width) + 0.5 };
}

/** The rule in the module comment: the object must hold most of the mark and must not be the backdrop. */
export function brushObjectHoldsMark(mark: Float32Array, object: Float32Array): boolean {
  if (mark.length !== object.length || mark.length === 0) return false;
  let markWeight = 0, inside = 0, objectPixels = 0;
  for (let i = 0; i < mark.length; i += 1) {
    const m = mark[i]!, o = object[i]!;
    markWeight += m;
    inside += Math.min(m, o);
    if (o >= 0.5) objectPixels += 1;
  }
  return markWeight > 0 && objectPixels > 0
    && inside / markWeight >= BRUSH_OBJECT_MIN_CONTAINMENT
    && objectPixels / mark.length <= BRUSH_OBJECT_MAX_COVERAGE;
}

/** Share of the stroke's centre line (sampled about every pixel along its path) that lies inside `object`. */
export function brushCentreLineShare(path: StrokePath, object: Float32Array, width: number, height: number): number {
  let inside = 0, total = 0;
  const sample = (x: number, y: number) => {
    const px = Math.min(width - 1, Math.max(0, Math.floor(x))), py = Math.min(height - 1, Math.max(0, Math.floor(y)));
    total += 1;
    if (object[py * width + px]! >= 0.5) inside += 1;
  };
  if (path.length === 1) sample(path[0]!.x, path[0]!.y);
  for (let i = 1; i < path.length; i += 1) {
    const a = path[i - 1]!, b = path[i]!;
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y)));
    for (let k = i === 1 ? 0 : 1; k <= steps; k += 1) sample(a.x + ((b.x - a.x) * k) / steps, a.y + ((b.y - a.y) * k) / steps);
  }
  return total > 0 ? inside / total : 0;
}

/** Rule 3 of the module comment, with the centre-line rule for the on-device selector's masks. */
function objectHoldsStroke(mask: Float32Array, object: Float32Array, entry: BrushEntry): boolean {
  if (brushObjectHoldsMark(mask, object)) return true;
  if (!entry.path || !modelObjects.has(object) || object.length !== mask.length) return false;
  let objectPixels = 0;
  for (let i = 0; i < object.length; i += 1) if (object[i]! >= 0.5) objectPixels += 1;
  return objectPixels > 0 && objectPixels / object.length <= BRUSH_OBJECT_MAX_COVERAGE
    && brushCentreLineShare(entry.path, object, entry.width, entry.height) > BRUSH_MODEL_MIN_CENTRE_LINE;
}

/**
 * The object a Brush mark points at, or null when the mark is not a Brush stroke or the rule keeps the mark.
 * The outline is computed once per mark and shared by every request that asks. `onFirst` gets the object as soon as it
 * is found, before its outline is read again up close.
 */
export async function resolveAskAreaBrushObject(mask: Float32Array, signal: AbortSignal, onFirst?: (object: Float32Array) => void): Promise<Float32Array | null> {
  const entry = brushed.get(mask);
  if (!entry || signal.aborted) return null;
  if (!entry.pending) {
    const run = { entry, abort: new AbortController() };
    const first = entry.first = (async () => {
      const seed = brushMarkSeed(mask, entry.width);
      if (!seed) return null;
      inflight = run;
      const object = await entry.resolve(seed, run.abort.signal).catch(() => null);
      return object && !run.abort.signal.aborted && objectHoldsStroke(mask, object, entry) ? object : null;
    })();
    entry.pending = (async () => {
      try {
        const object = await first;
        if (!object || !entry.refine) return object;
        const refined = await entry.refine(object, run.abort.signal).catch(() => null);
        if (run.abort.signal.aborted) return null;
        return refined && objectHoldsStroke(mask, refined, entry) ? refined : object;
      } finally {
        if (inflight === run) inflight = null;
      }
    })();
  }
  if (onFirst) void entry.first?.then(object => { if (object && !signal.aborted) onFirst(object); });
  const pending = entry.pending;
  return new Promise(resolve => {
    const abort = () => resolve(null);
    signal.addEventListener('abort', abort, { once: true });
    void pending.then(object => {
      signal.removeEventListener('abort', abort);
      resolve(signal.aborted ? null : object);
    });
  });
}

/**
 * Which area the last understood request used for a Brush mark: `object` (the resolved object) or `stroke` (the
 * mark exactly as brushed). The canvas outline follows it, so the outline always shows the area the edit uses.
 */
export type AskAreaBrushUse = 'object' | 'stroke';

const uses = new WeakMap<Float32Array, AskAreaBrushUse>();
const useListeners = new Set<() => void>();
let useVersion = 0;

/**
 * Records the area a request used for the Brush mark `mask`; other marks change no outline. Every read of a mark for a
 * request passes here, which is what lets the thread say the request used it.
 */
export function noteAskAreaBrushUse(mask: Float32Array | null | undefined, use: AskAreaBrushUse): void {
  if (mask) noteAskTurnAreaRead();
  if (!mask || !brushed.has(mask) || uses.get(mask) === use) return;
  uses.set(mask, use);
  useVersion += 1;
  for (const listener of [...useListeners]) listener();
}

export function readAskAreaBrushUse(mask: Float32Array | null | undefined): AskAreaBrushUse | null {
  return mask ? uses.get(mask) ?? null : null;
}

function subscribeBrushUse(listener: () => void): () => void {
  useListeners.add(listener);
  return () => useListeners.delete(listener);
}

/** The area the last understood request used for `mask`, or null before any request. */
export function useAskAreaBrushUse(mask: Float32Array | null): AskAreaBrushUse | null {
  useSyncExternalStore(subscribeBrushUse, () => useVersion, () => 0);
  return readAskAreaBrushUse(mask);
}
