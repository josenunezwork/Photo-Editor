import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, readFile, readlink, realpath, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import jpeg from 'jpeg-js';
import { adaptResolveMatteForRunner } from '@/automationRuntime/generalImage/layerProgramFlow';
import { createGeneralImageProgramWorkerSources } from '@/automationRuntime/generalImage/generalImageProgramWorkerSources';
import { createFallbackCataloguePorts, InMemoryLayerRenderCache } from '@/lib/automation/generalImage/catalogueLayerRunner';
import { resampleRgbaCatmullRom } from '@/lib/automation/generalImage/detailTransfer';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication, renderNativeLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram } from '@/lib/automation/generalImage/layerProgramRunner';
import type { LayerProgram, MatteExpr, PartAtlas, PartAtlasPartMeta, PixelRect, RgbCrop, RunSourceFn, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { parseGeneralImageLayerSourceRequest } from '@/lib/automation/generalImage/layerSourceProtocol';
import * as logoPlacement from '@/lib/automation/generalImage/logoPlacement';
import { computeRing } from '@/lib/automation/generalImage/matteExpr';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageExperimentRequest } from '@/lib/automation/generalImage/protocol';
import { maskBoundingBox } from '@/lib/automation/generalImage/sceneModelAnalysis';
import { clampCropToMatte, runSource, runSourceWithContext, SourceUnavailableError } from '@/lib/automation/generalImage/sources';
import { restoreVisibleCleanPlateGrain } from '@/lib/automation/generalImage/sources/assetSource';
import { fillMatchRing } from '@/lib/automation/generalImage/sources/fillSource';
import { runDeviceDonorInpaint } from '@/lib/automation/generalImage/sources/inpaintSource';
import type { GeneralImageAsset, GeneralImageExperimentOutcome, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { deltaE2000Srgb8, median, srgb8ToLab, srgbLuma709 } from '@/lib/marketplace/color';
import type { RgbaImage, Size } from '@/lib/marketplace/types';
import { executeWorkerLayerSource } from '../generalImageWorker/layerSourceExecutor';
import { GENERAL_IMAGE_HOST_PYTHON_SHA256, prepareGeneralImageProgram } from '../generalImageWorker/pythonPreludes';
import { GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, qualifiedGeneralImagePythonTools } from '../generalImageWorker/pythonToolContext';
import type { GeneralImageComputeRunner } from '../generalImageWorker/service';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Inputs and Development Path Admission — Route families, manifest validation, and case packet loading.
//   2. Grounding and Execution Counters — Reference masks, grounding atlas, and measured route dispatch.
//   3. Placement and Mark-Replace Scoring — Placement error, write spill, encoded ink, and the mark-replace verdict.
//   4. Perspective Replay — Perspective placement execution and output measurements.
//   5. Default-Route Replay — Retained-raster checks, route observation, and the Ask path.
//   6. Replay Dispatch and Legacy Cases — Direct execution and scoring for the remaining insertion families.
//   7. Summary and CLI — Per-family summaries, rehearsal arguments, and entry-point dispatch.
// Search for "── N." to jump. Readers that parse this file as text: none.

// ── 1. Inputs and Development Path Admission ───────────────────────────────────
const exec = promisify(execFile);
const digest = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
const perspective = 'perspective-insertion';
const defaultRouteBank = 'default-route-v2';
const legacyFamilies = ['surface-graphic-add', 'mark-replace', 'cutout-composite-blend', 'layer-paste-harmonize'] as const;
const defaultRouteFamilies = ['surface-graphic-add', 'mark-replace', 'flat-control'] as const;
const gapsBank = 'bank-gaps-v1';
const gapFamilies = ['layer-paste-crossscene', 'studio-softedge', 'studio-softbase'] as const;
const families = [...legacyFamilies, perspective, 'flat-control', ...gapFamilies] as const;
type Family = typeof families[number];
type Route = 'assetSource' | typeof perspective | 'ground-composite' | 'studio-shadow' | 'match-reference-look' | 'masked-tone' | 'harmonize-appearance' | 'ask-default' | 'catalogue-default';
type Split = 'fit' | 'test';
type Point = readonly [number, number];
type Span = readonly [number, number];
interface Item {
  readonly id: string;
  readonly family: Family;
  readonly split: Split;
  readonly regime: 'vendor' | 'native';
  readonly file: string;
  readonly sha256: string;
  readonly sourceSha256: string;
  readonly layout: Readonly<Record<string, Span>>;
  readonly parameters: {
    readonly corners?: readonly Point[];
    readonly panelCorners?: readonly Point[] | null;
    readonly edit?: 'surface-graphic-add' | 'mark-replace';
    readonly controlKind?: 'framed-flat' | 'plain-flat';
    readonly assetFitBox?: readonly [number, number, number, number];
    readonly exposureEv?: number;
  };
}
interface Manifest extends Size {
  readonly schema: 1 | 2 | 3;
  readonly bank?: string;
  readonly assetWidth: number;
  readonly assetHeight: number;
  readonly cases: readonly Item[];
}

const forbidden = /holdout|heldout|held[-_]out|engine-baselines/iu;
const pathCounts = { reached: 0, admitted: 0, rejected: 0 };
function rejectForbidden(path: string) {
  if (!forbidden.test(path)) return;
  pathCounts.rejected++;
  throw new Error('Insertion replay accepts development paths only.');
}

export async function developmentPath(raw: string, newFile = false): Promise<string> {
  pathCounts.reached++;
  rejectForbidden(raw);
  let path = resolve(raw);
  for (let redirects = 0; redirects < 40; redirects++) {
    rejectForbidden(path);
    const parts = path.split(sep).filter(Boolean);
    let current: string = sep;
    let redirected = false;
    for (const [index, part] of parts.entries()) {
      const parent = current;
      current = join(parent, part);
      const info = await lstat(current).catch((error: NodeJS.ErrnoException) => {
        if (newFile && index === parts.length - 1 && error.code === 'ENOENT') return null;
        throw error;
      });
      if (!info?.isSymbolicLink()) {
        if (newFile && index === parts.length - 1 && info) throw new Error('Receipt destination already exists.');
        continue;
      }
      const link = await readlink(current);
      rejectForbidden(link);
      if (newFile && index === parts.length - 1) throw new Error('Receipt destination already exists.');
      path = resolve(isAbsolute(link) ? link : resolve(parent, link), ...parts.slice(index + 1));
      redirected = true;
      break;
    }
    if (redirected) continue;
    const actual = newFile ? join(await realpath(dirname(path)), parts.at(-1)!) : await realpath(path);
    rejectForbidden(actual);
    pathCounts.admitted++;
    return actual;
  }
  throw new Error('Too many development path redirects.');
}

/** The opt-in gap bank: 120 cases, 10 per split, size regime and gap family. */
function readGapsManifest(manifest: Manifest): Manifest {
  if (manifest.cases?.length !== 120) throw new Error('Expected the 120-case gap bank.');
  const ids = new Set<string>();
  const photoSplits = new Map<string, Split>();
  const counts = new Map<string, number>();
  const idPattern = /^\d{2}-(layer-paste-crossscene|studio-softedge|studio-softbase)-[0-3]$/u;
  for (const item of manifest.cases) {
    const needed = item.family === 'layer-paste-crossscene' ? ['foreground', 'plate', 'inside', 'subject']
      : ['studio', 'floor', 'shadow', 'subject', 'authorized'];
    if (!idPattern.test(item.id) || item.file !== `${item.id}.bin` || ids.has(item.id)
      || !(gapFamilies as readonly string[]).includes(item.family) || !item.id.includes(item.family)
      || !['fit', 'test'].includes(item.split) || !['vendor', 'native'].includes(item.regime)
      || !/^[a-f0-9]{64}$/u.test(item.sourceSha256) || needed.some(name => !Object.hasOwn(item.layout, name))) {
      throw new Error('Invalid gap bank case registration.');
    }
    if (photoSplits.has(item.sourceSha256) && photoSplits.get(item.sourceSha256) !== item.split) {
      throw new Error('A gap bank source crossed splits.');
    }
    photoSplits.set(item.sourceSha256, item.split);
    ids.add(item.id);
    const cell = `${item.split}/${item.regime}/${item.family}`;
    counts.set(cell, (counts.get(cell) ?? 0) + 1);
  }
  if (counts.size !== 12 || [...counts.values()].some(count => count !== 10)) {
    throw new Error('The gap bank must be balanced by split, size regime and family.');
  }
  return manifest;
}

export function readManifest(data: Buffer): Manifest {
  const manifest = JSON.parse(data.toString('utf8')) as Manifest;
  if (manifest.schema === 3 && manifest.bank === gapsBank) {
    if (manifest.width !== 320 || manifest.height !== 256 || manifest.assetWidth !== 96 || manifest.assetHeight !== 48) {
      throw new Error('Expected the 320 x 256 gap bank grid.');
    }
    return readGapsManifest(manifest);
  }
  const defaultRoute = manifest.schema === 2 && manifest.bank === defaultRouteBank;
  const perspectiveBank = manifest.schema === 1 && manifest.cases?.length === 80;
  if (manifest.width !== 320 || manifest.height !== 256
    || manifest.assetWidth !== 96 || manifest.assetHeight !== 48
    || (defaultRoute
      ? manifest.cases?.length !== 92
      : (manifest.schema !== 1 || (!perspectiveBank && manifest.cases?.length !== 160)))) {
    throw new Error('Expected the v1 insertion blend bank, its 80-case perspective extension, or the v2 92-case default-route bank.');
  }
  const ids = new Set<string>();
  const photoSplits = new Map<string, Split>();
  const counts = new Map<string, number>();
  const isQuad = (quad: readonly Point[] | null | undefined): quad is readonly Point[] =>
    Boolean(quad && quad.length === 4 && quad.every(point => point.length === 2 && point.every(Number.isFinite)));
  for (const item of manifest.cases) {
    const id = defaultRoute
      ? /^\d{2}-default-(surface-graphic-add|mark-replace|flat-control)-[0-3]$/u
      : perspectiveBank
        ? /^\d{2}-perspective-insertion-(surface-graphic-add|mark-replace)-[0-3]$/u
        : /^\d{2}-(surface-graphic-add|mark-replace|cutout-composite-blend|layer-paste-harmonize)-[0-3]$/u;
    if (!id.test(item.id)
      || item.file !== `${item.id}.bin` || ids.has(item.id) || !families.includes(item.family)
      || !item.id.includes(item.family) || !['fit', 'test'].includes(item.split)
      || !['vendor', 'native'].includes(item.regime) || !/^[a-f0-9]{64}$/u.test(item.sourceSha256)) {
      throw new Error('Invalid insertion blend case registration.');
    }
    if (defaultRoute) {
      const { panelCorners, corners, assetFitBox, controlKind } = item.parameters;
      const hasValidBox = Boolean(assetFitBox && assetFitBox.length === 4 && assetFitBox.every(Number.isFinite));
      const needsPanel = item.family !== 'flat-control' || controlKind === 'framed-flat';
      if (!(defaultRouteFamilies as readonly string[]).includes(item.family)
        || !hasValidBox || !isQuad(corners) || (needsPanel && !isQuad(panelCorners))
        || Object.hasOwn(item.layout, 'oldMark') !== (item.family === 'mark-replace')) {
        throw new Error('Invalid default-route v2 geometry or replacement mask registration.');
      }
    } else if (perspectiveBank) {
      const { edit, panelCorners, corners } = item.parameters;
      if (item.family !== perspective || edit !== item.id.split('-').slice(3, -1).join('-')
        || !isQuad(panelCorners) || !isQuad(corners)
        || Object.hasOwn(item.layout, 'oldMark') !== (edit === 'mark-replace')) {
        throw new Error('Invalid perspective geometry or replacement mask registration.');
      }
    }
    if (photoSplits.has(item.sourceSha256) && photoSplits.get(item.sourceSha256) !== item.split) {
      throw new Error('An insertion blend source crossed splits.');
    }
    photoSplits.set(item.sourceSha256, item.split);
    ids.add(item.id);
    const cell = `${item.split}/${item.regime}/${item.family}/${item.parameters.edit ?? ''}`;
    counts.set(cell, (counts.get(cell) ?? 0) + 1);
  }
  if (defaultRoute) {
    const validBalance = counts.size === 12 && [...counts.entries()].every(([cell, count]) =>
      cell.includes('/flat-control/') ? count === 3 : count === 10);
    if (!validBalance) throw new Error('The v2 default-route bank must be balanced by split, size regime and family.');
  } else if (counts.size !== (perspectiveBank ? 8 : 16) || [...counts.values()].some(count => count !== 10)) {
    throw new Error('The insertion bank must be balanced by split, size regime and family.');
  }
  return manifest;
}

export function openPacket(packet: Buffer, item: Item, size: Size) {
  if (digest(packet) !== item.sha256) throw new Error(`Checksum mismatch for ${item.id}.`);
  const pixels = size.width * size.height;
  const bytes = (name: string, length: number): Uint8Array => {
    if (!Object.hasOwn(item.layout, name)) throw new Error(`Missing ${name} for ${item.id}.`);
    const [offset, storedLength] = item.layout[name]!;
    if (!Number.isSafeInteger(offset) || offset < 0 || storedLength !== length || offset + length > packet.length) {
      throw new Error(`Invalid ${name} extent for ${item.id}.`);
    }
    // Engine rasters rely on Uint8Array#slice making a copy. Buffer#slice
    // would alias the original packet and invalidate before/after scoring.
    return new Uint8Array(packet.buffer, packet.byteOffset + offset, length);
  };
  return {
    raster: (name: string, shape = size): RgbaImage => ({ ...shape, data: bytes(name, shape.width * shape.height * 4) }),
    mask: (name: string) => bytes(name, pixels),
    optionalMask: (name: string) => Object.hasOwn(item.layout, name) ? bytes(name, pixels) : null,
  };
}
// ── 2. Grounding and Execution Counters ────────────────────────────────────────
type Packet = ReturnType<typeof openPacket>;

function cropMask(mask: Uint8Array, width: number, roi?: PixelRect): Uint8Array {
  if (!roi) return mask;
  const out = new Uint8Array(roi.width * roi.height);
  for (let y = 0; y < roi.height; y++) {
    const offset = (roi.y + y) * width + roi.x;
    out.set(mask.subarray(offset, offset + roi.width), y * roi.width);
  }
  return out;
}

function atlasFor(size: Size, parts: Readonly<Record<string, Uint8Array>>): PartAtlas {
  return {
    workingSize: size, nativeSize: size, listParts: () => Object.keys(parts), listPicks: () => [],
    isReliable: ref => 'part' in ref && Object.hasOwn(parts, ref.part),
    getMask: (ref, _grid, roi) => 'part' in ref && Object.hasOwn(parts, ref.part)
      ? cropMask(parts[ref.part]!, size.width, roi) : null,
  };
}

// Runs the prepared closed worker program against in-memory assets. The
// rehearsal has no model, remote service, or Docker qualification dependency.
const python = `
import base64, json, sys
import numpy as np

request = json.load(sys.stdin)
images = {
    a["id"]: np.frombuffer(base64.b64decode(a["rgbaBase64"]), np.uint8).reshape(a["height"], a["width"], 4).copy()
    for a in request["assets"]
}
source = next(a["id"] for a in request["assets"] if a["role"] == "source")
namespace = {}
exec(compile(request["program"], "<insertion-truth-worker>", "exec"), namespace)
result = namespace["edit"](images, {"sourceAssetId": source})
pixels = np.ascontiguousarray(result["pixels"], dtype=np.uint8)
h, w, _ = pixels.shape
json.dump({
    "kind": "candidate",
    "pixels": {"width": w, "height": h, "rgbaBase64": base64.b64encode(pixels).decode("ascii")},
    "report": {"summary": result["summary"], "measurements": {k: float(v) for k, v in result["measurements"].items()}},
}, sys.stdout, allow_nan=False)
`;
import { isEntryModule } from '../lib/isEntryModule';

const routeCalls = {
  assetSource: 0, workerRequests: 0, workerPrograms: 0, workerGroundApplied: 0,
  studioShadow: 0, studioLook: 0, toneReferenceReads: 0, maskedTone: 0, harmonize: 0,
};
const perspectiveCalls = { preview: 0, coldNative: 0, surfacePreview: 0, surfaceColdNative: 0,
  retainedNative: 0, removeOldPreview: 0, removeOldNative: 0 };
const defaultRouteCalls = {
  askCases: 0, askMarkReplaceDiagnostics: 0, askRetainedSurfaceReplay: 0,
  askSurfaceNative: 0, askSandwichSurfaceNative: 0, askSandwichFlatNative: 0, askFlatFallback: 0,
  catalogueCases: 0, catalogueSurfaceNative: 0, catalogueSandwichSurfaceNative: 0,
  catalogueSandwichFlatNative: 0, catalogueFlatFallback: 0,
  localPlateGrainChecks: 0, localPlateGrainRestored: 0,
};
const markReplaceGateCalls = {
  reached: 0, subjectPassed: 0, subjectUnoccludedPassed: 0,
  oldOnlyPassed: 0, combinedPassed: 0, unoccludedCombinedPassed: 0, rejected: 0,
};

export function getExecutionCounters() {
  return {
    routeCalls: { ...routeCalls },
    perspectiveCalls: { ...perspectiveCalls },
    defaultRouteCalls: { ...defaultRouteCalls },
    markReplaceGateCalls: { ...markReplaceGateCalls },
    paths: { ...pathCounts },
  };
}
const compute: GeneralImageComputeRunner = {
  available: async () => true,
  cancel: async () => {},
  qualifiedPythonTools: () => qualifiedGeneralImagePythonTools({
    imageId: `sha256:${'0'.repeat(64)}`, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION,
  }),
  async experiment(request, signal): Promise<GeneralImageExperimentOutcome> {
    if (!parseGeneralImageExperimentRequest(request)) throw new Error('Worker experiment request failed protocol validation.');
    const prepared = prepareGeneralImageProgram(request.program);
    if (!prepared) throw new Error('Could not pack the ground-composite program.');
    routeCalls.workerPrograms++;
    const child = exec('python3.11', ['-I', '-c', python], {
      signal, maxBuffer: 4 * 1024 * 1024,
      env: { PATH: process.env.PATH, OPENBLAS_NUM_THREADS: '1', OMP_NUM_THREADS: '1' },
    });
    child.child.stdin!.on('error', () => {});
    child.child.stdin!.end(JSON.stringify({ program: prepared.program, assets: request.assets }));
    const { stdout } = await child;
    return JSON.parse(stdout) as GeneralImageExperimentOutcome;
  },
};

function localGroundSource(source: RgbaImage, taskId: string, signal: AbortSignal) {
  const pixels = encodeGeneralImagePixels(source.width, source.height, source.data);
  if (!pixels) throw new Error('Could not encode the ground-composite source.');
  const input = { ...pixels, id: 'input', name: 'Insertion truth crop', role: 'source' as const };
  const unavailable = async (): Promise<never> => { throw new Error('Only local ground-composite is registered.'); };
  const worker: GeneralImageWorkerPort = {
    status: unavailable, propose: unavailable, imageEdit: unavailable, experiment: unavailable, cancel: unavailable,
    async runLayerSource(request, workerSignal) {
      if (!parseGeneralImageLayerSourceRequest(request) || request.kind !== 'ground-composite') {
        throw new Error('Unexpected or invalid ground-composite request.');
      }
      routeCalls.workerRequests++;
      const result = await executeWorkerLayerSource(request, compute, workerSignal);
      if (result.kind === 'pixels' && result.measurements.groundApplied === 1) routeCalls.workerGroundApplied++;
      return result;
    },
  };
  return createGeneralImageProgramWorkerSources(worker, {
    source: input, workingBytes: source.data, nativeSize: source, assets: [input],
    layerSources: ['ground-composite'], sceneModel: null, taskId, signal, dispatchGenerativeSource: unavailable,
  });
}

// ── 3. Placement and Mark-Replace Scoring ──────────────────────────────────────
function percentile95(values: number[]): number | null {
  if (!values.length) return null;
  values.sort((a, b) => a - b);
  return values[Math.ceil(.95 * values.length) - 1]!;
}

function flatPlacement(box: PixelRect, asset: Size) {
  const { x: left, y: top, width, height } = box;
  const scale = Math.min(width / asset.width, height / asset.height);
  const w = Math.floor(asset.width * scale);
  const h = Math.floor(asset.height * scale);
  const x = left + Math.floor((width - w) / 2);
  const y = top + Math.floor((height - h) / 2);
  return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]] as const;
}

