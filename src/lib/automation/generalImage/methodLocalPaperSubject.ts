import { dilate, erode, labelComponents } from '@/lib/marketplace/morphology';
import { isPaperAt, type PaperReading } from '@/lib/marketplace/plainPaper';
import { upsampleAlpha8Bilinear } from '@/lib/selection/subjectMattePreparation';
import {
  admittedMatteConfidence, assessSubjectMatte, consolidateSubjectMatte, LOCAL_OBJECT_ROUTE, resampleAlphaArea, SUBJECT_MATTE_ADMISSION,
} from './methodLocalSubject';
import { objectModelDecisiveness, type LocalObjectAttempt, type LocalObjectModelPorts } from '@/lib/segmentation/localObjectSubject';

/**
 * One product on plain colored paper, seen twice by the object model: in the whole photo, and close up, where a thin arm is several
 * of the model's points wide instead of one. The two looks err in different places, so each is a witness for the other, and the
 * paper settles most of what they do not agree on.
 */

type Photo = Parameters<LocalObjectModelPorts['segmentObject']>[0];
type Grid = Pick<PaperReading, 'width' | 'height'>;
type Working = Grid & { readonly data: ArrayLike<number> };

/** Room round the product in the close-up, as a share of its longer side; a close-up of nearly the whole photo would tell nothing new. */
const ROOM = 0.08, WORTH_IT = 0.8;
/** From here on the first look may have seen something, and the close-up must hold it. */
const FAINT = 100;
/** Two looks that agree need not be as sure, each by itself, as one alone. */
const SURE = SUBJECT_MATTE_ADMISSION.minimumObjectScore, SURE_TOGETHER = 0.8;
/** The least patch that counts, as a share of the product: smaller ones do not show. */
const PATCH = 0.0015;
/** The largest opening that only one look left open, and how much of a patch's rim the product takes when it is one. */
const OPENING = 0.004, ENCLOSED = 2 / 3;
/** Levels that make a visible step from one side of a patch's rim to the other, and how much of its free rim must have one. */
const STEP = 10, STEPPED = 0.9;

export interface Look { /** 0 or 255 on the paper's grid. */ readonly mask: Uint8Array; readonly sure: number }
export interface SettledLooks {
  /** Which look the outline comes from. */
  readonly from: 0 | 1;
  /** Where the other look is right instead, 255 each; it `adds` product there or `clears` paper. */
  readonly adds: Uint8Array | null; readonly clears: Uint8Array | null;
  /** Both looks draw the same product. */
  readonly areAgreed: boolean;
  /** The looks differ on something in the paper's own color, and nothing here can tell which is right. */
  readonly isDisputed: boolean;
}

/** The largest change of one color across the rim at `i`, from two points inside to three outside, each evened with its neighbors. */
function stepAcross({ width: w, height: h, data }: Working, i: number, d: number): number {
  const from = i - 2 * d, to = i + 3 * d;
  if (Math.min(from, to) < w || Math.max(from, to) >= w * (h - 1)) return 0;
  const even = (at: number, c: number) => (data[at * 4 + c]! + data[(at - 1) * 4 + c]! + data[(at + 1) * 4 + c]! + data[(at - w) * 4 + c]! + data[(at + w) * 4 + c]!) / 5;
  return Math.max(...[0, 1, 2].map((c) => Math.abs(even(from, c) - even(to, c))));
}

/**
 * What one look takes in and the other does not, patch by patch: product, paper in an opening, or in doubt. A patch in the paper's
 * own color is product all the same where it ends in a visible step against the open paper: a shadow fades out there.
 */
