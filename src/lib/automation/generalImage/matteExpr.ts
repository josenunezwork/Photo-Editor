import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { dilate, erode } from '@/lib/marketplace/morphology';
import type { Size } from '@/lib/marketplace/types';
import { confirmResolvedMatte, replaceGroundingRef } from './groundingConfirmation';
import { bridgeCloseAcross, computeHolesOf } from './overlayBridgeClosure';
import { isStructuralRemovalFill } from './structuralRemovalFill';
import type {
  Layer,
  LayerProgram,
  MatteExpr,
  MatteGrid,
  MatteWriteScope,
  NormRect,
  PartAtlas,
  PartRef,
  PixelRect,
  Raster,
  ResolvedMatte,
  ResolveMatteFn,
  RgbCrop,
} from './layerProgramTypes';

export { computeHolesOf } from './overlayBridgeClosure';

/** Default outer boundary band width (pixels) returned in `ResolvedMatte.band`. */
export const DEFAULT_MATTE_BAND_PX = 4;

/** Maximum allowed morphological ring radius in pixels to prevent runaway allocations. */
export const MAX_MATTE_RING_PX = 64;

/** Maximum AST depth and term count accepted when parsing untrusted `MatteExpr` payloads. */
export const MATTE_EXPR_LIMITS = /*#__PURE__*/ Object.freeze({
  maxDepth: 6,
  maxTerms: 16,
  maxBranchChildren: 8,
  maxPartIdLength: 64,
  maxPickNumber: 256,
});

const PART_ID_RE = /^[a-z0-9][a-z0-9:_-]{0,63}$/u;

/** Simplify trusted, host-built expressions without changing their alpha or grounding order. */
export function normalizeMatteExpr(expr: MatteExpr, maxChildren: number = MATTE_EXPR_LIMITS.maxBranchChildren): MatteExpr {
  const visit = (child: MatteExpr) => normalizeMatteExpr(child, maxChildren);
  if ('pick' in expr) return Object.freeze({ pick: expr.pick });
  if ('part' in expr) return Object.freeze({ part: expr.part });
  if ('rect' in expr) return Object.freeze({ rect: Object.freeze({ ...expr.rect }) });
  if ('ring' in expr) return Object.freeze({ ring: visit(expr.ring), px: expr.px });
  if ('holesOf' in expr) return Object.freeze({ holesOf: visit(expr.holesOf) });
  if ('not' in expr) {
    const child = visit(expr.not);
    return 'not' in child ? child.not : Object.freeze({ not: child });
  }
  if ('minus' in expr) return Object.freeze({ minus: Object.freeze([visit(expr.minus[0]), visit(expr.minus[1])] as const) });

  const kind = 'union' in expr ? 'union' : 'intersect';
  const children = ('union' in expr ? expr.union : expr.intersect).map(visit);
  const flat = children.flatMap(child => kind === 'union' && 'union' in child && child.union.length ? child.union
    : kind === 'intersect' && 'intersect' in child && child.intersect.length ? child.intersect : [child]);
  const unique = (items: readonly MatteExpr[]) => [...new Map(items.map(child => [JSON.stringify(child), child])).values()];
  const flattened = unique(flat);
  const terms = flattened.length <= maxChildren ? flattened : unique(children);
  if (terms.length === 1) return terms[0]!;
  return kind === 'union' ? Object.freeze({ union: Object.freeze(terms) }) : Object.freeze({ intersect: Object.freeze(terms) });
}

export function mapMattePartRefs(expr: MatteExpr, map: (ref: PartRef) => PartRef): MatteExpr {
  const visit = (child: MatteExpr) => mapMattePartRefs(child, map);
  if ('pick' in expr || 'part' in expr) return map(expr);
  if ('rect' in expr) return expr;
  if ('union' in expr) return Object.freeze({ union: Object.freeze(expr.union.map(visit)) });
  if ('intersect' in expr) return Object.freeze({ intersect: Object.freeze(expr.intersect.map(visit)) });
  if ('minus' in expr) return Object.freeze({ minus: Object.freeze([visit(expr.minus[0]), visit(expr.minus[1])] as const) });
  if ('ring' in expr) return Object.freeze({ ring: visit(expr.ring), px: expr.px });
  if ('holesOf' in expr) return Object.freeze({ holesOf: visit(expr.holesOf) });
  return Object.freeze({ not: visit(expr.not) });
}

interface EvaluatedMask {
  readonly alpha: Uint8Array;
  readonly reliable: boolean;
}

interface MatteBridge {
  readonly getProduct: (ref: PartRef) => Uint8Array | undefined;
  readonly protect: boolean;
}

/**
 * Computes a boundary ring of width `|px|` around a matte:
 * - `px > 0`: outer ring `dilate(m, px) \ m`
 * - `px < 0`: inner ring `m \ erode(m, |px|)`
 * - `px === 0`: empty mask
 */
export function computeRing(mask: Uint8Array, width: number, height: number, px: number): Uint8Array {
  const n = width * height;
  if (n === 0 || mask.length !== n || !Number.isFinite(px) || Math.round(px) === 0) {
    return new Uint8Array(n);
  }
  const radius = Math.max(1, Math.min(MAX_MATTE_RING_PX, Math.round(Math.abs(px))));
  // A plain loop: a mapping `Uint8Array.from` pays a callback per pixel, and rings are resolved many times per draft.
  const binary = new Uint8Array(n);
  for (let i = 0; i < n; i++) binary[i] = mask[i]! >= 128 ? 1 : 0;
  const out = new Uint8Array(n);
  if (px > 0) {
    const dilated = dilate(binary, width, height, radius);
    for (let i = 0; i < n; i++) {
      if (dilated[i]! && !binary[i]!) out[i] = 255;
    }
  } else {
    const eroded = erode(binary, width, height, radius);
    for (let i = 0; i < n; i++) {
      if (binary[i]! && !eroded[i]!) out[i] = 255;
    }
  }
  return out;
}

export function tightBounds(alpha: Uint8Array, width: number, height: number): PixelRect {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      if (alpha[row + x]! === 0) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return maxX >= minX && maxY >= minY
    ? { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }
    : { x: 0, y: 0, width: 0, height: 0 };
}

function maxRingMargin(expr: MatteExpr | undefined): number {
  if (!expr) return 0;
  if ('pick' in expr || 'part' in expr || 'rect' in expr) return 0;
  if ('not' in expr) return maxRingMargin(expr.not);
  if ('holesOf' in expr) return Math.max(4, maxRingMargin(expr.holesOf));
  if ('ring' in expr) {
    const r = Math.min(MAX_MATTE_RING_PX, Math.abs(Math.round(expr.px)));
    return r + maxRingMargin(expr.ring);
  }
  if ('minus' in expr) {
    return Math.max(maxRingMargin(expr.minus[0]), maxRingMargin(expr.minus[1]));
  }
  if ('union' in expr) {
    let best = 0;
    for (const child of expr.union) best = Math.max(best, maxRingMargin(child));
    return best;
  }
  let best = 0;
  for (const child of expr.intersect) best = Math.max(best, maxRingMargin(child));
  return best;
}

