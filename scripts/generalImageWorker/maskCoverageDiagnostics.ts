/** Native mask topology is advisory evidence, never semantic coverage or edit authority. */
import { createHash } from 'node:crypto';
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';

export interface MaskCoverageAlphaRaster { readonly bytes: Uint8Array; readonly stride: 1 | 4; readonly offset: 0 | 3 }
export interface MaskCoverageInput {
  readonly width: number; readonly height: number;
  /** Null means full nonzero support; supplied bytes remain caller-owned and unchanged. */
  readonly support: MaskCoverageAlphaRaster | null;
  readonly permission: MaskCoverageAlphaRaster | null;
}
export interface MaskCoverageRect { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
export interface MaskCoverageComponent {
  readonly kind: 'enclosed' | 'image-exterior-connected';
  readonly pixels: number; readonly permittedPixels: number; readonly protectedPixels: number;
  readonly bounds: MaskCoverageRect;
  readonly inspection: MaskCoverageRect;
  readonly inspectionCoversBounds: boolean;
}
export interface AvailableMaskCoverage {
  readonly schema: 'mask-coverage-observation-v1'; readonly advisoryOnly: true; readonly status: 'available';
  readonly width: number; readonly height: number; readonly connectivity: 4;
  readonly supportAlphaSha256: string; readonly permissionAlphaSha256: string; readonly effectiveAlphaSha256: string;
  /** Nonzero alpha occupancy, not semantic completeness or full-strength treatment. Permission is a ceiling, not a target. */
  readonly counts: Readonly<{
    supportPixels: number; permissionPixels: number; effectivePixels: number;
    selectedOutsidePermissionPixels: number; permittedUnselectedPixels: number;
    partialSupportAlphaPixels: number; partialPermissionAlphaPixels: number; partialEffectiveAlphaPixels: number;
    enclosedComponents: number; enclosedPixels: number; enclosedPermittedPixels: number;
    exteriorConnectedComponents: number; exteriorConnectedPixels: number; exteriorConnectedPermittedPixels: number;
  }>;
  /** Only components containing permitted pixels; at most six per kind, ordered by permitted area then scan order, not severity. */
  readonly components: readonly MaskCoverageComponent[];
  readonly componentCandidates: number; readonly omittedComponentCandidates: number;
}
export type MaskCoverageObservation = AvailableMaskCoverage | Readonly<{
  schema: 'mask-coverage-observation-v1'; advisoryOnly: true; status: 'unavailable';
  reason: 'invalid-raster' | 'allocation-unavailable' | 'measurement-unavailable';
}>;
const unavailable = (reason: Extract<MaskCoverageObservation, { status: 'unavailable' }>['reason']): MaskCoverageObservation =>
  Object.freeze({ schema: 'mask-coverage-observation-v1', advisoryOnly: true, status: 'unavailable', reason });
const alpha = (raster: MaskCoverageAlphaRaster | null, pixel: number): number => raster ? raster.bytes[pixel * raster.stride + raster.offset]! : 255;
function valid(raster: MaskCoverageAlphaRaster | null, pixels: number): boolean {
  return raster === null || raster.bytes instanceof Uint8Array && raster.bytes.buffer instanceof ArrayBuffer
    && (raster.stride === 1 && raster.offset === 0 || raster.stride === 4 && raster.offset === 3)
    && raster.bytes.byteLength === pixels * raster.stride;
}
const digest = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** Uses exactly 5N scratch bytes plus bounded records; caller inputs and hashing internals are additional. */
export function measureMaskCoverage(input: MaskCoverageInput): MaskCoverageObservation {
  const { width, height, support, permission } = input;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1
    || width * height > GENERAL_IMAGE_LIMITS.maxPixels || !valid(support, width * height) || !valid(permission, width * height)) return unavailable('invalid-raster');
  const pixels = width * height;
  let visited: Uint8Array | null = null, queue: Uint32Array | null = null;
  try {
    try { visited = new Uint8Array(pixels); queue = new Uint32Array(pixels); }
    catch { return unavailable('allocation-unavailable'); }
    const scratch = new Uint8Array(queue.buffer, 0, pixels);
    const counts = { supportPixels: 0, permissionPixels: 0, effectivePixels: 0, selectedOutsidePermissionPixels: 0, permittedUnselectedPixels: 0,
      partialSupportAlphaPixels: 0, partialPermissionAlphaPixels: 0, partialEffectiveAlphaPixels: 0,
      enclosedComponents: 0, enclosedPixels: 0, enclosedPermittedPixels: 0,
      exteriorConnectedComponents: 0, exteriorConnectedPixels: 0, exteriorConnectedPermittedPixels: 0 };
    for (let p = 0; p < pixels; p++) {
      const s = alpha(support, p), a = alpha(permission, p), e = Math.min(s, a);
      scratch[p] = s; visited[p] = e;
      if (s > 0) counts.supportPixels++;
      if (a > 0) counts.permissionPixels++;
      if (e > 0) counts.effectivePixels++;
      if (s > 0 && a === 0) counts.selectedOutsidePermissionPixels++;
      if (a > 0 && e === 0) counts.permittedUnselectedPixels++;
      if (s > 0 && s < 255) counts.partialSupportAlphaPixels++;
      if (a > 0 && a < 255) counts.partialPermissionAlphaPixels++;
      if (e > 0 && e < 255) counts.partialEffectiveAlphaPixels++;
    }
    const supportAlphaSha256 = digest(scratch), effectiveAlphaSha256 = digest(visited);
    for (let p = 0; p < pixels; p++) scratch[p] = alpha(permission, p);
    const permissionAlphaSha256 = digest(scratch);
    // Nonzero effective alpha is already marked visited. Background is visited once by flood traversal.
    const enclosed: MaskCoverageComponent[] = [], exterior: MaskCoverageComponent[] = [];
    let componentCandidates = 0;
    for (let seed = 0; seed < pixels; seed++) {
      if (visited[seed] !== 0) continue;
      let head = 0, tail = 1, permitted = 0;
      queue[0] = seed; visited[seed] = 255;
      let minX = width, minY = height, maxX = -1, maxY = -1, touchesFrame = false, firstPermitted = -1;
      while (head < tail) {
        const p = queue[head++]!, x = p % width, y = Math.floor(p / width);
        minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
        if (alpha(permission, p) > 0) { permitted++; if (firstPermitted < 0) firstPermitted = p; }
        if (x === 0 || y === 0 || x === width - 1 || y === height - 1) touchesFrame = true;
        if (x > 0 && visited[p - 1] === 0) { visited[p - 1] = 255; queue[tail++] = p - 1; }
        if (x + 1 < width && visited[p + 1] === 0) { visited[p + 1] = 255; queue[tail++] = p + 1; }
        if (y > 0 && visited[p - width] === 0) { visited[p - width] = 255; queue[tail++] = p - width; }
        if (y + 1 < height && visited[p + width] === 0) { visited[p + width] = 255; queue[tail++] = p + width; }
      }
      if (touchesFrame) { counts.exteriorConnectedComponents++; counts.exteriorConnectedPixels += tail; counts.exteriorConnectedPermittedPixels += permitted; }
      else { counts.enclosedComponents++; counts.enclosedPixels += tail; counts.enclosedPermittedPixels += permitted; }
      if (permitted === 0) continue;
      componentCandidates++;
      const retained = touchesFrame ? exterior : enclosed;
      if (retained.length === 6 && permitted <= retained[5]!.permittedPixels) continue;
      const bounds = Object.freeze({ x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 });
      const small = bounds.width <= 480 && bounds.height <= 480;
      const anchorX = firstPermitted % width, anchorY = Math.floor(firstPermitted / width);
      const left = Math.max(0, small ? minX - 16 : anchorX - 240), top = Math.max(0, small ? minY - 16 : anchorY - 240);
      const right = Math.min(width, small ? maxX + 17 : left + 512), bottom = Math.min(height, small ? maxY + 17 : top + 512);
      const inspection = Object.freeze({ x: left, y: top, width: right - left, height: bottom - top });
      const record: MaskCoverageComponent = Object.freeze({ kind: touchesFrame ? 'image-exterior-connected' : 'enclosed', pixels: tail, permittedPixels: permitted,
        protectedPixels: tail - permitted, bounds, inspection, inspectionCoversBounds: left <= minX && top <= minY && right > maxX && bottom > maxY });
      const position = retained.findIndex(item => item.permittedPixels < permitted);
      retained.splice(position < 0 ? retained.length : position, 0, record);
      if (retained.length > 6) retained.pop();
    }
    const components = Object.freeze([...enclosed, ...exterior]);
    return Object.freeze({ schema: 'mask-coverage-observation-v1', advisoryOnly: true, status: 'available', width, height, connectivity: 4,
      supportAlphaSha256, permissionAlphaSha256, effectiveAlphaSha256, counts: Object.freeze(counts), components,
      componentCandidates, omittedComponentCandidates: componentCandidates - components.length });
  } catch { return unavailable('measurement-unavailable'); }
  finally { visited?.fill(0); queue?.fill(0); }
}
