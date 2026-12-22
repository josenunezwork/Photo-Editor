import { createHash } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { deserialize, serialize } from 'node:v8';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import {
  planSharedOverlays, renderSharedOverlay, sampleSharedOverlay, sharedOverlayRegion,
  MIN_SHARED_OVERLAY_PHOTOS, type OverlayEstimate, type OverlayFit, type OverlaySample,
} from '@/lib/marketplace/sharedOverlay';
import { decodeSource } from '../marketplaceBatch/decode';
import { hash } from './identity';
import { directory } from './storage';
import { PersistentPhotoWorker, WorkerLosses } from './batchSupervisor';
import { writeBatchTriage } from './batchTriage';
import { batchDigest, batchInput, batchJson, batchOutputRoot, batchRead, batchWrite, refuseHeldOutPath as refuseBaseHeldOutPath, withBatchJournal } from './batchJournal';
export const readOverlayFile = batchRead;

export const MIN_COHORT_ALIGNMENTS = MIN_SHARED_OVERLAY_PHOTOS;
export const MIN_COHORT_NCC = 0.90;
const DEKEL_MAX_SHIFT = 2;
const RESERVED_PATH_PATTERN = /holdout|heldout|held[-_]out|engine-baselines/iu;

export function refuseHeldOutPath(path: string): string {
  refuseBaseHeldOutPath(path);
  if (RESERVED_PATH_PATTERN.test(path)) throw new Error('Batch processing refuses held-out paths');
  return path;
}

function sceneSignature(source: { width: number; height: number; rgba: Uint8Array }): string {
  // Cropped artwork and filename changes cannot turn the same underlying photograph into extra evidence.
  const { width, height, rgba } = source, crop = sharedOverlayRegion(width, height);
  const pixels: number[] = [];
  for (let row = 0; row < 48; row++) {
    for (let col = 0; col < 48; col++) {
      const x = Math.floor((col + .5) * width / 48), y = Math.floor((row + .5) * height / 48);
      if (x >= crop.x && y >= crop.y) continue;
      const index = (y * width + x) * 4;
      pixels.push(rgba[index]!, rgba[index + 1]!, rgba[index + 2]!, rgba[index + 3]!);
    }
  }
  return hash(Uint8Array.from(pixels));
}

function estimateHash(estimate: OverlayEstimate): string {
  const { width, height, mode, mask, alpha, ink } = estimate;
  const values = Buffer.alloc((alpha.length + ink.length) * 4);
  alpha.forEach((value, index) => values.writeFloatLE(value, index * 4));
  ink.forEach((value, index) => values.writeFloatLE(value, (index + alpha.length) * 4));
  return createHash('sha256').update(JSON.stringify([width, height, mode])).update(mask).update(values).digest('hex');
}

function estimatePng(estimate: OverlayEstimate): Uint8Array {
  const data = new Uint8Array(estimate.mask.length * 4);
  for (let i = 0; i < estimate.mask.length; i++) {
    if (!estimate.mask[i]) continue;
    data[i * 4] = Math.round(estimate.ink[i * 3]!);
    data[i * 4 + 1] = Math.round(estimate.ink[i * 3 + 1]!);
    data[i * 4 + 2] = Math.round(estimate.ink[i * 3 + 2]!);
    data[i * 4 + 3] = Math.round(estimate.alpha[i]! * 255);
  }
  return encodeRgba8Png({ width: estimate.width, height: estimate.height, data });
}

export type OverlayWork =
  | { bytes: Uint8Array; path: string; render?: undefined }
  | { bytes: Uint8Array; path: string; render: { sample: OverlaySample; estimate: OverlayEstimate; fit: OverlayFit } };
type OverlayWorkResult = { sample: OverlaySample | null; reason: string } | { encoded: Uint8Array };

export function overlayPhoto(work: OverlayWork): OverlayWorkResult {
  const decoded = decodeSource(work.bytes);
  if (work.render) {
    if (!decoded.ok) throw new Error('Admitted shared overlay source could not be decoded: ' + work.path);
    const { sample, estimate, fit } = work.render;
    const { width, height } = decoded.source;
    const data = renderSharedOverlay(decoded.source, sample, estimate, fit);
    return { encoded: encodeRgba8Png({ width, height, data }) };
  }
  const sample = decoded.ok ? sampleSharedOverlay(work.path, sceneSignature(decoded.source), decoded.source) : null;
  const reason = !decoded.ok ? decoded.reason : !sample ? 'unsupported-corner' : !sample.edges.length ? 'no-corner-edges' : 'no-supported-cohort';
  return { sample, reason };
}

interface Input {
  path: string;
  sourceSha256: string | null;
  sample: OverlaySample | null;
  reason: string;
}

interface OverlayRow {
  path: string;
  sourceSha256: string | null;
  output: string | null;
  outputSha256: string | null;
  status: 'removed' | 'abstained' | 'failed';
  reason: string | null;
  region: OverlaySample['crop']['roi'] | null;
  estimateSha256: string | null;
  fit: OverlayFit | null;
}

interface SampleReceipt { samplePath: string | null; reason: string }
type Receipt = SampleReceipt | OverlayRow;

export interface SharedOverlayBatchOptions {
  readonly singlePhotoFallback?: (
    photo: { readonly path: string; readonly bytes: Uint8Array; readonly reason: string },
  ) => Promise<Uint8Array | null> | Uint8Array | null;
}

