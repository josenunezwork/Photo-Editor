import type { TextureFillNative } from '@/lib/fill/textureFillWasm';
import { downsamplePixelBuffer } from '@/lib/image/downsamplePixelBuffer';
import { findSpecks, type SpeckFind } from '@/lib/specks/findSpecks';
import { USUAL_SPECK_AMOUNT, leastSpeckScore } from '@/lib/specks/speckAmount';

import { findFading } from './findFading';
import { findLines, lengthOf, type FoundLine } from './findLines';
import { findPrint, straighten } from './findPrint';
import { findSoftness } from './findSoftness';
import { findStains } from './findStains';
import { findTorn, mendTorn } from './findTorn';
import { mendLines } from './mendLines';
import { mendSpecks } from './mendSpecks';
import type { OldPhoto, RestoreFault, RestoreFaultId, RestoreImage, RestoreMarks } from './restoreTypes';

/** Long edge of the picture that lines and colors are looked for in, and of the small pictures the window shows. */
export const LOOK_EDGE = 1600;
const SMALL_EDGE = 1280;
/** Nobody restores a smaller picture. */
const LEAST_EDGE = 96;
/** The share of pixels just like the one beside them: a photo of this size has at most 0.61, a drawing 0.9. */
const DRAWN = 0.8;

/** What tells dust from the odd speck: this many plain ones. A dusty desk has fifteen of its own. */
const PLAIN_SPECK = 0.6;
const DUSTY = { alone: 20, besideDamage: 8, perhaps: 12 } as const;
/** Lashes and threads look much like hairs on the print, so only the plainest hairs are cleaned. */
const PLAIN_HAIR = 0.75;

/**
 * Certainty of a line. One line alone tells that a print is scratched only when it is long, as part of the long edge; three
 * together tell it as well. Of 28 clean photos none has either, the headphones with two bright cables included.
 */
export const LINE = { alone: 0.948, long: 0.15, besideDamage: 0.646, perhaps: 0.818 } as const;

export interface OldPhotoOptions {
  readonly native: TextureFillNative | null;
  /** Whether a print may be laid straight, which crops the canvas to it. */
  readonly mayStraighten: boolean;
  readonly onProgress?: (share: number) => void;
}

const shrink = ({ width, height, data }: RestoreImage, edge: number): RestoreImage => downsamplePixelBuffer({ width, height, data: data as Uint8Array }, edge);

/** Whether a picture is made of plain areas, white and black aside: those a scanner leaves round a print. */
function isDrawing({ width, height, data }: RestoreImage): boolean {
  let same = 0, all = 0;
  for (let y = 0; y < height; y += 2) for (let x = 0; x < width - 1; x += 1) {
    const at = (y * width + x) * 4, low = Math.min(data[at]!, data[at + 1]!, data[at + 2]!), high = Math.max(data[at]!, data[at + 1]!, data[at + 2]!);
    if (low >= 250 || high <= 5) continue;
    all += 1;
    if (data[at] === data[at + 4] && data[at + 1] === data[at + 5] && data[at + 2] === data[at + 6]) same += 1;
  }
  return same > DRAWN * all;
}

function isOpaque({ data }: RestoreImage): boolean {
  for (let at = 3; at < data.length; at += 4) if (data[at] !== 255) return false;
  return true;
}

const isOnLine = (find: SpeckFind, line: FoundLine): boolean => line.points.some((p, i) => {
  const q = line.points[i + 1] ?? p, long = (q.x - p.x) ** 2 + (q.y - p.y) ** 2;
  const along = long ? Math.max(0, Math.min(1, ((find.x - p.x) * (q.x - p.x) + (find.y - p.y) * (q.y - p.y)) / long)) : 0;
  return Math.hypot(p.x + (q.x - p.x) * along - find.x, p.y + (q.y - p.y) * along - find.y) <= line.halfWidth * 2 + find.halfWidth;
});

/** The page after a repair, small, and see-through where it is as before. */
function changedPart(before: RestoreImage, after: RestoreImage): RestoreImage {
  const data = new Uint8Array(after.data);
  for (let at = 0; at < data.length; at += 4) if (data[at] === before.data[at] && data[at + 1] === before.data[at + 1] && data[at + 2] === before.data[at + 2]) data[at + 3] = 0;
  return { ...after, data };
}