function cornerError(corners: readonly Point[], fitted: readonly Point[]) {
  return Math.max(...corners.map(([u, v], i) => Math.hypot(u - fitted[i]![0], v - fitted[i]![1])));
}

function placementError(item: Item, asset: Size): number | null {
  const { corners, assetFitBox } = item.parameters;
  if (!corners || !assetFitBox) return null;
  const [x, y, right, bottom] = assetFitBox;
  return cornerError(corners, flatPlacement({ x, y, width: right - x, height: bottom - y }, asset));
}

function encodedSpill(source: RgbaImage, image: RgbaImage, protect: Uint8Array) {
  const roundTrip = (raster: RgbaImage) => jpeg.decode(jpeg.encode({
    width: raster.width, height: raster.height, data: Buffer.from(raster.data),
  }, 90).data).data;
  const before = roundTrip(source);
  const after = roundTrip(image);
  let pixels = 0;
  for (let i = 0; i < protect.length; i++) {
    if (!protect[i]) continue;
    const p = i * 4;
    if (source.data[p] !== image.data[p] || source.data[p + 1] !== image.data[p + 1]
      || source.data[p + 2] !== image.data[p + 2]) continue;
    if (before[p] !== after[p] || before[p + 1] !== after[p + 1] || before[p + 2] !== after[p + 2]) pixels++;
  }
  return pixels;
}

// Orthogonal mark-replace gate thresholds defined in docs/engine-loop/feasibility-classes.md.
export const MARK_REPLACE_GATE_THRESHOLDS = {
  subjectDeltaE00P95Max: 2.0,
  placementCornerPxErrorMax: 1.5,
  boundaryStepP95Max: 6.5,
  oldOnlyGrainRatioErrorMax: 0.50,
  oldOnlyGrainExpectedRmsMin: 1.0,
  oldOnlyResidualInkChromaP95Max: 6.0,
  oldOnlyMaeFlatFloor: 4.5,
  oldOnlyMaeOracleScale: 3.0,
  oldOnlyMaeOracleOffset: 2.5,
} as const;

export interface MarkReplaceGateVerdict {
  readonly subjectPass: boolean;
  readonly subjectUnoccludedPass: boolean;
  readonly oldOnlyPass: boolean;
  readonly passed: boolean;
  readonly passedUnoccludedSubjectAndOldOnly: boolean;
  readonly oldOnlyMaeLimit: number | null;
  readonly reasons: readonly string[];
}

export interface ScoreMasks {
  readonly allowed: Uint8Array;
  readonly inside: Uint8Array;
  readonly protect: Uint8Array | null;
  readonly halo: Uint8Array | null;
  readonly shadow: Uint8Array | null;
  readonly grain: Uint8Array | null;
  readonly subject?: Uint8Array;
  readonly oldMark?: Uint8Array;
  readonly oldOnly?: Uint8Array;
  /** Region for the studio-shadow shape score; absent on every other route. */
  readonly shapeRegion?: Uint8Array;
}

