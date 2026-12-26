import type { IsolatePointedObjectOptions } from '@/ui/projects/marketplace-batch-lazy/pointObjectCutout';
import { ensureFeatheredAreaMask } from '@/lib/automation/generalImage/areaEdit';
import type { PixelBuffer } from '@/tools/select/fuzzy';
import type { AskAreaPoint } from './askAreaBrushRaster';
import { defaultFeatherRadius, rasterizeRoughBrushStroke } from './askAreaBrushRaster';
import { endAskAreaSelectorDownload, noteAskAreaSelectorProgress } from './askAreaSelectorDownload';
import { isAskAreaModelObject, noteAskAreaModelObject } from './askAreaBrushObject';
import { clearDroppedAskAreaCells, keepClickedAskAreaPart } from './askAreaClickedPart';
import { needsConnection } from '@/lib/segmentation/modelStart';
import { PROMPT_OBJECT_MODEL_BYTES } from '@/lib/segmentation/promptObjectModelChoice';
import {
  allowAskAreaFinder, askAreaFinderDeclined, askForAskAreaFinder, declineAskAreaFinder,
  noteAskAreaFinderFailure, noteAskAreaMarkStarted, reopenAskAreaFinderQuestion, resetAskAreaFinderQuestionForTests,
} from './askAreaFinderQuestion';

export { eraseRoughBrushStroke, rasterizeRoughBrushStroke, type AskAreaPoint } from './askAreaBrushRaster';

/** A pick reads the photo's merged pixels at most this size on the long edge. */
export const ASK_AREA_PICK_SAMPLE_EDGE = 1024;

/** Names one revision's pick pixels. Any edit changes the revision, so the worker never reuses stale pixels. */
export function askAreaPickSampleKey(binding: Readonly<{ documentId: string; revision: number }>): string {
  return `${binding.documentId}:${binding.revision}:${ASK_AREA_PICK_SAMPLE_EDGE}`;
}

export interface PickObjectAtPointOptions {
  /**
   * The photo's merged pixels, or a reader that is called only when they are needed: a pick in the worker skips it
   * when the worker already holds the pixels named by `sampleKey`. The pixels' buffer moves to the worker.
   */
  readonly sample: PixelBuffer | (() => PixelBuffer | null | Promise<PixelBuffer | null>);
  /** The same photo at most `maxEdge` long; the on-device selector reads it only for a zoom window (askObjectSelector.ts). */
  readonly sampleAt?: (maxEdge: number) => PixelBuffer | null | Promise<PixelBuffer | null>;
  /** Names the pixels (document, revision, sample size) so later picks on the same photo send none. */
  readonly sampleKey?: string;
  readonly docWidth: number;
  readonly docHeight: number;
  readonly docX: number;
  readonly docY: number;
  readonly documentId: string;
  readonly signal: AbortSignal;
  /** A cutout supplied by the caller runs the pick on this thread, since a function cannot cross to the worker. */
  readonly computeCutout?: IsolatePointedObjectOptions['computeCutout'];
  /**
   * When set, a click that found no object is refused (null) instead of falling back to a rough disc,
   * and this is called so the caller can say so.
   */
  readonly onFallbackRefused?: () => void;
  /** Called (and the pick returns null) when the reader could not read the photo's pixels. */
  readonly onNoSample?: () => void;
  readonly excludePeople?: boolean;
  /**
   * Try the on-device object selector first (Point click or Brush stroke, points in document pixels). Any answer that
   * is not a mask (no GPU, offline, Not Now, a background click) falls through to the quick pick below, silently.
   * Subject confirmations and a supplied cutout never set this, so their person and portrait rules stay as they are.
   */
  readonly selector?: { readonly mode: 'click' | 'stroke'; readonly points: readonly AskAreaPoint[] };
  /**
   * The mark an earlier click made. A click that finds the same thing again takes all of it: the whole sofa when the
   * mark is one half (askAreaWholeThing.ts).
   */
  readonly again?: Float32Array | null;
  /**
   * With a selector and a pixel reader, the quick pick runs beside the selector and its mask is handed here as soon
   * as it is ready, while the selector is still working (a download or an encode). The answer this pick returns is
   * the same as without it: the selector's mask when there is one, else the quick pick's.
   */
  readonly onQuickPick?: (mask: Float32Array) => void;
  /**
   * Point only: called before the pick resolves when the answer is not a clean object. 'background': the mark
   * touches three or more photo edges (the object finder's own, or the quick pick's after the finder refused the click).
   * 'unclear': the object finder's mask is a piece of the background itself (null is returned, nothing is marked).
   * 'needs-connection': the pick's model could not start (offline before it was stored); the pick ran without it.
   */
  readonly onPickWarning?: (warning: AskAreaPickWarning) => void;
}