function exprUsesGlobalInversion(expr: MatteExpr | undefined): boolean {
  if (!expr) return false;
  if ('pick' in expr || 'part' in expr || 'rect' in expr) return false;
  if ('not' in expr) return true;
  if ('holesOf' in expr) return exprUsesGlobalInversion(expr.holesOf);
  if ('ring' in expr) return exprUsesGlobalInversion(expr.ring);
  if ('minus' in expr) return exprUsesGlobalInversion(expr.minus[0]) || exprUsesGlobalInversion(expr.minus[1]);
  if ('union' in expr) return expr.union.some(exprUsesGlobalInversion);
  return expr.intersect.some(exprUsesGlobalInversion);
}

const cornerArtworkCache = new WeakMap<PartAtlas, Map<string, Uint8Array | null>>();
const protectionCounts = { holesPathCalls: 0, holesComputed: 0, backdropAttachCalls: 0, coreLockCalls: 0,
  shadowRefsFiltered: 0, backdropProtectionPixelsByKind: {} as Record<string, number> };
export function cornerProtectionCounts(): Readonly<typeof protectionCounts> {
  return { ...protectionCounts, backdropProtectionPixelsByKind: { ...protectionCounts.backdropProtectionPixelsByKind } };
}

export function isProtectedCornerMarkRef(atlas: PartAtlas, ref: PartRef): boolean {
  const part = atlas.getPartMeta?.(ref);
  return part?.kind === 'logo' && part.id.startsWith('corner-mark:') && Boolean(atlas.getMarkCore);
}

/** Enclosed white artwork belongs to the mark; its exterior plate belongs to the backdrop. */
export function protectedPartMask(atlas: PartAtlas, ref: PartRef, grid: MatteGrid, roi?: PixelRect): Uint8Array | null {
  if (!isProtectedCornerMarkRef(atlas, ref)) return atlas.getMask(ref, grid, roi);
  const id = atlas.getPartMeta!(ref)!.id;
  let cache = cornerArtworkCache.get(atlas);
  if (!cache) { cache = new Map(); cornerArtworkCache.set(atlas, cache); }
  if (!cache.has(id)) {
    const core = atlas.getMarkCore!(ref, 'working');
    const { width, height } = atlas.workingSize;
    if (!core || core.length !== width * height) cache.set(id, null);
    else {
      // Flood filling a cropped ring opens its interior at the crop border. Close it before projecting.
      const holes = computeHolesOf(core, width, height);
      cache.set(id, core.map((value, i) => Math.max(value, holes[i]!)));
      protectionCounts.holesComputed++;
    }
  }
  const protectedMask = cache.get(id);
  if (!protectedMask) return atlas.getMask(ref, grid, roi);
  protectionCounts.holesPathCalls++;
  if (grid === 'working' && !roi) return protectedMask;
  const size = grid === 'working' ? atlas.workingSize : atlas.nativeSize;
  // projectWriteScope takes the minimum over a footprint. Project the allowance so any
  // protected source coverage remains protected at fractional native pixel boundaries.
  return projectWriteScope(protectedMask.map(value => 255 - value), atlas.workingSize, size,
    roi ?? { x: 0, y: 0, ...size }).map(value => 255 - value);
}

function samePartRef(atlas: PartAtlas, a: PartRef, b: PartRef): boolean {
  const idA = atlas.getPartMeta?.(a)?.id ?? ('part' in a ? a.part : undefined);
  const idB = atlas.getPartMeta?.(b)?.id ?? ('part' in b ? b.part : undefined);
  return idA !== undefined && idB !== undefined ? idA === idB : 'pick' in a && 'pick' in b && a.pick === b.pick;
}

/** Only a complete grounded backdrop can reuse the product silhouette's edge model. */
export function backdropComplementProductRef(where: MatteExpr, atlas: PartAtlas): PartRef | null {
  const children = 'union' in where ? where.union : [where];
  let backdrop: PartRef | null = null;
  let bare = false;
  for (const child of children) {
    const ref = 'ring' in child ? child.ring : child;
    if (!('part' in ref || 'pick' in ref)) return null;
    if (backdrop && !samePartRef(atlas, backdrop, ref)) return null;
    backdrop = ref;
    if (!('ring' in child)) bare = true;
  }
  if (!bare || !backdrop || atlas.getPartMeta?.(backdrop)?.kind !== 'backdrop' || !atlas.isReliable(backdrop)) return null;
  const parts = atlas.listPartMeta?.() ?? [atlas.getPartMeta?.({ part: 'product' })].filter(p => p != null);
  const products = parts.filter(p => p.kind === 'product' && atlas.isReliable({ part: p.id }));
  if (products.length !== 1) return null;
  const product = { part: products[0]!.id };
  const fg = atlas.getMask(product, 'working');
  const bg = atlas.getMask(backdrop, 'working');
  const length = atlas.workingSize.width * atlas.workingSize.height;
  if (!fg || !bg || fg.length !== length || bg.length !== length) return null;
  const shadows: Uint8Array[] = [];
  for (const part of parts) if (part.kind === 'cast-shadow') {
    const ref = { part: part.id };
    const mask = atlas.getMask(ref, 'working');
    if (!atlas.isReliable(ref) || !mask || mask.length !== length) return null;
    shadows.push(mask);
  }
  let hasProduct = false, hasBackdrop = false;
  for (let i = 0; i < length; i++) {
    let front = fg[i]!;
    hasProduct ||= front > 0;
    hasBackdrop ||= bg[i]! > 0;
    for (const shadow of shadows) front = Math.max(front, shadow[i]!);
    if (Math.abs(bg[i]! - (255 - front)) > 1) return null;
  }
  if (!hasProduct || !hasBackdrop) return null;
  protectionCounts.backdropAttachCalls++;
  return product;
}

function erodedProductCoreMask(atlas: PartAtlas, ref: PartRef, grid: MatteGrid, roi?: PixelRect): Uint8Array | null {
  const size = grid === 'working' ? atlas.workingSize : atlas.nativeSize;
  const scale = Math.max(size.width / atlas.workingSize.width, size.height / atlas.workingSize.height);
  const radius = Math.max(1, Math.round(2 * scale));
  const crop = roi ?? { x: 0, y: 0, ...size };
  if (!crop.width || !crop.height) return new Uint8Array(0);
  const x = Math.max(0, crop.x - radius), y = Math.max(0, crop.y - radius);
  const padded = { x, y, width: Math.min(size.width, crop.x + crop.width + radius) - x,
    height: Math.min(size.height, crop.y + crop.height + radius) - y };
  const mask = atlas.getMask(ref, grid, padded);
  if (!mask || mask.length !== padded.width * padded.height) return null;
  // Erosion treats array borders as outside. Padding prevents false erosion at native tile seams.
  const core = erode(mask.map(value => value === 255 ? 1 : 0), padded.width, padded.height, radius);
  const result = new Uint8Array(crop.width * crop.height);
  for (let row = 0; row < crop.height; row++) for (let col = 0; col < crop.width; col++) {
    result[row * crop.width + col] = core[(crop.y - y + row) * padded.width + crop.x - x + col] ? 255 : 0;
  }
  protectionCounts.coreLockCalls++;
  return result;
}