// Estimates the information-theoretic 8-bit quantization-midpoint MAE floor on
// oldOnly directly from (source, truth) without hardcoding overlay opacity.
export function estimateOracleQuantMidMae(
  source: RgbaImage,
  truth: RgbaImage,
  oldOnly: Uint8Array,
  oldMark?: Uint8Array,
): number | null {
  const { width, height } = truth;
  const src = source.data;
  const tr = truth.data;
  const support = oldMark ?? oldOnly;
  const indices: number[] = [];
  const interior: number[] = [];
  for (let i = 0; i < oldOnly.length; i++) {
    if (!oldOnly[i]) continue;
    indices.push(i);
    const x = i % width;
    const y = Math.floor(i / width);
    if (x >= 2 && x < width - 2 && y >= 2 && y < height - 2
      && support[i - 2] && support[i + 2] && support[i - 2 * width] && support[i + 2 * width]) {
      interior.push(i);
    }
  }
  if (indices.length < 8) return null;
  const fitSet = interior.length >= 24 ? interior : indices;
  const step = Math.max(1, Math.floor(fitSet.length / 100));
  const sample = fitSet.filter((_, k) => k % step === 0);
  let slopes: number[] = [];
  for (const minDx of [16, 8, 4]) {
    slopes = [];
    for (let c = 0; c < 3; c++) {
      for (let a = 0; a < sample.length; a++) {
        const ia = sample[a]! * 4 + c;
        for (let b = a + 1; b < sample.length; b++) {
          const ib = sample[b]! * 4 + c;
          const dx = tr[ib]! - tr[ia]!;
          if (Math.abs(dx) < minDx) continue;
          const sl = (src[ib]! - src[ia]!) / dx;
          if (sl >= 0 && sl <= 1.05) slopes.push(sl);
        }
      }
    }
    if (slopes.length >= 20) break;
  }
  const tEst = slopes.length ? Math.max(0, Math.min(1, median(slopes))) : 0;
  const bEst = [0, 1, 2].map(c => median(fitSet.map(i => src[i * 4 + c]! - tEst * tr[i * 4 + c]!)));
  const inliers = fitSet.filter(i =>
    [0, 1, 2].every(c => Math.abs(src[i * 4 + c]! - (tEst * tr[i * 4 + c]! + bEst[c]!)) <= 2.5));
  if (inliers.length < 10 || tEst < 0.01) return 0;

  let num = 0;
  let den = 0;
  const meanX = [0, 1, 2].map(c => inliers.reduce((acc, i) => acc + tr[i * 4 + c]!, 0) / inliers.length);
  const meanY = [0, 1, 2].map(c => inliers.reduce((acc, i) => acc + src[i * 4 + c]!, 0) / inliers.length);
  for (let c = 0; c < 3; c++) {
    for (const i of inliers) {
      const dx = tr[i * 4 + c]! - meanX[c]!;
      const dy = src[i * 4 + c]! - meanY[c]!;
      num += dx * dy;
      den += dx * dx;
    }
  }
  const t = den > 1 ? Math.max(0.01, Math.min(1, num / den)) : tEst;
  const b = [0, 1, 2].map(c => meanY[c]! - t * meanX[c]!);

  let errorSum = 0;
  for (const i of indices) {
    const isTranslucent = [0, 1, 2].every(c => Math.abs(src[i * 4 + c]! - Math.round(t * tr[i * 4 + c]! + b[c]!)) <= 1);
    if (!isTranslucent) continue;
    for (let c = 0; c < 3; c++) {
      const y = src[i * 4 + c]!;
      const low = Math.max(0, (y - 0.5 - b[c]!) / t);
      const high = Math.min(255, (y + 0.5 - b[c]!) / t);
      const mid = Math.round(0.5 * (low + high));
      errorSum += Math.abs(mid - tr[i * 4 + c]!);
    }
  }
  return errorSum / (indices.length * 3);
}

// Measures residual old-badge chromaticity in oldOnly along the observed ink
// vector above a tight clean surround ring so textured substrates are not
// mistaken for leftover ink.
export function computeResidualInkChromaP95(
  source: RgbaImage,
  image: RgbaImage,
  truth: RgbaImage,
  masks: { readonly allowed: Uint8Array; readonly oldMark: Uint8Array; readonly subject: Uint8Array; readonly oldOnly: Uint8Array },
): number | null {
  const { width, height } = truth;
  const { allowed, oldMark, subject, oldOnly } = masks;
  const oldIndices: number[] = [];
  for (let i = 0; i < oldOnly.length; i++) if (oldOnly[i]) oldIndices.push(i);
  if (!oldIndices.length) return null;

  const ringA: number[] = [];
  const ringB: number[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!allowed[i] || oldMark[i] || subject[i]) continue;
      let near = false;
      for (let dy = -4; dy <= 4 && !near; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= height) continue;
        for (let dx = -4; dx <= 4; dx++) {
          const xx = x + dx;
          if (xx >= 0 && xx < width && oldMark[yy * width + xx]) {
            near = true;
            break;
          }
        }
      }
      if (!near) continue;
      const p = 4 * i;
      const lab = srgb8ToLab(source.data[p]!, source.data[p + 1]!, source.data[p + 2]!);
      ringA.push(lab.a);
      ringB.push(lab.b);
    }
  }

  let daSum = 0;
  let dbSum = 0;
  for (const i of oldIndices) {
    const p = 4 * i;
    const ls = srgb8ToLab(source.data[p]!, source.data[p + 1]!, source.data[p + 2]!);
    const lt = srgb8ToLab(truth.data[p]!, truth.data[p + 1]!, truth.data[p + 2]!);
    daSum += ls.a - lt.a;
    dbSum += ls.b - lt.b;
  }
  const inkA = daSum / oldIndices.length;
  const inkB = dbSum / oldIndices.length;
  const inkMag = Math.hypot(inkA, inkB);
  const ux = inkMag > 1e-3 ? inkA / inkMag : 0;
  const uy = inkMag > 1e-3 ? inkB / inkMag : 0;

  const ringMedA = ringA.length ? median(ringA) : 0;
  const ringMedB = ringB.length ? median(ringB) : 0;
  const ringProj = ringA.map((a, k) => (a - ringMedA) * ux + (ringB[k]! - ringMedB) * uy);
  const ringP95 = percentile95(ringProj) ?? 0;

  const excess: number[] = [];
  for (const i of oldIndices) {
    const p = 4 * i;
    const lc = srgb8ToLab(image.data[p]!, image.data[p + 1]!, image.data[p + 2]!);
    if (inkMag >= 3.0) {
      const proj = (lc.a - ringMedA) * ux + (lc.b - ringMedB) * uy;
      excess.push(Math.max(0, proj - ringP95));
    } else {
      const lt = srgb8ToLab(truth.data[p]!, truth.data[p + 1]!, truth.data[p + 2]!);
      excess.push(Math.hypot(lc.a - lt.a, lc.b - lt.b));
    }
  }
  return percentile95(excess);
}

export const SHADOW_SHAPE_SUPPORT_THRESHOLD = 2;

/**
 * Shape of the shadow, beside MAE: luminance drop maps (input minus render, input minus truth,
 * clamped at 0) inside `region`. Definitions are pre-registered in docs/engine-loop/blend-truth.md.
 */
export function shadowShape(source: RgbaImage, image: RgbaImage, truth: RgbaImage, region: Uint8Array) {
  const { width, height } = truth;
  const n = width * height;
  const luma = (d: Uint8Array, i: number) => srgbLuma709(d[4 * i]!, d[4 * i + 1]!, d[4 * i + 2]!);
  const a = new Float64Array(n), b = new Float64Array(n);
  const rowA = new Float64Array(height), colA = new Float64Array(width);
  const rowB = new Float64Array(height), colB = new Float64Array(width);
  let count = 0, sumA = 0, sumB = 0, inter = 0, union = 0, totalA = 0, totalB = 0;
  for (let i = 0; i < n; i++) {
    if (!region[i]) continue;
    const base = luma(source.data, i);
    const da = Math.max(0, base - luma(image.data, i));
    const db = Math.max(0, base - luma(truth.data, i));
    a[i] = da; b[i] = db;
    count++; sumA += da; sumB += db; totalA += da; totalB += db;
    const x = i % width, y = (i - x) / width;
    rowA[y]! += da; colA[x]! += da; rowB[y]! += db; colB[x]! += db;
    const inA = da >= SHADOW_SHAPE_SUPPORT_THRESHOLD, inB = db >= SHADOW_SHAPE_SUPPORT_THRESHOLD;
    if (inA && inB) inter++;
    if (inA || inB) union++;
  }
  let correlation: number | null = null;
  if (count) {
    const mA = sumA / count, mB = sumB / count;
    let cov = 0, vA = 0, vB = 0;
    for (let i = 0; i < n; i++) {
      if (!region[i]) continue;
      const x = a[i]! - mA, y = b[i]! - mB;
      cov += x * y; vA += x * x; vB += y * y;
    }
    correlation = vA > 1e-9 && vB > 1e-9 ? cov / Math.sqrt(vA * vB) : null;
  }
  const argmax = (v: Float64Array) => { let best = 0; for (let k = 1; k < v.length; k++) if (v[k]! > v[best]!) best = k; return best; };
  const centroid = (v: Float64Array, total: number) => { let s = 0; for (let k = 0; k < v.length; k++) s += k * v[k]!; return s / total; };
  const both = totalA > 0 && totalB > 0;
  // Per-column drop is flat across wide products, so a column argmax is a tie-break artefact; the row argmax and the
  // drop-weighted centroid column are stable. Both are absolute render-vs-truth distances in crop pixels.
  const contactRowOffsetPx = both ? Math.abs(argmax(rowA) - argmax(rowB)) : null;
  const centroidColOffsetPx = both ? Math.abs(centroid(colA, totalA) - centroid(colB, totalB)) : null;
  return { correlation, iou: union ? inter / union : null, contactRowOffsetPx, centroidColOffsetPx };
}

/**
 * Row of the largest per-row drop sum (input minus image, clamped at 0, inside `region`) for the render and for the
 * truth, first index on ties. `null` when a map is all zero. The studio-softbase rows report their difference.
 */
export function peakDropRows(source: RgbaImage, image: RgbaImage, truth: RgbaImage, region: Uint8Array) {
  const { width, height } = truth;
  const luma = (d: Uint8Array, i: number) => srgbLuma709(d[4 * i]!, d[4 * i + 1]!, d[4 * i + 2]!);
  const rows = (other: RgbaImage) => {
    const sums = new Float64Array(height);
    for (let i = 0; i < width * height; i++) {
      if (region[i]) sums[Math.floor(i / width)]! += Math.max(0, luma(source.data, i) - luma(other.data, i));
    }
    let best = 0;
    for (let y = 1; y < height; y++) if (sums[y]! > sums[best]!) best = y;
    return sums[best]! > 0 ? best : null;
  };
  const render = rows(image), expected = rows(truth);
  return { renderRow: render, truthRow: expected, rowError: render === null || expected === null ? null : render - expected };
}