/** Why a Point pick is not a clean object; the composer says it before Send (askAreaCopy.ts, modelStartCopy.ts). */
export type AskAreaPickWarning = 'background' | 'unclear' | 'needs-connection';

/**
 * A warning belongs to one photo and to the mark that was the area when it was said: the new mark for
 * 'background', the mark already there (or none) for 'unclear'. Another photo, a new mark or Clear silences it.
 */
interface PickWarningState { readonly warning: AskAreaPickWarning; readonly mark: object | null; readonly documentId: string }
let pickWarning: PickWarningState | null = null;
const pickWarningListeners = new Set<() => void>();

/** Sets the Point pick warning for `documentId` while `mark` is its area, or clears it (`null`). */
export function setAskAreaPickWarning(warning: null): void;
export function setAskAreaPickWarning(warning: AskAreaPickWarning, mark: object | null, documentId: string): void;
export function setAskAreaPickWarning(warning: AskAreaPickWarning | null, mark: object | null = null, documentId = ''): void {
  const next = warning ? { warning, mark, documentId } : null;
  if (!next && !pickWarning) return;
  pickWarning = next;
  pickWarningListeners.forEach((listener) => listener());
}

export function subscribeAskAreaPickWarning(listener: () => void): () => void {
  pickWarningListeners.add(listener);
  return () => { pickWarningListeners.delete(listener); };
}

export function getAskAreaPickWarning(): PickWarningState | null { return pickWarning; }

/**
 * What stands for the live area in a warning, without feathering anything: an Ask mark's own mask, an editor
 * selection's Selection object (its `featheredMask` is a lazy full-photo blur and is never read), or null.
 */
export function askAreaWarningMark(area: { readonly source: 'ask' | 'selection' | null; readonly featheredMask: Float32Array | null }, selection: object | null | undefined): object | null {
  return area.source === 'ask' ? area.featheredMask : area.source === 'selection' ? selection ?? null : null;
}

/** The warning that applies now: same photo, and the area is still the one it was said for. */
export function askAreaPickWarningFor(state: PickWarningState | null, documentId: string | null, mark: object | null): AskAreaPickWarning | null {
  return state && documentId !== null && state.documentId === documentId && state.mark === mark ? state.warning : null;
}

/**
 * Checks the object finder's Point mask (document-sized, 0..1) against the photo's pixels (any smaller size of the
 * same frame): background carried into the mark is cleared (sam2MaskSelection.ts checkMarkAgainstPhoto), and a
 * mark that is itself background comes back null. The clearing works at the pixels' size, so its cut is as fine
 * as one pixel of `pixels`.
 */
