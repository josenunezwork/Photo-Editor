import type { Size } from '@/lib/marketplace/types';
import type { Layer, LayerProgram, MatteExpr, MatteGrid, MatteWriteScope, PartAtlas, PartRef, PixelRect, Raster, ResolvedMatte, Source } from './layerProgramTypes';
import { backdropBridgeWriteScope, evaluateExpr, isProtectedCornerMarkRef, protectedPartMask, collectMatteRefs, extractMatteCrop, matteWriteScope, projectWriteScope, resolveMatte } from './matteExpr';
import { isStructuralRemovalFill } from './structuralRemovalFill';

export interface BevelRimExclusion {
  readonly personMask: Uint8Array | null;
  readonly targetsPerson: (where: MatteExpr) => boolean;
}

/** Only the worker donor is qualified to widen the mark scope onto the rim. */
export function admitsDonorBevelRim(
  source: Source, section: 'pre' | 'post', frame: unknown,
  workerDonorAvailable: boolean | undefined, exclusion?: BevelRimExclusion,
): boolean {
  return workerDonorAvailable === true && exclusion !== undefined && section === 'pre' && frame === null
    && 'inpaint' in source && source.inpaint === 'donor';
}

/** Any covered native pixel remains excluded, including fractional projected coverage. */
export function excludeBevelPerson(
  allowed: Uint8Array, exclusion: BevelRimExclusion | undefined, where: MatteExpr,
  working: Size, output: Size, roi: PixelRect,
): Uint8Array {
  if (!exclusion?.personMask || exclusion.targetsPerson(where)) return allowed;
  const outsidePerson = exclusion.personMask.map(value => value > 0 ? 0 : 255);
  const permission = projectWriteScope(outsidePerson, working, output, roi);
  return allowed.map((value, i) => permission[i] === 255 ? value : 0);
}

/** A write can use at most the coverage admitted by every applicable scope. */
export function limitWriteAlpha(alpha: Uint8Array, allowed: Uint8Array): Uint8Array {
  return alpha.map((value, i) => Math.min(value, allowed[i] ?? 0));
}

/** A write ceiling cannot stand in for a missing or unreliable resolved mask. */
export function resolvedMatteWriteAlpha(matte: ResolvedMatte, size: Size, roi: PixelRect): Uint8Array | null {
  if (!matte.reliable || (matte.alpha.length !== size.width * size.height
    && matte.alpha.length !== matte.roi.width * matte.roi.height)) return null;
  return extractMatteCrop(matte, size, roi).alpha;
}

/** Surface operations retain fractional contour pixels. Repair uses the interior of `within`. */
export function admitsSoftWithin(source: Source): boolean {
  return 'op' in source && (
    source.op === 'recolor-surface' || source.op === 'masked-tone' || source.op === 'adjust-tone-colour'
  );
}

/** A resampled selection cannot identify which native pixels contributed to a partial sample. */
export function conservativeWritePermission(
  native: Size,
  working?: Readonly<{ alpha: Uint8Array; size: Size }> | null,
): Readonly<{ alpha: Uint8Array; size: Size }> | null | undefined {
  if (!working || (working.size.width === native.width && working.size.height === native.height)) return working;
  return { ...working, alpha: working.alpha.map(value => value === 255 ? 255 : 0) };
}

export function exactMatteScope(expr: MatteExpr, atlas: PartAtlas, exclude = false): MatteWriteScope {
  const retainedScope = atlas.getExactMatteWriteScope?.(expr, exclude)
    ?? (!exclude && ('part' in expr || 'pick' in expr) && atlas.getPartMeta?.(expr)?.nativeMarkGrounded
      ? atlas.getWriteScope?.(expr) : undefined);
  if (retainedScope) return retainedScope;
  return (grid, roi, output) => {
    const size = grid === 'working' ? atlas.workingSize : atlas.nativeSize;
    const working = atlas.workingSize;
    const local = output ?? size;
    const differentGrid = local.width !== size.width || local.height !== size.height;
    const toAllowance = (alpha: Uint8Array) => alpha.map(value => Boolean(value) === exclude ? 0 : 255);
    const fallback = () => new Uint8Array(roi.width * roi.height);
    const projected = () => {
      const matte = resolveMatte(expr, undefined, atlas, 'working');
      if (!matte.reliable) return fallback();
      return projectWriteScope(toAllowance(matte.alpha), working, local, roi);
    };
    if (differentGrid) return projected();
    if (exclude && grid === 'native-roi' && ('part' in expr || 'pick' in expr)) {
      // A part can be empty at working size while its native mask still identifies protected detail.
      const coverage = atlas.isReliable(expr) ? atlas.getMask(expr, grid, roi) : null;
      if (coverage?.length !== roi.width * roi.height) return fallback();
      return limitWriteAlpha(toAllowance(coverage), projected());
    }
    const matte = resolveMatte(expr, undefined, atlas, grid);
    const coverage = resolvedMatteWriteAlpha(matte, size, roi);
    if (!coverage) return fallback();
    const allowed = toAllowance(coverage);
    return grid === 'native-roi' && (size.width !== working.width || size.height !== working.height)
      ? limitWriteAlpha(allowed, projected()) : allowed;
  };
}