export function score(
  source: RgbaImage, image: RgbaImage, truth: RgbaImage,
  masks: ScoreMasks,
  checkEncoded = true,
) {
  if (image.data.length !== truth.data.length || image.width !== truth.width || image.height !== truth.height) {
    throw new Error('Candidate changed the truth grid.');
  }
  const { width, height } = truth;
  const { allowed, inside, protect, halo, shadow, grain, subject, oldMark, oldOnly } = masks;
  const base = source.data;
  const expected = truth.data;
  const actual = image.data;
  const deltaE: number[] = [];
  const subjectDeltaE: number[] = [];
  const subjectUnoccludedDeltaE: number[] = [];
  const subjectOverlapDeltaE: number[] = [];
  const steps: number[] = [];
  const oldOnlySteps: number[] = [];
  let insideError = 0, inputError = 0, insideCount = 0, haloError = 0, haloCount = 0, shadowError = 0, shadowCount = 0;
  let outsideMax = 0, protectedMax = 0, alphaMax = 0, observedBand = 0, expectedBand = 0;
  let oldOnlyObservedBand = 0, oldOnlyExpectedBand = 0, oldOnlyGrainCount = 0;
  let outsideChangedPixels = 0, protectedChangedPixels = 0;
  let blankPanelChangedPixels = 0, oldOnlyError = 0, oldOnlyCount = 0;
  const luma = (data: Uint8Array, i: number) => srgbLuma709(data[4 * i]!, data[4 * i + 1]!, data[4 * i + 2]!);
  for (let i = 0; i < allowed.length; i++) {
    const p = 4 * i;
    const r = actual[p]!, g = actual[p + 1]!, b = actual[p + 2]!;
    const tr = expected[p]!, tg = expected[p + 1]!, tb = expected[p + 2]!;
    const dr = r - tr, dg = g - tg, db = b - tb;
    const abs = Math.abs(dr) + Math.abs(dg) + Math.abs(db);
    const sourceMax = Math.max(Math.abs(r - base[p]!), Math.abs(g - base[p + 1]!), Math.abs(b - base[p + 2]!));
    const alpha = Math.abs(actual[p + 3]! - base[p + 3]!);
    alphaMax = Math.max(alphaMax, alpha);
    if (!allowed[i]) {
      outsideMax = Math.max(outsideMax, sourceMax, alpha);
      outsideChangedPixels += Number(sourceMax > 0 || alpha > 0);
    }
    if (protect?.[i]) {
      protectedMax = Math.max(protectedMax, sourceMax, alpha);
      protectedChangedPixels += Number(sourceMax > 0 || alpha > 0);
    }
    let pixelDeltaE: number | null = null;
    if (inside[i]) {
      insideError += abs;
      inputError += Math.abs(base[p]! - tr) + Math.abs(base[p + 1]! - tg) + Math.abs(base[p + 2]! - tb);
      insideCount++;
      pixelDeltaE = abs ? deltaE2000Srgb8(tr, tg, tb, r, g, b) : 0;
      deltaE.push(pixelDeltaE);
    } else if (allowed[i] && (sourceMax > 0 || alpha > 0)) {
      blankPanelChangedPixels++;
    }
    if (subject?.[i]) {
      const de = pixelDeltaE ?? (abs ? deltaE2000Srgb8(tr, tg, tb, r, g, b) : 0);
      subjectDeltaE.push(de);
      if (oldMark) {
        if (oldMark[i]) subjectOverlapDeltaE.push(de);
        else subjectUnoccludedDeltaE.push(de);
      }
    }
    if (oldOnly?.[i]) {
      oldOnlyError += abs;
      oldOnlyCount++;
    }
    if (halo?.[i]) {
      haloError += dr * dr + dg * dg + db * db;
      haloCount++;
    }
    if (shadow?.[i]) {
      shadowError += abs;
      shadowCount++;
    }
    const x = i % width;
    const y = Math.floor(i / width);
    if (x < width - 1) {
      const right = i + 1;
      if (Boolean(inside[i]) !== Boolean(inside[right])) {
        const step = Math.abs(luma(actual, right) - luma(actual, i) - (luma(expected, right) - luma(expected, i)));
        steps.push(step);
        if (oldOnly && ((Boolean(oldOnly[i]) && !inside[right]) || (Boolean(oldOnly[right]) && !inside[i]))) {
          oldOnlySteps.push(step);
        }
      }
    }
    if (y < height - 1) {
      const down = i + width;
      if (Boolean(inside[i]) !== Boolean(inside[down])) {
        const step = Math.abs(luma(actual, down) - luma(actual, i) - (luma(expected, down) - luma(expected, i)));
        steps.push(step);
        if (oldOnly && ((Boolean(oldOnly[i]) && !inside[down]) || (Boolean(oldOnly[down]) && !inside[i]))) {
          oldOnlySteps.push(step);
        }
      }
    }
    if (grain?.[i] && x > 0 && x < width - 1 && y > 0 && y < height - 1) {
      const residual = (data: Uint8Array) => luma(data, i)
        - (luma(data, i - 1) + luma(data, i + 1) + luma(data, i - width) + luma(data, i + width)) / 4;
      observedBand += residual(actual) ** 2;
      expectedBand += residual(expected) ** 2;
    }
    if (oldOnly?.[i] && x > 0 && x < width - 1 && y > 0 && y < height - 1
      && !subject?.[i - 1] && !subject?.[i + 1] && !subject?.[i - width] && !subject?.[i + width]) {
      const residual = (data: Uint8Array) => luma(data, i)
        - (luma(data, i - 1) + luma(data, i + 1) + luma(data, i - width) + luma(data, i + width)) / 4;
      oldOnlyObservedBand += residual(actual) ** 2;
      oldOnlyExpectedBand += residual(expected) ** 2;
      oldOnlyGrainCount++;
    }
  }
  const oldOnlyRgbMae = oldOnlyCount ? oldOnlyError / (3 * oldOnlyCount) : null;
  const oldOnlyOracleQuantMidMae = oldOnly ? estimateOracleQuantMidMae(source, truth, oldOnly, oldMark) : null;
  const oldOnlyExpectedRms = oldOnlyGrainCount ? Math.sqrt(oldOnlyExpectedBand / oldOnlyGrainCount) : 0;
  const oldOnlyObservedRms = oldOnlyGrainCount ? Math.sqrt(oldOnlyObservedBand / oldOnlyGrainCount) : 0;
  const oldOnlyGrainRatioError = oldOnlyExpectedRms >= MARK_REPLACE_GATE_THRESHOLDS.oldOnlyGrainExpectedRmsMin
    ? Math.abs(oldOnlyObservedRms / oldOnlyExpectedRms - 1)
    : null;
  const oldOnlyResidualInkChromaP95 = oldOnly && oldMark && subject
    ? computeResidualInkChromaP95(source, image, truth, { allowed, oldMark, subject, oldOnly })
    : null;

  return {
    insideRgbMae: insideCount ? insideError / (insideCount * 3) : null,
    inputRgbMae: insideCount ? inputError / (insideCount * 3) : null,
    insideDeltaE00P95: percentile95(deltaE), boundaryStepP95: percentile95(steps),
    haloRms: haloCount ? Math.sqrt(haloError / (3 * haloCount)) : null,
    shadowProfileMae: shadowCount ? shadowError / (3 * shadowCount) : null,
    grainRatioError: expectedBand > 0 ? Math.abs(Math.sqrt(observedBand / expectedBand) - 1) : null,
    encodedBlockProductSpillPx: protect && checkEncoded ? encodedSpill(source, image, protect) : null,
    outsideAuthorizedMaxDelta: outsideMax, protectedMaxDelta: protect ? protectedMax : null, alphaMaxDelta: alphaMax,
    outsideChangedPixels, protectedChangedPixels, blankPanelChangedPixels,
    oldOnlyRgbMae,
    subjectDeltaE00P95: percentile95(subjectDeltaE),
    subjectUnoccludedDeltaE00P95: percentile95(subjectUnoccludedDeltaE),
    subjectOverlapDeltaE00P95: percentile95(subjectOverlapDeltaE),
    oldOnlyOracleQuantMidMae,
    oldOnlyMaeExcess: oldOnlyRgbMae !== null && oldOnlyOracleQuantMidMae !== null
      ? oldOnlyRgbMae - oldOnlyOracleQuantMidMae
      : null,
    oldOnlyBoundaryStepP95: percentile95(oldOnlySteps),
    oldOnlyGrainRatioError,
    oldOnlyResidualInkChromaP95,
    ...(masks.shapeRegion ? { shadowShape: shadowShape(source, image, truth, masks.shapeRegion) } : {}),
  };
}

export type ScoreMetrics = ReturnType<typeof score>;

export function evaluateMarkReplaceGate(
  metrics: Pick<
    ScoreMetrics,
    | 'subjectDeltaE00P95'
    | 'subjectUnoccludedDeltaE00P95'
    | 'boundaryStepP95'
    | 'oldOnlyGrainRatioError'
    | 'oldOnlyResidualInkChromaP95'
    | 'oldOnlyRgbMae'
    | 'oldOnlyOracleQuantMidMae'
    | 'outsideAuthorizedMaxDelta'
    | 'protectedMaxDelta'
    | 'alphaMaxDelta'
  >,
  placementCornerPxError: number | null,
): MarkReplaceGateVerdict {
  markReplaceGateCalls.reached++;
  const t = MARK_REPLACE_GATE_THRESHOLDS;
  const reasons: string[] = [];

  const cornerPass = placementCornerPxError !== null && placementCornerPxError <= t.placementCornerPxErrorMax;
  if (!cornerPass) reasons.push('placementCornerPxError');

  const subjectColorPass = metrics.subjectDeltaE00P95 !== null && metrics.subjectDeltaE00P95 <= t.subjectDeltaE00P95Max;
  if (!subjectColorPass) reasons.push('subjectDeltaE00P95');
  const subjectPass = subjectColorPass && cornerPass;

  const subjectUnoccludedPass = cornerPass
    && metrics.subjectUnoccludedDeltaE00P95 !== null
    && metrics.subjectUnoccludedDeltaE00P95 <= t.subjectDeltaE00P95Max;

  if (metrics.outsideAuthorizedMaxDelta > 0) reasons.push('outsideAuthorizedMaxDelta');
  if ((metrics.protectedMaxDelta ?? 0) > 0) reasons.push('protectedMaxDelta');
  if (metrics.alphaMaxDelta > 0) reasons.push('alphaMaxDelta');
  const scopePass = metrics.outsideAuthorizedMaxDelta === 0
    && (metrics.protectedMaxDelta ?? 0) === 0
    && metrics.alphaMaxDelta === 0;

  const stepPass = metrics.boundaryStepP95 !== null && metrics.boundaryStepP95 <= t.boundaryStepP95Max;
  if (!stepPass) reasons.push('boundaryStepP95');

  const grainPass = metrics.oldOnlyGrainRatioError === null
    || metrics.oldOnlyGrainRatioError <= t.oldOnlyGrainRatioErrorMax;
  if (!grainPass) reasons.push('oldOnlyGrainRatioError');

  const chromaPass = metrics.oldOnlyResidualInkChromaP95 !== null
    && metrics.oldOnlyResidualInkChromaP95 <= t.oldOnlyResidualInkChromaP95Max;
  if (!chromaPass) reasons.push('oldOnlyResidualInkChromaP95');

  const oldOnlyMaeLimit = metrics.oldOnlyRgbMae !== null
    ? Math.max(
      t.oldOnlyMaeFlatFloor,
      (metrics.oldOnlyOracleQuantMidMae ?? 0) * t.oldOnlyMaeOracleScale + t.oldOnlyMaeOracleOffset,
    )
    : null;
  const maePass = metrics.oldOnlyRgbMae !== null && oldOnlyMaeLimit !== null && metrics.oldOnlyRgbMae <= oldOnlyMaeLimit;
  if (!maePass) reasons.push('oldOnlyMaeRelativeToOracle');

  const oldOnlyPass = scopePass && stepPass && grainPass && chromaPass && maePass;
  const passed = subjectPass && oldOnlyPass;
  const passedUnoccludedSubjectAndOldOnly = subjectUnoccludedPass && oldOnlyPass;

  if (subjectPass) markReplaceGateCalls.subjectPassed++;
  if (subjectUnoccludedPass) markReplaceGateCalls.subjectUnoccludedPassed++;
  if (oldOnlyPass) markReplaceGateCalls.oldOnlyPassed++;
  if (passed) markReplaceGateCalls.combinedPassed++;
  else markReplaceGateCalls.rejected++;
  if (passedUnoccludedSubjectAndOldOnly) markReplaceGateCalls.unoccludedCombinedPassed++;

  return {
    subjectPass,
    subjectUnoccludedPass,
    oldOnlyPass,
    passed,
    passedUnoccludedSubjectAndOldOnly,
    oldOnlyMaeLimit,
    reasons,
  };
}

