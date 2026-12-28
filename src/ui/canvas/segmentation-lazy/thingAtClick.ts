/** The whole thing under one click with Quick Selection. Loaded at the first such click; all of it on this device. */
import type { Compositor } from '@/engine/Compositor';
import type { ObjectOutline } from '@/lib/selection/objectMark';
import { subjectAlphaSelection } from '@/lib/selection/subjectSelection';
import type { Document } from '@/model/Document';
import type { Selection } from '@/model/Selection';

import { runThingUnderClickWorker, type ToldThing } from './subjectCutoutWorkerClient';
import { createCanvasSubjectSelection } from './subjectSelectionCanvas';
import { closerByFinder, nameForFinder, outlineByFinder, readPhotoForFinder, wholeByFinder, type PhotoForFinder } from './thingByFinder';

/** Longest side of the photo the thing is looked for in; its edge is then drawn at the photo's own size. */
const LOOK_EDGE = 1500;
/** Places across the photo's longer side at which a thing and the photo's subject are held against each other. */
const PLACES = 600;
/** The photo's subject is meant instead when what was found is at most this share of it, lies wholly inside it, and shares this much of its outline with it: the upper of a shoe, but not a cup on a tray. */
const PART = 0.9, WITHIN = 0.99, SHARED = 0.4;
/** Less than this is missing from the object finder's thing: a sole it bit a piece off. */
const BITTEN = 0.99;
/** How long the object finder is waited for before the thing is shown without it, in milliseconds: it needs that once it has read the photo, and seconds when it has yet to start. */
const FINDER_WAIT = 500;

const areaOf = ({ data }: Selection): number => data.reduce((sum, v) => sum + Number(v >= 0.5), 0);

/** Whether `thing` is only a part of the subject. */
function isPartOf(subject: Selection, thing: Selection, most: number): boolean {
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
  return area <= whole * most && inside >= area * WITHIN && shared >= outline * SHARED;
}

/** Select Subject's own finder, kept for the open canvas so that a second click on the same photo does not wait for it again. */
let finder: { readonly compositor: Compositor; readonly service: ReturnType<typeof createCanvasSubjectSelection> } | null = null;
let drawn: () => void = () => undefined;

/** The photo's subject as Select Subject would take it, where it is sure of it; null otherwise. Nothing is selected by it. */
async function findSubject(compositor: Compositor, signal: AbortSignal): Promise<Selection | null> {
  if (finder?.compositor !== compositor) {
    finder?.service.dispose();
    finder = { compositor, service: createCanvasSubjectSelection(() => compositor, () => false, () => undefined, () => drawn()) };
  }
  let subject: Selection | null = null;
  await finder.service.select('subject', 'replace', signal, undefined, {
    accept: (_, selection, doubt) => { if (!doubt) subject = selection; return true; }, action: '', backdrop: null, refused: () => undefined,
  });
  return subject;
}

const photoForFinder = (compositor: Compositor, photo: Document, readAt: PhotoForFinder['readAt']): PhotoForFinder => ({ name: nameForFinder(compositor, photo), width: photo.width, height: photo.height, readAt });

/** Gets the photo ready for the first click where the object finder is on this device; `signal` ends that when the photo is closed. */
export async function prepareThingAtClick(compositor: Compositor, document: Document, onDrawn: () => void, signal?: AbortSignal): Promise<void> {
  const photo: Document = { ...document, selection: null };
  await readPhotoForFinder(photoForFinder(compositor, photo, async (edge) => { const read = await compositor.captureCompositeSampleAsync(photo, edge, signal, undefined, true); onDrawn(); return read; }), signal);
}

/**
 * Shows what stands under a document pixel as soon as it is found. Where the object finder is on this device, that is its
 * answer with a quick edge, and then the same thing with a fine one, in each place as the finder or as color and edge tell it better. Without the finder it
 * is what color and edge tell. Either way the photo's subject takes its place where that was only a part of it. Shows nothing
 * where nothing stands apart. `onDrawn` is told after each look at the photo, which uses the canvas's own GPU.
 */
