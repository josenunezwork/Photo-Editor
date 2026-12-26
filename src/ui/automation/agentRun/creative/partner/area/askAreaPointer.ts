/**
 * A rough Ask mark (Brush or Point) beside “remove this” points at a thing; it does not outline it. Sent to the image
 * engine as the edit area, the mark became both the removal target and the write fence, so only the pixels under the
 * stroke were filled and the rest of the object stayed. For an object removal this reads the mark as a pointer
 * instead: the photo goes to the engine whole, and the request says where the mark lies so the engine names and
 * outlines the whole object itself. A small, compact dab, an area word (“this area”) or a blemish word (“this
 * scratch”) keeps the mark as the area, so a tight mark over dust still removes just that.
 */
import type { GeneralImageRemovalSeed } from '@/lib/automation/generalImage/types';
import { resolveAskAreaBrushObject } from './askAreaBrushObject';
import { isAskAreaPointPick } from './askAreaHideCover';
import { readAskAreaWordingV1 } from './askAreaWording';

/** A point on the photo in percent of its width and height. */
export interface AskAreaPointerPointV1 {
  readonly x: number;
  readonly y: number;
}

export interface AskAreaPointerV1 {
  /** The mark's course from one end to the other, at most five points. */
  readonly path: readonly AskAreaPointerPointV1[];
}

const REMOVAL = /^(?:please\s+)?(?:remove|erase|delete|get rid of|take out|take away|take off|clear away|wipe out)\s+(?<object>.+)$/u;
const DETERMINER = /^(?:this|that|these|those|it|them|the)$/u;
/** Words that make the mark itself the thing: an area, or something flat and small that the mark covers. */
const AREA_WORD = /^(?:areas?|parts?|regions?|sections?|selections?|patch(?:es)?|bits?|places?|marks?|marked|brushed|selected|highlighted|dust|specks?|spots?|scratch(?:es)?|smudges?|stains?|blemish(?:es)?|crumbs?|hairs?|lint|dirt|fingerprints?|text|writing|words|lettering|captions?|logos?|watermarks?|labels?|stickers?|stamps?|notes?)$/u;
const CLAUSE_BREAK = /[,;:!?]|\b(?:and|then|but|also|with|except|keep|leave|make|add|replace)\b/u;
/** A mark covering at most this share of the photo, roughly as wide as tall, reads as a dab over one small thing. */
const DAB_MAX_SHARE = 0.004;
const DAB_MIN_ASPECT = 0.4;
const CORE = 0.5;
const PATH_POINTS = 5;
/** Marks the sentence this module adds, so a retried goal is not described twice. */
const POINTER_NOTE = /\s*\(Where: the person drew a rough mark[^)]*\)\s*$/u;

/** The request without a pointer note added earlier. */
export function stripAskPointerNoteV1(goal: string): string {
  return goal.replace(POINTER_NOTE, '').trim();
}

/** True when the words ask to remove one thing the mark can point at (not an area, a blemish or a second edit). */
export function isAskPointableRemovalV1(goal: string): boolean {
  const raw = stripAskPointerNoteV1(goal).toLowerCase().replace(/[.\s]+$/u, '').trim();
  // The verb alone, as “Remove something…” leaves it in the box, is “remove this”.
  if (/^(?:please\s+)?(?:remove|erase|delete)$/u.test(raw)) return true;
  // “The marked area” and “this part” name the mark itself, so they are read before the pointing words go.
  if (REMOVAL.exec(raw)?.groups?.object.split(/\s+/u).some(part => AREA_WORD.test(part))) return false;
  const object = REMOVAL.exec(readAskAreaWordingV1(raw).toLowerCase())?.groups?.object;
  if (!object || CLAUSE_BREAK.test(object)) return false;
  const parts = object.split(/\s+/u).filter(Boolean);
  return parts.length > 0 && parts.length <= 5 && !parts.some(part => AREA_WORD.test(part));
}

function namesThing(goal: string): boolean {
  const words = stripAskPointerNoteV1(goal).toLowerCase().replace(/[.\s]+$/u, '').trim();
  const object = REMOVAL.exec(readAskAreaWordingV1(words))?.groups?.object ?? '';
  return object.split(/\s+/u).some(part => part.length > 0 && !DETERMINER.test(part));
}