// ── 4. Perspective Replay ──────────────────────────────────────────────────────
async function replayPerspective(item: Item, packet: Packet, size: Size, assetSize: Size, inspectPrefix?: string) {
  const source = packet.raster('source');
  const truth = packet.raster('truth');
  const asset = packet.raster('asset', assetSize);
  const inputSha256 = digest(source.data);
  const allowed = packet.mask('authorized');
  const old = packet.optionalMask('oldMark');
  const subject = packet.mask('subject');
  const oldOnly = old?.map((value, i) => subject[i] ? 0 : value);
  const inside = packet.mask('inside');
  const protect = packet.mask('protected');
  const grain = packet.mask('grain');
  const nativeMasks: ScoreMasks = {
    allowed, inside, protect, grain, halo: null, shadow: null,
    subject, oldMark: old ?? undefined, oldOnly,
  };
  const workingSize = { width: 213, height: 171 };
  const resize = (image: RgbaImage) => resampleRgbaCatmullRom(image, workingSize.width, workingSize.height);
  const downMask = (mask: Uint8Array) => Uint8Array.from({ length: workingSize.width * workingSize.height }, (_, i) => {
    const x = Math.floor((i % workingSize.width + .5) * size.width / workingSize.width);
    const y = Math.floor((Math.floor(i / workingSize.width) + .5) * size.height / workingSize.height);
    return mask[y * size.width + x]!;
  });
  const working = resize(source);
  const workingOld = old ? downMask(old) : undefined;
  const workingMasks: ScoreMasks = {
    allowed: downMask(allowed), inside: downMask(inside),
    protect: downMask(protect), grain: downMask(grain), halo: null, shadow: null,
    subject: downMask(subject), oldMark: workingOld, oldOnly: oldOnly && downMask(oldOnly),
  };
  const nativeParts: Record<string, Uint8Array> = { panel: allowed };
  const workingParts: Record<string, Uint8Array> = { panel: workingMasks.allowed };
  if (old) {
    nativeParts['old-mark'] = old;
    workingParts['old-mark'] = downMask(old);
  }
  const atlas: PartAtlas = {
    workingSize, nativeSize: size, listParts: () => Object.keys(nativeParts),
    listPicks: () => [], isReliable: ref => 'part' in ref && Object.hasOwn(nativeParts, ref.part),
    getMask(ref, grid, roi) {
      if (!('part' in ref)) return null;
      const native = grid === 'native-roi';
      const mask = (native ? nativeParts : workingParts)[ref.part];
      return mask ? cropMask(mask, native ? size.width : workingSize.width, roi) : null;
    },
  };
  const assetId = old ? 'bank-replacement-artwork' : 'bank-supplied-artwork';
  const program: LayerProgram = {
    programId: item.id, sourceSha256: inputSha256, steerEpoch: 0, intent: [], queries: [], attempts: [],
    reframe: null, post: [],
    pre: [
      ...(old ? [{ id: 'remove-old', kind: 'patch', where: { part: 'old-mark' },
        source: { inpaint: 'donor' }, detail: 'none' } as const] : []),
      { id: 'insert', kind: 'patch', where: { part: 'panel' },
        source: { asset: assetId, fit: 'contain' }, detail: 'none' },
    ],
  };
  const signal = AbortSignal.timeout(30_000);
  const corners = item.parameters.corners!;
  const observations: Partial<Record<'preview' | 'coldNative', { route: 'surface' | 'flat'; cornerError: number }>> = {};
  const execute = (target: 'preview' | 'native-keep') => {
    const preview = target === 'preview';
    const key = preview ? 'preview' : 'coldNative';
    const run: RunSourceFn = async (op, crop, alpha, ring, stage) => {
      if (!('asset' in op)) {
        perspectiveCalls[preview ? 'removeOldPreview' : 'removeOldNative']++;
        return runSourceWithContext(op, crop, alpha, ring, { fullPhoto: stage?.raster });
      }
      perspectiveCalls[key]++;
      const result = await runSourceWithContext(op, crop, alpha, ring, { resolveAsset: id => id === assetId ? asset : null });
      const box = maskBoundingBox(alpha, crop.width, crop.height, 1);
      if (!box) throw new Error(`Empty asset matte for ${item.id}.`);
      // The same driver runs against main, which has the flat asset source.
      const panel = logoPlacement.measureSurfacePanel?.(crop, alpha, box);
      const fitted = panel && logoPlacement.fitSurfaceArtwork?.(asset, panel, 2);
      if (fitted) {
        const witness = logoPlacement.paintBrandMark(crop, asset, { kind: 'surface-quad', corners: fitted },
          { allowed: alpha, surface: { finish: 'print', panel: box } });
        if (!witness || digest(witness.data) !== digest(result.data)) {
          throw new Error(`The observed perspective placement did not reproduce the actual source result for ${item.id}.`);
        }
        perspectiveCalls[preview ? 'surfacePreview' : 'surfaceColdNative']++;
      }
      const local = fitted ? fitted.map(({ x, y }) => [x, y] as const) : flatPlacement(box, asset);
      const grid = preview ? workingSize : size;
      const placed = local.map(([x, y]) => [(x + crop.roi.x) * size.width / grid.width,
        (y + crop.roi.y) * size.height / grid.height] as const);
      observations[key] = { route: fitted ? 'surface' : 'flat', cornerError: cornerError(corners, placed) };
      return result;
    };
    return executeLayerProgram({ program, atlas, workingSource: working, nativeSource: source,
      cache: createLayerRenderCache(), target, signal, resolveMatte: adaptResolveMatteForRunner(), runSource: run,
      writePermissionMask: { size, alpha: allowed } });
  };
  try {
    const draft = await execute('preview');
    const retained = buildLayerProgramOperationRaster(draft);
    perspectiveCalls.retainedNative++;
    const publication = await renderNativeLayerProgramPublication(source, retained.programSteps!, signal, allowed);
    const cold = await execute('native-keep');
    if (!observations.preview || !observations.coldNative) throw new Error(`Asset route did not execute for ${item.id}.`);
    if (inspectPrefix) {
      for (const [stage, raster] of Object.entries({ source, truth, preview: draft.raster, kept: publication.after, cold: cold.raster })) {
        const file = await developmentPath(`${inspectPrefix}-${stage}.png`, true);
        await writeFile(file, encodeRgba8Png(raster), { flag: 'wx' });
      }
    }
    const previewScore = score(working, draft.raster, resize(truth), workingMasks, false);
    const nativeScore = score(source, publication.after, truth, nativeMasks, false);
    const coldNativeScore = score(source, cold.raster, truth, nativeMasks, false);
    const markReplaceGate = old
      ? evaluateMarkReplaceGate(nativeScore, observations.coldNative.cornerError)
      : undefined;
    return {
      status: 'rendered' as const, inputSha256, observations,
      preview: previewScore,
      native: nativeScore,
      coldNative: coldNativeScore,
      ...(markReplaceGate ? { markReplaceGate } : {}),
      previewSha256: digest(draft.raster.data), nativeSha256: digest(publication.after.data),
      coldNativeSha256: digest(cold.raster.data),
      previewChangedPixels: draft.traces.reduce((sum, trace) => sum + trace.changedPixels, 0),
      placementCornerPxError: observations.coldNative.cornerError,
    };
  } catch (error) {
    if (!(error instanceof SourceUnavailableError)) throw error;
    return { status: 'refused' as const, reason: error.message, inputSha256,
      inputRgbMae: score(source, source, truth, nativeMasks, false).inputRgbMae };
  }
}

// ── 5. Default-Route Replay ────────────────────────────────────────────────────
function maxRasterDelta(a: RgbaImage, b: RgbaImage): number {
  if (a.width !== b.width || a.height !== b.height || a.data.length !== b.data.length) {
    throw new Error('Cannot compare rasters with mismatched dimensions.');
  }
  let maxDelta = 0;
  for (let i = 0; i < a.data.length; i++) {
    const d = Math.abs(a.data[i]! - b.data[i]!);
    if (d > maxDelta) maxDelta = d;
  }
  return maxDelta;
}

function sliceRgbaCrop(image: RgbaImage, roi: PixelRect): RgbCrop {
  const out = new Uint8Array(roi.width * roi.height * 4);
  const rowBytes = roi.width * 4;
  for (let y = 0; y < roi.height; y++) {
    const srcOff = ((roi.y + y) * image.width + roi.x) * 4;
    out.set(image.data.subarray(srcOff, srcOff + rowBytes), y * rowBytes);
  }
  return { width: roi.width, height: roi.height, roi: { ...roi }, data: out };
}

function cropMatchesRenderedOnMatte(witness: RgbaImage, rendered: RgbaImage, roi: PixelRect, cropAlpha: Uint8Array): boolean {
  for (let y = 0; y < roi.height; y++) {
    for (let x = 0; x < roi.width; x++) {
      const idx = y * roi.width + x;
      if (!cropAlpha[idx]) continue;
      const wp = idx * 4;
      const rp = ((roi.y + y) * rendered.width + roi.x + x) * 4;
      if (witness.data[wp] !== rendered.data[rp]
        || witness.data[wp + 1] !== rendered.data[rp + 1]
        || witness.data[wp + 2] !== rendered.data[rp + 2]
        || witness.data[wp + 3] !== rendered.data[rp + 3]) {
        return false;
      }
    }
  }
  return true;
}

type DefaultRouteObservedMode = 'surface' | 'sandwich-surface' | 'sandwich-flat' | 'flat';

function observeDefaultRoutePlacement(input: {
  readonly source: RgbaImage;
  readonly rendered: RgbaImage;
  readonly asset: RgbaImage;
  readonly atlas: PartAtlas;
  readonly fullAllowed: Uint8Array;
  readonly old: Uint8Array | null;
  readonly caller: 'ask-default' | 'catalogue-default';
}): { readonly mode: DefaultRouteObservedMode; readonly placedCorners: readonly Point[] } {
  const { source, rendered, asset, atlas, fullAllowed, old } = input;
  const resolved = adaptResolveMatteForRunner()({ part: 'selection-box' }, { part: 'protected' }, atlas, 'native-roi');
  const { roi, alpha: cropAlpha, band: cropBand } = resolved;
  const crop = sliceRgbaCrop(source, roi);
  const box = maskBoundingBox(cropAlpha, crop.width, crop.height, 1);
  if (!box) throw new Error('Empty selection-box matte during default-route placement observation.');
  const fullBox = maskBoundingBox(fullAllowed, source.width, source.height, 1);
  if (!fullBox) throw new Error('Empty full-grid authorized mask.');

  // Compatibility with older revisions that export measureSurfacePanel only.
  const lp = logoPlacement as typeof logoPlacement & {
    readonly detectImageSurfacePanel?: typeof logoPlacement.detectImageSurfacePanel;
  };
  const shiftCorners = (corners: readonly { readonly x: number; readonly y: number }[]) =>
    corners.map(({ x, y }) => [x + roi.x, y + roi.y] as const);

  if (old) {
    const cropOld = cropMask(old, source.width, roi);
    const effectiveOld = new Uint8Array(cropOld.length);
    let activeOld = 0;
    for (let i = 0; i < cropOld.length; i++) {
      if (cropOld[i] && cropAlpha[i]) {
        effectiveOld[i] = 255;
        activeOld++;
      }
    }
    let cleanPlate: RgbCrop = { ...crop, roi: { ...crop.roi }, data: crop.data.slice() };
    if (activeOld > 0) {
      const oldRing = computeRing(effectiveOld, crop.width, crop.height, 8);
      let removed: RgbCrop;
      try {
        removed = runDeviceDonorInpaint(crop, effectiveOld, oldRing, source);
      } catch (error) {
        if (!(error instanceof SourceUnavailableError)) throw error;
        removed = fillMatchRing(crop, effectiveOld, oldRing);
      }
      cleanPlate = clampCropToMatte(crop, removed, effectiveOld, { preserveAlpha: true, linearBlend: true });
    }
    const mattePanel = logoPlacement.measureSurfacePanel?.(cleanPlate, cropAlpha, box) ?? null;
    const imagePanel = mattePanel ? null : lp.detectImageSurfacePanel?.(cleanPlate, cropAlpha, box) ?? null;
    const panel = mattePanel ?? imagePanel;
    const usedMeasuredPanel = panel !== null;
    const oldBox = activeOld > 0 ? maskBoundingBox(effectiveOld, crop.width, crop.height, 1) : null;
    const oldQuad = oldBox ? logoPlacement.measureSurfacePanel?.(cleanPlate, effectiveOld, oldBox) ?? null : null;
    const fallbackSlot = oldQuad ?? logoPlacement.brandMarkBoxCorners(box);
    const nameplate = panel && activeOld > 0 ? logoPlacement.oldMarkSubQuad(panel, effectiveOld, crop.width, crop.height) : null;
    const corners = panel
      ? (nameplate ? logoPlacement.fitSurfaceArtwork?.(asset, nameplate, 0) : logoPlacement.fitSurfaceArtwork?.(asset, panel, 2)) ?? null
      : logoPlacement.fitSurfaceArtwork?.(asset, fallbackSlot, 0) ?? null;
    if (corners) {
      const exteriorRing = cropBand.some(Boolean) ? cropBand : computeRing(cropAlpha, crop.width, crop.height, 12);
      const projected = logoPlacement.projectReplacementMarkOntoCleanPlate({
        cleanPlate,
        asset,
        corners,
        allowed: cropAlpha,
        ring: usedMeasuredPanel ? undefined : exteriorRing,
        panelBox: box,
        ...(imagePanel ? { panelCorners: imagePanel } : {}),
        finish: usedMeasuredPanel ? 'print' : 'decal',
        gamma: usedMeasuredPanel ? undefined : 0.75,
        shadeRange: usedMeasuredPanel ? undefined : [0.55, 1.35],
      });
      if (projected) {
        const placedData = activeOld > 0
          ? restoreVisibleCleanPlateGrain(crop, cleanPlate, projected.image.data, effectiveOld, cropAlpha)
          : projected.image.data;
        defaultRouteCalls.localPlateGrainChecks++;
        if (placedData !== projected.image.data) defaultRouteCalls.localPlateGrainRestored++;
        const clamped = clampCropToMatte(
          crop,
          { width: crop.width, height: crop.height, roi: { ...crop.roi }, data: placedData },
          cropAlpha,
          { preserveAlpha: true, linearBlend: true },
        );
        if (cropMatchesRenderedOnMatte(clamped, rendered, roi, cropAlpha)) {
          return {
            mode: usedMeasuredPanel ? 'sandwich-surface' : 'sandwich-flat',
            placedCorners: shiftCorners(corners),
          };
        }
      }
    }
  } else {
    const mattePanel = logoPlacement.measureSurfacePanel?.(crop, cropAlpha, box) ?? null;
    const imagePanel = mattePanel ? null : lp.detectImageSurfacePanel?.(crop, cropAlpha, box) ?? null;
    const panel = mattePanel ?? imagePanel;
    const fitted = panel && logoPlacement.fitSurfaceArtwork?.(asset, panel, 2);
    if (fitted) {
      const witness = logoPlacement.paintBrandMark(crop, asset, { kind: 'surface-quad', corners: fitted }, {
        allowed: cropAlpha,
        surface: { finish: 'print', panel: box, ...(imagePanel ? { panelCorners: imagePanel } : {}) },
      });
      if (witness && cropMatchesRenderedOnMatte(witness, rendered, roi, cropAlpha)) {
        return { mode: 'surface', placedCorners: shiftCorners(fitted) };
      }
    }
  }

  return { mode: 'flat', placedCorners: flatPlacement(fullBox, asset) };
}

