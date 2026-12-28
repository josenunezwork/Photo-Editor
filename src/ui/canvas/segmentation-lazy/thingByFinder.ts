/**
 * The thing at a place of a photo as the object finder behind Ask's Point outlines it: it knows a watch with its strap, where
 * color and edge end at the dial. Only where the finder lies on this device already; nothing here asks for it or downloads it.
 */
import type { Compositor } from '@/engine/Compositor';
import { touched } from '@/lib/hand/touched';
import { clickContactSeeds } from '@/lib/segmentation/sam2MaskSelection';
import { promptObjectModelAllowed } from '@/lib/segmentation/promptObjectModelChoice';
import type { ObjectOutline } from '@/lib/selection/objectMark';
import { between } from '@/lib/selection/betweenCells';
import { piecesBeside } from '@/lib/selection/piecesBeside';
import type { Document } from '@/model/Document';

import { ASK_OBJECT_SELECTOR_EDGE, askObjectSelectorDeclined, askObjectSelectorWorkSize } from './askObjectSelector';
import { promptSegmentationClient } from './promptSegmentationClient';
import type { PromptFrame } from './promptSegmentationProtocol';

interface Pixels { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }
export interface PhotoForFinder {
  /** The finder keeps what it has read of a photo for as long as it is asked by the same name. */
  readonly name: string;
  readonly width: number;
  readonly height: number;
  /** The photo at most `edge` pixels long. */
  readAt(edge: number): Promise<Pixels | null>;
}

let last: { readonly compositor: Compositor; readonly witness: NonNullable<ReturnType<Compositor['captureCompositeReadbackWitness']>>; readonly name: string } | null = null, looks = 0;
/** The name of a photo as it looks now. A selection makes a new revision of the document but leaves its pixels, and so keeps the name. The first one is that of Ask's Point. */
export function nameForFinder(compositor: Compositor, photo: Document): string {
  if (last?.compositor === compositor && compositor.compositeReadbackWitnessMatches(last.witness, photo)) return last.name;
  const witness = compositor.captureCompositeReadbackWitness(photo), first = `${photo.id}:${photo.revision}:${ASK_OBJECT_SELECTOR_EDGE}`;
  // Drawn anew without a new revision, as while a large photo still arrives: what was read before is not this look of it.
  const name = witness && last?.name.startsWith(first) ? `${first}:${(looks += 1).toString()}` : first;
  last = witness && { compositor, witness, name };
  return name;
}

const frameOf = async ({ readAt }: PhotoForFinder, edge: number): Promise<PromptFrame | null> => {
  const read = await readAt(edge);
  return read && { width: read.width, height: read.height, rgba: new Uint8Array(read.data.buffer, read.data.byteOffset, read.data.byteLength) };
};
/** The person's yes comes first: without it the finder is not here, and asking its worker would only cost time. */
const isHere = async (): Promise<boolean> => promptObjectModelAllowed() && !askObjectSelectorDeclined() && await promptSegmentationClient().isCached();

/** Answers that say nothing about the photo: it is not held, or the finder broke off and starts anew when it is asked again. */
const NO_ANSWER: readonly string[] = ['not-encoded', 'failed', 'offline'];
/** Asks the finder about a photo it has read. It holds one at a time, and Ask may give it another at any moment: then it reads this one again. */
async function askHeld<T extends { readonly ok: true } | { readonly ok: false; readonly reason: string }>(photo: PhotoForFinder, ask: () => Promise<T>): Promise<T> {
  let answer = await ask();
  for (let again = 0; again < 2 && !answer.ok && NO_ANSWER.includes(answer.reason); again += 1) {
    const frame = await frameOf(photo, ASK_OBJECT_SELECTOR_EDGE);
    if (!frame) break;
    await promptSegmentationClient().encode({ sampleKey: photo.name, frame, transfer: true, mayDownload: false });
    answer = await ask();
  }
  return answer;
}

/** Cells along each side of the grid on which the finder is asked what lies beyond a thing's ends, and whether it holds the photo. */
const ENDS = 256;

/** Lets the finder read the photo ahead of a click, where it does not hold it, or no longer: it is put away after a while unused. `signal` ends that when the photo is closed. */
export async function readPhotoForFinder(photo: PhotoForFinder, signal?: AbortSignal): Promise<void> {
  if (!await isHere() || signal?.aborted) return;
  // Closed while it is read, the photo is not given to the finder.
  const open: PhotoForFinder = { ...photo, readAt: async (edge) => { const read = await photo.readAt(edge); return signal?.aborted ? null : read; } };
  // Any question will do, and the answer to the first one is the slowest.
  await askHeld(open, () => promptSegmentationClient().decode({ sampleKey: photo.name, mode: 'stroke', points: [{ x: ENDS / 2, y: ENDS / 2 }], output: { width: ENDS, height: ENDS }, ...(signal ? { signal } : {}) }));
}