export async function removeSharedCatalogueOverlays(
  inputPath: string,
  outPath: string,
  resume = false,
  options?: SharedOverlayBatchOptions,
) {
  refuseHeldOutPath(inputPath);
  refuseHeldOutPath(outPath);
  const input = refuseHeldOutPath(await batchInput(inputPath));
  const out = refuseHeldOutPath(await batchOutputRoot(outPath, input));

  const names: string[] = [];
  for (const entry of await readdir(input, { withFileTypes: true })) {
    refuseHeldOutPath(entry.name);
    if (entry.isSymbolicLink()) throw new Error('Input symlinks are refused: ' + entry.name);
    if (entry.isFile() && /\.(png|jpe?g)$/iu.test(entry.name)) names.push(entry.name);
  }
  names.sort();
  if (!names.length) throw new Error('No PNG/JPEG files found in the input directory');

  return withBatchJournal<Receipt, { removed: number; abstained: number; failed: number; cohorts: number; elapsedMs: number; peakRssMiB: number }>(
    out, { stage: 'shared-overlay-v1', input }, resume, async journal => {
    const worker = new PersistentPhotoWorker<OverlayWork, OverlayWorkResult>('overlay', undefined, undefined, new WorkerLosses());
    try {
      const started = performance.now();
      await directory(join(out, '.samples'));
      const inputs: Input[] = [];
      for (const path of names) {
        const bytes = await readOverlayFile(join(input, path)).catch(() => null);
        const sourceSha256 = bytes && hash(bytes);
        const receipt = await journal.run('sample:' + path, sourceSha256, batchDigest('shared-overlay-sample-v1'), 'sample-corner', async () => {
          if (!bytes) throw new Error('source-unreadable');
          const response = await worker.request({ bytes, path }, path);
          if (!('sample' in response)) throw new Error('Invalid overlay sample response');
          const { sample, reason } = response;
          const samplePath = sample?.edges.length ? '.samples/' + hash(path) + '.bin' : null;
          const outputs = [];
          if (samplePath) {
            const encoded = serialize(sample);
            await batchWrite(out, samplePath, encoded);
            outputs.push({ path: samplePath, sha256: hash(encoded) });
          }
          return { result: { samplePath, reason }, outputs, status: samplePath ? 'completed' : 'abstained', reason: samplePath ? null : reason };
        });
        const samplePath = receipt.result && 'samplePath' in receipt.result ? receipt.result.samplePath : null;
        const sample = samplePath ? deserialize(await batchRead(join(out, samplePath))) as OverlaySample : null;
        inputs.push({ path, sourceSha256, sample, reason: receipt.result?.reason ?? receipt.reason ?? 'source-unreadable' });
      }
      const samples = inputs.flatMap(row => row.sample?.edges.length ? [row.sample] : []);
      const { cohorts: plan, abstentions } = planSharedOverlays(samples);
      const fitByPhoto = new Map<string, { sha256: string; estimate: OverlayEstimate; fit: OverlayFit }>();
      const cohorts = plan.map(({ estimate, fits }) => {
        const sha256 = estimateHash(estimate);
        for (const [path, fit] of fits) fitByPhoto.set(path, { sha256, estimate, fit });
        const { mask, mode, width, height } = estimate;
        return {
          estimateSha256: sha256, mode, width, height,
          candidates: [...fits.keys()], distinctAcceptedScenes: new Set(samples.filter(({ id }) => fits.get(id)?.status === 'ready').map(s => s.scene)).size,
          maskPixels: mask.reduce((count, v) => count + Number(v !== 0), 0),
          template: 'estimates/' + sha256 + '.png',
        };
      });

      await directory(join(out, 'images'));
      if (cohorts.length) await directory(join(out, 'estimates'));
      const written = new Set<string>();
      for (const [index, { template }] of cohorts.entries()) {
        if (written.has(template)) continue;
        await batchWrite(out, template, estimatePng(plan[index]!.estimate));
        written.add(template);
      }

      const targetNames = inputs.map(row => fitByPhoto.get(row.path)?.fit.status === 'ready' ? basename(row.path, extname(row.path)) + '.png' : row.path);
      const counts = new Map<string, number>();
      for (const name of targetNames) counts.set(name.toLowerCase(), (counts.get(name.toLowerCase()) ?? 0) + 1);
      const rows: OverlayRow[] = [];
      for (const [index, row] of inputs.entries()) {
        const { path, sourceSha256, sample } = row, assignment = fitByPhoto.get(path);
        const name = targetNames[index]!;
        const extension = extname(name);
        const output = 'images/' + (counts.get(name.toLowerCase()) === 1 ? name
          : basename(name, extension) + '--' + hash(path).slice(0, 12) + extension);
        const ready = assignment?.fit.status === 'ready';
        const reason = ready ? null : assignment?.fit.status ?? abstentions.get(path) ?? row.reason;
        const details = { path, sourceSha256, region: sample?.crop.roi ?? null, estimateSha256: assignment?.sha256 ?? null, fit: assignment?.fit ?? null };
        const config = batchDigest({ output, stage: 'render-v1', reason, estimate: details.estimateSha256, fit: details.fit });
        const receipt = await journal.run('render:' + path, sourceSha256, config, 'render-overlay', async () => {
          const bytes = await readOverlayFile(join(input, path));
          if (hash(bytes) !== sourceSha256) throw new Error('Source changed during shared overlay estimation: ' + path);
          let outputBytes: Uint8Array = bytes;
          let fallbackApplied = false;
          if (ready && sample) {
            const response = await worker.request({ bytes, path, render: { sample, estimate: assignment.estimate, fit: assignment.fit } }, path);
            if (!('encoded' in response)) throw new Error('Invalid overlay render response');
            outputBytes = response.encoded;
          } else if (options?.singlePhotoFallback && reason) {
            const fallbackBytes = await options.singlePhotoFallback({ path, bytes, reason });
            if (fallbackBytes) {
              outputBytes = fallbackBytes;
              fallbackApplied = true;
            }
          }
          await batchWrite(out, output, outputBytes);
          const outputSha256 = hash(outputBytes);
          const removedStatus = ready || fallbackApplied;
          const rowReason = ready ? null : fallbackApplied ? `single-photo-fallback:${reason}` : reason;
          const result: OverlayRow = { ...details, output, outputSha256, status: removedStatus ? 'removed' : 'abstained', reason: rowReason };
          return { result, outputs: [{ path: output, sha256: outputSha256 }], status: removedStatus ? 'completed' : 'abstained', reason: rowReason };
        });
        rows.push(receipt.result && 'path' in receipt.result ? receipt.result
          : { ...details, output: null, outputSha256: null, status: 'failed', reason: receipt.reason });
      }

      const receipt = {
        schema: 'catalogue-shared-overlay-v1',
        localOnly: true, providerRequests: 0, minimumDistinctScenes: MIN_SHARED_OVERLAY_PHOTOS,
        cohorts, rows,
      };
      await batchJson(out, 'shared-overlay.json', receipt);
      const journalRows = new Map([...journal.rows()].map(row => [row.key, row]));
      await writeBatchTriage(out, 'Shared Overlay Removal', rows.map(row => ({
        photo: row.path, before: join(input, row.path), after: row.output ? join(out, row.output) : undefined,
        status: row.status === 'removed' ? 'completed' : row.status,
        stage: 'render-overlay', action: row.status === 'removed' ? 'Removed the shared corner overlay' : row.output ? 'Copied the original' : 'No candidate',
        reasons: row.reason ? [row.reason] : [],
        severity: [row.fit?.residual?.max ?? 0, row.fit?.surroundMax ?? 0],
        durationMs: journalRows.get('render:' + row.path)?.durationMs,
      })));
      const removed = rows.filter(row => row.status === 'removed').length;
      const runtime = { elapsedMs: performance.now() - started, peakRssMiB: process.resourceUsage().maxRSS / 1024 };
      return { removed, abstained: rows.filter(row => row.status === 'abstained').length, failed: rows.filter(row => row.status === 'failed').length, cohorts: cohorts.length, ...runtime };
    } finally {
      await worker.close();
    }
  });
}

