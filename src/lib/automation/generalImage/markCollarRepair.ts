import type { Size } from '@/lib/marketplace/types';
import { computeHolesOf, extractMatteCrop, matteWriteScope, projectWriteScope } from './matteExpr';
import { limitWriteAlpha } from './matteWriteScope';
import type { Layer, MatteExpr, MatteGrid, PartAtlas, PixelRect, Raster, ResolveMatteFn, RgbCrop } from './layerProgramTypes';

export const MARK_COLLAR_RUNG = 'host:adjust-matte:mark-collar';
const COLLAR_PART = 'measured-mark-collar';

export interface MarkWriteFootprint {
  readonly source: RgbCrop;
  readonly size: Size;
  readonly changed: Uint8Array;
}

export interface MarkCollar {
  readonly size: Size;
  readonly mask: Uint8Array;
  readonly prior: Uint8Array;
  readonly pigment: number;
  readonly protect?: MatteExpr;
}

const measuredCollars = new WeakMap<Layer, MarkCollar>();

export function registerMarkCollar(layer: Layer, collar: MarkCollar): void {
  measuredCollars.set(layer, collar);
}

export function hasMeasuredMarkCollar(layer: Layer): boolean {
  return measuredCollars.has(layer);
}

function opaqueColour(data: Uint8Array, offset: number): number {
  if (data[offset + 3] !== 255) return -1;
  return (data[offset]! << 16) | (data[offset + 1]! << 8) | data[offset + 2]!;
}

function visitNeighbours(i: number, width: number, height: number, visit: (neighbour: number) => void): void {
  const x = i % width, y = Math.floor(i / width);
  for (let row = Math.max(0, y - 1); row <= Math.min(height - 1, y + 1); row++) {
    for (let col = Math.max(0, x - 1); col <= Math.min(width - 1, x + 1); col++) {
      visit(row * width + col);
    }
  }
}

function connectPigment(mask: Uint8Array, width: number, height: number, queue: number[]): void {
  for (let head = 0; head < queue.length; head++) {
    visitNeighbours(queue[head]!, width, height, neighbour => {
      if (mask[neighbour] !== 1) return;
      mask[neighbour] = 255;
      queue.push(neighbour);
    });
  }
}

/** Recover solid pigment immediately next to actual writes seeded by grounded mark evidence. */
export function measureMarkCollar(
  footprint: MarkWriteFootprint, core: Uint8Array, admitted: Uint8Array, protect?: MatteExpr,
): MarkCollar | null {
  const { source, changed, size } = footprint;
  const { width, height, roi, data } = source;
  if (core.length !== changed.length || admitted.length !== changed.length) return null;

  const colours = new Map<number, number>();
  let samples = 0;
  let pigment = -1;
  let majority = 0;
  for (let i = 0; i < changed.length; i++) {
    if (!changed[i] || core[i]! < 128 || !admitted[i]) continue;
    samples++;
    const colour = opaqueColour(data, i * 4);
    if (colour < 0) continue;
    const count = (colours.get(colour) ?? 0) + 1;
    colours.set(colour, count);
    if (count > majority) {
      majority = count;
      pigment = colour;
    }
  }
  if (majority * 2 <= samples) return null;

  const nearby = new Uint8Array(changed.length);
  const matching = new Uint8Array(changed.length);
  for (let i = 0; i < changed.length; i++) {
    if (changed[i]) visitNeighbours(i, width, height, neighbour => { nearby[neighbour] = 1; });
  }
  const queue: number[] = [];
  for (let i = 0; i < nearby.length; i++) {
    if (!nearby[i] || !admitted[i] || opaqueColour(data, i * 4) !== pigment) continue;
    matching[i] = 1;
    if (changed[i] && core[i]! >= 128) {
      matching[i] = 255;
      queue.push(i);
    }
  }
  connectPigment(matching, width, height, queue);
  if (!queue.some(i => !changed[i])) return null;

  // Retain already edited pinholes inside the pigment outline without opening the surrounding surface.
  const enclosed = computeHolesOf(matching, width, height);
  const mask = new Uint8Array(size.width * size.height);
  const prior = new Uint8Array(mask.length);
  for (let i = 0; i < matching.length; i++) {
    if (!admitted[i] || data[i * 4 + 3] !== 255 || !(matching[i] === 255 || (changed[i] && enclosed[i]))) continue;
    const offset = (roi.y + Math.floor(i / width)) * size.width + roi.x + i % width;
    mask[offset] = 255;
    if (changed[i]) prior[offset] = 255;
  }
  return { size, mask, prior, pigment, protect };
}

