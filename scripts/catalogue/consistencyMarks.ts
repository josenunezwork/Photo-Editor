import { findBrandMark, proposeDetachedCornerMarks, type BrandMarkBox, type BrandMarkCorner, type BrandMarkRaster, type BrandMarkSet } from '@/lib/marketplace/brandMarks';
import { alphaBoundingBox, type LayoutTransform } from '@/lib/marketplace/layout';
import { labelComponents } from '@/lib/marketplace/morphology';

export const CONSISTENCY_MARK_POLICY = 'native-corner-marks-v2';
export const MARK_FRAME_REASON = 'vendor mark framing would clip non-mark content: baseline frame kept for review';
export const MARK_TOUCH_REASON = 'vendor mark touches product: kept in frame for review';
export const MARK_PLACEMENT_PREFIX = 'vendor mark cannot stay at source scale: ';
export const isConsistencyMarkReason = (reason: string): boolean => reason === MARK_FRAME_REASON || reason === MARK_TOUCH_REASON || reason.startsWith(MARK_PLACEMENT_PREFIX);
export interface ConsistencyMark {
  readonly box: BrandMarkBox;
  readonly corner: BrandMarkCorner;
  readonly backgroundRgb: readonly [number, number, number];
  readonly provenance: 'learned' | 'detached';
  readonly template?: string;
  readonly ink?: Uint8Array;
  readonly unsafe?: boolean;
}
type Placement = 'withheld' | 'placed' | 'touches-product' | 'does-not-fit' | 'overlaps-product' | 'full-frame-resample' | 'clips-content';
export interface ConsistencyMarkEvidence {
  box: BrandMarkBox;
  paddedBox: BrandMarkBox;
  corner: BrandMarkCorner;
  provenance: ConsistencyMark['provenance'];
  template?: string;
  inset: { x: number; y: number };
  targetBox: BrandMarkBox | null;
  targetLayerBox: BrandMarkBox | null;
  outcome: Placement;
  applied: boolean;
  reason: string | null;
  diagnostic?: string;
  frameCheck?: { checkedPixels: number; newlyClippedPixels: number; unchangedFrame?: true };
}
export interface PreparedConsistencyMarks {
  marks: readonly ConsistencyMark[];
  evidence: ConsistencyMarkEvidence[];
  layers: Uint8Array[];
  productAlpha: Uint8Array;
  productBox: BrandMarkBox | null;
  admitted: boolean;
}
const contains = (a: BrandMarkBox, b: BrandMarkBox) => a.x <= b.x && a.y <= b.y && a.x + a.width >= b.x + b.width && a.y + a.height >= b.y + b.height;
const intersects = (a: BrandMarkBox, b: BrandMarkBox) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
export function paddedMarkBox(box: BrandMarkBox, size: { width: number; height: number }, padding = 2): BrandMarkBox {
  const x = Math.max(0, box.x - padding), y = Math.max(0, box.y - padding);
  return { x, y, width: Math.min(size.width, box.x + box.width + padding) - x, height: Math.min(size.height, box.y + box.height + padding) - y };
}

export function detectConsistencyMarks(source: BrandMarkRaster, set?: BrandMarkSet): ConsistencyMark[] {
  if (!set) return [];
  const learned = findBrandMark(source, set);
  const marks: ConsistencyMark[] = learned ? [{ box: learned.box, corner: learned.corner, backgroundRgb: learned.backgroundRgb,
    provenance: 'learned', template: learned.template, ink: learned.ink,
    unsafe: !learned.onPlainBackground || learned.touchesProduct || learned.hasUnexplainedInk }] : [];
  for (const detached of proposeDetachedCornerMarks(source)) {
    const duplicate = marks.find(mark => mark.corner === detached.corner && (contains(mark.box, detached.box) || contains(detached.box, mark.box)));
    if (duplicate) {
      if (contains(duplicate.box, detached.box)) continue;
      const ink = new Uint8Array(detached.box.width * detached.box.height);
      const layer = extractNativeMarkLayer(source, { ...detached, provenance: 'detached' });
      for (let i = 0; i < ink.length; i++) ink[i] = layer[i * 4 + 3] ? 255 : 0;
      if (duplicate.ink) for (let y = 0; y < duplicate.box.height; y++) for (let x = 0; x < duplicate.box.width; x++) {
        const to = (duplicate.box.y - detached.box.y + y) * detached.box.width + duplicate.box.x - detached.box.x + x;
        if (duplicate.ink[y * duplicate.box.width + x]) ink[to] = 255;
      }
      marks[marks.indexOf(duplicate)] = { ...duplicate, box: detached.box, ink };
    } else marks.push({ ...detached, provenance: 'detached' });
  }
  return marks;
}

