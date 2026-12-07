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

/** Per-photo outcome of growing a removal matte over the object's own fringe. */
export interface MatteFringeGrowth {
  readonly alpha: Uint8Array;
  /** Pixels added outside the original matte, including the one-pixel solid margin. */
  readonly grown: number;
  /** Object-coloured pixels in the one-pixel ring outside the original matte. */
  readonly ringResidueBefore: number;
  /** The same count in the ring outside the grown matte; at most `MIN_RESIDUE_PIXELS`. */
  readonly ringResidueAfter: number;
}

const FRINGE_CELL = 8;
const FRINGE_TOLERANCE = 24;
/** Contour segment size: settlement is judged per segment of the boundary. */
const FRINGE_SEGMENT = 16;

/**
 * A detector or person matte can stop short of the object's anti-aliased edge (a white cable's fringe, a
 * sticker's red rim), and a fill inside the matte then leaves a ring. Grow the matte one ring at a time over
 * pixels that read as the object rather than the local backdrop until the ring outside it holds no more than
 * `MIN_RESIDUE_PIXELS` such pixels. Growth stays inside `bound` and outside `protectedMask`, within
 * `maxRadius` rings and three times the core's area. Each contour segment is matched against its own rim colour
 * as well as the whole object's (a white cable meeting a silver plug, a two-coloured sticker). When the whole ring
 * does not settle, settlement is judged per segment: a segment still advancing over object-coloured pixels when
 * the rings run out is a same-coloured neighbour, not a fringe, and its growth is withdrawn; a segment stopped by
 * `bound` or `protectedMask` keeps what it grew. With nothing left grown the result is null.
 */
