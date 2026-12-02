import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { assertRgba } from '@/lib/marketplace/types';
import type { Raster } from './layerProgramTypes';
import type { PhotoPhysicsProfile } from './photoPhysicsProfile';
import { applyContourColour, collectContourSample, type ContourSample } from './seamContourColour';

// A positive screen pulls the correction toward zero away from the measured seam.
const SCREEN = 0.015;
const EXTERIOR_SCALE = 4;
const INTERIOR_SCALE = 6;
const QUANTIZATION_FLOOR = 2;
const MIN_SEAM_COVERAGE = 0.25;
const SMOOTH_EDGE = Math.exp(-1);
const STRONG_BOUNDARY_WEIGHT = 16;
const LINEAR = Float64Array.from({ length: 256 }, (_, byte) => srgbToLinearChannel(byte / 255));
const LINEAR_MIDPOINT = Float64Array.from({ length: 255 }, (_, byte) => srgbToLinearChannel((byte + 0.5) / 255));

function conductance(scale: number): Float32Array {
  return Float32Array.from({ length: 256 }, (_, step) => Math.exp(-((step / scale) ** 2)));
}

const EXTERIOR = conductance(EXTERIOR_SCALE);
const INTERIOR = conductance(INTERIOR_SCALE);

export interface ScreenedPoissonBlendResult {
  readonly raster: Raster;
  readonly boundarySamples: number;
  readonly corroboratedSamples: number;
  readonly drivenSamples: number;
  readonly stoppedBoundarySamples: number;
  readonly stoppedInteriorEdges: number;
  readonly contourSamples?: number;
  readonly contourInliers?: number;
  readonly contourRejected?: number;
  readonly contourApplied?: boolean;
}

export type SeamRefinement =
  | { readonly kind: 'strong-boundary' }
  | { readonly kind: 'contour-colour'; readonly foreground?: Raster };

interface Grid {
  readonly width: number;
  readonly height: number;
  readonly stride: number;
  readonly right: Float32Array;
  readonly down: Float32Array;
  readonly ground: Float32Array;
  readonly inverseDiagonal: Float32Array;
  readonly rhs: Float32Array;
  readonly correction: Float32Array;
  readonly cells: Uint32Array;
  redEnd: number;
  blackStart: number;
}

function createGrid(width: number, height: number): Grid {
  // The zero border leaves the same four reads at every site, including ROI edges.
  const stride = width + 2;
  const length = stride * (height + 2);
  return {
    width, height, stride,
    right: new Float32Array(length),
    down: new Float32Array(length),
    ground: new Float32Array(length),
    inverseDiagonal: new Float32Array(length),
    rhs: new Float32Array(length * 3),
    correction: new Float32Array(length * 3),
    cells: new Uint32Array(width * height),
    redEnd: 0,
    blackStart: width * height,
  };
}

function indexGrid(grid: Grid): void {
  const { width, height, stride, right, down, ground, inverseDiagonal, cells } = grid;
  for (let y = 1; y <= height; y++) {
    for (let x = 1; x <= width; x++) {
      const p = y * stride + x;
      if (!ground[p]) continue;
      inverseDiagonal[p] = 1 / (ground[p]! + right[p]! + right[p - 1]! + down[p]! + down[p - stride]!);
      if ((x + y) % 2 === 0) cells[grid.redEnd++] = p;
      else cells[--grid.blackStart] = p;
    }
  }
}

function rgbStep(data: Uint8Array, p: number, q: number): number {
  return Math.max(Math.abs(data[p]! - data[q]!), Math.abs(data[p + 1]! - data[q + 1]!),
    Math.abs(data[p + 2]! - data[q + 2]!));
}

interface Boundary {
  readonly draft: Raster;
  readonly mask: Uint8Array;
  readonly noise: number;
  readonly pixelScale: number;
  readonly refinement?: SeamRefinement;
  readonly contour: ContourSample[];
  boundarySamples: number;
  corroboratedSamples: number;
  stoppedBoundarySamples: number;
  stoppedInteriorEdges: number;
  drivenDirections: number;
}

function referenceStep(step: number, pixelScale: number): number {
  // Scale measured slopes to the reference grid without magnifying byte noise
  // or making an observed hard edge more permeable.
  return Math.min(255, Math.round(Math.max(step, pixelScale * (step - 1))));
}

