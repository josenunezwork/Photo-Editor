/**
 * Offline synthetic evaluation comparing MI-GAN against the editor's classical on-device
 * inpainting drafts (Smooth Fill, device donor/exemplar fill, and PatchMatch)
 * on four deterministic synthetic hole scenes:
 *   1. structured-stripes
 *   2. tiled-texture
 *   3. gradient-with-edge
 *   4. noise
 *
 * Scores every draft with the removal bank's existing `scoreTruth` metric plus hole PSNR,
 * hole SSIM, raw boundary edge-seam MAE, and symmetric boundary seam error.
 * Synthetic pixels only: never opens photo or held-out paths, never makes network calls.
 *
 * Usage:
 *   npx vite-node scripts/bench/miganEval.ts --python <venv-python> --weights <models-dir> [--device mps|cpu]
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';
import type { PixelRect, Raster, ResolvedMatte, RgbCrop } from '@/lib/automation/generalImage/layerProgramTypes';
import { computeRing, DEFAULT_MATTE_BAND_PX } from '@/lib/automation/generalImage/matteExpr';
import { computePhotoPhysicsProfile } from '@/lib/automation/generalImage/photoPhysicsProfile';
import { measureSymmetricBoundarySeam } from '@/lib/automation/generalImage/sources/generatedDraftSelection';
import { runDeviceDonorInpaint } from '@/lib/automation/generalImage/sources/inpaintSource';
import { clampCropToMatte } from '@/lib/automation/generalImage/sources/types';
import { fillSmooth } from '@/lib/fill/smoothFill';
import { FILL_HOLE, FILL_KNOWN } from '@/lib/fill/textureFill';
import { inpaint as patchMatchInpaint, mulberry32 } from '@/lib/patchMatch';
import { composeFill, startInpaintWorker, type Inpainter } from '../engine-eval/localGenBake';
import { scoreTruth, type TruthScore } from '../engine-eval/oracleBudgetMetrics';
import { isEntryModule } from '../lib/isEntryModule';

const FORBIDDEN_PATH = /holdout|heldout|held[-_]out|tests[/\\]fixtures[/\\]photos/i;

export type SyntheticSceneKind =
  | 'structured-stripes'
  | 'tiled-texture'
  | 'gradient-with-edge'
  | 'noise';

export const SYNTHETIC_SCENES: readonly SyntheticSceneKind[] = Object.freeze([
  'structured-stripes',
  'tiled-texture',
  'gradient-with-edge',
  'noise',
]);

export type EvalMethod = 'harmonic' | 'exemplar' | 'patchmatch' | 'migan';

export interface SyntheticHoleScene {
  readonly kind: SyntheticSceneKind;
  readonly width: number;
  readonly height: number;
  readonly holeBox: PixelRect;
  readonly clean: Raster;
  readonly marked: Raster;
  /** Full-frame binary hole mask (255 inside hole, 0 outside). */
  readonly mask: Uint8Array;
  readonly ink: Raster;
  readonly shadow: Raster;
  readonly matte: ResolvedMatte;
  readonly roi: PixelRect;
}

export interface MiganEvalRow {
  readonly scene: SyntheticSceneKind;
  readonly method: EvalMethod;
  readonly truthLoss: number;
  readonly truthGhost: number;
  readonly psnrDb: number;
  readonly ssim: number;
  readonly edgeSeamMae: number;
  readonly symBoundarySeam: number;
  readonly outsideChanged: number;
  readonly elapsedMs: number;
}

export interface MiganEvalSummaryRow {
  readonly method: EvalMethod;
  readonly scenes: number;
  readonly meanTruthLoss: number;
  readonly meanTruthGhost: number;
  readonly meanPsnrDb: number;
  readonly meanSsim: number;
  readonly meanEdgeSeamMae: number;
  readonly meanSymBoundarySeam: number;
  readonly meanElapsedMs: number;
}

export interface MiganEvalReport {
  readonly width: number;
  readonly height: number;
  readonly holeSize: number;
  readonly rows: readonly MiganEvalRow[];
  readonly summary: readonly MiganEvalSummaryRow[];
}