function makeNoopAskWorker(): GeneralImageWorkerPort {
  const unavailable = async (): Promise<never> => { throw new Error('Default-route local rehearsal allows no worker or paid calls.'); };
  return { status: unavailable, propose: unavailable, imageEdit: unavailable, experiment: unavailable, cancel: unavailable };
}

function buildDefaultRouteAtlas(input: {
  readonly workingSize: Size;
  readonly nativeSize: Size;
  readonly workingAllowed: Uint8Array;
  readonly nativeAllowed: Uint8Array;
  readonly workingProtect: Uint8Array;
  readonly nativeProtect: Uint8Array;
  readonly workingOld: Uint8Array | null;
  readonly nativeOld: Uint8Array | null;
}): PartAtlas {
  const { workingSize, nativeSize, workingAllowed, nativeAllowed, workingProtect, nativeProtect, workingOld, nativeOld } = input;
  const nativeParts: Record<string, Uint8Array> = { 'selection-box': nativeAllowed, protected: nativeProtect };
  const workingParts: Record<string, Uint8Array> = { 'selection-box': workingAllowed, protected: workingProtect };
  const metas: Record<string, PartAtlasPartMeta> = {
    'selection-box': {
      id: 'selection-box', kind: 'surface', label: 'Selection box',
      box: { left: 0, top: 0, right: 10_000, bottom: 10_000 },
      coverage: 0.5, dominantRgb: [160, 160, 160], reliable: true,
    },
    protected: {
      id: 'protected', kind: 'other', label: 'Protected neighbour',
      box: { left: 0, top: 0, right: 10_000, bottom: 10_000 },
      coverage: 0.05, dominantRgb: [120, 120, 120], reliable: true,
    },
  };
  if (nativeOld && workingOld) {
    nativeParts['old-mark'] = nativeOld;
    workingParts['old-mark'] = workingOld;
    metas['old-mark'] = {
      id: 'old-mark', kind: 'mark', label: 'Old mark',
      box: { left: 0, top: 0, right: 10_000, bottom: 10_000 },
      coverage: 0.1, dominantRgb: [180, 90, 90], reliable: true,
    };
  }
  const partNames = Object.keys(nativeParts);
  return {
    workingSize,
    nativeSize,
    listParts: () => partNames,
    listPicks: () => [],
    isReliable: ref => 'part' in ref && Object.hasOwn(nativeParts, ref.part),
    getPartMeta: ref => 'part' in ref ? metas[ref.part] ?? null : null,
    getMask(ref, grid, roi) {
      if (!('part' in ref)) return null;
      const native = grid === 'native-roi';
      const mask = (native ? nativeParts : workingParts)[ref.part];
      return mask ? cropMask(mask, native ? nativeSize.width : workingSize.width, roi) : null;
    },
  };
}

export async function replayDefaultRoute(
  item: Item,
  packet: Packet,
  size: Size,
  assetSize: Size,
  route: 'ask-default' | 'catalogue-default',
  inspectPrefix?: string,
) {
  const source = packet.raster('source');
  const truth = packet.raster('truth');
  const asset = packet.raster('asset', assetSize);
  const inputSha256 = digest(source.data);
  const allowed = packet.mask('authorized');
  const old = packet.optionalMask('oldMark');
  const subject = packet.mask('subject');
  const oldOnly = old?.map((value, i) => subject[i] ? 0 : value);
  const inside = packet.mask('inside');
  const protect = packet.mask('protected');
  const grain = packet.mask('grain');
  const nativeMasks: ScoreMasks = {
    allowed, inside, protect, grain, halo: null, shadow: null,
    subject, oldMark: old ?? undefined, oldOnly,
  };
  const corners = item.parameters.corners!;
  const signal = AbortSignal.timeout(30_000);
  const assetId = 'replacement-logo';
  const program: LayerProgram = {
    programId: item.id,
    sourceSha256: inputSha256,
    steerEpoch: 0,
    intent: [],
    queries: [],
    attempts: [],
    reframe: null,
    post: [],
    pre: [{
      id: 'default-insert',
      kind: 'patch',
      where: { part: 'selection-box' },
      protect: { part: 'protected' },
      source: { asset: assetId, fit: 'contain' },
      detail: 'none',
    }],
  };

  if (route === 'ask-default') {
    defaultRouteCalls.askCases++;
    const workingSize = { width: 213, height: 171 };
    const resize = (image: RgbaImage) => resampleRgbaCatmullRom(image, workingSize.width, workingSize.height);
    const downMask = (mask: Uint8Array) => Uint8Array.from({ length: workingSize.width * workingSize.height }, (_, i) => {
      const x = Math.floor((i % workingSize.width + .5) * size.width / workingSize.width);
      const y = Math.floor((Math.floor(i / workingSize.width) + .5) * size.height / workingSize.height);
      return mask[y * size.width + x]!;
    });
    const working = resize(source);
    const workingAllowed = downMask(allowed);
    const workingProtect = downMask(protect);
    const workingOld = old ? downMask(old) : null;
    const workingMasks: ScoreMasks = {
      allowed: workingAllowed, inside: downMask(inside), protect: workingProtect,
      grain: downMask(grain), halo: null, shadow: null,
      subject: downMask(subject), oldMark: workingOld ?? undefined, oldOnly: oldOnly && downMask(oldOnly),
    };
    const atlas = buildDefaultRouteAtlas({
      workingSize, nativeSize: size,
      workingAllowed, nativeAllowed: allowed,
      workingProtect, nativeProtect: protect,
      workingOld, nativeOld: old,
    });
    const encodeAsset = (id: string, name: string, role: GeneralImageAsset['role'], raster: RgbaImage): GeneralImageAsset => {
      const encoded = encodeGeneralImagePixels(raster.width, raster.height, raster.data);
      if (!encoded) throw new Error(`Could not encode ${id} for ${item.id}.`);
      return { id, name, role, ...encoded };
    };
    const workingSourceAsset = encodeAsset('source', 'Default-route working source', 'source', working);
    const nativeSourceAsset = encodeAsset('source', 'Default-route native source', 'source', source);
    const logoAsset = encodeAsset(assetId, 'Default-route graphic', 'reference', asset);
    const unavailable = async (): Promise<never> => { throw new Error('Paid generative escalation is disabled in $0 default-route bank.'); };
    const diagnosticsPreview: Readonly<Record<string, unknown>>[] = [];
    const diagnosticsCold: Readonly<Record<string, unknown>>[] = [];
    const makeAskRunSource = (srcAsset: GeneralImageAsset, bytes: Uint8Array, bucket: Readonly<Record<string, unknown>>[]) =>
      createGeneralImageProgramWorkerSources(makeNoopAskWorker(), {
        source: srcAsset,
        workingBytes: bytes,
        nativeSize: size,
        assets: [srcAsset, logoAsset],
        layerSources: [],
        sceneModel: null,
        taskId: item.id,
        signal,
        allowMarkReplaceCleanPlate: false,
        onMarkReplaceDiagnostics: d => bucket.push(d),
        dispatchGenerativeSource: unavailable,
      });

    try {
      const draft = await executeLayerProgram({
        program, atlas, workingSource: working, nativeSource: source,
        cache: createLayerRenderCache(), target: 'preview', signal,
        resolveMatte: adaptResolveMatteForRunner(),
        runSource: makeAskRunSource(workingSourceAsset, working.data, diagnosticsPreview),
        writePermissionMask: { size, alpha: allowed },
      });
      const retained = buildLayerProgramOperationRaster(draft);
      if (retained.programSteps?.some(step => step.kind === 'masked-patch' && step.patch.nativeReplay?.kind === 'surface-asset')) {
        defaultRouteCalls.askRetainedSurfaceReplay++;
      }
      const publication = await renderNativeLayerProgramPublication(source, retained.programSteps!, signal, allowed);
      const cold = await executeLayerProgram({
        program, atlas, workingSource: working, nativeSource: source,
        cache: createLayerRenderCache(), target: 'native-keep', signal,
        resolveMatte: adaptResolveMatteForRunner(),
        runSource: makeAskRunSource(nativeSourceAsset, source.data, diagnosticsCold),
        writePermissionMask: { size, alpha: allowed },
      });
      defaultRouteCalls.askMarkReplaceDiagnostics += diagnosticsCold.length;
      const observedCold = observeDefaultRoutePlacement({
        source, rendered: cold.raster, asset, atlas, fullAllowed: allowed, old, caller: 'ask-default',
      });
      if (observedCold.mode === 'surface') defaultRouteCalls.askSurfaceNative++;
      else if (observedCold.mode === 'sandwich-surface') defaultRouteCalls.askSandwichSurfaceNative++;
      else if (observedCold.mode === 'sandwich-flat') defaultRouteCalls.askSandwichFlatNative++;
      else defaultRouteCalls.askFlatFallback++;

      if (inspectPrefix) {
        for (const [stage, raster] of Object.entries({ source, truth, preview: draft.raster, kept: publication.after, cold: cold.raster })) {
          const file = await developmentPath(`${inspectPrefix}-ask-${stage}.png`, true);
          await writeFile(file, encodeRgba8Png(raster), { flag: 'wx' });
        }
      }
      const previewScore = score(working, draft.raster, resize(truth), workingMasks, false);
      const nativeScore = score(source, publication.after, truth, nativeMasks, false);
      const coldNativeScore = score(source, cold.raster, truth, nativeMasks, false);
      const placementErr = cornerError(corners, observedCold.placedCorners);
      const keepVsColdMaxDelta = maxRasterDelta(publication.after, cold.raster);
      const markReplaceGate = old ? evaluateMarkReplaceGate(nativeScore, placementErr) : undefined;
      return {
        status: 'rendered' as const,
        inputSha256,
        defaultRoute: true,
        observedMode: observedCold.mode,
        diagnosticsCount: diagnosticsCold.length,
        preview: previewScore,
        native: nativeScore,
        coldNative: coldNativeScore,
        keepVsColdMaxDelta,
        keepVsColdExact: keepVsColdMaxDelta === 0,
        ...(markReplaceGate ? { markReplaceGate } : {}),
        previewSha256: digest(draft.raster.data),
        nativeSha256: digest(publication.after.data),
        coldNativeSha256: digest(cold.raster.data),
        previewChangedPixels: draft.traces.reduce((sum, trace) => sum + trace.changedPixels, 0),
        placementCornerPxError: placementErr,
      };
    } catch (error) {
      if (!(error instanceof SourceUnavailableError)) throw error;
      return {
        status: 'refused' as const,
        defaultRoute: true,
        reason: error.message,
        inputSha256,
        inputRgbMae: score(source, source, truth, nativeMasks, false).inputRgbMae,
      };
    }
  }

  // Catalogue production caller (`catalogueLayerRunner.ts` via `createFallbackCataloguePorts`).
  defaultRouteCalls.catalogueCases++;
  const atlas = Object.assign(
    buildDefaultRouteAtlas({
      workingSize: size, nativeSize: size,
      workingAllowed: allowed, nativeAllowed: allowed,
      workingProtect: protect, nativeProtect: protect,
      workingOld: old, nativeOld: old,
    }),
    { __sourceRaster: source },
  );
  const ports = createFallbackCataloguePorts('browser-only', {
    resolveAsset: id => id === assetId ? asset : null,
  });
  try {
    const preview = await ports.render(program, atlas, new InMemoryLayerRenderCache(), 'preview');
    const cold = await ports.render(program, atlas, new InMemoryLayerRenderCache(), 'native-keep');
    const observedCold = observeDefaultRoutePlacement({
      source, rendered: cold, asset, atlas, fullAllowed: allowed, old, caller: 'catalogue-default',
    });
    if (observedCold.mode === 'surface') defaultRouteCalls.catalogueSurfaceNative++;
    else if (observedCold.mode === 'sandwich-surface') defaultRouteCalls.catalogueSandwichSurfaceNative++;
    else if (observedCold.mode === 'sandwich-flat') defaultRouteCalls.catalogueSandwichFlatNative++;
    else defaultRouteCalls.catalogueFlatFallback++;

    if (inspectPrefix) {
      for (const [stage, raster] of Object.entries({ source, truth, preview, cold })) {
        const file = await developmentPath(`${inspectPrefix}-catalogue-${stage}.png`, true);
        await writeFile(file, encodeRgba8Png(raster), { flag: 'wx' });
      }
    }
    const previewScore = score(source, preview, truth, nativeMasks, false);
    const nativeScore = score(source, cold, truth, nativeMasks, false);
    const placementErr = cornerError(corners, observedCold.placedCorners);
    const keepVsColdMaxDelta = maxRasterDelta(preview, cold);
    const markReplaceGate = old ? evaluateMarkReplaceGate(nativeScore, placementErr) : undefined;
    let changedPixels = 0;
    for (let i = 0; i < allowed.length; i++) {
      const p = i * 4;
      if (preview.data[p] !== source.data[p] || preview.data[p + 1] !== source.data[p + 1]
        || preview.data[p + 2] !== source.data[p + 2] || preview.data[p + 3] !== source.data[p + 3]) {
        changedPixels++;
      }
    }
    return {
      status: 'rendered' as const,
      inputSha256,
      defaultRoute: true,
      observedMode: observedCold.mode,
      diagnosticsCount: 0,
      preview: previewScore,
      native: nativeScore,
      coldNative: nativeScore,
      keepVsColdMaxDelta,
      keepVsColdExact: keepVsColdMaxDelta === 0,
      ...(markReplaceGate ? { markReplaceGate } : {}),
      previewSha256: digest(preview.data),
      nativeSha256: digest(cold.data),
      coldNativeSha256: digest(cold.data),
      previewChangedPixels: changedPixels,
      placementCornerPxError: placementErr,
    };
  } catch (error) {
    if (!(error instanceof SourceUnavailableError)) throw error;
    return {
      status: 'refused' as const,
      defaultRoute: true,
      reason: error.message,
      inputSha256,
      inputRgbMae: score(source, source, truth, nativeMasks, false).inputRgbMae,
    };
  }
}

