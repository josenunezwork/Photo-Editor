/** The whole thing under one click with Quick Selection. Loaded at the first such click; all of it on this device. */
import type { Compositor } from '@/engine/Compositor';
import type { ObjectOutline } from '@/lib/selection/objectMark';
import type { SubjectFinishPorts } from '@/lib/selection/subjectFinish';
import { readPreparedLook } from '@/lib/selection/preparedSubjectLook';
import { subjectPhotoContentKey } from '@/lib/selection/subjectPhotoKey';
import { subjectAlphaSelection } from '@/lib/selection/subjectSelection';
import type { Document } from '@/model/Document';
import { createId } from '@/model/Layer';
import type { Selection } from '@/model/Selection';

import { runThingUnderClickWorker, type ToldThing } from './subjectCutoutWorkerClient';
import { photoToRead, placeOnPhoto } from './subjectOneLayer';
import { createCanvasSubjectSelection } from './subjectSelectionCanvas';
import { closerByFinder, nameForFinder, outlineByFinder, readPhotoForFinder, wholeByFinder, type PhotoForFinder } from './thingByFinder';

/** A wider enclosing reading offered for a second click at the same spot, either ready or refined on demand. */
export type LargerReading = Selection | ((signal: AbortSignal) => Promise<Selection | null>);

/** Longest side of the photo the thing is looked for in; its edge is then drawn at the photo's own size. */
const LOOK_EDGE = 1500;
/** Places across the photo's longer side at which a thing and the photo's subject are held against each other. */
const PLACES = 600;
/** The photo's subject is meant instead when what was found is at most this share of it, lies wholly inside it, and shares this much of its outline with it: the upper of a shoe, but not a cup on a tray. */
const PART = 0.9, WITHIN = 0.99, SHARED = 0.4;
/** Less than this is missing from the object finder's thing: a sole it bit a piece off. */
const BITTEN = 0.99;
/** Above 4 MP, convert alpha masks to `Selection` in yielded slices so 24 MP clicks never block paint frames. */
const CHUNKED_MASK_PIXELS = 4_000_000;
const CHUNK_SLICE_PIXELS = 6_000_000;

const yieldPaintFrame = () => new Promise<void>((resolve) => {
  if (typeof requestAnimationFrame === 'function' && (typeof document === 'undefined' || !document.hidden)) {
    requestAnimationFrame(() => setTimeout(resolve, 0));
  } else {
    setTimeout(resolve, 0);
  }
});

async function selectionOfAsync(width: number, height: number, alpha: Uint8Array | null | undefined, signal: AbortSignal): Promise<Selection | null> {
  if (!alpha || signal.aborted || alpha.length !== width * height) return null;
  if (alpha.length <= CHUNKED_MASK_PIXELS) {
    const own = subjectAlphaSelection(width, height, alpha);
    return own.bounds ? own : null;
  }
  const data = new Float32Array(alpha.length);
  let minX = width, minY = height, maxX = -1, maxY = -1;
  const rowsPerChunk = Math.max(1, Math.floor(CHUNK_SLICE_PIXELS / Math.max(1, width)));
  for (let startY = 0; startY < height; startY += rowsPerChunk) {
    if (signal.aborted) return null;
    const endY = Math.min(height, startY + rowsPerChunk);
    for (let y = startY; y < endY; y += 1) {
      const row = y * width;
      for (let x = 0; x < width; x += 1) {
        const a = alpha[row + x]! / 255;
        data[row + x] = a;
        if (a === 0) continue;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        maxY = y;
      }
    }
    if (endY < height) await yieldPaintFrame();
  }
  if (signal.aborted || maxX < 0) return null;
  return { id: createId('selection'), width, height, data, feather: 0, bounds: { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 } };
}

interface GridOverlap {
  readonly area: number;
  readonly whole: number;
  readonly inside: number;
  readonly outline: number;
  readonly shared: number;
}