export interface CohortBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface CohortAlignedFrame {
  readonly id: string;
  readonly scene?: string;
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly dx?: number;
  readonly dy?: number;
}

export type CohortFallbackReason =
  | 'below-min-cohort-size'
  | 'duplicate-scenes-below-min'
  | 'low-alignment-correlation'
  | 'insufficient-overlay-support';

export interface DekelCohortOptions {
  readonly roi?: CohortBox;
  readonly authorizedMask?: Uint8Array;
  readonly protectedMask?: Uint8Array;
  readonly minAlignments?: number;
  readonly minCorrelation?: number;
  readonly singlePhotoFallback?: (frame: CohortAlignedFrame, reason: CohortFallbackReason) => Uint8Array;
}

export interface DekelCohortEstimate {
  readonly roi: CohortBox;
  readonly mask: Uint8Array;
  readonly alphaY: Float32Array;
  readonly alphaChroma: Float32Array;
  readonly inkRgb: Float32Array;
  readonly meanInkRgb: readonly [number, number, number];
  readonly opacity: number;
  readonly verifiedDistinctScenes: number;
  readonly alignedIds: readonly string[];
  readonly offsets: ReadonlyMap<string, { readonly dx: number; readonly dy: number; readonly correlation: number }>;
}

export interface CohortGateStats {
  readonly reached: number;
  readonly inputFrames: number;
  readonly distinctScenes: number;
  readonly verifiedAlignments: number;
  readonly requiredAlignments: number;
  readonly cohortTriggered: number;
  readonly fallbackTriggered: number;
  readonly adversarialRejected: number;
  readonly reason: 'admitted' | CohortFallbackReason;
}

export interface DekelCohortResult {
  readonly mode: 'dekel-cohort' | 'single-photo-fallback';
  readonly estimate: DekelCohortEstimate | null;
  readonly outputs: ReadonlyMap<string, Uint8Array>;
  readonly stats: CohortGateStats;
}

interface CohortTap {
  readonly x: number;
  readonly y: number;
  readonly vec: readonly [number, number, number, number, number, number];
  readonly power: number;
}

function weightedTrimmedEstimate(samples: { value: number; weight: number }[]): number {
  if (!samples.length) return 0;
  samples.sort((a, b) => a.value - b.value);
  const trim = samples.length >= 5 ? 1 : 0;
  let num = 0, den = 0;
  for (let i = trim; i < samples.length - trim; i++) {
    num += samples[i]!.value * samples[i]!.weight;
    den += samples[i]!.weight;
  }
  return den > 0 ? num / den : samples[samples.length >> 1]!.value;
}

function medianOf(values: number[]): number {
  if (!values.length) return 0;
  values.sort((a, b) => a - b);
  const mid = values.length >> 1;
  return values.length % 2 ? values[mid]! : 0.5 * (values[mid - 1]! + values[mid]!);
}

function rgbToYCrCb(r: number, g: number, b: number): [number, number, number] {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  const cr = (r - y) / 1.402;
  const cb = (b - y) / 1.772;
  return [y, cr, cb];
}

function yCrCbToRgb(y: number, cr: number, cb: number): [number, number, number] {
  const r = y + 1.402 * cr;
  const b = y + 1.772 * cb;
  const g = (y - 0.299 * r - 0.114 * b) / 0.587;
  return [
    Math.max(0, Math.min(255, Math.round(r))),
    Math.max(0, Math.min(255, Math.round(g))),
    Math.max(0, Math.min(255, Math.round(b))),
  ];
}

function frameSceneKey(frame: CohortAlignedFrame, roi: CohortBox): string {
  const { width, height, rgba } = frame;
  const sample: number[] = [];
  const fullCover = roi.x === 0 && roi.y === 0 && roi.width === width && roi.height === height;
  for (let row = 0; row < 32; row++) {
    for (let col = 0; col < 32; col++) {
      const x = Math.floor((col + 0.5) * width / 32);
      const y = Math.floor((row + 0.5) * height / 32);
      if (!fullCover && x >= roi.x && x < roi.x + roi.width && y >= roi.y && y < roi.y + roi.height) continue;
      const idx = (y * width + x) * 4;
      sample.push(rgba[idx]!, rgba[idx + 1]!, rgba[idx + 2]!, rgba[idx + 3]!);
    }
  }
  return hash(Uint8Array.from(sample));
}

function roiGradient(rgba: Uint8Array, width: number, x: number, y: number): [number, number, number, number, number, number] {
  const at = (y * width + x) * 4;
  const right = at + 4;
  const down = at + width * 4;
  const rx = rgba[right]! - rgba[at]!, gx = rgba[right + 1]! - rgba[at + 1]!, bx = rgba[right + 2]! - rgba[at + 2]!;
  const ry = rgba[down]! - rgba[at]!, gy = rgba[down + 1]! - rgba[at + 1]!, by = rgba[down + 2]! - rgba[at + 2]!;
  const yx = 0.299 * rx + 0.587 * gx + 0.114 * bx;
  const yy = 0.299 * ry + 0.587 * gy + 0.114 * by;
  const crx = (rx - yx) / 1.402, cbx = (bx - yx) / 1.772;
  const cry = (ry - yy) / 1.402, cby = (by - yy) / 1.772;
  return [yx, crx, cbx, yy, cry, cby];
}

function dot6(a: readonly number[], b: readonly number[], chromaOnly = false): number {
  if (chromaOnly) return a[1]! * b[1]! + a[2]! * b[2]! + a[4]! * b[4]! + a[5]! * b[5]!;
  return a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]! + a[3]! * b[3]! + a[4]! * b[4]! + a[5]! * b[5]!;
}

function extractRoiTaps(frame: CohortAlignedFrame, roi: CohortBox): CohortTap[] {
  const taps: CohortTap[] = [];
  const step = 5;
  const xEnd = roi.x + roi.width - DEKEL_MAX_SHIFT - 1;
  const yEnd = roi.y + roi.height - DEKEL_MAX_SHIFT - 1;
  for (let y = roi.y + DEKEL_MAX_SHIFT; y < yEnd; y += step) {
    for (let x = roi.x + DEKEL_MAX_SHIFT; x < xEnd; x += step) {
      let best: CohortTap | undefined;
      for (let yy = y; yy < Math.min(y + step, yEnd); yy++) {
        for (let xx = x; xx < Math.min(x + step, xEnd); xx++) {
          const vec = roiGradient(frame.rgba, frame.width, xx, yy);
          const power = dot6(vec, vec);
          if (power >= 48 && (!best || power > best.power)) best = { x: xx, y: yy, vec, power };
        }
      }
      if (best) taps.push(best);
    }
  }
  taps.sort((a, b) => b.power - a.power);
  return taps.slice(0, 256);
}