/** Flood only exterior fill; enclosed pale logo details remain original source bytes. */
export function extractNativeMarkLayer(source: BrandMarkRaster, mark: ConsistencyMark): Uint8Array {
  const { x, y, width, height } = mark.box, n = width * height;
  const exterior = new Uint8Array(n), queue = new Int32Array(n);
  let head = 0, tail = 0;
  const seed = (lx: number, ly: number) => {
    const i = ly * width + lx, p = ((y + ly) * source.width + x + lx) * 4;
    if (exterior[i] || Math.max(Math.abs(source.rgba[p]! - mark.backgroundRgb[0]), Math.abs(source.rgba[p + 1]! - mark.backgroundRgb[1]), Math.abs(source.rgba[p + 2]! - mark.backgroundRgb[2])) > 3) return;
    exterior[i] = 1; queue[tail++] = i;
  };
  for (let lx = 0; lx < width; lx++) { seed(lx, 0); seed(lx, height - 1); }
  for (let ly = 0; ly < height; ly++) { seed(0, ly); seed(width - 1, ly); }
  while (head < tail) {
    const i = queue[head++]!, lx = i % width, ly = Math.floor(i / width);
    if (lx) seed(lx - 1, ly);
    if (lx + 1 < width) seed(lx + 1, ly);
    if (ly) seed(lx, ly - 1);
    if (ly + 1 < height) seed(lx, ly + 1);
  }
  const layer = new Uint8Array(n * 4);
  for (let ly = 0; ly < height; ly++) for (let lx = 0; lx < width; lx++) {
    const i = ly * width + lx;
    if (!exterior[i]) layer.set(source.rgba.subarray(((y + ly) * source.width + x + lx) * 4, ((y + ly) * source.width + x + lx) * 4 + 4), i * 4);
  }
  return layer;
}

export function excludeMarkBoxes(alpha: Uint8Array, size: { width: number; height: number }, boxes: readonly BrandMarkBox[]): Uint8Array {
  if (!boxes.length) return alpha;
  const copy = alpha.slice();
  for (const raw of boxes) {
    const box = paddedMarkBox(raw, size);
    for (let y = box.y; y < box.y + box.height; y++) copy.fill(0, y * size.width + box.x, y * size.width + box.x + box.width);
  }
  return copy;
}