export function growMatteOverFringe(input: Readonly<{
  source: Readonly<{ width: number; height: number; data: Uint8Array | Uint8ClampedArray }>;
  matte: Uint8Array;
  bound?: Uint8Array | null;
  protectedMask?: Uint8Array | null;
  maxRadius?: number;
  residueThreshold: number;
}>): MatteFringeGrowth | null {
  const { source, matte, bound, protectedMask, residueThreshold } = input;
  const { width, height, data } = source;
  const n = width * height;
  if (matte.length !== n || data.length < n * 4) return null;
  const inside = new Uint8Array(n);
  let coreArea = 0;
  for (let i = 0; i < n; i++) {
    if (matte[i]! < 128) continue;
    inside[i] = 1;
    coreArea++;
  }
  if (coreArea < 16) return null;
  // Fringe looks like the object at its edge, which can differ from its interior (a red rim around a
  // white-centred sticker). Both the edge band's colour and the interior's count as the object.
  const edge: [number[], number[], number[]] = [[], [], []];
  const interior: [number[], number[], number[]] = [[], [], []];
  for (let i = 0; i < n; i++) {
    if (!inside[i]) continue;
    let atEdge = false;
    visitNeighbours(i, width, height, neighbour => { if (!inside[neighbour]) atEdge = true; });
    const target = atEdge ? edge : interior;
    for (let c = 0; c < 3; c++) target[c]!.push(data[i * 4 + c]!);
  }
  const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1]!;
  const references = [edge, interior].filter(sample => sample[0].length)
    .map(sample => sample.map(median) as [number, number, number]);
  const segmentsX = Math.ceil(width / FRINGE_SEGMENT);
  const segmentOf = (i: number) => Math.floor(Math.floor(i / width) / FRINGE_SEGMENT) * segmentsX
    + Math.floor((i % width) / FRINGE_SEGMENT);
  const maxRadius = input.maxRadius ?? Math.max(3, Math.min(12, Math.round(Math.sqrt(coreArea) * 0.1)));
  const reach = maxRadius + 4;
  let left = width, top = height, right = -1, bottom = -1;
  for (let i = 0; i < n; i++) {
    if (!inside[i]) continue;
    const x = i % width, y = (i - x) / width;
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  const margin = reach + FRINGE_CELL;
  left = Math.max(0, left - margin); top = Math.max(0, top - margin);
  right = Math.min(width - 1, right + margin); bottom = Math.min(height - 1, bottom + margin);
  const eachInWindow = (visit: (i: number) => void) => {
    for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) visit(y * width + x);
  };

  // Local backdrop: pixels a few rings beyond the furthest growth, averaged in coarse cells.
  const distance = new Int16Array(n).fill(-1);
  let front: number[] = [];
  eachInWindow(i => { if (inside[i]) { distance[i] = 0; front.push(i); } });
  // Each pixel near the matte also learns its nearest matte pixel, whose own rim colour is its local reference.
  const nearest = new Int32Array(n).fill(-1);
  for (const i of front) nearest[i] = i;
  for (let d = 1; d <= reach && front.length; d++) {
    const next: number[] = [];
    for (const i of front) {
      visitNeighbours(i, width, height, neighbour => {
        if (distance[neighbour] !== -1) return;
        distance[neighbour] = d;
        nearest[neighbour] = nearest[i]!;
        next.push(neighbour);
      });
    }
    front = next;
  }
  // A local reference: the median colour of the matte pixels around the nearest matte pixel, kept only when it
  // differs from every whole-object reference (a two-coloured object's other colour).
  const localReference = new Map<number, readonly [number, number, number] | null>();
  const referencesNear = (i: number): readonly (readonly [number, number, number])[] => {
    const anchor = nearest[i]!;
    if (anchor < 0) return references;
    let local = localReference.get(anchor);
    if (local === undefined) {
      const sample: [number[], number[], number[]] = [[], [], []];
      const ax = anchor % width, ay = (anchor - ax) / width;
      for (let y = Math.max(0, ay - 2); y <= Math.min(height - 1, ay + 2); y++) {
        for (let x = Math.max(0, ax - 2); x <= Math.min(width - 1, ax + 2); x++) {
          const j = y * width + x;
          if (matte[j]! >= 128) for (let c = 0; c < 3; c++) sample[c]!.push(data[j * 4 + c]!);
        }
      }
      const candidate = sample[0].length >= 5 ? sample.map(median) as [number, number, number] : null;
      local = candidate && !references.some(([r, g, b]) =>
        Math.hypot(candidate[0] - r, candidate[1] - g, candidate[2] - b) < FRINGE_TOLERANCE / 2) ? candidate : null;
      localReference.set(anchor, local);
    }
    return local ? [...references, local] : references;
  };
  const cellsX = Math.ceil(width / FRINGE_CELL), cellsY = Math.ceil(height / FRINGE_CELL);
  const sums = new Float64Array(cellsX * cellsY * 4);
  const global = [0, 0, 0, 0];
  eachInWindow(i => {
    if (distance[i]! <= maxRadius + 1 || protectedMask?.[i]) return;
    const cell = (Math.floor(Math.floor(i / width) / FRINGE_CELL) * cellsX + Math.floor((i % width) / FRINGE_CELL)) * 4;
    for (let c = 0; c < 3; c++) {
      sums[cell + c] += data[i * 4 + c]!;
      global[c] += data[i * 4 + c]!;
    }
    sums[cell + 3]++;
    global[3]++;
  });
  if (!global[3]) return null;
  const globalMean: [number, number, number] = [
    global[0]! / global[3]!,
    global[1]! / global[3]!,
    global[2]! / global[3]!,
  ];
  const colourDistance = (o: number, r: number, g: number, b: number) =>
    Math.hypot(data[o]! - r, data[o + 1]! - g, data[o + 2]! - b);
  // The nearest-looking backdrop cell decides: a same-coloured neighbour nearby is backdrop, never fringe.
  const nearestBackdrop = (i: number): [number, number, number] => {
    const o = i * 4;
    const cx = Math.floor((i % width) / FRINGE_CELL), cy = Math.floor(Math.floor(i / width) / FRINGE_CELL);
    let best = Infinity;
    let br = globalMean[0], bg = globalMean[1], bb = globalMean[2];
    for (let y = Math.max(0, cy - 1); y <= Math.min(cellsY - 1, cy + 1); y++) {
      for (let x = Math.max(0, cx - 1); x <= Math.min(cellsX - 1, cx + 1); x++) {
        const cell = (y * cellsX + x) * 4;
        const total = sums[cell + 3]!;
        if (!total) continue;
        const r = sums[cell]! / total, g = sums[cell + 1]! / total, b = sums[cell + 2]! / total;
        const dist = colourDistance(o, r, g, b);
        if (dist < best) {
          best = dist;
          br = r; bg = g; bb = b;
        }
      }
    }
    return [br, bg, bb];
  };
  // Project onto the (object minus backdrop) chroma and RGB axes rather than gating on a large raw RGB distance,
  // so low-contrast rim blends (such as dark red against brown) are still recognised without absorbing shadows or grain.
  const residue = (i: number): boolean => {
    const [br, bg, bb] = nearestBackdrop(i);
    const o = i * 4;
    const pr = data[o]! - br, pg = data[o + 1]! - bg, pb = data[o + 2]! - bb;
    const pSq = pr * pr + pg * pg + pb * pb;
    if (pSq < 64) return false;
    const pm = (pr + pg + pb) / 3;
    const cpr = pr - pm, cpg = pg - pm, cpb = pb - pm;
    const cpSq = cpr * cpr + cpg * cpg + cpb * cpb;
    for (const [or, og, ob] of referencesNear(i)) {
      const vr = or - br, vg = og - bg, vb = ob - bb;
      const vSq = vr * vr + vg * vg + vb * vb;
      if (vSq < FRINGE_TOLERANCE * FRINGE_TOLERANCE) continue;
      const dot = pr * vr + pg * vg + pb * vb;
      if (dot <= 0) continue;
      const vNorm = Math.sqrt(vSq);
      const s = dot / vNorm;
      const t = s / vNorm;
      const perp = Math.sqrt(Math.max(0, pSq - s * s));
      const vm = (vr + vg + vb) / 3;
      const cvr = vr - vm, cvg = vg - vm, cvb = vb - vm;
      const cvSq = cvr * cvr + cvg * cvg + cvb * cvb;
      const cDot = cpr * cvr + cpg * cvg + cpb * cvb;
      if (cvSq >= 20 * 20) {
        const cvNorm = Math.sqrt(cvSq);
        const sc = cDot / cvNorm;
        const tc = sc / cvNorm;
        const cPerp = Math.sqrt(Math.max(0, cpSq - sc * sc));
        if (tc >= 0.18 && sc >= 8 && cPerp <= Math.max(10, sc * 0.75)) return true;
      }
      if (cvSq >= 16 * 16 && cDot < 0) continue;
      if (t >= 0.20 && s >= 10 && perp <= Math.max(12, s * 0.85)) return true;
    }
    return false;
  };
  // Any admitted weight counts: a person mask's feathered edge is still the area they marked.
  // A pixel whose segment's growth was withdrawn is never taken again.
  const withdrawn = new Uint8Array(n);
  const admissible = (i: number) => !inside[i] && !withdrawn[i] && (!bound || bound[i]! > 0) && !protectedMask?.[i];
  const ringResidue = (): number[] => {
    const seen = new Uint8Array(n);
    const found: number[] = [];
    eachInWindow(i => {
      if (!inside[i]) return;
      visitNeighbours(i, width, height, neighbour => {
        if (seen[neighbour] || inside[neighbour]) return;
        seen[neighbour] = 1;
        // A protected or out-of-bound pixel still counts: the fill cannot reach it, so the ring stays visible.
        if (residue(neighbour)) found.push(neighbour);
      });
    });
    return found;
  };

  let ring = ringResidue();
  const ringResidueBefore = ring.length;
  if (ringResidueBefore <= residueThreshold) return null;
  let grown = 0;
  // Each added pixel belongs to the contour segment of the core pixel it grew from.
  const segment = new Int32Array(n).fill(-1);
  const added: number[] = [];
  for (let step = 0; step < maxRadius && ring.length > residueThreshold; step++) {
    const additions = ring.filter(admissible);
    if (!additions.length) break;
    for (const i of additions) {
      let from = -1;
      visitNeighbours(i, width, height, neighbour => {
        if (from === -1 && inside[neighbour]) from = segment[neighbour]! >= 0 ? segment[neighbour]! : segmentOf(neighbour);
      });
      segment[i] = from;
    }
    for (const i of additions) inside[i] = 1;
    added.push(...additions);
    grown += additions.length;
    if (grown > coreArea * 3) return null;
    ring = ringResidue();
  }
  if (ring.length > residueThreshold) {
    // Per-segment settlement. A segment with admissible residue against its growth would keep advancing: it is
    // a same-coloured neighbour, so its growth is withdrawn (and never retaken). Repeat until none advance.
    for (let round = 0; round < 64; round++) {
      const advancing = new Set<number>();
      for (const i of ring) {
        if (!admissible(i)) continue;
        visitNeighbours(i, width, height, neighbour => { if (inside[neighbour] && segment[neighbour]! >= 0) advancing.add(segment[neighbour]!); });
      }
      if (!advancing.size) break;
      for (const i of added) {
        if (!inside[i] || !advancing.has(segment[i]!)) continue;
        inside[i] = 0;
        withdrawn[i] = 1;
        grown--;
      }
      ring = ringResidue();
    }
    if (grown <= 0) return null;
  }
  // The grown matte is hard: alpha 255 over the object and its rim and 0 outside, so no soft tail
  // blends rim pixels back in. Add one solid margin pixel unless a multi-pixel exterior component shares the object colour.
  const alpha = new Uint8Array(n);
  for (let i = 0; i < n; i++) alpha[i] = inside[i] ? 255 : 0;
  const contrastingRefs = references.filter(([r, g, b]) =>
    Math.hypot(r - globalMean[0], g - globalMean[1], b - globalMean[2]) >= FRINGE_TOLERANCE);
  const marginRefs = contrastingRefs.length ? contrastingRefs : references;
  const sharesObjectColour = (i: number): boolean => {
    const o = i * 4;
    for (const [r, g, b] of marginRefs) {
      if (colourDistance(o, r, g, b) <= FRINGE_TOLERANCE) return true;
    }
    return false;
  };
  const touchesInside = (i: number): boolean => {
    let touches = false;
    visitNeighbours(i, width, height, neighbour => { if (inside[neighbour]) touches = true; });
    return touches;
  };
  const inExteriorObjectComponent = (start: number): boolean => {
    if (!sharesObjectColour(start)) return false;
    const queue = [start];
    const visited = new Set<number>(queue);
    for (let head = 0; head < queue.length; head++) {
      const current = queue[head]!;
      let reachesBeyond = false;
      visitNeighbours(current, width, height, neighbour => {
        if (neighbour === current || inside[neighbour] || visited.has(neighbour)) return;
        const nx = neighbour % width, ny = (neighbour - nx) / width;
        if (nx < left || nx > right || ny < top || ny > bottom) return;
        if (!sharesObjectColour(neighbour)) return;
        visited.add(neighbour);
        if (!touchesInside(neighbour)) reachesBeyond = true;
        queue.push(neighbour);
      });
      if (reachesBeyond || visited.size >= 4) return true;
    }
    return false;
  };
  let solidMargin = 0;
  eachInWindow(i => {
    if (inside[i] || alpha[i] === 255 || !admissible(i)) return;
    if (!touchesInside(i)) return;
    if (inExteriorObjectComponent(i)) return;
    alpha[i] = 255;
    solidMargin++;
  });
  return { alpha, grown: grown + solidMargin, ringResidueBefore, ringResidueAfter: ring.length };
}