export interface RunMiganEvalOptions {
  readonly width?: number;
  readonly height?: number;
  readonly holeSize?: number;
  readonly scenes?: readonly SyntheticSceneKind[];
  readonly migan?: Inpainter | null;
}

/** Refuses any held-out or fixture-photo path so the script stays strictly on synthetic data. */
export function assertSafeEvalPath(rawPath: string): string {
  const resolved = resolve(rawPath);
  if (FORBIDDEN_PATH.test(rawPath) || FORBIDDEN_PATH.test(resolved)) {
    throw new Error(`Refused forbidden path: ${rawPath}`);
  }
  return resolved;
}

function clampByte(value: number): number {
  return value <= 0 ? 0 : value >= 255 ? 255 : Math.round(value);
}

function buildMaskRaster(mask: Uint8Array, width: number, height: number): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < mask.length; i += 1) {
    const v = mask[i]! ? 255 : 0;
    const o = i * 4;
    data[o] = v;
    data[o + 1] = v;
    data[o + 2] = v;
    data[o + 3] = 255;
  }
  return { width, height, data };
}

function renderCleanScene(kind: SyntheticSceneKind, width: number, height: number): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  const rand = mulberry32(kind === 'noise' ? 0x51a7c3 : 0x13579b);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const o = (y * width + x) * 4;
      let r = 128;
      let g = 128;
      let b = 128;

      if (kind === 'structured-stripes') {
        // Oblique crisp alternating stripes with gentle cross-frame shading.
        const coord = x * 0.8 + y * 0.6;
        const phase = ((coord % 20) + 20) % 20;
        const shade = (x / Math.max(1, width - 1) - 0.5) * 26 + (y / Math.max(1, height - 1) - 0.5) * 16;
        const lightBand = phase < 10;
        r = (lightBand ? 214 : 58) + shade;
        g = (lightBand ? 202 : 76) + shade;
        b = (lightBand ? 182 : 108) + shade;
      } else if (kind === 'tiled-texture') {
        // Periodic staggered brick/tile grid with mortar seams and per-tile bevel tone.
        const tileW = 28;
        const tileH = 18;
        const rowIdx = Math.floor(y / tileH);
        const sx = (x + (rowIdx % 2) * (tileW >> 1)) % tileW;
        const sy = y % tileH;
        const colIdx = Math.floor((x + (rowIdx % 2) * (tileW >> 1)) / tileW);
        const mortar = sx < 2 || sy < 2;
        if (mortar) {
          r = 72;
          g = 70;
          b = 66;
        } else {
          const tileHash = ((rowIdx * 37 + colIdx * 17) & 7) - 3.5;
          const bevel = (sx / tileW - 0.5) * 18 + (sy / tileH - 0.5) * 14;
          r = 166 + tileHash * 4 + bevel;
          g = 124 + tileHash * 3 + bevel * 0.8;
          b = 98 + tileHash * 2 + bevel * 0.6;
        }
      } else if (kind === 'gradient-with-edge') {
        // Smooth illumination gradient split by a high-contrast diagonal edge through the hole.
        const edge = (x - width * 0.5) * 0.72 - (y - height * 0.5) * 0.69;
        const tX = x / Math.max(1, width - 1);
        const tY = y / Math.max(1, height - 1);
        if (edge >= 0) {
          r = 184 + tX * 42 - tY * 18;
          g = 196 + tX * 32 - tY * 14;
          b = 212 + tX * 22 - tY * 10;
        } else {
          r = 78 + tX * 28 + tY * 22;
          g = 58 + tX * 20 + tY * 18;
          b = 46 + tX * 14 + tY * 14;
        }
      } else {
        // Pseudo-Gaussian grain over a soft warm-neutral ramp.
        const g1 = (rand() + rand() + rand() - 1.5) * 32;
        const g2 = (rand() + rand() + rand() - 1.5) * 28;
        const g3 = (rand() + rand() + rand() - 1.5) * 26;
        const base = 132 + (x / Math.max(1, width - 1) - 0.5) * 28 + (y / Math.max(1, height - 1) - 0.5) * 20;
        r = base + 8 + g1;
        g = base + g2;
        b = base - 10 + g3;
      }

      data[o] = clampByte(r);
      data[o + 1] = clampByte(g);
      data[o + 2] = clampByte(b);
      data[o + 3] = 255;
    }
  }
  return data;
}