export function prepareConsistencyMarks(source: BrandMarkRaster, alpha: Uint8Array, marks: readonly ConsistencyMark[], closedSubject?: Uint8Array, protectTranslucent = false, rawSubject?: Uint8Array): PreparedConsistencyMarks {
  const evidence: ConsistencyMarkEvidence[] = marks.map(mark => ({ box: mark.box, paddedBox: paddedMarkBox(mark.box, source), corner: mark.corner,
    provenance: mark.provenance, ...(mark.template ? { template: mark.template } : {}),
    inset: { x: mark.corner.endsWith('right') ? source.width - mark.box.x - mark.box.width : mark.box.x,
      y: mark.corner.startsWith('bottom') ? source.height - mark.box.y - mark.box.height : mark.box.y },
    targetBox: null, targetLayerBox: null, outcome: 'touches-product', applied: false, reason: null }));
  const support = new Uint8Array(alpha.length), uncleaned = new Uint8Array(alpha.length);
  for (let i = 0; i < support.length; i++) {
    support[i] = (protectTranslucent ? alpha[i]! > 0 : alpha[i]! >= 128) || (closedSubject?.[i] ?? 0) >= 128 ? 255 : 0;
    uncleaned[i] = support[i] || (rawSubject?.[i] ?? 0);
  }
  // Label unmodified support: erasing a bridge before this check would turn attached product detail into a detached mark.
  const labelled = labelComponents(uncleaned, source.width, source.height);
  const layers: Uint8Array[] = [];
  let diagnostic: string | null = null;
  for (const [index, mark] of marks.entries()) {
    const b = mark.box, pad = evidence[index]!.paddedBox;
    if (![b.x, b.y, b.width, b.height].every(Number.isSafeInteger) || b.x < 0 || b.y < 0 || b.width <= 0 || b.height <= 0
      || b.x + b.width > source.width || b.y + b.height > source.height) { diagnostic = 'invalid-box'; break; }
    if (mark.unsafe) { diagnostic = 'detector-product-contact'; break; }
    if (marks.some((other, j) => j !== index && intersects(b, other.box))) { diagnostic = 'conflicting-detections'; break; }
    const layer = extractNativeMarkLayer(source, { ...mark, box: pad });
    layers.push(layer);
    const opaque = Uint8Array.from({ length: pad.width * pad.height }, (_, i) => layer[i * 4 + 3]!);
    const exterior = labelComponents(opaque, pad.width, pad.height);
    const clippedX = pad.x === 0 || pad.x + pad.width === source.width;
    const clippedY = pad.y === 0 || pad.y + pad.height === source.height;
    if (!opaque.some(value => value === 0) || exterior.components.some(component =>
      (!clippedX && component.box.width === pad.width) || (!clippedY && component.box.height === pad.height))) {
      diagnostic = 'unresolved-exterior-fill'; break;
    }
    const coreLabels = new Set<number>();
    for (let y = b.y; y < b.y + b.height; y++) for (let x = b.x; x < b.x + b.width; x++) {
      const label = labelled.labels[y * source.width + x]!;
      if (label) coreLabels.add(label);
    }
    for (let y = pad.y; y < pad.y + pad.height && !diagnostic; y++) for (let x = pad.x; x < pad.x + pad.width; x++) {
      const i = y * source.width + x;
      const inBox = x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + b.height;
      const local = (y - pad.y) * pad.width + x - pad.x;
      if (!inBox && support[i]) { diagnostic = 'product-in-padding'; break; }
      if (uncleaned[i]) {
        const component = labelled.components[labelled.labels[i]! - 1]!;
        if (!contains(pad, component.box)) { diagnostic = 'component-crosses-mark'; break; }
        if (!inBox && !coreLabels.has(component.id)) { diagnostic = 'unexplained-component-in-padding'; break; }
      }
      if (layer[local * 4 + 3] && layer[local * 4 + 3] !== 255) { diagnostic = 'nonopaque-ink'; break; }
    }
  }
  const productAlpha = excludeMarkBoxes(closedSubject ?? alpha, source, marks.map(mark => mark.box));
  const productBox = alphaBoundingBox(productAlpha, source, protectTranslucent ? 1 : 128);
  if (!productBox && !diagnostic) diagnostic = 'no-product-evidence';
  if (diagnostic) for (const item of evidence) { item.reason = MARK_TOUCH_REASON; item.diagnostic = diagnostic; }
  return { marks, evidence, layers, productAlpha, productBox, admitted: diagnostic === null };
}

export function planConsistencyMarks(prepared: PreparedConsistencyMarks, transform: LayoutTransform, fullFrame: boolean): boolean {
  if (!prepared.admitted) return false;
  const { canvas, scale, translateX, translateY } = transform, product = prepared.productBox!;
  const placedProduct = { x: product.x * scale + translateX - 8, y: product.y * scale + translateY - 8,
    width: product.width * scale + 16, height: product.height * scale + 16 };
  for (const item of prepared.evidence) {
    const { width, height } = item.box;
    const box = { x: item.corner.endsWith('right') ? canvas.width - item.inset.x - width : item.inset.x,
      y: item.corner.startsWith('bottom') ? canvas.height - item.inset.y - height : item.inset.y, width, height };
    item.targetBox = box;
    const layerBox = { x: box.x + item.paddedBox.x - item.box.x, y: box.y + item.paddedBox.y - item.box.y,
      width: item.paddedBox.width, height: item.paddedBox.height };
    item.targetLayerBox = layerBox;
    const reason = fullFrame && scale !== 1 ? 'full-frame-resample'
      : !contains({ x: 0, y: 0, ...canvas }, layerBox) ? 'does-not-fit'
        : intersects(placedProduct, layerBox) ? 'overlaps-product' : null;
    item.outcome = reason ?? 'placed'; item.reason = reason ? MARK_PLACEMENT_PREFIX + reason : null;
  }
  for (const item of prepared.evidence) if (prepared.evidence.some(other => item !== other && intersects(item.targetLayerBox!, other.targetLayerBox!))) {
    item.outcome = 'overlaps-product'; item.reason = MARK_PLACEMENT_PREFIX + 'overlaps-product'; item.diagnostic = 'target-marks-overlap';
  }
  const refusal = prepared.evidence.find(item => item.reason);
  for (const item of prepared.evidence) {
    item.applied = !refusal;
    if (refusal && !item.reason) { item.outcome = 'withheld'; item.reason = refusal.reason; item.diagnostic = 'another-mark-refused'; }
  }
  return !refusal;
}

