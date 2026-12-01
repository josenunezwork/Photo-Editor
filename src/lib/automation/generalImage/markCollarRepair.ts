import type { Size } from '@/lib/marketplace/types';
import { computeHolesOf, projectWriteScope } from './matteExpr';
import { limitWriteAlpha, protectedMarkWriteScope, resolvedMatteWriteAlpha } from './matteWriteScope';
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

const CARDINAL_DIRECTIONS = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const;

/** Use the original outline as support. A candidate cannot provide evidence for its own extension. */
function outlineEvidence(original: Uint8Array, colours: Int32Array, pigment: number, width: number, height: number) {
  const bracketed = new Uint8Array(original.length);
  const scan = (start: number, end: number, stride: number) => {
    let anchor = -1;
    for (let i = start; i < end; i += stride) {
      if (colours[i] !== pigment) anchor = -1;
      else if (original[i]! >= 128) {
        if (anchor >= 0) for (let j = anchor + stride; j < i; j += stride) bracketed[j] = 1;
        anchor = i;
      }
    }
  };
  for (let row = 0; row < original.length; row += width) scan(row, row + width, 1);
  for (let col = 0; col < width; col++) scan(col, original.length, width);
  const index = (x: number, y: number) => x >= 0 && x < width && y >= 0 && y < height ? y * width + x : -1;
  const inside = (x: number, y: number) => (original[index(x, y)] ?? 0) >= 128;
  const solid = (x: number, y: number) => inside(x, y) && colours[index(x, y)] === pigment;
  const matches = (x: number, y: number) => samePigment(colours[index(x, y)], pigment);
  const tapered = new Uint8Array(original.length);
  for (const [dx, dy] of CARDINAL_DIRECTIONS) {
    const tx = dy, ty = dx;
    const backedFringe = (x: number, y: number) =>
      colours[index(x, y)] === pigment && !inside(x, y)
      && solid(x + dx, y + dy) && !matches(x - dx, y - dy);
    // A missed edge can taper into two inward steps of the measured outline.
    // At the other end the strip must merge back into that outline.
    const recedes = (x: number, y: number, step: number) =>
      !matches(x, y) && solid(x + dx, y + dy)
      && !inside(x + dx + step * tx, y + dy + step * ty)
      && solid(x + 2 * dx + step * tx, y + 2 * dy + step * ty);
    for (let i = 0; i < original.length; i++) {
      if (original[i] || colours[i] !== pigment) continue;
      const x = i % width, y = Math.floor(i / width);
      const startX = x - tx, startY = y - ty;
      if (!backedFringe(x, y) || backedFringe(startX, startY)) continue;
      let endX = x + tx, endY = y + ty;
      while (backedFringe(endX, endY)) {
        endX += tx;
        endY += ty;
      }
      if (!(solid(startX, startY) && recedes(endX, endY, 1))
        && !(solid(endX, endY) && recedes(startX, startY, -1))) continue;
      for (let px = x, py = y; px !== endX || py !== endY; px += tx, py += ty) {
        tapered[index(px, py)] = 1;
      }
    }
  }
  let perimeter = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!inside(x, y)) continue;
      for (const [dx, dy] of CARDINAL_DIRECTIONS) if (!inside(x + dx, y + dy)) perimeter++;
    }
  }
  const supports = (i: number): boolean => {
    const x = i % width, y = Math.floor(i / width);
    const backed = CARDINAL_DIRECTIONS.filter(([dx, dy]) => solid(x + dx, y + dy));
    if (!backed.length) return false;
    // A shallow run can close a recess or complete a taper in the original outline.
    if (bracketed[i] || tapered[i]) return true;
    return backed.some(([dx, dy]) => {
      const tx = dy, ty = dx;
      // A clipped corner must be supported on both axes within one missed sample of the outline.
      if (solid(x + tx, y + ty) || solid(x - tx, y - ty)
        || solid(x + 2 * tx, y + 2 * ty) || solid(x - 2 * tx, y - 2 * ty)) return true;
      // At an extremum, both inward shoulders must support an isolated tip.
      return solid(x + dx + tx, y + dy + ty) && solid(x + dx - tx, y + dy - ty)
        && !samePigment(colours[index(x + tx, y + ty)], pigment)
        && !samePigment(colours[index(x - tx, y - ty)], pigment);
    });
  };
  return { supports, perimeter };
}

function samePigment(colour: number | undefined, pigment: number): boolean {
  if (colour === undefined || colour < 0) return false;
  // Include a one-level shading step when vetoing a continuation into the product.
  return [0, 8, 16].every(shift => Math.abs(((colour >> shift) & 255) - ((pigment >> shift) & 255)) <= 1);
}