function extractConsensusTaps(frames: readonly CohortAlignedFrame[], roi: CohortBox): { taps: CohortTap[]; chromaOnly: boolean } {
  const kCount = frames.length;
  if (kCount < 3) return { taps: extractRoiTaps(frames[0]!, roi), chromaOnly: false };
  const chromaTaps: CohortTap[] = [];
  const fullTaps: CohortTap[] = [];
  const step = 4;
  const xEnd = roi.x + roi.width - DEKEL_MAX_SHIFT - 1;
  const yEnd = roi.y + roi.height - DEKEL_MAX_SHIFT - 1;
  const scratch = new Array<number>(kCount);
  for (let y = roi.y + DEKEL_MAX_SHIFT; y < yEnd; y += step) {
    for (let x = roi.x + DEKEL_MAX_SHIFT; x < xEnd; x += step) {
      let bestChroma: CohortTap | undefined;
      let bestFull: CohortTap | undefined;
      for (let yy = y; yy < Math.min(y + step, yEnd); yy++) {
        for (let xx = x; xx < Math.min(x + step, xEnd); xx++) {
          const vec: [number, number, number, number, number, number] = [0, 0, 0, 0, 0, 0];
          for (let d = 0; d < 6; d++) {
            for (let k = 0; k < kCount; k++) {
              scratch[k] = roiGradient(frames[k]!.rgba, frames[k]!.width, xx, yy)[d]!;
            }
            vec[d] = medianOf(scratch);
          }
          const cPower = dot6(vec, vec, true);
          if (cPower >= 36 && (!bestChroma || cPower > bestChroma.power)) {
            bestChroma = { x: xx, y: yy, vec, power: cPower };
          }
          const fPower = dot6(vec, vec, false);
          if (fPower >= 48 && (!bestFull || fPower > bestFull.power)) {
            bestFull = { x: xx, y: yy, vec, power: fPower };
          }
        }
      }
      if (bestChroma) chromaTaps.push(bestChroma);
      if (bestFull) fullTaps.push(bestFull);
    }
  }
  // Prefer Cr/Cb chroma gradients when strong: translucent ink luma flips sign between dark and light photos.
  if (chromaTaps.length >= 16) {
    chromaTaps.sort((a, b) => b.power - a.power);
    return { taps: chromaTaps.slice(0, 256), chromaOnly: true };
  }
  fullTaps.sort((a, b) => b.power - a.power);
  return { taps: fullTaps.slice(0, 256), chromaOnly: false };
}

function correlateTaps(taps: readonly CohortTap[], target: CohortAlignedFrame, dx: number, dy: number, chromaOnly: boolean): number {
  if (taps.length < 8) return 0;
  // Cap per-tap target power at 4x the consensus tap so a single crossing product seam cannot swamp NCC.
  let aa = 0, bb = 0, ab = 0;
  for (const tap of taps) {
    const other = roiGradient(target.rgba, target.width, tap.x + dx, tap.y + dy);
    const rawPower = dot6(other, other, chromaOnly);
    const scale = rawPower > 4 * tap.power && rawPower > 0 ? Math.sqrt((4 * tap.power) / rawPower) : 1;
    const weight = 1 / Math.max(1, tap.power / 6400);
    aa += weight * tap.power;
    bb += weight * rawPower * scale * scale;
    ab += weight * dot6(tap.vec, other, chromaOnly) * scale;
  }
  return aa > 0 && bb > 0 ? Math.min(1, ab / Math.sqrt(aa * bb)) : 0;
}

function alignToAnchor(anchorTaps: readonly CohortTap[], candidate: CohortAlignedFrame, chromaOnly: boolean) {
  if (candidate.dx !== undefined && candidate.dy !== undefined) {
    return { dx: candidate.dx, dy: candidate.dy, correlation: correlateTaps(anchorTaps, candidate, candidate.dx, candidate.dy, chromaOnly) };
  }
  let best = { dx: 0, dy: 0, correlation: correlateTaps(anchorTaps, candidate, 0, 0, chromaOnly) };
  if (best.correlation > 0.995) return best;
  for (let dy = -DEKEL_MAX_SHIFT; dy <= DEKEL_MAX_SHIFT; dy++) {
    for (let dx = -DEKEL_MAX_SHIFT; dx <= DEKEL_MAX_SHIFT; dx++) {
      if (dx === 0 && dy === 0) continue;
      const correlation = correlateTaps(anchorTaps, candidate, dx, dy, chromaOnly);
      if (correlation > best.correlation) best = { dx, dy, correlation };
    }
  }
  return best;
}

/**
 * Verify scene distinctness and opponent-gradient alignment across a candidate cohort.
 * Rejects duplicate copies of the same photograph and frames below the NCC threshold.
 */
export function verifyCohortAlignments(
  frames: readonly CohortAlignedFrame[],
  options: Pick<DekelCohortOptions, 'roi' | 'minCorrelation'> = {},
) {
  if (!frames.length) {
    return {
      roi: { x: 0, y: 0, width: 0, height: 0 },
      distinct: [] as CohortAlignedFrame[],
      aligned: [] as { frame: CohortAlignedFrame; dx: number; dy: number; correlation: number }[],
      duplicateRejections: 0,
      alignmentRejections: 0,
    };
  }
  const { width, height } = frames[0]!;
  const roi: CohortBox = options.roi ?? { x: 0, y: 0, width, height };
  const minCorrelation = options.minCorrelation ?? MIN_COHORT_NCC;
  const seenScenes = new Set<string>();
  const seenDigests = new Set<string>();
  const distinct: CohortAlignedFrame[] = [];
  let duplicateRejections = 0;
  for (const frame of frames) {
    if (frame.width !== width || frame.height !== height || frame.rgba.length !== width * height * 4) {
      throw new Error(`Cohort frame dimensions mismatch for ${frame.id}.`);
    }
    const digest = frameSceneKey(frame, roi);
    const sceneLabel = frame.scene;
    if (seenDigests.has(digest) || (sceneLabel !== undefined && seenScenes.has(sceneLabel))) {
      duplicateRejections++;
      continue;
    }
    seenDigests.add(digest);
    if (sceneLabel !== undefined) seenScenes.add(sceneLabel);
    distinct.push(frame);
  }
  if (!distinct.length) {
    return { roi, distinct, aligned: [], duplicateRejections, alignmentRejections: 0 };
  }
  const { taps: consensusTaps, chromaOnly } = extractConsensusTaps(distinct, roi);
  const aligned: { frame: CohortAlignedFrame; dx: number; dy: number; correlation: number }[] = [];
  if (consensusTaps.length >= 8) {
    for (const frame of distinct) {
      const matchResult = alignToAnchor(consensusTaps, frame, chromaOnly);
      if (matchResult.correlation >= minCorrelation) {
        aligned.push({ frame, ...matchResult });
      }
    }
  }
  const alignmentRejections = distinct.length - aligned.length;
  return { roi, distinct, aligned, duplicateRejections, alignmentRejections };
}