/** Looks at a photo once, and makes every repair of its pixels. `photo` is changed in place. */
export function readOldPhoto(photo: RestoreImage, { native, mayStraighten, onProgress = () => undefined }: OldPhotoOptions): OldPhoto {
  const { width, height } = photo, smallPhoto = shrink(photo, SMALL_EDGE), sizes = { photo: { width, height } };
  const nothing: OldPhoto = {
    ...sizes, page: { width, height }, corners: null, straight: null, faults: [], dust: [], lines: [], torn: [], stains: [], contrast: null, faded: null, yellowing: null, soft: null,
    small: { photo: smallPhoto, angle: null, dust: null, lines: null, torn: null },
  };
  if (Math.min(width, height) < LEAST_EDGE) return nothing;

  const print = mayStraighten && isOpaque(smallPhoto) ? findPrint(photo) : null, straight = print && straighten(photo, print);
  const page: RestoreImage = print && straight ? { width: print.width, height: print.height, data: straight.slice() } : photo;
  onProgress(0.1);
  const look = shrink(page, LOOK_EDGE), up = page.width / look.width;
  if (isDrawing(look)) return nothing;

  const specks = findSpecks(page).finds, plain = specks.filter((find) => find.score >= PLAIN_SPECK).length;
  onProgress(0.2);
  const seen = findLines(look, LINE.besideDamage), best = seen[0]?.certainty ?? 0;
  const speaks = seen.some(({ certainty, points }) => certainty >= LINE.alone && lengthOf(points) >= LINE.long * Math.max(look.width, look.height)) || seen.length >= 3;
  onProgress(0.35);
  const stains = findStains(page), faded = findFading(look), hasFaded = Boolean(faded.contrast ?? faded.faded ?? faded.yellowing);
  const soft = findSoftness(page), tornAreas = findTorn(page);
  onProgress(0.4);

  const others = [print !== null, hasFaded, stains.length > 0].some(Boolean);
  const isDusty = plain >= DUSTY.alone || (plain >= DUSTY.besideDamage && (others || speaks));
  const isScratched = speaks || (best >= LINE.besideDamage && (others || isDusty));
  const isDamaged = others || isDusty || isScratched;
  const found = seen.filter(({ certainty }) => certainty >= (isDamaged ? LINE.besideDamage : LINE.perhaps))
    .map((line): FoundLine => ({ ...line, halfWidth: line.halfWidth * up, points: line.points.map(({ x, y }) => ({ x: (x + 0.5) * up, y: (y + 0.5) * up })) }));
  const cleaned = isDusty || plain >= DUSTY.perhaps
    ? specks.filter((find) => find.score >= (find.kind === 'scratch' ? PLAIN_HAIR : leastSpeckScore(USUAL_SPECK_AMOUNT)) && !found.some((line) => isOnLine(find, line))) : [];
  // Where nothing but the damage speaks for it, colors just off the usual are offered, not changed.
  const colors = hasFaded || !isDamaged ? faded : findFading(look, true);

  const smallEdge = Math.max(1, Math.round((Math.max(page.width, page.height) * smallPhoto.width) / width));
  const smallPage = print ? shrink(page, smallEdge) : smallPhoto;
  const dust = mendSpecks(page, cleaned, native, (share) => onProgress(0.4 + 0.12 * share)), withoutDust = dust.length ? shrink(page, smallEdge) : smallPage;
  const lineWeight = tornAreas.length ? 0.28 : 0.48;
  const lines = mendLines(page, found, native, (share) => onProgress(0.52 + lineWeight * share)), withoutLines = lines.length ? shrink(page, smallEdge) : withoutDust;
  const torn = mendTorn(page, tornAreas, native, (share) => onProgress(0.8 + 0.2 * share));

  const faults: RestoreFault[] = [];
  const add = (id: RestoreFaultId, isSure: boolean, count?: number, marks?: Partial<RestoreMarks>): void => { faults.push({ id, isSure, count, marks: marks && { spots: [], lines: [], ...marks } }); };
  if (print) add('angle', true);
  if (dust.length) add('dust', isDusty, cleaned.length, { spots: cleaned.map(({ x, y, halfLength }) => ({ x: x / page.width, y: y / page.height, radius: halfLength / page.width })) });
  if (lines.length) add('lines', isScratched, found.length, { lines: found.map(({ points }) => points.map(({ x, y }) => ({ x: x / page.width, y: y / page.height }))) });
  if (tornAreas.length) add('torn', true, tornAreas.length, { areas: tornAreas.map(({ outline }) => outline) });
  if (stains.length) {
    add('stains', true, stains.length, { spots: stains.map((stain) => ({ x: (stain.x + stain.width / 2) / page.width, y: (stain.y + stain.height / 2) / page.height, radius: Math.min(stain.width, stain.height) / 2 / page.width })) });
  }
  for (const id of ['contrast', 'faded', 'yellowing'] as const) if (colors[id]) add(id, colors.isSure);
  if (soft) add('soft', isDamaged);
  if (faults.length && colors.isMonochrome) add('toning', false);

  return {
    ...sizes, page: { width: page.width, height: page.height }, corners: print?.corners ?? null, straight, faults, dust, lines, torn, stains, soft,
    contrast: colors.contrast, faded: colors.faded, yellowing: colors.yellowing,
    small: {
      photo: smallPhoto, angle: print ? smallPage : null,
      dust: dust.length ? changedPart(smallPage, withoutDust) : null,
      lines: lines.length ? changedPart(withoutDust, withoutLines) : null,
      torn: torn.length ? changedPart(withoutLines, shrink(page, smallEdge)) : null,
    },
  };
}