function exteriorOffset({ draft, mask }: Boundary, x: number, y: number): number {
  if (x < 0 || y < 0 || x >= draft.width || y >= draft.height) return -1;
  const p = y * draft.width + x;
  return !mask[p] && draft.data[4 * p + 3] === 255 ? p * 4 : -1;
}

function sameStep(
  boundary: Boundary, p: number, q: number, x: number, y: number,
  dx: number, dy: number, tangent: number, tolerance: number,
): boolean {
  const { draft: { width, height, data }, mask } = boundary;
  const tx = dy * tangent;
  const ty = dx * tangent;
  const px = x + tx;
  const py = y + ty;
  if (px < 0 || py < 0 || px >= width || py >= height) return false;
  const neighbour = py * width + px;
  const exterior = exteriorOffset(boundary, px + dx, py + dy);
  if (!mask[neighbour] || data[neighbour * 4 + 3] !== 255 || exterior < 0
    || rgbStep(data, q, exterior) > EXTERIOR_SCALE) return false;
  for (let channel = 0; channel < 3; channel++) {
    const step = data[q + channel]! - data[p + channel]!;
    const adjacentStep = data[exterior + channel]! - data[4 * neighbour + channel]!;
    if (Math.min(Math.abs(step), Math.abs(adjacentStep)) > tolerance && step * adjacentStep > 0) return true;
  }
  return false;
}

function addBoundary(boundary: Boundary, grid: Grid, site: number, x: number, y: number, dx: number, dy: number): void {
  const q = exteriorOffset(boundary, x + dx, y + dy);
  if (q < 0) return;
  const next = exteriorOffset(boundary, x + 2 * dx, y + 2 * dy);
  if (next < 0) return;
  const { draft: { data, width } } = boundary;
  const p = 4 * (y * width + x);
  let gradient = rgbStep(data, q, next);
  const before = exteriorOffset(boundary, x + dx - dy, y + dy - dx);
  const after = exteriorOffset(boundary, x + dx + dy, y + dy + dx);
  if (before >= 0) gradient = Math.max(gradient, rgbStep(data, q, before));
  if (after >= 0) gradient = Math.max(gradient, rgbStep(data, q, after));
  const edgeWeight = EXTERIOR[referenceStep(gradient, boundary.pixelScale)]!;
  // The exterior anchor is half a reference pixel across the seam. Account
  // for the distance from there to the centre of the first solve-grid pixel.
  const weight = 2 * edgeWeight / (boundary.pixelScale + 1);
  boundary.boundarySamples++;
  if (edgeWeight < SMOOTH_EDGE) boundary.stoppedBoundarySamples++;
  // The exterior term is w_b · (δ - expectedOffset), so even a zero-offset
  // anchor contributes to the diagonal.
  grid.ground[site]! += weight;
  if (edgeWeight >= SMOOTH_EDGE && boundary.refinement?.kind === 'contour-colour') {
    collectContourSample(boundary.contour, boundary.draft, boundary.mask, boundary.refinement.foreground,
      x, y, dx, dy, p, q, next, gradient);
  }
  const tolerance = boundary.noise + gradient;
  if (edgeWeight < SMOOTH_EDGE || rgbStep(data, p, q) <= tolerance
    || !(sameStep(boundary, p, q, x, y, dx, dy, -1, tolerance)
      || sameStep(boundary, p, q, x, y, dx, dy, 1, tolerance))) return;
  boundary.corroboratedSamples++;
  boundary.drivenDirections |= dx < 0 ? 1 : dx > 0 ? 2 : dy < 0 ? 4 : 8;
  const anchor = boundary.refinement?.kind === 'strong-boundary' ? STRONG_BOUNDARY_WEIGHT * weight : weight;
  if (anchor !== weight) grid.ground[site]! += anchor - weight;
  for (let channel = 0; channel < 3; channel++) {
    // Extrapolate the measured exterior slope one pixel to the interior site.
    const expected = 2 * LINEAR[data[q + channel]!]! - LINEAR[data[next + channel]!]!;
    grid.rhs[3 * site + channel]! += anchor * (expected - LINEAR[data[p + channel]!]!);
  }
}