/** Measures area, containment, and shared outline on the downsampled `PLACES` grid (never scanning 24M floats on the main thread). */
function compareOnGrid(subject: Selection, thing: Selection): GridOverlap {
  const { height, width } = thing, scale = Math.min(1, PLACES / Math.max(width, height)), w = Math.round(width * scale), h = Math.round(height * scale), reach = 3;
  const read = ({ data }: Selection) => Uint8Array.from({ length: w * h }, (_, i) => Number(data[Math.floor((Math.floor(i / w) + 0.5) * height / h) * width + Math.floor((i % w + 0.5) * width / w)]! >= 0.5));
  const on = read(thing), all = read(subject);
  let area = 0, whole = 0, inside = 0, outline = 0, shared = 0;
  for (let y = reach; y < h - reach; y += 1) for (let x = reach; x < w - reach; x += 1) {
    const i = y * w + x;
    whole += all[i]!;
    if (!on[i]) continue;
    area += 1; inside += all[i]!;
    if (on[i - 1] && on[i + 1] && on[i - w] && on[i + w]) continue;
    outline += 1;
    shared += Number([-reach, reach, -reach * w, reach * w].some(by => !all[i + by]));
  }
  return { area, whole, inside, outline, shared };
}

/** Whether `thing` is only a part of `subject`. */
const isPartOf = (cmp: GridOverlap, most: number): boolean => cmp.area <= cmp.whole * most && cmp.inside >= cmp.area * WITHIN && cmp.shared >= cmp.outline * SHARED;
/** Whether `subject` genuinely encloses `thing` and is meaningfully larger for a second-click expansion. */
const enclosesLarger = (cmp: GridOverlap): boolean => cmp.area > 0 && cmp.whole >= cmp.area * 1.25 && cmp.inside >= cmp.area * 0.9;

/** Select Subject's own finder, kept for the open canvas so that a second click on the same photo does not wait for it again. */
let finder: { readonly compositor: Compositor; readonly service: ReturnType<typeof createCanvasSubjectSelection> } | null = null;
let drawn: () => void = () => undefined;
/** The search for the subject that is under way: one that was stopped still ends, and until then another is refused. */
let searching: Promise<unknown> = Promise.resolve();

/** The photo's subject as Select Subject would take it, where it is sure of it; null otherwise. Nothing is selected by it. */
async function findSubject(compositor: Compositor, signal: AbortSignal): Promise<Selection | null> {
  await searching;
  if (signal.aborted) return null;
  if (finder?.compositor !== compositor) {
    finder?.service.dispose();
    finder = { compositor, service: createCanvasSubjectSelection(() => compositor, () => false, () => undefined, () => drawn()) };
  }
  let subject: Selection | null = null;
  const search = finder.service.select('subject', 'replace', signal, undefined, {
    accept: (_, selection, doubt) => { if (!doubt) subject = selection; return true; }, action: '', backdrop: null, refused: () => undefined,
  });
  searching = search.catch(() => undefined);
  await search;
  return subject;
}

const photoForFinder = (compositor: Compositor, photo: Document, readAt: PhotoForFinder['readAt']): PhotoForFinder => ({ name: nameForFinder(compositor, photo), width: photo.width, height: photo.height, readAt });

