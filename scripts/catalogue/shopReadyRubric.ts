import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import type { PixelRect, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { downsampleWholePhotoRgba } from '@/lib/automation/generalImage/wholePhotoScale';
import type { CohortInk } from './cohortGhostSuppression';

const helper = fileURLToPath(new URL('./shopReadyEvidence.py', import.meta.url));
const MAX_WORKING_PIXELS = 2_000_000;
const MAX_DOWNSAMPLED_ROI_PIXELS = 1_500_000;
const MAX_CONTEXT_PIXELS = 1_000_000;
const ROI_MARGIN = 24;
const TILE_INNER_SIZE = 1024;
const TILE_HALO = 16;
const TIMEOUT_MS = 60_000;

export type AuditMode = 'full' | 'roi-native' | 'roi-tiled';

let cachedPython: Promise<string> | undefined;

function resolvePythonExecutable(): Promise<string> {
  if (cachedPython) return cachedPython;
  const candidates = ['python3', 'python3.11', '/usr/local/bin/python3', '/opt/homebrew/bin/python3.11'];
  const env = { PATH: process.env.PATH, OPENBLAS_NUM_THREADS: '1', OMP_NUM_THREADS: '1', MKL_NUM_THREADS: '1' };
  cachedPython = (async () => {
    for (const candidate of candidates) {
      const ok = await new Promise<boolean>(resolve => {
        execFile(candidate, ['-I', '-B', '-c', 'import numpy, scipy'], { timeout: 5_000, env }, error => resolve(!error));
      });
      if (ok) return candidate;
    }
    return 'python3';
  })();
  return cachedPython;
}

interface HardwareEvidence {
  readonly admitted: boolean;
  readonly reached: number;
  readonly witnessed: number;
  readonly erasedCount: number;
  readonly duplicatedCount: number;
  readonly hallucinatedCount: number;
  readonly latticeMissing: number;
  readonly minEdgeRetention: number;
}

interface Evidence {
  readonly ringSamples: number;
  readonly cleanRingP99: number;
  readonly inkExcess: number;
  readonly glyphClusters: number;
  readonly interiorSamples: number;
  readonly footprintCorrelation: number;
  readonly bandJump: number;
  readonly exteriorBandNoise?: number;
  readonly shadeP90?: number;
  readonly shadeP98?: number;
  readonly exteriorShadeNoise?: number;
  readonly colourShiftMax?: number;
  readonly colourShiftCluster?: number;
  readonly exteriorChromaNoise?: number;
  readonly brokenEdgeCluster?: number;
  readonly brokenEdgeSpan?: number;
  readonly warpedEdgeCluster?: number;
  readonly boundarySamples: number;
  readonly boundaryP90: number;
  readonly hardware: HardwareEvidence;
}

export interface RailContinuity {
  readonly witnessed: number;
  readonly minEnergyRetention: number;
}

interface Grid {
  readonly source: Raster;
  readonly draft: Raster;
  readonly permission: Uint8Array;
  readonly protectedPixels?: Uint8Array;
}

interface ShopReadyInput extends Grid {
  readonly ink: CohortInk;
  readonly footprint?: Uint8Array;
  readonly repairProtection?: Uint8Array;
  readonly rails: (draft: Raster) => RailContinuity;
  readonly recover?: boolean;
  readonly signal?: AbortSignal;
}

export function catalogueWriteScope({ source, draft, permission, protectedPixels }: Grid) {
  const { width, height } = source;
  const pixels = width * height;
  if (draft.width !== width || draft.height !== height || source.data.length !== pixels * 4
    || draft.data.length !== pixels * 4 || permission.length !== pixels
    || (protectedPixels && protectedPixels.length !== pixels)) {
    throw new Error('Shop-ready review requires matching source, draft and permission grids.');
  }
  let outsideWrites = 0, alphaChanges = 0;
  for (let p = 0; p < pixels; p++) {
    const i = p * 4;
    const alphaChanged = source.data[i + 3] !== draft.data[i + 3];
    alphaChanges += Number(alphaChanged);
    if (permission[p] === 255 && !protectedPixels?.[p] && source.data[i + 3] === 255) continue;
    outsideWrites += Number(alphaChanged || source.data[i] !== draft.data[i]
      || source.data[i + 1] !== draft.data[i + 1] || source.data[i + 2] !== draft.data[i + 2]);
  }
  return { outsideWrites, alphaChanges };
}

type Scope = ReturnType<typeof catalogueWriteScope>;

export function shopReadyRubric(scope: Scope, evidence: Evidence | undefined, rails: RailContinuity) {
  const bandLimit = Math.max(4.5, 1.5 * (evidence?.exteriorBandNoise ?? 0));
  const shadeP90Limit = Math.max(1.6, 1.5 * (evidence?.exteriorShadeNoise ?? 0));
  const shadeP98Limit = Math.max(2.8, 2.2 * (evidence?.exteriorShadeNoise ?? 0));
  const gates = {
    scopeAndAlpha: scope.outsideWrites === 0 && scope.alphaChanges === 0,
    residualInk: !!evidence && evidence.ringSamples >= 32 && evidence.inkExcess <= 25 && evidence.glyphClusters === 0,
    interiorCloud: !!evidence && evidence.interiorSamples > 0
      && Math.abs(evidence.footprintCorrelation) < 0.25 && evidence.bandJump < bandLimit
      && (evidence.shadeP90 ?? 0) < shadeP90Limit && (evidence.shadeP98 ?? 0) < shadeP98Limit,
    seamAndRails: !!evidence && evidence.boundarySamples > 0 && evidence.boundaryP90 <= 3.5
      && (!rails.witnessed || rails.minEnergyRetention >= 0.90),
    hardwareAndLabels: evidence?.hardware.admitted === true,
    hardwareColour: !!evidence && (evidence.colourShiftCluster ?? 0) < 16,
    edgeContinuity: !!evidence && (evidence.brokenEdgeCluster ?? 0) < 8 && (evidence.warpedEdgeCluster ?? 0) < 12,
  };
  return { shopReady: Object.values(gates).every(Boolean), gates, ...scope, evidence, rails };
}

function writableRoi(source: Raster, permission: Uint8Array, protectedPixels?: Uint8Array): PixelRect | undefined {
  const { width, height, data } = source;
  let x0 = width, y0 = height, x1 = 0, y1 = 0;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const p = row + x;
      if (permission[p] !== 255 || protectedPixels?.[p] || data[4 * p + 3] !== 255) continue;
      if (x < x0) x0 = x;
      if (y < y0) y0 = y;
      if (x + 1 > x1) x1 = x + 1;
      if (y + 1 > y1) y1 = y + 1;
    }
  }
  if (x1 <= x0 || y1 <= y0) return undefined;
  const rx = Math.max(0, x0 - ROI_MARGIN);
  const ry = Math.max(0, y0 - ROI_MARGIN);
  return {
    x: rx,
    y: ry,
    width: Math.min(width, x1 + ROI_MARGIN) - rx,
    height: Math.min(height, y1 + ROI_MARGIN) - ry,
  };
}

