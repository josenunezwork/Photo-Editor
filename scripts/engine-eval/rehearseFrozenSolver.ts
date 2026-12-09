/**
 * Replay captured LayerProgram receipts through the production worker layer-program executor
 * and native Keep at $0 with no planner, critic, judge, or paid image calls.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { inflateSync } from 'node:zlib';
import { createGeneralImageProgramWorkerSources } from '@/automationRuntime/generalImage/generalImageProgramWorkerSources';
import { isRecord } from '@/lib/guards';
import { GENERAL_IMAGE_LAYER_PROGRAM_LIMITS, parseLayerProgram } from '@/lib/automation/generalImage/layerProgramContract';
import { buildLayerProgramOperationRaster } from '@/lib/automation/generalImage/layerProgramKeep';
import {
  computeLayerHash, createLayerRenderCache, executeLayerProgram, LayerSourceRefusedError, localRemovalTarget,
} from '@/lib/automation/generalImage/layerProgramRunner';
import type {
  Layer,
  LayerRenderCache,
  LayerRenderCacheEntry,
  LayerProgram,
  MatteExpr,
  PartAtlas,
  PartAtlasPartMeta,
  PixelRect,
  Raster,
  ResolvedMatte,
  ResolveMatteFn,
  RunSourceFn,
  Source,
} from '@/lib/automation/generalImage/layerProgramTypes';
import { collectMatteRefs, computeRing, DEFAULT_MATTE_BAND_PX, projectWriteScope } from '@/lib/automation/generalImage/matteExpr';
import { exactMatteScope, layerWriteScope, limitWriteAlpha } from '@/lib/automation/generalImage/matteWriteScope';
import { renderRetainedOperationPreviewTone, renderRetainedOperationRaster } from '@/lib/automation/generalImage/operationPlanRunner';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { proposeLayerCandidates, runLayerCompetition } from '@/lib/automation/generalImage/sources/compete';
import { describeSourceKind, SourceUnavailableError } from '@/lib/automation/generalImage/sources/types';
import type { GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { downsampleWholePhotoRgba } from '@/lib/automation/generalImage/wholePhotoScale';
import { GENERAL_IMAGE_DOCKER_LIMITS } from '../generalImageWorker/dockerRunner';
import { assertDevPath } from './calibrationData';
import { boxesToAlpha8, readImageRgba, resizeAlpha8Bilinear, resizeRgbaBilinear, writePngRgba, type RgbaImage } from './imageIo';
import { offlineWorker, rehearsalRasterDigest, startOfflineRunner } from './rehearseStructuredRemoval';
import { developmentPath } from './removalPhysicsBank';
import { CENSUS_DEV_TASK_FILE } from './taskSets';
import { loadEvalTaskSelection } from './tasks';
import { FROZEN_ATLAS_MASK_LIMITS } from './types';
import type {
  EvalBox,
  EvalTaskRunRecord,
  RecordedCompetitionRankPick,
  RecordedLayerMatteCapture,
  RecordedFrozenAtlasMeta,
} from './types';
import { isEntryModule } from '../lib/isEntryModule';

const execFileAsync = promisify(execFile);
const RUN_KEY_PATTERN = /^[a-z0-9-]+(?:__r[1-9][0-9]*)?(?:__p[0-9]{2})?$/i;

export function askTierDockerMemoryLimit(): string {
  const mib = Math.round(GENERAL_IMAGE_DOCKER_LIMITS.memoryBytes / (1024 * 1024));
  return `${mib}m`;
}

/**
 * How a recorded removal layer picks its source.
 * - source: replays the source the program names; no competition runs unless that source refuses.
 * - captured: applies the captured rank pick, else competes.
 * - off: proposes candidates and runs the competition with no ranker and previews unshared, so it stops at the physical leader.
 * - compete: the same proposal and competition, ranked the way the flow ranks without a model: previews shared and
 *   ranking deferred, so a contested removal pair is settled by the draft-signal finalist choice before the physical leader.
 *   The program then replays the winner's own ranked pixels, as the flow does.
 */
export const FROZEN_SOLVER_RANKING_MODES = ['source', 'captured', 'off', 'compete'] as const;
export type FrozenSolverRankingMode = typeof FROZEN_SOLVER_RANKING_MODES[number];

export interface FrozenSolverCliOptions {
  readonly captureDir: string;
  readonly dockerImage: string;
  readonly dockerContext: string;
  readonly memory: string;
  readonly outDir: string | null;
  readonly tasksFile: string | null;
  readonly only: readonly string[] | null;
  readonly ranking: FrozenSolverRankingMode;
}

export function parseFrozenSolverArgs(args: readonly string[]): FrozenSolverCliOptions {
  const { values } = parseArgs({
    args: args.filter(arg => arg !== '--'),
    options: {
      capture: { type: 'string' },
      'docker-image': { type: 'string' },
      'docker-context': { type: 'string', default: 'default' },
      memory: { type: 'string' },
      out: { type: 'string' },
      tasks: { type: 'string' },
      only: { type: 'string' },
      ranking: { type: 'string', default: 'captured' },
    },
  });
  if (!values.capture) throw new Error('Supply --capture <receipt directory>.');
  if (!values['docker-image']) throw new Error('Supply --docker-image <tag or sha256 id>.');
  const ranking = FROZEN_SOLVER_RANKING_MODES.find(mode => mode === values.ranking);
  if (!ranking) throw new Error('Invalid --ranking value. Use source, captured, off, or compete.');
  const memory = values.memory ?? askTierDockerMemoryLimit();
  if (!/^[1-9][0-9]*[mg]$/i.test(memory)) throw new Error(`Invalid --memory value: ${memory}`);
  const only = values.only
    ? values.only.split(',').map(item => item.trim()).filter(Boolean)
    : null;
  return {
    captureDir: values.capture,
    dockerImage: values['docker-image'],
    dockerContext: values['docker-context'] ?? 'default',
    memory,
    outDir: values.out ?? null,
    tasksFile: values.tasks ?? null,
    only: only?.length ? only : null,
    ranking,
  };
}

export interface FrozenSubsetDiff {
  readonly totalPixels: number;
  readonly changedGt0: number;
  readonly changedGt2: number;
  readonly meanAbsDelta: number;
  readonly maxDelta: number;
}

interface FrozenReplayCounters {
  readonly protectedScopeEvaluatedLayers: number;
  readonly competitionsRun: number;
  readonly sourcesForcedFromProgram: number;
  readonly stalePicksIgnored: number;
}

export interface FrozenCaseResult extends FrozenReplayCounters {
  readonly programTurnIndex: number;
  readonly atlasMetaPresent: boolean;
  readonly atlasMetaMaskReads: number;
  readonly legacyAtlasMetadataAbsent: boolean;
  readonly layerTraces: Awaited<ReturnType<typeof executeLayerProgram>>['traces'];
  readonly runKey: string;
  readonly taskId: string;
  readonly sha256: string;
  readonly width: number;
  readonly height: number;
  readonly capturedResultSha256: string | null;
  readonly diffVsCaptured: Readonly<{
    exactMatch: boolean;
    changedPixels: number;
    totalPixels: number;
    meanAbsDelta: number;
    maxDelta: number;
  }> | null;
  readonly metrics: Readonly<{
    roi: FrozenSubsetDiff;
    ring: FrozenSubsetDiff;
    outsideBox: FrozenSubsetDiff;
  }>;
  readonly wallMs: number;
  readonly forcedRankPicks: Readonly<Record<string, string>>;
  readonly recolorWorkerCalls: number;
}