/**
 * Hard-edged `{ rect }` coverage on a grid of `size`, cropped to `roi`: a pixel is inside when its centre is, so the
 * working and native grids cover the same place.
 */
export function rectMatteAlpha(rect: NormRect, size: Size, roi: PixelRect): Uint8Array {
  const out = new Uint8Array(roi.width * roi.height);
  const edge = (value: number, extent: number) => Math.min(extent, Math.max(0, Math.ceil((value * extent) / 10_000 - 0.5)));
  const x0 = Math.max(edge(rect.left, size.width), roi.x), x1 = Math.min(edge(rect.right, size.width), roi.x + roi.width);
  const y0 = Math.max(edge(rect.top, size.height), roi.y), y1 = Math.min(edge(rect.bottom, size.height), roi.y + roi.height);
  for (let y = y0; y < y1; y++) out.fill(255, (y - roi.y) * roi.width + x0 - roi.x, (y - roi.y) * roi.width + x1 - roi.x);
  return out;
}

interface ProtectionMode {
  readonly productCoreLock?: PartRef;
}

/**
 * Evaluates a `MatteExpr` on the requested grid (full working grid or a bounded native ROI).
 * Leaves are grounded `PartRef`s and, only from a saved role method's fixed place, a hard `{ rect }`.
 */
function evaluateExpr(
  expr: MatteExpr,
  atlas: PartAtlas,
  grid: MatteGrid,
  width: number,
  height: number,
  roi?: PixelRect,
  bridge?: MatteBridge,
  protection?: ProtectionMode,
): EvaluatedMask {
  const n = width * height;
  if ('pick' in expr || 'part' in expr) {
    const mask = (bridge?.protect ? bridge.getProduct(expr) : undefined) ?? (protection?.productCoreLock && samePartRef(atlas, expr, protection.productCoreLock)
      ? erodedProductCoreMask(atlas, expr, grid, roi)
      : protection ? protectedPartMask(atlas, expr, grid, roi) : atlas.getMask(expr, grid, roi));
    if (!mask || mask.length !== n) {
      return { alpha: new Uint8Array(n), reliable: false };
    }
    return { alpha: mask, reliable: atlas.isReliable(expr) };
  }
  if ('rect' in expr) {
    const size = grid === 'working' ? atlas.workingSize : atlas.nativeSize;
    return { alpha: rectMatteAlpha(expr.rect, size, roi ?? { x: 0, y: 0, width, height }), reliable: true };
  }
  if ('not' in expr) {
    const closed = bridge && ('part' in expr.not || 'pick' in expr.not) && bridge.getProduct(expr.not);
    const inner = closed ? { alpha: closed, reliable: true } : evaluateExpr(expr.not, atlas, grid, width, height, roi, bridge, protection);
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) out[i] = 255 - inner.alpha[i]!;
    return { alpha: out, reliable: inner.reliable };
  }
  if ('holesOf' in expr) {
    const inner = evaluateExpr(expr.holesOf, atlas, grid, width, height, roi, bridge, protection);
    return { alpha: computeHolesOf(inner.alpha, width, height), reliable: inner.reliable };
  }
  if ('ring' in expr) {
    const inner = evaluateExpr(expr.ring, atlas, grid, width, height, roi, bridge, protection);
    const scale = grid === 'native-roi'
      ? Math.max(
          atlas.nativeSize.width / Math.max(1, atlas.workingSize.width),
          atlas.nativeSize.height / Math.max(1, atlas.workingSize.height),
        )
      : 1;
    const scaledPx = expr.px === 0 ? 0 : Math.sign(expr.px) * Math.max(1, Math.round(Math.abs(expr.px) * scale));
    return { alpha: computeRing(inner.alpha, width, height, scaledPx), reliable: inner.reliable };
  }
  if ('union' in expr) {
    if (expr.union.length === 0) return { alpha: new Uint8Array(n), reliable: false };
    const out = new Uint8Array(n);
    let reliable = true;
    for (const child of expr.union) {
      const res = evaluateExpr(child, atlas, grid, width, height, roi, bridge, protection);
      reliable = reliable && res.reliable;
      for (let i = 0; i < n; i++) {
        if (res.alpha[i]! > out[i]!) out[i] = res.alpha[i]!;
      }
    }
    return { alpha: out, reliable };
  }
  if ('intersect' in expr) {
    if (expr.intersect.length === 0) return { alpha: new Uint8Array(n), reliable: false };
    const first = evaluateExpr(expr.intersect[0]!, atlas, grid, width, height, roi, bridge, protection);
    const out = first.alpha.slice();
    let reliable = first.reliable;
    for (let k = 1; k < expr.intersect.length; k++) {
      const res = evaluateExpr(expr.intersect[k]!, atlas, grid, width, height, roi, bridge, protection);
      reliable = reliable && res.reliable;
      for (let i = 0; i < n; i++) {
        if (res.alpha[i]! < out[i]!) out[i] = res.alpha[i]!;
      }
    }
    return { alpha: out, reliable };
  }
  const left = evaluateExpr(expr.minus[0], atlas, grid, width, height, roi, bridge, protection);
  const right = evaluateExpr(expr.minus[1], atlas, grid, width, height, roi, bridge, protection);
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = Math.max(0, left.alpha[i]! - right.alpha[i]!);
  }
  return { alpha: out, reliable: left.reliable && right.reliable };
}

/** Positive mark evidence follows its own branch through a compound matte. */
export function resolveGroundedMark(
  expr: MatteExpr, atlas: PartAtlas, grid: MatteGrid, roi: PixelRect,
): Uint8Array | null {
  if ('part' in expr || 'pick' in expr) {
    const alpha = atlas.getMarkCore?.(expr, grid, roi);
    return alpha?.length === roi.width * roi.height ? alpha : null;
  }
  const evaluate = (child: MatteExpr) => evaluateExpr(child, atlas, grid, roi.width, roi.height, roi).alpha;
  if ('minus' in expr) {
    const mark = resolveGroundedMark(expr.minus[0], atlas, grid, roi);
    if (!mark) return null;
    const excluded = evaluate(expr.minus[1]);
    return mark.map((value, i) => Math.max(0, value - excluded[i]!));
  }
  const children = 'union' in expr ? expr.union : 'intersect' in expr ? expr.intersect : [];
  let mark: Uint8Array | null = null;
  for (const child of children) {
    const alpha = resolveGroundedMark(child, atlas, grid, roi);
    if (!alpha) continue;
    if (!mark) mark = alpha.slice();
    else for (let i = 0; i < mark.length; i++) mark[i] = Math.max(mark[i]!, alpha[i]!);
  }
  if (mark && 'intersect' in expr) {
    const allowed = evaluate(expr);
    for (let i = 0; i < mark.length; i++) mark[i] = Math.min(mark[i]!, allowed[i]!);
  }
  return mark;
}