function cropRgba(raster: Raster, box: PixelRect): Uint8Array {
  const out = new Uint8Array(box.width * box.height * 4);
  const rowBytes = box.width * 4;
  for (let y = 0; y < box.height; y++) {
    const start = ((box.y + y) * raster.width + box.x) * 4;
    out.set(raster.data.subarray(start, start + rowBytes), y * rowBytes);
  }
  return out;
}

function cropMask(mask: Uint8Array | undefined, width: number, box: PixelRect): Uint8Array {
  const out = new Uint8Array(box.width * box.height);
  if (!mask) return out;
  for (let y = 0; y < box.height; y++) {
    const start = (box.y + y) * width + box.x;
    out.set(mask.subarray(start, start + box.width), y * box.width);
  }
  return out;
}

function scaledDimensions(width: number, height: number, maxPixels: number) {
  const pixels = width * height;
  if (pixels <= maxPixels) return { width, height };
  const scale = Math.sqrt(maxPixels / pixels);
  return { width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)) };
}

function downsampleWholeContext(
  source: Raster, draft: Raster, permission: Uint8Array, protectedPixels: Uint8Array | undefined,
  roi: PixelRect,
) {
  const { width: fullWidth, height: fullHeight } = source;
  const { width, height } = scaledDimensions(fullWidth, fullHeight, MAX_CONTEXT_PIXELS);
  const srcLuma = new Uint8Array(width * height);
  const drfLuma = new Uint8Array(width * height);
  const excluded = new Uint8Array(width * height);
  const srcRgb = new Uint8Array(width * height * 3);
  for (let cy = 0; cy < height; cy++) {
    const y0 = Math.floor(cy * fullHeight / height);
    const y1 = Math.max(y0 + 1, Math.floor((cy + 1) * fullHeight / height));
    for (let cx = 0; cx < width; cx++) {
      const x0 = Math.floor(cx * fullWidth / width);
      const x1 = Math.max(x0 + 1, Math.floor((cx + 1) * fullWidth / width));
      let sSum = 0, dSum = 0, rSum = 0, gSum = 0, bSum = 0, count = 0, excl = 0;
      for (let y = y0; y < y1; y++) {
        const row = y * fullWidth;
        for (let x = x0; x < x1; x++) {
          const p = row + x;
          const o = p * 4;
          const sr = source.data[o]!, sg = source.data[o + 1]!, sb = source.data[o + 2]!;
          rSum += sr;
          gSum += sg;
          bSum += sb;
          sSum += 0.299 * sr + 0.587 * sg + 0.114 * sb;
          dSum += 0.299 * draft.data[o]! + 0.587 * draft.data[o + 1]! + 0.114 * draft.data[o + 2]!;
          if (permission[p] === 255 || protectedPixels?.[p] || source.data[o + 3] !== 255) excl = 255;
          count++;
        }
      }
      const idx = cy * width + cx;
      srcLuma[idx] = Math.round(sSum / count);
      drfLuma[idx] = Math.round(dSum / count);
      excluded[idx] = excl;
      srcRgb[idx * 3] = Math.round(rSum / count);
      srcRgb[idx * 3 + 1] = Math.round(gSum / count);
      srcRgb[idx * 3 + 2] = Math.round(bSum / count);
    }
  }
  return {
    spec: {
      width, height, fullWidth, fullHeight,
      roiX: roi.x, roiY: roi.y, roiWidth: roi.width, roiHeight: roi.height,
      hasRgb: true,
    },
    planes: [srcLuma, drfLuma, excluded, srcRgb] as const,
  };
}