export async function findThingAtClick(compositor: Compositor, document: Document, { x, y }: { readonly x: number; readonly y: number }, show: (thing: Selection) => void, onDrawn: () => void, signal: AbortSignal): Promise<void> {
  const { height, width } = document, photo: Document = { ...document, selection: null };
  if (x < 0 || y < 0 || x >= width || y >= height) return;
  drawn = onDrawn;
  /** `averaged`: every pixel counts in the smaller photo. The finder tells less in a jagged one. */
  const sample = async (edge: number, averaged = false) => {
    if (signal.aborted) return null;
    const read = await compositor.captureCompositeSampleAsync(photo, edge, signal, undefined, averaged);
    onDrawn();
    return signal.aborted ? null : read;
  };
  const look = (told?: ToldThing) => runThingUnderClickWorker(x / width, y / height, false, width, height, {
    preview: () => sample(LOOK_EDGE, told !== undefined), full: () => sample(Math.max(width, height)),
    refine: async (seed, grid) => {
      const fitted = signal.aborted ? null : await compositor.refineSubjectCutoutGpu(photo, seed, grid, signal);
      onDrawn();
      return fitted;
    },
  }, signal, told).catch(() => null);
  const cut = async (told?: ToldThing) => (await look(told))?.thing ?? null;
  const selectionOf = (thing: Uint8Array | null): Selection | null => {
    const own = thing && !signal.aborted ? subjectAlphaSelection(width, height, thing) : null;
    return own?.bounds ? own : null;
  };
  const seen = photoForFinder(compositor, photo, edge => sample(edge, true)), closer = (outline: ObjectOutline) => closerByFinder(seen, outline, { x, y }, signal).catch(() => null);
  const byFinder = outlineByFinder(seen, { x, y }, signal).catch(() => null);
  let outline = await Promise.race([byFinder, new Promise<'late'>(resolve => { setTimeout(() => { resolve('late'); }, FINDER_WAIT); })]);
  let thing: Selection | null = null, marked: Uint8Array | null = null, close: ObjectOutline | null = null;
  if (outline === 'late' || !outline) {
    thing = selectionOf(await cut());
    if (thing) show(thing);
    outline = await byFinder;
  }
  if (signal.aborted) return;
  if (outline) {
    const draft = selectionOf(await cut({ outline, draft: true }));
    if (draft) {
      show(draft);
      close = await closer(outline);
      const fine = await look({ outline, ...(close ? { close } : {}) });
      marked = fine?.thing ?? null;
      thing = selectionOf(marked) ?? draft;
      show(thing);
      // One cushion, where color and edge tell the sofa: only then is the finder asked whether there is more of it.
      const all = fine?.inLarger && !signal.aborted ? await wholeByFinder(seen, outline, fine.inLarger, signal).catch(() => null) : null, allClose = all && await closer(all);
      const allCut = all && await cut({ outline: all, ...(allClose ? { close: allClose } : {}) }), whole = selectionOf(allCut);
      if (whole && areaOf(whole) > areaOf(thing)) { marked = allCut; close = allClose; thing = whole; show(thing); }
    }
  }
  const subject = await findSubject(compositor, signal).catch(() => null);
  if (signal.aborted || subject?.width !== width || subject.height !== height || !(subject.data[Math.floor(y) * width + Math.floor(x)]! >= 0.5)) return;
  if (!thing || !marked) { if (!thing || isPartOf(subject, thing, PART)) show(subject); return; }
  if (!isPartOf(subject, thing, BITTEN)) return;
  // The finder's thing gets back what it lacks of the subject, but not the shade at the subject's foot.
  const all = Uint8Array.from(subject.data, v => Math.round(v * 255)), whole = selectionOf(await cut({ marked, own: all, ...(close ? { close: { alpha: marked, width, height } } : {}) }));
  if (whole) show(whole);
}