export async function checkAskAreaPointMask(mask: Float32Array, docWidth: number, docHeight: number, pixels: PixelBuffer, click: AskAreaPoint): Promise<{ mask: Float32Array | null; dropped: number }> {
  const { width, height } = pixels;
  if (mask.length !== docWidth * docHeight || !(width > 0 && height > 0) || pixels.data.length < width * height * 4) return { mask, dropped: 0 };
  const { checkMarkAgainstPhoto } = await import('@/lib/segmentation/sam2MaskSelection');
  const docX = new Int32Array(width), docY = new Int32Array(height);
  for (let x = 0; x < width; x++) docX[x] = Math.min(docWidth - 1, Math.floor(((x + 0.5) * docWidth) / width));
  for (let y = 0; y < height; y++) docY[y] = Math.min(docHeight - 1, Math.floor(((y + 0.5) * docHeight) / height));
  const small = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) small[y * width + x] = mask[docY[y]! * docWidth + docX[x]!]! >= 0.5 ? 255 : 0;
  const before = small.slice();
  const check = checkMarkAgainstPhoto(small, pixels.data, width, height, { x: (click.x * width) / docWidth, y: (click.y * height) / docHeight });
  if (check.verdict === 'background') return { mask: null, dropped: 0 };
  if (!check.dropped) return { mask, dropped: 0 };
  // A mark cleared to nothing is no mark (said as unclear), never an empty area.
  if (!small.some((v) => v > 0)) return { mask: null, dropped: 0 };
  // Cleared: the dropped pixels and the feather ramp nearer them than the kept part (askAreaClickedPart.ts).
  return { mask: clearDroppedAskAreaCells(mask, docWidth, docHeight, small, before, width, height), dropped: check.dropped };
}

let anonymousSampleKeys = 0;

function canPickInWorker(options: PickObjectAtPointOptions): boolean {
  return !options.computeCutout && typeof window !== 'undefined' && typeof Worker !== 'undefined';
}

/**
 * The pick in the subject-cutout worker, so the page never stops for it. Undefined when the worker failed: the
 * caller then runs the same pick on this thread.
 */
async function pickInWorker(options: PickObjectAtPointOptions): Promise<{ mask: Float32Array | null; fellBack: boolean } | null | undefined> {
  const { sample, signal } = options;
  let read = false;
  try {
    const { runPointObjectWorker } = await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient');
    if (signal.aborted) return null;
    const pick = await runPointObjectWorker({
      sampleKey: options.sampleKey ?? `pick:${anonymousSampleKeys += 1}`,
      docWidth: options.docWidth,
      docHeight: options.docHeight,
      docX: options.docX,
      docY: options.docY,
      documentId: options.documentId,
      preferWholeSubject: Boolean(options.onFallbackRefused),
      excludePeople: options.excludePeople === true,
    }, async () => {
      read = true;
      const pixels = typeof sample === 'function' ? await sample() : sample;
      return pixels && pixels.width > 0 && pixels.height > 0 ? pixels : null;
    }, signal);
    if (!pick && read && !signal.aborted) options.onNoSample?.();
    return pick;
  } catch (error) {
    if (signal.aborted) return null;
    // A model that could not start is said, whatever this thread's pick then finds.
    if (needsConnection(error)) options.onPickWarning?.('needs-connection');
    // A worker that failed (it could not start, it crashed) hands the pick back to this thread. A reader reads the
    // pixels again; pixels handed over as an array have moved to the worker and cannot be.
    return read && typeof sample !== 'function' ? null : undefined;
  }
}

/** This browser can run the on-device selector at all (WebGPU and workers); without it the chunk is never loaded. */
export function askAreaSelectorEnvironment(): boolean {
  return typeof navigator !== 'undefined' && 'gpu' in navigator && typeof Worker !== 'undefined';
}

function selectorAvailable(options: PickObjectAtPointOptions): boolean {
  return Boolean(options.selector) && !options.computeCutout && options.excludePeople !== true && askAreaSelectorEnvironment();
}

/** `signal`, also aborted by the person's Not Now or Cancel, so nothing waiting behind a download starts it again. */
function withDeclined(signal: AbortSignal): { signal: AbortSignal; release: () => void } {
  const declined = askAreaFinderDeclined();
  if (signal.aborted || declined.aborted) return { signal: AbortSignal.abort(), release: () => undefined };
  const both = new AbortController();
  const stop = () => both.abort();
  signal.addEventListener('abort', stop, { once: true });
  declined.addEventListener('abort', stop, { once: true });
  return { signal: both.signal, release: () => { signal.removeEventListener('abort', stop); declined.removeEventListener('abort', stop); } };
}