function downsampleMask(
  mask: Uint8Array, srcW: number, srcH: number, dstW: number, dstH: number, mode: 'max' | 'all',
): Uint8Array {
  const out = new Uint8Array(dstW * dstH);
  for (let dy = 0; dy < dstH; dy++) {
    const y0 = Math.floor(dy * srcH / dstH);
    const y1 = Math.max(y0 + 1, Math.floor((dy + 1) * srcH / dstH));
    for (let dx = 0; dx < dstW; dx++) {
      const x0 = Math.floor(dx * srcW / dstW);
      const x1 = Math.max(x0 + 1, Math.floor((dx + 1) * srcW / dstW));
      if (mode === 'all') {
        let all = true;
        outer: for (let y = y0; y < y1; y++) {
          const row = y * srcW;
          for (let x = x0; x < x1; x++) {
            if (mask[row + x] !== 255) {
              all = false;
              break outer;
            }
          }
        }
        out[dy * dstW + dx] = all ? 255 : 0;
      } else {
        let best = 0;
        for (let y = y0; y < y1; y++) {
          const row = y * srcW;
          for (let x = x0; x < x1; x++) {
            const v = mask[row + x]!;
            if (v > best) best = v;
          }
        }
        out[dy * dstW + dx] = best;
      }
    }
  }
  return out;
}

