import { cutoutBorderStatistics } from '@/lib/marketplace/cutoutDetails';
import { sampleStudioSweepAt, type StudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import type { LayoutTransform } from '@/lib/marketplace/layout';
import type { Rect, RgbaImage, Size } from '@/lib/marketplace/types';

/** Coverage at or above which a pixel counts as outline, as `wholeProductBounds` counts it. */
const OUTLINE = 31;
/**
 * A shadow this long, as a share of the outline's longer side, puts the product at least 5% of the frame off centre.
 * Shorter ones stay in the box: pale rims and feet of real products reach about 9%.
 */
const MIN_REACH = 0.12;
/** The light comes from one side: as much neutral grey as this on the other side means a base or a pale product. */
const MAX_OTHER_REACH = 0.06;
/**
 * A shadow on the floor covers little next to the product: 2 to 10% of its area in the photos this was measured on. A grey
 * body, or a second product, starts at about a quarter.
 */
const MAX_AREA = 0.2;
/** Columns beside the product, as a share of the longer side, where its soft edge mixes with the shadow. */
const EDGE_GAP = 0.03;
const DARKEST = 0.3, BRIGHTEST = 1.02, COLOUR_SPREAD = 0.1;

/**
 * The product without a long shadow it casts along the floor to one side, for an outline that holds both; null when there is
 * no such shadow. The outline is not changed: the shadow is kept, it only stops deciding the middle and the size.
 *
 * Everything between the outline's end and the product must be evenly darker backdrop, smooth, low, longer than it is high,
 * and small next to the product. Doubt keeps the whole outline, but a small, smooth grey part flat on the floor does pass. `source` and `alpha` are on the
 * working grid; `sweep` was measured there, and `border` is the plain backdrop's colour when there is no sweep.
 */
export function productBesideCastShadow({ width, height, data }: RgbaImage, alpha: Uint8Array, whole: Rect,
  sweep: StudioSweepField | null, border: ArrayLike<number> | null): Rect | null {
  if (!sweep && !border) return null;
  const { x: left, y: top, width: across, height: down } = whole, longer = Math.max(across, down);
  if (across < MIN_REACH * longer) return null;
  const n = width * height, shade = new Uint8Array(n), solid = new Uint32Array(across), covered = new Uint32Array(across), backdrop = Float64Array.from(border ?? [0, 0, 0]);
  for (let y = top; y < top + down; y++) for (let x = left; x < left + across; x++) {
    const i = y * width + x, p = i * 4;
    if (alpha[i]! < OUTLINE) continue;
    covered[x - left]!++;
    if (sweep) sampleStudioSweepAt(sweep, x, y, backdrop);
    const r = data[p]! / Math.max(1, backdrop[0]!), g = data[p + 1]! / Math.max(1, backdrop[1]!), b = data[p + 2]! / Math.max(1, backdrop[2]!);
    const high = Math.max(r, g, b), low = Math.min(r, g, b);
    if (high <= BRIGHTEST && low >= DARKEST && high - low <= COLOUR_SPREAD) shade[i] = 1;
    else solid[x - left]!++;
  }
  const firm = Math.max(3, 0.05 * down), first = solid.findIndex(count => count >= firm);
  if (first < 0) return null;
  let last = across - 1;
  while (solid[last]! < firm) last--;
  const before = first, after = across - 1 - last, reach = Math.max(before, after);
  if (reach < MIN_REACH * longer || Math.min(before, after) >= MAX_OTHER_REACH * longer) return null;

  // Only the shadow's side is cut; whatever thin part ends the other side is the product's own.
  const start = before > after ? first : 0, end = before > after ? across : last + 1;
  let body = 0, beside = 0;
  covered.forEach((count, x) => { if (x >= start && x < end) body += count; else beside += count; });
  if (beside > MAX_AREA * body) return null;

  const gap = Math.ceil(EDGE_GAP * longer), from = left + (before > after ? 0 : last + 1 + gap), to = left + (before > after ? first - gap : across);
  const inside = (x: number, y: number) => x >= from && x < to && y >= 0 && y < height && alpha[y * width + x]! >= OUTLINE;
  const light = (x: number, y: number) => { const p = (y * width + x) * 4; return (data[p]! + data[p + 1]! + data[p + 2]!) / 3; };
  const rows = new Uint32Array(down);
  let pixels = 0, shaded = 0, broad = 0, inner = 0, rough = 0;
  for (let y = top; y < top + down; y++) for (let x = from; x < to; x++) {
    if (!inside(x, y)) continue;
    pixels++; rows[y - top]!++; shaded += shade[y * width + x]!;
    if (!inside(x, y - 2) || !inside(x, y + 2)) continue;
    broad++;
    // The rim's own fall-off is not texture.
    if (!inside(x, y - 3) || !inside(x, y + 3) || !inside(x - 3, y) || !inside(x + 3, y)) continue;
    inner++;
    if (Math.max(Math.abs(light(x, y - 1) - light(x, y + 1)), Math.abs(light(x - 1, y) - light(x + 1, y))) > 12) rough++;
  }
  if (inner < 40 || pixels - shaded > 0.03 * pixels || broad < 0.4 * pixels || rough > 0.08 * inner) return null;
  // Ignore the outermost 2% each way: one stray pixel must not decide where the shadow lies.
  const rowAt = (share: number) => { let sum = 0; return rows.findIndex(count => (sum += count) >= share * pixels); };
  const highest = rowAt(0.02), lowest = rowAt(0.98);
  if (highest < 0.5 * down || lowest < 0.85 * down || lowest - highest >= reach) return null;
  return { x: left + start, y: top, width: end - start, height: down };
}

/** `productBesideCastShadow` for a box in the photo's own pixels; `alpha` is the outline on the working grid. */
export function productBesideNativeShadow(source: Size, box: Rect, working: RgbaImage, alpha: Uint8Array, sweep: StudioSweepField | null): Rect | null {
  const { width, height } = working, scaleX = source.width / width, scaleY = source.height / height;
  const left = Math.floor(box.x / scaleX), top = Math.floor(box.y / scaleY);
  const whole = { x: left, y: top, width: Math.min(width, Math.ceil((box.x + box.width) / scaleX)) - left, height: Math.min(height, Math.ceil((box.y + box.height) / scaleY)) - top };
  const product = productBesideCastShadow(working, alpha, whole, sweep, sweep ? null : cutoutBorderStatistics(working)?.mean ?? null);
  if (!product) return null;
  // Only the side with the shadow moves; the other keeps the outline's own edge.
  const x = product.x === whole.x ? box.x : Math.round(product.x * scaleX);
  const end = product.x + product.width === whole.x + whole.width ? box.x + box.width : Math.round((product.x + product.width) * scaleX);
  return { x, y: box.y, width: end - x, height: box.height };
}

/**
 * Centres `product` and sizes it to the margin, with its shadow (`whole` includes it) inside the canvas. A shadow too long
 * for that makes the picture smaller only down to `base`, where the outline was sized with its shadow; from there the product
 * moves off the middle as little as the shadow needs. So it is never smaller or farther off than in `base`. It is not
 * enlarged for this either: a small photo keeps its placement's scale.
 */
export function placeProductBesideShadow(base: LayoutTransform, whole: Rect, product: Rect, margin: number): LayoutTransform {
  const { canvas } = base, pad = Math.min(margin / 2, 0.02) * Math.min(canvas.width, canvas.height);
  const middleX = product.x + product.width / 2, middleY = product.y + product.height / 2;
  const reachX = Math.max(middleX - whole.x, whole.x + whole.width - middleX), reachY = Math.max(middleY - whole.y, whole.y + whole.height - middleY);
  const scale = Math.max(base.scale, Math.min(1, (1 - 2 * margin) * Math.min(canvas.width / product.width, canvas.height / product.height),
    (canvas.width / 2 - pad) / reachX, (canvas.height / 2 - pad) / reachY));
  const centred = (size: number, middle: number, start: number, length: number) =>
    Math.max(pad - start * scale, Math.min(size - pad - (start + length) * scale, size / 2 - middle * scale));
  const translateX = centred(canvas.width, middleX, whole.x, whole.width), translateY = centred(canvas.height, middleY, whole.y, whole.height);
  return { ...base, scale, translateX, translateY, placedBox: { left: whole.x * scale + translateX, top: whole.y * scale + translateY,
    right: (whole.x + whole.width) * scale + translateX, bottom: (whole.y + whole.height) * scale + translateY } };
}