/** A projected pixel may only write where its entire footprint is admitted. */
export function projectWriteScope(alpha: Uint8Array, source: Size, target: Size, roi: PixelRect): Uint8Array {
  const result = new Uint8Array(roi.width * roi.height);
  if (source.width <= 0 || source.height <= 0 || alpha.length !== source.width * source.height) return result;
  if (source.width === target.width && source.height === target.height) {
    for (let y = 0; y < roi.height; y++) {
      const start = (roi.y + y) * source.width + roi.x;
      result.set(alpha.subarray(start, start + roi.width), y * roi.width);
    }
    return result;
  }
  for (let y = 0; y < roi.height; y++) {
    const top = Math.floor((roi.y + y) * source.height / target.height);
    const bottom = Math.ceil((roi.y + y + 1) * source.height / target.height);
    for (let x = 0; x < roi.width; x++) {
      const left = Math.floor((roi.x + x) * source.width / target.width);
      const right = Math.ceil((roi.x + x + 1) * source.width / target.width);
      let allowed = 255;
      for (let sy = top; sy < bottom && allowed; sy++) {
        for (let sx = left; sx < right && allowed; sx++) {
          allowed = Math.min(allowed, alpha[sy * source.width + sx] ?? 0);
        }
      }
      result[y * roi.width + x] = allowed;
    }
  }
  return result;
}

const containmentFences = new WeakMap<MatteWriteScope, MatteWriteScope | null>();

/**
 * Records which part of a write scope is a containment fence (stay inside this part, this permission) as opposed to a
 * box hint (where to look). `null` means the scope has no containment fence: all of it is a hint.
 */
export function withContainmentFence(scope: MatteWriteScope, containment: MatteWriteScope | null): MatteWriteScope {
  containmentFences.set(scope, containment);
  return scope;
}

/**
 * The containment fence of a write scope: what a paid removal zone may not leave. A scope with no record is all fence,
 * so an unmarked bound (an authored rectangle, an older scope) keeps clipping as before.
 */
export function containmentFenceOf(scope: MatteWriteScope): MatteWriteScope | null {
  return containmentFences.has(scope) ? containmentFences.get(scope)! : scope;
}

/** 255 where a working pixel is nearer (chamfer 3-4) to `free` than to `held`; a tie stays with `held`. */
function nearerTo(free: Uint8Array, held: Uint8Array, width: number, height: number): Uint8Array {
  const distance = (mask: Uint8Array) => {
    const d = Float32Array.from(mask, value => value ? 0 : 1e9);
    const read = (x: number, y: number, cost: number) => x < 0 || y < 0 || x >= width || y >= height ? 1e9 : d[y * width + x]! + cost;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (d[i]) d[i] = Math.min(d[i]!, read(x - 1, y, 3), read(x, y - 1, 3), read(x - 1, y - 1, 4), read(x + 1, y - 1, 4));
    }
    for (let y = height - 1; y >= 0; y--) for (let x = width - 1; x >= 0; x--) {
      const i = y * width + x;
      if (d[i]) d[i] = Math.min(d[i]!, read(x + 1, y, 3), read(x, y + 1, 3), read(x + 1, y + 1, 4), read(x - 1, y + 1, 4));
    }
    return d;
  };
  const toFree = distance(free), toHeld = distance(held);
  return Uint8Array.from(toFree, (value, i) => value < toHeld[i]! ? 255 : 0);
}

/**
 * The walls of a combined target, from the walls of its parts; a part's search box is never one of them. Recording no
 * fence here would turn every box back into a wall, because an unmarked scope is all fence.
 * - union: each part keeps its own wall. When only some parts have one, the pixels nearer to a part without a wall are
 *   open and the rest stay behind the walls, so a free part never opens its neighbour's wall.
 * - intersect: every wall holds, and so does the coverage of a branch with no scope (`not` a kept part).
 */
function compoundContainmentFence(
  union: boolean, children: readonly MatteExpr[], scopes: readonly (MatteWriteScope | undefined)[], atlas: PartAtlas,
): MatteWriteScope | null {
  const { workingSize } = atlas;
  const coverage = (child: MatteExpr) => evaluateExpr(child, atlas, 'working', workingSize.width, workingSize.height).alpha;
  const sizeOf = (grid: 'working' | 'native-roi', size?: Size) => size ?? (grid === 'working' ? workingSize : atlas.nativeSize);
  const walls = children.map((child, index): MatteWriteScope | null => {
    const scope = scopes[index];
    if (scope) return containmentFenceOf(scope);
    if (union) return null;
    let mask: Uint8Array | null = null;
    return (grid, roi, size) => projectWriteScope(
      mask ??= coverage(child).map(value => value >= 128 ? 255 : 0), workingSize, sizeOf(grid, size), roi);
  });
  const fences = walls.filter((wall): wall is MatteWriteScope => wall !== null);
  if (!fences.length) return null;
  let open: Uint8Array | null = null;
  const openPixels = () => {
    if (open) return open;
    const free = new Uint8Array(workingSize.width * workingSize.height), held = new Uint8Array(free.length);
    for (const [index, child] of children.entries()) {
      const into = walls[index] ? held : free;
      const alpha = coverage(child);
      for (let i = 0; i < into.length; i++) if (alpha[i]) into[i] = 255;
    }
    return open = nearerTo(free, held, workingSize.width, workingSize.height);
  };
  return (grid, roi, size, softEdges) => {
    const bounds = fences.map(fence => fence(grid, roi, size, softEdges));
    if (union && fences.length < children.length) bounds.push(projectWriteScope(openPixels(), workingSize, sizeOf(grid, size), roi));
    return bounds.reduce((all, bound) => all.map((value, i) => union ? Math.max(value, bound[i]!) : Math.min(value, bound[i]!)));
  };
}

/**
 * Positive bounds intersect or unite with their branches. A branch without a bound contributes its
 * own coverage when combined with a bounded branch. Subtraction keeps the left ceiling and
 * morphology cannot enlarge a ceiling. The complement may write beyond the positive ceiling.
 */
export function matteWriteScope(expr: MatteExpr, atlas: PartAtlas): MatteWriteScope | undefined {
  if ('part' in expr || 'pick' in expr) return atlas.getWriteScope?.(expr);
  if ('rect' in expr) {
    const rect = expr.rect;
    return (grid, roi, gridSize) => rectMatteAlpha(rect, gridSize ?? (grid === 'working' ? atlas.workingSize : atlas.nativeSize), roi);
  }
  if ('not' in expr) return 'not' in expr.not ? matteWriteScope(expr.not.not, atlas) : undefined;
  if ('holesOf' in expr) return matteWriteScope(expr.holesOf, atlas);
  if ('ring' in expr) return matteWriteScope(expr.ring, atlas);
  if ('minus' in expr) return matteWriteScope(expr.minus[0], atlas);
  const union = 'union' in expr;
  const children = union ? expr.union : expr.intersect;
  const scopes = children.map(child => matteWriteScope(child, atlas));
  if (!scopes.some(Boolean)) return undefined;
  const bounded: MatteWriteScope = (grid, roi, gridSize, softEdges) => {
    const allowed = new Uint8Array(roi.width * roi.height).fill(union ? 0 : 255);
    const working = atlas.workingSize;
    const native = atlas.nativeSize;
    const size = gridSize ?? (grid === 'working' ? working : native);
    const differentGrid = grid === 'native-roi' && (native.width !== size.width || native.height !== size.height);
    for (const [index, child] of children.entries()) {
      const scope = scopes[index];
      const needsProjection = !scope && (differentGrid || (!union && grid === 'native-roi'
        && (working.width !== size.width || working.height !== size.height)));
      const projected = needsProjection
        ? projectWriteScope(evaluateExpr(child, atlas, 'working', working.width, working.height).alpha, working, size, roi)
        : undefined;
      const coverage = scope ? scope(grid, roi, size, softEdges) : differentGrid ? projected
        : evaluateExpr(child, atlas, grid, roi.width, roi.height, roi).alpha;
      const threshold = softEdges ? 1 : 128;
      for (let i = 0; i < allowed.length; i++) {
        const value = coverage?.[i] ?? 0;
        if (union) allowed[i] = Math.max(allowed[i]!, value);
        else allowed[i] = scope || (value >= threshold && (projected?.[i] ?? 255) >= threshold) ? Math.min(allowed[i]!, value) : 0;
      }
    }
    return allowed;
  };
  return withContainmentFence(bounded, compoundContainmentFence(union, children, scopes, atlas));
}