interface TileSpec {
  readonly box: PixelRect;
  readonly width: number;
  readonly height: number;
  readonly innerX: number;
  readonly innerY: number;
  readonly innerWidth: number;
  readonly innerHeight: number;
  readonly roiOffsetX: number;
  readonly roiOffsetY: number;
}

function planNativeTiles(fullWidth: number, fullHeight: number, roi: PixelRect): TileSpec[] {
  const tiles: TileSpec[] = [];
  for (let ry = 0; ry < roi.height; ry += TILE_INNER_SIZE) {
    const innerHeight = Math.min(TILE_INNER_SIZE, roi.height - ry);
    const gy0 = roi.y + ry;
    const py0 = Math.max(0, gy0 - TILE_HALO);
    const py1 = Math.min(fullHeight, gy0 + innerHeight + TILE_HALO);
    for (let rx = 0; rx < roi.width; rx += TILE_INNER_SIZE) {
      const innerWidth = Math.min(TILE_INNER_SIZE, roi.width - rx);
      const gx0 = roi.x + rx;
      const px0 = Math.max(0, gx0 - TILE_HALO);
      const px1 = Math.min(fullWidth, gx0 + innerWidth + TILE_HALO);
      const box = { x: px0, y: py0, width: px1 - px0, height: py1 - py0 };
      tiles.push({
        box,
        width: box.width,
        height: box.height,
        innerX: gx0 - px0,
        innerY: gy0 - py0,
        innerWidth,
        innerHeight,
        roiOffsetX: rx,
        roiOffsetY: ry,
      });
    }
  }
  return tiles;
}

async function writeChunk(stream: NodeJS.WritableStream, data: Uint8Array | string) {
  const chunk = typeof data === 'string' ? data : Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  if (!stream.write(chunk)) await once(stream, 'drain');
}

