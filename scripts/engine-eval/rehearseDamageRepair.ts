/** Exercise the checked-out host repair ladder on deterministic post-draft inputs. */
import { homedir } from 'node:os';
import * as jpeg from 'jpeg-js';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, join, parse, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { inflateSync } from 'node:zlib';
import { runLayerProgramFlow } from '@/automationRuntime/generalImage/layerProgramFlow';
import { buildDamageSourceExclusion, rgbDistance } from '@/lib/automation/generalImage/damageDetectors';
import { sliceDestinationRoi } from '@/lib/automation/generalImage/detailTransfer';
import { measureGenerativeHallucination } from '@/lib/automation/generalImage/generativeHallucination';
import { buildLayerProgramOperationRaster, renderNativeLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
import type { LayerProgram, NormRect, PartAtlas, Primitive, Raster, RgbCrop, RunSourceFn } from '@/lib/automation/generalImage/layerProgramTypes';
import { projectWriteScope } from '@/lib/automation/generalImage/matteExpr';
import { NORM_RECT_GRID, normRectToPixelRect } from '@/lib/automation/generalImage/measuredVerification';
import { computePhotoPhysicsProfile, encodedLuma } from '@/lib/automation/generalImage/photoPhysicsProfile';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  CALIBRATED_PRIMITIVE_CALIBRATION as calibration,
  mergeDeltaReviewVerdict,
  programLayerKindMap,
  reviewFindingsToDoubts,
  synthesizeVerdict,
  type ReviewModelFinding,
} from '@/lib/automation/generalImage/reviewContract';
import { runSourceWithContext } from '@/lib/automation/generalImage/sources/runSource';
import type { GenerativeSourceRequest } from '@/lib/automation/generalImage/sources/types';
import { boundedRepairDelta, PAID_SURGICAL_REPAIR_RUNG, repairSurgicalDamage } from '@/lib/automation/generalImage/surgicalRepair';
import { downsampleWholePhotoRgba } from '@/lib/automation/generalImage/wholePhotoScale';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageServiceResult } from '@/lib/automation/generalImage/types';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import {
  createGeminiFullFrameImageService,
  GEMINI_IMAGE_DEFAULT_MODEL,
  GEMINI_IMAGE_MIN_RESERVATION_MICROS,
  selectGeminiFullFramePlan,
  type GeminiImageService,
} from '../generalImageWorker/geminiImageService';
import { GEMINI_SURGICAL_FOCUS_LIMITS, measureGeminiFocusWindowAnchors } from '../generalImageWorker/geminiFrameMapping';
import { ImageServiceFailure } from '../generalImageWorker/imageServiceFailure';
import { isEntryModule } from '../lib/isEntryModule';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Damage Bank and Repair Measurements — Development-case admission, damage metrics, repair collars, and scaled cases.
//   2. Replay Grounding and Masks — Scene atlas and stroke coverage for deterministic replay.
//   3. Surgical Receipts and Spend Limits — Crop and rejection records, reservation types, and the live ledger.
//   4. Surgical Context and Dispatch — Development context crops, deterministic mock context, and live surgical requests.
//   5. Surgical Rejection Diagnosis — Repair metrics and evidence for explaining rejected candidates.
//   6. Case Replay — Repair execution and optional crop strips.
//   7. Rehearsal Summary and CLI — Aggregate results, artifact paths, and command-line execution.
// Search for "── N." to jump. Readers that parse this file as text: none.

// ── 1. Damage Bank and Repair Measurements ─────────────────────────────────────
const findingPrimitives = {
  'chroma-sliver-ghost': 'edit-effect',
  'knockout-shadow-cloud': 'surface',
  'broken-rail-and-junction': 'seam',
  'silhouette-notch-and-seam-step': 'seam',
  'erased-and-duplicated-hardware': 'protected-detail',
  'wiped-grain-and-rim-halo': 'surface',
  'clean-sham': null,
} as const satisfies Readonly<Record<string, Primitive | null>>;
type Family = keyof typeof findingPrimitives;

interface CaseRecord {
  readonly id: string;
  readonly family: Family;
  readonly scene: Readonly<{
    split: 'fit' | 'test';
    scale: 'native' | 'vendor';
    photo?: string;
    photo_sha256?: string;
    photo_size?: readonly [number, number];
    origin?: readonly [number, number];
  }>;
  readonly sha256: string;
  readonly components: readonly string[];
  readonly insideRgbMae: number;
  readonly defectPixels: number;
}

export interface DevelopmentContextFrame {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
  readonly roiOffsetX: number;
  readonly roiOffsetY: number;
}

interface Bank {
  readonly version: number;
  readonly roiSize: readonly [number, number];
  readonly bankSha256: string;
  readonly cases: readonly CaseRecord[];
}

interface RepairCase {
  readonly row: CaseRecord;
  readonly source: Raster;
  readonly truth: Raster;
  readonly draft: Raster;
  readonly overlay: Uint8Array;
  readonly authorized: Uint8Array;
  readonly protected: Uint8Array;
  readonly defect: Uint8Array;
  readonly repairCollar: Uint8Array;
}

const forbidden = /holdout|heldout|held[-_]out|engine-baselines/i;
const expectedCounts = { cases: 168, perSplitFamilyScale: 6 };
const layerId = 'fixture-removal';
const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');

async function developmentPath(raw: string): Promise<string> {
  const absolute = resolve(raw);
  if (forbidden.test(raw) || forbidden.test(absolute)) throw new Error('Repair replay accepts development paths only.');
  const root = parse(absolute).root;
  let component = root;
  for (const segment of absolute.slice(root.length).split(sep).filter(Boolean)) {
    component = join(component, segment);
    if ((await lstat(component)).isSymbolicLink()) {
      throw new Error('Repair replay accepts only direct development paths.');
    }
  }
  const resolved = await realpath(absolute);
  if (forbidden.test(resolved)) throw new Error('Repair replay accepts development paths only.');
  return resolved;
}

