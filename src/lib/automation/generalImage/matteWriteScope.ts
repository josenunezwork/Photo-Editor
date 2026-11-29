import type { Size } from '@/lib/marketplace/types';
import type { Layer, LayerProgram, MatteExpr, MatteWriteScope, PartAtlas, PixelRect, Raster, ResolvedMatte, Source } from './layerProgramTypes';
import { collectMatteRefs, extractMatteCrop, matteWriteScope, projectWriteScope, resolveMatte } from './matteExpr';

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

function exactMatteScope(expr: MatteExpr, atlas: PartAtlas, exclude = false): MatteWriteScope {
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
    const target = expr.intersect.filter(child => !('pick' in child));
    const bounds = overlay && picks.length && target.length === 1 && 'part' in target[0]! ? picks : expr.intersect;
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

/** A product can be the mark's surface. An adjacent product or overlapping detail cannot. */
export function protectedMarkWriteScope(where: MatteExpr, atlas: PartAtlas): MatteWriteScope | undefined {
  const target = resolveMatte(where, undefined, atlas, 'working');
  if (!target.reliable || !target.roi.width || !target.roi.height) return undefined;
  const { workingSize: size } = atlas;
  const refs = collectMatteRefs(where).filter(ref => 'part' in ref).map(ref => ref.part);
  const protectedIds = new Set(atlas.listEdgeProtectedParts?.());
  const products = new Set(atlas.listPartMeta?.().filter(part => part.kind === 'product' || part.kind === 'product-subpart')
    .map(part => part.id));
  const scopes: MatteWriteScope[] = [];
  for (const id of new Set([...protectedIds, ...products])) {
    if (refs.includes(id)) continue;
    const ref = { part: id };
    const part = atlas.getMask(ref, 'working');
    if (!part || part.length !== size.width * size.height || !atlas.isReliable(ref)) continue;
    const kind = atlas.getPartMeta?.(ref)?.kind;
    const sameFootprint = (kind === 'label' || kind === 'text')
      && part.every((value, i) => Boolean(value) === Boolean(target.alpha[i]));
    const containsMark = products.has(id) && target.alpha.every((value, i) => !value || part[i]);
    if (!sameFootprint && !containsMark) scopes.push(exactMatteScope(ref, atlas, true));
  }
  return scopes.length ? combineScopes(scopes) : undefined;
}

/** A touch-up stays inside every retained parent bound, even when its own target is wider. */
export function layerWriteScope(
  program: LayerProgram,
  layer: Layer,
  matte: Pick<ResolvedMatte, 'writeScope'>,
  atlas: PartAtlas,
  permission?: Readonly<{ alpha: Uint8Array; size: Size }> | null,
  markTarget?: MatteExpr,
): MatteWriteScope | undefined {
  const scopes = matte.writeScope ? [matte.writeScope] : [];
  if (markTarget) {
    const target = groundedMarkWriteScope(markTarget, layer.protect, atlas, true);
    const protectedParts = protectedMarkWriteScope(markTarget, atlas);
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
      const protectedParts = protectedMarkWriteScope(ancestor.where, atlas);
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

/** Preserve the fitted result inside scope and restore the source bytes outside it. */
export function constrainMatteWrites(
  before: Raster, after: Raster, roi: PixelRect, limit: Uint8Array, preserveAlpha = false,
): Raster {
  if (before === after) return before;
  if (limit.length !== roi.width * roi.height) return before;
  const right = Math.min(roi.width, before.width - roi.x);
  const bottom = Math.min(roi.height, before.height - roi.y);
  for (let y = Math.max(0, -roi.y); y < bottom; y++) {
    for (let x = Math.max(0, -roi.x); x < right; x++) {
      const offset = ((roi.y + y) * before.width + roi.x + x) * 4;
      if (limit[y * roi.width + x]) {
        if (preserveAlpha) after.data[offset + 3] = before.data[offset + 3]!;
        continue;
      }
      for (let channel = 0; channel < 4; channel++) after.data[offset + channel] = before.data[offset + channel]!;
    }
  }
  return after;
}