function combineScopes(scopes: readonly MatteWriteScope[], union = false): MatteWriteScope {
  return (...args) => {
    const allowed = new Uint8Array(args[1].width * args[1].height).fill(union ? 0 : 255);
    for (const scope of scopes) {
      const alpha = scope(...args);
      for (let i = 0; i < allowed.length; i++) {
        const coverage = alpha[i] ?? 0;
        allowed[i] = union ? Math.max(allowed[i]!, coverage) : Math.min(allowed[i]!, coverage);
      }
    }
    return allowed;
  };
}

function groundedMarkRef(ref: PartRef, atlas: PartAtlas): boolean {
  const part = atlas.getPartMeta?.(ref);
  return part ? ['mark', 'label', 'logo', 'text'].includes(part.kind)
    : atlas.getMarkCore?.(ref, 'working')?.some(Boolean) === true;
}

/** Explicit Boolean bounds survive a larger repair matte or a newly grounded overlay. */
function compoundWriteScope(expr: MatteExpr, atlas: PartAtlas, overlay: boolean): MatteWriteScope | undefined {
  if ('minus' in expr) {
    const excluded = exactMatteScope(expr.minus[1], atlas, true);
    const interior = compoundWriteScope(expr.minus[0], atlas, overlay);
    return interior ? combineScopes([interior, excluded]) : excluded;
  }
  if ('intersect' in expr) {
    // A fresh mark-stroke overlay can repair a missed border, while explicit picks still fence it in.
    const picks = expr.intersect.filter(child => 'pick' in child);
    const target = expr.intersect.find(child => 'part' in child);
    const canRepairMarkBorder = overlay && target && picks.length > 0 && picks.length === expr.intersect.length - 1
      && groundedMarkRef(target, atlas) && !picks.some(pick => groundedMarkRef(pick, atlas));
    const bounds = canRepairMarkBorder ? picks : expr.intersect;
    return combineScopes(bounds.flatMap(child => {
      const nested = compoundWriteScope(child, atlas, overlay);
      const exact = exactMatteScope(child, atlas);
      return nested ? [exact, nested] : [exact];
    }));
  }
  if ('union' in expr) {
    const branches = expr.union.map(child => compoundWriteScope(child, atlas, overlay));
    if (branches.some(Boolean)) return combineScopes(expr.union.map((child, i) =>
      combineScopes([exactMatteScope(child, atlas), ...(branches[i] ? [branches[i]!] : [])])), true);
  }
  if ('ring' in expr) return compoundWriteScope(expr.ring, atlas, overlay);
  if ('holesOf' in expr) return compoundWriteScope(expr.holesOf, atlas, overlay);
  return undefined;
}

export function groundedMarkWriteScope(
  where: MatteExpr, protect: MatteExpr | undefined, atlas: PartAtlas, includeMark: boolean,
): MatteWriteScope | undefined {
  const scopes = [];
  if (includeMark) scopes.push(exactMatteScope(where, atlas));
  const compound = compoundWriteScope(where, atlas, !includeMark);
  if (compound) scopes.push(compound);
  if (protect) scopes.push(exactMatteScope(protect, atlas, true));
  return scopes.length ? combineScopes(scopes) : undefined;
}

const HOST_SURFACE_MIN_OVERLAP_PX = 64;
const HOST_SURFACE_MIN_OVERLAP_RATIO = 0.25;