// ── 6. Replay Dispatch and Legacy Cases ────────────────────────────────────────
/**
 * The rehearsal's native Keep. The product's Keep (layerProgramFlow and the canvas host) hands the retained
 * operation's `productInterior` to the publication so the unmixed rim is restored; without it the bank scores a
 * Keep a person never gets (preview and Keep differed on 17 of 40 ground-composite cases).
 */
export function renderRehearsalKeep(
  source: RgbaImage,
  retained: ReturnType<typeof buildLayerProgramOperationRaster>,
  allowed: Uint8Array,
) {
  return renderLayerProgramPublication(source, retained.programSteps!, allowed, retained.productInterior);
}

export async function replay(item: Item, packet: Packet, size: Size, assetSize: Size, route: Route, inspectPrefix?: string) {
  if (route === perspective) return replayPerspective(item, packet, size, assetSize, inspectPrefix);
  if (route === 'ask-default' || route === 'catalogue-default') {
    return replayDefaultRoute(item, packet, size, assetSize, route, inspectPrefix);
  }
  const source = packet.raster(route === 'studio-shadow' ? 'studio' : 'source', size);
  const inputSha256 = digest(source.data);
  const truth = packet.raster('truth', size);
  const subject = packet.mask('subject');
  const floor = packet.optionalMask('floor');
  const shadow = packet.optionalMask('shadow');
  // The gap studio families measure the soft matte band: it stays in the floor the route may shade, and only
  // fully covered pixels are protected. The legacy studio-shadow cases keep excluding any nonzero coverage.
  const softMatte = item.family === 'studio-softedge' || item.family === 'studio-softbase';
  const allowed = route === 'studio-shadow'
    ? floor!.map((value, i) => subject[i] && !(softMatte && subject[i] < 255) ? 0 : value) : packet.mask('authorized');
  const protect = route === 'studio-shadow' ? (softMatte ? subject.map(value => value === 255 ? 255 : 0) : subject)
    : route === 'ground-composite' ? subject.map(value => value >= 128 ? 255 : 0) : packet.optionalMask('protected');
  const masks = {
    allowed, protect, shadow,
    ...(route === 'studio-shadow' ? { shapeRegion: allowed } : {}),
    inside: route === 'studio-shadow' ? shadow!.map((value, i) => allowed[i] ? value : 0) : packet.mask('inside'),
    // The soft-matte studio families score the partial-coverage band as the halo (edge-share shading).
    halo: route === 'studio-shadow' && !softMatte ? null : packet.optionalMask('halo'),
    grain: route === 'studio-shadow' ? null : packet.optionalMask('grain'),
  };
  const parts: Record<string, Uint8Array> = { 'edit-slot': allowed, 'whole-photo': new Uint8Array(subject.length).fill(255) };
  if (floor) {
    parts.product = subject;
    parts.floor = floor;
    parts.backdrop = allowed;
  }
  const atlas = atlasFor(size, parts);
  const signal = AbortSignal.timeout(30_000);
  let run: RunSourceFn = runSource;
  let operation: Source;
  let where: MatteExpr = { part: 'edit-slot' };
  let asset: RgbaImage | undefined;
  if (route === 'assetSource') {
    asset = packet.raster('asset', assetSize);
    run = (src, crop, alpha, ring) => {
      routeCalls.assetSource++;
      return runSourceWithContext(src, crop, alpha, ring, { resolveAsset: async () => asset! });
    };
    operation = { asset: 'truth-bank-artwork', fit: 'contain' };
  } else if (route === 'ground-composite') {
    operation = { op: 'ground-composite', params: {} };
    where = { union: [{ part: 'product' }, { part: 'floor' }] };
    run = localGroundSource(source, item.id, signal);
  } else if (route === 'studio-shadow') {
    operation = { op: 'studio-shadow', params: {} };
    where = { part: 'backdrop' };
    routeCalls.studioShadow++;
  } else if (route === 'masked-tone') {
    const { exposureEv } = item.parameters;
    if (item.family === 'layer-paste-crossscene' ? !Number.isFinite(exposureEv) || !exposureEv
      : exposureEv !== 1.2 && exposureEv !== -1.2) throw new Error('Missing planted exposure offset.');
    // A supplied EV isolates the existing exposure correction from lighting
    // inference. Colour and grain offsets remain hidden in this control.
    operation = { op: 'masked-tone', params: { exposureMilliEv: -1_000 * exposureEv! } };
    run = (src, crop, alpha, ring, stage) => {
      routeCalls.maskedTone++;
      return runSource(src, crop, alpha, ring, stage);
    };
  } else if (route === 'harmonize-appearance') {
    // The planner's default call: wb-and-tone at 0.75 on the pasted object; the solver reads only the observed input.
    operation = { op: 'harmonize-appearance', params: { mode: 'wb-and-tone', strength: 0.75 } };
    if (floor) where = { part: 'product' };
    // As in Ask, the op reads the scene ring from the stage raster around its tight crop.
    run = (src, crop, alpha, ring, stage) => {
      routeCalls.harmonize++;
      return runSourceWithContext(src, crop, alpha, ring, stage ? { fullPhoto: stage.raster } : {});
    };
  } else {
    operation = { op: 'match-reference-look', params: {} };
    where = { part: 'whole-photo' };
    routeCalls.studioLook++;
  }
  const program: LayerProgram = {
    programId: item.id, sourceSha256: inputSha256, steerEpoch: 0,
    intent: [], queries: [], attempts: [], reframe: null, post: [],
    pre: [{ id: 'insertion', kind: 'patch', where, source: operation, detail: 'none' }],
  };
  try {
    const draft = await executeLayerProgram({
      program, atlas, workingSource: source, cache: createLayerRenderCache(),
      target: 'preview', resolveMatte: adaptResolveMatteForRunner(), runSource: run, signal,
      writePermissionMask: { size, alpha: allowed },
      // This strip is outside every planted paste and comes from the observed
      // input. The tone solver never receives the answer or the planted gains.
      readToneReference: route === 'match-reference-look'
        ? () => {
          routeCalls.toneReferenceReads++;
          return { width: size.width, height: 32, data: source.data.slice(0, size.width * 32 * 4) };
        }
        : undefined,
    });
    const retained = buildLayerProgramOperationRaster(draft);
    const publication = renderRehearsalKeep(source, retained, allowed);
    const preview = score(source, draft.raster, truth, masks);
    const native = score(source, publication.after, truth, masks);
    const previewSha256 = digest(draft.raster.data);
    const nativeSha256 = digest(publication.after.data);
    const previewChangedPixels = draft.traces.reduce((sum, trace) => sum + trace.changedPixels, 0);
    if ((previewChangedPixels === 0) !== (previewSha256 === inputSha256)) {
      throw new Error(`Preview change count disagrees with the saved input for ${item.id}.`);
    }
    return {
      status: 'rendered' as const, preview, native, inputSha256, previewSha256, nativeSha256,
      previewChangedPixels,
      placementCornerPxError: asset ? placementError(item, asset) : null,
      // Soft-base cases know the contact row from the sharp geometry, so the row error is scored separately.
      ...(item.family === 'studio-softbase' ? { contactRow: peakDropRows(source, publication.after, truth, allowed) } : {}),
    };
  } catch (error) {
    if (!(error instanceof SourceUnavailableError)) throw error;
    return { status: 'refused' as const, reason: error.message, inputSha256,
      inputRgbMae: score(source, source, truth, masks).inputRgbMae };
  }
}

// ── 7. Summary and CLI ─────────────────────────────────────────────────────────
type Result = Awaited<ReturnType<typeof replay>>;
type Row = Result & Pick<Item, 'id' | 'family' | 'split' | 'regime' | 'sourceSha256'> & {
  route: Route; edit?: Item['parameters']['edit'];
};

function mean(values: (number | null)[]) {
  const measured = values.filter((value): value is number => value !== null);
  return measured.length ? measured.reduce((sum, value) => sum + value, 0) / measured.length : null;
}