function difference(photo: Working, reading: PaperReading, more: Uint8Array, less: Uint8Array, area: number) {
  const { width: w, height: h } = reading, only = more.map((value, i) => Number(value >= 128 && less[i]! < 128));
  const { labels, components } = labelComponents(only, w, h, 8), core = new Set<number>();
  erode(only, w, h, 1).forEach((on, i) => { if (on) core.add(labels[i]!); });
  const patches = new Map(components.filter(({ id, pixels }) => core.has(id) && pixels > area * PATCH).map(({ id, pixels }) => [id, { pixels, paper: 0, rim: 0, inner: 0, steps: 0 }]));
  for (let i = w; i < labels.length - w; i += 1) {
    const patch = patches.get(labels[i]!);
    if (!patch) continue;
    if (isPaperAt(reading, i)) patch.paper += 1;
    for (const d of [1, -1, w, -w]) if (labels[i + d] !== labels[i]) { patch.rim += 1; if (less[i + d]! >= 128) patch.inner += 1; else if (stepAcross(photo, i, d) > STEP) patch.steps += 1; }
  }
  const kinds = new Map([...patches].map(([id, { pixels, paper, rim, inner, steps }]) =>
    [id, paper < pixels / 2 ? 'product' : inner > rim * ENCLOSED ? pixels <= area * OPENING ? 'opening' : 'doubt' : steps >= (rim - inner) * STEPPED ? 'product' : 'doubt'] as const));
  const of = (kind: 'product' | 'opening') => [...kinds.values()].includes(kind)
    ? dilate(labels.map((id) => Number(kinds.get(id) === kind)) as unknown as Uint8Array, w, h, 2).map((on) => on * 255) : null;
  return { product: of('product'), opening: of('opening'), isDoubtful: [...kinds.values()].includes('doubt') };
}

/** One outline from two looks, or null when neither is sure enough. */
export function settleLooks(photo: Working, reading: PaperReading, first: Look, second: Look | null): SettledLooks | null {
  const alone = (from: 0 | 1): SettledLooks => ({ from, adds: null, clears: null, areAgreed: false, isDisputed: false });
  if (second && Math.min(first.sure, second.sure) >= SURE_TOGETHER) {
    const area = second.mask.reduce((sum, value) => sum + Number(value >= 128), 0), missed = difference(photo, reading, first.mask, second.mask, area), added = difference(photo, reading, second.mask, first.mask, area);
    const areAgreed = !missed.product && !added.product && !missed.isDoubtful && !added.isDoubtful;
    if (areAgreed || Math.min(first.sure, second.sure) >= SURE) return { from: 1, adds: missed.product, clears: added.opening, areAgreed, isDisputed: missed.isDoubtful || added.isDoubtful };
  }
  if (second && second.sure >= SURE && second.sure > first.sure) return alone(1);
  return first.sure >= SURE ? alone(0) : null;
}

/** The part of the photo that holds what the first look saw, with room round it; null when that is nearly the whole photo. */
function closeUpOf(alpha: Uint8Array, size: number, { width, height }: Photo): { x: number; y: number; width: number; height: number } | null {
  let left = size, right = -1, top = size, bottom = -1;
  alpha.forEach((value, i) => { if (value < FAINT) return; const x = i % size, y = (i - x) / size; left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = y; });
  if (right < 0) return null;
  const across = width / size, down = height / size, room = ROOM * Math.max((right + 1 - left) * across, (bottom + 1 - top) * down);
  const x = Math.max(0, Math.floor(left * across - room)), y = Math.max(0, Math.floor(top * down - room));
  const w = Math.min(width, Math.ceil((right + 1) * across + room)) - x, h = Math.min(height, Math.ceil((bottom + 1) * down + room)) - y;
  return w * h > width * height * WORTH_IT ? null : { x, y, width: w, height: h };
}

export type PaperSubject =
  | { readonly status: 'admitted'; readonly alpha: Uint8Array; readonly confidence: number; readonly attempt: LocalObjectAttempt; readonly areAgreed: boolean; readonly isDisputed: boolean }
  | { readonly status: 'refused'; readonly reason: string };