export interface ProtectedMarkWriteScopeOptions {
  /** Admits a product surface substantially overlapped by a straddling mark for grounded mark removal. */
  readonly admitHostSurface?: boolean;
  /** Objects this removal takes out (`removedObjectRefs`): a found product never keeps the finder's own pixels of them. */
  readonly removedObjects?: readonly PartRef[];
  /** Defers reliable detail exclusion to the partial-footprint classifier, never to a renderer. */
  readonly excludeReliableEdgeProtected?: boolean;
}

function isRemoveMarkLayer(layer: Layer): boolean {
  return layer.kind === 'patch' && 'op' in layer.source
    && (layer.source.op === 'remove-mark' || layer.source.op === 'remove-corner-mark');
}

/**
 * Lettering printed over a product (an `overlay-strokes` area) lies on the product for every local removal Source, not
 * only for `remove-mark`: without the host surface, LaMa, donor and seam fills of a caption crossing the product could
 * write only the strokes on the backdrop, and the ring fill (scoped elsewhere) then won with flat glyph-shaped patches.
 * No saved Look can carry the query (roleProgram never stores it), so Method output is unchanged.
 */
function targetsOverlayStrokes(program: LayerProgram, target: MatteExpr): boolean {
  return collectMatteRefs(target).some(ref => 'part' in ref
    && program.queries.some(entry => entry.id === ref.part && entry.query.kind === 'overlay-strokes'));
}

/** Least share of a removed object on a found product for that product to be the object, or what the object stands on. */
const REMOVED_OBJECT_ON_PRODUCT = 0.5;
/** Share of a product inside the answer to a part's name at which the answer is the product, not the part. */
const PART_ANSWER_IS_PRODUCT = 0.5;
/**
 * Names of parts of a thing, of what is on it, and of what carries it. A finder often answers them with the whole
 * thing, so an answer that takes in most of a found product is not trusted to be the part.
 */
const PART_OR_CARRIER_NOUN = /(?:^|[\s-])(?:back|bar ?codes?|bases?|bolts?|borders?|bottoms?|brackets?|buttons?|caps?|cases?|casings?|casters?|codes?|corners?|designs?|dirt|doors?|drawers?|edges?|f(?:oo|ee)t|frames?|framing|fronts?|glare|graphics?|grilles?|handles?|hangers?|hinges?|holders?|holes?|hooks?|keyholes?|knobs?|latch(?:es)?|legs?|lids?|lines?|locks?|markings?|mounts?|nameplates?|pallets?|panels?|panes?|patterns?|pedestals?|pictures?|platforms?|plinths?|prices?|pricing|prints?|printing|racks?|reflections?|rims?|risers?|rust|screens?|screws?|shadows?|shel(?:f|ves)|sides?|slots?|spouts?|stands?|straps?|stripes?|surfaces?|surrounds?|tables?|tops?|trays?|vents?|wheels?|windows?|writing)$/i;

function namesPartOrCarrier(noun: string): boolean {
  const [head, ...rest] = noun.trim().split(/\s+(?=(?:on|of|from|in|over|under|near|at|with)\s)/i);
  return rest.some(phrase => /^of\s/i.test(phrase)) || PART_OR_CARRIER_NOUN.test(head!);
}

/**
 * The objects a removal target names (`objectFind`), without what it subtracts. The scene often holds the same object a
 * second time as its `product`, and protecting that copy left the object in the picture.
 */
export function removedObjectRefs(where: MatteExpr, atlas: PartAtlas): readonly PartRef[] {
  if ('union' in where) return where.union.flatMap(child => removedObjectRefs(child, atlas));
  if ('minus' in where) return removedObjectRefs(where.minus[0], atlas);
  return ('part' in where || 'pick' in where) && atlas.getPartMeta?.(where)?.objectFind ? [where] : [];
}

/** Whether a layer fills in what it removes on the device, so that its own target is what goes. */
function isLocalFillLayer(layer: Layer): boolean {
  return isRemoveMarkLayer(layer) || layer.kind === 'patch' && ('inpaint' in layer.source || 'fill' in layer.source);
}

/**
 * What a found product gives up to the removal of an object the finder outlined on it: the finder's own pixels, with
 * their outline settled on the object's (`settleFoundOutline`). Null when the product gives up nothing.
 */