export function pasteConsistencyMarks(rgba: Uint8Array, width: number, prepared: PreparedConsistencyMarks): void {
  for (const [index, item] of prepared.evidence.entries()) {
    if (!item.applied) continue;
    const box = item.targetLayerBox!, layer = prepared.layers[index]!;
    for (let y = 0; y < box.height; y++) for (let x = 0; x < box.width; x++) {
      const from = (y * box.width + x) * 4, to = ((box.y + y) * width + box.x + x) * 4;
      if (layer[from + 3]) rgba.set(layer.subarray(from, from + 4), to);
    }
  }
}


/** Compare visible pixel footprints before component cleanup can discard detached captions or parts. */
export function checkConsistencyFrame(source: BrandMarkRaster,
  matte: { alpha: Uint8Array; usable: boolean; sweep?: { rawSubject?: Uint8Array } | null },
  prepared: PreparedConsistencyMarks, baseline: LayoutTransform, candidate: LayoutTransform, backgroundRgb: readonly number[],
): { checkedPixels: number; newlyClippedPixels: number; unchangedFrame?: true } {
  if (baseline.scale === candidate.scale && baseline.translateX === candidate.translateX && baseline.translateY === candidate.translateY
    && baseline.canvas.width === candidate.canvas.width && baseline.canvas.height === candidate.canvas.height) {
    return { checkedPixels: 0, newlyClippedPixels: 0, unchangedFrame: true };
  }
  const visible = (t: LayoutTransform) => ({ left: -t.translateX / t.scale, top: -t.translateY / t.scale,
    right: (t.canvas.width - t.translateX) / t.scale, bottom: (t.canvas.height - t.translateY) / t.scale });
  const before = visible(baseline), after = visible(candidate);
  let checkedPixels = 0, newlyClippedPixels = 0;
  const raw = matte.sweep?.rawSubject;
  for (let y = 0; y < source.height; y++) for (let x = 0; x < source.width; x++) {
    const i = y * source.width + x;
    if (!source.rgba[i * 4 + 3]) continue;
    const p = i * 4;
    // Sweep analysis alpha also includes uncertain field/shadow pixels; rawSubject retains detached foreground before cleanup.
    const retained = raw ? raw[i] : matte.alpha[i]
      || (!matte.usable && Math.max(Math.abs(source.rgba[p]! - backgroundRgb[0]!),
        Math.abs(source.rgba[p + 1]! - backgroundRgb[1]!), Math.abs(source.rgba[p + 2]! - backgroundRgb[2]!)) > 3);
    if (!retained) continue;
    let markPixel = false;
    for (const { paddedBox: b } of prepared.evidence) {
      if (x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + b.height) { markPixel = true; break; }
    }
    if (markPixel) continue;
    const left = Math.max(x, before.left), top = Math.max(y, before.top);
    const right = Math.min(x + 1, before.right), bottom = Math.min(y + 1, before.bottom);
    if (left >= right || top >= bottom) continue;
    checkedPixels++;
    if (left < after.left || top < after.top || right > after.right || bottom > after.bottom) newlyClippedPixels++;
  }
  return { checkedPixels, newlyClippedPixels };
}