/** `peopleOn`: whether a person or an animal lies on the outline, given on the working grid and with the model's own soft edge. */
export async function resolvePaperSubject(source: Photo, working: { readonly width: number; readonly height: number; readonly data: Uint8Array }, reading: PaperReading,
  segmentObject: LocalObjectModelPorts['segmentObject'], peopleOn: (mask: Uint8Array, soft: Uint8Array) => Promise<boolean>, signal?: AbortSignal): Promise<PaperSubject> {
  const { width: w, height: h } = working, grid: Grid = working;
  const read = (whole: Uint8Array, small: Uint8Array) => { const { mask, pieces } = consolidateSubjectMatte(small, grid.width, grid.height); return { whole, small, mask, pieces, sure: objectModelDecisiveness(small) }; };
  const seen = await segmentObject(source);
  signal?.throwIfAborted();
  const first = read(upsampleAlpha8Bilinear(seen.alpha, seen.width, seen.height, source.width, source.height), resampleAlphaArea(seen.alpha, seen.width, seen.height, w, h));
  const box = closeUpOf(seen.alpha, seen.width, source);
  let second: typeof first | null = null;
  if (box) {
    const rgba = new Uint8Array(box.width * box.height * 4);
    for (let y = 0; y < box.height; y += 1) { const from = ((box.y + y) * source.width + box.x) * 4; rgba.set(source.rgba.subarray(from, from + box.width * 4), y * box.width * 4); }
    const near = await segmentObject({ width: box.width, height: box.height, rgba });
    signal?.throwIfAborted();
    const part = upsampleAlpha8Bilinear(near.alpha, near.width, near.height, box.width, box.height), whole = new Uint8Array(source.width * source.height);
    // A product that runs out of the close-up was not wholly in it.
    const isCut = part.some((value, i) => { const x = i % box.width, y = (i - x) / box.width; return value >= 128 && (x === 0 && box.x > 0 || y === 0 && box.y > 0 || x === box.width - 1 && box.x + box.width < source.width || y === box.height - 1 && box.y + box.height < source.height); });
    for (let y = 0; y < box.height; y += 1) whole.set(part.subarray(y * box.width, (y + 1) * box.width), (box.y + y) * source.width + box.x);
    if (!isCut) second = read(whole, resampleAlphaArea(whole, source.width, source.height, w, h));
  }
  const settled = settleLooks(working, reading, first, second);
  if (!settled) return { status: 'refused', reason: 'model-unsure' };
  const looks = [first, second ?? first] as const, chosen = looks[settled.from], other = looks[settled.from ? 0 : 1], { adds, clears } = settled;
  const mask = chosen.mask.map((value, i) => adds?.[i] ? Math.max(value, other.mask[i]!) : clears?.[i] ? Math.min(value, other.mask[i]!) : value);
  const sure = settled.areAgreed ? 1 - (1 - first.sure) * (1 - chosen.sure) : chosen.sure;
  const { measures, reason } = assessSubjectMatte(working, mask, { pieces: chosen.pieces, modelScore: { kind: 'object', value: sure } });
  if (reason) return { status: 'refused', reason };
  if (await peopleOn(mask, chosen.small)) return { status: 'refused', reason: 'person-or-animal' };
  signal?.throwIfAborted();
  // At full size with the model's own soft edge: only specks the consolidation removed stay out.
  const large = (small: Uint8Array) => upsampleAlpha8Bilinear(small, w, h, source.width, source.height), keep = large(mask), here = adds && large(adds), open = clears && large(clears);
  const alpha = chosen.whole.map((value, i) => Math.min(keep[i]!, here?.[i] ? Math.max(value, other.whole[i]!) : open?.[i] ? Math.min(value, other.whole[i]!) : value));
  return { status: 'admitted', alpha, confidence: admittedMatteConfidence(measures), attempt: { route: LOCAL_OBJECT_ROUTE, reason: null, measures }, areAgreed: settled.areAgreed, isDisputed: settled.isDisputed };
}