/** Keep the measured mask on the host. The serialized program continues to use its grounded target. */
export function resolveLayerMatte(
  layer: Layer, resolve: ResolveMatteFn, atlas: PartAtlas, grid: Parameters<ResolveMatteFn>[3],
): ReturnType<ResolveMatteFn> {
  const collar = measuredCollars.get(layer);
  if (!collar) return resolve(layer.where, layer.protect, atlas, grid);
  const scope = (size: Size, roi: PixelRect) => projectWriteScope(collar.mask, collar.size, size, roi);
  const measuredAtlas: PartAtlas = {
    ...atlas,
    getMask(ref, grid, roi) {
      if (!('part' in ref) || ref.part !== COLLAR_PART) return atlas.getMask(ref, grid, roi);
      const size = grid === 'working' ? atlas.workingSize : atlas.nativeSize;
      return scope(size, roi ?? { x: 0, y: 0, ...size });
    },
    isReliable: ref => ('part' in ref && ref.part === COLLAR_PART) || atlas.isReliable(ref),
  };
  const matte = resolve({ part: COLLAR_PART }, collar.protect, measuredAtlas, grid);
  const originalScope = matteWriteScope(layer.where, atlas);
  return { ...matte, edge: 'bounded', writeScope: (grid, roi, size, softEdges) => {
    const coverage = scope(size ?? (grid === 'working' ? atlas.workingSize : atlas.nativeSize), roi);
    return originalScope ? limitWriteAlpha(coverage, originalScope(grid, roi, size, softEdges)) : coverage;
  } };
}

export function limitMarkCollar(
  layer: Layer, limit: Uint8Array, roi: PixelRect, raster: Raster, atlas: PartAtlas,
  resolve: ResolveMatteFn, grid: MatteGrid,
): Uint8Array {
  const collar = measuredCollars.get(layer);
  if (!collar) return limit;
  const prior = projectWriteScope(collar.prior, collar.size, raster, roi);
  const protectedPixels = grid === 'native-roi' && collar.protect
    ? resolveLayerProtection(collar.protect, resolve, atlas, raster, roi) : null;
  const connected = new Uint8Array(limit.length);
  const queue: number[] = [];
  for (let y = 0; y < roi.height; y++) {
    for (let x = 0; x < roi.width; x++) {
      const i = y * roi.width + x;
      const offset = ((roi.y + y) * raster.width + roi.x + x) * 4;
      if (!limit[i] || protectedPixels?.[i] || raster.data[offset + 3] !== 255) continue;
      if (prior[i]) {
        connected[i] = 255;
        queue.push(i);
      } else if (opaqueColour(raster.data, offset) === collar.pigment) {
        connected[i] = 1;
      }
    }
  }
  // Projection and native colour checks can split a component. Only the part still touching the prior writes can publish.
  connectPigment(connected, roi.width, roi.height, queue);
  for (let i = 0; i < limit.length; i++) if (connected[i] !== 255) limit[i] = 0;
  return limit;
}

function resolveLayerProtection(
  protect: MatteExpr, resolve: ResolveMatteFn, atlas: PartAtlas, raster: Raster, roi: PixelRect,
): Uint8Array {
  // If the retained layer grid no longer matches its atlas, an explicit protection cannot be resolved safely.
  if (atlas.nativeSize.width !== raster.width || atlas.nativeSize.height !== raster.height) {
    return new Uint8Array(roi.width * roi.height).fill(255);
  }
  const matte = resolve(protect, undefined, atlas, 'native-roi');
  if (!matte.reliable) {
    return new Uint8Array(roi.width * roi.height).fill(255);
  }
  return extractMatteCrop(matte, raster, roi).alpha;
}