function removedObjectOnProduct(found: Uint8Array, noun: string, product: Uint8Array): Uint8Array | null {
  let objectPixels = 0, productPixels = 0, both = 0;
  const object = found.map(value => value >= 128 ? 1 : 0);
  for (let i = 0; i < object.length; i++) {
    if (object[i]) objectPixels++;
    if (product[i]) productPixels++;
    if (object[i] && product[i]) both++;
  }
  if (!both || both < objectPixels * REMOVED_OBJECT_ON_PRODUCT) return null;
  if (both >= productPixels * PART_ANSWER_IS_PRODUCT && namesPartOrCarrier(noun)) return null;
  return object.map(value => value ? 255 : 0);
}

/** A product can be the mark's surface. An adjacent product or overlapping detail cannot. */
export function protectedMarkWriteScope(
  where: MatteExpr,
  atlas: PartAtlas,
  requireProtectedMasks = false,
  options?: ProtectedMarkWriteScopeOptions,
): MatteWriteScope | undefined {
  const target = resolveMatte(where, undefined, atlas, 'working');
  if (!target.reliable || !target.roi.width || !target.roi.height) return undefined;
  const { workingSize: size } = atlas;
  const targetIds = new Set(collectMatteRefs(where).map(ref => atlas.getPartMeta?.(ref)?.id ?? ('part' in ref ? ref.part : undefined)));
  const protectedIds = new Set(atlas.listEdgeProtectedParts?.());
  const products = new Set(atlas.listPartMeta?.().filter(part => part.kind === 'product' || part.kind === 'product-subpart')
    .map(part => part.id));
  const admitHostSurface = options?.admitHostSurface === true;
  let targetPixels = 0;
  if (admitHostSurface) {
    for (let i = 0; i < target.alpha.length; i++) {
      if (target.alpha[i]) targetPixels++;
    }
  }
  const removed = (options?.removedObjects ?? []).flatMap(ref => {
    const found = atlas.isReliable(ref) ? atlas.getFoundMask?.(ref) : null;
    return found?.length === size.width * size.height ? [{ found, noun: atlas.getPartMeta?.(ref)?.label ?? '' }] : [];
  });
  const scopes: MatteWriteScope[] = [];
  for (const id of new Set([...protectedIds, ...products])) {
    if (targetIds.has(id)) continue;
    const ref = { part: id };
    const part = protectedIds.has(id) ? protectedPartMask(atlas, ref, 'working') : atlas.getMask(ref, 'working');
    if (!part || part.length !== size.width * size.height || !atlas.isReliable(ref)) {
      if (requireProtectedMasks && protectedIds.has(id)) return (_grid, roi) => new Uint8Array(roi.width * roi.height);
      continue;
    }
    const kind = atlas.getPartMeta?.(ref)?.kind;
    const sameFootprint = (kind === 'label' || kind === 'text')
      && part.every((value, i) => Boolean(value) === Boolean(target.alpha[i]));
    const containsMark = products.has(id) && target.alpha.every((value, i) => !value || part[i]);
    let hostSurface = false;
    if (admitHostSurface && products.has(id) && !protectedIds.has(id) && !containsMark && targetPixels > 0) {
      let overlap = 0;
      for (let i = 0; i < target.alpha.length; i++) {
        if (target.alpha[i] && part[i]) overlap++;
      }
      hostSurface = overlap >= Math.max(HOST_SURFACE_MIN_OVERLAP_PX, targetPixels * HOST_SURFACE_MIN_OVERLAP_RATIO);
    }
    if (!sameFootprint && !containsMark && !hostSurface
      && !(options?.excludeReliableEdgeProtected === false && protectedIds.has(id))) {
      if (protectedIds.has(id) && isProtectedCornerMarkRef(atlas, ref)) {
        const allowed = part.map(value => value ? 0 : 255);
        scopes.push((grid, roi, output) => projectWriteScope(allowed, size,
          output ?? (grid === 'working' ? size : atlas.nativeSize), roi));
        continue;
      }
      const outside = exactMatteScope(ref, atlas, true);
      const own = protectedIds.has(id) ? [] : removed.flatMap(({ found, noun }) => removedObjectOnProduct(found, noun, part) ?? []);
      scopes.push(own.length ? combineScopes([outside, ...own.map((mask): MatteWriteScope => (grid, roi, output) =>
        projectWriteScope(mask, size, output ?? (grid === 'working' ? size : atlas.nativeSize), roi))], true) : outside);
    }
  }
  return scopes.length ? combineScopes(scopes) : undefined;
}