/** Generates one deterministic synthetic hole scene with a high-contrast planted mark inside the hole. */
export function createSyntheticHoleScene(
  kind: SyntheticSceneKind,
  options: { readonly width?: number; readonly height?: number; readonly holeSize?: number } = {},
): SyntheticHoleScene {
  const width = options.width ?? 256;
  const height = options.height ?? 256;
  const holeSize = Math.min(options.holeSize ?? 64, Math.min(width, height) - 32);
  if (width < 64 || height < 64 || holeSize < 8) {
    throw new RangeError('Synthetic scene dimensions must be >= 64 and holeSize >= 8.');
  }

  const cleanData = renderCleanScene(kind, width, height);
  const markedData = cleanData.slice();
  const mask = new Uint8Array(width * height);
  const hx = Math.floor((width - holeSize) / 2);
  const hy = Math.floor((height - holeSize) / 2);
  const holeBox: PixelRect = { x: hx, y: hy, width: holeSize, height: holeSize };

  for (let y = hy; y < hy + holeSize; y += 1) {
    for (let x = hx; x < hx + holeSize; x += 1) {
      const i = y * width + x;
      mask[i] = 255;
      const o = i * 4;
      // Distinct opaque red/magenta planted mark that guarantees measurable contrast against every background.
      markedData[o] = 228;
      markedData[o + 1] = 24;
      markedData[o + 2] = 74;
      markedData[o + 3] = 255;
    }
  }

  const roi: PixelRect = { x: 0, y: 0, width, height };
  const band = computeRing(mask, width, height, DEFAULT_MATTE_BAND_PX);
  const matte: ResolvedMatte = {
    roi,
    alpha: mask,
    band,
    reliable: true,
  };

  return {
    kind,
    width,
    height,
    holeBox,
    clean: { width, height, data: cleanData },
    marked: { width, height, data: markedData },
    mask,
    ink: buildMaskRaster(mask, width, height),
    shadow: buildMaskRaster(new Uint8Array(width * height), width, height),
    matte,
    roi,
  };
}

/** PSNR (dB) computed strictly over RGB pixels inside `mask > 0`. */
export function measureHolePsnr(clean: Raster, result: Raster, mask: Uint8Array): number {
  let sqErr = 0;
  let count = 0;
  for (let i = 0; i < mask.length; i += 1) {
    if (!mask[i]) continue;
    const o = i * 4;
    const dr = result.data[o]! - clean.data[o]!;
    const dg = result.data[o + 1]! - clean.data[o + 1]!;
    const db = result.data[o + 2]! - clean.data[o + 2]!;
    sqErr += dr * dr + dg * dg + db * db;
    count += 1;
  }
  if (count === 0) throw new Error('Expected a non-empty hole mask for PSNR.');
  const mse = sqErr / (3 * count);
  if (mse <= 0) return Infinity;
  return 10 * Math.log10((255 * 255) / mse);
}

/**
 * Local 7x7 luminance SSIM (Wang et al. 2004, C1=(0.01*255)^2, C2=(0.03*255)^2) averaged across
 * every pixel inside `mask > 0`, capturing structural stripe/edge alignment inside the hole.
 */