/**
 * The pointer for a marked object removal, or null when the mark should stay the edit area.
 * `mask` is the full-size feathered Ask mark (0..1).
 */
export function readAskPointedRemovalV1(
  goal: string,
  area: Readonly<{ source: 'ask' | 'selection' | null; featheredMask: Float32Array | null }>,
  width: number,
  height: number,
): AskAreaPointerV1 | null {
  const mask = area.featheredMask;
  if (area.source !== 'ask' || !mask || width <= 0 || height <= 0 || mask.length !== width * height) return null;
  if (!isAskPointableRemovalV1(goal)) return null;
  // Sample on a grid of at most about a million cells so a 48 MP photo stays quick.
  const step = Math.max(1, Math.round(Math.sqrt((width * height) / 1_000_000)));
  let left = width, top = height, right = -1, bottom = -1, cells = 0;
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      if (mask[y * width + x]! < CORE) continue;
      cells += 1;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  if (cells === 0) return null;
  const boxWidth = right - left + step, boxHeight = bottom - top + step;
  const share = (cells * step * step) / (width * height);
  const aspect = Math.min(boxWidth, boxHeight) / Math.max(boxWidth, boxHeight);
  // “Remove this” on a small round dab is a tight mark over one small thing; a named thing is always pointed at.
  if (!namesThing(goal) && share <= DAB_MAX_SHARE && aspect >= DAB_MIN_ASPECT) return null;

  const alongX = boxWidth >= boxHeight;
  const start = alongX ? left : top, span = alongX ? boxWidth : boxHeight;
  const sums = Array.from({ length: PATH_POINTS }, () => ({ x: 0, y: 0, n: 0 }));
  for (let y = top; y <= bottom; y += step) {
    for (let x = left; x <= right; x += step) {
      if (mask[y * width + x]! < CORE) continue;
      const at = ((alongX ? x : y) - start) / span;
      const bin = sums[Math.min(PATH_POINTS - 1, Math.max(0, Math.floor(at * PATH_POINTS)))]!;
      bin.x += x; bin.y += y; bin.n += 1;
    }
  }
  const path = sums.filter(bin => bin.n > 0).map(bin => Object.freeze({
    x: Math.round((bin.x / bin.n + 0.5) * 100 / width),
    y: Math.round((bin.y / bin.n + 0.5) * 100 / height),
  }));
  const unique = path.filter((point, index) => index === 0 || point.x !== path[index - 1]!.x || point.y !== path[index - 1]!.y);
  return Object.freeze({ path: Object.freeze(unique) });
}

const SEED_EDGE = 1024;
/** A piece of the outline smaller than this share of its largest piece is a stray bit of a neighbour. */
const SEED_MIN_PIECE = 0.1;
/** An outline over more of the photo than this is not one object to remove. */
const SEED_MAX_SHARE = 0.6;

/**
 * The device's outline of the object a mark points at: a Point pick as picked, or the object a Brush stroke resolved
 * to. Null for a stroke the selector kept as drawn (or a fallback disc): that is the person's mark, not the object.
 */
export async function askPointedObjectOutlineV1(mask: Float32Array, signal: AbortSignal): Promise<Float32Array | null> {
  if (isAskAreaPointPick(mask)) return mask;
  return await resolveAskAreaBrushObject(mask, signal).catch(() => null);
}

/**
 * The outline as the engine's removal target (`GeneralImageRemovalSeed`): binary, at most 1024 px on its long edge,
 * with pieces under a tenth of the largest dropped (the selector can add a fragment of a neighbour). Null when the
 * outline is empty or covers most of the photo.
 */