function setUp(boundary: Boundary): Grid {
  const { draft: { width, height, data }, mask } = boundary;
  const grid = createGrid(width, height);
  const { stride, ground, right, down } = grid;
  const screen = SCREEN / boundary.pixelScale ** 2;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const pixel = y * width + x;
      const p = 4 * pixel;
      if (!mask[pixel] || data[p + 3] !== 255) continue;
      const site = (y + 1) * stride + x + 1;
      ground[site] = screen;
      if (x + 1 < width && mask[pixel + 1] && data[p + 7] === 255) {
        const step = referenceStep(rgbStep(data, p, p + 4), boundary.pixelScale);
        right[site] = INTERIOR[step]!;
        if (step > INTERIOR_SCALE) boundary.stoppedInteriorEdges++;
      }
      if (y + 1 < height && mask[pixel + width] && data[p + 4 * width + 3] === 255) {
        const step = referenceStep(rgbStep(data, p, p + width * 4), boundary.pixelScale);
        down[site] = INTERIOR[step]!;
        if (step > INTERIOR_SCALE) boundary.stoppedInteriorEdges++;
      }
      if (x > 0 && !mask[pixel - 1]) addBoundary(boundary, grid, site, x, y, -1, 0);
      if (x + 1 < width && !mask[pixel + 1]) addBoundary(boundary, grid, site, x, y, 1, 0);
      if (y > 0 && !mask[pixel - width]) addBoundary(boundary, grid, site, x, y, 0, -1);
      if (y + 1 < height && !mask[pixel + width]) addBoundary(boundary, grid, site, x, y, 0, 1);
    }
  }
  return grid;
}

function extendHarmonizeScreen(grid: Grid, screen: number, pixelScale: number): boolean {
  const { width, height, stride, ground } = grid;
  let left = width, right = -1, top = height, bottom = -1;
  for (let y = 1; y <= height; y++) for (let x = 1; x <= width; x++) {
    if (!ground[y * stride + x]) continue;
    left = Math.min(left, x); right = Math.max(right, x);
    top = Math.min(top, y); bottom = y;
  }
  // Only a wide harmonization needs the correction to reach beyond the
  // ordinary seam collar. Keep the decay length comparable to its short axis.
  const span = Math.min(right - left + 1, bottom - top + 1);
  if (span < 48 * pixelScale) return false;
  const wideScreen = (0.7 / span) ** 2;
  const reduction = Math.fround(screen) - wideScreen;
  for (let i = 0; i < ground.length; i++) if (ground[i]) ground[i]! -= reduction;
  return true;
}

function coarsen(fine: Grid, rediscretize: boolean): Grid {
  const coarse = createGrid(Math.ceil(fine.width / 2), Math.ceil(fine.height / 2));
  // Leave broken blocks on the finer grid. Sharing a coarse correction across
  // a hole or hardware edge would bypass the fine-grid conductance.
  for (let y = 0; y < fine.height; y += 2) {
    for (let x = 0; x < fine.width; x += 2) {
      const p = (y + 1) * fine.stride + x + 1;
      const q = ((y >> 1) + 1) * coarse.stride + (x >> 1) + 1;
      const lower = p + fine.stride;
      const a = fine.ground[p]!, b = fine.ground[p + 1]!, c = fine.ground[lower]!, d = fine.ground[lower + 1]!;
      const sites = Number(a > 0) + Number(b > 0) + Number(c > 0) + Number(d > 0);
      const links = Number(fine.right[p]! >= SMOOTH_EDGE) + Number(fine.right[lower]! >= SMOOTH_EDGE)
        + Number(fine.down[p]! >= SMOOTH_EDGE) + Number(fine.down[p + 1]! >= SMOOTH_EDGE);
      if (links >= sites - 1) coarse.ground[q] = a + b + c + d;
    }
  }
  for (let y = 0; y < fine.height; y += 2) {
    for (let x = 0; x < fine.width; x += 2) {
      const p = (y + 1) * fine.stride + x + 1;
      const q = ((y >> 1) + 1) * coarse.stride + (x >> 1) + 1;
      const lower = p + fine.stride;
      // For a long-range solve, coarse sites are twice as far apart. The
      // restricted residual already sums the integrated fine-grid flux.
      const divisor = rediscretize ? 2 : 1;
      const right = (fine.right[p + 1]! + fine.right[lower + 1]!) / divisor;
      const down = (fine.down[lower]! + fine.down[lower + 1]!) / divisor;
      if (right) connectCoarse(coarse, q, q + 1, coarse.right, right);
      if (down) connectCoarse(coarse, q, q + coarse.stride, coarse.down, down);
    }
  }
  indexGrid(coarse);
  return coarse;
}