/** What it answers there is the same thing with one more part where it has this much of the thing, adds this much of it, and the part sits on it over this much of its own width. */
const SAME = 0.9, ADDS = [0.03, 0.6] as const, SITS = 0.5;
/** How far such a part may reach out beside the thing, in cells: a cap does not, the table does. */
const BESIDE = 3;
/** Adds the cap of a bottle, which the finder leaves out when it is asked at the bottle and has with all of it when it is asked at the cap. */
async function addEnds(photo: PhotoForFinder, alpha: Uint8Array, width: number, height: number, at: { readonly x: number; readonly y: number }, signal: AbortSignal): Promise<void> {
  const size = { width: ENDS, height: ENDS }, on = Uint8Array.from({ length: ENDS * ENDS }, (_, i) => Number(alpha[Math.floor((Math.floor(i / ENDS) + 0.5) * height / ENDS) * width + Math.floor((i % ENDS + 0.5) * width / ENDS)]! >= 128));
  const boxOf = (cells: Uint8Array) => {
    let area = 0, l = ENDS, r = -1, t = ENDS, b = -1;
    cells.forEach((v, i) => { if (v) { const x = i % ENDS, y = Math.floor(i / ENDS); area += 1; l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); b = y; } });
    return { area, l, r, t, b };
  };
  const thing = boxOf(on), pieceAt = async (point: { readonly x: number; readonly y: number }, output: { readonly width: number; readonly height: number }) => {
    const told = signal.aborted ? null : await askHeld(photo, () => promptSegmentationClient().decode({ sampleKey: photo.name, mode: 'stroke', points: [{ x: point.x * output.width / ENDS, y: point.y * output.height / ENDS }], output, signal }));
    return told?.ok ? told.value.alpha : null;
  };
  for (const end of clickContactSeeds(Float32Array.from(on, v => v - 0.5), { x: at.x * ENDS / width, y: at.y * ENDS / height }, ENDS, ENDS)) {
    const piece = await pieceAt(end, size);
    if (!piece || piece.reduce((sum, v, i) => sum + Number(v >= 128 && on[i]), 0) < thing.area * SAME) continue;
    const part = touched(Float32Array.from(piece, (v, i) => Number(v >= 128 && !on[i])), ENDS, end), more = new Uint8Array(ENDS * ENDS);
    part?.data.forEach((v, i) => { if (v) more[(Math.floor(i / part.rect.w) + part.rect.y) * ENDS + i % part.rect.w + part.rect.x] = 1; });
    const { area, b, l, r, t } = boxOf(more), upright = t < thing.t || b > thing.b;
    if (area < thing.area * ADDS[0] || area > thing.area * ADDS[1] || [l, t].some(v => v === 0) || [r, b].some(v => v === ENDS - 1)) continue;
    if (upright ? l < thing.l - BESIDE || r > thing.r + BESIDE : t < thing.t - BESIDE || b > thing.b + BESIDE) continue;
    const sits = new Set<number>();
    more.forEach((v, i) => { if (v && (upright ? [i - ENDS, i + ENDS] : [i - 1, i + 1]).some(j => on[j])) sits.add(upright ? i % ENDS : Math.floor(i / ENDS)); });
    if (sits.size < (upright ? r - l + 1 : b - t + 1) * SITS) continue;
    (await pieceAt(end, { width, height }))?.forEach((v, i) => { if (v >= 128) alpha[i] = 255; });
  }
}

/** Longest side of the photo in which it is looked at what stands beside a thing. */
const BESIDE_EDGE = 400;
/** Adds what the finder leaves out when it is asked at the thing, and has with the thing when it is asked there: the cup, where the click hit the coffee. */
async function addBeside(photo: PhotoForFinder, alpha: Uint8Array, width: number, height: number, at: { readonly x: number; readonly y: number }, signal: AbortSignal): Promise<void> {
  const look = signal.aborted ? null : await photo.readAt(BESIDE_EDGE);
  if (!look) return;
  const { height: h, width: w } = look, on = new Uint8Array(w * h), inSmall = (i: number): number => Math.floor((Math.floor(i / width) + 0.5) * h / height) * w + Math.floor((i % width + 0.5) * w / width);
  const thing = touched(Float32Array.from(on, (_, i) => Number(alpha[Math.floor((Math.floor(i / w) + 0.5) * height / h) * width + Math.floor((i % w + 0.5) * width / w)]! >= 128)), w, { x: at.x * w / width, y: at.y * h / height });
  thing?.data.forEach((v, i) => { if (v) on[(Math.floor(i / thing.rect.w) + thing.rect.y) * w + i % thing.rect.w + thing.rect.x] = 1; });
  const beside = piecesBeside(on, look);
  for (const place of beside?.places ?? []) {
    const ask = async (output: { readonly width: number; readonly height: number }) => {
      const told = signal.aborted ? null : await askHeld(photo, () => promptSegmentationClient().decode({ sampleKey: photo.name, mode: 'stroke', points: [{ x: place.x * output.width / w, y: place.y * output.height / h }], output, signal }));
      return told?.ok ? told.value.alpha : null;
    };
    const answer = await ask({ width: w, height: h }), piece = answer && beside!.added(answer, place);
    if (piece) (await ask({ width, height }))?.forEach((v, i) => { if (v >= 128 && (piece[inSmall(i)] || on[inSmall(i)])) alpha[i] = 255; });
  }
}

