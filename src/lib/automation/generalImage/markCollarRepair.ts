import type { Size } from '@/lib/marketplace/types';
import { computeHolesOf, projectWriteScope } from './matteExpr';
import { limitWriteAlpha, resolvedMatteWriteAlpha } from './matteWriteScope';
import type { Layer, MatteExpr, MatteGrid, MatteWriteScope, PartAtlas, PixelRect, Raster, ResolveMatteFn, RgbCrop } from './layerProgramTypes';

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
  readonly fringeTarget?: MatteExpr;
  readonly restoresExterior?: true;
}

const measuredCollars = new WeakMap<Layer, MarkCollar>();

export function registerMarkCollar(layer: Layer, collar: MarkCollar): void {
  measuredCollars.set(layer, collar);
}

export function hasMeasuredMarkCollar(layer: Layer): boolean {
  return measuredCollars.has(layer);
}

/** A detector's contour can miss solid edge pixels. Compound or explicitly protected mattes define hard edges. */
export function markCollarFringeTarget(layer: Layer): MatteExpr | undefined {
  if (layer.kind !== 'patch' || layer.over || layer.protect || !('part' in layer.where)) return undefined;
  return { union: [layer.where, { ring: layer.where, px: 1 }] };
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
  footprint: MarkWriteFootprint, core: Uint8Array, admitted: Uint8Array,
  protectedParts: Uint8Array | null,
  fringe?: Readonly<{ target: MatteExpr; original: Uint8Array; contour: Uint8Array }>,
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
    if (!nearby[i] || !admitted[i] || (!changed[i] && protectedParts?.[i]) || opaqueColour(data, i * 4) !== pigment) continue;
    matching[i] = 1;
    if (changed[i] && core[i]! >= 128) {
      matching[i] = 255;
      queue.push(i);
    }
  }
  connectPigment(matching, width, height, queue);
  if (!queue.some(i => !changed[i])) return null;
  if (fringe) {
    // A solid continuation beyond the measured edge could be adjacent product trim.
    for (const i of queue) {
      if (fringe.original[i]) continue;
      let continues = false;
      visitNeighbours(i, width, height, neighbour => {
        if (!fringe.contour[neighbour] && opaqueColour(data, neighbour * 4) === pigment) continues = true;
      });
      if (continues) return null;
    }
  }

  // Retain already edited pinholes inside the pigment outline without opening the surrounding surface.
  const enclosed = computeHolesOf(matching, width, height);
  const mask = new Uint8Array(size.width * size.height);
  const prior = new Uint8Array(mask.length);
  let restoredExterior = false;
  let retainedExteriorOrProtection = false;
  for (let i = 0; i < matching.length; i++) {
    const kept = admitted[i] && data[i * 4 + 3] === 255 && (matching[i] === 255 || (changed[i] && enclosed[i]));
    if (fringe && changed[i] && !fringe.original[i]) {
      if (kept) retainedExteriorOrProtection = true;
      else restoredExterior = true;
    }
    if (!kept) continue;
    if (protectedParts?.[i]) retainedExteriorOrProtection = true;
    const offset = (roi.y + Math.floor(i / width)) * size.width + roi.x + i % width;
    mask[offset] = 255;
    if (changed[i]) prior[offset] = 255;
  }
  return { size, mask, prior, pigment, ...(fringe ? { fringeTarget: fringe.target } : {}),
    ...(restoredExterior && !retainedExteriorOrProtection ? { restoresExterior: true } : {}) };
}

/** Keep the measured mask on the host. The serialized program continues to use its grounded target. */
export function resolveLayerMatte(
  layer: Layer, resolve: ResolveMatteFn, atlas: PartAtlas, grid: Parameters<ResolveMatteFn>[3],
): ReturnType<ResolveMatteFn> {
  const collar = measuredCollars.get(layer);
  if (!collar) return resolve(layer.where, layer.protect, atlas, grid);
  const { protect } = layer;
  const where = collar.fringeTarget ?? layer.where;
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
  const matte = resolve({ intersect: [where, { part: COLLAR_PART }] }, protect, measuredAtlas, grid);
  const original = resolve(layer.where, protect, atlas, grid);
  const contour = collar.fringeTarget ? resolve(where, protect, atlas, grid) : original;
  const writeScope: MatteWriteScope = (targetGrid, roi, output, softEdges) => {
    const size = targetGrid === 'working' ? atlas.workingSize : atlas.nativeSize;
    const empty = () => new Uint8Array(roi.width * roi.height);
    if (output && (size.width !== output.width || size.height !== output.height)) return empty();
    const bound = targetGrid === grid ? original : resolve(layer.where, protect, atlas, targetGrid);
    if (!bound.reliable) return empty();
    const admitted = targetGrid === grid ? contour : collar.fringeTarget ? resolve(where, protect, atlas, targetGrid) : bound;
    const allowed = resolvedMatteWriteAlpha(admitted, size, roi);
    if (!allowed) return empty();
    let coverage = limitWriteAlpha(scope(size, roi), allowed);
    if (bound.writeScope) coverage = limitWriteAlpha(coverage, bound.writeScope(targetGrid, roi, size, softEdges));
    if (protect) {
      const protection = resolve(protect, undefined, atlas, targetGrid);
      const excluded = resolvedMatteWriteAlpha(protection, size, roi);
      if (!excluded) return empty();
      for (let i = 0; i < coverage.length; i++) if (excluded[i]) coverage[i] = 0;
    }
    const protectedParts = markCollarProtectedParts(layer, atlas, targetGrid, roi);
    if (protectedParts) {
      const prior = projectWriteScope(collar.prior, collar.size, size, roi);
      for (let i = 0; i < coverage.length; i++) if (protectedParts[i] && !prior[i]) coverage[i] = 0;
    }
    return coverage;
  };
  const size = grid === 'working' ? atlas.workingSize : atlas.nativeSize;
  const alphaRoi = matte.alpha.length === size.width * size.height ? { x: 0, y: 0, ...size } : matte.roi;
  return { ...matte, alpha: limitWriteAlpha(matte.alpha, writeScope(grid, alphaRoi)),
    edge: 'bounded', admitsEdgeWrites: undefined, writeScope };
}

export function limitMarkCollar(
  layer: Layer, limit: Uint8Array, roi: PixelRect, raster: Raster,
): Uint8Array {
  const collar = measuredCollars.get(layer);
  if (!collar) return limit;
  const prior = projectWriteScope(collar.prior, collar.size, raster, roi);
  const connected = new Uint8Array(limit.length);
  const queue: number[] = [];
  for (let y = 0; y < roi.height; y++) {
    for (let x = 0; x < roi.width; x++) {
      const i = y * roi.width + x;
      const offset = ((roi.y + y) * raster.width + roi.x + x) * 4;
      if (!limit[i] || raster.data[offset + 3] !== 255) continue;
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

export function markCollarProtectedParts(layer: Layer, atlas: PartAtlas, grid: MatteGrid, roi: PixelRect): Uint8Array | null {
  const { where } = layer;
  const parts = atlas.listEdgeProtectedParts?.().filter(part => !('part' in where) || part !== where.part) ?? [];
  if (parts.length === 0) return null;
  const excluded = new Uint8Array(roi.width * roi.height);
  for (const part of parts) {
    const ref = { part };
    const mask = atlas.getMask(ref, grid, roi);
    if (mask?.length !== excluded.length || !atlas.isReliable(ref)) return excluded.fill(255);
    for (let i = 0; i < excluded.length; i++) if (mask[i]) excluded[i] = 255;
  }
  return excluded;
}