let prefetching: Promise<boolean> | null = null;

/** Set once the selector has returned a mask this session; from then on a click skips the quick pick beside it. */
let selectorAnswered = false;

/**
 * Starts the selector's chunk and model on their way before the first mark (Point or Brush armed), so a click usually
 * finds the selector warm; never while the browser asks to save data. It asks nothing and downloads the model only when
 * the person's yes is already on record (the worker refuses otherwise). `pressed`: they just pressed Download, so the
 * save-data hint no longer decides. Once per session; a failed attempt may be tried again later. Download progress
 * shows through askAreaSelectorDownload.ts like a mark's. Resolves true when the model is ready here. Never throws.
 */
export function prefetchAskAreaSelector(pressed = false): Promise<boolean> {
  if (!askAreaSelectorEnvironment() || askAreaFinderDeclined().aborted) return Promise.resolve(false);
  if (!pressed && (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true) return Promise.resolve(false);
  return prefetching ??= (async () => {
    const token = {};
    const { signal, release } = withDeclined(new AbortController().signal);
    if (pressed) noteAskAreaSelectorProgress(token, DOWNLOAD_ASKED, declineAskAreaFinder);
    try {
      const { askObjectSelectorDeclined, declineAskObjectSelector } = await import('@/ui/canvas/segmentation-lazy/askObjectSelector');
      if (askObjectSelectorDeclined()) { prefetching = null; return false; }
      const { promptSegmentationClient } = await import('@/ui/canvas/segmentation-lazy/promptSegmentationClient');
      const cancel = () => { declineAskObjectSelector(); declineAskAreaFinder(); };
      const prepared = await promptSegmentationClient().prepare({
        signal,
        onProgress: progress => noteAskAreaSelectorProgress(token, progress, cancel),
      });
      // A machine that cannot run the selector keeps that answer for the session; anything else may be tried again.
      if (!prepared.ok && prepared.reason !== 'cpu-only') prefetching = null;
      if (!prepared.ok && (prepared.reason === 'offline' || prepared.reason === 'download-failed')) noteAskAreaFinderFailure(prepared.reason);
      return prepared.ok;
    } catch {
      prefetching = null;
      return false;
    } finally {
      release();
      endAskAreaSelectorDownload(token);
    }
  })();
}

/** From the press on Download until the worker counts its first bytes, or finds them on this device: nothing arrives yet. */
const DOWNLOAD_ASKED = { loaded: 0, total: PROMPT_OBJECT_MODEL_BYTES, arriving: false } as const;

/**
 * The person's press on Download or Try Again: the only thing that records the yes. A mark waiting on the question goes
 * on with the download; otherwise the download starts here. Never throws.
 */
export async function downloadAskAreaFinder(): Promise<void> {
  if (allowAskAreaFinder()) return;
  prefetching = null;
  await prefetchAskAreaSelector(true);
}

/** After Not Now or Cancel: shows the question again, and lets the selector answer the marks that follow. Starts nothing. */
export function reconsiderAskAreaFinder(): void {
  reopenAskAreaFinderQuestion();
  void import('@/ui/canvas/segmentation-lazy/askObjectSelector').then(({ resumeAskObjectSelector }) => resumeAskObjectSelector()).catch(() => undefined);
}

let quickPickWarm: Promise<void> | null = null;

/** The photo a quick pick will read: its pixel key, its document and a reader for its pixels. */
export interface AskAreaQuickPickPhoto {
  readonly sampleKey: string;
  readonly documentId: string;
  readonly read: () => Promise<PixelBuffer | null>;
}

/**
 * Loads the quick pick's worker and its subject model ahead of the first Point click, so the dashed quick outline is
 * on the photo at once rather than after the worker's cold start. With a photo, also starts that photo's subject
 * matte, the slow part of every pick (subjectCutoutWorkerClient.ts), so the first click on it waits only for its
 * colour regions. The model loads once per session, the matte once per photo revision; never throws.
 */
export function warmAskAreaQuickPick(photo?: AskAreaQuickPickPhoto): void {
  if (typeof window === 'undefined' || typeof Worker === 'undefined') return;
  void import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient').then(async (client) => {
    const pixels = photo && !client.pointObjectSampleResident(photo.sampleKey) ? await photo.read() : null;
    // A prepared photo loads the model on its way; without readable pixels, the model alone is warmed.
    if (photo && client.preparePointObjectWorker(photo, () => pixels)) return;
    quickPickWarm ??= client.warmPointObjectWorker();
  }).catch(() => undefined);
}