function combineWhereProtect(
  whereEval: EvaluatedMask,
  protectEval: EvaluatedMask | null,
): { readonly alpha: Uint8Array; readonly reliable: boolean } {
  const n = whereEval.alpha.length;
  const alpha = new Uint8Array(n);
  if (protectEval) {
    for (let i = 0; i < n; i++) {
      alpha[i] = Math.max(0, whereEval.alpha[i]! - protectEval.alpha[i]!);
    }
  } else {
    alpha.set(whereEval.alpha);
  }
  return { alpha, reliable: whereEval.reliable && (protectEval ? protectEval.reliable : true) };
}

const OVERLAY_KINDS = new Set(['mark', 'label', 'logo', 'text']);
const BRIDGE_EXCLUDED_KINDS = new Set(['person', 'hardware']);

function partKey(ref: PartRef): string {
  return 'part' in ref ? `part:${ref.part}` : `pick:${ref.pick}`;
}

function productRef(ref: PartRef, atlas: PartAtlas): boolean {
  const kind = atlas.getPartMeta?.(ref)?.kind;
  return (kind === 'product' || (!kind && 'part' in ref && ref.part === 'product')) && atlas.isReliable(ref);
}

function collectNegatedRefs(expr: MatteExpr): readonly PartRef[] {
  if ('part' in expr || 'pick' in expr || 'rect' in expr) return [];
  if ('not' in expr) return 'part' in expr.not || 'pick' in expr.not ? [expr.not] : collectNegatedRefs(expr.not);
  if ('ring' in expr) return collectNegatedRefs(expr.ring);
  if ('holesOf' in expr) return collectNegatedRefs(expr.holesOf);
  return ('union' in expr ? expr.union : 'intersect' in expr ? expr.intersect : expr.minus).flatMap(collectNegatedRefs);
}

function removalTarget(layer: Layer): MatteExpr | undefined {
  if (layer.kind !== 'patch') return undefined;
  const { source } = layer;
  if ('inpaint' in source || ('op' in source && (source.op === 'remove-mark' || source.op === 'remove-corner-mark'))
    || ('fill' in source && (source.fill === 'match-ring' || isStructuralRemovalFill(source.fill)))
    || ('generative' in source && source.generative.kind === 'remove')) return layer.where;
  return undefined;
}

/**
 * Full part context is necessary even when publishing a small native crop: the bridge endpoints
 * and the path from a hole to the exterior can both lie beyond the requested crop.
 */
export function backdropBridgeWriteScope(program: LayerProgram, layer: Layer, atlas: PartAtlas): MatteWriteScope | undefined {
  if (layer.kind !== 'patch') return undefined;
  const { source, where, protect } = layer;
  if (!('fill' in source && typeof source.fill !== 'string')
    && !('op' in source && (source.op === 'replace-background' || source.op === 'cutout-background'))) return undefined;
  const products = new Map([...collectNegatedRefs(where), ...(protect ? collectMatteRefs(protect) : [])]
    .filter(ref => productRef(ref, atlas)).map(ref => [partKey(ref), ref]));
  if (!products.size) return undefined;
  const parts = atlas.listPartMeta?.() ?? atlas.listParts().flatMap(id => atlas.getPartMeta?.({ part: id }) ?? []);
  const overlays: MatteExpr[] = parts.filter(part => part.reliable && OVERLAY_KINDS.has(part.kind)).map(part => ({ part: part.id }));
  for (const candidate of [...program.pre, ...program.post]) {
    const target = removalTarget(candidate);
    if (!target) continue;
    // Inversion alone can name an entire background, which is not overlay evidence.
    const refs = collectMatteRefs(target);
    if (!refs.length || exprUsesGlobalInversion(target)) continue;
    if (refs.every(ref => {
      const kind = atlas.getPartMeta?.(ref)?.kind;
      return kind && BRIDGE_EXCLUDED_KINDS.has(kind);
    })) continue;
    overlays.push(target);
  }
  if (!overlays.length) return undefined;
  const excluded = parts.filter(part => BRIDGE_EXCLUDED_KINDS.has(part.kind));

  const calculate = (grid: MatteGrid, size: Size): Uint8Array | null => {
    const { width, height } = size;
    const length = width * height;
    const roi = grid === 'native-roi' ? { x: 0, y: 0, width, height } : undefined;
    let overlay: Uint8Array | undefined;
    for (const expr of overlays) {
      const candidate = evaluateExpr(expr, atlas, grid, width, height, roi);
      if (!candidate.reliable) continue;
      overlay ??= new Uint8Array(length);
      for (let i = 0; i < length; i++) overlay[i] = Math.max(overlay[i]!, candidate.alpha[i]!);
    }
    if (!overlay?.some(Boolean)) return null;
    let blocked: Uint8Array | undefined;
    for (const part of excluded) {
      const mask = atlas.getMask({ part: part.id }, grid, roi);
      if (!mask || mask.length !== length) continue;
      blocked ??= new Uint8Array(length);
      for (let i = 0; i < length; i++) if (mask[i]) blocked[i] = 255;
    }
    const closedMasks = new Map<string, Uint8Array>();
    for (const [key, ref] of products) {
      const original = atlas.getMask(ref, grid, roi);
      if (!original || original.length !== length) continue;
      const closed = bridgeCloseAcross(original, overlay, width, height, blocked);
      if (closed !== original) closedMasks.set(key, closed);
    }
    if (!closedMasks.size) return null;
    const bridge = { getProduct: (ref: PartRef) => closedMasks.get(partKey(ref)), protect: false };
    const originalWhere = evaluateExpr(where, atlas, grid, width, height, roi);
    const closedWhere = evaluateExpr(where, atlas, grid, width, height, roi, bridge);
    const originalProtect = protect && evaluateExpr(protect, atlas, grid, width, height, roi, undefined, {});
    const closedProtect = protect && evaluateExpr(protect, atlas, grid, width, height, roi, { ...bridge, protect: true }, {});
    const allowed = new Uint8Array(length);
    // The publication ceiling only excludes pixels. Keep all ordinary writes, including soft
    // edge fits, at pixels where substituting the closed product did not reduce the matte.
    for (let i = 0; i < length; i++) {
      const before = originalWhere.alpha[i]! - (originalProtect?.alpha[i] ?? 0);
      const after = closedWhere.alpha[i]! - (closedProtect?.alpha[i] ?? 0);
      allowed[i] = before > 0 && after < before ? 0 : 255;
    }
    return allowed;
  };

  const cache = new Map<MatteGrid, Uint8Array | null>();
  return (grid, roi, output) => {
    const size = grid === 'working' ? atlas.workingSize : atlas.nativeSize;
    if (!cache.has(grid)) cache.set(grid, calculate(grid, size));
    const allowed = cache.get(grid);
    return allowed ? projectWriteScope(allowed, size, output ?? size, roi) : new Uint8Array(roi.width * roi.height).fill(255);
  };
}