export interface FrozenReplayReport extends FrozenReplayCounters {
  readonly modeBanner: string;
  readonly legacyAtlasMetadataAbsent: boolean;
  readonly legacyAtlasMetadataFlag: 'legacy: atlas metadata absent' | null;
  readonly captureDir: string;
  readonly dockerImageId: string;
  readonly memory: string;
  readonly ranking: FrozenSolverRankingMode;
  readonly wallMs: number;
  readonly judgeCalls: 0;
  readonly modelCalls: 0;
  readonly paidCalls: 0;
  readonly cases: readonly FrozenCaseResult[];
}

export interface FrozenSolverReplayHooks {
  /** Override ring width in pixels (default DEFAULT_MATTE_BAND_PX) for solver perturbation tests. */
  readonly ringWidthPx?: number;
  /** Optional custom RunSourceFn factory for offline unit tests without Docker. */
  readonly createRunSource?: (input: {
    readonly worker: GeneralImageWorkerPort;
    readonly working: Raster;
    readonly native: Raster;
    readonly runKey: string;
    readonly signal: AbortSignal;
  }) => RunSourceFn;
}

function measureSubset(source: RgbaImage, result: RgbaImage, include: (pixelIndex: number) => boolean): FrozenSubsetDiff {
  const aligned = result.width === source.width && result.height === source.height
    ? result
    : resizeRgbaBilinear(result, source.width, source.height);
  const count = source.width * source.height;
  let totalPixels = 0;
  let changedGt0 = 0;
  let changedGt2 = 0;
  let sumAbs = 0;
  let maxDelta = 0;
  for (let i = 0; i < count; i += 1) {
    if (!include(i)) continue;
    totalPixels += 1;
    const o = i * 4;
    const dr = Math.abs(source.data[o]! - aligned.data[o]!);
    const dg = Math.abs(source.data[o + 1]! - aligned.data[o + 1]!);
    const db = Math.abs(source.data[o + 2]! - aligned.data[o + 2]!);
    const maxCh = Math.max(dr, dg, db);
    sumAbs += (dr + dg + db) / 3;
    if (maxCh > 0) changedGt0 += 1;
    if (maxCh > 2) changedGt2 += 1;
    if (maxCh > maxDelta) maxDelta = maxCh;
  }
  return {
    totalPixels,
    changedGt0,
    changedGt2,
    meanAbsDelta: totalPixels > 0 ? Number((sumAbs / totalPixels).toFixed(4)) : 0,
    maxDelta,
  };
}

function decodeAlpha8FromPng(image: RgbaImage): Uint8Array {
  const count = image.width * image.height;
  const out = new Uint8Array(count);
  for (let i = 0; i < count; i += 1) {
    const o = i * 4;
    out[i] = image.data[o + 3] === 0 ? 0 : image.data[o]!;
  }
  return out;
}

function sliceRoiAlpha(full: Uint8Array, fullWidth: number, fullHeight: number, roi: PixelRect): Uint8Array {
  const out = new Uint8Array(roi.width * roi.height);
  for (let row = 0; row < roi.height; row += 1) {
    const sy = roi.y + row;
    if (sy < 0 || sy >= fullHeight) continue;
    for (let col = 0; col < roi.width; col += 1) {
      const sx = roi.x + col;
      if (sx < 0 || sx >= fullWidth) continue;
      out[row * roi.width + col] = full[sy * fullWidth + sx]!;
    }
  }
  return out;
}

function clampRect(rect: PixelRect, width: number, height: number): PixelRect {
  const x = Math.max(0, Math.min(width, rect.x));
  const y = Math.max(0, Math.min(height, rect.y));
  return { x, y, width: Math.max(0, Math.min(width, rect.x + rect.width) - x),
    height: Math.max(0, Math.min(height, rect.y + rect.height) - y) };
}

function padRect(rect: PixelRect, padPx: number, width: number, height: number): PixelRect {
  if (rect.width <= 0 || rect.height <= 0) return rect;
  const x0 = Math.max(0, rect.x - padPx);
  const y0 = Math.max(0, rect.y - padPx);
  const x1 = Math.min(width, rect.x + rect.width + padPx);
  const y1 = Math.min(height, rect.y + rect.height + padPx);
  return { x: x0, y: y0, width: Math.max(0, x1 - x0), height: Math.max(0, y1 - y0) };
}

function boundingBoxOfAlpha(alpha: Uint8Array, width: number, height: number): PixelRect {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (alpha[y * width + x]! > 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return { x: 0, y: 0, width: 0, height: 0 };
  return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

function sourceFromKind(sourceKind: string, fallback: Source): Source {
  if (sourceKind === 'inpaint:lama') return { inpaint: 'lama' };
  if (sourceKind === 'inpaint:donor') return { inpaint: 'donor' };
  if (sourceKind === 'fill:match-ring') return { fill: 'match-ring' };
  if (sourceKind === 'op:remove-mark') {
    return 'op' in fallback && fallback.op === 'remove-mark' ? fallback : { op: 'remove-mark', params: {} };
  }
  return fallback;
}

async function regularDevFile(path: string, optional = false): Promise<string | null> {
  assertDevPath(path);
  const stat = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (optional && error.code === 'ENOENT') return null;
    throw error;
  });
  if (!stat) return null;
  const actual = await realpath(path);
  assertDevPath(actual);
  if (!stat.isFile() || actual !== path) {
    throw new Error(`Expected a regular DEV file at ${path}.`);
  }
  return path;
}

interface LoadedFrozenAtlasMeta {
  readonly parts: readonly PartAtlasPartMeta[];
  readonly edgeProtectedParts: readonly string[];
  readonly partMasks: ReadonlyMap<string, Uint8Array>;
}

export interface LoadedCapturedCase {
  readonly atlasMeta: LoadedFrozenAtlasMeta | null;
  readonly runKey: string;
  readonly record: EvalTaskRunRecord;
  readonly nativeSource: RgbaImage;
  readonly workingSource: RgbaImage;
  readonly capturedResult: RgbaImage | null;
  readonly program: LayerProgram;
  readonly programTurnIndex: number;
  readonly mattesByLayerId: ReadonlyMap<string, Readonly<{
    meta: RecordedLayerMatteCapture;
    fullWorkingAlpha: Uint8Array;
    resolved: ResolvedMatte;
    authoredResolved?: ResolvedMatte;
  }>>;
  readonly rankPicks: readonly RecordedCompetitionRankPick[];
}

async function loadCapturedProgram(captureDir: string, runKey: string, record: EvalTaskRunRecord): Promise<{ program: LayerProgram; turnIndex: number }> {
  const candidates = record.capturedReplay?.programs ?? [];
  let chosenFile: string | null = null;
  let turnIndex = record.capturedReplay?.programTurnIndex ?? Math.max(0, ...candidates.map(entry => entry.turnIndex));
  const finalEntry = candidates.find(entry => entry.mode === 'final');
  if (finalEntry) {
    chosenFile = join(captureDir, finalEntry.file);
    turnIndex = finalEntry.turnIndex || turnIndex;
  } else if (candidates.length > 0) {
    const sorted = [...candidates].sort((a, b) => a.turnIndex - b.turnIndex);
    chosenFile = join(captureDir, sorted.at(-1)!.file);
  } else {
    const programsDir = join(captureDir, 'runs', runKey, 'programs');
    assertDevPath(programsDir);
    const files = await readdir(programsDir).catch(() => [] as string[]);
    turnIndex = record.capturedReplay?.programTurnIndex ?? Math.max(0, ...files.filter(file => /^\d+\.json$/.test(file)).map(file => Number(file.slice(0, -5))));
    if (files.includes('final.json')) {
      chosenFile = join(programsDir, 'final.json');
    } else {
      const numeric = files
        .map(file => ({ file, match: /^(\d+)\.json$/.exec(file) }))
        .filter((entry): entry is { file: string; match: RegExpExecArray } => entry.match !== null)
        .sort((a, b) => Number(a.match[1]) - Number(b.match[1]));
      if (numeric.length > 0) chosenFile = join(programsDir, numeric.at(-1)!.file);
    }
  }
  if (!chosenFile) throw new Error(`Run ${runKey} has no captured LayerProgram JSON.`);
  const verified = await regularDevFile(chosenFile);
  const raw: unknown = JSON.parse(await readFile(verified!, 'utf8'));
  const parsed = parseLayerProgram(raw) ?? parseLayerProgram(normalizeCapturedPicks(raw));
  if (!parsed) throw new Error(`Captured LayerProgram for ${runKey} failed LayerProgram parser validation.`);
  return { program: parsed, turnIndex };
}