function relaxRgbInterior(
  values: [Float32Array, Float32Array, Float32Array],
  unknown: Uint32Array,
  width: number,
  height: number,
  sweeps = 80,
) {
  const lastRow = width * (height - 1);
  const omega = 1.55;
  for (let sweep = 0; sweep < sweeps; sweep++) {
    const step = sweep % 2 ? -1 : 1;
    let maxChange = 0;
    for (let j = step > 0 ? 0 : unknown.length - 1; j >= 0 && j < unknown.length; j += step) {
      const i = unknown[j]!;
      const x = i % width;
      for (let c = 0; c < 3; c++) {
        const plane = values[c]!;
        let sum = 0, count = 0;
        if (x > 0) { sum += plane[i - 1]!; count++; }
        if (x + 1 < width) { sum += plane[i + 1]!; count++; }
        if (i >= width) { sum += plane[i - width]!; count++; }
        if (i < lastRow) { sum += plane[i + width]!; count++; }
        const target = sum / count;
        const next = plane[i]! + omega * (target - plane[i]!);
        const diff = Math.abs(next - plane[i]!);
        if (diff > maxChange) maxChange = diff;
        plane[i] = next;
      }
    }
    if (maxChange < 0.03) break;
  }
}

function integrateGradientMedian(
  gx: readonly [Float32Array, Float32Array, Float32Array],
  gy: readonly [Float32Array, Float32Array, Float32Array],
  width: number,
  height: number,
): [Float32Array, Float32Array, Float32Array] {
  const pixels = width * height;
  const out: [Float32Array, Float32Array, Float32Array] = [
    new Float32Array(pixels), new Float32Array(pixels), new Float32Array(pixels),
  ];
  const div: [Float32Array, Float32Array, Float32Array] = [
    new Float32Array(pixels), new Float32Array(pixels), new Float32Array(pixels),
  ];
  for (let c = 0; c < 3; c++) {
    const gxc = gx[c]!, gyc = gy[c]!, dc = div[c]!;
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const i = y * width + x;
        dc[i] = (gxc[i]! - gxc[i - 1]!) + (gyc[i]! - gyc[i - width]!);
      }
    }
  }
  // Small screening term suppresses low-frequency drift from non-conservative median gradients.
  const screen = 0.015;
  const invDiag = 1 / (4 + screen);
  const omega = 1.65;
  for (let iter = 0; iter < 100; iter++) {
    let maxChange = 0;
    for (let c = 0; c < 3; c++) {
      const u = out[c]!, d = div[c]!;
      for (let y = 1; y < height - 1; y++) {
        for (let x = 1; x < width - 1; x++) {
          const i = y * width + x;
          const target = invDiag * (u[i - 1]! + u[i + 1]! + u[i - width]! + u[i + width]! - d[i]!);
          const next = u[i]! + omega * (target - u[i]!);
          const change = Math.abs(next - u[i]!);
          if (change > maxChange) maxChange = change;
          u[i] = next;
        }
      }
    }
    if (maxChange < 0.02) break;
  }
  return out;
}

/**
 * Invert one aligned frame using a verified Dekel cohort estimate in gamma-encoded sRGB,
 * keeping exterior, protected, and alpha bytes untouched.
 */
export function unmixDekelCohortFrame(
  frame: CohortAlignedFrame,
  estimate: DekelCohortEstimate,
  options: Pick<DekelCohortOptions, 'authorizedMask' | 'protectedMask'> & { readonly dx?: number; readonly dy?: number } = {},
): Uint8Array {
  const { width, height, rgba } = frame;
  const { roi, mask, alphaY, alphaChroma, inkRgb } = estimate;
  const offset = estimate.offsets.get(frame.id);
  const dx = options.dx ?? offset?.dx ?? frame.dx ?? 0;
  const dy = options.dy ?? offset?.dy ?? frame.dy ?? 0;
  const out = rgba.slice();
  const rw = roi.width, rh = roi.height;
  for (let ry = 0; ry < rh; ry++) {
    for (let rx = 0; rx < rw; rx++) {
      const i = ry * rw + rx;
      if (!mask[i]) continue;
      const aY = alphaY[i]!, aC = alphaChroma[i]!;
      if (aY < 0.025 && aC < 0.025) continue;
      const fx = roi.x + rx + dx;
      const fy = roi.y + ry + dy;
      if (fx < 0 || fx >= width || fy < 0 || fy >= height) continue;
      const p = fy * width + fx;
      if (options.authorizedMask && options.authorizedMask[p] !== 255) continue;
      if (options.protectedMask?.[p]) continue;
      const base = p * 4;
      if (rgba[base + 3] !== 255) continue;
      const [obsY, obsCr, obsCb] = rgbToYCrCb(rgba[base]!, rgba[base + 1]!, rgba[base + 2]!);
      const [inkY, inkCr, inkCb] = rgbToYCrCb(inkRgb[i * 3]!, inkRgb[i * 3 + 1]!, inkRgb[i * 3 + 2]!);
      const cleanY = (obsY - aY * inkY) / Math.max(0.12, 1 - aY);
      const cleanCr = (obsCr - aC * inkCr) / Math.max(0.12, 1 - aC);
      const cleanCb = (obsCb - aC * inkCb) / Math.max(0.12, 1 - aC);
      const [r, g, b] = yCrCbToRgb(cleanY, cleanCr, cleanCb);
      out[base] = r;
      out[base + 1] = g;
      out[base + 2] = b;
    }
  }
  return out;
}

/**
 * Multi-photo Dekel median watermark estimator gated strictly on K >= 6 verified alignments.
 * Falls back automatically to single-photo physics below K = 6 so low-K breakdown cannot corrupt pixels.
 */