/** Subtracted regions are explicit exclusions, including those inside a compound expression. */
function hasSubtraction(expr: MatteExpr): boolean {
  if ('minus' in expr) return true;
  if ('union' in expr) return expr.union.some(hasSubtraction);
  if ('intersect' in expr) return expr.intersect.some(hasSubtraction);
  if ('ring' in expr) return hasSubtraction(expr.ring);
  if ('holesOf' in expr) return hasSubtraction(expr.holesOf);
  if ('not' in expr) return hasSubtraction(expr.not);
  return false;
}

/** Resolve every protected part in crop coordinates, including subpixel coverage. */
export function silhouetteProtection(
  atlas: PartAtlas, protect: MatteExpr | undefined, productRef?: PartRef, fillsShadows = false,
): NonNullable<ResolvedMatte['silhouetteProtection']> {
  const refs = (atlas.listEdgeProtectedParts?.().map(part => ({ part })) ?? []).filter(ref => {
    const kind = atlas.getPartMeta?.(ref)?.kind;
    // Backdrop fills cover contact bands; implicit protection must not restore their source pixels.
    // Explicit protect expressions below still preserve shadows the person chose to retain.
    if (fillsShadows && (kind === 'cast-shadow' || kind === 'contact-shadow')) {
      protectionCounts.shadowRefsFiltered++;
      return false;
    }
    return true;
  });
  return (grid, roi) => {
    const length = roi.width * roi.height;
    let protectedPixels: Uint8Array | null = null;
    if (protect) {
      const mask = evaluateExpr(protect, atlas, grid, roi.width, roi.height, roi, undefined, { productCoreLock: productRef });
      if (!mask.reliable) return new Uint8Array(length).fill(255);
      protectedPixels = mask.alpha.slice();
    }
    for (const ref of refs) {
      const mask = protectedPartMask(atlas, ref, grid, roi);
      if (!mask || mask.length !== length) return new Uint8Array(length).fill(255);
      if (fillsShadows) {
        let pixels = 0;
        for (const value of mask) if (value) pixels++;
        if (pixels) {
          const kind = atlas.getPartMeta?.(ref)?.kind ?? 'unknown';
          protectionCounts.backdropProtectionPixelsByKind[kind] = (protectionCounts.backdropProtectionPixelsByKind[kind] ?? 0) + pixels;
        }
      }
      if (!protectedPixels) protectedPixels = mask.slice();
      else for (let i = 0; i < length; i++) protectedPixels[i] = Math.max(protectedPixels[i]!, mask[i]!);
    }
    return protectedPixels;
  };
}

/**
 * Evaluates `clamp01(where - max(protect))` over grounded parts in `atlas`, with an optional
 * on-device grounding confirmation step when `confirmation` context is supplied.
 *
 * - On `grid === 'working'`, `alpha` and `band` match `atlas.workingSize`, and `roi` is the
 *   tight bounding box of non-zero pixels within the working frame.
 * - On `grid === 'native-roi'`, first determines the tight working ROI so native-resolution
 *   masks are resolved lazily inside a padded native ROI without allocating full-frame 12-48 MP
 *   buffers for local edits. `alpha` and `band` match `roi.width * roi.height`.
 */
export const resolveMatte: ResolveMatteFn = (
  where: MatteExpr,
  protect: MatteExpr | undefined,
  atlas: PartAtlas,
  grid: MatteGrid,
  confirmation,
): ResolvedMatte => {
  const { width: workW, height: workH } = atlas.workingSize;
  const grounding = confirmation ? confirmResolvedMatte(where, atlas, confirmation) : null;
  const effectiveWhere = grounding?.status === 'resolved-on-device' ? replaceGroundingRef(where, grounding.resolvedRef) : where;
  if (grounding?.status === 'mismatch') {
    const length = grid === 'working' ? workW * workH : 0;
    return Object.freeze({
      roi: { x: 0, y: 0, width: 0, height: 0 },
      alpha: new Uint8Array(length), band: new Uint8Array(length), reliable: false, grounding,
    });
  }
  const whereWork = evaluateExpr(effectiveWhere, atlas, 'working', workW, workH);
  const writeScope = matteWriteScope(effectiveWhere, atlas);
  const protectWork = protect ? evaluateExpr(protect, atlas, 'working', workW, workH, undefined, undefined, {}) : null;
  const workCombined = combineWhereProtect(whereWork, protectWork);
  const edge = protect || hasSubtraction(where) ? 'bounded' : 'open';
  const workRoi = tightBounds(workCombined.alpha, workW, workH);

  if (grid === 'working') {
    const band = workRoi.width > 0 && workRoi.height > 0
      ? computeRing(workCombined.alpha, workW, workH, DEFAULT_MATTE_BAND_PX)
      : new Uint8Array(workW * workH);
    return Object.freeze({
      roi: Object.freeze(workRoi),
      alpha: workCombined.alpha,
      band,
      reliable: workCombined.reliable,
      ...(writeScope ? { writeScope } : {}),
      ...(workCombined.reliable ? { edge } : {}),
      ...(grounding ? { grounding } : {}),
    });
  }

  // Native-ROI grid: resolve only the tight native bounding box padded for ring/band morphology.
  if (workRoi.width === 0 || workRoi.height === 0) {
    return Object.freeze({
      roi: Object.freeze({ x: 0, y: 0, width: 0, height: 0 }),
      alpha: new Uint8Array(0),
      band: new Uint8Array(0),
      reliable: workCombined.reliable,
      ...(writeScope ? { writeScope } : {}),
      ...(workCombined.reliable ? { edge } : {}),
      ...(grounding ? { grounding } : {}),
    });
  }

  const { width: natW, height: natH } = atlas.nativeSize;
  const scaleX = natW / Math.max(1, workW);
  const scaleY = natH / Math.max(1, workH);
  const extraWorkPad = Math.max(maxRingMargin(effectiveWhere), maxRingMargin(protect)) + DEFAULT_MATTE_BAND_PX + 2;
  const bandPx = Math.max(1, Math.round(DEFAULT_MATTE_BAND_PX * Math.max(scaleX, scaleY)));
  const contextPad = Math.min(MAX_MATTE_RING_PX, bandPx) + DEFAULT_MATTE_BAND_PX + 1;
  const padX = Math.max(Math.ceil(extraWorkPad * scaleX), contextPad);
  const padY = Math.max(Math.ceil(extraWorkPad * scaleY), contextPad);

  let nativeRoi: PixelRect;
  if (exprUsesGlobalInversion(effectiveWhere) && workRoi.width >= workW - 2 && workRoi.height >= workH - 2) {
    nativeRoi = { x: 0, y: 0, width: natW, height: natH };
  } else {
    const nx0 = Math.max(0, Math.floor(workRoi.x * scaleX) - padX);
    const ny0 = Math.max(0, Math.floor(workRoi.y * scaleY) - padY);
    const nx1 = Math.min(natW, Math.ceil((workRoi.x + workRoi.width) * scaleX) + padX);
    const ny1 = Math.min(natH, Math.ceil((workRoi.y + workRoi.height) * scaleY) + padY);
    nativeRoi = { x: nx0, y: ny0, width: Math.max(1, nx1 - nx0), height: Math.max(1, ny1 - ny0) };
  }

  const whereNat = evaluateExpr(effectiveWhere, atlas, 'native-roi', nativeRoi.width, nativeRoi.height, nativeRoi);
  const protectNat = protect
    ? evaluateExpr(protect, atlas, 'native-roi', nativeRoi.width, nativeRoi.height, nativeRoi, undefined, {})
    : null;
  const natCombined = combineWhereProtect(whereNat, protectNat);
  const band = computeRing(natCombined.alpha, nativeRoi.width, nativeRoi.height, bandPx);
  return Object.freeze({
    roi: Object.freeze(nativeRoi),
    alpha: natCombined.alpha,
    band,
    reliable: natCombined.reliable,
    ...(writeScope ? { writeScope } : {}),
    ...(natCombined.reliable ? { edge } : {}),
    ...(grounding ? { grounding } : {}),
  });
};