function connectCoarse(grid: Grid, p: number, q: number, edges: Float32Array, weight: number): void {
  const from = grid.ground[p] !== 0;
  const to = grid.ground[q] !== 0;
  if (from && to) edges[p]! += weight;
  else if (from) grid.ground[p]! += weight;
  else if (to) grid.ground[q]! += weight;
}

function relax(grid: Grid, sweeps: number): void {
  const { stride, right, down, rhs, correction, inverseDiagonal, cells, redEnd, blackStart } = grid;
  const row = stride * 3;
  for (let sweep = 0; sweep < sweeps; sweep++) {
    for (let colour = 0; colour < 2; colour++) {
      const start = colour === 0 ? 0 : blackStart;
      const end = colour === 0 ? redEnd : cells.length;
      for (let k = start; k < end; k++) {
        const p = cells[k]!;
        const i = 3 * p;
        const left = right[p - 1]!, east = right[p]!, up = down[p - stride]!, south = down[p]!;
        const inv = inverseDiagonal[p]!;
        // The RGB stencil reuses the same weights without a channel loop in the smoother.
        const north = i - row, below = i + row;
        const red = inv * (rhs[i]! + left * correction[i - 3]! + east * correction[i + 3]!
          + up * correction[north]! + south * correction[below]!);
        const green = inv * (rhs[i + 1]! + left * correction[i - 2]! + east * correction[i + 4]!
          + up * correction[north + 1]! + south * correction[below + 1]!);
        const blue = inv * (rhs[i + 2]! + left * correction[i - 1]! + east * correction[i + 5]!
          + up * correction[north + 2]! + south * correction[below + 2]!);
        correction[i]! += 1.35 * (red - correction[i]!);
        correction[i + 1]! += 1.35 * (green - correction[i + 1]!);
        correction[i + 2]! += 1.35 * (blue - correction[i + 2]!);
      }
    }
  }
}

function restrictResidual(fine: Grid, coarse: Grid): void {
  const { width, height, stride, right, down, rhs, correction, inverseDiagonal } = fine;
  const row = stride * 3;
  coarse.rhs.fill(0);
  coarse.correction.fill(0);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = (y + 1) * stride + x + 1;
      if (!inverseDiagonal[p]) continue;
      const q = ((y >> 1) + 1) * coarse.stride + (x >> 1) + 1;
      if (!coarse.inverseDiagonal[q]) continue;
      const left = right[p - 1]!, east = right[p]!, up = down[p - stride]!, south = down[p]!;
      const inverse = inverseDiagonal[p]!;
      for (let channel = 0; channel < 3; channel++) {
        const i = p * 3 + channel;
        coarse.rhs[q * 3 + channel]! += rhs[i]! - correction[i]! / inverse
          + left * correction[i - 3]! + east * correction[i + 3]!
          + up * correction[i - row]! + south * correction[i + row]!;
      }
    }
  }
}

function prolong(fine: Grid, coarse: Grid): void {
  for (let y = 0; y < fine.height; y++) {
    for (let x = 0; x < fine.width; x++) {
      const p = (y + 1) * fine.stride + x + 1;
      if (!fine.inverseDiagonal[p]) continue;
      const q = ((y >> 1) + 1) * coarse.stride + (x >> 1) + 1;
      if (!coarse.inverseDiagonal[q]) continue;
      for (let channel = 0; channel < 3; channel++) {
        fine.correction[3 * p + channel]! += coarse.correction[3 * q + channel]!;
      }
    }
  }
}

function cycle(levels: readonly Grid[], level: number): void {
  const fine = levels[level]!;
  const coarse = levels[level + 1];
  if (!coarse) {
    relax(fine, 12);
    return;
  }
  relax(fine, 1);
  restrictResidual(fine, coarse);
  cycle(levels, level + 1);
  prolong(fine, coarse);
  relax(fine, 2);
}

