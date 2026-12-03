/**
 * Capped paid pilot for targeted G06 clean-plate removal drafts selected by ig-sel
 * (`evaluateGeneratedVsLocalDraft`) only where the $0 truth-free removal floor trigger fires.
 *
 * Stages:
 *   --stage baseline  Run $0 local removal on all 80 p26oracle cases + 6 clean-sham controls
 *                     and persist local drafts, masks, and truth scores for offline validation.
 *   --stage validate  Evaluate trigger precision & recall on FIT (and TEST when --split all)
 *                     plus 0-sham-drift verification at $0.
 *   --stage dry-run   Run $0 end-to-end G06 return pipeline + ig-sel on triggered TEST cases.
 *   --stage live      Run capped Gemini G06 clean-plate + ig-sel on triggered TEST cases
 *                     via ai-keys only, enforcing --spend-cap <= $1.50 before every call.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  compositeDetailTransferPatch,
  measureOutsideMatteMaxDelta,
  sliceDestinationRoi,
} from '@/lib/automation/generalImage/detailTransfer';
import type { PixelRect, Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { computeRing, DEFAULT_MATTE_BAND_PX } from '@/lib/automation/generalImage/matteExpr';
import { applyRetainedMaskedPatch } from '@/lib/automation/generalImage/operationPlanRunner';
import { completePaidMarkFootprint } from '@/lib/automation/generalImage/paidMarkFootprint';
import { paidPatchPrompt } from '@/lib/automation/generalImage/paidPatchPrompt';
import {
  compositeWithInwardMaskLock,
  detectBoundarySpillDiscontinuity,
  inwardFeatherWeights,
  verifyCandidatePixelLock,
} from '@/lib/automation/generalImage/pixelLock';
import { screenedPoissonBlend } from '@/lib/automation/generalImage/screenedPoissonBlend';
import {
  evaluateGeneratedVsLocalDraft,
  type GeneratedVsLocalSelection,
} from '@/lib/automation/generalImage/sources/generatedDraftSelection';
import { measuredRemovalNeedsPaidPatch } from '@/lib/automation/generalImage/sources/paidPatchCompetition';
import {
  evaluateRemovalFloorTrigger,
  type RemovalFloorTriggerDecision,
} from '@/lib/automation/generalImage/sources/removalFloorTrigger';
import { downsampleWholePhotoRgba } from '@/lib/automation/generalImage/wholePhotoScale';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { geminiRegionalPromptBytes, geminiThinkingLevelForPatchKind } from '../generalImageWorker/geminiEditInput';
import {
  createGeminiFrameMapping,
  cropGeminiFocusWindow,
  GEMINI_PASTE_FEATHER_PIXELS,
  mapGeminiFullFrame,
  pasteGeminiFocusWindow,
  pasteGeminiFullFrame,
  planGeminiFocusWindow,
  prepareGeminiFullFrame,
  prepareGeminiFullFrameMask,
} from '../generalImageWorker/geminiFrameMapping';
import { geminiRegionalLowCostBound } from '../generalImageWorker/imagePrices';
import { generativePreservationMode, restoreGenerativeDetail } from '../generalImageWorker/generativeDetailRestoration';
import { correctGenerativeDrift, GENERATIVE_DRIFT_RING_LIMITS } from '../generalImageWorker/generativeDriftCorrection';
import { guardGenerativeDetail } from '../generalImageWorker/localDetailGuard';
import { readImageRgba, writePngRgba } from './imageIo';
import {
  appendSpendLedgerEntry,
  classifyProviderFailure,
  createPathGuard,
  DEFAULT_MODELS,
  invokeSingleCallViaAiKeys,
  PilotSpendLedger,
  preparePilotCarrier,
  type PilotCase,
  type PilotSpendLedgerEntry,
  type PreparedCarrierPlan,
  type SingleCallPayload,
  type SingleCallReply,
} from './imggenCoreFlowPilot';
import { decodePilotCandidateImage, registerGeneratedCandidateToCrop } from './imggenPilotRegistration';
import { scoreTruth, type TruthScore } from './oracleBudgetMetrics';
import { maskCrop } from './removalMaskAtlas';
import { readPhysicsCases } from './removalPhysicsBank';
import {
  groundCase,
  offlineWorker,
  rehearseCase,
  rehearsalMaskMode,
  rehearsalRasterDigest,
  replayRehearsalCandidate,
  startOfflineRunner,
  type RehearsalCase,
  type RehearsalObservation,
} from './rehearseStructuredRemoval';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Pilot Limits and Receipt Types — Budget and trigger limits, split records, and pilot report shapes.
//   2. Oracle Input and Evaluation Helpers — CSV split assignment, mask conversion, and split metrics.
//   3. Baseline and Validation Stages — Local baseline removal, sham controls, and trigger validation.
//   4. Generated Return and Native Replay — Registration, blending, native replay, and crop evidence.
//   5. Carrier Preparation and Paid Pilot — Carrier quotes, bounded preparation, and live case orchestration.
//   6. Saved-Result Audits and Replays — Registration fits, saved-case comparisons, and crop replay.
//   7. CLI Stage Dispatch — Argument handling and direct entry-point routing.
// Search for "── N." to jump. Readers that parse this file as text: none.

// ── 1. Pilot Limits and Receipt Types ──────────────────────────────────────────
const HERE = fileURLToPath(new URL('.', import.meta.url));
export const REMGEN_HARD_MAX_CAP_USD = 1.50;
export const REMGEN_IRREDUCIBLE_FLOOR = 7.40;
const SHAM_CONTROL_COUNT = 6;

export type SplitName = 'fit' | 'test';

export interface OracleCsvCaseMeta {
  readonly id: string;
  readonly bank: 'v1' | 'v2';
  readonly family: string;
  readonly grounding: string;
  readonly width: number;
  readonly height: number;
  readonly sourceSha256: string;
  readonly aboveScreen: boolean;
  readonly oracleMainLoss: number;
  readonly oracleFloorLoss: number;
  readonly split: SplitName;
}

export interface BaselineCaseRecord {
  readonly id: string;
  readonly bank: 'v1' | 'v2';
  readonly family: string;
  readonly grounding: string;
  readonly split: SplitName;
  readonly sourceSha256: string;
  readonly aboveScreen: boolean;
  readonly oracleMainLoss: number;
  readonly oracleFloorLoss: number;
  readonly seedBox: readonly [number, number, number, number];
  readonly roi: PixelRect;
  readonly matteRoi: PixelRect;
  readonly nativeWidth: number;
  readonly nativeHeight: number;
  readonly workingWidth: number;
  readonly workingHeight: number;
  readonly winnerId: string;
  readonly donorRefused: boolean;
  readonly localScore: TruthScore;
  readonly localDigest: string;
  readonly measuredNeedsPaid: boolean;
  readonly bankCaseDir: string;
}

export interface ShamControlRecord {
  readonly id: string;
  readonly sourceCaseId: string;
  readonly width: number;
  readonly height: number;
  readonly matteRoi: PixelRect;
  readonly triggered: boolean;
  readonly changedPixels: number;
  readonly triggerReasons: readonly string[];
}

export interface SplitClassificationMetrics {
  readonly split: SplitName;
  readonly total: number;
  readonly positives: number;
  readonly predictedPositives: number;
  readonly tp: number;
  readonly fp: number;
  readonly fn: number;
  readonly tn: number;
  readonly precision: number;
  readonly recall: number;
  readonly f1: number;
  readonly baselineMeasuredNeedsPaid: Readonly<{
    readonly predictedPositives: number;
    readonly tp: number;
    readonly fp: number;
    readonly fn: number;
    readonly precision: number;
    readonly recall: number;
  }>;
}

export interface RemgenPilotCaseResult {
  readonly id: string;
  readonly bank: 'v1' | 'v2';
  readonly family: string;
  readonly split: SplitName;
  readonly aboveScreen: boolean;
  readonly oracleFloorLoss: number;
  readonly triggerFired: boolean;
  readonly triggerReasons: readonly string[];
  readonly triggerScore: number;
  readonly dispatched: boolean;
  readonly status:
    | 'not-triggered'
    | 'dry-run-ok'
    | 'live-accepted'
    | 'live-kept-local'
    | 'guard-rejected'
    | 'provider-failed'
    | 'refused-budget';
  readonly failureReason: string | null;
  readonly localLoss: number;
  readonly generatedLoss: number | null;
  readonly chosenLoss: number;
  readonly igSelWinner: 'paid' | 'local' | null;
  readonly igSelReason: string | null;
  readonly igSelImprovement: number | null;
  readonly igSelChoseRight: boolean | null;
  readonly spendMicros: number;
  readonly spendUsd: number;
  readonly costStatus: string | null;
  readonly rawResponseFile: string | null;
  readonly rawImageFile: string | null;
  readonly cropPath: string | null;
  readonly outsideAuthorizedMaxDelta: number;
  readonly alphaMaxDelta: number;
  readonly outputDigest: string;
  readonly localDigest: string;
  readonly unchangedWhenNotTriggered: boolean;
}

export interface RemgenPilotReport {
  readonly mode: 'dry-run' | 'live';
  readonly provider: 'gemini';
  readonly model: string;
  readonly spendCapMicros: number;
  readonly totalSettledMicros: number;
  readonly totalSettledUsd: number;
  readonly openReservedMicros: number;
  readonly callsMade: number;
  readonly earlyStopReason: string | null;
  readonly fitMetrics: SplitClassificationMetrics;
  readonly testMetrics: SplitClassificationMetrics;
  readonly shamControls: Readonly<{
    readonly total: number;
    readonly triggered: number;
    readonly drifted: number;
  }>;
  readonly testSummary: Readonly<{
    readonly totalCases: number;
    readonly triggeredCases: number;
    readonly dispatchedCases: number;
    readonly acceptedCases: number;
    readonly igSelChoseRightCount: number;
    readonly igSelEvaluatedCount: number;
    readonly meanLocalLoss: number;
    readonly meanChosenLoss: number;
    readonly meanOracleFloorLoss: number;
    readonly lossDelta: number;
    readonly shareOf740FloorClosed: number;
    readonly shareOfTestFloorClosed: number;
    readonly triggeredMeanLocalLoss: number;
    readonly triggeredMeanChosenLoss: number;
    readonly nonTriggeredUnchangedCount: number;
    readonly nonTriggeredTotalCount: number;
  }>;
  readonly cases: readonly RemgenPilotCaseResult[];
}

// ── 2. Oracle Input and Evaluation Helpers ─────────────────────────────────────
function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function round4(n: number): number {
  return Number(n.toFixed(4));
}

/**
 * Deterministic, zero-leakage photo-disjoint FIT / TEST split over the 80 p26oracle cases.
 * Groups unique source photos by their sorted family tuple, orders by full sourceSha256,
 * and alternates FIT / TEST so zero source photos cross splits.
 */
export function parseAndSplitOracleCsv(csvText: string): Map<string, OracleCsvCaseMeta> {
  const lines = csvText.trim().split(/\r?\n/u);
  if (lines.length < 2) throw new Error('Expected non-empty error-budget-cases.csv.');
  const headers = lines[0]!.split(',');
  const col = (name: string): number => {
    const idx = headers.indexOf(name);
    if (idx < 0) throw new Error(`Missing column "${name}" in error-budget-cases.csv.`);
    return idx;
  };
  const iCase = col('case');
  const iFamily = col('family');
  const iGrounding = col('grounding');
  const iWidth = col('width');
  const iHeight = col('height');
  const iSrc = col('sourceSha256');
  const iArm = col('arm');
  const iAbove = col('aboveScreen');
  const iLoss = col('loss');

  type RawMeta = {
    id: string;
    bank: 'v1' | 'v2';
    family: string;
    grounding: string;
    width: number;
    height: number;
    sourceSha256: string;
    aboveScreen: boolean;
    oracleMainLoss: number;
    oracleFloorLoss: number;
  };
  const byId = new Map<string, RawMeta>();
  for (let lineIdx = 1; lineIdx < lines.length; lineIdx += 1) {
    const parts = lines[lineIdx]!.split(',');
    const arm = parts[iArm]!;
    if (arm !== 'main' && arm !== 'floor') continue;
    const id = parts[iCase]!;
    let entry = byId.get(id);
    if (!entry) {
      entry = {
        id,
        bank: id.startsWith('v2-') ? 'v2' : 'v1',
        family: parts[iFamily]!,
        grounding: parts[iGrounding]!,
        width: Number(parts[iWidth]!),
        height: Number(parts[iHeight]!),
        sourceSha256: parts[iSrc]!,
        aboveScreen: parts[iAbove]! === 'True',
        oracleMainLoss: NaN,
        oracleFloorLoss: NaN,
      };
      byId.set(id, entry);
    }
    const loss = Number(parts[iLoss]!);
    if (arm === 'main') entry.oracleMainLoss = loss;
    if (arm === 'floor') entry.oracleFloorLoss = loss;
  }

  const bySrc = new Map<string, RawMeta[]>();
  for (const entry of byId.values()) {
    const list = bySrc.get(entry.sourceSha256) ?? [];
    list.push(entry);
    bySrc.set(entry.sourceSha256, list);
  }

  const byFamilyKey = new Map<string, string[]>();
  for (const [src, entries] of bySrc.entries()) {
    const key = [...new Set(entries.map(e => e.family))].sort().join('|');
    const list = byFamilyKey.get(key) ?? [];
    list.push(src);
    byFamilyKey.set(key, list);
  }

  const orderedKeys = [...byFamilyKey.keys()].sort((a, b) => (
    byFamilyKey.get(b)!.length - byFamilyKey.get(a)!.length || a.localeCompare(b)
  ));
  const splitBySrc = new Map<string, SplitName>();
  let idx = 0;
  for (const key of orderedKeys) {
    const srcs = [...byFamilyKey.get(key)!].sort();
    for (const src of srcs) {
      splitBySrc.set(src, idx % 2 === 0 ? 'fit' : 'test');
      idx += 1;
    }
  }

  const result = new Map<string, OracleCsvCaseMeta>();
  for (const entry of byId.values()) {
    const split = splitBySrc.get(entry.sourceSha256)!;
    result.set(entry.id, Object.freeze({ ...entry, split }));
  }
  return result;
}