export function askRemovalSeedV1(outline: Float32Array, width: number, height: number): GeneralImageRemovalSeed | null {
  if (width < 1 || height < 1 || outline.length !== width * height) return null;
  const step = Math.max(1, Math.ceil(Math.max(width, height) / SEED_EDGE));
  const w = Math.ceil(width / step), h = Math.ceil(height / step), offset = Math.floor(step / 2);
  const on = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const row = Math.min(height - 1, y * step + offset) * width;
    for (let x = 0; x < w; x += 1) on[y * w + x] = outline[row + Math.min(width - 1, x * step + offset)]! >= CORE ? 1 : 0;
  }
  const label = new Int32Array(w * h).fill(-1);
  const sizes: number[] = [];
  const stack: number[] = [];
  for (let start = 0; start < on.length; start += 1) {
    if (!on[start] || label[start] !== -1) continue;
    const piece = sizes.length;
    let size = 0;
    label[start] = piece;
    stack.push(start);
    while (stack.length > 0) {
      const at = stack.pop()!;
      size += 1;
      const ax = at % w, ay = (at - ax) / w;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = ax + dx, ny = ay + dy, next = ny * w + nx;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h || !on[next] || label[next] !== -1) continue;
          label[next] = piece;
          stack.push(next);
        }
      }
    }
    sizes.push(size);
  }
  const largest = Math.max(0, ...sizes);
  const alpha = new Uint8Array(w * h);
  let kept = 0;
  for (let i = 0; i < alpha.length; i += 1) {
    if (label[i]! < 0 || sizes[label[i]!]! < largest * SEED_MIN_PIECE) continue;
    alpha[i] = 255;
    kept += 1;
  }
  return kept === 0 || kept / alpha.length > SEED_MAX_SHARE ? null : Object.freeze({ width: w, height: h, alpha });
}

/** The request as the engine reads it: the person's words, then where the mark lies and that it only points. */
export function describeAskPointedRemovalV1(goal: string, pointer: AskAreaPointerV1): string {
  const words = stripAskPointerNoteV1(goal).replace(/[.\s]+$/u, '');
  const course = pointer.path.map(point => `${String(point.x)}% across ${String(point.y)}% down`).join(', then ');
  const where = pointer.path.length > 1 ? `it runs through ${course}` : `it is at ${course}`;
  return `${words}. (Where: the person drew a rough mark on the photo to point at the thing to remove; ${where}. `
    + 'The mark only points and is not an outline: name the one object it lies on, find all of that object, and remove '
    + 'the whole object with its shadow, including the parts outside the mark. Do not bound the edit to the mark.)';
}

const REMOVAL_INTENT = /^(?:find and )?(?:remove|erase|delete|take out|get rid of)\s+(?<thing>.+?)[.\s]*$/iu;

/**
 * The result line for a pointer run. The engine outlined the object itself, so “only the marked area was changed”
 * would be false; the verified claim is that nothing changed outside the engine's own edit. Names what was removed
 * when the engine's plan says so in one removal statement.
 */
export function askPointerScopeSentenceV1(intents: readonly string[]): string {
  const things = intents.map(say => REMOVAL_INTENT.exec(say.trim())?.groups?.thing?.trim()).filter((thing): thing is string => Boolean(thing));
  return things.length === 1
    ? `Removed ${things[0]!}. 0 pixels changed outside that edit.`
    : 'Removed what your mark pointed at. 0 pixels changed outside that edit.';
}

/** Maximum pointer travel in CSS pixels for a press on Move to count as a click rather than a drag. */
export const ASK_LIVE_CLICK_MAX_DRAG_PX = 4;

/** How long the pointer rests on the photo in live mode before the faint quick-pick outline draws, in ms. */
export const ASK_LIVE_HOVER_REST_MS = 120;

export type AskLiveClickCombine = 'replace' | 'add' | 'remove';

export interface AskLivePointerContext {
  readonly askOpen: boolean;
  readonly activeTool: string;
  /** True while an explicit Point/Brush mode is armed, Ask is suppressed, or Space-panning is active. */
  readonly blocked?: boolean;
}

export interface AskLivePointerDown {
  readonly clientX: number;
  readonly clientY: number;
  readonly docX: number;
  readonly docY: number;
  readonly docWidth: number;
  readonly docHeight: number;
  readonly shiftKey?: boolean;
  readonly altKey?: boolean;
  readonly button?: number;
}

export interface AskLivePointerPoint {
  readonly clientX: number;
  readonly clientY: number;
}

export interface AskLivePointerPress {
  readonly downClientX: number;
  readonly downClientY: number;
  readonly docX: number;
  readonly docY: number;
  readonly insidePhoto: boolean;
  readonly combine: AskLiveClickCombine;
  readonly dragged: boolean;
}