/** The open photo's quick-pick warm-up, set by the canvas overlay while a photo is open; null otherwise. */
let quickPickPhoto: (() => AskAreaQuickPickPhoto | null) | null = null;

/** The canvas overlay names the photo a hover on Point or Brush prepares. Returns the call that forgets it. */
export function provideAskAreaQuickPickPhoto(read: () => AskAreaQuickPickPhoto | null): () => void {
  quickPickPhoto = read;
  return () => { if (quickPickPhoto === read) quickPickPhoto = null; };
}

/**
 * Point or Brush hovered or focused: starts the open photo's subject matte (warmAskAreaQuickPick) before the tool is
 * even on, so a click right after arming finds the quick outline nearly ready. Never throws.
 */
export function prepareAskAreaQuickPick(): void {
  const photo = quickPickPhoto?.() ?? null;
  if (photo) warmAskAreaQuickPick(photo);
}

/** Test seam: forgets a prefetch and a Cancel, so the next mark or prefetch starts again. */
export function resetAskAreaSelectorPrefetchForTests(): void { prefetching = null; resetAskAreaFinderQuestionForTests(); selectorAnswered = false; }

/** The selector's answer when its mask was a piece of the background: no mark, and no quick pick either. */
const UNCLEAR = new Float32Array(0);

/** The model's Point mask after {@link checkAskAreaPointMask}, or null when it is background. Unreadable pixels keep it. */
async function checkWithPhoto(options: PickObjectAtPointOptions, mask: Float32Array, click: AskAreaPoint): Promise<Float32Array | null> {
  try {
    // The pixels handed to the selector may have moved to its worker; a reader gives a fresh copy.
    const pixels = typeof options.sample === 'function' ? await options.sample() : options.sample;
    if (!pixels || pixels.data.buffer.byteLength === 0) return mask;
    return (await checkAskAreaPointMask(mask, options.docWidth, options.docHeight, pixels, click)).mask;
  } catch {
    return mask;
  }
}

/** All of the thing a second click was made on, or `found`, the click's own answer, when there is no more of it. */
async function wholeOnSecondClick(options: PickObjectAtPointOptions, found: Float32Array): Promise<Float32Array> {
  const { again, sampleKey } = options;
  if (!again || !sampleKey || typeof options.sample !== 'function') return found;
  try {
    const { askAreaWholeThing } = await import('./askAreaWholeThing');
    const pixels = await options.sample();
    const whole = pixels && await askAreaWholeThing({ ...options, found, mark: again, pixels, sampleKey });
    return whole ? noteAskAreaModelObject(whole) : found;
  } catch {
    return found;
  }
}