/** The thing at a place (in the photo's pixels), hard, on the finder's own grid; null where the finder is not here or finds nothing that the place lies in. */
export async function outlineByFinder(photo: PhotoForFinder, { x, y }: { readonly x: number; readonly y: number }, signal: AbortSignal): Promise<ObjectOutline | null> {
  if (!await isHere() || signal.aborted) return null;
  const { height, width } = askObjectSelectorWorkSize(photo.width, photo.height), at = { x: Math.min(width - 0.001, x * width / photo.width), y: Math.min(height - 0.001, y * height / photo.height) };
  const found = await askHeld(photo, () => promptSegmentationClient().select({
    sampleKey: photo.name, points: [at], mode: 'click', output: { width, height }, signal, mayDownload: false, frameOwned: true,
    frame: async () => { const frame = await frameOf(photo, ASK_OBJECT_SELECTOR_EDGE); if (!frame) throw new Error('no pixels'); return frame; },
    ...(Math.max(photo.width, photo.height) > ASK_OBJECT_SELECTOR_EDGE ? { source: (edge: number) => frameOf(photo, edge) } : {}),
  }));
  const told = found.ok ? found.value.alpha.slice() : null;
  if (told) { await addEnds(photo, told, width, height, at, signal); await addBeside(photo, told, width, height, at, signal); }
  const cover = told ? touched(Float32Array.from(told, v => Number(v >= 128)), width, at) : null;
  if (!cover) return null;
  const alpha = new Uint8Array(width * height), { data, rect } = cover;
  for (let v = 0, i = 0; v < rect.h; v += 1) for (let u = 0; u < rect.w; u += 1, i += 1) if (data[i]) alpha[(v + rect.y) * width + u + rect.x] = 255;
  return alpha[Math.floor(at.y) * width + Math.floor(at.x)] ? { alpha, width, height } : null;
}

/** That outline read again from close by, soft and on a finer grid; null where the finder has nothing to add. */
export async function closerByFinder(photo: PhotoForFinder, { alpha, height, width }: ObjectOutline, { x, y }: { readonly x: number; readonly y: number }, signal: AbortSignal): Promise<ObjectOutline | null> {
  const found = await askHeld(photo, () => promptSegmentationClient().refine({
    sampleKey: photo.name, mask: { width, height, alpha: alpha.slice() }, points: [{ x: Math.min(width - 0.001, x * width / photo.width), y: Math.min(height - 0.001, y * height / photo.height) }], signal,
    ...(Math.max(photo.width, photo.height) > ASK_OBJECT_SELECTOR_EDGE ? { source: (edge: number) => frameOf(photo, edge) } : {}),
  }));
  return found.ok && found.value.alpha.length === found.value.width * found.value.height ? found.value : null;
}

/** Least of a piece that must lie in what color and edge tell to belong to the same thing: the wall behind a sofa does not. */
const BELONGS = 0.9;
/** All of a thing that the outline may be only a part of, as Ask's second click asks for it: the sofa of one cushion. `within` is what color and edge tell. Null where the finder sees nothing larger in there. */
export async function wholeByFinder(photo: PhotoForFinder, { alpha, height, width }: ObjectOutline, within: ObjectOutline, signal: AbortSignal): Promise<ObjectOutline | null> {
  const [{ wholeThingAsked }, look] = await Promise.all([import('./wholeThingAsked'), photo.readAt(ASK_OBJECT_SELECTOR_EDGE)]);
  if (!look || signal.aborted) return null;
  // What it has on three sides lies in it as well: the throw over an arm, of which it tells only patches.
  const { height: tall, width: wide } = within, held = between(i => within.alpha[i]! >= 128, wide, tall), mask = within.alpha.map((v, i) => Number(v >= 128 || held(i % wide, Math.floor(i / wide))));
  const whole = await wholeThingAsked({ mark: alpha.map(v => Number(v >= 128)), width, height, pixels: { width: look.width, height: look.height, data: new Uint8ClampedArray(look.data) }, sampleKey: photo.name, signal,
    within: { width: wide, height: tall, mask },
    client: { decode: async (options) => {
      const piece = await askHeld(photo, () => promptSegmentationClient().decode(options));
      if (!piece.ok) return piece;
      const { alpha: on, height: h, width: w } = piece.value;
      let area = 0, inside = 0;
      on.forEach((v, i) => { if (v) { area += 1; inside += mask[Math.floor((Math.floor(i / w) + 0.5) * tall / h) * wide + Math.floor((i % w + 0.5) * wide / w)]!; } });
      return inside >= area * BELONGS ? piece : { ok: false, reason: 'no-object' };
    } } });
  return whole && { alpha: whole.map(v => v ? 255 : 0), width, height };
}