function applyCorrection(draft: Raster, grid: Grid): Raster {
  const { data, width, height } = draft;
  let result: Uint8Array | undefined;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const site = (y + 1) * grid.stride + x + 1;
      if (!grid.inverseDiagonal[site]) continue;
      const p = 4 * (y * width + x);
      for (let channel = 0; channel < 3; channel++) {
        const byte = data[p + channel]!;
        const linear = LINEAR[byte]! + grid.correction[3 * site + channel]!;
        if ((byte === 0 || linear >= LINEAR_MIDPOINT[byte - 1]!)
          && (byte === 255 || linear < LINEAR_MIDPOINT[byte]!)) continue;
        result ??= new Uint8Array(data);
        result[p + channel] = Math.round(255 * linearToSrgbChannel(Math.min(1, Math.max(0, linear))));
      }
    }
  }
  return result ? { ...draft, data: result } : draft;
}

/**
 * Correct a composited draft inside a binary write scope with an unmasked
 * context collar. Both sides of a measured seam must be opaque. When solving
 * the same seam on two grids, pass each grid's pixels per reference pixel.
 */
export function screenedPoissonBlend(
  draft: Raster,
  authorizedWriteMask: Uint8Array,
  physics?: Pick<PhotoPhysicsProfile, 'sigmaFlat'>,
  refinement?: SeamRefinement,
  referencePixelScale?: number,
): ScreenedPoissonBlendResult {
  assertRgba(draft, 'Seam draft');
  if (authorizedWriteMask.length !== draft.width * draft.height) {
    throw new RangeError('Seam mask must have one byte per draft pixel.');
  }
  const sigma = physics?.sigmaFlat ?? 0;
  const pixelScale = referencePixelScale ?? 1;
  if (!Number.isFinite(sigma) || sigma < 0) throw new RangeError('Seam noise estimate must be finite and nonnegative.');
  if (!Number.isFinite(pixelScale) || pixelScale <= 0) throw new RangeError('Seam pixel scale must be positive and finite.');
  const foreground = refinement?.kind === 'contour-colour' ? refinement.foreground : undefined;
  if (foreground) {
    assertRgba(foreground, 'Seam foreground');
    if (foreground.width !== draft.width || foreground.height !== draft.height) {
      throw new RangeError('Seam foreground must use the draft grid.');
    }
  }
  const boundary: Boundary = {
    draft, mask: authorizedWriteMask, noise: Math.max(QUANTIZATION_FLOOR, 3 * sigma),
    refinement, pixelScale, contour: [],
    boundarySamples: 0, corroboratedSamples: 0, stoppedBoundarySamples: 0, stoppedInteriorEdges: 0, drivenDirections: 0,
  };
  const grid = setUp(boundary);
  const { boundarySamples, corroboratedSamples, stoppedBoundarySamples, stoppedInteriorEdges } = boundary;
  // A few locally consistent steps also occur where an ordinary mask crosses
  // real hardware. Require evidence along a substantial part of the contour.
  const drivenSamples = corroboratedSamples >= MIN_SEAM_COVERAGE * boundarySamples ? corroboratedSamples : 0;
  const counts = { boundarySamples, corroboratedSamples, drivenSamples, stoppedBoundarySamples, stoppedInteriorEdges };
  let raster = draft;
  const contour = refinement?.kind === 'contour-colour'
    ? applyContourColour(draft, authorizedWriteMask, foreground, boundary.contour, Boolean(drivenSamples))
    : undefined;
  if (contour?.raster) return { ...counts, ...contour, raster: contour.raster };
  if (drivenSamples) {
    // A solitary contour can be the edge of a real object. Extend a correction
    // only when the paste is known or independent sides support the seam.
    const independentSides = (boundary.drivenDirections & (boundary.drivenDirections - 1)) !== 0;
    const wide = refinement?.kind === 'contour-colour' && (foreground || independentSides)
      && extendHarmonizeScreen(grid, SCREEN / pixelScale ** 2, pixelScale);
    indexGrid(grid);
    const levels = [grid];
    const longRange = wide || referencePixelScale !== undefined;
    while (levels.at(-1)!.width > 4 || levels.at(-1)!.height > 4) levels.push(coarsen(levels.at(-1)!, longRange));
    const cycles = longRange ? 20 : 2;
    for (let iteration = 0; iteration < cycles; iteration++) cycle(levels, 0);
    raster = applyCorrection(draft, grid);
  }
  return { ...counts, ...contour, raster };
}