/** The on-device selector's mask, or null for "use the quick pick". Never throws. */
async function selectWithModel(options: PickObjectAtPointOptions, selector: NonNullable<PickObjectAtPointOptions['selector']>, onRefused: () => void): Promise<Float32Array | null> {
  const token = {};
  const { signal, release } = withDeclined(options.signal);
  noteAskAreaMarkStarted();
  try {
    const { selectAskObject } = await import('@/ui/canvas/segmentation-lazy/askObjectSelector');
    const select = () => selectAskObject({
      sampleKey: options.sampleKey ?? `pick:${anonymousSampleKeys += 1}`,
      read: options.sample, docWidth: options.docWidth, docHeight: options.docHeight,
      ...(options.sampleAt ? { readAt: options.sampleAt } : {}),
      points: selector.points, mode: selector.mode, signal,
      onProgress: (progress, cancel) => noteAskAreaSelectorProgress(token, progress, () => { cancel(); declineAskAreaFinder(); }),
    });
    let result = await select();
    // The worker is the one that knows whether the model is here and can run here, so the question comes only after it
    // said a download is all that is missing. The mark waits; Download goes on with it, Not Now leaves the quick pick.
    if (!result.ok && result.reason === 'not-allowed' && await askForAskAreaFinder(signal, selector.mode === 'click')) {
      noteAskAreaSelectorProgress(token, DOWNLOAD_ASKED, declineAskAreaFinder);
      result = await select();
    }
    if (!result.ok && (result.reason === 'offline' || result.reason === 'download-failed')) noteAskAreaFinderFailure(result.reason);
    if (!result.ok) {
      // The finder refused the click as the table or wall it landed on; the quick pick's answer decides the warning.
      if (result.reason === 'no-object' && selector.mode === 'click') onRefused();
      return null;
    }
    const click = selector.mode === 'click' ? selector.points[0] : undefined;
    // One click means one object: a separate thing beside the clicked one (a mug beside a spoon) is not marked.
    const mask = click ? keepClickedAskAreaPart(result.mask, options.docWidth, options.docHeight, click).mask : result.mask;
    if (!click || !options.onPickWarning) return noteAskAreaModelObject(mask);
    const { promptMaskTouchesBackground } = await import('@/lib/segmentation/sam2MaskSelection');
    if (promptMaskTouchesBackground(mask, options.docWidth, options.docHeight)) {
      // The table or wall the click landed on (three or more photo edges): marked, and said before Send.
      options.onPickWarning('background');
      return noteAskAreaModelObject(mask);
    }
    const checked = await checkWithPhoto(options, mask, click);
    if (signal.aborted) return null;
    if (!checked) {
      options.onPickWarning('unclear');
      return UNCLEAR;
    }
    // Background cleared between two things (a strip of table between a spoon and a mug) can leave them apart: the
    // mark is cut to the clicked one again.
    return await wholeOnSecondClick(options, noteAskAreaModelObject(checked === mask ? checked : keepClickedAskAreaPart(checked, options.docWidth, options.docHeight, click).mask));
  } catch {
    return null;
  } finally {
    release();
    endAskAreaSelectorDownload(token);
  }
}

export interface RefinePickedObjectOptions extends Pick<PickObjectAtPointOptions, 'sampleAt' | 'docWidth' | 'docHeight' | 'signal'> {
  /** The mask {@link pickObjectAtPoint} returned. */
  readonly mask: Float32Array;
  /** The key of that pick: the photo must still be the one the selector holds. */
  readonly sampleKey: string;
  readonly mode: 'click' | 'stroke';
  readonly points: readonly AskAreaPoint[];
}

/**
 * The outline of a picked object read again up close by the on-device selector, about a second of work, so callers run
 * it after the mark is on the photo. Null keeps the mark: a quick pick's mask, a photo the selector no longer holds,
 * an abort, or a refined outline that is not the same thing. Never throws and never downloads.
 */