function normalizeCapturedPicks(program: unknown): unknown {
  const normalizeMatte = (expr: unknown, depth: number): unknown => {
    if (!isRecord(expr) || depth >= GENERAL_IMAGE_LAYER_PROGRAM_LIMITS.maxMatteDepth) return expr;
    if (Array.isArray(expr.pick) && Object.keys(expr).length === 1) {
      return { union: expr.pick.map((pick: unknown) => ({ pick })) };
    }
    if (Array.isArray(expr.union)) {
      return { ...expr, union: expr.union.map(child => normalizeMatte(child, depth + 1)) };
    }
    return expr;
  };
  const normalizeLayers = (layers: unknown) => Array.isArray(layers) ? layers.map((layer: unknown) => {
    if (!isRecord(layer)) return layer;
    return {
      ...layer,
      where: normalizeMatte(layer.where, 0),
      ...('protect' in layer ? { protect: normalizeMatte(layer.protect, 0) } : {}),
    };
  }) : layers;
  return isRecord(program) ? { ...program, pre: normalizeLayers(program.pre), post: normalizeLayers(program.post) } : program;
}

function resolveCapturedMatte(
  png: RgbaImage, workingWidth: number, workingHeight: number,
  meta: RecordedLayerMatteCapture | undefined, ringWidthPx: number,
): { fullWorkingAlpha: Uint8Array; resolved: ResolvedMatte } {
  const decoded = decodeAlpha8FromPng(png);
  let fullWorkingAlpha: Uint8Array;
  let roi: PixelRect;
  let roiAlpha: Uint8Array;
  if (png.width === workingWidth && png.height === workingHeight) {
    fullWorkingAlpha = decoded;
    // Recorded ROIs already contain the context used by the live execution.
    roi = meta?.roi ? clampRect(meta.roi, workingWidth, workingHeight)
      : padRect(boundingBoxOfAlpha(fullWorkingAlpha, workingWidth, workingHeight), ringWidthPx, workingWidth, workingHeight);
    roiAlpha = roi.width > 0 && roi.height > 0
      ? sliceRoiAlpha(fullWorkingAlpha, workingWidth, workingHeight, roi)
      : new Uint8Array(0);
  } else if (meta && png.width === meta.roi.width && png.height === meta.roi.height) {
    fullWorkingAlpha = new Uint8Array(workingWidth * workingHeight);
    for (let row = 0; row < meta.roi.height; row += 1) {
      for (let col = 0; col < meta.roi.width; col += 1) {
        const dx = meta.roi.x + col;
        const dy = meta.roi.y + row;
        if (dx >= 0 && dx < workingWidth && dy >= 0 && dy < workingHeight) {
          fullWorkingAlpha[dy * workingWidth + dx] = decoded[row * meta.roi.width + col]!;
        }
      }
    }
    roi = clampRect(meta.roi, workingWidth, workingHeight);
    roiAlpha = roi.width > 0 && roi.height > 0
      ? sliceRoiAlpha(fullWorkingAlpha, workingWidth, workingHeight, roi)
      : new Uint8Array(0);
  } else {
    fullWorkingAlpha = resizeAlpha8Bilinear(decoded, png.width, png.height, workingWidth, workingHeight);
    roi = padRect(boundingBoxOfAlpha(fullWorkingAlpha, workingWidth, workingHeight), ringWidthPx, workingWidth, workingHeight);
    roiAlpha = roi.width > 0 && roi.height > 0
      ? sliceRoiAlpha(fullWorkingAlpha, workingWidth, workingHeight, roi)
      : new Uint8Array(0);
  }
  const band = roi.width > 0 && roi.height > 0
    ? computeRing(roiAlpha, roi.width, roi.height, ringWidthPx)
    : new Uint8Array(0);
  const resolved: ResolvedMatte = {
    roi,
    alpha: roiAlpha,
    band,
    reliable: meta?.reliable ?? true,
    ...(meta?.edge ? { edge: meta.edge } : {}),
  };
  return { fullWorkingAlpha, resolved };
}

async function loadFrozenAtlasMeta(path: string, width: number, height: number): Promise<LoadedFrozenAtlasMeta | null> {
  const file = await regularDevFile(path, true);
  if (!file) return null;
  const raw: unknown = JSON.parse(await readFile(file, 'utf8'));
  if (!isRecord(raw) || raw.schemaVersion !== 1 || !isRecord(raw.workingSize)
    || raw.workingSize.width !== width || raw.workingSize.height !== height
    || !Array.isArray(raw.listPartMeta) || !Array.isArray(raw.listEdgeProtectedParts)
    || !raw.listEdgeProtectedParts.every(id => typeof id === 'string') || !isRecord(raw.partMasks)) {
    throw new Error('Invalid frozen atlas metadata or working grid.');
  }
  for (const part of raw.listPartMeta) {
    if (!isRecord(part) || typeof part.id !== 'string' || typeof part.kind !== 'string'
      || typeof part.label !== 'string' || typeof part.reliable !== 'boolean' || !isRecord(part.box)
      || ![part.box.left, part.box.top, part.box.right, part.box.bottom].every(value => typeof value === 'number')
      || typeof part.coverage !== 'number' || !Array.isArray(part.dominantRgb) || part.dominantRgb.length !== 3
      || !part.dominantRgb.every(v => typeof v === 'number')
      || (part.pick !== undefined && (!Number.isInteger(part.pick) || Number(part.pick) < 1))) {
      throw new Error('Invalid frozen atlas part metadata.');
    }
  }
  const partMasks = new Map<string, Uint8Array>();
  let totalBytes = 0;
  if (Object.keys(raw.partMasks).length > FROZEN_ATLAS_MASK_LIMITS.maxParts) throw new Error('Frozen atlas exceeds mask count limit.');
  for (const [id, entry] of Object.entries(raw.partMasks)) {
    if (!isRecord(entry) || entry.encoding !== 'deflate-alpha8-base64' || entry.width !== width
      || entry.height !== height || typeof entry.data !== 'string' || entry.data.length > Math.ceil(FROZEN_ATLAS_MASK_LIMITS.maxCompressedBytesPerPart / 3) * 4) {
      throw new Error('Invalid frozen atlas mask.');
    }
    const compressed = Buffer.from(entry.data, 'base64');
    totalBytes += compressed.byteLength;
    if (entry.byteLength !== compressed.byteLength || compressed.byteLength > FROZEN_ATLAS_MASK_LIMITS.maxCompressedBytesPerPart
      || totalBytes > FROZEN_ATLAS_MASK_LIMITS.maxTotalCompressedBytes) {
      throw new Error('Frozen atlas exceeds compressed mask limit.');
    }
    const alpha = inflateSync(compressed, { maxOutputLength: width * height });
    if (alpha.length !== width * height) throw new Error('Invalid frozen atlas mask dimensions.');
    partMasks.set(id, new Uint8Array(alpha));
  }
  const meta = raw as unknown as RecordedFrozenAtlasMeta;
  return { parts: meta.listPartMeta, edgeProtectedParts: meta.listEdgeProtectedParts, partMasks };
}

