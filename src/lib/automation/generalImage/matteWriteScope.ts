import type { Size } from '@/lib/marketplace/types';
import type { Layer, LayerProgram, MatteWriteScope, PartAtlas, PixelRect, Raster, ResolvedMatte, Source } from './layerProgramTypes';
import { extractMatteCrop, matteWriteScope, projectWriteScope } from './matteExpr';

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

/** A touch-up stays inside every retained parent bound, even when its own target is wider. */
export function layerWriteScope(
  program: LayerProgram,
  layer: Layer,
  matte: Pick<ResolvedMatte, 'writeScope'>,
  atlas: PartAtlas,
  permission?: Readonly<{ alpha: Uint8Array; size: Size }> | null,
): MatteWriteScope | undefined {
  const scopes = matte.writeScope ? [matte.writeScope] : [];
  let parent = layer.kind === 'patch' ? layer.over : undefined;
  const visited = new Set([layer.id]);
  while (parent && !visited.has(parent)) {
    visited.add(parent);
    const ancestor = program.pre.find(item => item.id === parent) ?? program.post.find(item => item.id === parent);
    if (!ancestor) break;
    const scope = matteWriteScope(ancestor.where, atlas);
    if (scope) scopes.push(scope);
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