export async function refinePickedObject(options: RefinePickedObjectOptions): Promise<Float32Array | null> {
  const { mask, docWidth, docHeight, points, mode, signal } = options;
  if (signal.aborted || !isAskAreaModelObject(mask)) return null;
  try {
    const { refineAskObject } = await import('@/ui/canvas/segmentation-lazy/askObjectSelector');
    const refined = await refineAskObject({
      mask, docWidth, docHeight, points, signal, sampleKey: options.sampleKey,
      ...(options.sampleAt ? { readAt: options.sampleAt } : {}),
    });
    if (!refined || signal.aborted) return null;
    const click = mode === 'click' ? points[0] : undefined;
    const part = click && keepClickedAskAreaPart(refined, docWidth, docHeight, click);
    // A thing that was marked in parts (a sofa under a throw, a bicycle behind its rider) keeps them all.
    const inParts = part && part.dropped > 0 && keepClickedAskAreaPart(mask, docWidth, docHeight, click).dropped > 0;
    return noteAskAreaModelObject(part && !inParts ? part.mask : refined);
  } catch {
    return null;
  }
}

/**
 * Cuts a clicked mark on a photo with a confirmed person to the single piece of clothing under the pointer
 * (shirt, skirt, trousers, dress, hat, shoes), strictly excluding skin, face, and hair. Returns `mask` unchanged
 * on non-people, subject confirmations, hover previews, or clicks on skin/hair.
 */
export async function refineClickedPersonClothingMask(
  mask: Float32Array,
  options: PickObjectAtPointOptions,
): Promise<{ readonly mask: Float32Array; readonly cutToPersonClothing: boolean }> {
  if (
    options.signal.aborted
    || options.excludePeople === true
    || Boolean(options.computeCutout)
    || Boolean(options.onFallbackRefused)
    || typeof window === 'undefined'
    || typeof Worker === 'undefined'
  ) {
    return { mask, cutToPersonClothing: false };
  }
  try {
    const pixels = typeof options.sample === 'function' ? await options.sample() : options.sample;
    if (!pixels || pixels.data.buffer.byteLength === 0 || options.signal.aborted) {
      return { mask, cutToPersonClothing: false };
    }
    const { width, height } = pixels;
    const data = pixels.data instanceof Uint8Array
      ? pixels.data
      : new Uint8Array(pixels.data.buffer, pixels.data.byteOffset, width * height * 4);
    const sample = { width, height, data };
    const cx = (options.docX * width) / options.docWidth;
    const cy = (options.docY * height) / options.docHeight;
    const side = Math.max(width, height) * 0.24;
    const fx = Math.max(0, Math.min(width - 1, Math.floor(cx - side / 2)));
    const fy = Math.max(0, Math.min(height - 1, Math.floor(cy - side / 2)));
    const focusBox = { x: fx, y: fy, width: Math.min(width - fx, Math.ceil(side)), height: Math.min(height - fy, Math.ceil(side)) };
    const [{ resolvePersonEvidence, trimMaskWithSkinHairExclude }, { runPeopleClassesWorker }, { askPreparationWorkerClient }] = await Promise.all([
      import('@/lib/automation/agent/creativePartner/regions/personRecolorParts'),
      import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient'),
      import('@/ui/canvas/agent/partner/askPreparationWorkerClient'),
    ]);
    if (options.signal.aborted) return { mask, cutToPersonClothing: false };
    const evidence = await resolvePersonEvidence(sample, runPeopleClassesWorker, options.signal, focusBox);
    if (!evidence.hasPerson || options.signal.aborted) return { mask, cutToPersonClothing: false };
    const picked = await askPreparationWorkerClient.pickPersonClothing({
      sample, docWidth: options.docWidth, docHeight: options.docHeight,
      docX: options.docX, docY: options.docY, evidence, signal: options.signal,
    });
    if (!picked || options.signal.aborted) return { mask, cutToPersonClothing: false };
    if (picked.clothingMask) return { mask: picked.clothingMask, cutToPersonClothing: true };
    if (picked.skinHairExclude) {
      const trimmed = trimMaskWithSkinHairExclude(mask, options.docWidth, options.docHeight, picked.skinHairExclude, picked.sampleWidth, picked.sampleHeight);
      if (trimmed) return { mask: trimmed, cutToPersonClothing: true };
    }
    return { mask, cutToPersonClothing: false };
  } catch {
    return { mask, cutToPersonClothing: false };
  }
}