export async function loadCapturedCase(
  captureDir: string,
  runKey: string,
  record: EvalTaskRunRecord,
  ringWidthPx: number,
): Promise<LoadedCapturedCase> {
  const sourcePath = await regularDevFile(join(captureDir, record.sourceFile));
  const nativeSource = await readImageRgba(sourcePath!);
  const workingWidth = record.workingWidth || nativeSource.width;
  const workingHeight = record.workingHeight || nativeSource.height;
  const workingSource: RgbaImage = workingWidth === nativeSource.width && workingHeight === nativeSource.height
    ? nativeSource
    : {
        width: workingWidth,
        height: workingHeight,
        data: downsampleWholePhotoRgba(nativeSource.data, nativeSource.width, nativeSource.height, workingWidth, workingHeight),
      };
  const resultPath = record.resultFile ? await regularDevFile(join(captureDir, record.resultFile), true) : null;
  const capturedResult = resultPath ? await readImageRgba(resultPath) : null;
  const { program, turnIndex: programTurnIndex } = await loadCapturedProgram(captureDir, runKey, record);

  const mattesByLayerId = new Map<string, { meta: RecordedLayerMatteCapture; fullWorkingAlpha: Uint8Array; resolved: ResolvedMatte; authoredResolved?: ResolvedMatte }>();
  const recordedMattes = record.capturedReplay?.mattes ?? [];
  const allLayers: readonly { readonly section: 'pre' | 'post'; readonly layer: Layer }[] = [
    ...program.pre.map(layer => ({ section: 'pre' as const, layer })),
    ...program.post.map(layer => ({ section: 'post' as const, layer })),
  ];
  const executionFiles = new Set(allLayers.map(({ layer }) => resolve(join(captureDir,
    recordedMattes.find(item => item.layerId === layer.id)?.file ?? `runs/${runKey}/mattes/${layer.id}.png`)).toLowerCase()));
  for (const { section, layer } of allLayers) {
    const meta = recordedMattes.find(item => item.layerId === layer.id);
    const mattePath = meta
      ? await regularDevFile(join(captureDir, meta.file), true)
      : await regularDevFile(join(captureDir, 'runs', runKey, 'mattes', `${layer.id}.png`), true);
    if (!mattePath) continue;
    const png = await readImageRgba(mattePath);
    const { fullWorkingAlpha, resolved } = resolveCapturedMatte(png, workingWidth, workingHeight, meta, ringWidthPx);
    const roi = resolved.roi;
    const authoredFile = join(captureDir, meta?.authoredFile ?? `runs/${runKey}/mattes/${layer.id}.authored.png`);
    const authoredPath = !meta?.authoredFile && executionFiles.has(resolve(authoredFile).toLowerCase())
      ? null : await regularDevFile(authoredFile, true);
    // The production resolver records a working matte's box tight to its coverage, with the ring outside it. A loaded
    // matte is cropped to its box, so the box is widened by the ring here; without that the ring is empty and a
    // surround-matched fill is refused. The executed matte's box (`meta.roi`) already holds that context.
    const authoredResolved = authoredPath ? resolveCapturedMatte(await readImageRgba(authoredPath),
      workingWidth, workingHeight, meta ? { ...meta,
        roi: meta.authoredRoi ? padRect(meta.authoredRoi, ringWidthPx, workingWidth, workingHeight) : meta.roi } : undefined,
      ringWidthPx).resolved : undefined;
    mattesByLayerId.set(layer.id, {
      meta: meta ?? {
        layerId: layer.id,
        section,
        file: `runs/${runKey}/mattes/${layer.id}.png`,
        roi,
        workingSize: { width: workingWidth, height: workingHeight },
        reliable: true,
      },
      fullWorkingAlpha,
      resolved,
      ...(authoredResolved ? { authoredResolved } : {}),
    });
  }

  return {
    runKey,
    record,
    nativeSource,
    workingSource,
    capturedResult,
    atlasMeta: await loadFrozenAtlasMeta(join(captureDir,
      record.capturedReplay?.atlasMetaFile ?? `runs/${runKey}/scene/atlas-meta.json`), workingWidth, workingHeight),
    program,
    programTurnIndex,
    mattesByLayerId,
    rankPicks: record.capturedReplay?.rankPicks ?? [],
  };
}