/** Reliable detail is classified separately from hard permission, but is always excluded from paid writes. */
export function reliableEdgeProtectedMask(where: MatteExpr, atlas: PartAtlas, roi: PixelRect): Uint8Array | null {
  const target = resolveMatte(where, undefined, atlas, 'working');
  if (!target.reliable) return null;
  const ids = new Set(collectMatteRefs(where).map(ref => atlas.getPartMeta?.(ref)?.id ?? ('part' in ref ? ref.part : undefined)));
  const result = new Uint8Array(roi.width * roi.height);
  for (const id of atlas.listEdgeProtectedParts?.() ?? []) {
    if (ids.has(id)) continue;
    const ref = { part: id };
    const mask = protectedPartMask(atlas, ref, 'working');
    if (!atlas.isReliable(ref) || mask?.length !== atlas.workingSize.width * atlas.workingSize.height) return null;
    const kind = atlas.getPartMeta?.(ref)?.kind;
    if ((kind === 'label' || kind === 'text') && mask.every((value, i) => Boolean(value) === Boolean(target.alpha[i]))) continue;
    const projected = projectWriteScope(mask, atlas.workingSize, atlas.workingSize, roi);
    for (let i = 0; i < result.length; i++) result[i] = Math.max(result[i]!, projected[i]!);
  }
  return result;
}

/** A touch-up stays inside every retained parent bound, even when its own target is wider. */
export function layerWriteScope(
  program: LayerProgram,
  layer: Layer,
  matte: Pick<ResolvedMatte, 'writeScope'>,
  atlas: PartAtlas,
  permission?: Readonly<{ alpha: Uint8Array; size: Size }> | null,
  markTarget?: MatteExpr,
  options?: Readonly<{ includeMark?: boolean; keepProducts?: boolean }>,
): MatteWriteScope | undefined {
  const scopes = matte.writeScope ? [matte.writeScope] : [];
  const bridge = backdropBridgeWriteScope(program, layer, atlas);
  if (bridge) scopes.push(bridge);
  if (layer.kind === 'patch' && 'op' in layer.source && layer.source.op === 'studio-shadow' && layer.protect) {
    scopes.push(exactMatteScope(layer.protect, atlas, true));
  }
  const admitHostSurface = isRemoveMarkLayer(layer) || (markTarget !== undefined && targetsOverlayStrokes(program, markTarget));
  if (markTarget) {
    const target = groundedMarkWriteScope(markTarget, layer.protect, atlas, options?.includeMark ?? true);
    const protectedParts = protectedMarkWriteScope(
      markTarget, atlas, false, { admitHostSurface, removedObjects: options?.keepProducts ? [] : removedObjectRefs(markTarget, atlas) },
    );
    if (target) scopes.push(target);
    if (protectedParts) scopes.push(protectedParts);
  }
  let parent = layer.kind === 'patch' ? layer.over : undefined;
  const visited = new Set([layer.id]);
  while (parent && !visited.has(parent)) {
    visited.add(parent);
    const ancestor = program.pre.find(item => item.id === parent) ?? program.post.find(item => item.id === parent);
    if (!ancestor) break;
    const scope = matteWriteScope(ancestor.where, atlas);
    if (scope) scopes.push(scope);
    const bounds = groundedMarkWriteScope(ancestor.where, ancestor.protect, atlas, false);
    if (bounds) scopes.push(bounds);
    if (markTarget && (ancestor.kind !== 'patch' || !ancestor.over)) {
      const protectedParts = protectedMarkWriteScope(
        ancestor.where, atlas, false, { admitHostSurface: admitHostSurface && isRemoveMarkLayer(ancestor),
          removedObjects: isLocalFillLayer(ancestor) && !options?.keepProducts ? removedObjectRefs(ancestor.where, atlas) : [] },
      );
      if (protectedParts) scopes.push(protectedParts);
    }
    parent = ancestor.kind === 'patch' ? ancestor.over : undefined;
  }
  if (!scopes.length && !permission) return undefined;
  return (grid, roi, gridSize, softEdges) => {
    const size = gridSize ?? (grid === 'working' ? atlas.workingSize : atlas.nativeSize);
    let allowed = permission && projectWriteScope(permission.alpha, permission.size, size, roi);
    for (const bound of scopes) {
      const coverage = bound(grid, roi, size, softEdges);
      allowed = allowed ? limitWriteAlpha(allowed, coverage) : coverage;
    }
    return allowed ?? new Uint8Array(roi.width * roi.height);
  };
}