async function runEvidence(input: ShopReadyInput) {
  const { source, draft, permission, protectedPixels, footprint, repairProtection, ink, recover, signal } = input;
  const pixels = source.width * source.height;
  let mode: AuditMode = 'full';
  let workWidth = source.width;
  let workHeight = source.height;
  let roi: PixelRect = { x: 0, y: 0, width: source.width, height: source.height };
  let basePlanes: readonly Uint8Array[];
  let wholeContext: ReturnType<typeof downsampleWholeContext> | undefined;
  let tiles: TileSpec[] | undefined;

  if (pixels <= MAX_WORKING_PIXELS) {
    basePlanes = [
      source.data,
      draft.data,
      permission,
      protectedPixels ?? new Uint8Array(pixels),
      footprint ?? permission,
      repairProtection ?? new Uint8Array(pixels),
    ];
  } else {
    const tight = writableRoi(source, permission, protectedPixels);
    if (!tight) {
      return { mode: 'roi-native' as const, roi: undefined, output: undefined };
    }
    roi = tight;
    wholeContext = downsampleWholeContext(source, draft, permission, protectedPixels, roi);
    const roiPixels = roi.width * roi.height;
    const srcRoi = cropRgba(source, roi);
    const drfRoi = cropRgba(draft, roi);
    const permRoi = cropMask(permission, source.width, roi);
    const protRoi = cropMask(protectedPixels, source.width, roi);
    const footRoi = cropMask(footprint ?? permission, source.width, roi);
    const repRoi = cropMask(repairProtection, source.width, roi);
    if (roiPixels <= MAX_WORKING_PIXELS) {
      mode = 'roi-native';
      workWidth = roi.width;
      workHeight = roi.height;
      basePlanes = [srcRoi, drfRoi, permRoi, protRoi, footRoi, repRoi];
    } else {
      mode = 'roi-tiled';
      const scaled = scaledDimensions(roi.width, roi.height, MAX_DOWNSAMPLED_ROI_PIXELS);
      workWidth = scaled.width;
      workHeight = scaled.height;
      basePlanes = [
        downsampleWholePhotoRgba(srcRoi, roi.width, roi.height, workWidth, workHeight),
        downsampleWholePhotoRgba(drfRoi, roi.width, roi.height, workWidth, workHeight),
        downsampleMask(permRoi, roi.width, roi.height, workWidth, workHeight, 'all'),
        downsampleMask(protRoi, roi.width, roi.height, workWidth, workHeight, 'max'),
        downsampleMask(footRoi, roi.width, roi.height, workWidth, workHeight, 'max'),
        downsampleMask(repRoi, roi.width, roi.height, workWidth, workHeight, 'max'),
      ];
      tiles = planNativeTiles(source.width, source.height, roi);
    }
  }

  const header = JSON.stringify({
    width: workWidth,
    height: workHeight,
    ink,
    recover: !!recover && mode !== 'roi-tiled',
    ...(wholeContext ? { wholeContext: wholeContext.spec } : {}),
    ...(tiles ? {
      tiledSurface: {
        roiWidth: roi.width,
        roiHeight: roi.height,
        tiles: tiles.map(({ box: _box, ...rest }) => rest),
      },
    } : {}),
  }) + '\n';

  const python = await resolvePythonExecutable();
  const output = await new Promise<Buffer>((resolve, reject) => {
    const child = spawn(python, ['-I', '-B', helper], {
      env: { PATH: process.env.PATH, OPENBLAS_NUM_THREADS: '1', OMP_NUM_THREADS: '1', MKL_NUM_THREADS: '1' },
      signal,
    });
    const timer = setTimeout(() => { child.kill('SIGKILL'); }, TIMEOUT_MS);
    const chunks: Buffer[] = [];
    let settled = false;
    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    };
    child.on('error', fail);
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.on('close', code => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0) resolve(Buffer.concat(chunks));
      else reject(new Error(`Shop-ready evidence helper exited with code ${code ?? 'signal'}.`));
    });
    const stdin = child.stdin;
    stdin.on('error', () => { /* handled via child close/error */ });
    (async () => {
      await writeChunk(stdin, header);
      for (const plane of basePlanes) await writeChunk(stdin, plane);
      if (wholeContext) {
        for (const plane of wholeContext.planes) await writeChunk(stdin, plane);
      }
      if (tiles) {
        const footSource = footprint ?? permission;
        for (const tile of tiles) {
          await writeChunk(stdin, cropRgba(source, tile.box));
          await writeChunk(stdin, cropRgba(draft, tile.box));
          await writeChunk(stdin, cropMask(permission, source.width, tile.box));
          await writeChunk(stdin, cropMask(protectedPixels, source.width, tile.box));
          await writeChunk(stdin, cropMask(footSource, source.width, tile.box));
        }
      }
      stdin.end();
    })().catch(fail);
  });
  return { mode, roi, output };
}

function pasteRoi(draft: Raster, roiBytes: Uint8Array, roi: PixelRect): Raster {
  const data = draft.data.slice();
  const rowBytes = roi.width * 4;
  for (let y = 0; y < roi.height; y++) {
    const dstStart = ((roi.y + y) * draft.width + roi.x) * 4;
    const srcStart = y * rowBytes;
    data.set(roiBytes.subarray(srcStart, srcStart + rowBytes), dstStart);
  }
  return { ...draft, data };
}