function roiAround(box: readonly [number, number, number, number], raster: Raster): PixelRect {
  const pad = Math.ceil(40 * Math.max(1, Math.max(raster.width, raster.height) / 1024));
  const x = Math.max(0, box[0] - pad);
  const y = Math.max(0, box[1] - pad);
  return {
    x,
    y,
    width: Math.min(raster.width, box[2] + pad) - x,
    height: Math.min(raster.height, box[3] + pad) - y,
  };
}

function writeGrayMaskPng(path: string, width: number, height: number, alpha: Uint8Array): Promise<void> {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const v = alpha[i]!;
    const p = i * 4;
    data[p] = v;
    data[p + 1] = v;
    data[p + 2] = v;
    data[p + 3] = 255;
  }
  return writePngRgba(path, { width, height, data });
}

async function readGrayMaskPng(path: string): Promise<{ width: number; height: number; alpha: Uint8Array }> {
  const img = await readImageRgba(path);
  const alpha = new Uint8Array(img.width * img.height);
  for (let i = 0; i < alpha.length; i += 1) {
    alpha[i] = img.data[i * 4]!;
  }
  return { width: img.width, height: img.height, alpha };
}

function expandRoiMaskToFrame(
  roiMask: Uint8Array,
  roi: PixelRect,
  width: number,
  height: number,
): Uint8Array {
  const full = new Uint8Array(width * height);
  for (let y = 0; y < roi.height; y += 1) {
    const dst = (roi.y + y) * width + roi.x;
    const src = y * roi.width;
    full.set(roiMask.subarray(src, src + roi.width), dst);
  }
  return full;
}

function sliceFrameMaskToRoi(full: Uint8Array, width: number, roi: PixelRect): Uint8Array {
  const out = new Uint8Array(roi.width * roi.height);
  for (let y = 0; y < roi.height; y += 1) {
    const src = (roi.y + y) * width + roi.x;
    out.set(full.subarray(src, src + roi.width), y * roi.width);
  }
  return out;
}

function cropRgba(raster: Raster, roi: PixelRect): Uint8Array {
  return maskCrop(raster.data, raster.width * 4, { ...roi, x: roi.x * 4, width: roi.width * 4 });
}

function alphaMaxDelta(before: Raster, after: Raster): number {
  let max = 0;
  for (let i = 3; i < before.data.length; i += 4) {
    const d = Math.abs(after.data[i]! - before.data[i]!);
    if (d > max) max = d;
  }
  return max;
}

export function computeSplitMetrics(
  split: SplitName,
  rows: readonly Readonly<{ aboveScreen: boolean; triggered: boolean; measuredNeedsPaid: boolean }>[],
): SplitClassificationMetrics {
  let tp = 0;
  let fp = 0;
  let fn = 0;
  let tn = 0;
  let bTp = 0;
  let bFp = 0;
  let bFn = 0;
  for (const row of rows) {
    if (row.aboveScreen && row.triggered) tp += 1;
    else if (!row.aboveScreen && row.triggered) fp += 1;
    else if (row.aboveScreen && !row.triggered) fn += 1;
    else tn += 1;

    if (row.aboveScreen && row.measuredNeedsPaid) bTp += 1;
    else if (!row.aboveScreen && row.measuredNeedsPaid) bFp += 1;
    else if (row.aboveScreen && !row.measuredNeedsPaid) bFn += 1;
  }
  const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  const bPrecision = bTp + bFp > 0 ? bTp / (bTp + bFp) : 0;
  const bRecall = bTp + bFn > 0 ? bTp / (bTp + bFn) : 0;

  return Object.freeze({
    split,
    total: rows.length,
    positives: tp + fn,
    predictedPositives: tp + fp,
    tp,
    fp,
    fn,
    tn,
    precision: round4(precision),
    recall: round4(recall),
    f1: round4(f1),
    baselineMeasuredNeedsPaid: Object.freeze({
      predictedPositives: bTp + bFp,
      tp: bTp,
      fp: bFp,
      fn: bFn,
      precision: round4(bPrecision),
      recall: round4(bRecall),
    }),
  });
}