export function measureHoleSsim(clean: Raster, result: Raster, mask: Uint8Array): number {
  const { width, height } = clean;
  const n = width * height;
  const lumaClean = new Float64Array(n);
  const lumaResult = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const o = i * 4;
    lumaClean[i] = 0.2126 * clean.data[o]! + 0.7152 * clean.data[o + 1]! + 0.0722 * clean.data[o + 2]!;
    lumaResult[i] = 0.2126 * result.data[o]! + 0.7152 * result.data[o + 1]! + 0.0722 * result.data[o + 2]!;
  }

  const c1 = (0.01 * 255) ** 2;
  const c2 = (0.03 * 255) ** 2;
  const radius = 3;
  let ssimSum = 0;
  let count = 0;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!mask[y * width + x]) continue;
      let sumX = 0;
      let sumY = 0;
      let sumXX = 0;
      let sumYY = 0;
      let sumXY = 0;
      let winCount = 0;
      const y0 = Math.max(0, y - radius);
      const y1 = Math.min(height - 1, y + radius);
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width - 1, x + radius);
      for (let wy = y0; wy <= y1; wy += 1) {
        const row = wy * width;
        for (let wx = x0; wx <= x1; wx += 1) {
          const a = lumaClean[row + wx]!;
          const b = lumaResult[row + wx]!;
          sumX += a;
          sumY += b;
          sumXX += a * a;
          sumYY += b * b;
          sumXY += a * b;
          winCount += 1;
        }
      }
      const muX = sumX / winCount;
      const muY = sumY / winCount;
      const varX = Math.max(0, sumXX / winCount - muX * muX);
      const varY = Math.max(0, sumYY / winCount - muY * muY);
      const covXY = sumXY / winCount - muX * muY;
      const num = (2 * muX * muY + c1) * (2 * covXY + c2);
      const den = (muX * muX + muY * muY + c1) * (varX + varY + c2);
      ssimSum += num / den;
      count += 1;
    }
  }
  if (count === 0) throw new Error('Expected a non-empty hole mask for SSIM.');
  return ssimSum / count;
}

/**
 * Raw edge-seam MAE (sRGB levels) across every 4-connected pixel pair straddling the hole boundary.
 * Lower values mean a cleaner visual transition at the mask perimeter.
 */
export function measureEdgeSeamError(result: Raster, mask: Uint8Array): number {
  const { width, height, data } = result;
  let sum = 0;
  let pairs = 0;
  const check = (a: number, b: number) => {
    if (Boolean(mask[a]) === Boolean(mask[b])) return;
    const oa = a * 4;
    const ob = b * 4;
    sum += (
      Math.abs(data[oa]! - data[ob]!)
      + Math.abs(data[oa + 1]! - data[ob + 1]!)
      + Math.abs(data[oa + 2]! - data[ob + 2]!)
    ) / 3;
    pairs += 1;
  };
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const i = row + x;
      if (x + 1 < width) check(i, i + 1);
      if (y + 1 < height) check(i, i + width);
    }
  }
  return pairs > 0 ? sum / pairs : 0;
}

/** Smooth Fill's draft (`fillSmooth`): a harmonic surface with the surround's grain. */
export function runHarmonicDraft(scene: SyntheticHoleScene): Raster {
  const solved = fillSmooth({ width: scene.width, height: scene.height, data: new Uint8ClampedArray(scene.marked.data) }, scene.mask.map((v) => (v ? FILL_HOLE : FILL_KNOWN)), { seed: 1 });
  if (!solved) throw new Error('Smooth Fill found no known pixel beside the hole');
  const rawCrop: RgbCrop = {
    width: scene.width,
    height: scene.height,
    roi: scene.roi,
    data: new Uint8Array(solved),
  };
  const clamped = clampCropToMatte(
    { width: scene.width, height: scene.height, roi: scene.roi, data: scene.marked.data },
    rawCrop,
    scene.mask,
    { fullReplace: true },
  );
  return { width: clamped.width, height: clamped.height, data: clamped.data };
}

/** Device donor / exemplar fill draft (`runDeviceDonorInpaint` from `inpaintSource.ts`). */
export function runExemplarDraft(scene: SyntheticHoleScene): Raster {
  const baseCrop: RgbCrop = {
    width: scene.width,
    height: scene.height,
    roi: scene.roi,
    data: scene.marked.data,
  };
  const produced = runDeviceDonorInpaint(baseCrop, scene.mask, scene.matte.band, scene.marked);
  const clamped = clampCropToMatte(baseCrop, produced, scene.mask, { fullReplace: true });
  return { width: clamped.width, height: clamped.height, data: clamped.data };
}

