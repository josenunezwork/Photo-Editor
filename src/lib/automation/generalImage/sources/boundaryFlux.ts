import { sampleResolvedMatteBuffer } from '@/lib/automation/generalImage/criticCoverageKernel';
import type { Raster, ResolvedMatte, Rgb } from '@/lib/automation/generalImage/layerProgramTypes';

interface Point {
  readonly x: number;
  readonly y: number;
}

type EdgeComponent = 0 | 1 | 2;

interface FluxWitness {
  readonly face: number;
  readonly weight: number;
  readonly component: EdgeComponent;
  readonly tangent: Point;
  readonly exteriorTangent: number | null;
  readonly exterior: readonly [Rgb, Rgb];
  readonly interior: readonly (readonly [Point, Point])[];
}

const MIN_WITNESSES = 6;
const MIN_FACE_WITNESSES = MIN_WITNESSES / 2;
const MAX_WITNESSES = 512;
const MAX_SCAN_PIXELS = 32_768;
const FLANK_OFFSET = 1.5;
const TRACE_DEPTH = 3.5;
const GRADIENT_RADIUS = 2;
const MIN_EDGE = 12;
const MIN_WITNESS_CONTRAST = 2 * MIN_EDGE;
const MIN_ENTRY_ALIGNMENT = 0.35;
const MIN_EDGE_RECOVERY = 1 / 8;
const TRANSVERSE_SAMPLE_OFFSETS = [0, -0.75, 0.75];
const INWARD_AXES = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
const OPPOSITE_FACES = [[0, 1], [2, 3]] as const;

function sampleRgb(raster: Raster, { x, y }: Point, admits?: (x: number, y: number) => boolean): Rgb | null {
  const { data, width, height } = raster;
  const x0 = Math.floor(x), x1 = Math.ceil(x), y0 = Math.floor(y), y1 = Math.ceil(y);
  if (x0 < 0 || y0 < 0 || x1 >= width || y1 >= height) return null;
  const a = (y0 * width + x0) * 4, b = (y0 * width + x1) * 4;
  const c = (y1 * width + x0) * 4, d = (y1 * width + x1) * 4;
  if (data[a + 3] !== 255 || data[b + 3] !== 255 || data[c + 3] !== 255 || data[d + 3] !== 255) return null;
  if (admits && !(admits(x0, y0) && admits(x1, y0) && admits(x0, y1) && admits(x1, y1))) return null;
  const u = x - x0, v = y - y0;
  const channel = (i: number) =>
    (data[a + i]! * (1 - u) + data[b + i]! * u) * (1 - v)
    + (data[c + i]! * (1 - u) + data[d + i]! * u) * v;
  return [channel(0), channel(1), channel(2)];
}

function flanks(x: number, y: number, nx: number, ny: number): readonly [Point, Point] {
  return [
    { x: x - nx * FLANK_OFFSET, y: y - ny * FLANK_OFFSET },
    { x: x + nx * FLANK_OFFSET, y: y + ny * FLANK_OFFSET },
  ];
}

function edgeComponent(r: number, g: number, b: number, component: EdgeComponent): number {
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  if (component === 1) return (r - y) * 0.635;
  if (component === 2) return (b - y) * 0.539;
  return y;
}

function componentAt(raster: Raster, x: number, y: number, component: EdgeComponent): number {
  const i = (y * raster.width + x) * 4;
  return edgeComponent(raster.data[i]!, raster.data[i + 1]!, raster.data[i + 2]!, component);
}

function tangentStep(
  raster: Raster, flanks: readonly [Point, Point], tangent: Point, component: EdgeComponent,
  admits?: (x: number, y: number) => boolean,
): number | null {
  let step = 0;
  for (const { x, y } of flanks) {
    const head = sampleRgb(raster, { x: x + tangent.x, y: y + tangent.y }, admits);
    const tail = sampleRgb(raster, { x: x - tangent.x, y: y - tangent.y }, admits);
    if (!head || !tail) return null;
    step += edgeComponent(...head, component) - edgeComponent(...tail, component);
  }
  return step / 2;
}