/**
 * Extracts `alpha` and `band` arrays aligned to `cropRoi` from either a full-grid working matte
 * or an ROI-scoped native matte.
 */
export function extractMatteCrop(
  matte: ResolvedMatte,
  gridSize: Size,
  cropRoi: PixelRect,
): { readonly alpha: Uint8Array; readonly band: Uint8Array } {
  const outLen = cropRoi.width * cropRoi.height;
  const alpha = new Uint8Array(outLen);
  const band = new Uint8Array(outLen);
  const isFullGrid = matte.alpha.length === gridSize.width * gridSize.height;
  const srcOriginX = isFullGrid ? 0 : matte.roi.x;
  const srcOriginY = isFullGrid ? 0 : matte.roi.y;
  const srcWidth = isFullGrid ? gridSize.width : matte.roi.width;
  const srcHeight = isFullGrid ? gridSize.height : matte.roi.height;
  if (srcWidth === 0 || srcHeight === 0) return { alpha, band };

  if (cropRoi.x === srcOriginX && cropRoi.y === srcOriginY
    && cropRoi.width === srcWidth && cropRoi.height === srcHeight) {
    return { alpha: matte.alpha, band: matte.band };
  }

  for (let y = 0; y < cropRoi.height; y++) {
    const sy = cropRoi.y + y - srcOriginY;
    if (sy < 0 || sy >= srcHeight) continue;
    const srcRow = sy * srcWidth;
    const dstRow = y * cropRoi.width;
    for (let x = 0; x < cropRoi.width; x++) {
      const sx = cropRoi.x + x - srcOriginX;
      if (sx < 0 || sx >= srcWidth) continue;
      alpha[dstRow + x] = matte.alpha[srcRow + sx]!;
      band[dstRow + x] = matte.band[srcRow + sx]!;
    }
  }
  return { alpha, band };
}

export interface CompositeMatteOptions {
  /** Keep the base raster's alpha channel untouched (default `true`). Set `false` for transparent fills/cutouts. */
  readonly preserveAlpha?: boolean;
  /** Blend soft matte edges in linear-light RGB (default `true`, matching GIMP/GEGL linear compositing). */
  readonly linearBlend?: boolean;
}

/**
 * Device-owned matte composite: writes `sourceCrop` into `base` strictly through `alpha`.
 * Everywhere `alpha === 0` (and outside `sourceCrop.roi`), output bytes are identical to `base`
 * by arithmetic regardless of what `sourceCrop` contains.
 */
export function compositeThroughMatte(
  base: Raster,
  sourceCrop: RgbCrop,
  alpha: Uint8Array,
  options: CompositeMatteOptions = {},
): Raster {
  const preserveAlpha = options.preserveAlpha ?? true;
  const linearBlend = options.linearBlend ?? true;
  const { roi, width: cw, height: ch, data: srcData } = sourceCrop;
  if (cw !== roi.width || ch !== roi.height || srcData.length !== cw * ch * 4) {
    throw new RangeError('sourceCrop dimensions do not match its ROI or byte length.');
  }
  const cropSizedAlpha = alpha.length === cw * ch;
  const fullSizedAlpha = alpha.length === base.width * base.height;
  if (!cropSizedAlpha && !fullSizedAlpha) {
    throw new RangeError('Matte alpha length must match either sourceCrop or base raster dimensions.');
  }

  const out = base.data.slice();
  const xStart = Math.max(0, roi.x);
  const yStart = Math.max(0, roi.y);
  const xEnd = Math.min(base.width, roi.x + cw);
  const yEnd = Math.min(base.height, roi.y + ch);

  for (let by = yStart; by < yEnd; by++) {
    const cy = by - roi.y;
    const baseRow = by * base.width;
    const cropRow = cy * cw;
    for (let bx = xStart; bx < xEnd; bx++) {
      const cx = bx - roi.x;
      const a = cropSizedAlpha ? alpha[cropRow + cx]! : alpha[baseRow + bx]!;
      if (a === 0) continue;
      const bo = (baseRow + bx) * 4;
      const co = (cropRow + cx) * 4;
      if (a === 255) {
        out[bo] = srcData[co]!;
        out[bo + 1] = srcData[co + 1]!;
        out[bo + 2] = srcData[co + 2]!;
        if (!preserveAlpha) out[bo + 3] = srcData[co + 3]!;
      } else {
        const t = a / 255;
        const inv = 1 - t;
        if (linearBlend) {
          out[bo] = encodeLinear(SRGB8_TO_LINEAR[srcData[co]!]! * t + SRGB8_TO_LINEAR[base.data[bo]!]! * inv);
          out[bo + 1] = encodeLinear(SRGB8_TO_LINEAR[srcData[co + 1]!]! * t + SRGB8_TO_LINEAR[base.data[bo + 1]!]! * inv);
          out[bo + 2] = encodeLinear(SRGB8_TO_LINEAR[srcData[co + 2]!]! * t + SRGB8_TO_LINEAR[base.data[bo + 2]!]! * inv);
        } else {
          out[bo] = Math.round(srcData[co]! * t + base.data[bo]! * inv);
          out[bo + 1] = Math.round(srcData[co + 1]! * t + base.data[bo + 1]! * inv);
          out[bo + 2] = Math.round(srcData[co + 2]! * t + base.data[bo + 2]! * inv);
        }
        if (!preserveAlpha) {
          out[bo + 3] = Math.round(srcData[co + 3]! * t + base.data[bo + 3]! * inv);
        }
      }
    }
  }
  return { width: base.width, height: base.height, data: out };
}