function buildFrozenAtlasAndResolver(
  loaded: LoadedCapturedCase,
  ringWidthPx: number,
  useAuthored: boolean,
): { readonly atlas: PartAtlas; readonly resolveMatte: ResolveMatteFn; readonly getAtlasMetaMaskReads: () => number; readonly takeAtlasMetaMaskReadIds: () => readonly string[] } {
  const { workingSource, nativeSource, program, mattesByLayerId, atlasMeta } = loaded;
  let atlasMetaMaskReads = 0;
  const metadataMasksRead = new Set<string>();
  const takeAtlasMetaMaskReadIds = () => {
    const ids = [...metadataMasksRead];
    metadataMasksRead.clear();
    return ids;
  };
  const getAtlasMetaMaskReads = () => atlasMetaMaskReads;
  const metaById = new Map(atlasMeta?.parts.map(part => [part.id, part]));
  const metaByPick = new Map(atlasMeta?.parts.flatMap(part => part.pick === undefined ? [] : [[part.pick, part] as const]));
  const workingSize = { width: workingSource.width, height: workingSource.height };
  const nativeSize = { width: nativeSource.width, height: nativeSource.height };
  const matteByExpr = new Map<string, ResolvedMatte>();
  const matteByWhere = new WeakMap<MatteExpr, ResolvedMatte>();
  const maskByPartId = new Map<string, Uint8Array>();
  const maskByPick = new Map<number, Uint8Array>();
  const mergeMask = (previous: Uint8Array | undefined, alpha: Uint8Array) =>
    previous ? previous.map((value, i) => Math.max(value, alpha[i]!)) : alpha;
  const registerLeafMasks = (expr: MatteExpr, alpha: Uint8Array) => {
    if ('part' in expr) {
      maskByPartId.set(expr.part, mergeMask(maskByPartId.get(expr.part), alpha));
    } else if ('pick' in expr) {
      maskByPick.set(expr.pick, mergeMask(maskByPick.get(expr.pick), alpha));
    } else if ('union' in expr) {
      for (const child of expr.union) registerLeafMasks(child, alpha);
    }
  };
  // The receipt already combines authored protection with the target. Reapplying an
  // unavailable protection mask would zero the edit before either solver sees it.
  const capturedScopeCoverage = new Map<string, Uint8Array>();
  const registerCapturedScopeCoverage = (expr: MatteExpr, alpha: Uint8Array, exclude: boolean) => {
    const key = JSON.stringify([expr, exclude]);
    capturedScopeCoverage.set(key, mergeMask(capturedScopeCoverage.get(key), alpha));
    if ('union' in expr) {
      for (const child of expr.union) registerCapturedScopeCoverage(child, alpha, exclude);
    }
  };

  for (const layer of [...program.pre, ...program.post]) {
    const entry = mattesByLayerId.get(layer.id);
    if (!entry) continue;
    const captured = useAuthored && entry.authoredResolved ? { ...entry, resolved: entry.authoredResolved,
      fullWorkingAlpha: expandRoiToFull(workingSize.width, workingSize.height, entry.authoredResolved.roi, entry.authoredResolved.alpha) } : entry;
    matteByWhere.set(layer.where, captured.resolved);
    matteByExpr.set(JSON.stringify([layer.where, layer.protect ?? null]), captured.resolved);
    const unprotectedKey = JSON.stringify([layer.where, null]);
    if (!matteByExpr.has(unprotectedKey)) {
      matteByExpr.set(unprotectedKey, captured.resolved);
    }
    registerLeafMasks(layer.where, captured.fullWorkingAlpha);
    if (layer.kind === 'patch' && (layer.protect || ('op' in layer.source && layer.source.op === 'recolor-surface'))) {
      registerCapturedScopeCoverage(layer.where, captured.fullWorkingAlpha, false);
      const protectionRefs = layer.protect ? collectMatteRefs(layer.protect) : [];
      const protectionCaptured = protectionRefs.length > 0 && protectionRefs.every(ref => {
        const id = 'part' in ref ? ref.part : metaByPick.get(ref.pick)?.id;
        return id !== undefined && atlasMeta?.partMasks.has(id);
      });
      // A partial atlas cannot reconstruct unknown protection; retain the recorded execution allowance.
      if (layer.protect && !protectionCaptured) registerCapturedScopeCoverage(layer.protect, entry.fullWorkingAlpha, true);
    }
  }

  const wholeWorking = new Uint8Array(workingSize.width * workingSize.height).fill(255);
  const wholeNative = new Uint8Array(nativeSize.width * nativeSize.height).fill(255);
  const atlas: PartAtlas = {
    workingSize,
    nativeSize,
    ...(atlasMeta ? {
      listPartMeta: () => atlasMeta.parts,
      getPartMeta: (ref: Parameters<PartAtlas['getMask']>[0]) => ('part' in ref ? metaById.get(ref.part) : metaByPick.get(ref.pick)) ?? null,
      listEdgeProtectedParts: () => atlasMeta.edgeProtectedParts,
    } : {}),
    listParts: () => [...new Set([...maskByPartId.keys(), ...metaById.keys()])],
    listPicks: () => [...new Set([...maskByPick.keys(), ...metaByPick.keys()])],
    getMask(ref, grid, roi) {
      if ('part' in ref && ref.part === 'whole-photo') {
        return roi ? new Uint8Array(roi.width * roi.height).fill(255) : grid === 'working' ? wholeWorking : wholeNative;
      }
      const partId = 'part' in ref ? ref.part : metaByPick.get(ref.pick)?.id;
      const metadataMask = partId === undefined ? undefined : atlasMeta?.partMasks.get(partId);
      if (metadataMask) { atlasMetaMaskReads++; metadataMasksRead.add(partId!); }
      const workingMask = metadataMask ?? ('part' in ref ? maskByPartId.get(ref.part) : maskByPick.get(ref.pick));
      if (!workingMask) return null;
      const size = grid === 'working' ? workingSize : nativeSize;
      if (roi) return projectWriteScope(workingMask, workingSize, size, roi);
      return grid === 'working' ? workingMask
        : resizeAlpha8Bilinear(workingMask, workingSize.width, workingSize.height, nativeSize.width, nativeSize.height);
    },
    isReliable(ref) {
      const meta = 'part' in ref ? metaById.get(ref.part) : metaByPick.get(ref.pick);
      return meta?.reliable ?? true;
    },
  };

  const resolveMatte: ResolveMatteFn = (where, protect, _atlas, grid) => {
    const hit = matteByWhere.get(where) ?? matteByExpr.get(JSON.stringify([where, protect ?? null]));
    if (hit) {
      if (grid === 'working' || (workingSize.width === nativeSize.width && workingSize.height === nativeSize.height)) {
        return { ...hit, alpha: hit.alpha.slice(), band: hit.band.slice() };
      }
      const fullNative = resizeAlpha8Bilinear(
        expandRoiToFull(workingSize.width, workingSize.height, hit.roi, hit.alpha),
        workingSize.width,
        workingSize.height,
        nativeSize.width,
        nativeSize.height,
      );
      const roi = padRect(boundingBoxOfAlpha(fullNative, nativeSize.width, nativeSize.height), ringWidthPx, nativeSize.width, nativeSize.height);
      const alpha = roi.width > 0 && roi.height > 0 ? sliceRoiAlpha(fullNative, nativeSize.width, nativeSize.height, roi) : new Uint8Array(0);
      return {
        roi,
        alpha,
        band: roi.width > 0 && roi.height > 0 ? computeRing(alpha, roi.width, roi.height, ringWidthPx) : new Uint8Array(0),
        reliable: hit.reliable,
        ...(hit.edge ? { edge: hit.edge } : {}),
      };
    }
    const size = grid === 'working' ? workingSize : nativeSize;
    if ('part' in where && where.part === 'whole-photo') {
      const alpha = new Uint8Array(size.width * size.height).fill(255);
      return {
        roi: { x: 0, y: 0, width: size.width, height: size.height },
        alpha,
        band: new Uint8Array(size.width * size.height),
        reliable: true,
      };
    }
    return { roi: { x: 0, y: 0, width: 0, height: 0 }, alpha: new Uint8Array(0), band: new Uint8Array(0), reliable: false };
  };

  if (!capturedScopeCoverage.size) return { atlas, resolveMatte, getAtlasMetaMaskReads, takeAtlasMetaMaskReadIds };
  const scopedAtlas: PartAtlas = {
    ...atlas,
    getExactMatteWriteScope(expr, exclude) {
      const alpha = capturedScopeCoverage.get(JSON.stringify([expr, exclude]));
      if (!alpha) return exactMatteScope(expr, atlas, exclude);
      return (grid, roi, output) => projectWriteScope(alpha, workingSize,
        output ?? (grid === 'working' ? workingSize : nativeSize), roi);
    },
  };
  return { atlas: scopedAtlas, resolveMatte, getAtlasMetaMaskReads, takeAtlasMetaMaskReadIds };
}

function expandRoiToFull(width: number, height: number, roi: PixelRect, alpha: Uint8Array): Uint8Array {
  const full = new Uint8Array(width * height);
  for (let row = 0; row < roi.height; row += 1) {
    const dy = roi.y + row;
    if (dy < 0 || dy >= height) continue;
    for (let col = 0; col < roi.width; col += 1) {
      const dx = roi.x + col;
      if (dx < 0 || dx >= width) continue;
      full[dy * width + dx] = alpha[row * roi.width + col] ?? 0;
    }
  }
  return full;
}

function isRemovalPatchLayer(layer: Layer): layer is Extract<Layer, { kind: 'patch' }> {
  if (layer.kind !== 'patch') return false;
  const src = layer.source;
  return ('op' in src && (src.op === 'remove-mark' || src.op === 'remove-corner-mark'))
    || ('inpaint' in src && (src.inpaint === 'donor' || src.inpaint === 'lama'))
    || ('fill' in src && src.fill === 'match-ring');
}

async function applyNativeKeepFromExecution(
  nativeSource: RgbaImage,
  execution: Awaited<ReturnType<typeof executeLayerProgram>>,
): Promise<RgbaImage> {
  const operationRaster = buildLayerProgramOperationRaster(execution, 0);
  if (
    !operationRaster.programSteps?.length
    && !operationRaster.steps.length
    && !operationRaster.adjustments?.length
  ) {
    return { width: nativeSource.width, height: nativeSource.height, data: nativeSource.data.slice() };
  }
  let result = renderRetainedOperationPreviewTone(
    renderRetainedOperationRaster(nativeSource, operationRaster),
    operationRaster.tone,
  );
  const adjustments = operationRaster.programSteps ? undefined : operationRaster.adjustments;
  if (adjustments && adjustments.length > 0) {
    const { applyAdjustmentNodeToRaster } = await import('@/lib/automation/generalImage/layerProgramAdjustments');
    for (const adjustment of adjustments) {
      const alpha = adjustment.mask === null
        ? new Uint8Array(result.width * result.height).fill(255)
        : adjustment.maskSize.width === result.width && adjustment.maskSize.height === result.height
          ? adjustment.mask
          : resizeAlpha8Bilinear(adjustment.mask, adjustment.maskSize.width, adjustment.maskSize.height, result.width, result.height);
      result = applyAdjustmentNodeToRaster(
        result,
        { x: 0, y: 0, width: result.width, height: result.height },
        alpha,
        adjustment.node,
      );
    }
  }
  return result;
}