/** Trace exterior gradients across the same resolved matte once for all competing drafts. */
export function traceBoundaryFlux(before: Raster, matte: ResolvedMatte): readonly FluxWitness[] {
  if (!matte.reliable) return [];
  const { width, height, data } = before;
  const { roi, alpha, band, admitsEdgeWrites } = matte;
  const coverage = (x: number, y: number) => sampleResolvedMatteBuffer(alpha, roi, x, y, width, height);
  const opaque = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height
    && data[(y * width + x) * 4 + 3] === 255;
  const exterior = (x: number, y: number) => coverage(x, y) === 0
    && (!admitsEdgeWrites || sampleResolvedMatteBuffer(band, roi, x, y, width, height) === 0);
  const clean = (x: number, y: number) => opaque(x, y) && exterior(x, y);
  const interior = (x: number, y: number) => coverage(x, y) >= 128 && opaque(x, y);
  const onRay = (x: number, y: number) => interior(Math.round(x), Math.round(y));
  const witnesses: FluxWitness[] = [];

  const scanFace = (x: number, y: number, face: number) => {
    const [dx, dy] = INWARD_AXES[face]!;
    // The closest centre is 1.5 px beyond the face. A farther sample can recover
    // an edge obscured by matte feathering, while each face contributes only once.
    for (let distance = 2; distance <= 5; distance++) {
      const ex = x - dx * distance, ey = y - dy * distance;
      if (!clean(ex, ey)) continue;
      if (!clean(ex - 1, ey) || !clean(ex + 1, ey) || !clean(ex, ey - 1) || !clean(ex, ey + 1)) continue;
      let component: EdgeComponent = 0;
      let localEdge = 0;
      for (const channel of [0, 1, 2] as const) {
        const localX = componentAt(before, ex + 1, ey, channel) - componentAt(before, ex - 1, ey, channel);
        const localY = componentAt(before, ex, ey + 1, channel) - componentAt(before, ex, ey - 1, channel);
        const contrast = Math.hypot(localX, localY);
        // Keep the luma direction when it is resolved, and admit chromatic edges when it is not.
        if (contrast > localEdge) { component = channel; localEdge = contrast; }
        if (channel === 0 && contrast >= MIN_EDGE) break;
      }
      if (localEdge < MIN_EDGE) continue;
      // A wider derivative resolves the direction of a one-pixel stair step on a slanted edge.
      let gx = 0, gy = 0, span = 0;
      for (let offset = -GRADIENT_RADIUS; offset <= GRADIENT_RADIUS; offset++) {
        if (!clean(ex - GRADIENT_RADIUS, ey + offset) || !clean(ex + GRADIENT_RADIUS, ey + offset)
          || !clean(ex + offset, ey - GRADIENT_RADIUS) || !clean(ex + offset, ey + GRADIENT_RADIUS)) continue;
        gx += componentAt(before, ex + GRADIENT_RADIUS, ey + offset, component) - componentAt(before, ex - GRADIENT_RADIUS, ey + offset, component);
        gy += componentAt(before, ex + offset, ey + GRADIENT_RADIUS, component) - componentAt(before, ex + offset, ey - GRADIENT_RADIUS, component);
        span++;
      }
      if (span < 3) continue;
      const weight = Math.hypot(gx, gy);
      if (weight < MIN_EDGE * span) continue;
      const nx = gx / weight, ny = gy / weight;
      const alignment = ny * dx - nx * dy;
      if (Math.abs(alignment) < MIN_ENTRY_ALIGNMENT) continue;
      const tx = alignment > 0 ? ny : -ny, ty = alignment > 0 ? -nx : nx;
      const [outsideLeft, outsideRight] = flanks(ex, ey, nx, ny);
      const left = sampleRgb(before, outsideLeft, exterior), right = sampleRgb(before, outsideRight, exterior);
      if (!left || !right) continue;

      let entry = 0.5;
      const reach = (distance + 0.5) / Math.abs(alignment);
      while (entry <= reach && !onRay(ex + tx * entry, ey + ty * entry)) entry += 0.5;
      if (entry > reach) continue;
      const depth = entry + TRACE_DEPTH;
      let step = entry + 0.5;
      while (step <= depth && onRay(ex + tx * step, ey + ty * step)) step += 0.5;
      if (step <= depth) continue;
      const inside = TRANSVERSE_SAMPLE_OFFSETS.map(offset =>
        flanks(ex + tx * depth + nx * offset, ey + ty * depth + ny * offset, nx, ny));
      if (!sampleRgb(before, inside[0]![0], interior) || !sampleRgb(before, inside[0]![1], interior)) continue;
      // Subpixel flank probes absorb the phase uncertainty from projecting a pixel-grid gradient.
      const valid = inside.filter(([a, b], i) => i === 0 || (sampleRgb(before, a, interior) && sampleRgb(before, b, interior)));
      const tangent = { x: tx * FLANK_OFFSET, y: ty * FLANK_OFFSET };
      const exteriorTangent = tangentStep(before, [outsideLeft, outsideRight], tangent, component, exterior);
      witnesses.push({ face, weight: weight / span, component, tangent, exteriorTangent, exterior: [left, right], interior: valid });
      return;
    }
  };

  const stride = Math.max(1, Math.ceil(Math.sqrt(roi.width * roi.height / MAX_SCAN_PIXELS)));
  const right = Math.min(width, roi.x + roi.width), bottom = Math.min(height, roi.y + roi.height);
  for (let y = Math.max(0, roi.y); y < bottom; y += stride) {
    for (let x = Math.max(0, roi.x); x < right; x += stride) {
      if (!interior(x, y)) continue;
      for (let face = 0; face < INWARD_AXES.length; face++) {
        const [dx, dy] = INWARD_AXES[face]!;
        for (let offset = 0; offset < stride; offset++) {
          const bx = x - dx * offset, by = y - dy * offset;
          if (!interior(bx, by)) break;
          if (interior(bx - dx, by - dy)) continue;
          scanFace(bx, by, face);
          break;
        }
      }
      if (witnesses.length >= MAX_WITNESSES) return witnesses;
    }
  }
  return witnesses;
}