/** Counts atomic `PartRef` leaf terms in a `MatteExpr`. */
export function countMatteTerms(expr: MatteExpr): number {
  if ('pick' in expr || 'part' in expr || 'rect' in expr) return 1;
  if ('not' in expr) return countMatteTerms(expr.not);
  if ('holesOf' in expr) return countMatteTerms(expr.holesOf);
  if ('ring' in expr) return countMatteTerms(expr.ring);
  if ('minus' in expr) return countMatteTerms(expr.minus[0]) + countMatteTerms(expr.minus[1]);
  if ('union' in expr) return expr.union.reduce((acc, child) => acc + countMatteTerms(child), 0);
  return expr.intersect.reduce((acc, child) => acc + countMatteTerms(child), 0);
}

/** Collects every referenced `PartRef` leaf inside a `MatteExpr`. */
export function collectMatteRefs(expr: MatteExpr): readonly PartRef[] {
  const refs: PartRef[] = [];
  const visit = (node: MatteExpr): void => {
    if ('pick' in node || 'part' in node) {
      refs.push(node);
      return;
    }
    if ('rect' in node) return;
    if ('not' in node) { visit(node.not); return; }
    if ('holesOf' in node) { visit(node.holesOf); return; }
    if ('ring' in node) { visit(node.ring); return; }
    if ('minus' in node) { visit(node.minus[0]); visit(node.minus[1]); return; }
    if ('union' in node) { for (const child of node.union) visit(child); return; }
    for (const child of node.intersect) visit(child);
  };
  visit(expr);
  return Object.freeze(refs);
}

/** Strictly parses a `PartRef` (`{ pick }` or `{ part }`) with no extra fields. */
export function parsePartRef(value: unknown): PartRef | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if ('pick' in value) {
    const raw = readExactDataRecord(value, { required: ['pick'] });
    if (!raw || typeof raw.pick !== 'number' || !Number.isSafeInteger(raw.pick)
      || raw.pick < 1 || raw.pick > MATTE_EXPR_LIMITS.maxPickNumber) return null;
    return Object.freeze({ pick: raw.pick });
  }
  if ('part' in value) {
    const raw = readExactDataRecord(value, { required: ['part'] });
    if (!raw || typeof raw.part !== 'string' || !PART_ID_RE.test(raw.part)) return null;
    return Object.freeze({ part: raw.part });
  }
  return null;
}

/**
 * Strictly validates and freezes an untrusted `MatteExpr` AST. Rejects any box/rect fields unless `allowRect`
 * (host-compiled role methods only; a model plan never carries a rectangle matte).
 */
export function parseMatteExpr(
  value: unknown,
  maxDepth: number = MATTE_EXPR_LIMITS.maxDepth,
  maxTerms: number = MATTE_EXPR_LIMITS.maxTerms,
  options: Readonly<{ allowRect?: boolean }> = {},
): MatteExpr | null {
  const parseNode = (node: unknown, depth: number): MatteExpr | null => {
    if (depth > maxDepth || !node || typeof node !== 'object' || Array.isArray(node)) return null;
    const ref = parsePartRef(node);
    if (ref) return ref;
    if ('rect' in node) {
      const raw = options.allowRect ? readExactDataRecord(node, { required: ['rect'] }) : null;
      const box = raw ? readExactDataRecord(raw.rect, { required: ['left', 'top', 'right', 'bottom'] }) : null;
      const grid = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= 10_000;
      if (!box || !grid(box.left) || !grid(box.top) || !grid(box.right) || !grid(box.bottom)
        || box.left >= box.right || box.top >= box.bottom) return null;
      return Object.freeze({ rect: Object.freeze({ left: box.left, top: box.top, right: box.right, bottom: box.bottom }) });
    }

    if ('not' in node) {
      const raw = readExactDataRecord(node, { required: ['not'] });
      const inner = raw ? parseNode(raw.not, depth + 1) : null;
      return inner ? Object.freeze({ not: inner }) : null;
    }
    if ('holesOf' in node) {
      const raw = readExactDataRecord(node, { required: ['holesOf'] });
      const inner = raw ? parseNode(raw.holesOf, depth + 1) : null;
      return inner ? Object.freeze({ holesOf: inner }) : null;
    }
    if ('ring' in node) {
      const raw = readExactDataRecord(node, { required: ['ring', 'px'] });
      if (!raw || typeof raw.px !== 'number' || !Number.isSafeInteger(raw.px)
        || Math.abs(raw.px) > MAX_MATTE_RING_PX || raw.px === 0) return null;
      const inner = parseNode(raw.ring, depth + 1);
      return inner ? Object.freeze({ ring: inner, px: raw.px }) : null;
    }
    if ('minus' in node) {
      const raw = readExactDataRecord(node, { required: ['minus'] });
      const pair = raw ? readDenseDataArray(raw.minus, 2) : null;
      if (!pair || pair.length !== 2) return null;
      const left = parseNode(pair[0], depth + 1);
      const right = parseNode(pair[1], depth + 1);
      return left && right ? Object.freeze({ minus: Object.freeze([left, right] as const) }) : null;
    }
    if ('union' in node) {
      const raw = readExactDataRecord(node, { required: ['union'] });
      const arr = raw ? readDenseDataArray(raw.union, MATTE_EXPR_LIMITS.maxBranchChildren) : null;
      if (!arr || arr.length === 0) return null;
      const children: MatteExpr[] = [];
      for (const item of arr) {
        const parsed = parseNode(item, depth + 1);
        if (!parsed) return null;
        children.push(parsed);
      }
      return Object.freeze({ union: Object.freeze(children) });
    }
    if ('intersect' in node) {
      const raw = readExactDataRecord(node, { required: ['intersect'] });
      const arr = raw ? readDenseDataArray(raw.intersect, MATTE_EXPR_LIMITS.maxBranchChildren) : null;
      if (!arr || arr.length === 0) return null;
      const children: MatteExpr[] = [];
      for (const item of arr) {
        const parsed = parseNode(item, depth + 1);
        if (!parsed) return null;
        children.push(parsed);
      }
      return Object.freeze({ intersect: Object.freeze(children) });
    }
    return null;
  };

  const parsed = parseNode(value, 0);
  if (!parsed) return null;
  return countMatteTerms(parsed) <= maxTerms ? parsed : null;
}

/** Removes grounded neighbouring objects from the band before it is hashed or rendered. */
export function protectMatteEdgeBand(matte: ResolvedMatte, atlas: PartAtlas, grid: MatteGrid): ResolvedMatte {
  const parts = atlas.listEdgeProtectedParts?.();
  if (!parts?.length || matte.edge !== 'open') return matte;
  const band = matte.band.slice();
  for (const part of parts) {
    const protectedMask = protectedPartMask(atlas, { part }, grid, matte.roi);
    if (!protectedMask || protectedMask.length !== band.length) continue;
    for (let i = 0; i < band.length; i++) {
      if (protectedMask[i]) band[i] = 0;
    }
  }
  return { ...matte, band };
}