export async function replayFrozenCase(input: {
  readonly loaded: LoadedCapturedCase;
  readonly worker: GeneralImageWorkerPort;
  readonly ranking: FrozenSolverRankingMode;
  readonly evaluationTargetBoxes?: readonly EvalBox[];
  readonly signal: AbortSignal;
  readonly hooks?: FrozenSolverReplayHooks;
}): Promise<{ readonly result: FrozenCaseResult; readonly image: RgbaImage }> {
  const start = performance.now();
  const { loaded, worker, ranking, evaluationTargetBoxes, signal, hooks } = input;
  const ringWidthPx = hooks?.ringWidthPx ?? DEFAULT_MATTE_BAND_PX;
  const { nativeSource, workingSource, program, mattesByLayerId, rankPicks, runKey, record } = loaded;
  const { atlas, resolveMatte, getAtlasMetaMaskReads, takeAtlasMetaMaskReadIds } = buildFrozenAtlasAndResolver(loaded, ringWidthPx, ranking !== 'source');

  const encodedWorking = encodeGeneralImagePixels(workingSource.width, workingSource.height, workingSource.data);
  if (!encodedWorking) throw new Error(`Could not encode working pixels for ${runKey}.`);
  let recolorWorkerCalls = 0;
  const dispatch = worker.runLayerSource?.bind(worker);
  const observedWorker: GeneralImageWorkerPort = dispatch ? {
    ...worker,
    runLayerSource(request, renderSignal) {
      if (request.kind === 'recolor-surface') recolorWorkerCalls += 1;
      return dispatch(request, renderSignal);
    },
  } : worker;
  const runSource = hooks?.createRunSource
    ? hooks.createRunSource({ worker: observedWorker, working: workingSource, native: nativeSource, runKey, signal })
    : createGeneralImageProgramWorkerSources(observedWorker, {
        source: { ...encodedWorking, id: runKey, name: `${runKey}.png`, role: 'source' },
        workingBytes: workingSource.data,
        nativeSize: nativeSource,
        assets: [],
        layerSources: dispatch ? ['remove-mark', 'donor', 'lama', 'recolor-surface'] : [],
        sceneModel: null,
        taskId: runKey,
        signal,
        dispatchGenerativeSource: async () => {
          throw new Error('Paid image calls are forbidden in frozen solver replay.');
        },
      });

  const forcedRankPicks: Record<string, string> = {};
  let competitionsRun = 0;
  let sourcesForcedFromProgram = 0;
  let stalePicksIgnored = 0;
  const capturedWinners = new Map<string, { layer: Layer; sourceKind: string; baseRaster: Raster }>();
  const cache = createLayerRenderCache();
  const pendingWinners = new Map<string, { readonly layer: Layer; readonly entry: LayerRenderCacheEntry }>();
  const resolveLayer = async (layer: Layer, baseRaster: Raster, refusedSourceKind?: string): Promise<Layer> => {
    if (!isRemovalPatchLayer(layer)) return layer;
    const capturedEntry = mattesByLayerId.get(layer.id);
    const capturedMatte = capturedEntry?.authoredResolved ?? capturedEntry?.resolved;
    if (!refusedSourceKind && ranking === 'source') {
      const sourceKind = describeSourceKind(layer.source);
      sourcesForcedFromProgram++;
      forcedRankPicks[layer.id] = sourceKind;
      capturedWinners.set(layer.id, { layer, sourceKind, baseRaster });
      return layer;
    }
    const matchingPicks = rankPicks.filter(entry => entry.layerId === layer.id || entry.layerId === null);
    const freshPicks = matchingPicks.filter(entry => entry.turnIndex >= loaded.programTurnIndex);
    if (!refusedSourceKind && ranking === 'captured') stalePicksIgnored += matchingPicks.length - freshPicks.length;
    const pick = freshPicks.at(-1);
    if (!refusedSourceKind && ranking === 'captured' && pick?.winnerSourceKind) {
      forcedRankPicks[layer.id] = pick.winnerSourceKind;
      capturedWinners.set(layer.id, { layer, sourceKind: pick.winnerSourceKind, baseRaster });
      return { ...layer, source: sourceFromKind(pick.winnerSourceKind, layer.source) };
    }
    if (!capturedMatte?.roi.width || !capturedMatte.roi.height || !worker.runLayerSource) return layer;
    const proposals = proposeLayerCandidates(layer, {
      inpaintDonorAvailable: true,
      inpaintLamaAvailable: true,
      markRemovalAvailable: true,
      ...(refusedSourceKind ? { refusedSourceKinds: new Set([refusedSourceKind]) } : {}),
    });
    const replayRank = ranking === 'captured' && refusedSourceKind && pick ? pick : undefined;
    const writeLimit = (source: Source) => {
      const selected = { ...layer, source };
      const target = localRemovalTarget(program, selected, atlas, record.prompt);
      return layerWriteScope(program, selected, capturedMatte, atlas, undefined, target)?.('working', capturedMatte.roi);
    };
    competitionsRun++;
    const competition = await runLayerCompetition({
      layer,
      intent: program.intent.find(item => item.layerId === layer.id)?.say ?? record.prompt,
      baseRaster,
      matte: capturedMatte,
      runSource,
      proposals,
      sharePreviews: Boolean(replayRank) || ranking === 'compete',
      ...(ranking === 'compete' ? { deferRanking: true } : {}),
      ...(loaded.atlasMeta ? {
        stage: { atlas, grid: 'working' as const, frame: null, where: layer.where },
        writeLimit,
        localRemovalScope: (source: Source) => {
          if (!localRemovalTarget(program, { ...layer, source }, atlas, record.prompt)) return undefined;
          const limit = writeLimit(source);
          return { matte: limit ? { ...capturedMatte, alpha: limitWriteAlpha(capturedMatte.alpha, limit) } : capturedMatte, limit };
        },
      } : {}),
      signal,
      ...(replayRank ? {
        rankCandidates: async req => {
          const preferred = replayRank.ranking
            .map(label => req.candidates.find(c => c.sourceKind === replayRank.candidateSourceKinds[label]))
            .find(candidate => candidate !== undefined);
          const winner = preferred?.label ?? req.candidates[0]!.label;
          return {
            winner,
            ranking: [winner, ...req.candidates.map(c => c.label).filter(label => label !== winner)],
            rejected: [],
            reason: 'Used the captured ranking of available sources.',
            defectBox: null,
          };
        },
      } : {}),
    });
    if (!competition) return layer;
    const { winner } = competition;
    forcedRankPicks[layer.id] = winner.proposal.sourceKind;
    const competed: Layer = { ...layer, source: winner.proposal.source, detail: winner.proposal.detail };
    // As the flow does (layerProgramFlow cacheCandidate), the program keeps the exact pixels that were ranked: a
    // synthesized winner (guided-patch, component-local, bounded fill) is not reproducible from its source alone.
    if (ranking === 'compete') {
      pendingWinners.set(layer.id, { layer: competed, entry: { raster: winner.raster, patch: winner.crop, patchAlpha: winner.alpha,
        nativeReplay: winner.nativeReplay, nativeRoi: winner.nativeRoi, preserveCoverage: winner.preserveCoverage } });
    }
    return competed;
  };
  const protectedLayers = new Set<string>();
  const protectedPartIds = new Set([...(loaded.atlasMeta?.edgeProtectedParts ?? []),
    ...(loaded.atlasMeta?.parts.filter(part => part.kind === 'product' || part.kind === 'product-subpart').map(part => part.id) ?? [])]);
  /**
   * Stores each pending competition winner under the key executeLayerProgram itself computes for that layer (write
   * scope, structural lines, goal and all): a probe run of the program replays the cached prefix and is stopped at the
   * cache lookup whose layer hash names the competed layer. If the probe never reaches that lookup, the layer renders
   * from its source, as before.
   */
  const bindPendingWinners = async (current: LayerProgram) => {
    for (const [layerId, pending] of [...pendingWinners]) {
      pendingWinners.delete(layerId);
      const { layer } = pending;
      const blank = computeLayerHash(layer, '', 'preview', layer.kind === 'patch' ? runSource.cacheKey?.(layer.source) : undefined);
      const layerPrefix = blank.slice(0, blank.indexOf('"matteDigest":'));
      const found: { key?: { readonly parentDigest: string; readonly layerHash: string } } = {};
      const stop = new Error('winner key found');
      const probe: LayerRenderCache = {
        get: (parentDigest, layerHash) => {
          if (layerPrefix && layerHash.startsWith(layerPrefix)) {
            found.key = { parentDigest, layerHash };
            throw stop;
          }
          return cache.get(parentDigest, layerHash);
        },
        set: () => undefined,
      };
      try {
        await executeLayerProgram({ ...executionInput(current), cache: probe });
      } catch (error) {
        if (error !== stop && !(error instanceof LayerSourceRefusedError) && !(error instanceof SourceUnavailableError)) throw error;
      }
      if (found.key) cache.set(found.key.parentDigest, found.key.layerHash, pending.entry);
    }
  };
  const executionInput = (program: LayerProgram) => ({
    program, recolorGoal: () => record.prompt, atlas, target: 'preview' as const,
    workingSource, nativeSource, cache, resolveMatte, runSource, signal,
  });
  const executeWithFallback = async (initial: LayerProgram, observeProtection = false) => {
    let current = initial;
    for (;;) {
      await bindPendingWinners(current);
      try {
        if (observeProtection) { protectedLayers.clear(); takeAtlasMetaMaskReadIds(); }
        const execution = await executeLayerProgram({
          ...(observeProtection && loaded.atlasMeta ? {
            onPartialPreview: (partial: { layerId: string }) => {
              const reads = takeAtlasMetaMaskReadIds();
              const layer = [...current.pre, ...current.post].find(item => item.id === partial.layerId);
              if (!layer) return;
              const targetIds = new Set(collectMatteRefs(layer.where).map(ref =>
                atlas.getPartMeta?.(ref)?.id ?? ('part' in ref ? ref.part : undefined)));
              if (reads.some(id => protectedPartIds.has(id) && !targetIds.has(id))) protectedLayers.add(layer.id);
            },
          } : {}),
          ...executionInput(current),
        });
        return { execution, program: current };
      } catch (error) {
        if (!(error instanceof LayerSourceRefusedError)) throw error;
        const captured = capturedWinners.get(error.layerId);
        if (!captured) throw error;
        capturedWinners.delete(error.layerId);
        delete forcedRankPicks[error.layerId];
        // Retry against the actual preceding raster after the selected source refuses.
        const fallback = await resolveLayer(captured.layer, captured.baseRaster, captured.sourceKind);
        if (forcedRankPicks[error.layerId] === undefined) throw error;
        const replace = (layer: Layer) => layer.id === error.layerId ? fallback : layer;
        current = { ...current, pre: current.pre.map(replace), post: current.post.map(replace) };
      }
    }
  };
  let replayedProgram: LayerProgram = { ...program, pre: [], reframe: null, post: [] };
  let currentBase: Raster = workingSource;
  // Cached prefix renders give every competition the same base its layer will edit.
  for (const section of ['pre', 'post'] as const) {
    if (section === 'post') {
      replayedProgram = { ...replayedProgram, reframe: program.reframe };
      if (program.reframe) {
        const prefix = await executeWithFallback(replayedProgram);
        replayedProgram = prefix.program;
        currentBase = prefix.execution.raster;
      }
    }
    for (const layer of program[section]) {
      const resolved = await resolveLayer(layer, currentBase);
      replayedProgram = { ...replayedProgram, [section]: [...replayedProgram[section], resolved] };
      const prefix = await executeWithFallback(replayedProgram);
      replayedProgram = prefix.program;
      currentBase = prefix.execution.raster;
    }
  }
  const { execution } = await executeWithFallback(replayedProgram, true);

  const nativeResult = await applyNativeKeepFromExecution(nativeSource, execution);
  const atlasMetaMaskReads = getAtlasMetaMaskReads();
  // Count real non-target metadata mask consultations between the executor's layer boundaries.
  const protectedScopeEvaluatedLayers = protectedLayers.size;
  const sha256 = rehearsalRasterDigest(nativeResult);
  const capturedResultSha256 = loaded.capturedResult ? rehearsalRasterDigest(loaded.capturedResult) : null;
  const diffVsCaptured = loaded.capturedResult
    ? (() => {
        const diff = measureSubset(loaded.capturedResult, nativeResult, () => true);
        const exactMatch = nativeResult.width === loaded.capturedResult.width
          && nativeResult.height === loaded.capturedResult.height
          && sha256 === capturedResultSha256;
        return {
          exactMatch,
          changedPixels: diff.changedGt0,
          totalPixels: diff.totalPixels,
          meanAbsDelta: diff.meanAbsDelta,
          maxDelta: diff.maxDelta,
        };
      })()
    : null;

  // Build native-grid ROI, ring, and outside-box masks for deterministic reporting.
  const nativeCount = nativeSource.width * nativeSource.height;
  const roiUnionNative = new Uint8Array(nativeCount);
  const roiBoxesNative: EvalBox[] = [];
  for (const entry of mattesByLayerId.values()) {
    const projected = workingSource.width === nativeSource.width && workingSource.height === nativeSource.height
      ? entry.fullWorkingAlpha
      : resizeAlpha8Bilinear(entry.fullWorkingAlpha, workingSource.width, workingSource.height, nativeSource.width, nativeSource.height);
    for (let i = 0; i < nativeCount; i += 1) {
      if (projected[i]! > roiUnionNative[i]!) roiUnionNative[i] = projected[i]!;
    }
    const sx = nativeSource.width / Math.max(1, workingSource.width);
    const sy = nativeSource.height / Math.max(1, workingSource.height);
    roiBoxesNative.push({
      x: Math.floor(entry.meta.roi.x * sx),
      y: Math.floor(entry.meta.roi.y * sy),
      width: Math.ceil(entry.meta.roi.width * sx),
      height: Math.ceil(entry.meta.roi.height * sy),
    });
  }
  const ringNative = computeRing(roiUnionNative, nativeSource.width, nativeSource.height, ringWidthPx);
  const boxMask = evaluationTargetBoxes?.length
    ? boxesToAlpha8(nativeSource.width, nativeSource.height, evaluationTargetBoxes)
    : roiBoxesNative.length
      ? boxesToAlpha8(nativeSource.width, nativeSource.height, roiBoxesNative)
      : roiUnionNative;

  const metrics = {
    roi: measureSubset(nativeSource, nativeResult, i => roiUnionNative[i]! > 0),
    ring: measureSubset(nativeSource, nativeResult, i => ringNative[i]! > 0 && roiUnionNative[i]! === 0),
    outsideBox: measureSubset(nativeSource, nativeResult, i => boxMask[i]! === 0),
  };

  return {
    image: nativeResult,
    result: {
      runKey,
      programTurnIndex: loaded.programTurnIndex,
      competitionsRun, sourcesForcedFromProgram, stalePicksIgnored, protectedScopeEvaluatedLayers,
      atlasMetaPresent: loaded.atlasMeta !== null, atlasMetaMaskReads,
      legacyAtlasMetadataAbsent: loaded.atlasMeta === null, layerTraces: execution.traces,
      taskId: record.taskId,
      sha256,
      width: nativeResult.width,
      height: nativeResult.height,
      capturedResultSha256,
      diffVsCaptured,
      metrics,
      wallMs: Math.round(performance.now() - start),
      forcedRankPicks,
      recolorWorkerCalls,
    },
  };
}