/** PatchMatch content-aware fill draft (`inpaint` from `@/lib/patchMatch`). */
export function runPatchMatchDraft(scene: SyntheticHoleScene): Raster {
  const filled = patchMatchInpaint(
    { width: scene.width, height: scene.height, data: new Uint8ClampedArray(scene.marked.data) },
    scene.mask,
    { patchSize: 7, iterations: 6, seed: 1 },
  );
  const clamped = clampCropToMatte(
    { width: scene.width, height: scene.height, roi: scene.roi, data: scene.marked.data },
    { width: scene.width, height: scene.height, roi: scene.roi, data: new Uint8Array(filled.data) },
    scene.mask,
    { fullReplace: true },
  );
  return { width: clamped.width, height: clamped.height, data: clamped.data };
}

/** Scores one filled draft against the synthetic scene truth and seam metrics. */
export function evaluateInpaintDraft(
  scene: SyntheticHoleScene,
  method: EvalMethod,
  result: Raster,
  elapsedMs: number,
): MiganEvalRow {
  const truth: TruthScore = scoreTruth(scene.clean, scene.marked, result, scene.ink, scene.shadow, scene.roi);
  const psnrDb = measureHolePsnr(scene.clean, result, scene.mask);
  const ssim = measureHoleSsim(scene.clean, result, scene.mask);
  const edgeSeamMae = measureEdgeSeamError(result, scene.mask);
  const physics = computePhotoPhysicsProfile(scene.clean);
  const symBoundarySeam = measureSymmetricBoundarySeam(result, scene.matte, physics.sigmaFlat ?? 1);
  return {
    scene: scene.kind,
    method,
    truthLoss: truth.loss,
    truthGhost: truth.ghost,
    psnrDb,
    ssim,
    edgeSeamMae,
    symBoundarySeam,
    outsideChanged: truth.outsideChanged,
    elapsedMs,
  };
}

function meanOf(values: readonly number[]): number {
  if (values.length === 0) return NaN;
  const finite = values.map(v => (Number.isFinite(v) ? v : 99));
  return finite.reduce((a, b) => a + b, 0) / finite.length;
}

/** Runs all synthetic scenes across harmonic, exemplar, PatchMatch, and (when supplied) MI-GAN. */
export async function runMiganEvalSuite(options: RunMiganEvalOptions = {}): Promise<MiganEvalReport> {
  const width = options.width ?? 256;
  const height = options.height ?? 256;
  const holeSize = options.holeSize ?? 64;
  const scenes = options.scenes ?? SYNTHETIC_SCENES;
  const rows: MiganEvalRow[] = [];

  for (const kind of scenes) {
    const scene = createSyntheticHoleScene(kind, { width, height, holeSize });

    const runSync = (method: Exclude<EvalMethod, 'migan'>, fn: (s: SyntheticHoleScene) => Raster) => {
      const t0 = performance.now();
      const draft = fn(scene);
      rows.push(evaluateInpaintDraft(scene, method, draft, performance.now() - t0));
    };

    runSync('harmonic', runHarmonicDraft);
    runSync('exemplar', runExemplarDraft);
    runSync('patchmatch', runPatchMatchDraft);

    if (options.migan) {
      const t0 = performance.now();
      const answer = await options.migan(scene.marked, scene.mask, 0);
      const composed = composeFill(scene.marked, scene.roi, answer.fill, scene.mask);
      rows.push(evaluateInpaintDraft(scene, 'migan', composed, performance.now() - t0));
    }
  }

  const methods: EvalMethod[] = options.migan
    ? ['harmonic', 'exemplar', 'patchmatch', 'migan']
    : ['harmonic', 'exemplar', 'patchmatch'];

  const summary: MiganEvalSummaryRow[] = methods.map(method => {
    const subset = rows.filter(r => r.method === method);
    return {
      method,
      scenes: subset.length,
      meanTruthLoss: meanOf(subset.map(r => r.truthLoss)),
      meanTruthGhost: meanOf(subset.map(r => r.truthGhost)),
      meanPsnrDb: meanOf(subset.map(r => r.psnrDb)),
      meanSsim: meanOf(subset.map(r => r.ssim)),
      meanEdgeSeamMae: meanOf(subset.map(r => r.edgeSeamMae)),
      meanSymBoundarySeam: meanOf(subset.map(r => r.symBoundarySeam)),
      meanElapsedMs: meanOf(subset.map(r => r.elapsedMs)),
    };
  });

  return { width, height, holeSize, rows, summary };
}