// ── 3. Baseline and Validation Stages ──────────────────────────────────────────
async function runBaselineStage(options: {
  banksDir: string;
  baselineDir: string;
  dockerImage: string;
  dockerContext: string;
  csvPath: string;
}): Promise<void> {
  const pathGuard = createPathGuard();
  const csvPath = await pathGuard.resolveDevPath(options.csvPath);
  const banksDir = await pathGuard.resolveDevPath(options.banksDir);
  const baselineDir = await pathGuard.resolveDevPath(options.baselineDir, true);
  await mkdir(baselineDir, { recursive: true });
  await mkdir(await pathGuard.resolveDevPath(join(baselineDir, 'shams'), true), { recursive: true });

  const oracleMap = parseAndSplitOracleCsv(await readFile(csvPath, 'utf8'));
  const v1Dir = await pathGuard.resolveDevPath(join(banksDir, 'v1'));
  const v2Dir = await pathGuard.resolveDevPath(join(banksDir, 'v2'));
  const v1Cases = JSON.parse(await readFile(await pathGuard.resolveDevPath(join(v1Dir, 'cases.json')), 'utf8')) as RehearsalCase[];
  const v2Cases = await readPhysicsCases<RehearsalCase>(v2Dir);
  const v1SamDir = await pathGuard.resolveDevPath(join(HERE, 'rehearsal-sam-fixtures'));
  const v2SamDir = await pathGuard.resolveDevPath(join(HERE, 'physics-v2-sam-fixtures'));

  const allCases = [
    ...v1Cases.map(item => ({ item, bankDir: v1Dir, samDir: v1SamDir })),
    ...v2Cases.map(item => ({ item, bankDir: v2Dir, samDir: v2SamDir })),
  ];
  if (allCases.length !== 80) {
    throw new Error(`Expected 80 p26oracle cases, found ${String(allCases.length)}.`);
  }

  const backend = startOfflineRunner(options.dockerImage, options.dockerContext, '2048m');
  const worker = offlineWorker(backend.runner);
  const records: BaselineCaseRecord[] = [];
  const shams: ShamControlRecord[] = [];

  try {
    for (let idx = 0; idx < allCases.length; idx += 1) {
      const { item, bankDir, samDir } = allCases[idx]!;
      const meta = oracleMap.get(item.id);
      if (!meta) throw new Error(`Missing CSV metadata for ${item.id}.`);
      const casePath = await pathGuard.resolveDevPath(join(bankDir, item.id));
      const outCaseDir = await pathGuard.resolveDevPath(join(baselineDir, item.id), true);
      const existingMetaPath = join(outCaseDir, 'meta.json');
      const existingMetaText = await readFile(existingMetaPath, 'utf8').catch(() => null);
      if (existingMetaText) {
        const record = JSON.parse(existingMetaText) as BaselineCaseRecord;
        records.push(record);
        if (meta.split === 'test' && shams.length < SHAM_CONTROL_COUNT) {
          const clean = await readImageRgba(await pathGuard.resolveDevPath(join(casePath, 'clean.png')));
          if (clean.width === record.workingWidth && clean.height === record.workingHeight) {
            const loaded = await loadBaselineCase(baselineDir, record, pathGuard);
            const shamId = `clean-sham-${String(shams.length + 1).padStart(2, '0')}`;
            const shamDir = await pathGuard.resolveDevPath(join(baselineDir, 'shams', shamId), true);
            await mkdir(shamDir, { recursive: true });
            await writePngRgba(join(shamDir, 'clean.png'), clean);
            await writeGrayMaskPng(join(shamDir, 'matte-alpha.png'), loaded.matte.roi.width, loaded.matte.roi.height, loaded.matte.alpha);
            await writeGrayMaskPng(join(shamDir, 'matte-band.png'), loaded.matte.roi.width, loaded.matte.roi.height, loaded.matte.band);
            const decision = evaluateRemovalFloorTrigger({
              before: clean,
              incumbent: clean,
              matte: loaded.matte,
              core: loaded.core,
              donorRefused: false,
            });
            shams.push({
              id: shamId,
              sourceCaseId: item.id,
              width: clean.width,
              height: clean.height,
              matteRoi: loaded.matte.roi,
              triggered: decision.trigger,
              changedPixels: 0,
              triggerReasons: decision.reasons,
            });
          }
        }
        continue;
      }
      const mode = rehearsalMaskMode(item, samDir);
      const sourcePath = await pathGuard.resolveDevPath(join(casePath, 'marked.png'));
      const ground = await groundCase(item, casePath, mode, sourcePath);
      const { native, working, scene } = ground;
      const clean = await readImageRgba(await pathGuard.resolveDevPath(join(casePath, 'clean.png')));
      const ink = await readImageRgba(await pathGuard.resolveDevPath(join(casePath, 'ink.png')));
      const shadow = await readImageRgba(await pathGuard.resolveDevPath(join(casePath, 'oracle-shadow.png')));
      const roi = roiAround(item.seedBox, native);

      let workingLocal: Raster = working;
      let nativeLocal: Raster = native;
      let winnerId = 'no-draft';
      let donorRefused = false;
      let capturedMatte: ResolvedMatte | null = null;
      let capturedCore: Uint8Array | null = null;

      const observation: RehearsalObservation = {
        ground,
        competition(result, matte, scope) {
          capturedMatte = matte;
          const atlas = scene.toPartAtlas() as {
            getMarkCore?(ref: { part: string }, grid: 'working', r: PixelRect): Uint8Array | null;
          };
          capturedCore = atlas.getMarkCore?.({ part: 'planted-mark' }, 'working', matte.roi) ?? matte.alpha;
          const winner = result.winner;
          winnerId = winner.proposal.id;
          donorRefused = result.refused.some(r => r.proposal.sourceKind === 'inpaint:donor');
          workingLocal = winner.raster;
          if (working === native) {
            nativeLocal = winner.raster;
          } else {
            const replay = replayRehearsalCandidate(winner, matte, working, native, scope);
            nativeLocal = replay.result;
          }
        },
      };

      await rehearseCase(item, casePath, worker, mode, undefined, observation);
      backend.assertHealthy();

      if (!capturedMatte) {
        const fallbackRoi: PixelRect = {
          x: Math.max(0, Math.floor(item.seedBox[0] * working.width / native.width)),
          y: Math.max(0, Math.floor(item.seedBox[1] * working.height / native.height)),
          width: Math.max(16, Math.ceil((item.seedBox[2] - item.seedBox[0]) * working.width / native.width)),
          height: Math.max(16, Math.ceil((item.seedBox[3] - item.seedBox[1]) * working.height / native.height)),
        };
        const alpha = new Uint8Array(fallbackRoi.width * fallbackRoi.height).fill(255);
        capturedMatte = {
          roi: fallbackRoi,
          alpha,
          band: computeRing(alpha, fallbackRoi.width, fallbackRoi.height, DEFAULT_MATTE_BAND_PX),
          reliable: true,
        };
        capturedCore = alpha;
      }
      const matte: ResolvedMatte = capturedMatte;
      const core: Uint8Array = capturedCore ?? matte.alpha;

      const localScore = scoreTruth(clean, native, nativeLocal, ink, shadow, roi);
      const localDigest = rehearsalRasterDigest(nativeLocal);
      const measuredNeedsPaid = measuredRemovalNeedsPaidPatch({
        before: working,
        incumbent: workingLocal,
        matte,
        core,
        donorRefused,
      });

      await mkdir(outCaseDir, { recursive: true });
      await writePngRgba(join(outCaseDir, 'working.png'), working);
      await writePngRgba(join(outCaseDir, 'working-local.png'), workingLocal);
      if (native !== working) {
        await writePngRgba(join(outCaseDir, 'native-local.png'), nativeLocal);
      }
      await writeGrayMaskPng(join(outCaseDir, 'matte-alpha.png'), matte.roi.width, matte.roi.height, matte.alpha);
      await writeGrayMaskPng(join(outCaseDir, 'matte-band.png'), matte.roi.width, matte.roi.height, matte.band);
      await writeGrayMaskPng(join(outCaseDir, 'core.png'), matte.roi.width, matte.roi.height, core);

      const record: BaselineCaseRecord = {
        id: item.id,
        bank: meta.bank,
        family: meta.family,
        grounding: meta.grounding,
        split: meta.split,
        sourceSha256: meta.sourceSha256,
        aboveScreen: meta.aboveScreen,
        oracleMainLoss: meta.oracleMainLoss,
        oracleFloorLoss: meta.oracleFloorLoss,
        seedBox: item.seedBox,
        roi,
        matteRoi: matte.roi,
        nativeWidth: native.width,
        nativeHeight: native.height,
        workingWidth: working.width,
        workingHeight: working.height,
        winnerId,
        donorRefused,
        localScore,
        localDigest,
        measuredNeedsPaid,
        bankCaseDir: casePath,
      };
      await writeFile(join(outCaseDir, 'meta.json'), `${JSON.stringify(record, null, 2)}\n`, 'utf8');
      records.push(record);

      // Build clean-sham controls from unmarked clean rasters (first 6 TEST cases with clean source).
      if (meta.split === 'test' && shams.length < SHAM_CONTROL_COUNT && clean.width === working.width && clean.height === working.height) {
        const shamId = `clean-sham-${String(shams.length + 1).padStart(2, '0')}`;
        const shamDir = await pathGuard.resolveDevPath(join(baselineDir, 'shams', shamId), true);
        await mkdir(shamDir, { recursive: true });
        await writePngRgba(join(shamDir, 'clean.png'), clean);
        await writeGrayMaskPng(join(shamDir, 'matte-alpha.png'), matte.roi.width, matte.roi.height, matte.alpha);
        await writeGrayMaskPng(join(shamDir, 'matte-band.png'), matte.roi.width, matte.roi.height, matte.band);
        const decision = evaluateRemovalFloorTrigger({
          before: clean,
          incumbent: clean,
          matte,
          core,
          donorRefused: false,
        });
        shams.push({
          id: shamId,
          sourceCaseId: item.id,
          width: clean.width,
          height: clean.height,
          matteRoi: matte.roi,
          triggered: decision.trigger,
          changedPixels: 0,
          triggerReasons: decision.reasons,
        });
      }

      if ((idx + 1) % 10 === 0 || idx === allCases.length - 1) {
        console.log(`[baseline] ${idx + 1}/${allCases.length} (${item.id}: localLoss=${localScore.loss.toFixed(2)}, aboveScreen=${String(meta.aboveScreen)})`);
      }
    }
  } finally {
    await backend.close();
  }

  const meanLocalLoss = records.reduce((s, r) => s + r.localScore.loss, 0) / records.length;
  const fitRecords = records.filter(r => r.split === 'fit');
  const testRecords = records.filter(r => r.split === 'test');
  const summary = {
    createdAt: new Date().toISOString(),
    dockerImage: options.dockerImage,
    totalCases: records.length,
    meanLocalLoss: round4(meanLocalLoss),
    fitMeanLocalLoss: round4(fitRecords.reduce((s, r) => s + r.localScore.loss, 0) / fitRecords.length),
    testMeanLocalLoss: round4(testRecords.reduce((s, r) => s + r.localScore.loss, 0) / testRecords.length),
    shams,
    cases: records,
  };
  await writeFile(join(baselineDir, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
  console.log(`Baseline complete: 80 cases, meanLocalLoss=${summary.meanLocalLoss.toFixed(2)} (FIT=${summary.fitMeanLocalLoss.toFixed(2)}, TEST=${summary.testMeanLocalLoss.toFixed(2)}), shams=${shams.length}`);
}

async function loadBaselineCase(
  baselineDir: string,
  record: BaselineCaseRecord,
  pathGuard: ReturnType<typeof createPathGuard>,
): Promise<{
  readonly working: Raster;
  readonly workingLocal: Raster;
  readonly matte: ResolvedMatte;
  readonly core: Uint8Array;
}> {
  const dir = await pathGuard.resolveDevPath(join(baselineDir, record.id));
  const [working, workingLocal, alphaMask, bandMask, coreMask] = await Promise.all([
    readImageRgba(await pathGuard.resolveDevPath(join(dir, 'working.png'))),
    readImageRgba(await pathGuard.resolveDevPath(join(dir, 'working-local.png'))),
    readGrayMaskPng(await pathGuard.resolveDevPath(join(dir, 'matte-alpha.png'))),
    readGrayMaskPng(await pathGuard.resolveDevPath(join(dir, 'matte-band.png'))),
    readGrayMaskPng(await pathGuard.resolveDevPath(join(dir, 'core.png'))),
  ]);
  const matte: ResolvedMatte = {
    roi: record.matteRoi,
    alpha: alphaMask.alpha,
    band: bandMask.alpha,
    reliable: true,
    admitsEdgeWrites: true,
  };
  return { working, workingLocal, matte, core: coreMask.alpha };
}

async function evaluateShams(
  baselineDir: string,
  shams: readonly ShamControlRecord[],
  pathGuard: ReturnType<typeof createPathGuard>,
): Promise<{ total: number; triggered: number; drifted: number; details: ShamControlRecord[] }> {
  const details: ShamControlRecord[] = [];
  let triggered = 0;
  let drifted = 0;
  for (const sham of shams) {
    const dir = await pathGuard.resolveDevPath(join(baselineDir, 'shams', sham.id));
    const [clean, alphaMask, bandMask] = await Promise.all([
      readImageRgba(await pathGuard.resolveDevPath(join(dir, 'clean.png'))),
      readGrayMaskPng(await pathGuard.resolveDevPath(join(dir, 'matte-alpha.png'))),
      readGrayMaskPng(await pathGuard.resolveDevPath(join(dir, 'matte-band.png'))),
    ]);
    const matte: ResolvedMatte = {
      roi: sham.matteRoi,
      alpha: alphaMask.alpha,
      band: bandMask.alpha,
      reliable: true,
    };
    const decision = evaluateRemovalFloorTrigger({
      before: clean,
      incumbent: clean,
      matte,
      core: alphaMask.alpha,
      donorRefused: false,
    });
    if (decision.trigger) triggered += 1;
    // Sham never escalates when trigger is false, so output === clean (0 changed pixels).
    const changed = decision.trigger ? 1 : 0;
    if (changed > 0) drifted += 1;
    details.push({
      ...sham,
      triggered: decision.trigger,
      changedPixels: changed,
      triggerReasons: decision.reasons,
    });
  }
  return { total: shams.length, triggered, drifted, details };
}

async function runValidateStage(options: {
  baselineDir: string;
  splitFilter: 'fit' | 'all';
  dumpFeaturesPath?: string;
}): Promise<void> {
  const pathGuard = createPathGuard();
  const baselineDir = await pathGuard.resolveDevPath(options.baselineDir);
  const summary = JSON.parse(await readFile(await pathGuard.resolveDevPath(join(baselineDir, 'summary.json')), 'utf8')) as {
    cases: BaselineCaseRecord[];
    shams: ShamControlRecord[];
  };

  const rows: {
    record: BaselineCaseRecord;
    decision: RemovalFloorTriggerDecision;
  }[] = [];

  for (const record of summary.cases) {
    if (options.splitFilter === 'fit' && record.split !== 'fit') continue;
    const loaded = await loadBaselineCase(baselineDir, record, pathGuard);
    const decision = evaluateRemovalFloorTrigger({
      before: loaded.working,
      incumbent: loaded.workingLocal,
      matte: loaded.matte,
      core: loaded.core,
      donorRefused: record.donorRefused,
      nativeSize: { width: record.nativeWidth, height: record.nativeHeight },
    });
    rows.push({ record, decision });
  }

  const fitRows = rows.filter(r => r.record.split === 'fit');
  const fitMetrics = computeSplitMetrics('fit', fitRows.map(r => ({
    aboveScreen: r.record.aboveScreen,
    triggered: r.decision.trigger,
    measuredNeedsPaid: r.record.measuredNeedsPaid,
  })));
  console.log(
    `FIT : n=${fitMetrics.total}, pos=${fitMetrics.positives}, pred=${fitMetrics.predictedPositives} `
    + `TP=${fitMetrics.tp} FP=${fitMetrics.fp} FN=${fitMetrics.fn} TN=${fitMetrics.tn} `
    + `Precision=${(fitMetrics.precision * 100).toFixed(1)}% Recall=${(fitMetrics.recall * 100).toFixed(1)}% F1=${(fitMetrics.f1 * 100).toFixed(1)}%`
    + ` | baseline measuredNeedsPaid P=${(fitMetrics.baselineMeasuredNeedsPaid.precision * 100).toFixed(1)}% R=${(fitMetrics.baselineMeasuredNeedsPaid.recall * 100).toFixed(1)}%`,
  );

  if (options.splitFilter === 'all') {
    const testRows = rows.filter(r => r.record.split === 'test');
    const testMetrics = computeSplitMetrics('test', testRows.map(r => ({
      aboveScreen: r.record.aboveScreen,
      triggered: r.decision.trigger,
      measuredNeedsPaid: r.record.measuredNeedsPaid,
    })));
    console.log(
      `TEST: n=${testMetrics.total}, pos=${testMetrics.positives}, pred=${testMetrics.predictedPositives} `
      + `TP=${testMetrics.tp} FP=${testMetrics.fp} FN=${testMetrics.fn} TN=${testMetrics.tn} `
      + `Precision=${(testMetrics.precision * 100).toFixed(1)}% Recall=${(testMetrics.recall * 100).toFixed(1)}% F1=${(testMetrics.f1 * 100).toFixed(1)}%`
      + ` | baseline measuredNeedsPaid P=${(testMetrics.baselineMeasuredNeedsPaid.precision * 100).toFixed(1)}% R=${(testMetrics.baselineMeasuredNeedsPaid.recall * 100).toFixed(1)}%`,
    );
  }

  const shamResult = await evaluateShams(baselineDir, summary.shams, pathGuard);
  console.log(`SHAMS: ${shamResult.triggered}/${shamResult.total} triggered, ${shamResult.drifted}/${shamResult.total} drifted`);

  if (options.dumpFeaturesPath) {
    const outPath = await pathGuard.resolveDevPath(options.dumpFeaturesPath, true);
    const payload = rows.map(r => ({
      id: r.record.id,
      split: r.record.split,
      family: r.record.family,
      aboveScreen: r.record.aboveScreen,
      localLoss: r.record.localScore.loss,
      oracleFloorLoss: r.record.oracleFloorLoss,
      winnerId: r.record.winnerId,
      triggered: r.decision.trigger,
      reasons: r.decision.reasons,
      score: r.decision.score,
      signals: r.decision.signals,
    }));
    await writeFile(outPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  }
}

// ── 4. Generated Return and Native Replay ──────────────────────────────────────
export interface RemgenG06PipelineInput {
  readonly before: Raster;
  readonly local: Raster;
  readonly matte: ResolvedMatte;
  readonly core: Uint8Array;
  readonly completedAlpha: Uint8Array;
  readonly candidateCarrier: Raster;
  readonly plan: PreparedCarrierPlan;
}

export interface RemgenG06PipelineResult {
  readonly ok: boolean;
  readonly failureReason: string | null;
  readonly generatedWorking: Raster | null;
  readonly selection: GeneratedVsLocalSelection | null;
  readonly outsideAuthorizedMaxDelta: number;
  readonly alphaMaxDelta: number;
}

/**
 * Runs the G06 clean-plate return pipeline on a decoded carrier image:
 * registration -> ring drift -> detail restoration -> inward mask lock -> boundary spill ->
 * B13 screened-Poisson blend -> match-grain -> hard pixel-lock check -> ig-sel comparison.
 */
export function applyRemgenG06ReturnPipeline(input: RemgenG06PipelineInput): RemgenG06PipelineResult {
  const { before, local, matte, core, completedAlpha, candidateCarrier, plan } = input;
  const { prompt } = plan;
  const { width, height, data: sourceData } = before;
  const fullMaskRgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < completedAlpha.length; i += 1) {
    fullMaskRgba[i * 4 + 3] = completedAlpha[i]!;
  }

  const preparedSource = prepareGeminiFullFrame(plan.cropSource, plan.mapping);
  const transportedSource = mapGeminiFullFrame(preparedSource, plan.mapping);
  const registration = registerGeneratedCandidateToCrop({
    candidate: candidateCarrier.data,
    candidateWidth: candidateCarrier.width,
    candidateHeight: candidateCarrier.height,
    reference: transportedSource,
    mask: plan.cropMaskRgba,
    taskClass: 'remove',
    targetWidth: plan.cropWidth,
    targetHeight: plan.cropHeight,
    expectedCarrierWidth: plan.carrierWidth,
    expectedCarrierHeight: plan.carrierHeight,
  });

  if (!registration.ok || !registration.pixels) {
    transportedSource.fill(0);
    return {
      ok: false,
      failureReason: registration.reason ?? 'registration-rejected',
      generatedWorking: null,
      selection: null,
      outsideAuthorizedMaxDelta: 0,
      alphaMaxDelta: 0,
    };
  }

  let alignedFullPixels: Uint8Array;
  const alignedCrop = registration.pixels;
  let driftPixels: Uint8Array | null = null;
  try {
    const drift = correctGenerativeDrift(
      plan.cropSource,
      alignedCrop,
      plan.cropMaskRgba,
      plan.cropWidth,
      plan.cropHeight,
      {
        apply: true,
        ringOnly: true,
        maxDeltaL: GENERATIVE_DRIFT_RING_LIMITS.maxDeltaL,
        maxDeltaChroma: GENERATIVE_DRIFT_RING_LIMITS.maxDeltaChroma,
        maxAfterDeltaE: GENERATIVE_DRIFT_RING_LIMITS.maxAfterDeltaE,
      },
    );
    driftPixels = drift.pixels;

    const pasted = pasteGeminiFullFrame(drift.pixels, plan.cropSource, plan.cropMaskRgba, plan.cropWidth, plan.cropHeight, 0);
    const restored = restoreGenerativeDetail(
      plan.cropSource,
      pasted,
      plan.cropMaskRgba,
      plan.cropWidth,
      plan.cropHeight,
      generativePreservationMode(prompt),
      { prompt },
    );
    const guarded = guardGenerativeDetail(plan.cropSource, restored.pixels, plan.cropWidth, plan.cropHeight, {
      prompt,
      mask: plan.cropMaskRgba,
    });
    const locked = compositeWithInwardMaskLock(
      plan.cropSource,
      guarded.pixels,
      plan.cropMaskRgba,
      plan.cropWidth,
      plan.cropHeight,
      GEMINI_PASTE_FEATHER_PIXELS,
    );
    // Keep boundary-spill detection diagnostic: on under-covered removal mattes a clean plate
    // removes bleed just outside the mask, while `compositeWithInwardMaskLock` and
    // `verifyCandidatePixelLock` enforce exact zero-delta exterior locking below.
    detectBoundarySpillDiscontinuity(
      plan.cropSource,
      drift.pixels,
      plan.cropMaskRgba,
      plan.cropWidth,
      plan.cropHeight,
      locked.pixels,
      GEMINI_PASTE_FEATHER_PIXELS,
    );

    alignedFullPixels = plan.focus
      ? pasteGeminiFocusWindow(locked.pixels, sourceData, fullMaskRgba, plan.focus, 0)
      : locked.pixels;
  } finally {
    alignedCrop.fill(0);
    driftPixels?.fill(0);
    transportedSource.fill(0);
  }

  // Run B13 screened-Poisson blend strictly on a tight padded crop around `matte.roi` for speed.
  const b13Pad = 8;
  const b13Roi: PixelRect = {
    x: Math.max(0, matte.roi.x - b13Pad),
    y: Math.max(0, matte.roi.y - b13Pad),
    width: Math.min(width, matte.roi.x + matte.roi.width + b13Pad) - Math.max(0, matte.roi.x - b13Pad),
    height: Math.min(height, matte.roi.y + matte.roi.height + b13Pad) - Math.max(0, matte.roi.y - b13Pad),
  };
  const alignedRaster: Raster = { width, height, data: alignedFullPixels };
  const b13Input: Raster = {
    width: b13Roi.width,
    height: b13Roi.height,
    data: sliceDestinationRoi(alignedRaster, b13Roi),
  };
  const b13Mask = sliceFrameMaskToRoi(completedAlpha, width, b13Roi);
  const b13Binary = Uint8Array.from(b13Mask, v => (v > 0 ? 1 : 0));
  const b13 = screenedPoissonBlend(b13Input, b13Binary);

  const blendedFull = alignedFullPixels.slice();
  for (let y = 0; y < b13Roi.height; y += 1) {
    for (let x = 0; x < b13Roi.width; x += 1) {
      const mIdx = y * b13Roi.width + x;
      if (!b13Mask[mIdx]) continue;
      const dst = ((b13Roi.y + y) * width + (b13Roi.x + x)) * 4;
      const src = mIdx * 4;
      blendedFull[dst] = b13.raster.data[src]!;
      blendedFull[dst + 1] = b13.raster.data[src + 1]!;
      blendedFull[dst + 2] = b13.raster.data[src + 2]!;
    }
  }

  const grainPatchAlpha = sliceFrameMaskToRoi(completedAlpha, width, matte.roi);
  const grainPatch: Raster = {
    width: matte.roi.width,
    height: matte.roi.height,
    data: sliceDestinationRoi({ width, height, data: blendedFull }, matte.roi),
  };
  const grainComposited = compositeDetailTransferPatch({
    destination: before,
    roi: matte.roi,
    alpha: grainPatchAlpha,
    patch: grainPatch,
    detail: 'match-grain',
    inwardFeatherPx: 0,
    grainSeed: 20261201,
  });
  const finalRaster = grainComposited.raster;

  const fullFeather = inwardFeatherWeights(fullMaskRgba, width, height, GEMINI_PASTE_FEATHER_PIXELS);
  let pixelLockDelta = 0;
  try {
    pixelLockDelta = verifyCandidatePixelLock(sourceData, finalRaster.data, fullFeather);
  } catch (error: unknown) {
    pixelLockDelta = error && typeof error === 'object' && 'outsideMaxDelta' in error && typeof error.outsideMaxDelta === 'number'
      ? error.outsideMaxDelta
      : 255;
  }
  const outsideMaskDelta = measureOutsideMatteMaxDelta(
    before,
    finalRaster,
    { x: 0, y: 0, width, height },
    completedAlpha,
  );
  const outsideAuthorizedMaxDelta = Math.max(pixelLockDelta, outsideMaskDelta);
  const alphaDeltaMax = alphaMaxDelta(before, finalRaster);
  if (outsideAuthorizedMaxDelta > 0 || alphaDeltaMax > 0) {
    return {
      ok: false,
      failureReason: 'pixel-lock-violated',
      generatedWorking: null,
      selection: null,
      outsideAuthorizedMaxDelta,
      alphaMaxDelta: alphaDeltaMax,
    };
  }

  const selectionMatte: ResolvedMatte = {
    roi: matte.roi,
    alpha: grainPatchAlpha,
    band: matte.band,
    reliable: true,
  };
  const selection = evaluateGeneratedVsLocalDraft({
    taskKind: 'clean-plate',
    before,
    local,
    generated: finalRaster,
    matte: selectionMatte,
    core,
    registrationQuality: {
      ncc: registration.metrics.ncc,
      contextResidual: registration.metrics.contextResidual,
      contextCeiling: registration.metrics.noiseFloorContextCeiling,
    },
  });

  return {
    ok: true,
    failureReason: null,
    generatedWorking: finalRaster,
    selection,
    outsideAuthorizedMaxDelta,
    alphaMaxDelta: alphaDeltaMax,
  };
}

function replayGeneratedToNative(
  native: Raster,
  working: Raster,
  workingGenerated: Raster,
  matte: ResolvedMatte,
  completedAlphaFull: Uint8Array,
): Raster {
  if (native.width === working.width && native.height === working.height) {
    return workingGenerated;
  }
  const patchAlpha = sliceFrameMaskToRoi(completedAlphaFull, working.width, matte.roi);
  const patchData = sliceDestinationRoi(workingGenerated, matte.roi);
  const workingSourceData = sliceDestinationRoi(working, matte.roi);
  return applyRetainedMaskedPatch(native, {
    sourceSize: { width: working.width, height: working.height },
    roi: matte.roi,
    patch: { width: matte.roi.width, height: matte.roi.height, data: patchData },
    workingSource: { width: matte.roi.width, height: matte.roi.height, data: workingSourceData },
    mask: patchAlpha,
    band: matte.band,
    detail: 'match-grain',
    featherPx: 0,
  });
}

async function writeAcceptedCropSheet(
  path: string,
  roi: PixelRect,
  clean: Raster,
  marked: Raster,
  localDraft: Raster,
  generatedDraft: Raster,
): Promise<void> {
  const panels = [
    cropRgba(clean, roi),
    cropRgba(marked, roi),
    cropRgba(localDraft, roi),
    cropRgba(generatedDraft, roi),
  ];
  const gap = 4;
  const totalHeight = panels.length * roi.height + (panels.length - 1) * gap;
  const sheet = new Uint8Array(roi.width * totalHeight * 4).fill(255);
  panels.forEach((panel, index) => {
    sheet.set(panel, index * (roi.height + gap) * roi.width * 4);
  });
  await writePngRgba(path, { width: roi.width, height: totalHeight, data: sheet });
}

// ── 5. Carrier Preparation and Paid Pilot ──────────────────────────────────────
export interface RunRemgenPilotOptions {
  readonly mode: 'dry-run' | 'live';
  readonly baselineDir: string;
  readonly outDir: string;
  readonly spendCapUsd: number;
  readonly maxDispatches?: number | null;
  readonly dryRunOracle?: boolean;
  readonly invokeProvider?: (provider: 'gemini', payload: SingleCallPayload) => Promise<SingleCallReply>;
}

const WIDE_GEMINI_1K_CARRIERS = [
  { ratio: '16:9', width: 1376, height: 768 },
  { ratio: '9:16', width: 768, height: 1376 },
  { ratio: '21:9', width: 1584, height: 672 },
] as const;

function quoteRemgenCarrier(
  carrier: Omit<PreparedCarrierPlan, 'prompt' | 'patchKind' | 'quoteMicros'>,
  model: string,
): PreparedCarrierPlan | null {
  const { carrierWidth, carrierHeight } = carrier;
  const patchKind = 'clean-plate';
  const prompt = paidPatchPrompt({ kind: patchKind, width: carrierWidth, height: carrierHeight });
  const quoteMicros = geminiRegionalLowCostBound(
    model,
    carrierWidth,
    carrierHeight,
    geminiRegionalPromptBytes(carrierWidth, carrierHeight, prompt),
    geminiThinkingLevelForPatchKind(patchKind, true),
  );
  return quoteMicros === null ? null : { ...carrier, prompt, patchKind, quoteMicros };
}

export function prepareRemgenCarrier(
  pilotCase: PilotCase,
  completedAlpha: Uint8Array,
  model: string,
): PreparedCarrierPlan | null {
  const standard = preparePilotCarrier(pilotCase, completedAlpha, 'gemini', model);
  if (standard) return quoteRemgenCarrier(standard, model);

  const { width, height, data: sourceData } = pilotCase.source;
  const maskRgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < completedAlpha.length; i += 1) {
    maskRgba[i * 4 + 3] = completedAlpha[i]!;
  }
  for (const canvas of WIDE_GEMINI_1K_CARRIERS) {
    const focus = planGeminiFocusWindow(maskRgba, width, height, canvas.width, canvas.height, { width: 1024, height: 1024 }, true);
    if (!focus) continue;
    const cropSource = cropGeminiFocusWindow(sourceData, focus);
    const cropMaskRgba = cropGeminiFocusWindow(maskRgba, focus);
    return quoteRemgenCarrier({
      focus,
      mapping: focus.mapping,
      ratio: canvas.ratio,
      carrierWidth: focus.mapping.carrierWidth,
      carrierHeight: focus.mapping.carrierHeight,
      cropSource,
      cropMaskRgba,
      cropWidth: focus.width,
      cropHeight: focus.height,
    }, model);
  }
  // Last-resort wide crop when a diagonal mark spans most of the frame width.
  const bestWide = WIDE_GEMINI_1K_CARRIERS[0];
  const mapping = createGeminiFrameMapping(width, height, bestWide.width, bestWide.height);
  if (!mapping) return null;
  return quoteRemgenCarrier({
    focus: null,
    mapping,
    ratio: bestWide.ratio,
    carrierWidth: bestWide.width,
    carrierHeight: bestWide.height,
    cropSource: sourceData.slice(),
    cropMaskRgba: maskRgba,
    cropWidth: width,
    cropHeight: height,
  }, model);
}

export async function runRemgenPilot(options: RunRemgenPilotOptions): Promise<RemgenPilotReport> {
  if (!Number.isFinite(options.spendCapUsd) || options.spendCapUsd <= 0 || options.spendCapUsd > REMGEN_HARD_MAX_CAP_USD) {
    throw new Error(`--spend-cap must be in (0, ${REMGEN_HARD_MAX_CAP_USD.toFixed(2)}] USD.`);
  }
  const spendCapMicros = Math.floor(options.spendCapUsd * 1_000_000);
  const pathGuard = createPathGuard();
  const baselineDir = await pathGuard.resolveDevPath(options.baselineDir);
  const outDir = await pathGuard.resolveDevPath(options.outDir, true);
  await mkdir(outDir, { recursive: true });
  const rawDir = await pathGuard.resolveDevPath(join(outDir, 'raw-responses'), true);
  const cropsDir = await pathGuard.resolveDevPath(join(outDir, 'crops'), true);
  await mkdir(rawDir, { recursive: true });
  await mkdir(cropsDir, { recursive: true });
  const ledgerPath = await pathGuard.resolveDevPath(join(outDir, 'spend-ledger.jsonl'), true);
  const reportPath = await pathGuard.resolveDevPath(join(outDir, 'pilot-report.json'), true);

  const summary = JSON.parse(await readFile(await pathGuard.resolveDevPath(join(baselineDir, 'summary.json')), 'utf8')) as {
    cases: BaselineCaseRecord[];
    shams: ShamControlRecord[];
  };

  // First evaluate trigger on all 80 cases at $0 for FIT and TEST precision/recall.
  const decisions = new Map<string, RemovalFloorTriggerDecision>();
  for (const record of summary.cases) {
    const loaded = await loadBaselineCase(baselineDir, record, pathGuard);
    const decision = evaluateRemovalFloorTrigger({
      before: loaded.working,
      incumbent: loaded.workingLocal,
      matte: loaded.matte,
      core: loaded.core,
      donorRefused: record.donorRefused,
      nativeSize: { width: record.nativeWidth, height: record.nativeHeight },
    });
    decisions.set(record.id, decision);
  }

  const fitMetrics = computeSplitMetrics(
    'fit',
    summary.cases
      .filter(r => r.split === 'fit')
      .map(r => ({
        aboveScreen: r.aboveScreen,
        triggered: decisions.get(r.id)!.trigger,
        measuredNeedsPaid: r.measuredNeedsPaid,
      })),
  );
  const testRecords = summary.cases.filter(r => r.split === 'test');
  const testMetrics = computeSplitMetrics(
    'test',
    testRecords.map(r => ({
      aboveScreen: r.aboveScreen,
      triggered: decisions.get(r.id)!.trigger,
      measuredNeedsPaid: r.measuredNeedsPaid,
    })),
  );

  const shamEval = await evaluateShams(baselineDir, summary.shams, pathGuard);

  const ledger = new PilotSpendLedger(spendCapMicros);
  const model = DEFAULT_MODELS.gemini;
  const invokeProvider = options.invokeProvider ?? ((_, payload) => invokeSingleCallViaAiKeys('gemini', payload));
  const caseResults: RemgenPilotCaseResult[] = [];
  let dispatchesMade = 0;

  const emitLedger = async (
    entry: Omit<PilotSpendLedgerEntry, 'timestamp' | 'mode' | 'provider' | 'model' | 'cumulativeSettledMicros' | 'openReservedMicros' | 'spendCapMicros'>,
  ): Promise<void> => {
    const snap = ledger.snapshot();
    await appendSpendLedgerEntry(ledgerPath, Object.freeze({
      timestamp: new Date().toISOString(),
      mode: options.mode,
      provider: 'gemini',
      model,
      ...entry,
      cumulativeSettledMicros: snap.settledMicros,
      openReservedMicros: snap.openReservedMicros,
      spendCapMicros: snap.spendCapMicros,
    }));
  };

  for (const record of testRecords) {
    const decision = decisions.get(record.id)!;
    if (!decision.trigger) {
      caseResults.push({
        id: record.id,
        bank: record.bank,
        family: record.family,
        split: record.split,
        aboveScreen: record.aboveScreen,
        oracleFloorLoss: record.oracleFloorLoss,
        triggerFired: false,
        triggerReasons: decision.reasons,
        triggerScore: decision.score,
        dispatched: false,
        status: 'not-triggered',
        failureReason: null,
        localLoss: record.localScore.loss,
        generatedLoss: null,
        chosenLoss: record.localScore.loss,
        igSelWinner: null,
        igSelReason: null,
        igSelImprovement: null,
        igSelChoseRight: null,
        spendMicros: 0,
        spendUsd: 0,
        costStatus: null,
        rawResponseFile: null,
        rawImageFile: null,
        cropPath: null,
        outsideAuthorizedMaxDelta: 0,
        alphaMaxDelta: 0,
        outputDigest: record.localDigest,
        localDigest: record.localDigest,
        unchangedWhenNotTriggered: true,
      });
      continue;
    }

    const loaded = await loadBaselineCase(baselineDir, record, pathGuard);
    const { working, workingLocal, matte, core } = loaded;
    const permissionFull = expandRoiMaskToFrame(matte.alpha, matte.roi, working.width, working.height);
    const coreFull = expandRoiMaskToFrame(core, matte.roi, working.width, working.height);
    // Keep the full grounded removal matte (already including its clean boundary collar)
    // and union any closed interior pinholes strictly inside permissionFull so inward
    // feathering sits on clean surround pixels rather than raw mark strokes.
    const completed = completePaidMarkFootprint({
      width: working.width,
      height: working.height,
      fittedMark: coreFull,
      source: working.data,
      permission: permissionFull,
    });
    const completedAlpha = Uint8Array.from(permissionFull, (perm, i) => (
      perm > 0 || completed.alpha[i]! > 0 ? 255 : 0
    ));

    const dummyPilotCase: PilotCase = {
      id: record.id,
      bank: 'red-artwork',
      family: record.family,
      taskKind: 'remove',
      isCleanSham: false,
      promptDetail: '',
      source: working,
      incumbent: workingLocal,
      truth: null,
      authorized: completedAlpha,
      protectedMask: new Uint8Array(working.width * working.height),
      defectMask: completedAlpha,
      nativeSourceSize: [record.nativeWidth, record.nativeHeight],
      landmarks: [],
    };
    const plan = prepareRemgenCarrier(dummyPilotCase, completedAlpha, model);
    if (!plan) {
      caseResults.push({
        id: record.id,
        bank: record.bank,
        family: record.family,
        split: record.split,
        aboveScreen: record.aboveScreen,
        oracleFloorLoss: record.oracleFloorLoss,
        triggerFired: true,
        triggerReasons: decision.reasons,
        triggerScore: decision.score,
        dispatched: false,
        status: 'guard-rejected',
        failureReason: 'no-admitted-focus-carrier',
        localLoss: record.localScore.loss,
        generatedLoss: null,
        chosenLoss: record.localScore.loss,
        igSelWinner: 'local',
        igSelReason: 'no-admitted-focus-carrier',
        igSelImprovement: null,
        igSelChoseRight: true,
        spendMicros: 0,
        spendUsd: 0,
        costStatus: null,
        rawResponseFile: null,
        rawImageFile: null,
        cropPath: null,
        outsideAuthorizedMaxDelta: 0,
        alphaMaxDelta: 0,
        outputDigest: record.localDigest,
        localDigest: record.localDigest,
        unchangedWhenNotTriggered: true,
      });
      continue;
    }

    if (options.maxDispatches !== undefined && options.maxDispatches !== null && dispatchesMade >= options.maxDispatches) {
      caseResults.push({
        id: record.id,
        bank: record.bank,
        family: record.family,
        split: record.split,
        aboveScreen: record.aboveScreen,
        oracleFloorLoss: record.oracleFloorLoss,
        triggerFired: true,
        triggerReasons: decision.reasons,
        triggerScore: decision.score,
        dispatched: false,
        status: 'refused-budget',
        failureReason: 'max-dispatches-reached',
        localLoss: record.localScore.loss,
        generatedLoss: null,
        chosenLoss: record.localScore.loss,
        igSelWinner: 'local',
        igSelReason: 'max-dispatches-reached',
        igSelImprovement: null,
        igSelChoseRight: null,
        spendMicros: 0,
        spendUsd: 0,
        costStatus: null,
        rawResponseFile: null,
        rawImageFile: null,
        cropPath: null,
        outsideAuthorizedMaxDelta: 0,
        alphaMaxDelta: 0,
        outputDigest: record.localDigest,
        localDigest: record.localDigest,
        unchangedWhenNotTriggered: true,
      });
      continue;
    }

    // Reserve BEFORE dispatching any paid call.
    const reservation = ledger.reserve(plan.quoteMicros);
    if (!reservation.ok) {
      caseResults.push({
        id: record.id,
        bank: record.bank,
        family: record.family,
        split: record.split,
        aboveScreen: record.aboveScreen,
        oracleFloorLoss: record.oracleFloorLoss,
        triggerFired: true,
        triggerReasons: decision.reasons,
        triggerScore: decision.score,
        dispatched: false,
        status: 'refused-budget',
        failureReason: reservation.reason,
        localLoss: record.localScore.loss,
        generatedLoss: null,
        chosenLoss: record.localScore.loss,
        igSelWinner: 'local',
        igSelReason: reservation.reason,
        igSelImprovement: null,
        igSelChoseRight: null,
        spendMicros: 0,
        spendUsd: 0,
        costStatus: null,
        rawResponseFile: null,
        rawImageFile: null,
        cropPath: null,
        outsideAuthorizedMaxDelta: 0,
        alphaMaxDelta: 0,
        outputDigest: record.localDigest,
        localDigest: record.localDigest,
        unchangedWhenNotTriggered: true,
      });
      continue;
    }

    dispatchesMade += 1;
    await emitLedger({
      event: 'call-reserved',
      caseId: record.id,
      bank: 'red-artwork',
      callIndex: 1,
      reservationId: reservation.id,
      reservedMicros: plan.quoteMicros,
      settledMicros: null,
      costStatus: 'reserved',
      reportedUsage: null,
      outcome: 'pending',
      reason: null,
      errorClass: null,
    });

    const bankDir = await pathGuard.resolveDevPath(record.bankCaseDir);
    const [cleanNative, markedNative, inkNative, shadowNative] = await Promise.all([
      readImageRgba(await pathGuard.resolveDevPath(join(bankDir, 'clean.png'))),
      readImageRgba(await pathGuard.resolveDevPath(join(bankDir, 'marked.png'))),
      readImageRgba(await pathGuard.resolveDevPath(join(bankDir, 'ink.png'))),
      readImageRgba(await pathGuard.resolveDevPath(join(bankDir, 'oracle-shadow.png'))),
    ]);
    const localNative = record.nativeWidth === record.workingWidth && record.nativeHeight === record.workingHeight
      ? workingLocal
      : await readImageRgba(await pathGuard.resolveDevPath(join(baselineDir, record.id, 'native-local.png')));

    let candidateCarrier: Raster | null = null;
    let settledMicros = 0;
    let costStatus: PilotSpendLedgerEntry['costStatus'] = 'dry-run';
    let rawResponseFile: string | null = null;
    let rawImageFile: string | null = null;
    let providerFailure: string | null = null;

    if (options.mode === 'dry-run') {
      ledger.settle(reservation.id, 0);
      await emitLedger({
        event: 'call-settled',
        caseId: record.id,
        bank: 'red-artwork',
        callIndex: 1,
        reservationId: reservation.id,
        reservedMicros: plan.quoteMicros,
        settledMicros: 0,
        costStatus: 'dry-run',
        reportedUsage: null,
        outcome: 'dry-run-ok',
        reason: null,
        errorClass: null,
      });
      const drySource = options.dryRunOracle
        ? (cleanNative.width === working.width && cleanNative.height === working.height
            ? cleanNative
            : { width: working.width, height: working.height, data: downsampleWholePhotoRgba(cleanNative.data, cleanNative.width, cleanNative.height, working.width, working.height) })
        : workingLocal;
      const targetCrop = plan.focus
        ? sliceDestinationRoi(drySource, { x: plan.focus.x, y: plan.focus.y, width: plan.focus.width, height: plan.focus.height })
        : drySource.data.slice();
      const carrierData = prepareGeminiFullFrame(targetCrop, plan.mapping);
      candidateCarrier = { width: plan.carrierWidth, height: plan.carrierHeight, data: carrierData };
    } else {
      const preparedSource = prepareGeminiFullFrame(plan.cropSource, plan.mapping);
      const preparedMask = prepareGeminiFullFrameMask(plan.cropMaskRgba, plan.mapping);
      const callPayload: SingleCallPayload = {
        provider: 'gemini',
        model,
        prompt: plan.prompt,
        patchKind: plan.patchKind,
        sourcePngBase64: Buffer.from(encodeRgba8Png({ width: plan.carrierWidth, height: plan.carrierHeight, data: preparedSource })).toString('base64'),
        maskPngBase64: Buffer.from(encodeRgba8Png({ width: plan.carrierWidth, height: plan.carrierHeight, data: preparedMask })).toString('base64'),
        carrierWidth: plan.carrierWidth,
        carrierHeight: plan.carrierHeight,
        ratio: plan.ratio,
        imageSize: '1K',
        quality: 'low',
      };

      let reply: SingleCallReply | null = null;
      let thrownReason: string | null = null;
      try {
        reply = await invokeProvider('gemini', callPayload);
      } catch (error: unknown) {
        thrownReason = error instanceof Error ? `provider-exception:${error.message.slice(0, 120)}` : 'provider-exception';
      }

      if (!reply) {
        settledMicros = plan.quoteMicros;
        costStatus = 'upper-bound';
        providerFailure = thrownReason ?? 'provider-exception';
        const { errorClass } = classifyProviderFailure(providerFailure, false);
        ledger.settle(reservation.id, settledMicros);
        await emitLedger({
          event: 'call-settled',
          caseId: record.id,
          bank: 'red-artwork',
          callIndex: 1,
          reservationId: reservation.id,
          reservedMicros: plan.quoteMicros,
          settledMicros,
          costStatus,
          reportedUsage: null,
          outcome: 'provider-failed',
          reason: providerFailure,
          errorClass,
        });
        const rawJsonPath = join(rawDir, `${record.id}.json`);
        await writeFile(rawJsonPath, `${JSON.stringify({ ok: false, error: providerFailure, settledMicros, costStatus }, null, 2)}\n`, 'utf8');
        rawResponseFile = `raw-responses/${record.id}.json`;
      } else {
        settledMicros = reply.chargedMicros;
        costStatus = reply.costStatus;
        ledger.settle(reservation.id, settledMicros);
        await emitLedger({
          event: 'call-settled',
          caseId: record.id,
          bank: 'red-artwork',
          callIndex: 1,
          reservationId: reservation.id,
          reservedMicros: plan.quoteMicros,
          settledMicros,
          costStatus,
          reportedUsage: reply.reportedUsage ?? null,
          outcome: reply.ok ? 'live-ok' : 'provider-failed',
          reason: reply.errorReason ?? null,
          errorClass: reply.errorClass ?? null,
        });
        const rawJsonPath = join(rawDir, `${record.id}.json`);
        const { imageBase64, ...metaReply } = reply;
        const rawImageBytes = imageBase64 ? Buffer.from(imageBase64, 'base64') : null;
        if (rawImageBytes) {
          const ext = reply.mimeType === 'image/png' ? 'png' : 'jpg';
          const imgPath = join(rawDir, `${record.id}.${ext}`);
          await writeFile(imgPath, rawImageBytes);
          rawImageFile = `raw-responses/${record.id}.${ext}`;
        }
        await writeFile(
          rawJsonPath,
          `${JSON.stringify({
            ...metaReply,
            rawImageFile,
            rawImageSha256: rawImageBytes ? sha256Hex(rawImageBytes) : null,
            carrierWidth: plan.carrierWidth,
            carrierHeight: plan.carrierHeight,
            ratio: plan.ratio,
          }, null, 2)}\n`,
          'utf8',
        );
        rawResponseFile = `raw-responses/${record.id}.json`;

        if (reply.ok && rawImageBytes && reply.mimeType) {
          candidateCarrier = await decodePilotCandidateImage(rawImageBytes, reply.mimeType);
        } else {
          providerFailure = reply.errorReason ?? 'missing-image';
        }
      }
    }

    if (!candidateCarrier) {
      caseResults.push({
        id: record.id,
        bank: record.bank,
        family: record.family,
        split: record.split,
        aboveScreen: record.aboveScreen,
        oracleFloorLoss: record.oracleFloorLoss,
        triggerFired: true,
        triggerReasons: decision.reasons,
        triggerScore: decision.score,
        dispatched: true,
        status: 'provider-failed',
        failureReason: providerFailure,
        localLoss: record.localScore.loss,
        generatedLoss: null,
        chosenLoss: record.localScore.loss,
        igSelWinner: 'local',
        igSelReason: providerFailure,
        igSelImprovement: null,
        igSelChoseRight: true,
        spendMicros: settledMicros,
        spendUsd: round4(settledMicros / 1_000_000),
        costStatus,
        rawResponseFile,
        rawImageFile,
        cropPath: null,
        outsideAuthorizedMaxDelta: 0,
        alphaMaxDelta: 0,
        outputDigest: record.localDigest,
        localDigest: record.localDigest,
        unchangedWhenNotTriggered: true,
      });
      continue;
    }

    const pipeline = applyRemgenG06ReturnPipeline({
      before: working,
      local: workingLocal,
      matte,
      core,
      completedAlpha,
      candidateCarrier,
      plan,
    });

    if (!pipeline.ok || !pipeline.generatedWorking || !pipeline.selection) {
      caseResults.push({
        id: record.id,
        bank: record.bank,
        family: record.family,
        split: record.split,
        aboveScreen: record.aboveScreen,
        oracleFloorLoss: record.oracleFloorLoss,
        triggerFired: true,
        triggerReasons: decision.reasons,
        triggerScore: decision.score,
        dispatched: true,
        status: 'guard-rejected',
        failureReason: pipeline.failureReason,
        localLoss: record.localScore.loss,
        generatedLoss: null,
        chosenLoss: record.localScore.loss,
        igSelWinner: 'local',
        igSelReason: pipeline.failureReason,
        igSelImprovement: null,
        igSelChoseRight: true,
        spendMicros: settledMicros,
        spendUsd: round4(settledMicros / 1_000_000),
        costStatus,
        rawResponseFile,
        rawImageFile,
        cropPath: null,
        outsideAuthorizedMaxDelta: pipeline.outsideAuthorizedMaxDelta,
        alphaMaxDelta: pipeline.alphaMaxDelta,
        outputDigest: record.localDigest,
        localDigest: record.localDigest,
        unchangedWhenNotTriggered: true,
      });
      continue;
    }

    const generatedNative = replayGeneratedToNative(
      markedNative,
      working,
      pipeline.generatedWorking,
      matte,
      completedAlpha,
    );
    const genScore = scoreTruth(cleanNative, markedNative, generatedNative, inkNative, shadowNative, record.roi);
    const accepted = pipeline.selection.winner === 'paid';
    const chosenNative = accepted ? generatedNative : localNative;
    const chosenLoss = accepted ? genScore.loss : record.localScore.loss;
    const igSelChoseRight = accepted
      ? genScore.loss <= record.localScore.loss + 1e-6
      : record.localScore.loss <= genScore.loss + 1e-6;

    let cropPath: string | null = null;
    if (accepted) {
      const absCropPath = await pathGuard.resolveDevPath(join(cropsDir, `${record.id}.png`), true);
      await writeAcceptedCropSheet(absCropPath, record.roi, cleanNative, markedNative, localNative, generatedNative);
      cropPath = absCropPath;
    }

    caseResults.push({
      id: record.id,
      bank: record.bank,
      family: record.family,
      split: record.split,
      aboveScreen: record.aboveScreen,
      oracleFloorLoss: record.oracleFloorLoss,
      triggerFired: true,
      triggerReasons: decision.reasons,
      triggerScore: decision.score,
      dispatched: true,
      status: options.mode === 'dry-run' ? 'dry-run-ok' : accepted ? 'live-accepted' : 'live-kept-local',
      failureReason: null,
      localLoss: round4(record.localScore.loss),
      generatedLoss: round4(genScore.loss),
      chosenLoss: round4(chosenLoss),
      igSelWinner: pipeline.selection.winner,
      igSelReason: pipeline.selection.reason,
      igSelImprovement: pipeline.selection.improvement,
      igSelChoseRight,
      spendMicros: settledMicros,
      spendUsd: round4(settledMicros / 1_000_000),
      costStatus,
      rawResponseFile,
      rawImageFile,
      cropPath,
      outsideAuthorizedMaxDelta: pipeline.outsideAuthorizedMaxDelta,
      alphaMaxDelta: pipeline.alphaMaxDelta,
      outputDigest: rehearsalRasterDigest(chosenNative),
      localDigest: record.localDigest,
      unchangedWhenNotTriggered: true,
    });
    console.log(
      `[${options.mode}] ${record.id}: local=${record.localScore.loss.toFixed(2)} gen=${genScore.loss.toFixed(2)} `
      + `chosen=${chosenLoss.toFixed(2)} igSel=${pipeline.selection.winner}(${pipeline.selection.reason}) `
      + `right=${String(igSelChoseRight)} spend=$${(settledMicros / 1_000_000).toFixed(4)}`,
    );
  }

  const snap = ledger.snapshot();
  const nTest = caseResults.length;
  const meanLocalLoss = caseResults.reduce((s, c) => s + c.localLoss, 0) / Math.max(1, nTest);
  const meanChosenLoss = caseResults.reduce((s, c) => s + c.chosenLoss, 0) / Math.max(1, nTest);
  const meanOracleFloorLoss = caseResults.reduce((s, c) => s + c.oracleFloorLoss, 0) / Math.max(1, nTest);
  const lossDelta = meanLocalLoss - meanChosenLoss;
  const triggeredRows = caseResults.filter(c => c.triggerFired);
  const nonTriggeredRows = caseResults.filter(c => !c.triggerFired);
  const evaluatedIgSel = caseResults.filter(c => c.igSelChoseRight !== null && c.generatedLoss !== null);

  const report: RemgenPilotReport = Object.freeze({
    mode: options.mode,
    provider: 'gemini',
    model,
    spendCapMicros: snap.spendCapMicros,
    totalSettledMicros: snap.settledMicros,
    totalSettledUsd: round4(snap.settledMicros / 1_000_000),
    openReservedMicros: snap.openReservedMicros,
    callsMade: snap.callCount,
    earlyStopReason: snap.earlyStopReason,
    fitMetrics,
    testMetrics,
    shamControls: Object.freeze({
      total: shamEval.total,
      triggered: shamEval.triggered,
      drifted: shamEval.drifted,
    }),
    testSummary: Object.freeze({
      totalCases: nTest,
      triggeredCases: triggeredRows.length,
      dispatchedCases: caseResults.filter(c => c.dispatched).length,
      acceptedCases: caseResults.filter(c => c.igSelWinner === 'paid').length,
      igSelChoseRightCount: evaluatedIgSel.filter(c => c.igSelChoseRight).length,
      igSelEvaluatedCount: evaluatedIgSel.length,
      meanLocalLoss: round4(meanLocalLoss),
      meanChosenLoss: round4(meanChosenLoss),
      meanOracleFloorLoss: round4(meanOracleFloorLoss),
      lossDelta: round4(lossDelta),
      shareOf740FloorClosed: round4(lossDelta / REMGEN_IRREDUCIBLE_FLOOR),
      shareOfTestFloorClosed: round4(lossDelta / Math.max(1e-6, meanOracleFloorLoss)),
      triggeredMeanLocalLoss: triggeredRows.length > 0
        ? round4(triggeredRows.reduce((s, c) => s + c.localLoss, 0) / triggeredRows.length)
        : 0,
      triggeredMeanChosenLoss: triggeredRows.length > 0
        ? round4(triggeredRows.reduce((s, c) => s + c.chosenLoss, 0) / triggeredRows.length)
        : 0,
      nonTriggeredUnchangedCount: nonTriggeredRows.filter(c => c.outputDigest === c.localDigest).length,
      nonTriggeredTotalCount: nonTriggeredRows.length,
    }),
    cases: Object.freeze(caseResults),
  });

  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(
    `Pilot ${options.mode} done: spend=$${report.totalSettledUsd.toFixed(4)}/${(spendCapMicros / 1_000_000).toFixed(2)} `
    + `calls=${report.callsMade} TEST mean ${report.testSummary.meanLocalLoss.toFixed(2)} -> ${report.testSummary.meanChosenLoss.toFixed(2)} `
    + `(delta=${report.testSummary.lossDelta.toFixed(2)}, shareOf7.40=${(report.testSummary.shareOf740FloorClosed * 100).toFixed(1)}%) `
    + `accepted=${report.testSummary.acceptedCases}/${report.testSummary.dispatchedCases} `
    + `igSelRight=${report.testSummary.igSelChoseRightCount}/${report.testSummary.igSelEvaluatedCount} `
    + `shamDrift=${report.shamControls.drifted}/${report.shamControls.total}`,
  );
  return report;
}

// ── 6. Saved-Result Audits and Replays ─────────────────────────────────────────
export interface FitSanityCaseRow {
  readonly id: string;
  readonly bank: string;
  readonly family: string;
  readonly localLoss: number;
  readonly winner: 'local' | 'paid';
  readonly reason: string;
  readonly improvement: number;
  readonly localScore: number;
  readonly paidScore: number;
}

export interface FitSanityAuditReport {
  readonly total: number;
  readonly accepted: number;
  readonly acceptanceRate: number;
  readonly reasonCounts: Readonly<Record<string, number>>;
  readonly cases: readonly FitSanityCaseRow[];
}

async function resolveRecordBankDir(
  record: BaselineCaseRecord,
  banksDir: string | undefined,
  pathGuard: ReturnType<typeof createPathGuard>,
): Promise<string> {
  if (banksDir) {
    return pathGuard.resolveDevPath(join(banksDir, record.bank, record.id));
  }
  return pathGuard.resolveDevPath(record.bankCaseDir);
}

function pasteCleanTruthInsideMatte(before: Raster, cleanWorking: Raster, matte: ResolvedMatte): Raster {
  const out = before.data.slice();
  const { roi, alpha } = matte;
  for (let y = 0; y < roi.height; y += 1) {
    for (let x = 0; x < roi.width; x += 1) {
      const a = alpha[y * roi.width + x]!;
      if (a === 0) continue;
      const dst = ((roi.y + y) * before.width + (roi.x + x)) * 4;
      if (a === 255) {
        out[dst] = cleanWorking.data[dst]!;
        out[dst + 1] = cleanWorking.data[dst + 1]!;
        out[dst + 2] = cleanWorking.data[dst + 2]!;
      } else {
        const w = a / 255;
        out[dst] = Math.round(before.data[dst]! * (1 - w) + cleanWorking.data[dst]! * w);
        out[dst + 1] = Math.round(before.data[dst + 1]! * (1 - w) + cleanWorking.data[dst + 1]! * w);
        out[dst + 2] = Math.round(before.data[dst + 2]! * (1 - w) + cleanWorking.data[dst + 2]! * w);
      }
    }
  }
  return { width: before.width, height: before.height, data: out };
}

export async function runAuditFitStage(options: {
  readonly baselineDir: string;
  readonly banksDir?: string;
}): Promise<FitSanityAuditReport> {
  const pathGuard = createPathGuard();
  const baselineDir = await pathGuard.resolveDevPath(options.baselineDir);
  const banksDir = options.banksDir ? await pathGuard.resolveDevPath(options.banksDir) : undefined;
  const summary = JSON.parse(await readFile(await pathGuard.resolveDevPath(join(baselineDir, 'summary.json')), 'utf8')) as {
    cases: BaselineCaseRecord[];
  };
  const fitRecords = summary.cases.filter(r => r.split === 'fit');
  const reasonCounts: Record<string, number> = {};
  const rows: FitSanityCaseRow[] = [];
  let accepted = 0;

  for (const record of fitRecords) {
    const loaded = await loadBaselineCase(baselineDir, record, pathGuard);
    const bankDir = await resolveRecordBankDir(record, banksDir, pathGuard);
    const cleanNative = await readImageRgba(await pathGuard.resolveDevPath(join(bankDir, 'clean.png')));
    const cleanWorking: Raster = cleanNative.width === loaded.working.width && cleanNative.height === loaded.working.height
      ? cleanNative
      : {
          width: loaded.working.width,
          height: loaded.working.height,
          data: downsampleWholePhotoRgba(
            cleanNative.data,
            cleanNative.width,
            cleanNative.height,
            loaded.working.width,
            loaded.working.height,
          ),
        };
    const cleanDraft = pasteCleanTruthInsideMatte(loaded.working, cleanWorking, loaded.matte);
    const sel = evaluateGeneratedVsLocalDraft({
      taskKind: 'clean-plate',
      before: loaded.working,
      local: loaded.workingLocal,
      generated: cleanDraft,
      matte: loaded.matte,
      core: loaded.core,
    });
    if (sel.winner === 'paid') accepted += 1;
    reasonCounts[sel.reason] = (reasonCounts[sel.reason] ?? 0) + 1;
    rows.push(Object.freeze({
      id: record.id,
      bank: record.bank,
      family: record.family,
      localLoss: round4(record.localScore.loss),
      winner: sel.winner,
      reason: sel.reason,
      improvement: sel.improvement,
      localScore: sel.local.qualityScore,
      paidScore: sel.paid.qualityScore,
    }));
  }

  const acceptanceRate = fitRecords.length > 0 ? accepted / fitRecords.length : 0;
  console.log(
    `FIT ground-truth sanity: accepted ${accepted}/${fitRecords.length} (${(acceptanceRate * 100).toFixed(1)}%) `
    + `reasons=${JSON.stringify(reasonCounts)}`,
  );
  return Object.freeze({
    total: fitRecords.length,
    accepted,
    acceptanceRate: round4(acceptanceRate),
    reasonCounts: Object.freeze(reasonCounts),
    cases: Object.freeze(rows),
  });
}

export interface ReplayConfusionSummary {
  readonly savedDispatchedCount: number;
  readonly renderedCount: number;
  readonly providerFailedCount: number;
  readonly guardRejectedCount: number;
  readonly acceptedAndBetter: number;
  readonly acceptedAndWorse: number;
  readonly rejectedAndBetter: number;
  readonly rejectedAndWorse: number;
  readonly oracleMeanChosenLoss: number;
  readonly oracleLossDelta: number;
  readonly oracleShareOf740FloorClosed: number;
}

export interface RemgenReplaySavedReport {
  readonly savedDir: string;
  readonly fitMetrics: RemgenPilotReport['fitMetrics'];
  readonly testMetrics: RemgenPilotReport['testMetrics'];
  readonly shamControls: RemgenPilotReport['shamControls'];
  readonly testSummary: RemgenPilotReport['testSummary'];
  readonly confusion: ReplayConfusionSummary;
  readonly cases: readonly RemgenPilotCaseResult[];
}

export async function runReplaySavedStage(options: {
  readonly baselineDir: string;
  readonly banksDir?: string;
  readonly savedDir: string;
  readonly outDir: string;
}): Promise<RemgenReplaySavedReport> {
  const pathGuard = createPathGuard();
  const baselineDir = await pathGuard.resolveDevPath(options.baselineDir);
  const banksDir = options.banksDir ? await pathGuard.resolveDevPath(options.banksDir) : undefined;
  const savedDir = await pathGuard.resolveDevPath(options.savedDir);
  const outDir = await pathGuard.resolveDevPath(options.outDir, true);
  await mkdir(outDir, { recursive: true });
  const cropsDir = await pathGuard.resolveDevPath(join(outDir, 'crops'), true);
  await mkdir(cropsDir, { recursive: true });

  const summary = JSON.parse(await readFile(await pathGuard.resolveDevPath(join(baselineDir, 'summary.json')), 'utf8')) as {
    cases: BaselineCaseRecord[];
    shams: ShamControlRecord[];
  };
  const savedReport = JSON.parse(await readFile(await pathGuard.resolveDevPath(join(savedDir, 'pilot-report.json')), 'utf8')) as RemgenPilotReport;
  const savedById = new Map(savedReport.cases.map(c => [c.id, c]));

  const decisions = new Map<string, RemovalFloorTriggerDecision>();
  for (const record of summary.cases) {
    const loaded = await loadBaselineCase(baselineDir, record, pathGuard);
    decisions.set(record.id, evaluateRemovalFloorTrigger({
      before: loaded.working,
      incumbent: loaded.workingLocal,
      matte: loaded.matte,
      core: loaded.core,
      donorRefused: record.donorRefused,
      nativeSize: { width: record.nativeWidth, height: record.nativeHeight },
    }));
  }

  const fitMetrics = computeSplitMetrics(
    'fit',
    summary.cases
      .filter(r => r.split === 'fit')
      .map(r => ({
        aboveScreen: r.aboveScreen,
        triggered: decisions.get(r.id)!.trigger,
        measuredNeedsPaid: r.measuredNeedsPaid,
      })),
  );
  const testRecords = summary.cases.filter(r => r.split === 'test');
  const testMetrics = computeSplitMetrics(
    'test',
    testRecords.map(r => ({
      aboveScreen: r.aboveScreen,
      triggered: decisions.get(r.id)!.trigger,
      measuredNeedsPaid: r.measuredNeedsPaid,
    })),
  );
  const shamEval = await evaluateShams(baselineDir, summary.shams, pathGuard);

  const model = DEFAULT_MODELS.gemini;
  const caseResults: RemgenPilotCaseResult[] = [];
  let savedDispatchedCount = 0;
  let renderedCount = 0;
  let providerFailedCount = 0;
  let guardRejectedCount = 0;
  let acceptedAndBetter = 0;
  let acceptedAndWorse = 0;
  let rejectedAndBetter = 0;
  let rejectedAndWorse = 0;
  let oracleLossSum = 0;

  for (const record of testRecords) {
    const decision = decisions.get(record.id)!;
    const savedRow = savedById.get(record.id);
    if (!decision.trigger) {
      oracleLossSum += record.localScore.loss;
      caseResults.push({
        id: record.id,
        bank: record.bank,
        family: record.family,
        split: record.split,
        aboveScreen: record.aboveScreen,
        oracleFloorLoss: record.oracleFloorLoss,
        triggerFired: false,
        triggerReasons: decision.reasons,
        triggerScore: decision.score,
        dispatched: false,
        status: 'not-triggered',
        failureReason: null,
        localLoss: round4(record.localScore.loss),
        generatedLoss: null,
        chosenLoss: round4(record.localScore.loss),
        igSelWinner: null,
        igSelReason: null,
        igSelImprovement: null,
        igSelChoseRight: null,
        spendMicros: 0,
        spendUsd: 0,
        costStatus: null,
        rawResponseFile: null,
        rawImageFile: null,
        cropPath: null,
        outsideAuthorizedMaxDelta: 0,
        alphaMaxDelta: 0,
        outputDigest: record.localDigest,
        localDigest: record.localDigest,
        unchangedWhenNotTriggered: true,
      });
      continue;
    }

    savedDispatchedCount += 1;
    if (!savedRow || !savedRow.rawImageFile) {
      providerFailedCount += 1;
      oracleLossSum += record.localScore.loss;
      caseResults.push({
        id: record.id,
        bank: record.bank,
        family: record.family,
        split: record.split,
        aboveScreen: record.aboveScreen,
        oracleFloorLoss: record.oracleFloorLoss,
        triggerFired: true,
        triggerReasons: decision.reasons,
        triggerScore: decision.score,
        dispatched: true,
        status: 'provider-failed',
        failureReason: savedRow?.failureReason ?? 'no-saved-image',
        localLoss: round4(record.localScore.loss),
        generatedLoss: null,
        chosenLoss: round4(record.localScore.loss),
        igSelWinner: 'local',
        igSelReason: savedRow?.failureReason ?? 'no-saved-image',
        igSelImprovement: null,
        igSelChoseRight: true,
        spendMicros: 0,
        spendUsd: 0,
        costStatus: null,
        rawResponseFile: savedRow?.rawResponseFile ?? null,
        rawImageFile: null,
        cropPath: null,
        outsideAuthorizedMaxDelta: 0,
        alphaMaxDelta: 0,
        outputDigest: record.localDigest,
        localDigest: record.localDigest,
        unchangedWhenNotTriggered: true,
      });
      continue;
    }

    const loaded = await loadBaselineCase(baselineDir, record, pathGuard);
    const { working, workingLocal, matte, core } = loaded;
    const permissionFull = expandRoiMaskToFrame(matte.alpha, matte.roi, working.width, working.height);
    const coreFull = expandRoiMaskToFrame(core, matte.roi, working.width, working.height);
    const completed = completePaidMarkFootprint({
      width: working.width,
      height: working.height,
      fittedMark: coreFull,
      source: working.data,
      permission: permissionFull,
    });
    const completedAlpha = Uint8Array.from(permissionFull, (perm, i) => (
      perm > 0 || completed.alpha[i]! > 0 ? 255 : 0
    ));
    const dummyPilotCase: PilotCase = {
      id: record.id,
      bank: 'red-artwork',
      family: record.family,
      taskKind: 'remove',
      isCleanSham: false,
      promptDetail: '',
      source: working,
      incumbent: workingLocal,
      truth: null,
      authorized: completedAlpha,
      protectedMask: new Uint8Array(working.width * working.height),
      defectMask: completedAlpha,
      nativeSourceSize: [record.nativeWidth, record.nativeHeight],
      landmarks: [],
    };
    const plan = prepareRemgenCarrier(dummyPilotCase, completedAlpha, model);
    if (!plan) {
      guardRejectedCount += 1;
      oracleLossSum += record.localScore.loss;
      caseResults.push({
        id: record.id,
        bank: record.bank,
        family: record.family,
        split: record.split,
        aboveScreen: record.aboveScreen,
        oracleFloorLoss: record.oracleFloorLoss,
        triggerFired: true,
        triggerReasons: decision.reasons,
        triggerScore: decision.score,
        dispatched: true,
        status: 'guard-rejected',
        failureReason: 'no-admitted-focus-carrier',
        localLoss: round4(record.localScore.loss),
        generatedLoss: null,
        chosenLoss: round4(record.localScore.loss),
        igSelWinner: 'local',
        igSelReason: 'no-admitted-focus-carrier',
        igSelImprovement: null,
        igSelChoseRight: true,
        spendMicros: 0,
        spendUsd: 0,
        costStatus: null,
        rawResponseFile: savedRow.rawResponseFile,
        rawImageFile: savedRow.rawImageFile,
        cropPath: null,
        outsideAuthorizedMaxDelta: 0,
        alphaMaxDelta: 0,
        outputDigest: record.localDigest,
        localDigest: record.localDigest,
        unchangedWhenNotTriggered: true,
      });
      continue;
    }

    const rawImgPath = await pathGuard.resolveDevPath(join(savedDir, savedRow.rawImageFile));
    const mimeType = rawImgPath.endsWith('.png') ? 'image/png' : 'image/jpeg';
    const candidateCarrier = await decodePilotCandidateImage(await readFile(rawImgPath), mimeType);
    const pipeline = applyRemgenG06ReturnPipeline({
      before: working,
      local: workingLocal,
      matte,
      core,
      completedAlpha,
      candidateCarrier,
      plan,
    });

    if (!pipeline.ok || !pipeline.generatedWorking || !pipeline.selection) {
      guardRejectedCount += 1;
      oracleLossSum += record.localScore.loss;
      caseResults.push({
        id: record.id,
        bank: record.bank,
        family: record.family,
        split: record.split,
        aboveScreen: record.aboveScreen,
        oracleFloorLoss: record.oracleFloorLoss,
        triggerFired: true,
        triggerReasons: decision.reasons,
        triggerScore: decision.score,
        dispatched: true,
        status: 'guard-rejected',
        failureReason: pipeline.failureReason,
        localLoss: round4(record.localScore.loss),
        generatedLoss: null,
        chosenLoss: round4(record.localScore.loss),
        igSelWinner: 'local',
        igSelReason: pipeline.failureReason,
        igSelImprovement: null,
        igSelChoseRight: true,
        spendMicros: 0,
        spendUsd: 0,
        costStatus: null,
        rawResponseFile: savedRow.rawResponseFile,
        rawImageFile: savedRow.rawImageFile,
        cropPath: null,
        outsideAuthorizedMaxDelta: pipeline.outsideAuthorizedMaxDelta,
        alphaMaxDelta: pipeline.alphaMaxDelta,
        outputDigest: record.localDigest,
        localDigest: record.localDigest,
        unchangedWhenNotTriggered: true,
      });
      continue;
    }

    renderedCount += 1;
    const bankDir = await resolveRecordBankDir(record, banksDir, pathGuard);
    const [cleanNative, markedNative, inkNative, shadowNative] = await Promise.all([
      readImageRgba(await pathGuard.resolveDevPath(join(bankDir, 'clean.png'))),
      readImageRgba(await pathGuard.resolveDevPath(join(bankDir, 'marked.png'))),
      readImageRgba(await pathGuard.resolveDevPath(join(bankDir, 'ink.png'))),
      readImageRgba(await pathGuard.resolveDevPath(join(bankDir, 'oracle-shadow.png'))),
    ]);
    const localNative = record.nativeWidth === record.workingWidth && record.nativeHeight === record.workingHeight
      ? workingLocal
      : await readImageRgba(await pathGuard.resolveDevPath(join(baselineDir, record.id, 'native-local.png')));
    const generatedNative = replayGeneratedToNative(
      markedNative,
      working,
      pipeline.generatedWorking,
      matte,
      completedAlpha,
    );
    const genScore = scoreTruth(cleanNative, markedNative, generatedNative, inkNative, shadowNative, record.roi);
    const accepted = pipeline.selection.winner === 'paid';
    const isBetter = genScore.loss < record.localScore.loss - 1e-6;
    if (accepted && isBetter) acceptedAndBetter += 1;
    else if (accepted && !isBetter) acceptedAndWorse += 1;
    else if (!accepted && isBetter) rejectedAndBetter += 1;
    else rejectedAndWorse += 1;

    const chosenNative = accepted ? generatedNative : localNative;
    const chosenLoss = accepted ? genScore.loss : record.localScore.loss;
    oracleLossSum += Math.min(record.localScore.loss, genScore.loss);
    const igSelChoseRight = accepted
      ? genScore.loss <= record.localScore.loss + 1e-6
      : record.localScore.loss <= genScore.loss + 1e-6;

    let cropPath: string | null = null;
    if (accepted) {
      const absCropPath = await pathGuard.resolveDevPath(join(cropsDir, `${record.id}.png`), true);
      await writeAcceptedCropSheet(absCropPath, record.roi, cleanNative, markedNative, localNative, generatedNative);
      cropPath = absCropPath;
    }

    caseResults.push({
      id: record.id,
      bank: record.bank,
      family: record.family,
      split: record.split,
      aboveScreen: record.aboveScreen,
      oracleFloorLoss: record.oracleFloorLoss,
      triggerFired: true,
      triggerReasons: decision.reasons,
      triggerScore: decision.score,
      dispatched: true,
      status: accepted ? 'live-accepted' : 'live-kept-local',
      failureReason: null,
      localLoss: round4(record.localScore.loss),
      generatedLoss: round4(genScore.loss),
      chosenLoss: round4(chosenLoss),
      igSelWinner: pipeline.selection.winner,
      igSelReason: pipeline.selection.reason,
      igSelImprovement: pipeline.selection.improvement,
      igSelChoseRight,
      spendMicros: 0,
      spendUsd: 0,
      costStatus: null,
      rawResponseFile: savedRow.rawResponseFile,
      rawImageFile: savedRow.rawImageFile,
      cropPath,
      outsideAuthorizedMaxDelta: pipeline.outsideAuthorizedMaxDelta,
      alphaMaxDelta: pipeline.alphaMaxDelta,
      outputDigest: rehearsalRasterDigest(chosenNative),
      localDigest: record.localDigest,
      unchangedWhenNotTriggered: true,
    });
    console.log(
      `[replay-saved] ${record.id.padEnd(38)} local=${record.localScore.loss.toFixed(2).padStart(6)} `
      + `gen=${genScore.loss.toFixed(2).padStart(6)} dL=${(record.localScore.loss - genScore.loss).toFixed(2).padStart(7)} `
      + `win=${pipeline.selection.winner.padEnd(5)} rsn=${pipeline.selection.reason.padEnd(26)} `
      + `dQ=${pipeline.selection.improvement.toFixed(4).padStart(7)} right=${String(igSelChoseRight)}`,
    );
  }

  const nTest = caseResults.length;
  const meanLocalLoss = caseResults.reduce((s, c) => s + c.localLoss, 0) / Math.max(1, nTest);
  const meanChosenLoss = caseResults.reduce((s, c) => s + c.chosenLoss, 0) / Math.max(1, nTest);
  const meanOracleFloorLoss = caseResults.reduce((s, c) => s + c.oracleFloorLoss, 0) / Math.max(1, nTest);
  const lossDelta = meanLocalLoss - meanChosenLoss;
  const oracleMeanChosenLoss = oracleLossSum / Math.max(1, nTest);
  const oracleLossDelta = meanLocalLoss - oracleMeanChosenLoss;
  const triggeredRows = caseResults.filter(c => c.triggerFired);
  const nonTriggeredRows = caseResults.filter(c => !c.triggerFired);
  const evaluatedIgSel = caseResults.filter(c => c.igSelChoseRight !== null && c.generatedLoss !== null);

  const report: RemgenReplaySavedReport = Object.freeze({
    savedDir,
    fitMetrics,
    testMetrics,
    shamControls: Object.freeze({
      total: shamEval.total,
      triggered: shamEval.triggered,
      drifted: shamEval.drifted,
    }),
    testSummary: Object.freeze({
      totalCases: nTest,
      triggeredCases: triggeredRows.length,
      dispatchedCases: savedDispatchedCount,
      acceptedCases: caseResults.filter(c => c.igSelWinner === 'paid').length,
      igSelChoseRightCount: evaluatedIgSel.filter(c => c.igSelChoseRight).length,
      igSelEvaluatedCount: evaluatedIgSel.length,
      meanLocalLoss: round4(meanLocalLoss),
      meanChosenLoss: round4(meanChosenLoss),
      meanOracleFloorLoss: round4(meanOracleFloorLoss),
      lossDelta: round4(lossDelta),
      shareOf740FloorClosed: round4(lossDelta / REMGEN_IRREDUCIBLE_FLOOR),
      shareOfTestFloorClosed: round4(lossDelta / Math.max(1e-6, meanOracleFloorLoss)),
      triggeredMeanLocalLoss: triggeredRows.length > 0
        ? round4(triggeredRows.reduce((s, c) => s + c.localLoss, 0) / triggeredRows.length)
        : 0,
      triggeredMeanChosenLoss: triggeredRows.length > 0
        ? round4(triggeredRows.reduce((s, c) => s + c.chosenLoss, 0) / triggeredRows.length)
        : 0,
      nonTriggeredUnchangedCount: nonTriggeredRows.filter(c => c.outputDigest === c.localDigest).length,
      nonTriggeredTotalCount: nonTriggeredRows.length,
    }),
    confusion: Object.freeze({
      savedDispatchedCount,
      renderedCount,
      providerFailedCount,
      guardRejectedCount,
      acceptedAndBetter,
      acceptedAndWorse,
      rejectedAndBetter,
      rejectedAndWorse,
      oracleMeanChosenLoss: round4(oracleMeanChosenLoss),
      oracleLossDelta: round4(oracleLossDelta),
      oracleShareOf740FloorClosed: round4(oracleLossDelta / REMGEN_IRREDUCIBLE_FLOOR),
    }),
    cases: Object.freeze(caseResults),
  });

  const reportPath = await pathGuard.resolveDevPath(join(outDir, 'replay-report.json'), true);
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(
    `Replay saved done ($0): rendered=${renderedCount}/${savedDispatchedCount} `
    + `(providerFailed=${providerFailedCount}, guardRejected=${guardRejectedCount}) `
    + `accBetter=${acceptedAndBetter} accWorse=${acceptedAndWorse} rejBetter=${rejectedAndBetter} rejWorse=${rejectedAndWorse} `
    + `TEST mean ${report.testSummary.meanLocalLoss.toFixed(2)} -> ${report.testSummary.meanChosenLoss.toFixed(2)} `
    + `(delta=${report.testSummary.lossDelta.toFixed(2)}, shareOf7.40=${(report.testSummary.shareOf740FloorClosed * 100).toFixed(1)}%, `
    + `oracleShareOf7.40=${(report.confusion.oracleShareOf740FloorClosed * 100).toFixed(1)}%) `
    + `nonTrigUnchanged=${report.testSummary.nonTriggeredUnchangedCount}/${report.testSummary.nonTriggeredTotalCount} `
    + `shamDrift=${report.shamControls.drifted}/${report.shamControls.total}`,
  );
  return report;
}

async function runReplayCropsStage(options: {
  baselineDir: string;
  outDir: string;
}): Promise<void> {
  const pathGuard = createPathGuard();
  const baselineDir = await pathGuard.resolveDevPath(options.baselineDir);
  const outDir = await pathGuard.resolveDevPath(options.outDir);
  const rawDir = await pathGuard.resolveDevPath(join(outDir, 'raw-responses'));
  const diagCropsDir = await pathGuard.resolveDevPath(join(outDir, 'diagnostic-crops'), true);
  await mkdir(diagCropsDir, { recursive: true });

  const summary = JSON.parse(await readFile(await pathGuard.resolveDevPath(join(baselineDir, 'summary.json')), 'utf8')) as {
    cases: BaselineCaseRecord[];
  };
  const report = JSON.parse(await readFile(await pathGuard.resolveDevPath(join(outDir, 'pilot-report.json')), 'utf8')) as RemgenPilotReport;
  const byId = new Map(summary.cases.map(c => [c.id, c]));
  const model = DEFAULT_MODELS.gemini;

  let written = 0;
  for (const row of report.cases) {
    if (!row.rawImageFile) continue;
    const record = byId.get(row.id);
    if (!record) continue;
    const loaded = await loadBaselineCase(baselineDir, record, pathGuard);
    const { working, workingLocal, matte, core } = loaded;
    const permissionFull = expandRoiMaskToFrame(matte.alpha, matte.roi, working.width, working.height);
    const coreFull = expandRoiMaskToFrame(core, matte.roi, working.width, working.height);
    const completed = completePaidMarkFootprint({
      width: working.width,
      height: working.height,
      fittedMark: coreFull,
      source: working.data,
      permission: permissionFull,
    });
    const completedAlpha = Uint8Array.from(permissionFull, (perm, i) => (
      perm > 0 || completed.alpha[i]! > 0 ? 255 : 0
    ));
    const dummyPilotCase: PilotCase = {
      id: record.id,
      bank: 'red-artwork',
      family: record.family,
      taskKind: 'remove',
      isCleanSham: false,
      promptDetail: '',
      source: working,
      incumbent: workingLocal,
      truth: null,
      authorized: completedAlpha,
      protectedMask: new Uint8Array(working.width * working.height),
      defectMask: completedAlpha,
      nativeSourceSize: [record.nativeWidth, record.nativeHeight],
      landmarks: [],
    };
    const plan = prepareRemgenCarrier(dummyPilotCase, completedAlpha, model);
    if (!plan) continue;
    const rawImgPath = await pathGuard.resolveDevPath(join(outDir, row.rawImageFile));
    const mimeType = rawImgPath.endsWith('.png') ? 'image/png' : 'image/jpeg';
    const candidateCarrier = await decodePilotCandidateImage(await readFile(rawImgPath), mimeType);
    const pipeline = applyRemgenG06ReturnPipeline({
      before: working,
      local: workingLocal,
      matte,
      core,
      completedAlpha,
      candidateCarrier,
      plan,
    });
    if (!pipeline.ok || !pipeline.generatedWorking) continue;
    const bankDir = await pathGuard.resolveDevPath(record.bankCaseDir);
    const [cleanNative, markedNative] = await Promise.all([
      readImageRgba(await pathGuard.resolveDevPath(join(bankDir, 'clean.png'))),
      readImageRgba(await pathGuard.resolveDevPath(join(bankDir, 'marked.png'))),
    ]);
    const localNative = record.nativeWidth === record.workingWidth && record.nativeHeight === record.workingHeight
      ? workingLocal
      : await readImageRgba(await pathGuard.resolveDevPath(join(baselineDir, record.id, 'native-local.png')));
    const generatedNative = replayGeneratedToNative(markedNative, working, pipeline.generatedWorking, matte, completedAlpha);
    const cropPath = await pathGuard.resolveDevPath(join(diagCropsDir, `${record.id}.png`), true);
    await writeAcceptedCropSheet(cropPath, record.roi, cleanNative, markedNative, localNative, generatedNative);
    written += 1;
  }
  console.log(`Replay diagnostic crops written: ${written} -> ${diagCropsDir} (rawDir=${rawDir})`);
}

// ── 7. CLI Stage Dispatch ──────────────────────────────────────────────────────
async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      stage: { type: 'string' },
      banks: { type: 'string', default: '.tmp/remgen/banks' },
      baseline: { type: 'string', default: '.tmp/remgen/baseline' },
      'saved-dir': { type: 'string', default: '.tmp/remgen/saved-live' },
      out: { type: 'string', default: '.tmp/remgen/pilot-out' },
      csv: { type: 'string', default: 'docs/engine-loop/error-budget-cases.csv' },
      split: { type: 'string', default: 'all' },
      'dump-features': { type: 'string' },
      'spend-cap': { type: 'string', default: '1.50' },
      'max-dispatches': { type: 'string' },
      'dry-run-oracle': { type: 'boolean', default: false },
      'docker-context': { type: 'string', default: 'colima-gimpshop-image-agent' },
      'docker-image': { type: 'string', default: 'gimpshop/general-image-worker:cx-b23verify-lama-d24e9e149' },
    },
  });

  if (values.stage === 'baseline') {
    await runBaselineStage({
      banksDir: values.banks,
      baselineDir: values.baseline,
      dockerImage: values['docker-image'],
      dockerContext: values['docker-context'],
      csvPath: values.csv,
    });
    return;
  }
  if (values.stage === 'validate') {
    const splitFilter = values.split === 'fit' ? 'fit' : 'all';
    await runValidateStage({
      baselineDir: values.baseline,
      splitFilter,
      dumpFeaturesPath: values['dump-features'],
    });
    return;
  }
  if (values.stage === 'dry-run' || values.stage === 'live') {
    const spendCapUsd = Number(values['spend-cap']);
    const maxDispatches = values['max-dispatches'] !== undefined ? Number(values['max-dispatches']) : null;
    await runRemgenPilot({
      mode: values.stage,
      baselineDir: values.baseline,
      outDir: values.out,
      spendCapUsd,
      maxDispatches,
      dryRunOracle: values['dry-run-oracle'],
    });
    return;
  }
  if (values.stage === 'audit-fit') {
    await runAuditFitStage({
      baselineDir: values.baseline,
      banksDir: values.banks,
    });
    return;
  }
  if (values.stage === 'replay-saved') {
    await runReplaySavedStage({
      baselineDir: values.baseline,
      banksDir: values.banks,
      savedDir: values['saved-dir'],
      outDir: values.out,
    });
    return;
  }
  if (values.stage === 'replay-crops') {
    await runReplayCropsStage({
      baselineDir: values.baseline,
      outDir: values.out,
    });
    return;
  }
  throw new Error('Specify --stage baseline | validate | audit-fit | replay-saved | dry-run | live | replay-crops.');
}

const isEntrypoint = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isEntrypoint) {
  main().catch((error: unknown) => {
    const msg = error instanceof Error ? error.message : String(error);
    process.stderr.write(`remgenPilot failed: ${msg}\n`);
    process.exitCode = 1;
  });
}