export async function rehearseFrozenSolver(input: {
  readonly captureDir: string;
  readonly worker: GeneralImageWorkerPort;
  readonly dockerImageId: string;
  readonly memory: string;
  readonly ranking: FrozenSolverRankingMode;
  readonly outDir?: string | null;
  readonly tasksFile?: string | null;
  readonly only?: readonly string[] | null;
  readonly signal: AbortSignal;
  readonly hooks?: FrozenSolverReplayHooks;
}): Promise<FrozenReplayReport> {
  const totalStart = performance.now();
  const captureDir = await developmentPath(input.captureDir, false);
  assertDevPath(captureDir);
  const outDir = input.outDir ? await developmentPath(input.outDir, true) : null;
  if (outDir) assertDevPath(outDir);

  const runsDir = join(captureDir, 'runs');
  assertDevPath(runsDir);
  const entries = (await readdir(runsDir)).filter(file => file.endsWith('.json')).sort();
  const onlySet = input.only ? new Set(input.only.map(id => id.toLowerCase())) : null;

  const taskBoxes = new Map<string, readonly EvalBox[]>();
  const resolvedTasksFile = input.tasksFile
    ? resolve(input.tasksFile)
    : entries.some(file => /^C\d{2}-/i.test(file)) ? resolve(CENSUS_DEV_TASK_FILE) : null;
  if (resolvedTasksFile) {
    assertDevPath(resolvedTasksFile);
    const selection = await loadEvalTaskSelection(resolvedTasksFile, ['hard']);
    for (const task of selection.tasks) {
      if (task.evaluationTargetBoxes?.length) taskBoxes.set(task.id, task.evaluationTargetBoxes);
    }
  }

  if (outDir) await mkdir(outDir, { recursive: true, mode: 0o700 });
  const ringWidthPx = input.hooks?.ringWidthPx ?? DEFAULT_MATTE_BAND_PX;
  const cases: FrozenCaseResult[] = [];
  for (const file of entries) {
    input.signal.throwIfAborted();
    const runKey = file.slice(0, -5);
    if (!RUN_KEY_PATTERN.test(runKey)) throw new Error(`Invalid capture receipt name: ${file}`);
    const receiptPath = await regularDevFile(join(runsDir, file));
    const parsed: unknown = JSON.parse(await readFile(receiptPath!, 'utf8'));
    if (!isRecord(parsed) || parsed.schemaVersion !== 1 || typeof parsed.taskId !== 'string') continue;
    const record = parsed as unknown as EvalTaskRunRecord;
    if (onlySet && !onlySet.has(runKey.toLowerCase()) && !onlySet.has(record.taskId.toLowerCase())
      && ![...onlySet].some(prefix => record.taskId.toLowerCase().startsWith(`${prefix}-`))) {
      continue;
    }
    const loaded = await loadCapturedCase(captureDir, runKey, record, ringWidthPx);
    const boxes = taskBoxes.get(record.taskId)
      ?? (record.approvedArea !== 'engine-finds-it' ? record.approvedArea.boxes : undefined);
    const { result, image } = await replayFrozenCase({
      loaded,
      worker: input.worker,
      ranking: input.ranking,
      evaluationTargetBoxes: boxes,
      signal: input.signal,
      hooks: input.hooks,
    });
    if (outDir) {
      const target = join(outDir, `${runKey}.png`);
      assertDevPath(target);
      await writePngRgba(target, image);
    }
    cases.push(result);
  }

  const legacyAtlasMetadataAbsent = cases.some(item => item.legacyAtlasMetadataAbsent);
  const legacyAtlasMetadataFlag = legacyAtlasMetadataAbsent ? 'legacy: atlas metadata absent' as const : null;
  const report: FrozenReplayReport = {
    captureDir,
    dockerImageId: input.dockerImageId,
    memory: input.memory,
    ranking: input.ranking,
    modeBanner: `Frozen replay: ${input.ranking}${legacyAtlasMetadataFlag ? `; ${legacyAtlasMetadataFlag}` : ''}`,
    legacyAtlasMetadataAbsent, legacyAtlasMetadataFlag,
    protectedScopeEvaluatedLayers: cases.reduce((sum, item) => sum + item.protectedScopeEvaluatedLayers, 0),
    competitionsRun: cases.reduce((sum, item) => sum + item.competitionsRun, 0),
    sourcesForcedFromProgram: cases.reduce((sum, item) => sum + item.sourcesForcedFromProgram, 0),
    stalePicksIgnored: cases.reduce((sum, item) => sum + item.stalePicksIgnored, 0),
    wallMs: Math.round(performance.now() - totalStart),
    judgeCalls: 0,
    modelCalls: 0,
    paidCalls: 0,
    cases,
  };
  if (outDir) {
    const reportPath = join(outDir, 'report.json');
    assertDevPath(reportPath);
    await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
  }
  return report;
}

