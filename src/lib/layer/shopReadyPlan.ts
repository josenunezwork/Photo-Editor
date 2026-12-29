import { createNewAdjustmentNode } from '@/engine/ops/registry';
import { planDocumentGeometry, type CropOperation, type DocumentGeometryPlan } from '@/lib/document/documentGeometry';
import { rotatePointAround, trySourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { traceAlphaBaseSupports } from '@/lib/selection/groundedContactShadow';
import { planNewShapeLayer } from '@/lib/vector/shapeSourcePlan';
import { convexHull } from '@/lib/vector/vectorPaintHull';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { Document } from '@/model/Document';
import { createId, createRasterLayer, type Layer } from '@/model/Layer';
import { validateVectorContent, type VectorPath } from '@/model/VectorContent';
import type { PointShape as Point, RectShape, Selection } from '@/model/Selection';
import { cropOutputRect } from '@/tools/cropOutput';

export type ShopReadyStep = 'straighten' | 'background' | 'shadow' | 'light' | 'square';
export type ShopReadySwitches = Readonly<Record<ShopReadyStep, boolean>>;

/** A small copy of the photo in its own pixels; alpha is how much of each belongs to the product. */
export interface ShopReadySample { readonly width: number; readonly height: number; readonly data: Uint8Array }

export interface ShopReadyLight {
  /** How much lighter the whole photo gets; its colours stay as they are. */
  readonly stops: number;
}

/** All that was measured, once, on the photo as it was. Every choice of switches is made again from this. */
export interface ShopReadyFacts {
  readonly layerId: string;
  /** Radians the photo is turned by to stand straight; 0 when it already does. */
  readonly turn: number;
  readonly light: ShopReadyLight | null;
  readonly cutout: {
    /** The product in the layer's own pixels. */
    readonly coverage: Selection;
    /** The ends of its rows in the photo, enough for its box at any angle. */
    readonly outline: readonly Point[];
    readonly sample: ShopReadySample;
  } | null;
}

/** The mask of a hidden group or adjustment layer lies on the canvas, so the frame cuts and turns it too. */
export interface ShopReadyMaskCut { readonly before: Layer; readonly after: Layer; readonly crop: CropOperation }

export interface ShopReadyPlan {
  readonly after: Document;
  /** The crop and turn in it, which saved selections go along with. Null when the frame stays. */
  readonly move: DocumentGeometryPlan | null;
  /** The photo's layer gets its mask with this step. */
  readonly masked: boolean;
  readonly maskCuts: readonly ShopReadyMaskCut[];
  readonly backdrop: Layer | null;
  readonly shadow: Layer | null;
}

/** The product's larger side in the square, as the shops that say so ask for it. */
const FILL = 0.875;
const SHADOW_OPACITY = 0.5;

export function shopReadyOutline({ bounds, data, height, width }: Selection): Point[] {
  const outline: Point[] = [];
  if (!bounds) return outline;
  const step = Math.max(1, Math.floor(bounds.h / 1500));
  const right = Math.min(width, bounds.x + bounds.w), bottom = Math.min(height, bounds.y + bounds.h);
  const row = (y: number) => {
    const start = y * width;
    let from = Math.max(0, bounds.x), to = right - 1;
    while (from <= to && data[start + from]! < 0.5) from += 1;
    if (from > to) return;
    while (data[start + to]! < 0.5) to -= 1;
    outline.push({ x: from, y }, { x: to + 1, y }, { x: from, y: y + 1 }, { x: to + 1, y: y + 1 });
  };
  for (let y = Math.max(0, bounds.y); y < bottom; y += step) row(y);
  if (bottom > 0) row(bottom - 1);
  return outline;
}

function boxAt(outline: readonly Point[], center: Point, angle: number): RectShape {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const point of outline) {
    const { x, y } = angle ? rotatePointAround(point, center, angle) : point;
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/** The frame, in the photo turned by `angle`: a square round the product, or as much of the photo as stays covered. */
function frameFor(document: Document, facts: ShopReadyFacts, switches: ShopReadySwitches, angle: number, maxSide: number): RectShape {
  const size = { width: document.width, height: document.height };
  const center = { x: size.width / 2, y: size.height / 2 };
  const product = facts.cutout?.outline.length ? boxAt(facts.cutout.outline, center, angle) : null;
  const cut = switches.background && product !== null;
  if (!switches.square) {
    const whole = { x: 0, y: 0, w: size.width, h: size.height };
    return cut ? whole : cropOutputRect(whole, size, angle);
  }
  const middle = product ? { x: product.x + product.w / 2, y: product.y + product.h / 2 } : center;
  if (cut) {
    const side = Math.min(maxSide, Math.ceil(Math.max(product.w, product.h) / FILL));
    return { x: Math.round(middle.x - side / 2), y: Math.round(middle.y - side / 2), w: side, h: side };
  }
  const side = Math.min(size.width, size.height);
  const x = Math.min(size.width - side, Math.max(0, middle.x - side / 2)), y = Math.min(size.height - side, Math.max(0, middle.y - side / 2));
  const frame = cropOutputRect({ x, y, w: side, h: side }, size, angle);
  // Whole pixels can leave one side a pixel longer.
  const whole = Math.min(frame.w, frame.h);
  return { ...frame, w: whole, h: whole };
}

function lightNodes(light: ShopReadyLight | null, document: Document): AdjustmentNode[] {
  const nodes: AdjustmentNode[] = [];
  if (light && light.stops > 0) {
    const exposure = createNewAdjustmentNode('exposure');
    exposure.params.exposure = light.stops;
    nodes.push(exposure);
  }
  const sharpen = createNewAdjustmentNode('sharpen');
  // A shop shows it at about 2,000 pixels, so on a larger photo a finer radius would not be seen.
  sharpen.params.stdDev = Math.round(Math.min(2, Math.max(0.75, Math.max(document.width, document.height) / 2700)) * 100) / 100;
  sharpen.params.scale = 0.35;
  nodes.push(sharpen);
  return nodes;
}

interface GroundShadow { readonly pools: readonly { readonly path: VectorPath; readonly alpha: number }[]; readonly blur: number }

/** A base seen at an angle rises this much of the product's height at most; one that rises more is a side of something floating. */
const MOST_RISE = 0.35;
/** Points along each foot of the product, enough for a soft edge. */
const FOOT_POINTS = 32;

/** The shadow under the product: one soft pool along each part of it that stands on the ground, following a slanted base. */
function groundShadow(layer: Layer, { data, height, width }: ShopReadySample, canvas: { width: number; height: number }): GroundShadow | null {
  const alpha = new Float32Array(width * height);
  for (let at = 0; at < alpha.length; at += 1) alpha[at] = data[at * 4 + 3]! / 255;
  const { byComponentId, components, maxPixels } = traceAlphaBaseSupports(alpha, width, height);
  const product = components.find(({ pixels }) => pixels === maxPixels);
  const base = product && byComponentId.get(product.id);
  if (!product || !base?.segments.length) return null;
  // A lamp hangs from the top edge and ends in a tip. A bottle whose top is cut off stands on most of its width.
  const left = Math.min(...base.segments.map(({ start }) => start)), right = Math.max(...base.segments.map(({ end }) => end));
  if (product.box.y <= 1 && right - left < product.box.width / 2) return null;
  const narrowest = Math.min(...base.segments.map(({ end, start }) => end - start));
  // Between legs, a wide part that ends higher up is the underside, not a foot.
  const feet = base.segments.filter(({ bottom, columns, end, start }) => bottom - columns.reduce((least, y) => Math.min(least, y), bottom) <= product.box.height * MOST_RISE
    && (!base.multiSupport || end - start <= narrowest * 2.5 || base.deepest - bottom <= base.scale * 0.02));
  const scale = layer.size.w / width;
  const tall = product.box.height * scale;
  const pools: { path: VectorPath; alpha: number }[] = [];
  const ground: Point[] = [];
  let deepest = 0;
  if (!feet.length) {
    // Cut off below: the ground it lies on is not in the photo.
    if (base.deepest >= height - 2) return null;
    // Map base columns into document space first so a Straighten rotation still casts a horizontal ground shadow.
    const docBase: Point[] = [];
    let docDeepest = -Infinity, docLeft = Infinity, docRight = -Infinity;
    for (const seg of base.segments) {
      for (let col = 0; col < seg.columns.length; col += 1) {
        const point = trySourceToDocumentPoint(layer, {
          x: (seg.start + col + 0.5) * layer.sourceSize.w / width,
          y: (seg.columns[col]! + 1) * layer.sourceSize.h / height,
        });
        if (!point) return null;
        docBase.push(point);
        if (point.y > docDeepest) docDeepest = point.y;
        if (point.x < docLeft) docLeft = point.x;
        if (point.x > docRight) docRight = point.x;
      }
    }
    if (!docBase.length) return null;
    const band = tall * 0.25;
    let lowLeft = Infinity, lowRight = -Infinity;
    for (const point of docBase) {
      if (docDeepest - point.y <= band) {
        if (point.x < lowLeft) lowLeft = point.x;
        if (point.x > lowRight) lowRight = point.x;
      }
    }
    if (lowRight < lowLeft) return null;
    const docWidth = Math.max(1, docRight - docLeft);
    const minSpan = Math.max(2, docWidth * 0.45);
    const center = (lowLeft + lowRight) / 2;
    const span = Math.max(lowRight - lowLeft, minSpan);
    const startX = Math.max(docLeft, center - span / 2);
    const endX = Math.min(docRight, center + span / 2);
    const wide = Math.max(1, endX - startX);
    const drop = Math.max(2, Math.min(wide * 0.16, tall * 0.055));
    if (docDeepest + drop > canvas.height - 2) return null;
    const spread = Math.max(wide * 0.08, drop * 0.5);
    const count = Math.min(FOOT_POINTS, Math.max(8, Math.round(wide / Math.max(1, scale))));
    const top: Point[] = [], bottom: Point[] = [];
    for (let step = 0; step < count; step += 1) {
      const along = step / (count - 1);
      const x = startX + along * (endX - startX) + (along - 0.5) * spread;
      const arc = drop * Math.sqrt(Math.max(0, 1 - (2 * along - 1) ** 2));
      top.push({ x, y: docDeepest - drop * 0.2 });
      bottom.push({ x, y: docDeepest - drop * 0.2 + arc });
    }
    pools.push({ path: { subpaths: [{ closed: true, anchors: [...top, ...bottom.reverse()] }] }, alpha: 0.72 });
    return { pools, blur: Math.min(300, Math.max(0.7, drop * 0.65)) };
  }
  for (const { columns, end, start } of feet) {
    const wide = (end - start) * scale;
    const drop = Math.max(2, base.multiSupport ? tall * 0.014 : 0, Math.min(wide * 0.2, tall * 0.055));
    const spread = Math.max(wide * 0.08, drop * 0.5);
    const count = Math.min(FOOT_POINTS, columns.length);
    const top: Point[] = [], bottom: Point[] = [];
    for (let step = 0; step < count; step += 1) {
      const along = count === 1 ? 0.5 : step / (count - 1);
      const column = Math.round(along * (columns.length - 1));
      const point = trySourceToDocumentPoint(layer, {
        x: (start + column + 0.5) * layer.sourceSize.w / width, y: (columns[column]! + 1) * layer.sourceSize.h / height,
      });
      if (!point) return null;
      const x = point.x + (along - 0.5) * spread;
      if (point.y + drop > canvas.height - 2) return null;
      top.push({ x, y: point.y - drop * 0.35 });
      bottom.push({ x, y: point.y - drop * 0.35 + drop * Math.sqrt(Math.max(0, 1 - (2 * along - 1) ** 2)) });
    }
    pools.push({ path: { subpaths: [{ closed: true, anchors: [...top, ...bottom.reverse()] }] }, alpha: 1 });
    ground.push(...top);
    deepest = Math.max(deepest, drop);
  }
  // A thing on legs also shades the ground they stand on.
  if (base.multiSupport && ground.length > 2) pools.push({ path: { subpaths: [{ closed: true, anchors: convexHull(ground) }] }, alpha: 0.35 });
  return { pools, blur: Math.min(300, Math.max(0.7, deepest * 0.45)) };
}

function shadowLayer(document: Document, photo: Layer, name: string, { pools, blur }: GroundShadow, maxTextureSize: number,
  reach: (effects: Layer['effects']) => number): Layer | null {
  const content = validateVectorContent({
    shapes: pools.map(({ alpha, path }) => ({
      id: createId('shape'),
      path,
      fill: { color: '#000000', alpha, enabled: true },
      stroke: { color: '#000000', alpha: 1, enabled: false, width: 0 },
    })),
  });
  if (!content) return null;
  const soft = createNewAdjustmentNode('gaussian-blur');
  soft.params.stdDevX = blur;
  soft.params.stdDevY = blur;
  const whole = createRasterLayer({ name, width: document.width, height: document.height, parentId: photo.parentId });
  whole.opacity = SHADOW_OPACITY;
  whole.effects = [soft];
  return planNewShapeLayer(whole, content, maxTextureSize, reach(whole.effects));
}

const freeName = (document: Document, name: string) => {
  const taken = new Set(document.layers.map((layer) => layer.name));
  let free = name;
  for (let count = 2; taken.has(free); count += 1) free = `${name} ${count}`;
  return free;
};

/** The whole result for one choice of switches, made from the photo as it was. Null when nothing would change. */
export function planShopReady(before: Document, facts: ShopReadyFacts, switches: ShopReadySwitches, limits: {
  readonly maxTextureSize: number;
  readonly reach: (effects: Layer['effects'], document: Document) => number;
}): ShopReadyPlan | null {
  const angle = switches.straighten ? facts.turn : 0;
  const cutout = switches.background ? facts.cutout : null;
  let after: Document = { ...before, selection: null };
  let maskCuts: ShopReadyMaskCut[] = [];
  let move: DocumentGeometryPlan | null = null;
  if (angle !== 0 || switches.square) {
    const frame = frameFor(before, facts, switches, angle, Math.min(16384, limits.maxTextureSize));
    const crop: CropOperation = { kind: 'crop', x: frame.x, y: frame.y, width: frame.w, height: frame.h, angle, pastEdges: true };
    const plan = planDocumentGeometry(after, crop);
    if (plan.kind === 'refused') throw new Error(`The frame was refused: ${plan.reason}.`);
    if (plan.kind === 'planned') {
      move = plan;
      after = plan.after;
      maskCuts = plan.resourceEntries.flatMap(({ mask, movedMaskCrop }, at) =>
        mask ? [{ before: before.layers[at]!, after: plan.after.layers[at]!, crop: movedMaskCrop ?? crop }] : []);
    }
  }
  const at = after.layers.findIndex((layer) => layer.id === facts.layerId);
  const placed = after.layers[at];
  if (!placed) return null;
  const photo: Layer = {
    ...placed,
    ...(cutout ? { hasMask: true, maskEnabled: true, maskLinked: true, maskProperties: undefined } : {}),
    ...(switches.light ? { effects: [...placed.effects, ...lightNodes(facts.light, before)] } : {}),
  };
  const backdrop = cutout
    ? createRasterLayer({ name: freeName(after, 'White Background'), width: after.width, height: after.height, parentId: photo.parentId }) : null;
  const contact = cutout && switches.shadow ? groundShadow(placed, cutout.sample, after) : null;
  const shadow = contact
    ? shadowLayer(after, photo, freeName(after, 'Shadow'), contact, limits.maxTextureSize, (effects) => limits.reach(effects, after)) : null;
  const layers = [...after.layers];
  layers.splice(at, 1, ...(backdrop ? [backdrop] : []), ...(shadow ? [shadow] : []), photo);
  const changed = angle !== 0 || switches.light || cutout !== null || after.width !== before.width || after.height !== before.height;
  return changed ? { after: { ...after, layers, activeLayerId: photo.id }, move, masked: cutout !== null, maskCuts, backdrop, shadow } : null;
}