/** Dilation supplies context around an ink outline. Coherent chromatic detail needs its own write evidence. */
export function limitChromaticMarkFringe(
  data: Uint8Array, core: Uint8Array, alpha: Uint8Array, width: number, height: number, envelope = alpha,
): boolean {
  const index = (x: number, y: number) => x >= 0 && x < width && y >= 0 && y < height ? y * width + x : -1;
  const outlines = new Map<number, ReturnType<typeof outlineEvidence>>();
  const supported = new Map<number, number[]>();
  const blocked: number[] = [];
  for (let i = 0; i < alpha.length; i++) {
    if (!alpha[i] || core[i]) continue;
    const offset = i * 4;
    const r = data[offset]!, g = data[offset + 1]!, b = data[offset + 2]!;
    const colour = opaqueColour(data, offset);
    if (colour < 0 || Math.max(r, g, b) - Math.min(r, g, b) < 24) continue;
    const x = i % width, y = Math.floor(i / width);
    for (const [dx, dy] of CARDINAL_DIRECTIONS) {
      const anchor = index(x - dx, y - dy);
      if (!core[anchor]) continue;
      const prior = anchor * 4;
      const pigment = opaqueColour(data, prior);
      if (pigment === colour) {
        const outward = index(x + dx, y + dy);
        if (!core[outward] && samePigment(opaqueColour(data, outward * 4), pigment)) {
          blocked.push(i);
          break;
        }
        let outline = outlines.get(pigment);
        if (!outline) {
          outline = outlineEvidence(core, Int32Array.from(core, (_, j) => opaqueColour(data, j * 4)), pigment, width, height);
          outlines.set(pigment, outline);
          supported.set(pigment, []);
        }
        if (outline.supports(i)) supported.get(pigment)!.push(i);
        else blocked.push(i);
        break;
      }
      // Opposing hue must meet the ink and persist through the full context margin.
      // A shadow or antialiased transition inside that margin cannot establish another feature.
      const ar = data[prior]!, ag = data[prior + 1]!, ab = data[prior + 2]!;
      if (pigment < 0 || (r - g) * (ar - ag) + (g - b) * (ag - ab) + (b - r) * (ab - ar) >= 0) continue;
      let step = 1;
      let outward = index(x + dx, y + dy);
      while (outward >= 0 && envelope[outward] && opaqueColour(data, outward * 4) === colour) {
        step++;
        outward = index(x + step * dx, y + step * dy);
      }
      if (outward < 0 || step < 2 || envelope[outward] || opaqueColour(data, outward * 4) !== colour) continue;
      blocked.push(i);
      break;
    }
  }
  for (const [pigment, additions] of supported) {
    if (additions.length > outlines.get(pigment)!.perimeter / 8) blocked.push(...additions);
  }
  if (blocked.length === 0) return false;
  for (const i of blocked) alpha[i] = 0;
  for (let head = 0; head < blocked.length; head++) {
    const i = blocked[head]!;
    const colour = opaqueColour(data, i * 4);
    visitNeighbours(i, width, height, neighbour => {
      if (!alpha[neighbour] || core[neighbour] || !samePigment(opaqueColour(data, neighbour * 4), colour)) return;
      alpha[neighbour] = 0;
      blocked.push(neighbour);
    });
  }
  return true;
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
  const sourceColours = Int32Array.from(changed, (_, i) => opaqueColour(data, i * 4));
  for (let i = 0; i < changed.length; i++) {
    if (!changed[i] || core[i]! < 128 || !admitted[i] || protectedParts?.[i]) continue;
    samples++;
    const colour = sourceColours[i]!;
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
  const outline = fringe && outlineEvidence(fringe.original, sourceColours, pigment, width, height);
  const queue: number[] = [];
  for (let i = 0; i < nearby.length; i++) {
    if (!nearby[i] || !admitted[i] || protectedParts?.[i] || sourceColours[i] !== pigment) continue;
    if (fringe && !fringe.original[i]) {
      if (!outline?.supports(i)) continue;
      let continues = false;
      visitNeighbours(i, width, height, neighbour => {
        if (!fringe.contour[neighbour] && samePigment(sourceColours[neighbour], pigment)) continues = true;
      });
      if (continues) continue;
    }
    matching[i] = 1;
    if (changed[i] && core[i]! >= 128 && (!fringe || fringe.original[i])) {
      matching[i] = 255;
      queue.push(i);
    }
  }
  connectPigment(matching, width, height, queue);
  if (!queue.some(i => !changed[i])) return null;
  if (fringe && outline && queue.filter(i => !fringe.original[i]).length > outline.perimeter / 8) return null;

  // Retain already edited pinholes inside the pigment outline without opening the surrounding surface.
  const enclosed = computeHolesOf(matching, width, height);
  const mask = new Uint8Array(size.width * size.height);
  const prior = new Uint8Array(mask.length);
  for (let i = 0; i < matching.length; i++) {
    const kept = admitted[i] && !protectedParts?.[i] && data[i * 4 + 3] === 255
      && (matching[i] === 255 || (changed[i] && enclosed[i] && (!fringe || fringe.original[i])));
    if (!kept) continue;
    const offset = (roi.y + Math.floor(i / width)) * size.width + roi.x + i % width;
    mask[offset] = 255;
    if (changed[i]) prior[offset] = 255;
  }
  return { size, mask, prior, pigment, ...(fringe ? { fringeTarget: fringe.target } : {}) };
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
      for (let i = 0; i < coverage.length; i++) if (protectedParts[i]) coverage[i] = 0;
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
  const scope = protectedMarkWriteScope(layer.where, atlas, true);
  if (!scope) return null;
  const size = grid === 'working' ? atlas.workingSize : atlas.nativeSize;
  const x = Math.max(0, roi.x - 1), y = Math.max(0, roi.y - 1);
  const width = Math.min(size.width, roi.x + roi.width + 1) - x;
  const height = Math.min(size.height, roi.y + roi.height + 1) - y;
  const allowed = scope(grid, { x, y, width, height });
  return Uint8Array.from({ length: roi.width * roi.height }, (_, i) => {
    const offset = (roi.y - y + Math.floor(i / roi.width)) * width + roi.x - x + i % roi.width;
    let excluded = false;
    visitNeighbours(offset, width, height, neighbour => { if (!allowed[neighbour]) excluded = true; });
    return excluded ? 255 : 0;
  });
}