export function estimateDekelCohortOverlay(
  frames: readonly CohortAlignedFrame[],
  options: DekelCohortOptions = {},
): DekelCohortResult {
  const requiredAlignments = Math.max(MIN_COHORT_ALIGNMENTS, options.minAlignments ?? MIN_COHORT_ALIGNMENTS);
  const { roi, distinct, aligned, duplicateRejections, alignmentRejections } = verifyCohortAlignments(frames, options);
  let adversarialRejected = duplicateRejections + alignmentRejections;

  const fallback = (reason: CohortFallbackReason): DekelCohortResult => {
    if (frames.length >= 2 && (reason === 'below-min-cohort-size' || reason === 'duplicate-scenes-below-min')) {
      adversarialRejected++;
    }
    const outputs = new Map<string, Uint8Array>();
    for (const frame of frames) {
      outputs.set(frame.id, options.singlePhotoFallback ? options.singlePhotoFallback(frame, reason) : frame.rgba.slice());
    }
    return {
      mode: 'single-photo-fallback',
      estimate: null,
      outputs,
      stats: {
        reached: 1,
        inputFrames: frames.length,
        distinctScenes: distinct.length,
        verifiedAlignments: aligned.length,
        requiredAlignments,
        cohortTriggered: 0,
        fallbackTriggered: frames.length,
        adversarialRejected,
        reason,
      },
    };
  };

  if (frames.length < requiredAlignments) return fallback('below-min-cohort-size');
  if (distinct.length < requiredAlignments) return fallback('duplicate-scenes-below-min');
  if (aligned.length < requiredAlignments) return fallback('low-alignment-correlation');

  const rw = roi.width, rh = roi.height, pixels = rw * rh;
  const kCount = aligned.length;
  const gxMed: [Float32Array, Float32Array, Float32Array] = [new Float32Array(pixels), new Float32Array(pixels), new Float32Array(pixels)];
  const gyMed: [Float32Array, Float32Array, Float32Array] = [new Float32Array(pixels), new Float32Array(pixels), new Float32Array(pixels)];
  const edgeSeed = new Uint8Array(pixels);
  const scratch = new Array<number>(kCount);

  const sampleChannel = (member: { frame: CohortAlignedFrame; dx: number; dy: number }, rx: number, ry: number, c: number) => {
    const fx = Math.max(0, Math.min(member.frame.width - 1, roi.x + rx + member.dx));
    const fy = Math.max(0, Math.min(member.frame.height - 1, roi.y + ry + member.dy));
    return member.frame.rgba[(fy * member.frame.width + fx) * 4 + c]!;
  };

  for (let ry = 0; ry < rh; ry++) {
    for (let rx = 0; rx < rw; rx++) {
      const i = ry * rw + rx;
      let edgePower = 0;
      for (let c = 0; c < 3; c++) {
        if (rx + 1 < rw) {
          for (let k = 0; k < kCount; k++) {
            const m = aligned[k]!;
            scratch[k] = sampleChannel(m, rx + 1, ry, c) - sampleChannel(m, rx, ry, c);
          }
          const medX = medianOf(scratch);
          gxMed[c]![i] = medX;
          edgePower = Math.max(edgePower, Math.abs(medX));
        }
        if (ry + 1 < rh) {
          for (let k = 0; k < kCount; k++) {
            const m = aligned[k]!;
            scratch[k] = sampleChannel(m, rx, ry + 1, c) - sampleChannel(m, rx, ry, c);
          }
          const medY = medianOf(scratch);
          gyMed[c]![i] = medY;
          edgePower = Math.max(edgePower, Math.abs(medY));
        }
      }
      if (edgePower >= 6) {
        edgeSeed[i] = 1;
        if (rx + 1 < rw) edgeSeed[i + 1] = 1;
        if (ry + 1 < rh) edgeSeed[i + rw] = 1;
      }
    }
  }

  const field = integrateGradientMedian(gxMed, gyMed, rw, rh);
  const mag = new Float32Array(pixels);
  let maxMag = 0;
  for (let i = 0; i < pixels; i++) {
    const fr = field[0][i]!, fg = field[1][i]!, fb = field[2][i]!;
    const v = Math.max(Math.abs(fr), Math.abs(fg), Math.abs(fb), Math.abs(fr - fg), Math.abs(fr - fb), Math.abs(fg - fb));
    mag[i] = v;
    if (v > maxMag) maxMag = v;
  }
  if (maxMag < 12) return fallback('insufficient-overlay-support');

  const floodThreshold = Math.max(8, 0.20 * maxMag);
  const connected = new Uint8Array(pixels);
  const queue: number[] = [];
  for (let i = 0; i < pixels; i++) {
    if (edgeSeed[i] && mag[i]! >= floodThreshold) {
      connected[i] = 255;
      queue.push(i);
    }
  }
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head]!;
    const x = i % rw;
    const y = (i - x) / rw;
    const neighbors = [x > 0 ? i - 1 : -1, x + 1 < rw ? i + 1 : -1, y > 0 ? i - rw : -1, y + 1 < rh ? i + rw : -1];
    for (const next of neighbors) {
      if (next >= 0 && !connected[next] && mag[next]! >= floodThreshold) {
        connected[next] = 255;
        queue.push(next);
      }
    }
  }
  if (queue.length < 16 || queue.length > pixels * 0.75) return fallback('insufficient-overlay-support');

  // Dilate 2 px to cover baked 4:2:0 chroma transitions around sharp luma edges.
  const support = new Uint8Array(pixels);
  const unknownList: number[] = [];
  for (let ry = 0; ry < rh; ry++) {
    for (let rx = 0; rx < rw; rx++) {
      const i = ry * rw + rx;
      let hit = false;
      for (let yy = Math.max(0, ry - 2); yy <= Math.min(rh - 1, ry + 2) && !hit; yy++) {
        for (let xx = Math.max(0, rx - 2); xx <= Math.min(rw - 1, rx + 2); xx++) {
          if (connected[yy * rw + xx]) { hit = true; break; }
        }
      }
      if (hit) {
        support[i] = 255;
        unknownList.push(i);
      }
    }
  }
  const unknown = Uint32Array.from(unknownList);

  const backgrounds: [Float32Array, Float32Array, Float32Array][] = aligned.map(member => {
    const planes: [Float32Array, Float32Array, Float32Array] = [
      new Float32Array(pixels), new Float32Array(pixels), new Float32Array(pixels),
    ];
    let sumR = 0, sumG = 0, sumB = 0, cleanCount = 0;
    for (let ry = 0; ry < rh; ry++) {
      for (let rx = 0; rx < rw; rx++) {
        const i = ry * rw + rx;
        if (support[i]) continue;
        const r = sampleChannel(member, rx, ry, 0);
        const g = sampleChannel(member, rx, ry, 1);
        const b = sampleChannel(member, rx, ry, 2);
        planes[0][i] = r; planes[1][i] = g; planes[2][i] = b;
        sumR += r; sumG += g; sumB += b; cleanCount++;
      }
    }
    const avgR = cleanCount ? sumR / cleanCount : 128;
    const avgG = cleanCount ? sumG / cleanCount : 128;
    const avgB = cleanCount ? sumB / cleanCount : 128;
    for (const i of unknown) {
      planes[0][i] = avgR; planes[1][i] = avgG; planes[2][i] = avgB;
    }
    relaxRgbInterior(planes, unknown, rw, rh);
    return planes;
  });

  // Bracket smooth exterior substrate anchors along horizontal/vertical chords to avoid attenuation bias.
  const bracketSubstrate = (
    member: { frame: CohortAlignedFrame; dx: number; dy: number },
    rx: number,
    ry: number,
  ): [number, number, number] | null => {
    const maxSpan = 22;
    let lx = rx - 1;
    while (lx >= Math.max(0, rx - maxSpan) && support[ry * rw + lx]) lx--;
    let rrx = rx + 1;
    while (rrx <= Math.min(rw - 1, rx + maxSpan) && support[ry * rw + rrx]) rrx++;
    const hasH = lx >= Math.max(0, rx - maxSpan) && !support[ry * rw + lx]
      && rrx <= Math.min(rw - 1, rx + maxSpan) && !support[ry * rw + rrx];
    let hDiff = Infinity;
    let hRgb: [number, number, number] | null = null;
    if (hasH) {
      const l0 = sampleChannel(member, lx, ry, 0), r0 = sampleChannel(member, rrx, ry, 0);
      const l1 = sampleChannel(member, lx, ry, 1), r1 = sampleChannel(member, rrx, ry, 1);
      const l2 = sampleChannel(member, lx, ry, 2), r2 = sampleChannel(member, rrx, ry, 2);
      hDiff = Math.max(Math.abs(l0 - r0), Math.abs(l1 - r1), Math.abs(l2 - r2));
      const t = (rx - lx) / (rrx - lx);
      hRgb = [l0 + t * (r0 - l0), l1 + t * (r1 - l1), l2 + t * (r2 - l2)];
    }
    let uy = ry - 1;
    while (uy >= Math.max(0, ry - maxSpan) && support[uy * rw + rx]) uy--;
    let dy2 = ry + 1;
    while (dy2 <= Math.min(rh - 1, ry + maxSpan) && support[dy2 * rw + rx]) dy2++;
    const hasV = uy >= Math.max(0, ry - maxSpan) && !support[uy * rw + rx]
      && dy2 <= Math.min(rh - 1, ry + maxSpan) && !support[dy2 * rw + rx];
    let vDiff = Infinity;
    let vRgb: [number, number, number] | null = null;
    if (hasV) {
      const u0 = sampleChannel(member, rx, uy, 0), d0 = sampleChannel(member, rx, dy2, 0);
      const u1 = sampleChannel(member, rx, uy, 1), d1 = sampleChannel(member, rx, dy2, 1);
      const u2 = sampleChannel(member, rx, uy, 2), d2 = sampleChannel(member, rx, dy2, 2);
      vDiff = Math.max(Math.abs(u0 - d0), Math.abs(u1 - d1), Math.abs(u2 - d2));
      const t = (ry - uy) / (dy2 - uy);
      vRgb = [u0 + t * (d0 - u0), u1 + t * (d1 - u1), u2 + t * (d2 - u2)];
    }
    if (Math.min(hDiff, vDiff) > 14) return null;
    return hDiff <= vDiff ? hRgb : vRgb;
  };

  // Fit core opacity and ink colour strictly on eroded interior pixels (excluding antialiased rims).
  const isErodedCore = (i: number) => {
    if (!connected[i]) return false;
    const x = i % rw, y = (i - x) / rw;
    if (x <= 0 || x >= rw - 1 || y <= 0 || y >= rh - 1) return false;
    return Boolean(connected[i - 1] && connected[i + 1] && connected[i - rw] && connected[i + rw]);
  };
  const erodedMags: number[] = [];
  for (const i of unknown) if (isErodedCore(i)) erodedMags.push(mag[i]!);
  const coreThreshold = erodedMags.length >= 16
    ? Math.max(8, medianOf(erodedMags) * 0.78)
    : Math.max(8, 0.70 * maxMag);
  const coreAlphas: number[] = [];
  const coreR: number[] = [], coreG: number[] = [], coreB: number[] = [];
  const perPixelInk = new Float32Array(pixels * 3);
  const perPixelCoreAlpha = new Float32Array(pixels);
  for (const i of unknown) {
    if (!isErodedCore(i) || mag[i]! < coreThreshold) continue;
    const rx = i % rw, ry = (i - rx) / rw;
    const bracketed: { k: number; bg: [number, number, number]; luma: number }[] = [];
    for (let k = 0; k < kCount; k++) {
      const bg = bracketSubstrate(aligned[k]!, rx, ry);
      if (bg) bracketed.push({ k, bg, luma: bg[0] + bg[1] + bg[2] });
    }
    if (bracketed.length < 4) continue;
    bracketed.sort((a, b) => a.luma - b.luma);
    const pairAlphas: number[] = [];
    const half = Math.floor(bracketed.length / 2);
    for (let pair = 0; pair < half; pair++) {
      const lo = bracketed[pair]!, hi = bracketed[bracketed.length - 1 - pair]!;
      let cov = 0, power = 0;
      for (let c = 0; c < 3; c++) {
        const db = hi.bg[c]! - lo.bg[c]!;
        const di = sampleChannel(aligned[hi.k]!, rx, ry, c) - sampleChannel(aligned[lo.k]!, rx, ry, c);
        cov += db * di;
        power += db * db;
      }
      if (power >= 3 * 20 ** 2) {
        pairAlphas.push(Math.max(0.05, Math.min(0.92, 1 - cov / power)));
      }
    }
    if (!pairAlphas.length) continue;
    const aEst = medianOf(pairAlphas);
    perPixelCoreAlpha[i] = aEst;
    coreAlphas.push(aEst);
    const estC: [number[], number[], number[]] = [[], [], []];
    for (const item of bracketed) {
      for (let c = 0; c < 3; c++) {
        estC[c]!.push((sampleChannel(aligned[item.k]!, rx, ry, c) - (1 - aEst) * item.bg[c]!) / aEst);
      }
    }
    const ir = Math.max(0, Math.min(255, medianOf(estC[0])));
    const ig = Math.max(0, Math.min(255, medianOf(estC[1])));
    const ib = Math.max(0, Math.min(255, medianOf(estC[2])));
    perPixelInk[i * 3] = ir; perPixelInk[i * 3 + 1] = ig; perPixelInk[i * 3 + 2] = ib;
    coreR.push(ir); coreG.push(ig); coreB.push(ib);
  }
  if (coreAlphas.length < 12) return fallback('insufficient-overlay-support');

  const globalOpacity = medianOf(coreAlphas);
  const meanInkRgb: readonly [number, number, number] = [medianOf(coreR), medianOf(coreG), medianOf(coreB)];
  const madInk = Math.max(
    medianOf(coreR.map(v => Math.abs(v - meanInkRgb[0]))),
    medianOf(coreG.map(v => Math.abs(v - meanInkRgb[1]))),
    medianOf(coreB.map(v => Math.abs(v - meanInkRgb[2]))),
  );
  const singleInk = madInk <= 14;

  const inkRgb = new Float32Array(pixels * 3);
  const alphaY = new Float32Array(pixels);
  const alphaChroma = new Float32Array(pixels);
  const mask = new Uint8Array(pixels);

  for (const i of unknown) {
    const rx = i % rw, ry = (i - rx) / rw;
    const ir = singleInk || !perPixelCoreAlpha[i] ? meanInkRgb[0] : perPixelInk[i * 3]!;
    const ig = singleInk || !perPixelCoreAlpha[i] ? meanInkRgb[1] : perPixelInk[i * 3 + 1]!;
    const ib = singleInk || !perPixelCoreAlpha[i] ? meanInkRgb[2] : perPixelInk[i * 3 + 2]!;
    inkRgb[i * 3] = ir; inkRgb[i * 3 + 1] = ig; inkRgb[i * 3 + 2] = ib;
    const [inkY, inkCr, inkCb] = rgbToYCrCb(ir, ig, ib);
    const yVotesBracketed: { value: number; weight: number }[] = [];
    const cVotesBracketed: { value: number; weight: number }[] = [];
    const yVotesAll: { value: number; weight: number }[] = [];
    const cVotesAll: { value: number; weight: number }[] = [];
    for (let k = 0; k < kCount; k++) {
      const bracketedBg = bracketSubstrate(aligned[k]!, rx, ry);
      const bk = backgrounds[k]!;
      const bgR = bracketedBg ? bracketedBg[0] : bk[0][i]!;
      const bgG = bracketedBg ? bracketedBg[1] : bk[1][i]!;
      const bgB = bracketedBg ? bracketedBg[2] : bk[2][i]!;
      const [bgY, bgCr, bgCb] = rgbToYCrCb(bgR, bgG, bgB);
      const [obsY, obsCr, obsCb] = rgbToYCrCb(
        sampleChannel(aligned[k]!, rx, ry, 0),
        sampleChannel(aligned[k]!, rx, ry, 1),
        sampleChannel(aligned[k]!, rx, ry, 2),
      );
      const dY = inkY - bgY;
      if (Math.abs(dY) >= 24) {
        const sample = { value: Math.max(0, Math.min(0.88, (obsY - bgY) / dY)), weight: dY * dY };
        yVotesAll.push(sample);
        if (bracketedBg) yVotesBracketed.push(sample);
      }
      const dCr = inkCr - bgCr, dCb = inkCb - bgCb;
      const cPow = dCr * dCr + dCb * dCb;
      if (cPow >= 14 * 14) {
        const sample = { value: Math.max(0, Math.min(0.88, ((obsCr - bgCr) * dCr + (obsCb - bgCb) * dCb) / cPow)), weight: cPow };
        cVotesAll.push(sample);
        if (bracketedBg) cVotesBracketed.push(sample);
      }
    }
    const yVotes = yVotesBracketed.length >= 3 ? yVotesBracketed : yVotesAll;
    const cVotes = cVotesBracketed.length >= 3 ? cVotesBracketed : cVotesAll;
    const aC = cVotes.length >= 3 ? weightedTrimmedEstimate(cVotes) : (yVotes.length >= 3 ? weightedTrimmedEstimate(yVotes) : 0);
    // Inside solid eroded cores, luma and chroma share the true scalar opacity without 4:2:0 rim spread.
    const rawAY = yVotes.length >= 4 ? weightedTrimmedEstimate(yVotes) : aC;
    const aY = singleInk && isErodedCore(i) && Math.abs(aC - globalOpacity) < 0.10 ? globalOpacity : rawAY;
    const finalAC = singleInk && isErodedCore(i) && Math.abs(aC - globalOpacity) < 0.10 ? globalOpacity : aC;
    if (Math.max(aY, finalAC) >= 0.025) {
      alphaY[i] = aY;
      alphaChroma[i] = finalAC;
      mask[i] = 255;
    }
  }

  const offsets = new Map<string, { readonly dx: number; readonly dy: number; readonly correlation: number }>();
  for (const member of aligned) {
    offsets.set(member.frame.id, { dx: member.dx, dy: member.dy, correlation: member.correlation });
  }
  const estimate: DekelCohortEstimate = {
    roi,
    mask,
    alphaY,
    alphaChroma,
    inkRgb,
    meanInkRgb,
    opacity: globalOpacity,
    verifiedDistinctScenes: aligned.length,
    alignedIds: aligned.map(m => m.frame.id),
    offsets,
  };
  const outputs = new Map<string, Uint8Array>();
  for (const frame of frames) {
    const matchInfo = offsets.get(frame.id);
    if (matchInfo) {
      outputs.set(frame.id, unmixDekelCohortFrame(frame, estimate, {
        authorizedMask: options.authorizedMask,
        protectedMask: options.protectedMask,
        dx: matchInfo.dx,
        dy: matchInfo.dy,
      }));
    } else {
      outputs.set(frame.id, options.singlePhotoFallback ? options.singlePhotoFallback(frame, 'low-alignment-correlation') : frame.rgba.slice());
    }
  }
  return {
    mode: 'dekel-cohort',
    estimate,
    outputs,
    stats: {
      reached: 1,
      inputFrames: frames.length,
      distinctScenes: distinct.length,
      verifiedAlignments: aligned.length,
      requiredAlignments,
      cohortTriggered: aligned.length,
      fallbackTriggered: frames.length - aligned.length,
      adversarialRejected,
      reason: 'admitted',
    },
  };
}