function witnessError(after: Raster, witness: FluxWitness): number {
  const [outsideLeft, outsideRight] = witness.exterior;
  let best = 255;
  for (const pair of witness.interior) {
    const [insideLeft, insideRight] = pair;
    const left = sampleRgb(after, insideLeft), right = sampleRgb(after, insideRight);
    if (!left || !right) continue;
    let error = 0;
    for (let channel = 0; channel < 3; channel++) {
      const l = left[channel]! - outsideLeft[channel]!, r = right[channel]! - outsideRight[channel]!;
      error += (Math.abs(l) + Math.abs(r)) / 2 + Math.abs(r - l);
    }
    let chromaError = 0;
    for (const channel of [1, 2] as const) {
      const exterior = edgeComponent(...outsideRight, channel) - edgeComponent(...outsideLeft, channel);
      if (Math.abs(exterior) < MIN_EDGE) continue;
      const interior = edgeComponent(...right, channel) - edgeComponent(...left, channel);
      chromaError += Math.abs(interior - exterior) / 4;
    }
    let angleError = 0;
    if (witness.exteriorTangent !== null) {
      const { component, tangent } = witness;
      const step = tangentStep(after, pair, tangent, component);
      const normal = edgeComponent(...right, component) - edgeComponent(...left, component);
      const exteriorNormal = edgeComponent(...outsideRight, component) - edgeComponent(...outsideLeft, component);
      if (step !== null && Math.abs(exteriorNormal) >= MIN_EDGE && Math.hypot(normal, step) >= MIN_EDGE) {
        const dot = (step * witness.exteriorTangent + normal * exteriorNormal)
          / (Math.hypot(step, normal) * Math.hypot(witness.exteriorTangent, exteriorNormal));
        angleError = Math.abs(exteriorNormal) * (1 - Math.max(-1, Math.min(1, dot))) / 4;
      }
    }
    best = Math.min(best, error / 6 + chromaError + angleError);
  }
  return best;
}

export function measureBoundaryFlux(after: Raster, witnesses: readonly FluxWitness[], noiseFloor = 0) {
  const errors = witnesses.map(witness => witnessError(after, witness));
  const weight = witnesses.reduce((sum, witness) => sum + witness.weight, 0);
  const meanError = weight ? witnesses.reduce((sum, witness, i) => sum + witness.weight * errors[i]!, 0) / weight : 0;
  return { errors, meanError, penalty: witnesses.length < MIN_WITNESSES ? 0 : Math.min(1.5, Math.max(0, meanError - noiseFloor) / 22) * 0.55 };
}

export function boundaryFluxPenalty(after: Raster, witnesses: readonly FluxWitness[]): number {
  return measureBoundaryFlux(after, witnesses).penalty;
}

type FluxMeasurement = ReturnType<typeof measureBoundaryFlux>;

/** Require evidence on both sides of a repair before trusting boundary flux over the local score. */
export function corroboratesBoundaryFlux(
  witnesses: readonly FluxWitness[], baseline: FluxMeasurement, challenger: FluxMeasurement,
): boolean {
  if (witnesses.length < MIN_WITNESSES || challenger.meanError >= baseline.meanError) return false;
  const faces = INWARD_AXES.map(() => ({
    count: 0, support: 0, opposition: 0, weight: 0, recovery: 0, residual: 0, signal: 0,
  }));
  for (const [i, witness] of witnesses.entries()) {
    const [left, right] = witness.exterior;
    const contrast = left.reduce((sum, channel, c) => sum + Math.abs(channel - right[c]!), 0) / 3;
    // The gradient detector also responds to shallow shading. A visible flank step is stronger evidence.
    if (contrast < MIN_WITNESS_CONTRAST) continue;
    const face = faces[witness.face]!;
    face.weight += witness.weight;
    const reduction = baseline.errors[i]! - challenger.errors[i]!;
    face.recovery += witness.weight * reduction;
    face.residual += witness.weight * challenger.errors[i]!;
    face.signal += witness.weight * contrast;
    // A small difference at a strong edge is compatible with uncertainty in its projected position.
    if (reduction >= contrast * MIN_EDGE_RECOVERY && reduction >= baseline.errors[i]! / 4) {
      face.count++;
      face.support += witness.weight;
    } else if (-reduction >= contrast * MIN_EDGE_RECOVERY && -reduction >= challenger.errors[i]! / 4) {
      face.opposition += witness.weight;
    }
  }
  // The residual also has to fit the exterior step. A draft that shrinks a large break can still leave it visible.
  const supportsRepair = ({ count, support, opposition, weight, recovery, residual, signal }: (typeof faces)[number]) =>
    count >= MIN_FACE_WITNESSES && support >= weight / 3 && support >= 2 * opposition
    && recovery >= signal * MIN_EDGE_RECOVERY && 3 * residual <= signal;
  return OPPOSITE_FACES.some(([a, b]) => supportsRepair(faces[a]!) && supportsRepair(faces[b]!));
}