function summary(rows: readonly Row[]) {
  const grouped = new Map<string, Row[]>();
  for (const row of rows) {
    const key = `${row.split}/${row.edit ?? row.family}/${row.route}`;
    const group = grouped.get(key) ?? [];
    group.push(row);
    grouped.set(key, group);
  }
  return [...grouped.values()].map(group => {
    const first = group[0]!;
    const rendered = group.filter((row): row is Extract<Row, { status: 'rendered' }> => row.status === 'rendered');
    const isDefaultRoute = first.route === 'ask-default' || first.route === 'catalogue-default';
    return {
      split: first.split, family: first.family, route: first.route,
      ...(isDefaultRoute ? { defaultRoute: true } : {}),
      rendered: rendered.length, cases: group.length,
      changed: rendered.filter(row => row.previewChangedPixels > 0).length,
      inputMae: mean(group.map(row => row.status === 'refused' ? row.inputRgbMae : row.preview.inputRgbMae)),
      previewMae: mean(rendered.map(row => row.preview.insideRgbMae)),
      nativeMae: mean(rendered.map(row => row.native.insideRgbMae)),
      ...(isDefaultRoute ? {
        coldNativeMae: mean(rendered.map(row => 'coldNative' in row ? row.coldNative.insideRgbMae : null)),
        surfaceDetected: rendered.filter(row => 'observedMode' in row
          && (row.observedMode === 'surface' || row.observedMode === 'sandwich-surface')).length,
        sandwichUsed: rendered.filter(row => 'observedMode' in row
          && (row.observedMode === 'sandwich-surface' || row.observedMode === 'sandwich-flat')).length,
        meanPlacementCornerPx: mean(rendered.map(row => row.placementCornerPxError)),
        maxPlacementCornerPx: rendered.length ? Math.max(...rendered.map(row => row.placementCornerPxError ?? 0)) : null,
        keepVsColdMaxDelta: rendered.length ? Math.max(...rendered.map(row => 'keepVsColdMaxDelta' in row ? row.keepVsColdMaxDelta : 0)) : null,
        keepVsColdExactMatches: rendered.filter(row => 'keepVsColdExact' in row && row.keepVsColdExact).length,
        maxProtected: rendered.length ? Math.max(...rendered.flatMap(row => [
          row.preview.protectedMaxDelta ?? 0, row.native.protectedMaxDelta ?? 0,
          ...('coldNative' in row ? [row.coldNative.protectedMaxDelta ?? 0] : []),
        ])) : null,
      } : {}),
      ...(first.edit ? {
        edit: first.edit, nativeDeltaE00P95Mean: mean(rendered.map(row => row.native.insideDeltaE00P95)),
        nativeDeltaE00P95Max: rendered.length ? Math.max(...rendered.map(row => row.native.insideDeltaE00P95 ?? 0)) : null,
        coldNativeMae: mean(rendered.map(row => 'coldNative' in row ? row.coldNative.insideRgbMae : null)),
        maxPlacementCornerPx: rendered.length ? Math.max(...rendered.map(row => row.placementCornerPxError ?? 0)) : null,
      } : {}),
      ...(first.edit === 'mark-replace' || (isDefaultRoute && first.family === 'mark-replace') ? {
        subjectDeltaE00P95Mean: mean(rendered.map(row => row.native.subjectDeltaE00P95)),
        subjectUnoccludedDeltaE00P95Mean: mean(rendered.map(row => row.native.subjectUnoccludedDeltaE00P95)),
        oldOnlyRgbMaeMean: mean(rendered.map(row => row.native.oldOnlyRgbMae)),
        oldOnlyOracleQuantMidMaeMean: mean(rendered.map(row => row.native.oldOnlyOracleQuantMidMae)),
        subjectPassCount: rendered.filter(row => 'markReplaceGate' in row && row.markReplaceGate?.subjectPass).length,
        subjectUnoccludedPassCount: rendered.filter(row => 'markReplaceGate' in row && row.markReplaceGate?.subjectUnoccludedPass).length,
        oldOnlyPassCount: rendered.filter(row => 'markReplaceGate' in row && row.markReplaceGate?.oldOnlyPass).length,
        markReplacePassCount: rendered.filter(row => 'markReplaceGate' in row && row.markReplaceGate?.passed).length,
        markReplaceUnoccludedPassCount: rendered.filter(row => 'markReplaceGate' in row && row.markReplaceGate?.passedUnoccludedSubjectAndOldOnly).length,
      } : {}),
      ...(first.route === 'studio-shadow' ? {
        shadowShapeCorrelationMean: mean(rendered.map(row => row.native.shadowShape?.correlation ?? null)),
        shadowShapeIouMean: mean(rendered.map(row => row.native.shadowShape?.iou ?? null)),
        shadowContactRowOffsetPxMean: mean(rendered.map(row => row.native.shadowShape?.contactRowOffsetPx ?? null)),
        shadowCentroidColOffsetPxMean: mean(rendered.map(row => row.native.shadowShape?.centroidColOffsetPx ?? null)),
      } : {}),
      ...(first.family === 'studio-softbase' ? {
        contactRowErrorPxMean: mean(rendered.map(row => ('contactRow' in row ? row.contactRow?.rowError : null) ?? null)),
        contactRowAbsErrorPxMean: mean(rendered.map(row => {
          const error = 'contactRow' in row ? row.contactRow?.rowError : null;
          return error === null || error === undefined ? null : Math.abs(error);
        })),
      } : {}),
      maxOutside: rendered.length ? Math.max(...rendered.flatMap(row => [
        row.preview.outsideAuthorizedMaxDelta, row.native.outsideAuthorizedMaxDelta,
        ...('coldNative' in row ? [row.coldNative.outsideAuthorizedMaxDelta] : []),
      ])) : null,
      ...(!first.edit && !isDefaultRoute ? { previewNativeDigestMatches: rendered.filter(row => row.previewSha256 === row.nativeSha256).length } : {}),
    };
  }).sort((a, b) => `${a.split}${a.family}${a.route}`.localeCompare(`${b.split}${b.family}${b.route}`));
}

async function main() {
  const args = process.argv.slice(2);
  const positional: string[] = [];
  let inspectId: string | undefined;
  let requestedCases: readonly string[] | undefined;
  let allowDirty = false;
  let revisionOverride: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '--inspect') {
      inspectId = args[++i];
      if (!inspectId) throw new Error('Supply a perspective or default-route case ID after --inspect.');
    } else if (arg === '--cases') {
      const raw = args[++i];
      if (!raw) throw new Error('Supply a comma-separated list of case IDs after --cases.');
      requestedCases = raw.split(',').map(id => id.trim()).filter(Boolean);
      if (!requestedCases.length) throw new Error('Supply at least one case ID after --cases.');
    } else if (arg === '--allow-dirty') {
      allowDirty = true;
    } else if (arg === '--revision') {
      revisionOverride = args[++i];
      if (!revisionOverride || !/^[a-f0-9]{7,40}$/u.test(revisionOverride)) {
        throw new Error('Supply a commit SHA after --revision.');
      }
    } else if (arg.startsWith('--')) {
      throw new Error(`Unknown option: ${arg}`);
    } else {
      positional.push(arg);
    }
  }
  const [bankArg, receiptArg, ...extra] = positional;
  if (!bankArg || !receiptArg || extra.length) {
    throw new Error('Supply the insertion bank directory and receipt path, optionally followed by --inspect <case ID>, --cases <id,...>, --allow-dirty, or --revision <sha>.');
  }
  const bank = await developmentPath(bankArg);
  const receipt = await developmentPath(receiptArg, true);
  if (dirname(receipt) === bank && /^(?:manifest\.json|.+\.bin)$/u.test(receipt.split(sep).at(-1)!)) {
    throw new Error('Receipt must not replace a truth bank input.');
  }
  const manifestPath = await developmentPath(join(bank, 'manifest.json'));
  if (manifestPath !== join(bank, 'manifest.json')) throw new Error('Manifest escaped the insertion bank.');
  const manifestBytes = await readFile(manifestPath);
  const manifest = readManifest(manifestBytes);
  const isDefaultRouteBank = manifest.schema === 2 && manifest.bank === defaultRouteBank;
  const isGapsBank = manifest.schema === 3 && manifest.bank === gapsBank;
  if (inspectId && !manifest.cases.some(item => item.id === inspectId && (isDefaultRouteBank || item.family === perspective))) {
    throw new Error('The inspection case must be a registered perspective or default-route input.');
  }
  const selectedCases = requestedCases
    ? requestedCases.map(id => {
      const match = manifest.cases.find(item => item.id === id);
      if (!match) throw new Error(`Unknown insertion blend case ID: ${id}.`);
      return match;
    })
    : manifest.cases;
  const repo = resolve(import.meta.dirname, '../..');
  const git = async (gitArgs: string[]) => (await exec('git', gitArgs, { cwd: repo })).stdout.trim();
  let head: string;
  let mainRevision: string;
  let engineDiff: string;
  if (revisionOverride && allowDirty) {
    head = revisionOverride;
    mainRevision = revisionOverride;
    engineDiff = '';
  } else {
    head = await git(['rev-parse', 'HEAD']);
    mainRevision = await git(['rev-parse', 'origin/main']);
    const enginePaths = ['src', 'scripts/generalImageWorker', 'package.json', 'package-lock.json'];
    const dirty = await git(['status', '--porcelain', '--', ...enginePaths]);
    if (dirty && !allowDirty) throw new Error('Commit engine code before collecting a revision-bound receipt.');
    engineDiff = await git(['diff', '--name-only', mainRevision, 'HEAD', '--', ...enginePaths]);
  }
  const size = { width: manifest.width, height: manifest.height };
  const assetSize = { width: manifest.assetWidth, height: manifest.assetHeight };
  const rows: Row[] = [];
  for (const item of selectedCases) {
    const file = await developmentPath(join(bank, item.file));
    if (file !== join(bank, item.file)) throw new Error('Case packet escaped the insertion bank.');
    const bytes = await readFile(file);
    const packet = openPacket(bytes, item, size);
    const caseRoutes: Route[] = isDefaultRouteBank
      ? ['ask-default', 'catalogue-default']
      : item.family === 'studio-softedge' || item.family === 'studio-softbase' ? ['studio-shadow']
      : item.family === 'cutout-composite-blend' ? ['ground-composite', 'studio-shadow', 'harmonize-appearance']
        : item.family === 'layer-paste-harmonize' || item.family === 'layer-paste-crossscene' ? ['match-reference-look', 'masked-tone', 'harmonize-appearance']
          : item.family === perspective ? [perspective] : ['assetSource'];
    const { id, family, split, regime, sourceSha256 } = item;
    for (const route of caseRoutes) {
      const result = await replay(item, packet, size, assetSize, route,
        inspectId === item.id ? `${receipt}-${item.id}` : undefined);
      if (digest(packet.raster(route === 'studio-shadow' ? 'studio' : 'source').data) !== result.inputSha256
        || digest(bytes) !== item.sha256) throw new Error(`Replay mutated the saved input for ${id}.`);
      rows.push({ id, family, split, regime, sourceSha256, route, edit: item.parameters.edit, ...result });
    }
  }
  const table = summary(rows);
  const label = engineDiff ? 'candidate' : 'main';
  console.log(`${label} ${label === 'main' ? mainRevision : head}, bank ${digest(manifestBytes)}`);
  console.table(table);
  console.log(JSON.stringify({ routeCalls, perspectiveCalls, defaultRouteCalls, markReplaceGateCalls, paths: pathCounts }));
  await writeFile(receipt, JSON.stringify({
    schema: isGapsBank ? 3 : isDefaultRouteBank ? 2 : 1,
    ...(isDefaultRouteBank ? { bank: defaultRouteBank } : {}),
    ...(isGapsBank ? { bank: gapsBank } : {}),
    label, head, mainRevision, engineDiff: engineDiff ? engineDiff.split('\n') : [],
    bankSha256: digest(manifestBytes), workerHelperSha256: GENERAL_IMAGE_HOST_PYTHON_SHA256,
    routeCalls, perspectiveCalls, defaultRouteCalls, markReplaceGateCalls, paths: pathCounts, table, rows,
  }, null, 2) + '\n', { flag: 'wx' });
}

if (isEntryModule(import.meta.url)) {
  try {
    await main();
  } catch (error) {
    if (pathCounts.rejected) console.error(JSON.stringify({
      reached: pathCounts.reached, triggered: pathCounts.rejected, adversarialRejected: pathCounts.rejected,
    }));
    throw error;
  }
}