interface CachedPreview {
  readonly key: string;
  readonly averaged: boolean;
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

/** Per-compositor 1500 px preview cache keyed by compositor witness + content key; cleared when a photo closes. */
const cachedPreviews = new WeakMap<Compositor, CachedPreview>();

/** Gets the photo ready for the first click where the object finder is on this device; `signal` ends that when the photo is closed. */
export async function prepareThingAtClick(compositor: Compositor, document: Document, onDrawn: () => void, signal?: AbortSignal): Promise<void> {
  signal?.addEventListener('abort', () => { cachedPreviews.delete(compositor); }, { once: true });
  const photo: Document = { ...document, selection: null };
  await readPhotoForFinder(photoForFinder(compositor, photo, async (edge) => { const read = await compositor.captureCompositeSampleAsync(photo, edge, signal, undefined, true); onDrawn(); return read; }), signal);
}

/**
 * Shows what stands under a document pixel as soon as it is found. Where the object finder is on this device, that is its
 * answer with a quick edge, and then the same thing with a fine one; color and edge tell only whether it is part of something larger. Without the finder it
 * is what color and edge tell. Either way the photo's subject takes its place where that was only a part of it, or is offered
 * on a second click at the same place when it is a larger enclosing reading. Shows nothing where nothing stands apart.
 * `onDrawn` is told after each look at the photo, which uses the canvas's own GPU.
 */
export async function findThingAtClick(
  compositor: Compositor,
  document: Document,
  { x, y }: { readonly x: number; readonly y: number },
  show: (thing: Selection, larger?: LargerReading | null) => void,
  onDrawn: () => void,
  signal: AbortSignal,
): Promise<void> {
  const { height, width } = document, photo: Document = { ...document, selection: null };
  if (x < 0 || y < 0 || x >= width || y >= height) return;
  drawn = onDrawn;
  const previewKey = `${nameForFinder(compositor, photo)}#${subjectPhotoContentKey(photo, compositor)}`;
  /** `averaged`: every pixel counts in the smaller photo. The finder tells less in a jagged one. */
  const sample = async (edge: number, averaged = false, activeSignal = signal) => {
    if (activeSignal.aborted) return null;
    const cached = edge === LOOK_EDGE ? cachedPreviews.get(compositor) : undefined;
    if (cached && cached.key === previewKey && cached.averaged === averaged) {
      return { width: cached.width, height: cached.height, data: cached.data.slice() };
    }
    const read = await compositor.captureCompositeSampleAsync(photo, edge, activeSignal, undefined, averaged);
    onDrawn();
    if (activeSignal.aborted || !read) return null;
    if (edge === LOOK_EDGE) cachedPreviews.set(compositor, { key: previewKey, averaged, width: read.width, height: read.height, data: new Uint8Array(read.data) });
    return read;
  };
  const portsOf = (w: number, h: number, activeSignal = signal): SubjectFinishPorts => ({
    preview: () => sample(LOOK_EDGE, false, activeSignal), full: () => sample(Math.max(w, h), w !== width, activeSignal),
    part: async (part) => {
      const read = activeSignal.aborted ? null : await compositor.readCompositeRegionPixelsSrgbAsync(photo, part, activeSignal);
      onDrawn();
      return read;
    },
    refine: async (seed, grid) => {
      const fitted = activeSignal.aborted || w !== width ? null : await compositor.refineSubjectCutoutGpu(photo, seed, grid, activeSignal);
      onDrawn();
      return fitted;
    },
  });
  /** The smaller photo is read once for all looks with the finder, which so reach the worker in the order they are asked in; it takes the pixels it is handed. */
  let averaged: ReturnType<typeof sample> | null = null;
  const preview = async () => { const read = await (averaged ??= sample(LOOK_EDGE, true)); return read && { ...read, data: read.data.slice() }; };
  /** A worker that broke off is no answer: the look is asked for once more, of a new one. */
  const look = async (told?: ToldThing, w = width, h = height, withLarger = false, activeSignal = signal) => {
    const ask = () => runThingUnderClickWorker(x / width, y / height, withLarger, w, h, { ...portsOf(w, h, activeSignal), ...(told || w !== width ? { preview } : {}) }, activeSignal, told);
    return ask().catch(() => (activeSignal.aborted ? null : ask())).catch(() => null);
  };
  /** Refines the wider reading on demand when the person clicks the same spot a second time; rejects candidates that do not genuinely enclose and enlarge `baseThing`. */
  const lazyLarger = (baseThing: Selection): LargerReading => async (expandSignal) => {
    const found = await look(undefined, width, height, true, expandSignal);
    const resolved = await selectionOfAsync(width, height, found?.larger, expandSignal);
    return resolved && enclosesLarger(compareOnGrid(resolved, baseThing)) ? resolved : null;
  };
  const seen = photoForFinder(compositor, photo, edge => sample(edge, true)), closer = (outline: ObjectOutline) => closerByFinder(seen, outline, { x, y }, signal).catch(() => null);
  // The finder is waited for however long it takes to start: with another look shown first, the same click gave one thing on a rested finder and another on one just started.
  const outline = await outlineByFinder(seen, { x, y }, signal).catch(() => null);
  let thing: Selection | null = null, larger: LargerReading | null = null, marked: Uint8Array | null = null;
  if (signal.aborted) return;
  if (!outline) {
    // Request only `thing` on click 1; refine `larger` lazily on click 2 so click 1 never allocates or settles a second 24 MP mask.
    const found = await look(undefined, width, height, false);
    thing = await selectionOfAsync(width, height, found?.thing, signal);
    larger = found?.hasLarger && thing ? lazyLarger(thing) : null;
    if (thing) show(thing, larger);
  }
  if (outline) {
    // What color and edge tell is only held against the finder's looks, so the smaller photo is enough. The finder looks from close by meanwhile, in a worker of its own.
    const scale = Math.min(1, LOOK_EDGE / Math.max(width, height)), w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
    const nearer = closer(outline), drafted = look({ outline }), byColor = look(undefined, w, h), draft = await drafted, shown = await selectionOfAsync(width, height, draft?.thing, signal);
    if (draft?.drawn && shown) {
      show(shown);
      const [near, plain] = await Promise.all([nearer, byColor]), own = plain && { alpha: plain.thing, width: w, height: h };
      const fine = await look({ marked: draft.drawn, own, close: near ?? draft.drawn });
      marked = fine?.thing ?? null;
      thing = await selectionOfAsync(width, height, marked, signal) ?? shown;
      larger = plain?.hasLarger ? lazyLarger(thing) : null;
      show(thing, larger);
      // One cushion, where color and edge tell the sofa: only then is the finder asked whether there is more of it.
      const all = own && fine?.inLarger && !signal.aborted ? await wholeByFinder(seen, outline, own, signal).catch(() => null) : null;
      const [allClose, allDraft] = all ? await Promise.all([closer(all), look({ outline: all })]) : [null, null];
      const allFine = allDraft?.drawn && await look({ marked: allDraft.drawn, own, close: allClose ?? allDraft.drawn });
      const whole = await selectionOfAsync(width, height, allFine?.thing, signal);
      if (allFine && whole) {
        const cmp = compareOnGrid(whole, thing);
        if (cmp.whole > cmp.area) {
          marked = allFine.thing;
          thing = whole;
          larger = null;
          show(thing);
        }
      }
    }
  }
  // Use the product finder's outline immediately when already prepared in memory (matching `photoToRead` for multi-layer documents),
  // and stop when a prepared look already concluded unsure / no subject instead of re-running Select Subject.
  const target = photoToRead(document, compositor);
  const prepared = readPreparedLook(compositor, subjectPhotoContentKey(target.document, compositor));
  let subject: Selection | null = null;
  if (prepared) {
    if (prepared.alpha && !prepared.unsure && prepared.alpha.length === target.document.width * target.document.height) {
      const own = await selectionOfAsync(target.document.width, target.document.height, prepared.alpha, signal);
      subject = own && target.layer ? placeOnPhoto(own, target.layer, document, false) : own;
    }
  } else {
    subject = await findSubject(compositor, signal).catch(() => null);
  }
  if (signal.aborted || subject?.width !== width || subject.height !== height || !(subject.data[Math.floor(y) * width + Math.floor(x)]! >= 0.5)) return;
  if (!thing) { show(subject); return; }
  const cmp = compareOnGrid(subject, thing);
  if (!marked) {
    if (isPartOf(cmp, PART)) { show(subject); return; }
    if (!larger && enclosesLarger(cmp)) show(thing, subject);
    return;
  }
  if (isPartOf(cmp, BITTEN)) {
    // The finder's thing gets back what it lacks of the subject, but not the shade at the subject's foot.
    const all = Uint8Array.from(subject.data, v => Math.round(v * 255)), now: ObjectOutline = { alpha: marked, width, height };
    const whole = await selectionOfAsync(width, height, (await look({ marked: now, own: { alpha: all, width, height }, close: now, isDrawn: true }))?.thing, signal);
    if (whole) show(whole);
    return;
  }
  if (!larger && enclosesLarger(cmp)) show(thing, subject);
}
