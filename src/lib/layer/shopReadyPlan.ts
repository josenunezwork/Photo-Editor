import { createNewAdjustmentNode } from '@/engine/ops/registry';
import { planDocumentGeometry } from '@/lib/document/documentGeometry';
import { rotatePointAround } from '@/lib/layer/layerTransform';
import { measureContactShadow, type ContactShadow } from '@/lib/layer/contactShadow';
import { shapePathFromRect, validateVectorContent } from '@/model/VectorContent';
import { planNewShapeLayer } from '@/lib/vector/shapeSourcePlan';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { Document } from '@/model/Document';
import { createId, createRasterLayer, type Layer } from '@/model/Layer';
import type { PointShape as Point, RectShape, Selection } from '@/model/Selection';
import { constrainRotatedCrop } from '@/tools/cropOutput';

export type ShopReadyStep = 'straighten' | 'background' | 'shadow' | 'light' | 'square';
export type ShopReadySwitches = Readonly<Record<ShopReadyStep, boolean>>;

/** A small copy of the photo in its own pixels; alpha is how much of each belongs to the product. */
export interface ShopReadySample { readonly width: number; readonly height: number; readonly data: Uint8Array }

export interface ShopReadyLight {
  /** What each channel is multiplied by so that the backdrop is a neutral white. */
  readonly gains: readonly [number, number, number];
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

export interface ShopReadyPlan {
  readonly after: Document;
  /** The photo's layer gets its mask with this step. */
  readonly masked: boolean;
  readonly backdrop: Layer | null;
  readonly shadow: Layer | null;
}

/** The product's larger side in the square, as the shops that say so ask for it. */
const FILL = 0.875;
const SHADOW_OPACITY = 0.4;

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
    return cut ? whole : constrainRotatedCrop(whole, size, angle);
  }
  const middle = product ? { x: product.x + product.w / 2, y: product.y + product.h / 2 } : center;
  if (cut) {
    const side = Math.min(maxSide, Math.ceil(Math.max(product.w, product.h) / FILL));
    return { x: Math.round(middle.x - side / 2), y: Math.round(middle.y - side / 2), w: side, h: side };
  }
  const side = Math.min(size.width, size.height);
  const x = Math.min(size.width - side, Math.max(0, middle.x - side / 2)), y = Math.min(size.height - side, Math.max(0, middle.y - side / 2));
  return constrainRotatedCrop({ x, y, w: side, h: side }, size, angle);
}

function lightNodes(light: ShopReadyLight | null, document: Document): AdjustmentNode[] {
  const nodes: AdjustmentNode[] = [];
  if (light && light.gains.some((gain) => gain !== 1)) {
    const balance = createNewAdjustmentNode('channel-mixer');
    [balance.params.rr, balance.params.gg, balance.params.bb] = light.gains;
    nodes.push(balance);
  }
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

function shadowLayer(document: Document, photo: Layer, name: string, { rect, blur }: ContactShadow, maxTextureSize: number,
  reach: (effects: Layer['effects']) => number): Layer | null {
  const content = validateVectorContent({
    shapes: [{
      id: createId('shape'),
      path: shapePathFromRect('ellipse', rect),
      fill: { color: '#000000', alpha: 1, enabled: true },
      stroke: { color: '#000000', alpha: 1, enabled: false, width: 0 },
    }],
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
  if (angle !== 0 || switches.square) {
    const frame = frameFor(before, facts, switches, angle, Math.min(16384, limits.maxTextureSize));
    const plan = planDocumentGeometry(after, { kind: 'crop', x: frame.x, y: frame.y, width: frame.w, height: frame.h, angle, pastEdges: true });
    if (plan.kind === 'refused') return null;
    if (plan.kind === 'planned') after = plan.after;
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
  const contact = cutout && switches.shadow ? measureContactShadow(placed, cutout.sample, null, after) : null;
  const shadow = contact
    ? shadowLayer(after, photo, freeName(after, 'Shadow'), contact, limits.maxTextureSize, (effects) => limits.reach(effects, after)) : null;
  const layers = [...after.layers];
  layers.splice(at, 1, ...(backdrop ? [backdrop] : []), ...(shadow ? [shadow] : []), photo);
  const changed = angle !== 0 || switches.light || cutout !== null || after.width !== before.width || after.height !== before.height;
  return changed ? { after: { ...after, layers, activeLayerId: photo.id }, masked: cutout !== null, backdrop, shadow } : null;
}