/**
 * Picks the object or background under `(docX, docY)` using the on-device Subject/Background
 * segmenter combined with adaptive colour-connected component isolation. The work runs in the subject-cutout
 * worker; this thread only reads the pixels (once per photo revision) and receives the mask.
 */
export async function pickObjectAtPoint(options: PickObjectAtPointOptions): Promise<Float32Array | null> {
  const { docWidth, docHeight, docX, docY, signal } = options;
  if (
    signal.aborted
    || docWidth <= 0
    || docHeight <= 0
    || docX < 0
    || docY < 0
    || docX >= docWidth
    || docY >= docHeight
  ) {
    return null;
  }
  let quick: Promise<{ mask: Float32Array | null; fellBack: boolean } | null | undefined> | null = null;
  let refusedAsBackground = false;
  /** After the finder refused the click, the quick pick's mark is called background only if it is one (3+ edges). */
  const checked = async (mask: Float32Array | null): Promise<Float32Array | null> => {
    if (!refusedAsBackground || !mask || !options.onPickWarning || signal.aborted) return mask;
    const { promptMaskTouchesBackground } = await import('@/lib/segmentation/sam2MaskSelection');
    if (promptMaskTouchesBackground(mask, docWidth, docHeight)) options.onPickWarning('background');
    return mask;
  };
  if (options.selector && selectorAvailable(options)) {
    // The quick pick runs beside the selector only for a caller that shows it, only from a reader (pixels handed over as
    // an array move to the worker and could not be read again), and only until the selector has answered once: a warm
    // selector beats it, and a pick nobody uses would hold the worker Brush shares. Cancelling it instead would drop
    // the worker and leave the next quick pick cold.
    if (!selectorAnswered && options.onQuickPick && typeof options.sample === 'function' && canPickInWorker(options)) {
      const onQuickPick = options.onQuickPick;
      quick = pickInWorker(options);
      void quick.then((picked) => { if (picked?.mask && !picked.fellBack && !signal.aborted) onQuickPick(picked.mask); });
    }
    const selected = await selectWithModel(options, options.selector, () => { refusedAsBackground = true; });
    if (signal.aborted) return null;
    if (selected === UNCLEAR) return null;
    if (selected) {
      selectorAnswered = true;
      const cut = await refineClickedPersonClothingMask(selected, options);
      return cut.mask;
    }
  }
  if (canPickInWorker(options)) {
    const picked = await (quick ?? pickInWorker(options));
    if (picked !== undefined) {
      if (!picked || signal.aborted) return null;
      if (picked.fellBack && options.onFallbackRefused) {
        options.onFallbackRefused();
        return null;
      }
      const res = await checked(picked.mask);
      return res ? (await refineClickedPersonClothingMask(res, options)).mask : null;
    }
  }
  const sample = typeof options.sample === 'function' ? await options.sample() : options.sample;
  if (!sample || sample.width <= 0 || sample.height <= 0) {
    if (!signal.aborted) options.onNoSample?.();
    return null;
  }
  const { isolatePointedObjectMask } = await import('@/ui/projects/marketplace-batch-lazy/pointObjectCutout');
  if (signal.aborted) return null;
  let fellBack = false;
  const mask = await isolatePointedObjectMask({
    ...options,
    sample,
    preferWholeSubject: Boolean(options.onFallbackRefused),
    defaultFeatherRadiusPx: defaultFeatherRadius(docWidth, docHeight),
    featherMask: (mask, width, height, featherRadiusPx) =>
      ensureFeatheredAreaMask(mask, width, height, { featherRadiusPx }),
    fallbackSpot: (wx, wy, radiusPx, width, height) => {
      fellBack = true;
      return rasterizeRoughBrushStroke([{ x: wx, y: wy }], radiusPx, width, height);
    },
  });
  if (fellBack && options.onFallbackRefused) {
    if (!signal.aborted) options.onFallbackRefused();
    return null;
  }
  return checked(mask);
}
