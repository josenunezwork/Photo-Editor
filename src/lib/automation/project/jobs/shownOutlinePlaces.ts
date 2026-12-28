import type { ShownPhoto } from '@/lib/automation/generalImage/shownOutline';
import { hangingPieces } from '@/lib/automation/generalImage/shownOutlineTidy';
import type { ShownOutline } from '@/lib/library/shownOutlineStore';
import { labelComponents } from '@/lib/marketplace/morphology';
import { outlineFaults, type ShownFault } from '@/lib/marketplace/outlineFault';
import { mendOutline, type OutlinePlace } from '@/lib/marketplace/outlineFromPhoto';
import { shownOutlineEvidence } from './shownOutlineEvidence';

export interface CloserLook {
  /** Where the photo does not show the edge clearly, the most doubtful first. None where it does everywhere. */
  readonly places: readonly OutlinePlace[];
  /** Why the look will hold the photo even if the person keeps the outline at these places, as the look names it. */
  readonly stop: string | null;
  /** What makes the outline look torn. It holds the photo unless the person, told of it, uses the outline all the same. */
  readonly faults: readonly ShownFault[];
}

/** More places than this nobody looks at; what is doubtful past them still holds the photo. */
const MOST_PLACES = 3;
/** Doubt, as a share of what holds a photo, from which a place is worth a look, and from which a cell belongs to it. */
const WORTH = 0.25, FAINT = 0.03;
/** The side of a cell and the air round a place, as shares of the product's longer side. */
const CELL = 0.05, AIR = 0.03;

type Doubt = ReturnType<NonNullable<ReturnType<typeof mendOutline>>['doubts']>[number];
const isIn = ({ x, y }: Doubt, { left, top, right, bottom }: OutlinePlace): boolean => x >= left && x <= right && y >= top && y <= bottom;

/** Doubtful pixels that lie together, as places on the photo. */
function placesOf(doubts: readonly Doubt[], { width, height }: ShownPhoto, side: number): OutlinePlace[] {
  const cell = Math.max(4, side * CELL), w = Math.ceil(width / cell), h = Math.ceil(height / cell), cells = new Float64Array(w * h);
  const at = ({ x, y }: Doubt) => Math.min(h - 1, Math.floor(y * height / cell)) * w + Math.min(w - 1, Math.floor(x * width / cell));
  for (const doubt of doubts) cells[at(doubt)]! += doubt.weight;
  const { labels } = labelComponents(Uint8Array.from(cells, v => Number(v >= FAINT)), w, h, 8), found = new Map<number, OutlinePlace & { weight: number }>();
  for (const doubt of doubts) {
    const id = labels[at(doubt)]!, { x, y, weight } = doubt;
    if (!id) continue;
    const place = found.get(id) ?? { weight: 0, left: 1, top: 1, right: 0, bottom: 0 };
    found.set(id, { weight: place.weight + weight, left: Math.min(place.left, x), top: Math.min(place.top, y), right: Math.max(place.right, x), bottom: Math.max(place.bottom, y) });
  }
  const ax = side * AIR / width, ay = side * AIR / height;
  return [...found.values()].filter(one => one.weight >= WORTH).sort((a, b) => b.weight - a.weight).slice(0, MOST_PLACES)
    .map(({ left, top, right, bottom }) => ({ left: Math.max(0, left - ax), top: Math.max(0, top - ay), right: Math.min(1, right + ax), bottom: Math.min(1, bottom + ay) }));
}

/**
 * The last check of the edge, made on the photo at full size while the person still has it open: where they should look once
 * more, and whether it would hold the photo all the same. `copy` is the photo the outline was drawn on, `background` the look's
 * own; a look that keeps the photo's background has no such check.
 */
export function lookCloser(photo: ShownPhoto, copy: ShownPhoto, shown: ShownOutline, background: readonly [number, number, number] | null): CloserLook {
  const { alpha, refusalReason } = shownOutlineEvidence(photo, '', shown);
  if (!background) return { places: [], stop: refusalReason ?? null, faults: [] };
  const read = alpha ? mendOutline(photo, alpha, background, true, []) : mendOutline(copy, shown.alpha, background, true, []);
  if (!read) return { places: [], stop: refusalReason ?? null, faults: [] };
  const { side, pieces } = hangingPieces(copy, shown.alpha), doubts = read.doubts();
  // A small part that hangs on by a narrow place: a cable's plug or a crumb of the table, which only a person knows.
  const hanging = pieces.flatMap(({ pixels }) => pixels.map((i): Doubt => ({ x: (i % copy.width + 0.5) / copy.width, y: (Math.floor(i / copy.width) + 0.5) / copy.height, weight: 0.5 / pixels.length, kind: 'hanging' })));
  const places = placesOf([...doubts, ...hanging], copy, side), left = { ground: 0, plain: 0, missing: 0, hanging: 0 };
  for (const doubt of doubts) if (!places.some(place => isIn(doubt, place))) left[doubt.kind] += doubt.weight;
  return { places, faults: alpha ? outlineFaults(photo, read.mask, []) : [], stop: refusalReason ?? (left.ground > 1 || left.plain > 1 ? 'background-residual' : left.missing > 1 ? 'edge-disagreement' : null) };
}