export async function reviewCatalogueDraft(input: ShopReadyInput) {
  const { source, draft, permission, footprint, ink, signal } = input;
  const scope = catalogueWriteScope(input);
  const rails = input.rails(draft);
  const blank = shopReadyRubric(scope, undefined, rails);
  const started = performance.now();
  const unavailable = (reason: string, auditMode?: AuditMode) => ({
    raster: draft, before: blank, final: blank, recoveryReview: undefined, reached: 0,
    recoveryAttempts: 0, pixelsRecovered: 0, unavailable: reason, auditMode,
    milliseconds: performance.now() - started,
  });

  if (!blank.gates.scopeAndAlpha) return unavailable('scope');
  if (footprint && footprint.length !== permission.length) throw new Error('Artwork footprint must share the review grid.');
  if (input.repairProtection && input.repairProtection.length !== permission.length) {
    throw new Error('Hardware repair protection must share the review grid.');
  }
  if (!Number.isFinite(ink.opacity) || ink.opacity <= 0 || ink.opacity > 1 || ink.rgb.length !== 3
    || !ink.rgb.every(value => Number.isFinite(value) && value >= 0 && value <= 255)) return unavailable('ink-model');
  signal?.throwIfAborted();

  let runResult: Awaited<ReturnType<typeof runEvidence>>;
  try {
    runResult = await runEvidence(input);
  } catch {
    signal?.throwIfAborted();
    return unavailable('local-evidence-unavailable');
  }
  if (!runResult.output || !runResult.roi) {
    return {
      raster: draft, before: blank, final: blank, recoveryReview: undefined, reached: 1,
      recoveryAttempts: 0, pixelsRecovered: 0, unavailable: undefined, auditMode: runResult.mode,
      milliseconds: performance.now() - started,
    };
  }
  const { mode: auditMode, roi, output } = runResult;
  const separator = output.indexOf(10);
  if (separator < 0 || separator > 65_536) throw new Error('Invalid shop-ready evidence frame.');
  const { before: measured, after, recoveryAttempts, pixelsRecovered } = JSON.parse(output.subarray(0, separator).toString('utf8')) as {
    before: Evidence; after?: Evidence; recoveryAttempts: number; pixelsRecovered: number;
  };
  const before = shopReadyRubric(scope, measured, rails);
  let final = before;
  let recoveryReview: ReturnType<typeof shopReadyRubric> | undefined;
  let raster = draft;
  const bytes = output.subarray(separator + 1);
  if (after) {
    const expectedBytes = auditMode === 'full' ? source.data.length : roi.width * roi.height * 4;
    if (bytes.length !== expectedBytes) throw new Error('Invalid shop-ready recovery raster.');
    const recovered = auditMode === 'full'
      ? { ...draft, data: new Uint8Array(bytes) }
      : pasteRoi(draft, bytes, roi);
    const repairPermission = input.repairProtection ? permission.map((value, i) => input.repairProtection?.[i] ? 0 : value)
      : permission;
    const delta = catalogueWriteScope({ ...input, permission: repairPermission, source: draft, draft: recovered });
    if (delta.outsideWrites || delta.alphaChanges) throw new Error('Hardware recovery changed locked pixels.');
    recoveryReview = shopReadyRubric(catalogueWriteScope({ ...input, draft: recovered }), after, input.rails(recovered));
    if (recoveryReview.shopReady && !before.shopReady) {
      final = recoveryReview;
      raster = recovered;
    }
  } else if (bytes.length) {
    throw new Error('Unexpected shop-ready recovery pixels.');
  }
  return {
    raster, before, final, recoveryReview, reached: 1, recoveryAttempts,
    pixelsRecovered: raster === draft ? 0 : pixelsRecovered, unavailable: undefined, auditMode,
    milliseconds: performance.now() - started,
  };
}

type DraftReview = Awaited<ReturnType<typeof reviewCatalogueDraft>>;

export function reconcileCatalogueReviews(preview: DraftReview, native: DraftReview, previewDraft: Raster, nativeDraft: Raster) {
  if (preview.final.shopReady && native.final.shopReady) return { preview, native };
  const retained = (review: DraftReview, raster: Raster) =>
    ({ ...review, raster, final: review.before, pixelsRecovered: 0 });
  return { preview: retained(preview, previewDraft), native: retained(native, nativeDraft) };
}

export function projectCatalogueFootprint(footprint: Uint8Array | undefined, native: Raster, working: Raster) {
  if (!footprint) return;
  if (footprint.length !== native.width * native.height) throw new Error('Artwork footprint must use the native grid.');
  if (native.width === working.width && native.height === working.height) return footprint;
  const result = new Uint8Array(working.width * working.height);
  for (let y = 0; y < native.height; y++) {
    const row = Math.floor(y * working.height / native.height) * working.width;
    for (let x = 0; x < native.width; x++) {
      const p = row + Math.floor(x * working.width / native.width);
      result[p] = Math.max(result[p]!, footprint[y * native.width + x]!);
    }
  }
  return result;
}