/** Formats the evaluation report as a Markdown table suitable for lane reports. */
export function formatMiganEvalMarkdown(report: MiganEvalReport): string {
  const fmt = (n: number, digits = 2) => (Number.isFinite(n) ? n.toFixed(digits) : 'inf');
  const lines: string[] = [
    `Synthetic frame: ${report.width}x${report.height}, centered hole: ${report.holeSize}x${report.holeSize}`,
    '',
    '| Scene | Method | Truth loss (MAE) | Ghost | Hole PSNR (dB) | Hole SSIM | Edge-seam MAE | Sym seam | Outside px | Time (ms) |',
    '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|',
  ];
  for (const row of report.rows) {
    lines.push(
      `| ${row.scene} | ${row.method} | ${fmt(row.truthLoss)} | ${fmt(row.truthGhost, 3)} | ${fmt(row.psnrDb)} | ${fmt(row.ssim, 4)} | ${fmt(row.edgeSeamMae)} | ${fmt(row.symBoundarySeam)} | ${row.outsideChanged} | ${fmt(row.elapsedMs, 1)} |`,
    );
  }
  lines.push(
    '',
    '| Method (mean across scenes) | Truth loss (MAE) | Ghost | Hole PSNR (dB) | Hole SSIM | Edge-seam MAE | Sym seam | Time (ms) |',
    '|---|---:|---:|---:|---:|---:|---:|---:|',
  );
  for (const row of report.summary) {
    lines.push(
      `| ${row.method} | ${fmt(row.meanTruthLoss)} | ${fmt(row.meanTruthGhost, 3)} | ${fmt(row.meanPsnrDb)} | ${fmt(row.meanSsim, 4)} | ${fmt(row.meanEdgeSeamMae)} | ${fmt(row.meanSymBoundarySeam)} | ${fmt(row.meanElapsedMs, 1)} |`,
    );
  }
  return lines.join('\n');
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      python: { type: 'string' },
      weights: { type: 'string' },
      device: { type: 'string', default: 'mps' },
      size: { type: 'string', default: '512' },
      hole: { type: 'string', default: '128' },
      out: { type: 'string' },
      'skip-migan': { type: 'boolean', default: false },
    },
    strict: true,
  });

  const size = Number(values.size);
  const hole = Number(values.hole);
  if (!Number.isInteger(size) || size < 64 || !Number.isInteger(hole) || hole < 8) {
    throw new Error(`Invalid --size (${values.size}) or --hole (${values.hole}).`);
  }

  const outPath = values.out ? assertSafeEvalPath(values.out) : null;
  let scratch: string | null = null;
  let worker: ReturnType<typeof startInpaintWorker> | null = null;

  try {
    if (!values['skip-migan']) {
      if (!values.python || !values.weights) {
        throw new Error('Pass --python <venv-python> --weights <models-dir> (or --skip-migan for classical baselines only).');
      }
      const python = assertSafeEvalPath(values.python);
      const weights = assertSafeEvalPath(values.weights);
      scratch = await mkdtemp(join(tmpdir(), 'gimpshop-migan-eval-'));
      worker = startInpaintWorker(python, 'migan', weights, values.device, scratch);
      await worker.ready;
    }

    const report = await runMiganEvalSuite({
      width: size,
      height: size,
      holeSize: hole,
      migan: worker ? worker.inpaint : null,
    });
    const markdown = formatMiganEvalMarkdown(report);
    process.stdout.write(`${markdown}\n`);
    if (outPath) {
      await writeFile(outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    }
    return 0;
  } finally {
    try {
      await worker?.close();
    } catch {
      // ignore worker shutdown errors
    }
    if (scratch) await rm(scratch, { recursive: true, force: true }).catch(() => undefined);
  }
}

if (isEntryModule(import.meta.url)) {
  main().then(code => { process.exitCode = code; }).catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