/**
 * Share of a removal's target up to which what it may write is only the edge of an object that lies on a product. In
 * drawn scenes the shares fall apart: an edge under 30%, an object the product leaves alone over 85%, hardly any between.
 */
const EDGE_ONLY_WRITABLE = 0.5;

/**
 * What a local removal may write. A found product gives up the object it takes out, except where it leaves only
 * an edge to write and a plain fill may replace the layer. A fill that continues its surroundings (an inpaint, a
 * structural fill) would carry the product into the gap there, so it may write nothing and is refused; the plain fill
 * that takes over does not. With an edge to write, the plain fill must also spare the product beside the object, so it
 * is told the target; with nothing to write, the inpaint could not run anyway. `limitWrites` is the runner's own cut of
 * a scope. Asked where drafts compete: the runner replays with the product given up, so a fill must be refused here, not
 * only narrowed.
 */
export function localRemovalWriteScope(
  program: LayerProgram, layer: Layer, matte: Pick<ResolvedMatte, 'writeScope'>, permitted: ResolvedMatte, atlas: PartAtlas,
  grid: MatteGrid, permission: Readonly<{ alpha: Uint8Array; size: Size }> | null | undefined, markTarget: MatteExpr,
  limitWrites: (scoped: Uint8Array | undefined) => Uint8Array | undefined, plainFillMayReplace: (edgeOf?: MatteExpr) => boolean,
): MatteWriteScope | undefined {
  const continues = layer.kind === 'patch' && ('inpaint' in layer.source || 'fill' in layer.source && isStructuralRemovalFill(layer.source.fill));
  if (continues && removedObjectRefs(markTarget, atlas).length) {
    const kept = layerWriteScope(program, layer, matte, atlas, permission, markTarget, { keepProducts: true });
    const limit = limitWrites(kept?.(grid, permitted.roi));
    const area = permitted.alpha.filter(Boolean).length, writable = limit && limitWriteAlpha(permitted.alpha, limit).filter(Boolean).length;
    if (writable !== undefined && writable <= area * EDGE_ONLY_WRITABLE && plainFillMayReplace(writable ? markTarget : undefined)) return (_grid, roi) => new Uint8Array(roi.width * roi.height);
  }
  return layerWriteScope(program, layer, matte, atlas, permission, markTarget);
}