async function readBank(directory: string): Promise<Bank> {
  const bank = JSON.parse(await readFile(await developmentPath(join(directory, 'manifest.json')), 'utf8')) as Bank;
  const counts = new Map<string, number>();
  if (bank.version !== 1 || bank.roiSize[0] !== 256 || bank.roiSize[1] !== 256
    || bank.cases.length !== expectedCounts.cases || !/^[a-f0-9]{64}$/.test(bank.bankSha256)) {
    throw new Error('Expected the complete version 1 damage bank.');
  }
  for (const item of bank.cases) {
    const { id, family, sha256: digest, scene: { split, scale } } = item;
    if (!/^(fit|test)-(vendor|native)-0[1-6]-[a-z-]+$/.test(id) || !Object.hasOwn(findingPrimitives, family)
      || !id.startsWith(`${split}-${scale}-`) || !id.endsWith(`-${family}`) || !/^[a-f0-9]{64}$/.test(digest)
      || item.components.length !== (family === 'clean-sham' ? 0 : family === 'chroma-sliver-ghost'
        || family === 'broken-rail-and-junction' ? 1 : 2)) {
      throw new Error('Unexpected damage-bank case metadata.');
    }
    const key = `${split}/${scale}/${family}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  if (new Set(bank.cases.map(row => row.id)).size !== expectedCounts.cases
    || counts.size !== Object.keys(findingPrimitives).length * 4
    || Array.from(counts.values()).some(count => count !== expectedCounts.perSplitFamilyScale)) {
    throw new Error('Expected unique, balanced damage-bank cases.');
  }
  return bank;
}

async function readCase(directory: string, row: CaseRecord, [width, height]: Bank['roiSize']): Promise<RepairCase> {
  const path = await developmentPath(join(directory, `${row.id}.bin.z`));
  const pixels = width * height;
  const length = pixels * (16 + row.components.length);
  const raw = inflateSync(await readFile(path), { maxOutputLength: length });
  if (raw.length !== length || sha256(raw) !== row.sha256) throw new Error(`${row.id}: corrupt ROI payload.`);
  const bytes = (start: number, end: number) => new Uint8Array(raw.subarray(pixels * start, pixels * end));
  const raster = (index: number): Raster => ({ width, height, data: bytes(index, index + 4) });
  const mask = (index: number) => bytes(index, index + 1);
  const defect = mask(15);
  return {
    row, source: raster(0), truth: raster(4), draft: raster(8), overlay: mask(12), authorized: mask(13), protected: mask(14),
    defect, repairCollar: repairCollar(defect, width, height),
  };
}

function compareRepair(item: RepairCase, after: Raster, collar = item.repairCollar) {
  if (after.width !== item.draft.width || after.height !== item.draft.height) throw new Error('Repair changed the grid.');
  let defectCount = 0;
  let defectSum = 0;
  let authorizedCount = 0;
  let authorizedSum = 0;
  let changedPixels = 0;
  let changedOutsideCollar = 0;
  let maxOutsideDelta = 0;
  let maxProtectedDelta = 0;
  let maxAlphaDelta = 0;
  for (let index = 0; index < item.defect.length; index++) {
    const offset = index * 4;
    let rgbError = 0;
    let repairDelta = 0;
    for (let channel = 0; channel < 3; channel++) {
      const current = after.data[offset + channel]!;
      rgbError += Math.abs(current - item.truth.data[offset + channel]!);
      repairDelta = Math.max(repairDelta, Math.abs(current - item.draft.data[offset + channel]!));
    }
    const alphaDelta = Math.abs(after.data[offset + 3]! - item.draft.data[offset + 3]!);
    maxAlphaDelta = Math.max(maxAlphaDelta, alphaDelta);
    const delta = Math.max(repairDelta, alphaDelta);
    if (delta > 0) {
      changedPixels++;
      if (!collar[index]) changedOutsideCollar++;
    }
    if (item.authorized[index]) {
      authorizedCount++;
      authorizedSum += rgbError;
    } else {
      maxOutsideDelta = Math.max(maxOutsideDelta, delta);
    }
    if (item.protected[index]) maxProtectedDelta = Math.max(maxProtectedDelta, delta);
    if (item.defect[index]) {
      defectCount++;
      defectSum += rgbError;
    }
  }
  return {
    insideRgbMae: defectCount ? defectSum / (defectCount * 3) : 0,
    authorizedRgbMae: authorizedSum / (authorizedCount * 3),
    changedPixels, changedOutsideCollar, maxOutsideDelta, maxProtectedDelta, maxAlphaDelta,
  };
}

function repairCollar(defect: Uint8Array, width: number, height: number, radius = 4): Uint8Array {
  const collar = new Uint8Array(defect.length);
  for (let index = 0; index < defect.length; index++) {
    if (!defect[index]) continue;
    const x = index % width;
    const y = Math.floor(index / width);
    for (let dy = -radius; dy <= radius; dy++) {
      if (y + dy < 0 || y + dy >= height) continue;
      const range = radius - Math.abs(dy);
      const start = (y + dy) * width;
      collar.fill(255, start + Math.max(0, x - range), start + Math.min(width, x + range + 1));
    }
  }
  return collar;
}

function findingBox(mask: Uint8Array, { width, height }: Raster): NormRect {
  let left = width;
  let top = height;
  let right = 0;
  let bottom = 0;
  for (let index = 0; index < mask.length; index++) {
    if (!mask[index]) continue;
    const x = index % width;
    const y = Math.floor(index / width);
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + 1);
    bottom = Math.max(bottom, y + 1);
  }
  return {
    left: Math.floor(left / width * NORM_RECT_GRID), right: Math.ceil(right / width * NORM_RECT_GRID),
    top: Math.floor(top / height * NORM_RECT_GRID), bottom: Math.ceil(bottom / height * NORM_RECT_GRID),
  };
}

const NATIVE_SCALE_FACTOR = 4;

function upsamplePlane(data: Uint8Array, width: number, height: number, channels: number): Uint8Array {
  const scale = NATIVE_SCALE_FACTOR;
  const rowBytes = width * scale * channels;
  const out = new Uint8Array(rowBytes * height * scale);
  for (let y = 0; y < height; y++) {
    const rowStart = y * scale * rowBytes;
    for (let x = 0; x < width * scale; x++) {
      const source = (y * width + Math.floor(x / scale)) * channels;
      for (let c = 0; c < channels; c++) out[rowStart + x * channels + c] = data[source + c]!;
    }
    for (let dy = 1; dy < scale; dy++) out.copyWithin(rowStart + dy * rowBytes, rowStart, rowStart + rowBytes);
  }
  return out;
}

function scaleCase(item: RepairCase): RepairCase {
  const { width, height } = item.source;
  const raster = ({ data }: Raster): Raster => ({
    width: width * NATIVE_SCALE_FACTOR, height: height * NATIVE_SCALE_FACTOR,
    data: upsamplePlane(data, width, height, 4),
  });
  const mask = (alpha: Uint8Array) => upsamplePlane(alpha, width, height, 1);
  return {
    row: item.row, source: raster(item.source), truth: raster(item.truth), draft: raster(item.draft),
    overlay: mask(item.overlay), authorized: mask(item.authorized), protected: mask(item.protected),
    defect: mask(item.defect), repairCollar: mask(item.repairCollar),
  };
}

// ── 2. Replay Grounding and Masks ──────────────────────────────────────────────
function atlasFor(item: RepairCase, parts: Map<string, Uint8Array>, nativeItem: RepairCase): PartAtlas {
  const { width, height } = item.source;
  const workingSize = { width, height };
  const nativeSize = { width: nativeItem.source.width, height: nativeItem.source.height };
  const nativeScale = nativeItem !== item;
  const nativeParts = new WeakMap<Uint8Array, Uint8Array>([
    [item.authorized, nativeItem.authorized], [item.protected, nativeItem.protected],
  ]);
  const nativeMask = (alpha: Uint8Array) => {
    const cached = nativeParts.get(alpha);
    if (cached) return cached;
    const scaled = upsamplePlane(alpha, width, height, 1);
    nativeParts.set(alpha, scaled);
    return scaled;
  };
  return {
    workingSize, nativeSize,
    getMask(ref, grid, roi) {
      const alpha = 'part' in ref ? parts.get(ref.part) : undefined;
      if (!alpha) return null;
      const native = nativeScale && grid === 'native-roi';
      const size = native ? nativeSize : workingSize;
      const mask = native ? nativeMask(alpha) : alpha;
      return roi ? projectWriteScope(mask, size, size, roi) : mask;
    },
    getMarkCore(_ref, grid, roi) {
      const native = grid === 'native-roi';
      const size = native ? nativeSize : workingSize;
      const overlay = native ? nativeItem.overlay : item.overlay;
      return roi ? projectWriteScope(overlay, size, size, roi) : overlay.slice();
    },
    ...(nativeScale ? {
      getPartMeta: ref => 'part' in ref && ref.part === 'target' ? {
        id: 'target', kind: 'mark', label: 'Printed mark',
        box: findingBox(item.authorized, item.source),
        coverage: item.authorized.reduce((sum, value) => sum + Number(Boolean(value)), 0) / (width * height),
        dominantRgb: [220, 36, 24], reliable: true, nativeMarkGrounded: true,
      } : null,
    } : {}),
    isReliable: ref => 'part' in ref && parts.has(ref.part),
    listPicks: () => [], listParts: () => [...parts.keys()],
  };
}

function strokeMask(near: NormRect, { width, height }: Raster): Uint8Array {
  const box = normRectToPixelRect(near, width, height);
  const alpha = new Uint8Array(width * height);
  for (let y = box.y; y < box.y + box.height; y++) {
    alpha.fill(255, y * width + box.x, y * width + box.x + box.width);
  }
  return alpha;
}

// ── 3. Surgical Receipts and Spend Limits ──────────────────────────────────────
export const DEFAULT_LIVE_SPEND_CAP_MICROS = 1_000_000;
export const LIVE_CALL_RESERVATION_MICROS = 120_000;
export const LIVE_SINGLE_CALL_ABORT_MICROS = 500_000;

export interface SurgicalCropReceipt {
  readonly cropX: number;
  readonly cropY: number;
  readonly cropWidth: number;
  readonly cropHeight: number;
  readonly carrierWidth: number;
  readonly carrierHeight: number;
  readonly upscaleX: number;
  readonly upscaleY: number;
  readonly maxUpscale: number;
  readonly maskPixels: number;
  readonly maskAreaFraction: number;
  readonly exteriorAnchorCount: number;
  readonly focusExteriorShare: number;
}

export interface LiveSpendLedgerEntry {
  readonly caseId: string;
  readonly family: Family;
  readonly status: 'ok' | 'provider-error' | 'cap-blocked';
  readonly dispatch: 'sent' | 'notSent' | 'unknown' | 'blocked';
  readonly costStatus: 'actual' | 'upper-bound' | 'reported' | 'estimated' | 'none';
  readonly chargedMicros: number;
  readonly settledAfterMicros: number;
  readonly elapsedMs: number;
  readonly usage?: GeneralImageServiceResult['usage'] | null;
  readonly measurements?: Readonly<Record<string, number>> | null;
  readonly surgicalCrop?: SurgicalCropReceipt | null;
  readonly error?: Readonly<{
    kind: string;
    reason?: string;
    diagnostic?: unknown;
    upstreamFailure?: unknown;
  }> | null;
}

export interface LiveSpendLedger {
  readonly capMicros: number;
  readonly reservationMicros: number;
  readonly singleCallAbortMicros: number;
  settledMicros: number;
  aborted: boolean;
  abortReason: string | null;
  readonly entries: LiveSpendLedgerEntry[];
}

export interface SurgicalRejectionDiagnosis {
  readonly stage: 'budget' | 'provider' | 'witness' | 'hallucination' | 'rank-threshold' | 'post-check';
  readonly reason: string;
  readonly rawCandidateInsideMae?: number;
  readonly checkpointInsideMae?: number;
  readonly witnessTargetBefore?: number;
  readonly witnessTargetAfter?: number;
  readonly witnessTargetRatio?: number;
  readonly improvedPixels?: number;
  readonly changedPixels?: number;
  readonly peakDelta?: number;
  readonly detail?: unknown;
}

export interface LiveSurgicalContext {
  readonly service: GeminiImageService;
  readonly serviceStatus: Awaited<ReturnType<GeminiImageService['status']>>;
  readonly ledger: LiveSpendLedger;
}

class LiveBudgetCapError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LiveBudgetCapError';
  }
}

export function createLiveSpendLedger(
  capMicros = DEFAULT_LIVE_SPEND_CAP_MICROS,
  reservationMicros = LIVE_CALL_RESERVATION_MICROS,
  singleCallAbortMicros = LIVE_SINGLE_CALL_ABORT_MICROS,
): LiveSpendLedger {
  if (!Number.isSafeInteger(capMicros) || capMicros <= 0) {
    throw new Error('Live spend cap must be a positive integer number of micro-dollars.');
  }
  return {
    capMicros,
    reservationMicros,
    singleCallAbortMicros,
    settledMicros: 0,
    aborted: false,
    abortReason: null,
    entries: [],
  };
}

// ── 4. Surgical Context and Dispatch ───────────────────────────────────────────
export const DEFAULT_DEVELOPMENT_PHOTO_ROOT = `${homedir()}/Projects/Photo Editor/tests/fixtures/photos`;
const CONTEXT_FRAME_TARGET_EDGE = 1000;
const PYTHON_SRGB_CROP_SCRIPT = [
  'import hashlib, io, sys',
  'from PIL import Image, ImageCms, ImageOps',
  'path, expected_sha, x0, y0, cw, ch = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4]), int(sys.argv[5]), int(sys.argv[6])',
  'payload = open(path, "rb").read()',
  'if hashlib.sha256(payload).hexdigest() != expected_sha: raise ValueError("photo sha256 mismatch")',
  'with Image.open(io.BytesIO(payload)) as im:',
  '  oriented = ImageOps.exif_transpose(im)',
  '  cropped = oriented.crop((x0, y0, x0 + cw, y0 + ch))',
  '  prof = oriented.info.get("icc_profile")',
  '  rgb = ImageCms.profileToProfile(cropped, io.BytesIO(prof), ImageCms.createProfile("sRGB"), outputMode="RGB") if prof else cropped.convert("RGB")',
  '  sys.stdout.buffer.write(rgb.convert("RGBA").tobytes())',
].join('\n');

export async function loadDevelopmentContextFrame(
  photoRoot: string,
  scene: CaseRecord['scene'],
  roiWidth = 256,
  roiHeight = 256,
  cache?: Map<string, DevelopmentContextFrame>,
): Promise<DevelopmentContextFrame | null> {
  if (!scene.photo || !scene.photo_sha256 || !scene.photo_size || !scene.origin) return null;
  if (forbidden.test(photoRoot) || forbidden.test(scene.photo)) {
    throw new Error('Repair replay accepts development paths only.');
  }
  const root = await developmentPath(photoRoot);
  const fullPath = await developmentPath(join(root, scene.photo));
  if (!fullPath.startsWith(root + sep)) {
    throw new Error('Development photo resolved outside the development photo root.');
  }
  const [photoW, photoH] = scene.photo_size;
  const [originX, originY] = scene.origin;
  const width = Math.min(photoW, Math.max(roiWidth, CONTEXT_FRAME_TARGET_EDGE));
  const height = Math.min(photoH, Math.max(roiHeight, CONTEXT_FRAME_TARGET_EDGE));
  if (width <= roiWidth && height <= roiHeight) return null;
  const x0 = Math.max(0, Math.min(photoW - width, originX - Math.floor((width - roiWidth) / 2)));
  const y0 = Math.max(0, Math.min(photoH - height, originY - Math.floor((height - roiHeight) / 2)));
  const cacheKey = `${fullPath}:${scene.photo_sha256}:${x0},${y0},${width}x${height}`;
  const cached = cache?.get(cacheKey);
  if (cached) return cached;
  const pythonBin = existsSync('/opt/homebrew/bin/python3.11') ? '/opt/homebrew/bin/python3.11' : 'python3.11';
  const raw = execFileSync(
    pythonBin,
    ['-c', PYTHON_SRGB_CROP_SCRIPT, fullPath, scene.photo_sha256, String(x0), String(y0), String(width), String(height)],
    { maxBuffer: width * height * 4 + 1024 },
  );
  if (raw.byteLength !== width * height * 4) {
    throw new Error(`Unexpected context frame byte length for ${scene.photo}.`);
  }
  const frame: DevelopmentContextFrame = {
    width,
    height,
    data: new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength),
    roiOffsetX: originX - x0,
    roiOffsetY: originY - y0,
  };
  cache?.set(cacheKey, frame);
  return frame;
}

/**
 * Input-only deterministic provider mock: reads ONLY the dispatched carrier source and mask,
 * never the bank truth, bridging masked gaps in linear light from the unmasked surround.
 */
export function synthesizeHonestSurgicalCarrier(source: Raster, mask: Raster): Raster {
  const { width, height } = source;
  if (mask.width !== width || mask.height !== height) {
    throw new Error('Honest surgical mock requires matching source and mask dimensions.');
  }
  const out = source.data.slice();
  const isMasked = (x: number, y: number) => mask.data[(y * width + x) * 4]! > 127;
  const maxSpan = Math.max(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!isMasked(x, y)) continue;
      let xl = x - 1;
      while (xl >= 0 && isMasked(xl, y)) xl--;
      let xr = x + 1;
      while (xr < width && isMasked(xr, y)) xr++;
      let yt = y - 1;
      while (yt >= 0 && isMasked(x, yt)) yt--;
      let yb = y + 1;
      while (yb < height && isMasked(x, yb)) yb++;

      const hasH = xl >= 0 && xr < width && (xr - xl) <= maxSpan;
      const hasV = yt >= 0 && yb < height && (yb - yt) <= maxSpan;
      const dst = (y * width + x) * 4;

      if (!hasH && !hasV) continue;

      let hR = 0, hG = 0, hB = 0, hWeight = 0;
      if (hasH) {
        const lOff = (y * width + xl) * 4;
        const rOff = (y * width + xr) * 4;
        const frac = (x - xl) / (xr - xl);
        hR = SRGB8_TO_LINEAR[source.data[lOff]!]! * (1 - frac) + SRGB8_TO_LINEAR[source.data[rOff]!]! * frac;
        hG = SRGB8_TO_LINEAR[source.data[lOff + 1]!]! * (1 - frac) + SRGB8_TO_LINEAR[source.data[rOff + 1]!]! * frac;
        hB = SRGB8_TO_LINEAR[source.data[lOff + 2]!]! * (1 - frac) + SRGB8_TO_LINEAR[source.data[rOff + 2]!]! * frac;
        const diff = rgbDistance(source.data, lOff, source.data, rOff);
        hWeight = 1 / ((diff + 2) * (diff + 2));
      }
      let vR = 0, vG = 0, vB = 0, vWeight = 0;
      if (hasV) {
        const tOff = (yt * width + x) * 4;
        const bOff = (yb * width + x) * 4;
        const frac = (y - yt) / (yb - yt);
        vR = SRGB8_TO_LINEAR[source.data[tOff]!]! * (1 - frac) + SRGB8_TO_LINEAR[source.data[bOff]!]! * frac;
        vG = SRGB8_TO_LINEAR[source.data[tOff + 1]!]! * (1 - frac) + SRGB8_TO_LINEAR[source.data[bOff + 1]!]! * frac;
        vB = SRGB8_TO_LINEAR[source.data[tOff + 2]!]! * (1 - frac) + SRGB8_TO_LINEAR[source.data[bOff + 2]!]! * frac;
        const diff = rgbDistance(source.data, tOff, source.data, bOff);
        vWeight = 1 / ((diff + 2) * (diff + 2));
      }
      const total = hWeight + vWeight;
      if (total <= 0) continue;
      out[dst] = encodeLinear((hR * hWeight + vR * vWeight) / total);
      out[dst + 1] = encodeLinear((hG * hWeight + vG * vWeight) / total);
      out[dst + 2] = encodeLinear((hB * hWeight + vB * vWeight) / total);
      out[dst + 3] = 255;
    }
  }
  return { width, height, data: out };
}

const HONEST_MOCK_MODEL = GEMINI_IMAGE_DEFAULT_MODEL;

export async function createHonestMockGeminiSurgicalContext(
  signal: AbortSignal,
): Promise<LiveSurgicalContext> {
  const fetcher: typeof fetch = async (_url, init) => {
    if (init?.method !== 'POST') {
      return new Response(JSON.stringify({ models: [{ name: `models/${HONEST_MOCK_MODEL}` }] }), { status: 200 });
    }
    const body = JSON.parse(String(init.body)) as { input?: Array<{ type: string; mime_type?: string; data?: string }> };
    const images = (body.input ?? []).filter(part => part.type === 'image' && typeof part.data === 'string');
    if (images.length < 2) {
      return new Response(JSON.stringify({ error: { code: 'invalid_argument', message: 'Expected source and mask PNGs.' } }), { status: 400 });
    }
    // Regional sources are sent as opaque JPEG; masks stay PNG.
    const decodeImagePart = async (part: { mime_type?: string; data?: string }) => {
      const bytes = new Uint8Array(Buffer.from(part.data!, 'base64'));
      if (part.mime_type === 'image/jpeg') {
        const decoded = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true });
        return { width: decoded.width, height: decoded.height, data: new Uint8Array(decoded.data) };
      }
      return decodePngPixels(bytes);
    };
    const sourcePng = await decodeImagePart(images[0]!);
    const maskPng = await decodeImagePart(images[1]!);
    const synthesized = synthesizeHonestSurgicalCarrier(sourcePng, maskPng);
    const jpegBytes = jpeg.encode({ width: synthesized.width, height: synthesized.height, data: synthesized.data }, 92).data;
    return new Response(JSON.stringify({
      status: 'completed',
      model: HONEST_MOCK_MODEL,
      usage: {
        total_input_tokens: 0,
        total_output_tokens: 0,
        total_thought_tokens: 0,
        total_tokens: 0,
        input_tokens_by_modality: [{ modality: 'image', tokens: 0 }],
        output_tokens_by_modality: [{ modality: 'image', tokens: 0 }],
      },
      steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/jpeg', data: Buffer.from(jpegBytes).toString('base64') }] }],
    }), { status: 200 });
  };
  const service = createGeminiFullFrameImageService({
    apiKey: 'honest-offline-mock-no-network',
    maxCostMicrosPerCall: GEMINI_IMAGE_MIN_RESERVATION_MICROS,
    fetcher,
  });
  const serviceStatus = await service.status(signal);
  // Offline mock settles $0 per call; use a generous virtual ledger ceiling so all cases exercise the real carrier path.
  const ledger = createLiveSpendLedger(10_000_000, 0, LIVE_SINGLE_CALL_ABORT_MICROS);
  return { service, serviceStatus, ledger };
}

export async function dispatchLiveGeminiSurgicalCrop(
  item: Pick<RepairCase, 'row' | 'source'>,
  request: GenerativeSourceRequest,
  live: LiveSurgicalContext,
  signal: AbortSignal,
  inputRaster: Raster = item.source,
  contextFrame: DevelopmentContextFrame | null = null,
): Promise<{ readonly crop: RgbCrop; readonly entry: LiveSpendLedgerEntry }> {
  const { ledger, service, serviceStatus } = live;
  const started = performance.now();
  if (ledger.aborted || ledger.settledMicros + ledger.reservationMicros > ledger.capMicros) {
    const entry: LiveSpendLedgerEntry = {
      caseId: item.row.id,
      family: item.row.family,
      status: 'cap-blocked',
      dispatch: 'blocked',
      costStatus: 'none',
      chargedMicros: 0,
      settledAfterMicros: ledger.settledMicros,
      elapsedMs: 0,
      error: { kind: 'budget', reason: ledger.abortReason ?? 'spend-cap-reached' },
    };
    ledger.entries.push(entry);
    throw new LiveBudgetCapError('Live spend cap reached before dispatch.');
  }
  const roiW = inputRaster.width;
  const roiH = inputRaster.height;
  const useContext = contextFrame !== null && (contextFrame.width > roiW || contextFrame.height > roiH);
  const frameW = useContext ? contextFrame.width : roiW;
  const frameH = useContext ? contextFrame.height : roiH;
  const offX = useContext ? contextFrame.roiOffsetX : 0;
  const offY = useContext ? contextFrame.roiOffsetY : 0;

  // Send the post-local-removal checkpoint (never item.source with the printed mark painted on it),
  // embedded inside its real surrounding photo context when available so cropOnly=true exercises the product path.
  const frameData = useContext ? contextFrame.data.slice() : inputRaster.data.slice();
  if (useContext) {
    for (let ry = 0; ry < roiH; ry++) {
      const dstOff = ((offY + ry) * frameW + offX) * 4;
      frameData.set(inputRaster.data.subarray(ry * roiW * 4, (ry + 1) * roiW * 4), dstOff);
    }
  }
  const stageAlpha = new Uint8Array(frameW * frameH);
  for (let ry = 0; ry < request.rgbCrop.height; ry++) {
    const dstRow = (offY + request.rgbCrop.roi.y + ry) * frameW;
    const srcRow = ry * request.rgbCrop.width;
    stageAlpha.set(request.alpha.subarray(srcRow, srcRow + request.rgbCrop.width), dstRow + offX + request.rgbCrop.roi.x);
  }
  const maskRgba = new Uint8Array(frameW * frameH * 4);
  for (let i = 0; i < stageAlpha.length; i++) maskRgba.fill(stageAlpha[i]!, i * 4, i * 4 + 4);
  const planned = selectGeminiFullFramePlan(
    frameW,
    frameH,
    maskRgba,
    request.prompt,
    useContext ? '1K' : 'auto',
    'auto',
    GEMINI_IMAGE_DEFAULT_MODEL,
    frameData,
    useContext,
    request.patchKind,
  );
  const plannedWindow = planned?.focus ?? (planned ? { x: 0, y: 0, width: frameW, height: frameH } : null);
  const anchorStats = plannedWindow
    ? measureGeminiFocusWindowAnchors(frameData, maskRgba, frameW, frameH, plannedWindow)
    : null;
  const surgicalCrop: SurgicalCropReceipt | null = planned && plannedWindow && anchorStats
    ? {
        cropX: plannedWindow.x,
        cropY: plannedWindow.y,
        cropWidth: plannedWindow.width,
        cropHeight: plannedWindow.height,
        carrierWidth: planned.canvas.width,
        carrierHeight: planned.canvas.height,
        upscaleX: Math.round(planned.mapping.scaleX * 1000) / 1000,
        upscaleY: Math.round(planned.mapping.scaleY * 1000) / 1000,
        maxUpscale: Math.round(Math.max(planned.mapping.scaleX, planned.mapping.scaleY) * 1000) / 1000,
        maskPixels: anchorStats.maskedPixels,
        maskAreaFraction: Math.round(anchorStats.maskAreaFraction * 100000) / 100000,
        exteriorAnchorCount: anchorStats.exteriorAnchorCount,
        focusExteriorShare: Math.round(anchorStats.focusExteriorShare * 100000) / 100000,
      }
    : null;
  const sourcePixels = encodeGeneralImagePixels(frameW, frameH, frameData);
  const maskPixels = encodeGeneralImagePixels(frameW, frameH, maskRgba);
  if (!sourcePixels || !maskPixels) throw new Error(`${item.row.id}: could not encode live Gemini pixels.`);

  try {
    const result = await service.imageEdit({
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: `damage-repair-${item.row.id}`,
      intentEpoch: 0,
      prompt: request.prompt,
      source: { id: 'source', name: 'Source', role: 'source', ...sourcePixels },
      mask: { id: 'mask', name: 'Mask', role: 'mask', ...maskPixels },
      ...(useContext ? { cropOnly: true as const, quality: 'low' as const } : {}),
      patchKind: request.patchKind,
      maskOrigin: 'engine',
      maxCostMicros: serviceStatus.maxCostMicrosPerCall,
      imageService: serviceStatus,
    }, signal);
    const decoded = decodeGeneralImagePixels(result.pixels);
    if (!decoded || result.pixels.width !== frameW || result.pixels.height !== frameH) {
      throw new ImageServiceFailure('invalid', 'sent', 'Gemini returned invalid pixel dimensions.');
    }
    const chargedMicros = result.chargedMicros;
    ledger.settledMicros += chargedMicros;
    if (chargedMicros > ledger.singleCallAbortMicros) {
      ledger.aborted = true;
      ledger.abortReason = 'single-call-overage';
    }
    const entry: LiveSpendLedgerEntry = {
      caseId: item.row.id,
      family: item.row.family,
      status: 'ok',
      dispatch: 'sent',
      costStatus: result.costStatus,
      chargedMicros,
      settledAfterMicros: ledger.settledMicros,
      elapsedMs: Math.round(performance.now() - started),
      usage: result.usage ?? null,
      measurements: result.measurements,
      surgicalCrop,
      error: null,
    };
    ledger.entries.push(entry);
    const cropRoiInFrame = {
      x: offX + request.rgbCrop.roi.x,
      y: offY + request.rgbCrop.roi.y,
      width: request.rgbCrop.roi.width,
      height: request.rgbCrop.roi.height,
    };
    const crop: RgbCrop = {
      ...request.rgbCrop,
      data: sliceDestinationRoi({ width: frameW, height: frameH, data: decoded }, cropRoiInFrame),
    };
    return { crop, entry };
  } catch (error) {
    const elapsedMs = Math.round(performance.now() - started);
    if (error instanceof ImageServiceFailure) {
      const chargedMicros = error.dispatch === 'notSent'
        ? 0
        : (error.receipt?.chargedMicros ?? ledger.reservationMicros);
      const costStatus = error.dispatch === 'notSent'
        ? 'none'
        : (error.receipt?.costStatus ?? 'estimated');
      ledger.settledMicros += chargedMicros;
      if (chargedMicros > ledger.singleCallAbortMicros) {
        ledger.aborted = true;
        ledger.abortReason = 'single-call-overage';
      }
      ledger.entries.push({
        caseId: item.row.id,
        family: item.row.family,
        status: 'provider-error',
        dispatch: error.dispatch,
        costStatus,
        chargedMicros,
        settledAfterMicros: ledger.settledMicros,
        elapsedMs,
        usage: error.receipt?.usage ?? null,
        measurements: null,
        surgicalCrop,
        error: {
          kind: error.kind,
          ...(error.reason ? { reason: error.reason } : {}),
          ...(error.diagnostic ? { diagnostic: error.diagnostic } : {}),
          ...(error.receipt?.upstreamFailure ? { upstreamFailure: error.receipt.upstreamFailure } : {}),
        },
      });
    } else if (!(error instanceof LiveBudgetCapError)) {
      ledger.settledMicros += ledger.reservationMicros;
      ledger.entries.push({
        caseId: item.row.id,
        family: item.row.family,
        status: 'provider-error',
        dispatch: 'unknown',
        costStatus: 'estimated',
        chargedMicros: ledger.reservationMicros,
        settledAfterMicros: ledger.settledMicros,
        elapsedMs,
        usage: null,
        measurements: null,
        surgicalCrop,
        error: { kind: 'unknown' },
      });
    }
    throw error;
  }
}

// ── 5. Surgical Rejection Diagnosis ────────────────────────────────────────────
function defectRgbMae(raster: Raster, truth: Raster, defect: Uint8Array): number {
  let sum = 0;
  let count = 0;
  for (let p = 0; p < defect.length; p++) {
    if (!defect[p]) continue;
    const o = p * 4;
    sum += Math.abs(raster.data[o]! - truth.data[o]!)
      + Math.abs(raster.data[o + 1]! - truth.data[o + 1]!)
      + Math.abs(raster.data[o + 2]! - truth.data[o + 2]!);
    count++;
  }
  return count ? sum / (count * 3) : 0;
}

const WITNESS_AXES = [[-1, 0], [1, 0], [0, -1], [0, 1]] as const;

export function diagnoseSurgicalRejection(
  item: RepairCase,
  candidateCrop: RgbCrop | null,
  ledgerEntry: LiveSpendLedgerEntry | null,
): { readonly diagnosis: SurgicalRejectionDiagnosis; readonly rawCandidateRaster: Raster | null } {
  if (ledgerEntry?.status === 'cap-blocked') {
    return {
      diagnosis: { stage: 'budget', reason: ledgerEntry.error?.reason ?? 'spend-cap-reached', detail: ledgerEntry.error },
      rawCandidateRaster: null,
    };
  }
  if (ledgerEntry?.status === 'provider-error') {
    const diagReason = ledgerEntry.error?.diagnostic && typeof ledgerEntry.error.diagnostic === 'object'
      && 'reason' in ledgerEntry.error.diagnostic && typeof ledgerEntry.error.diagnostic.reason === 'string'
      ? ledgerEntry.error.diagnostic.reason : undefined;
    const reason = ledgerEntry.error?.reason ?? diagReason ?? ledgerEntry.error?.kind ?? 'provider-error';
    return {
      diagnosis: { stage: 'provider', reason, detail: ledgerEntry.error },
      rawCandidateRaster: null,
    };
  }
  if (!candidateCrop) {
    return {
      diagnosis: { stage: 'provider', reason: 'no-candidate-returned' },
      rawCandidateRaster: null,
    };
  }
  const sigmaFlat = computePhotoPhysicsProfile(item.source).sigmaFlat ?? 0;
  const sourceExclusion = buildDamageSourceExclusion(item.source, item.draft, item.overlay, item.authorized, sigmaFlat);
  const repaired = repairSurgicalDamage({
    source: item.source,
    draft: item.draft,
    authorizedWriteMask: item.authorized,
    markCore: item.overlay,
    sourceExclusion,
    sigmaFlat,
  });
  const evidence = repaired.paidRepair;
  if (!evidence) {
    return { diagnosis: { stage: 'post-check', reason: 'missing-paid-evidence' }, rawCandidateRaster: null };
  }
  const checkpoint = repaired.raster;
  const { width, height } = checkpoint;
  const candidate: Raster = { ...checkpoint, data: checkpoint.data.slice() };
  const { roi } = candidateCrop;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = y * width + x;
    if (evidence.scope[p] !== 255) continue;
    const cx = x - roi.x;
    const cy = y - roi.y;
    if (cx < 0 || cx >= roi.width || cy < 0 || cy >= roi.height) continue;
    const i = (cy * roi.width + cx) * 4;
    if (candidateCrop.data[i + 3] !== 255) {
      return { diagnosis: { stage: 'witness', reason: 'non-opaque-candidate-alpha' }, rawCandidateRaster: candidate };
    }
    candidate.data.set(candidateCrop.data.subarray(i, i + 3), p * 4);
  }
  const rawCandidateInsideMae = defectRgbMae(candidate, item.truth, item.defect);
  const checkpointInsideMae = defectRgbMae(checkpoint, item.truth, item.defect);
  const proposed = boundedRepairDelta(checkpoint, candidate, evidence.scope);
  if (!proposed?.peak) {
    return {
      diagnosis: { stage: 'witness', reason: 'zero-pixel-change-from-checkpoint', rawCandidateInsideMae, checkpointInsideMae },
      rawCandidateRaster: candidate,
    };
  }
  const { finding, inspection, markCore, scope } = evidence;
  const { reference, referenceMask, observedReferenceMask } = inspection;
  const raster: Raster = { ...checkpoint, data: checkpoint.data.slice() };
  let changedPixels = 0;
  let improvedPixels = 0;
  for (let p = 0; p < scope.length; p++) {
    if (!proposed.changed[p]) continue;
    changedPixels++;
    if (!referenceMask[p]) continue;
    const i = p * 4;
    if (rgbDistance(candidate.data, i, reference.data, i) >= rgbDistance(checkpoint.data, i, reference.data, i)) continue;
    improvedPixels++;
    raster.data.set(candidate.data.subarray(i, i + 3), i);
  }
  for (const hardware of inspection.findings) {
    if (hardware.kind !== 'erased-or-duplicated-hardware') continue;
    for (let p = 0; p < scope.length; p++) {
      if (!scope[p] || !hardware.defectSubMask[p] || !observedReferenceMask[p]) continue;
      const i = p * 4;
      raster.data.set(reference.data.subarray(i, i + 3), i);
    }
  }
  const delta = boundedRepairDelta(checkpoint, raster, scope);
  if (!delta?.peak) {
    return {
      diagnosis: {
        stage: 'witness',
        reason: 'no-pixel-improved-frozen-witness',
        rawCandidateInsideMae,
        checkpointInsideMae,
        changedPixels,
        improvedPixels,
      },
      rawCandidateRaster: candidate,
    };
  }
  let targetBefore = 0;
  let targetAfter = 0;
  let changedTargetBefore = 0;
  let changedTargetAfter = 0;
  let changedTargetCount = 0;
  let outsideReference = false;
  let pixelWorsened = false;
  const gradient = [{ previous: 0, next: 0, edges: 0 }, { previous: 0, next: 0, edges: 0 }];
  const anchored = [{ previous: 0, next: 0, edges: 0 }, { previous: 0, next: 0, edges: 0 }];
  const occludedInterior = [{ previous: 0, next: 0, edges: 0 }, { previous: 0, next: 0, edges: 0 }];
  for (let p = 0; p < finding.defectSubMask.length; p++) {
    const i = p * 4;
    if (finding.defectSubMask[p]) {
      const priorTarget = rgbDistance(checkpoint.data, i, reference.data, i);
      const nextTarget = rgbDistance(raster.data, i, reference.data, i);
      targetBefore += priorTarget;
      targetAfter += nextTarget;
      if (delta.changed[p]) {
        changedTargetBefore += priorTarget;
        changedTargetAfter += nextTarget;
        changedTargetCount++;
      }
    }
    if (!delta.changed[p]) continue;
    if (!referenceMask[p]) { outsideReference = true; break; }
    if (rgbDistance(raster.data, i, reference.data, i) > rgbDistance(checkpoint.data, i, reference.data, i) + 0.5) {
      pixelWorsened = true;
      break;
    }
    const x = p % width;
    const pixelObserved = Boolean(observedReferenceMask[p]);
    for (const [dx, dy] of WITNESS_AXES) {
      if (x + dx < 0 || x + dx >= width) continue;
      const q = p + dx + dy * width;
      if (!referenceMask[q]) continue;
      const j = q * 4;
      const expected = encodedLuma(reference.data, i) - encodedLuma(reference.data, j);
      const previousError = Math.abs(encodedLuma(checkpoint.data, i) - encodedLuma(checkpoint.data, j) - expected);
      const candidateError = Math.abs(encodedLuma(raster.data, i) - encodedLuma(raster.data, j) - expected);
      const axisIndex = dx ? 0 : 1;
      const axis = gradient[axisIndex]!;
      axis.previous += previousError;
      axis.next += candidateError;
      axis.edges++;
      const bucket = pixelObserved || observedReferenceMask[q] ? anchored[axisIndex]! : occludedInterior[axisIndex]!;
      bucket.previous += previousError;
      bucket.next += candidateError;
      bucket.edges++;
    }
  }
  const witnessTargetRatio = targetBefore > 0 ? targetAfter / targetBefore : 1;
  if (outsideReference) {
    return {
      diagnosis: { stage: 'witness', reason: 'changed-outside-reference-mask', rawCandidateInsideMae, checkpointInsideMae },
      rawCandidateRaster: candidate,
    };
  }
  if (pixelWorsened) {
    return {
      diagnosis: { stage: 'witness', reason: 'pixel-worsened-vs-witness', rawCandidateInsideMae, checkpointInsideMae },
      rawCandidateRaster: candidate,
    };
  }
  if (!(targetBefore > 0 && targetAfter <= 0.8 * targetBefore)) {
    return {
      diagnosis: {
        stage: 'witness',
        reason: 'witness-target-reduction-below-20pct',
        rawCandidateInsideMae,
        checkpointInsideMae,
        witnessTargetBefore: targetBefore,
        witnessTargetAfter: targetAfter,
        witnessTargetRatio,
        changedPixels,
        improvedPixels,
      },
      rawCandidateRaster: candidate,
    };
  }
  const meanReduction = changedTargetCount > 0 ? Math.max(0, (changedTargetBefore - changedTargetAfter) / changedTargetCount) : 0;
  const gradientOk = finding.occluded && anchored[0]!.edges + anchored[1]!.edges > 0
    ? anchored.every(axis => axis.next <= axis.previous + 0.5 * axis.edges)
      && occludedInterior.every(axis => axis.next <= Math.max(axis.previous + 0.5 * axis.edges, meanReduction * 0.5 * axis.edges))
    : gradient.every(axis => axis.next <= axis.previous + 0.5 * axis.edges);
  if (!gradientOk) {
    return {
      diagnosis: {
        stage: 'witness',
        reason: 'witness-luma-gradient-worsened',
        rawCandidateInsideMae,
        checkpointInsideMae,
        witnessTargetBefore: targetBefore,
        witnessTargetAfter: targetAfter,
        witnessTargetRatio,
      },
      rawCandidateRaster: candidate,
    };
  }
  const hardware = measureGenerativeHallucination(reference, raster, scope, [], markCore);
  if (hardware.landmarksCorrupted || hardware.hallucinationFlagged) {
    return {
      diagnosis: {
        stage: 'hallucination',
        reason: hardware.landmarksCorrupted ? 'landmarks-corrupted' : 'hallucination-flagged',
        rawCandidateInsideMae,
        checkpointInsideMae,
        witnessTargetBefore: targetBefore,
        witnessTargetAfter: targetAfter,
        witnessTargetRatio,
        detail: hardware,
      },
      rawCandidateRaster: candidate,
    };
  }
  if (delta.peak < 4) {
    return {
      diagnosis: {
        stage: 'rank-threshold',
        reason: 'peak-delta-below-4',
        rawCandidateInsideMae,
        checkpointInsideMae,
        peakDelta: delta.peak,
      },
      rawCandidateRaster: candidate,
    };
  }
  return {
    diagnosis: {
      stage: 'post-check',
      reason: 'post-check-fast-failed',
      rawCandidateInsideMae,
      checkpointInsideMae,
      peakDelta: delta.peak,
    },
    rawCandidateRaster: candidate,
  };
}

// ── 6. Case Replay ─────────────────────────────────────────────────────────────
function composeHorizontalStrip(panels: readonly Raster[]): Raster {
  const height = panels[0]!.height;
  const width = panels.reduce((sum, panel) => sum + panel.width, 0);
  const data = new Uint8Array(width * height * 4);
  let xOffset = 0;
  for (const panel of panels) {
    for (let y = 0; y < height; y++) {
      const srcStart = y * panel.width * 4;
      const dstStart = (y * width + xOffset) * 4;
      data.set(panel.data.subarray(srcStart, srcStart + panel.width * 4), dstStart);
    }
    xOffset += panel.width;
  }
  return { width, height, data };
}

export async function replayRepairCase(
  item: RepairCase,
  supplyFindings: boolean,
  surgical?: 'local' | 'mock' | 'oracle-upper-bound' | 'live',
  live?: LiveSurgicalContext,
  captureRasters = false,
  contextFrame: DevelopmentContextFrame | null = null,
  options: Readonly<{ nativeScale?: boolean }> = {},
) {
  const { row, source, draft } = item;
  const before = compareRepair(item, draft);
  if (before.insideRgbMae !== row.insideRgbMae || (row.family !== 'clean-sham' && row.insideRgbMae < 6)) {
    throw new Error(`${row.id}: replay metrics disagree with the truth bank.`);
  }
  const size = { width: source.width, height: source.height };
  const signal = new AbortController().signal;
  const sourceSha256 = sha256(source.data);
  const request = 'Remove the printed mark.';
  const program: LayerProgram = {
    programId: row.id, sourceSha256, steerEpoch: 0,
    intent: [{ id: 'remove-mark', layerId, say: request }],
    // The fixture supplies the result of this grounding query, including its native mask.
    queries: options.nativeScale ? [{ id: 'target', query: { kind: 'find', noun: 'printed mark', count: 'one' } }] : [],
    reframe: null, post: [], attempts: [],
    pre: [{
      id: layerId, kind: 'patch', where: { part: 'target' }, protect: { part: 'protected-neighbour' },
      source: { op: 'remove-mark', params: {} }, detail: 'none',
    }],
  };
  const attempts = new Map<string, LayerProgram['attempts'][number]>();
  const localSources: Record<string, number> = {};
  const rolledBack: ReturnType<typeof compareRepair>[] = [];
  const firstMeasuredFindings = new Set<Primitive>();
  let seedVerified = false;
  let seedCalls = 0;
  let reviewReached = 0;
  let fixtureFindings = 0;
  let localReviewChecks = 0;
  let gatingFindings = 0;
  let simulatedModelTurns = 0;
  let oracleCalls = 0;
  let oracleRanks = 0;
  // Assigned inside the dispatch callback, so keep the declared type instead of the narrowed `null`.
  let lastLiveEntry = null as LiveSpendLedgerEntry | null;
  let lastCandidateCrop = null as RgbCrop | null;
  const unexpectedOracleRequests: string[] = [];
  const parts = new Map([['target', item.authorized], ['protected-neighbour', item.protected]]);
  const nativeItem = options.nativeScale ? scaleCase(item) : item;
  const atlas = atlasFor(item, parts, nativeItem);
  const surgicalDispatchesProvider = surgical === 'mock' || surgical === 'oracle-upper-bound' || surgical === 'live';

  const runSource: RunSourceFn = (repairSource, crop, alpha, ring, stage) => {
    if ('op' in repairSource && repairSource.op === 'remove-mark') {
      seedCalls++;
      if (options.nativeScale && stage?.grid === 'native-roi') {
        const window = stage.raster;
        if (!('roi' in window)) throw new Error('Native repair seed is missing the padded window origin.');
        const { roi: windowRoi } = window as RgbCrop;
        const nativeRoi = { ...crop.roi, x: windowRoi.x + crop.roi.x, y: windowRoi.y + crop.roi.y };
        return { ...crop, data: sliceDestinationRoi(nativeItem.draft, nativeRoi) };
      }
      return { ...crop, data: sliceDestinationRoi(draft, crop.roi) };
    }
    if ('generative' in repairSource) {
      if (!surgicalDispatchesProvider) throw new Error('Generative sources are forbidden in damage rehearsal.');
      if (repairSource.generative.kind !== 'surgical-repair') {
        unexpectedOracleRequests.push('whole-layer source');
        throw new Error('Surgical replay cannot score a whole-layer paid repair.');
      }
      return runSourceWithContext(repairSource, crop, alpha, ring, {
        runGenerative: async generativeRequest => {
          if (!generativeRequest.cropOnly || generativeRequest.patchKind !== 'surgical-repair' || generativeRequest.refs.length || ++oracleCalls > 1) {
            unexpectedOracleRequests.push('invalid surgical crop');
            throw new Error('Expected one crop-only repair of the detector footprint.');
          }
          if (surgical === 'live' || surgical === 'mock') {
            if (!live) throw new Error(`Surgical ${surgical} replay requires a configured Gemini provider adapter.`);
            const checkpointRaster = stage?.raster;
            if (!checkpointRaster) {
              throw new Error(`${row.id}: surgical dispatch missing post-local-removal checkpoint raster.`);
            }
            const beforeLen = live.ledger.entries.length;
            try {
              const dispatched = await dispatchLiveGeminiSurgicalCrop(
                item, generativeRequest, live, signal, checkpointRaster, contextFrame,
              );
              lastLiveEntry = dispatched.entry;
              lastCandidateCrop = dispatched.crop;
              return dispatched.crop;
            } catch (error) {
              if (live.ledger.entries.length > beforeLen) {
                lastLiveEntry = live.ledger.entries[live.ledger.entries.length - 1] ?? null;
              }
              throw error;
            }
          }
          // Explicitly labeled upper bound only (--surgical-oracle-upper-bound): slices ground truth directly.
          const truthCrop = { ...crop, data: sliceDestinationRoi(item.truth, crop.roi) };
          lastCandidateCrop = truthCrop;
          return truthCrop;
        },
      });
    }
    const key = JSON.stringify(repairSource);
    localSources[key] = (localSources[key] ?? 0) + 1;
    return runSourceWithContext(repairSource, crop, alpha, ring, { fullPhoto: stage?.raster });
  };

  const outcome = await runLayerProgramFlow({
    programId: row.id, sourceSha256, goal: request, existingProgram: program,
    workingSource: source, nativeSource: nativeItem.source,
    scene: {
      working: size, native: atlas.nativeSize, backdrop: 'uncertain', subject: null, tilt: null,
      corners: [], parts: [], logoReference: false, upscale: false, inpaintDonorAvailable: true,
      ...(surgical ? { markRemoval: true, generativeEditAvailable: true } : {}),
    },
    // The review adapter is in-process. The flag only allows the flow to invoke that adapter.
    atlas,
    pace: 'until-complete', imageServicesAllowed: surgicalDispatchesProvider, sharePreviews: supplyFindings || Boolean(surgical),
    ...(surgical ? {
      allowPaidRemoval: ({ canOverride }) => !canOverride,
      checkPaidPatchPeople: async () => true,
      rankLayerCandidates: async () => {
        const winner = ++oracleRanks === 1 ? 'B' as const : 'A' as const;
        return { winner, ranking: [winner, winner === 'A' ? 'B' : 'A'], reason: 'Oracle comparison.', defectBox: null };
      },
    } : {}),
    competitionConfig: { enabledKinds: { removal: false } },
    writePermissionMask: { alpha: nativeItem.authorized, size: atlas.nativeSize }, steerEpoch: 0,
    isSteerEpochCurrent: () => true, signal, runSource,
    groundQuery: entry => {
      let alpha = parts.get(entry.id);
      if (!alpha && entry.query.kind === 'auto-hardware') alpha = item.protected;
      if (!alpha && entry.query.kind === 'mark-stroke') alpha = strokeMask(entry.query.near, source);
      if (!alpha) throw new Error(`The damage bank has no matte for ${entry.id} (${entry.query.kind}).`);
      parts.set(entry.id, alpha);
      return { kind: 'resolved', id: entry.id, reliable: true, box: findingBox(alpha, source) };
    },
    propose: async context => {
      if (context.mode !== 'repair') throw new Error('Unexpected model request in offline repair rehearsal.');
      simulatedModelTurns++;
      return null;
    },
    onDraftArrived: ({ execution, verdict }) => {
      if (seedVerified) return;
      const hasSurgicalPatch = execution.retainedPatches.some(patch => patch.layerId === `$surgical:${layerId}`);
      if (!surgical && !hasSurgicalPatch && sha256(execution.raster.data) !== sha256(draft.data)) {
        throw new Error(`${row.id}: the first rendered draft differs from the seeded pixels.`);
      }
      seedVerified = true;
      for (const doubt of verdict?.doubts ?? []) {
        if (doubt.from === 'measured') firstMeasuredFindings.add(doubt.primitive);
      }
    },
    onProgram: active => {
      for (const attempt of active.attempts) attempts.set(attempt.attemptId, attempt);
    },
    onRepairRolledBack: execution => {
      rolledBack.push(compareRepair(item, execution.raster));
    },
    review: async (overview, _crops, _intent, _grounding, _unconfirmed, delta) => {
      if (!supplyFindings && !surgical) throw new Error('The measured-only arm entered visual review.');
      reviewReached++;
      if (surgical) return synthesizeVerdict({ measuredDoubts: [], reviewDoubts: [] });
      const layerKinds = programLayerKindMap(program);
      const primitive = findingPrimitives[row.family];
      if (primitive === null) return synthesizeVerdict({ measuredDoubts: [], reviewDoubts: [] });
      const after = compareRepair(item, overview.after);
      if (delta) {
        localReviewChecks++;
        const prior = compareRepair(item, delta.previous);
        const status = after.insideRgbMae < 6 ? 'resolved'
          : after.insideRgbMae > prior.insideRgbMae ? 'worsened' : 'persists';
        return mergeDeltaReviewVerdict(delta, delta.affected.map(finding => ({
          findingId: finding.findingId, status,
        })), [], overview, layerKinds, calibration);
      }
      const findings: readonly ReviewModelFinding[] = after.insideRgbMae >= 6 ? [{
        layerId, primitive, about: 'what', result: 'fail', box: findingBox(item.defect, source),
        preExisting: false, matchesControl: false, note: row.family,
      }] : [];
      const doubts = reviewFindingsToDoubts(findings, layerKinds, calibration);
      fixtureFindings += doubts.length;
      gatingFindings += doubts.filter(doubt => doubt.gating).length;
      return synthesizeVerdict({ measuredDoubts: [], reviewDoubts: doubts, calibration });
    },
  });
  if (unexpectedOracleRequests.length) throw new Error(`${row.id}: ${unexpectedOracleRequests.join(', ')}`);
  if (!seedVerified || (supplyFindings && reviewReached === 0) || !('execution' in outcome) || !outcome.execution) {
    throw new Error(`${row.id}: the seeded draft did not reach replay and review: ${JSON.stringify({
      seedVerified, seedCalls, reviewReached, status: outcome.status, attempts: [...attempts.values()],
      reason: 'reason' in outcome ? outcome.reason : null,
      doubts: 'verdict' in outcome ? outcome.verdict.doubts : [],
    })}`);
  }
  const { execution } = outcome;
  const after = compareRepair(item, execution.raster);
  const steps = buildLayerProgramOperationRaster(execution).programSteps ?? [];
  const published = await renderNativeLayerProgramPublication(nativeItem.source, steps, signal, nativeItem.authorized);
  const keep = compareRepair(nativeItem, published.after);
  const nativeRoi = execution.retainedPatches.find(patch => patch.layerId === layerId)?.nativeRoi;
  const nativeReached = nativeRoi !== undefined && (nativeRoi.sourceSize.width !== size.width || nativeRoi.sourceSize.height !== size.height);
  const keepPreview = options.nativeScale
    ? downsampleWholePhotoRgba(published.after.data, published.after.width, published.after.height, size.width, size.height)
    : published.after.data;
  // Preview rounds each retained native operation to sRGB before the next one applies its linear delta.
  const keepMatchesPreview = keepPreview.every((byte, i) =>
    Math.abs(byte - execution.raster.data[i]!) <= (options.nativeScale && i % 4 !== 3 ? 1 : 0));
  const attemptList = [...attempts.values()];
  const surgicalAccepted = attemptList.some(attempt =>
    attempt.rung === PAID_SURGICAL_REPAIR_RUNG && attempt.outcome === 'applied');
  const rejectedDiagnosis = (surgical === 'live' || surgical === 'mock') && oracleCalls > 0 && !surgicalAccepted
    ? nativeReached && lastLiveEntry?.status === 'ok'
      ? { diagnosis: { stage: 'post-check', reason: 'native-candidate-not-retained' }, rawCandidateRaster: null }
      : diagnoseSurgicalRejection(item, lastCandidateCrop, lastLiveEntry)
    : null;
  return {
    row: {
      caseId: row.id, id: row.id, family: row.family, ...row.scene, before, after, keep, keepMatchesPreview,
      nativeReached, nativeRoiPixels: nativeReached ? nativeRoi.roi.width * nativeRoi.roi.height : 0,
      reviewReached, fixtureFindings, gatingFindings, localReviewChecks, simulatedModelTurns, localSources,
      rolledBack, attempts: attemptList, status: outcome.status, firstMeasuredFindings: [...firstMeasuredFindings],
      oracleCalls, oracleRanks, outputSha256: sha256(execution.raster.data), keepSha256: sha256(published.after.data),
      ...((surgical === 'live' || surgical === 'mock') && oracleCalls > 0 ? {
        liveDispatch: {
          accepted: surgicalAccepted,
          surgicalCrop: lastLiveEntry?.surgicalCrop ?? null,
          ledgerEntry: lastLiveEntry,
          rejection: rejectedDiagnosis?.diagnosis ?? null,
        },
      } : {}),
    },
    ...(captureRasters ? {
      finalRaster: execution.raster,
      rejectedCandidateRaster: rejectedDiagnosis?.rawCandidateRaster ?? null,
    } : {}),
  };
}

// ── 7. Rehearsal Summary and CLI ───────────────────────────────────────────────
type Result = Awaited<ReturnType<typeof replayRepairCase>>['row'];
const mean = (values: readonly number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;

function summarize(rows: readonly Result[]) {
  const defective = rows.filter(row => row.family !== 'clean-sham');
  const sham = rows.filter(row => row.family === 'clean-sham');
  const before = mean(defective.map(row => row.before.insideRgbMae));
  const after = mean(defective.map(row => row.after.insideRgbMae));
  const truthWorsened = (candidate: Result['after'], baseline: Result['before']) =>
    candidate.insideRgbMae > baseline.insideRgbMae || candidate.authorizedRgbMae > baseline.authorizedRgbMae;
  const measuredTruePositives = defective.filter(row => {
    const primitive = findingPrimitives[row.family];
    return primitive !== null && row.firstMeasuredFindings.includes(primitive);
  }).length;
  const measuredFlagged = rows.filter(row => row.firstMeasuredFindings.length > 0).length;
  const rollbackCount = rows.reduce((sum, row) => sum + row.rolledBack.length, 0);
  const truthWorsenedRollbacks = rows.reduce(
    (sum, row) => sum + row.rolledBack.filter(candidate => truthWorsened(candidate, row.before)).length, 0);
  const surgicalCrops = rows
    .map(row => row.liveDispatch?.surgicalCrop ?? null)
    .filter((crop): crop is SurgicalCropReceipt => crop !== null);
  const surgicalCropSummary = surgicalCrops.length > 0
    ? {
        count: surgicalCrops.length,
        maxUpscale: Math.max(...surgicalCrops.map(crop => crop.maxUpscale)),
        minExteriorAnchors: Math.min(...surgicalCrops.map(crop => crop.exteriorAnchorCount)),
        minFocusExteriorShare: Math.min(...surgicalCrops.map(crop => crop.focusExteriorShare)),
        minMaskAreaFraction: Math.min(...surgicalCrops.map(crop => crop.maskAreaFraction)),
        maxMaskAreaFraction: Math.max(...surgicalCrops.map(crop => crop.maskAreaFraction)),
        casesExceeding4xScale: surgicalCrops.filter(crop => crop.maxUpscale > GEMINI_SURGICAL_FOCUS_LIMITS.defaultTargetScaleCap).length,
        casesBelow256Anchors: surgicalCrops.filter(crop => crop.exteriorAnchorCount < GEMINI_SURGICAL_FOCUS_LIMITS.minExteriorAnchors).length,
        casesBelow22PctAnchorShare: surgicalCrops.filter(crop => crop.focusExteriorShare < GEMINI_SURGICAL_FOCUS_LIMITS.minExteriorAnchorShare).length,
      }
    : null;
  return {
    cases: rows.length, defective: defective.length, shams: sham.length,
    nativeReachedCases: rows.filter(row => row.nativeReached).length,
    meanTruthMaeBefore: before, meanTruthMaeAfter: after, relativeMaeReductionPct: before > 0 ? 100 * (before - after) / before : 0,
    meanAuthorizedMaeBefore: mean(defective.map(row => row.before.authorizedRgbMae)),
    meanAuthorizedMaeAfter: mean(defective.map(row => row.after.authorizedRgbMae)),
    improvedCaseCount: defective.filter(row => row.after.insideRgbMae < row.before.insideRgbMae).length,
    worsenedCaseCount: defective.filter(row => truthWorsened(row.after, row.before)).length,
    changedOutsideCollarPx: rows.reduce((sum, row) => sum + row.after.changedOutsideCollar, 0),
    driftedShams: sham.filter(row => row.after.changedPixels > 0 || row.keep.changedPixels > 0).length,
    shamChangedPixels: sham.reduce((sum, row) => sum + row.after.changedPixels, 0),
    outsideAuthorizedMaxDelta: rows.length ? Math.max(...rows.flatMap(row => [row.after.maxOutsideDelta, row.keep.maxOutsideDelta])) : 0,
    protectedMaxDelta: rows.length ? Math.max(...rows.flatMap(row => [row.after.maxProtectedDelta, row.keep.maxProtectedDelta])) : 0,
    alphaMaxDelta: rows.length ? Math.max(...rows.flatMap(row => [row.after.maxAlphaDelta, row.keep.maxAlphaDelta])) : 0,
    keepPreviewMismatches: rows.filter(row => !row.keepMatchesPreview).length,
    oracleCalls: rows.reduce((sum, row) => sum + row.oracleCalls, 0),
    shamOracleCalls: sham.reduce((sum, row) => sum + row.oracleCalls, 0),
    oracleRanks: rows.reduce((sum, row) => sum + row.oracleRanks, 0),
    acceptedSurgicalRepairs: rows.filter(row => row.attempts.some(attempt =>
      attempt.rung === PAID_SURGICAL_REPAIR_RUNG && attempt.outcome === 'applied')).length,
    reached: rows.length,
    reviewedCases: rows.filter(row => row.reviewReached > 0).length,
    triggered: rows.filter(row => row.attempts.length > 0).length,
    fixtureFindingCases: rows.filter(row => row.fixtureFindings > 0).length,
    gatingFindingCases: rows.filter(row => row.gatingFindings > 0).length,
    hostSourceExecutions: rows.reduce((sum, row) => sum + Object.values(row.localSources).reduce((a, b) => a + b, 0), 0),
    localDeltaReviews: rows.reduce((sum, row) => sum + row.localReviewChecks, 0),
    modelPortRefusals: rows.reduce((sum, row) => sum + row.simulatedModelTurns, 0),
    rollbacks: rollbackCount,
    truthWorsenedRollbacks,
    rollbackPrecision: rollbackCount ? truthWorsenedRollbacks / rollbackCount : null,
    measuredFlagged,
    measuredTruePositives,
    measuredFalsePositiveShams: sham.filter(row => row.firstMeasuredFindings.length > 0).length,
    measuredDetectionPrecision: measuredFlagged ? measuredTruePositives / measuredFlagged : null,
    measuredDetectionRecall: defective.length ? measuredTruePositives / defective.length : 0,
    ...(surgicalCropSummary ? { surgicalCropSummary } : {}),
  };
}

async function resolveCropsDir(raw: string): Promise<string> {
  if (forbidden.test(raw)) throw new Error('Repair replay accepts development paths only.');
  const parent = await developmentPath(dirname(raw));
  const target = join(parent, parse(raw).base);
  await mkdir(target, { recursive: true });
  return developmentPath(target);
}

export async function runDamageRepairRehearsal(options: Readonly<{
  bankDirectory: string;
  cases?: readonly string[];
  surgicalMode: 'none' | 'mock' | 'oracle-upper-bound' | 'live';
  nativeScale?: boolean;
  live?: LiveSurgicalContext;
  photoRoot?: string;
  cropsDir?: string;
}>) {
  const started = performance.now();
  if (
    forbidden.test(options.bankDirectory)
    || (options.cropsDir && forbidden.test(options.cropsDir))
    || (options.photoRoot && forbidden.test(options.photoRoot))
  ) {
    throw new Error('Repair replay accepts development paths only.');
  }
  const bankDirectory = await developmentPath(options.bankDirectory);
  const resolvedCropsDir = options.cropsDir ? await resolveCropsDir(options.cropsDir) : null;
  const candidatePhotoRoot = options.photoRoot ?? (existsSync(DEFAULT_DEVELOPMENT_PHOTO_ROOT) ? DEFAULT_DEVELOPMENT_PHOTO_ROOT : undefined);
  const resolvedPhotoRoot = candidatePhotoRoot ? await developmentPath(candidatePhotoRoot) : null;
  const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim();
  const revision = git('rev-parse', 'HEAD');
  const mainRevision = git('rev-parse', 'origin/main');
  const engineChanges = git('diff', '--no-ext-diff', 'origin/main', '--', 'src', 'scripts/generalImageWorker');
  const bank = await readBank(bankDirectory);
  const surgical = options.surgicalMode !== 'none';
  const selectedCases = options.cases?.length
    ? options.cases.map(id => {
      const match = bank.cases.find(row => row.id === id);
      if (!match) throw new Error(`Unknown damage-bank case ID: ${id}.`);
      return match;
    })
    : surgical ? bank.cases.filter(row => row.scene.split === 'test') : bank.cases;
  if (!selectedCases.length) throw new Error('Supply at least one case ID after --cases.');

  const activeLive = options.surgicalMode === 'mock' && !options.live
    ? await createHonestMockGeminiSurgicalContext(new AbortController().signal)
    : options.live;
  const contextCache = new Map<string, DevelopmentContextFrame>();
  const needsPhotoContext = options.surgicalMode === 'live' || options.surgicalMode === 'mock';

  const rows: Result[] = [];
  const measuredRows: Result[] = [];
  const cropFiles: Record<string, { readonly compare: string; readonly final: string; readonly candidate?: string }> = {};
  const familyCropWritten = new Set<Family>();

  for (const row of selectedCases) {
    const item = await readCase(bankDirectory, row, bank.roiSize);
    const contextFrame = needsPhotoContext && resolvedPhotoRoot
      ? await loadDevelopmentContextFrame(resolvedPhotoRoot, row.scene, bank.roiSize[0], bank.roiSize[1], contextCache)
      : null;
    const localRun = await replayRepairCase(
      item, false, surgical ? 'local' : undefined, undefined, Boolean(resolvedCropsDir), null, options,
    );
    const paidRun = await replayRepairCase(
      item,
      !surgical,
      options.surgicalMode === 'none' ? undefined : options.surgicalMode,
      activeLive,
      Boolean(resolvedCropsDir),
      contextFrame,
      options,
    );
    measuredRows.push(localRun.row);
    rows.push(paidRun.row);

    if (resolvedCropsDir && paidRun.finalRaster && localRun.finalRaster) {
      const shouldWrite = paidRun.row.oracleCalls > 0 || !familyCropWritten.has(row.family);
      if (shouldWrite) {
        familyCropWritten.add(row.family);
        const comparePath = join(resolvedCropsDir, `${row.id}-compare-1x1.png`);
        const finalPath = join(resolvedCropsDir, `${row.id}-real-1x1.png`);
        const strip = composeHorizontalStrip([item.source, localRun.finalRaster, paidRun.finalRaster, item.truth]);
        await writeFile(comparePath, encodeRgba8Png(strip));
        await writeFile(finalPath, encodeRgba8Png(paidRun.finalRaster));
        let candidatePath: string | undefined;
        if (paidRun.rejectedCandidateRaster) {
          candidatePath = join(resolvedCropsDir, `${row.id}-candidate-1x1.png`);
          await writeFile(candidatePath, encodeRgba8Png(paidRun.rejectedCandidateRaster));
        }
        cropFiles[row.id] = { compare: comparePath, final: finalPath, ...(candidatePath ? { candidate: candidatePath } : {}) };
      }
    }
  }

  const totals = summarize(rows);
  const splits = Object.fromEntries(['fit', 'test'].map(split => [split, summarize(rows.filter(row => row.split === split))]));
  const measuredOnly = summarize(measuredRows);
  const families = Object.fromEntries(Object.keys(findingPrimitives).filter(family => family !== 'clean-sham')
    .map(family => [family, summarize(rows.filter(row => row.family === family))]));
  const ledger = options.surgicalMode === 'live' ? (activeLive?.ledger ?? null) : null;
  return {
    bankSha256: bank.bankSha256,
    revision,
    mainRevision,
    engineMatchesMain: engineChanges === '',
    engineChangesSha256: sha256(Buffer.from(engineChanges)),
    elapsedSeconds: (performance.now() - started) / 1000,
    paidCalls: ledger ? ledger.entries.filter(entry => entry.dispatch === 'sent' || entry.dispatch === 'unknown').length : 0,
    settledSpendMicros: ledger?.settledMicros ?? 0,
    surgicalMode: options.surgicalMode,
    nativeScale: Boolean(options.nativeScale),
    surgicalMock: options.surgicalMode === 'mock',
    surgicalOracleUpperBound: options.surgicalMode === 'oracle-upper-bound',
    surgicalLive: options.surgicalMode === 'live',
    ...(ledger ? { spendLedger: ledger } : {}),
    ...(resolvedCropsDir ? { cropsDir: resolvedCropsDir, cropFiles } : {}),
    totals,
    splits,
    measuredOnly,
    families,
    rows,
    measuredRows,
  };
}

async function main() {
  const { values } = parseArgs({
    options: {
      bank: { type: 'string' },
      out: { type: 'string' },
      cases: { type: 'string' },
      'photo-root': { type: 'string' },
      'surgical-mock': { type: 'boolean' },
      'native-scale': { type: 'boolean' },
      'surgical-oracle-upper-bound': { type: 'boolean' },
      'surgical-oracle': { type: 'boolean' },
      'surgical-live': { type: 'boolean' },
      'max-spend-micros': { type: 'string' },
      'crops-dir': { type: 'string' },
    },
  });
  if (!values.bank || !values.out) throw new Error('Supply --bank <directory> and --out <new receipt.json>.');
  if (values['surgical-oracle']) {
    throw new Error('Use --surgical-mock for the honest input-only mock, or --surgical-oracle-upper-bound for the truth-slicing upper bound.');
  }
  const chosenModes = [values['surgical-mock'], values['surgical-oracle-upper-bound'], values['surgical-live']].filter(Boolean);
  if (chosenModes.length > 1) {
    throw new Error('Choose at most one of --surgical-mock, --surgical-oracle-upper-bound, or --surgical-live.');
  }
  if (forbidden.test(values.out)) throw new Error('Repair replay accepts development paths only.');
  const outputParent = await developmentPath(dirname(values.out));
  const output = join(outputParent, parse(values.out).base);
  const surgicalMode = values['surgical-live']
    ? 'live'
    : values['surgical-mock']
      ? 'mock'
      : values['surgical-oracle-upper-bound']
        ? 'oracle-upper-bound'
        : 'none';
  const caseIds = values.cases ? values.cases.split(',').map(id => id.trim()).filter(Boolean) : undefined;
  let live: LiveSurgicalContext | undefined;
  if (surgicalMode === 'live') {
    const apiKey = process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim();
    if (!apiKey) {
      throw new Error('Live surgical replay requires GEMINI_API_KEY or GOOGLE_API_KEY via the photo-editor session.');
    }
    const capMicros = values['max-spend-micros'] ? Number(values['max-spend-micros']) : DEFAULT_LIVE_SPEND_CAP_MICROS;
    const ledger = createLiveSpendLedger(capMicros);
    const service = createGeminiFullFrameImageService({
      apiKey,
      maxCostMicrosPerCall: GEMINI_IMAGE_MIN_RESERVATION_MICROS,
    });
    const serviceStatus = await service.status(new AbortController().signal);
    live = { service, serviceStatus, ledger };
  }

  const receipt = await runDamageRepairRehearsal({
    bankDirectory: values.bank,
    cases: caseIds,
    surgicalMode,
    nativeScale: values['native-scale'],
    live,
    photoRoot: values['photo-root'],
    cropsDir: values['crops-dir'],
  });
  await writeFile(output, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ ...receipt, families: undefined, rows: undefined, measuredRows: undefined }, null, 2));
  if (surgicalMode === 'oracle-upper-bound' && !values.cases) {
    const { totals, families } = receipt;
    const failures = [
      totals.oracleCalls === 0 && 'No detector-scoped crop reached the oracle upper bound.',
      totals.changedOutsideCollarPx > 0 && 'Repairs wrote outside the four-pixel truth collar.',
      (totals.shamOracleCalls > 0 || totals.driftedShams > 0) && 'A clean sham dispatched or changed.',
      totals.worsenedCaseCount > 0 && 'At least one case worsened.',
      ...(['broken-rail-and-junction', 'erased-and-duplicated-hardware'] as const).map(family =>
        families[family]!.relativeMaeReductionPct < 40 && `${family} did not reduce defect-mask MAE by 40%.`),
    ].filter(Boolean);
    if (failures.length) throw new Error(failures.join(' '));
  }
  const { rows, totals } = receipt;
  const hasDefectiveCase = rows.some(row => row.family !== 'clean-sham');
  if (surgicalMode === 'none' && (totals.reviewedCases !== rows.length
    || (hasDefectiveCase && totals.fixtureFindingCases === 0 && totals.improvedCaseCount === 0))) {
    throw new Error('The replay did not exercise the repair ladder.');
  }
}

if (isEntryModule(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