export type AskLiveClickOutcome =
  | { readonly kind: 'mark'; readonly point: Readonly<{ x: number; y: number }>; readonly combine: AskLiveClickCombine }
  | { readonly kind: 'clear' };

/** True when the photo answers clicks directly: Ask is open, the editor tool is Move, and nothing blocks live clicks. */
export function isAskLivePhotoActive(context: AskLivePointerContext): boolean {
  return context.askOpen && context.activeTool === 'move' && context.blocked !== true;
}

/** Shift-click adds an object to the current mark; Alt-click takes one away; a plain click replaces it. */
export function askLiveClickCombine(modifiers: Readonly<{ shiftKey?: boolean; altKey?: boolean }>): AskLiveClickCombine {
  if (modifiers.shiftKey && !modifiers.altKey) return 'add';
  if (modifiers.altKey && !modifiers.shiftKey) return 'remove';
  return 'replace';
}

/** Records a primary press on the canvas workspace so release can distinguish a click (<= 4 px) from a Move drag. */
export function beginAskLivePointerPress(
  context: AskLivePointerContext,
  down: AskLivePointerDown,
): AskLivePointerPress | null {
  if (!isAskLivePhotoActive(context) || (down.button ?? 0) !== 0) return null;
  const insidePhoto = down.docWidth > 0
    && down.docHeight > 0
    && down.docX >= 0
    && down.docY >= 0
    && down.docX < down.docWidth
    && down.docY < down.docHeight;
  return {
    downClientX: down.clientX,
    downClientY: down.clientY,
    docX: down.docX,
    docY: down.docY,
    insidePhoto,
    combine: askLiveClickCombine(down),
    dragged: false,
  };
}

/** Marks the press as a drag once pointer travel exceeds 4 px, even if the pointer later returns near its start. */
export function moveAskLivePointerPress(
  press: AskLivePointerPress | null,
  move: AskLivePointerPoint,
): AskLivePointerPress | null {
  if (!press || press.dragged) return press;
  if (Math.hypot(move.clientX - press.downClientX, move.clientY - press.downClientY) > ASK_LIVE_CLICK_MAX_DRAG_PX) {
    return { ...press, dragged: true };
  }
  return press;
}

/**
 * Resolves a live-photo press on pointer release: a click inside the photo marks the object there, a click on empty
 * canvas outside the photo clears the mark, and any drag (> 4 px) or non-Move / closed-Ask release returns null.
 */
export function finishAskLivePointerPress(
  context: AskLivePointerContext,
  press: AskLivePointerPress | null,
  up: AskLivePointerPoint & Readonly<{ shiftKey?: boolean; altKey?: boolean }>,
): AskLiveClickOutcome | null {
  if (!press || !isAskLivePhotoActive(context) || press.dragged) return null;
  if (Math.hypot(up.clientX - press.downClientX, up.clientY - press.downClientY) > ASK_LIVE_CLICK_MAX_DRAG_PX) {
    return null;
  }
  if (!press.insidePhoto) return { kind: 'clear' };
  const combine = press.combine !== 'replace' ? press.combine : askLiveClickCombine(up);
  return { kind: 'mark', point: { x: press.docX, y: press.docY }, combine };
}

/**
 * Combines a newly picked object mask with the existing mark: plain click replaces, Shift adds, Alt subtracts.
 * Returns null when subtraction leaves no marked pixels (so the caller clears the mark).
 */
export function combineAskAreaMasks(
  existing: Float32Array | null,
  incoming: Float32Array,
  combine: AskLiveClickCombine,
): Float32Array | null {
  if (combine === 'replace') return incoming;
  if (combine === 'add') {
    if (!existing || existing.length !== incoming.length) return incoming;
    const next = new Float32Array(incoming.length);
    for (let i = 0; i < incoming.length; i += 1) {
      next[i] = Math.max(existing[i]!, incoming[i]!);
    }
    return next;
  }
  if (!existing || existing.length !== incoming.length) return null;
  const next = new Float32Array(incoming.length);
  let hasMarked = false;
  for (let i = 0; i < incoming.length; i += 1) {
    const remaining = existing[i]! * (1 - incoming[i]!);
    const weight = remaining < 0.001 ? 0 : remaining;
    next[i] = weight;
    if (weight > 0.001) hasMarked = true;
  }
  return hasMarked ? next : null;
}