/** The measured paid matte can extend the positive mark, while every independent exclusion still applies. */
export function paidMarkWriteScope(
  program: LayerProgram, layer: Layer, atlas: PartAtlas,
  permissions: readonly (Readonly<{ alpha: Uint8Array; size: Size }> | null | undefined)[],
  options?: Pick<ProtectedMarkWriteScopeOptions, 'excludeReliableEdgeProtected'>,
): MatteWriteScope {
  const bounds = [
    layerWriteScope(program, layer, { writeScope: matteWriteScope(layer.where, atlas) }, atlas),
    groundedMarkWriteScope(layer.where, layer.protect, atlas, false),
    protectedMarkWriteScope(layer.where, atlas, true, { admitHostSurface: true, ...options }),
    ...permissions.flatMap(permission => permission ? [
      ((grid, roi, output) => projectWriteScope(permission.alpha, permission.size,
        output ?? (grid === 'working' ? atlas.workingSize : atlas.nativeSize), roi)) satisfies MatteWriteScope,
    ] : []),
  ];
  return combineScopes(bounds.filter((bound): bound is MatteWriteScope => bound !== undefined));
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
 * so an unmarked bound (a compound matte, an older scope) keeps clipping as before.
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

/** What a paid reply's paste-back may not cross: `stay` is the area to stay inside, `leave` is open except on parts the target leaves out. */
interface TargetWalls { readonly stay: MatteWriteScope | null; readonly leave: MatteWriteScope | null }

/**
 * The walls of a target expression, read from its parts; a part's search box (a hint) is never one of them.
 * - A part left out (`minus`, `not`) is a wall, except where another part of a union covers the same pixel.
 * - union: each part keeps its own wall. When only some parts have one, the pixels nearer to a part without a wall are
 *   open and the rest stay behind the walls, so a free part never opens its neighbour's wall.
 * - intersect: every wall holds, and so does the coverage of a branch with no write scope. When no branch has one, that
 *   holds only inside a union with a scoped part (`joined`): on its own such a target has never had a bound, and its
 *   exact coverage would cut the halo off every one of them.
 */
function targetWalls(expr: MatteExpr, atlas: PartAtlas, joined = false): TargetWalls {
  const { workingSize } = atlas;
  const coverage = (part: MatteExpr) => evaluateExpr(part, atlas, 'working', workingSize.width, workingSize.height).alpha;
  const masked = (build: () => Uint8Array): MatteWriteScope => {
    let mask: Uint8Array | null = null;
    return (grid, roi, size) => projectWriteScope(mask ??= build(), workingSize, size ?? (grid === 'working' ? workingSize : atlas.nativeSize), roi);
  };
  const all = (scopes: readonly (MatteWriteScope | null)[]): MatteWriteScope | null => {
    const held = scopes.filter((scope): scope is MatteWriteScope => scope !== null);
    return held.length > 1 ? combineScopes(held) : held[0] ?? null;
  };
  // Any trace of a left-out part is held, not only its solid half: but a soft edge the target itself mostly covers is the target's.
  const without = (left: MatteExpr) => masked(() => {
    const own = coverage(expr);
    return coverage(left).map((value, i) => value && own[i]! < 128 ? 0 : 255);
  });
  if ('part' in expr || 'pick' in expr) {
    const scope = atlas.getWriteScope?.(expr);
    return { stay: scope ? containmentFenceOf(scope) : null, leave: null };
  }
  if ('rect' in expr) return { stay: matteWriteScope(expr, atlas) ?? null, leave: null };
  if ('not' in expr) return 'not' in expr.not ? targetWalls(expr.not.not, atlas, joined) : { stay: null, leave: without(expr.not) };
  if ('holesOf' in expr) return targetWalls(expr.holesOf, atlas, joined);
  if ('ring' in expr) return targetWalls(expr.ring, atlas, joined);
  if ('minus' in expr) {
    const kept = targetWalls(expr.minus[0], atlas, joined);
    return { stay: kept.stay, leave: all([kept.leave, without(expr.minus[1])]) };
  }
  const union = 'union' in expr;
  const children = union ? expr.union : expr.intersect;
  const scoped = children.map(child => matteWriteScope(child, atlas) !== undefined);
  const bounded = joined || scoped.some(Boolean);
  const walls = children.map(child => targetWalls(child, atlas, union ? bounded : joined));
  if (!union) {
    return {
      stay: all(children.map((child, i) => scoped[i] || !bounded || 'not' in child ? walls[i]!.stay
        : all([walls[i]!.stay, masked(() => coverage(child).map(value => value >= 128 ? 255 : 0))]))),
      leave: all(walls.map(wall => wall.leave)),
    };
  }
  const leave = all(walls.map(({ leave: left }, i) => left && combineScopes([left,
    ...children.filter((_, other) => other !== i).map(child => masked(() => coverage(child).map(value => value >= 128 ? 255 : 0)))], true)));
  const fences = walls.flatMap(({ stay }) => stay ? [stay] : []);
  if (!fences.length) return { stay: null, leave };
  const open = fences.length === children.length ? [] : [masked(() => {
    const free = new Uint8Array(workingSize.width * workingSize.height), held = new Uint8Array(free.length);
    for (const [index, child] of children.entries()) {
      const into = walls[index]!.stay ? held : free, alpha = coverage(child);
      for (let i = 0; i < into.length; i++) if (alpha[i]) into[i] = 255;
    }
    return nearerTo(free, held, workingSize.width, workingSize.height);
  })];
  return { stay: combineScopes([...fences, ...open], true), leave };
}

/**
 * The write scope of a paid layer admitted with a removal zone: the zone itself is the positive extent (core and any
 * attached shadow, halo and relight band, already minus protected pixels), so the target's box hint and grounded mark
 * do not clip it; a hint's edge drew a straight line across a shadow (live check 10, ADR draft paid-zone-crosses-hint).
 * The target's walls (a part to stay inside, a part left out) and every independent exclusion still apply: the layer's
 * protected parts, other protected parts and products, and each permission.
 *
 * `request` is the narrower scope of the mask a provider is sent: there a combined target counts as one wall, search
 * boxes included. Sending the `paste-back` scope instead would widen the crop, so more of the photo would leave the
 * device at a higher hold; that is the person's to agree to, not this function's.
 *
 * `box` is the paste-back of a lettering box zone (`PaidRemovalZone.box`): the target's own area to stay inside is not a
 * wall (its stroke fence would cut the caption's shadow off the letters); a part it leaves out and every exclusion are.
 */
export function paidZoneWriteScope(
  layer: Layer, atlas: PartAtlas,
  permissions: readonly (Readonly<{ alpha: Uint8Array; size: Size }> | null | undefined)[],
  extent: 'paste-back' | 'request' | 'box' = 'paste-back',
): MatteWriteScope {
  const requestScope = extent === 'request' ? matteWriteScope(layer.where, atlas) : undefined;
  const walls = extent === 'request' ? [requestScope && containmentFenceOf(requestScope)]
    : extent === 'box' ? [targetWalls(layer.where, atlas).leave]
    : Object.values(targetWalls(layer.where, atlas));
  const bounds = [
    ...walls.map(wall => wall ?? undefined),
    layer.protect ? exactMatteScope(layer.protect, atlas, true) : undefined,
    protectedMarkWriteScope(layer.where, atlas, true, { admitHostSurface: true }),
    ...permissions.flatMap(permission => permission ? [
      ((grid, roi, output) => projectWriteScope(permission.alpha, permission.size,
        output ?? (grid === 'working' ? atlas.workingSize : atlas.nativeSize), roi)) satisfies MatteWriteScope,
    ] : []),
  ].filter((bound): bound is MatteWriteScope => bound !== undefined);
  return bounds.length ? combineScopes(bounds) : (_grid, roi) => new Uint8Array(roi.width * roi.height).fill(255);
}

/** Preserve the fitted result inside scope and restore the source bytes outside it. */
export function constrainMatteWrites(
  before: Raster, after: Raster, roi: PixelRect, limit: Uint8Array | undefined, preserveAlpha = false,
): Raster {
  if (before === after) return before;
  if (limit && limit.length !== roi.width * roi.height) return before;
  if (!limit && !preserveAlpha) return after;
  const right = Math.min(roi.width, before.width - roi.x);
  const bottom = Math.min(roi.height, before.height - roi.y);
  for (let y = Math.max(0, -roi.y); y < bottom; y++) {
    for (let x = Math.max(0, -roi.x); x < right; x++) {
      const offset = ((roi.y + y) * before.width + roi.x + x) * 4;
      if (!limit || limit[y * roi.width + x]) {
        if (preserveAlpha) after.data[offset + 3] = before.data[offset + 3]!;
        continue;
      }
      for (let channel = 0; channel < 4; channel++) after.data[offset + channel] = before.data[offset + channel]!;
    }
  }
  return after;
}


/** Only a proven exterior rim can extend the positive target; every exclusion remains absolute. */
export function admitBevelRim(
  limit: Uint8Array, bevelAlpha: Uint8Array, authoredAlpha: Uint8Array, band: Uint8Array, exclusions: Uint8Array,
): Uint8Array {
  if ([bevelAlpha, authoredAlpha, band, exclusions].some(mask => mask.length !== limit.length)) return limit;
  let next: Uint8Array | null = null;
  for (let i = 0; i < limit.length; i++) {
    if (limit[i] !== 255 && bevelAlpha[i]! >= 128 && authoredAlpha[i] === 0 && band[i]! > 0 && exclusions[i] === 255) {
      (next ??= limit.slice())[i] = 255;
    }
  }
  return next ?? limit;
}

/** Preserve each proven working pixel's native coverage instead of repeating a working-pixel detector. */
export function projectBevelRimToNative(
  rim: Uint8Array, workingRoi: PixelRect, working: Size, nativeRoi: PixelRect, native: Size,
): Uint8Array {
  const out = new Uint8Array(nativeRoi.width * nativeRoi.height);
  if (working.width <= 0 || working.height <= 0 || native.width <= 0 || native.height <= 0
    || rim.length !== workingRoi.width * workingRoi.height) return out;
  for (let y = 0; y < nativeRoi.height; y++) {
    const wy = Math.floor((nativeRoi.y + y + 0.5) * working.height / native.height) - workingRoi.y;
    if (wy < 0 || wy >= workingRoi.height) continue;
    for (let x = 0; x < nativeRoi.width; x++) {
      const wx = Math.floor((nativeRoi.x + x + 0.5) * working.width / native.width) - workingRoi.x;
      if (wx >= 0 && wx < workingRoi.width && rim[wy * workingRoi.width + wx]! >= 128) out[y * nativeRoi.width + x] = 255;
    }
  }
  return out;
}