export function frozenReplayDigestSummary(report: FrozenReplayReport): string {
  const hash = createHash('sha256');
  for (const item of report.cases) {
    hash.update(`${item.runKey}:${item.sha256}\n`);
  }
  return hash.digest('hex');
}

async function main() {
  const options = parseFrozenSolverArgs(process.argv.slice(2));
  const stop = new AbortController();
  const abort = () => stop.abort(new Error('Interrupted.'));
  process.once('SIGINT', abort);
  process.once('SIGTERM', abort);
  let dockerImageId = options.dockerImage;
  if (!dockerImageId.startsWith('sha256:')) {
    const { stdout } = await execFileAsync('docker', ['--context', options.dockerContext, 'image', 'inspect', options.dockerImage, '--format', '{{.Id}}']);
    dockerImageId = stdout.trim();
  }
  const backend = startOfflineRunner(dockerImageId, options.dockerContext, options.memory);
  try {
    const worker = offlineWorker(backend.runner);
    const report = await rehearseFrozenSolver({
      captureDir: options.captureDir,
      worker,
      dockerImageId,
      memory: options.memory,
      ranking: options.ranking,
      outDir: options.outDir,
      tasksFile: options.tasksFile,
      only: options.only,
      signal: stop.signal,
    });
    backend.assertHealthy();
    process.stdout.write(
      `[frozen-solver] ${report.modeBanner}. Replayed ${report.cases.length} case(s) at ${report.memory} in ${report.wallMs} ms (digest=${frozenReplayDigestSummary(report)}).\n`,
    );
    for (const item of report.cases) {
      process.stdout.write(
        `  ${item.runKey} sha256=${item.sha256.slice(0, 16)} roiΔ=${item.metrics.roi.changedGt0} ringΔ=${item.metrics.ring.changedGt0} outΔ=${item.metrics.outsideBox.changedGt0} recolor-worker=${item.recolorWorkerCalls} (${item.wallMs} ms)\n`,
      );
    }
  } finally {
    process.off('SIGINT', abort);
    process.off('SIGTERM', abort);
    await backend.close();
  }
}

if (isEntryModule(import.meta.url)) {
  await main();
}
