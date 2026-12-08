/**
 * Production-path verification harness for paid clean-plate removal wiring.
 *
 * Stages:
 *   --stage bank-80  Run all 80 p26oracle cases + 6 clean-sham controls through
 *                    runCatalogueRemoval with paid OFF, confirming 80/80 byte-identity
 *                    against paidCleanPlate.enabled=false and main oracle losses, and
 *                    recording the deterministic FIT/TEST removal-floor trigger set.
 *   --stage dry-run  Exercise 8 triggered TEST cases through runCatalogueRemoval AND
 *                    1 triggered TEST case through Ask's runLayerProgramFlow using
 *                    createGeminiFullFrameImageService with a mock fetch ($0).
 *   --stage live     Run 8 triggered TEST cases through the production
 *                    runCatalogueRemoval + createGeminiFullFrameImageService path
 *                    under a strict hard spend cap (<= $0.60), archiving every raw
 *                    provider HTTP response, returned image, crop, and spend receipt.
 */
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import * as jpeg from 'jpeg-js';
import { createGeneralImageProgramWorkerSources } from '@/automationRuntime/generalImage/generalImageProgramWorkerSources';
import { runLayerProgramFlow } from '@/automationRuntime/generalImage/layerProgramFlow';
import { sliceDestinationRoi } from '@/lib/automation/generalImage/detailTransfer';
import type { LayerProgram, PixelRect, Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { computeRing, DEFAULT_MATTE_BAND_PX } from '@/lib/automation/generalImage/matteExpr';
import { applyRetainedMaskedPatch } from '@/lib/automation/generalImage/operationPlanRunner';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  evaluateRemovalFloorTrigger,
  type RemovalFloorTriggerDecision,
} from '@/lib/automation/generalImage/sources/removalFloorTrigger';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageAsset,
  type GeneralImageServiceRequest,
  type GeneralImageServiceResult,
  type GeneralImageWorkerPort,
} from '@/lib/automation/generalImage/types';
import { resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import { downsampleWholePhotoRgba } from '@/lib/automation/generalImage/wholePhotoScale';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { isRecord } from '@/lib/guards';
import {
  runCatalogueRemoval,
  type CataloguePaidCleanPlateReceipt,
} from '../catalogue/cohortMaskEngine';
import { cropGeminiFocusWindow, prepareGeminiFullFrame } from '../generalImageWorker/geminiFrameMapping';
import {
  createGeminiFullFrameImageService,
  GEMINI_IMAGE_NANO_BANANA_2_1_MODEL,
  GEMINI_IMAGE_MIN_RESERVATION_MICROS,
  selectGeminiFullFramePlan,
} from '../generalImageWorker/geminiImageService';
import { ImageServiceFailure } from '../generalImageWorker/imageServiceFailure';
import { readImageRgba, writePngRgba } from './imageIo';
import {
  appendSpendLedgerEntry,
  createPathGuard,
  DEFAULT_MODELS,
  PilotSpendLedger,
  SINGLE_CALL_ABORT_MICROS,
  type PilotSpendLedgerEntry,
} from './imggenCoreFlowPilot';
import { scoreTruth, type TruthScore } from './oracleBudgetMetrics';
import { computeSplitMetrics, parseAndSplitOracleCsv, type OracleCsvCaseMeta, type SplitClassificationMetrics } from './remgenPilot';
import { readPhysicsCases } from './removalPhysicsBank';
import {
  groundCase,
  offlineWorker,
  rehearsalMaskMode,
  rehearsalRasterDigest,
  startOfflineRunner,
  type RehearsalCase,
} from './rehearseStructuredRemoval';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const REPO_ROOT = resolve(HERE, '..', '..');
const DEFAULT_DOCKER_IMAGE = 'gimpshop/general-image-worker:cx-b23verify-lama-d24e9e149';
const DEFAULT_DOCKER_CONTEXT = 'colima-gimpshop-image-agent';
const HARD_MAX_CAP_USD = 0.60;
const DEFAULT_LIVE_CASE_LIMIT = 8;
const PER_CALL_RESERVATION_MICROS = 200_000;
const SHAM_CONTROL_COUNT = 6;

interface Bank80CaseSummary {
  readonly id: string;
  readonly bank: 'v1' | 'v2';
  readonly family: string;
  readonly grounding: string;
  readonly split: 'fit' | 'test';
  readonly aboveScreen: boolean;
  readonly oracleMainLoss: number;
  readonly oracleFloorLoss: number;
  readonly localLoss: number;
  readonly localLossDeltaFromOracleMain: number;
  readonly localDigest: string;
  readonly paidOffDigest: string;
  readonly paidOffByteIdentical: boolean;
  readonly triggered: boolean;
  readonly triggerScore: number;
  readonly triggerReasons: readonly string[];
  readonly nativeWidth: number;
  readonly nativeHeight: number;
  readonly workingWidth: number;
  readonly workingHeight: number;
  readonly seedBox: readonly [number, number, number, number];
}

interface Bank80Report {
  readonly totalCases: number;
  readonly paidOffByteIdenticalCount: number;
  readonly maxOracleMainLossAbsDelta: number;
  readonly meanOracleMainLoss: number;
  readonly meanLocalLoss: number;
  readonly fitMetrics: SplitClassificationMetrics;
  readonly testMetrics: SplitClassificationMetrics;
  readonly shamControls: Readonly<{
    readonly total: number;
    readonly triggered: number;
    readonly details: readonly Readonly<{ readonly id: string; readonly sourceCaseId: string; readonly triggered: boolean; readonly reasons: readonly string[] }>[];
  }>;
  readonly triggeredTestCaseIds: readonly string[];
  readonly cases: readonly Bank80CaseSummary[];
}

interface LiveProofCaseResult {
  readonly id: string;
  readonly bank: 'v1' | 'v2';
  readonly family: string;
  readonly split: 'test';
  readonly aboveScreen: boolean;
  readonly triggerFired: boolean;
  readonly triggerScore: number;
  readonly triggerReasons: readonly string[];
  readonly dispatched: boolean;
  readonly status: CataloguePaidCleanPlateReceipt['status'] | 'skipped-cap';
  readonly winner: 'paid' | 'local';
  readonly selectionReason: string | null;
  readonly selectionImprovement: number | null;
  readonly failureReason: string | null;
  readonly localLoss: number;
  readonly generatedLoss: number | null;
  readonly chosenLoss: number;
  readonly spendMicros: number;
  readonly spendUsd: number;
  readonly costStatus: string | null;
  readonly outsideAuthorizedWrites: number;
  readonly alphaMaxDelta: number;
  readonly localDigest: string;
  readonly chosenDigest: string;
  readonly rawResponseFile: string | null;
  readonly rawImageFile: string | null;
  readonly cropDir: string | null;
}

interface LiveProofReport {
  readonly mode: 'dry-run' | 'live';
  readonly model: string;
  readonly executionRevision: string;
  readonly spendCapMicros: number;
  readonly totalSettledMicros: number;
  readonly totalSettledUsd: number;
  readonly openReservedMicros: number;
  readonly callsDispatched: number;
  readonly earlyStopReason: string | null;
  readonly askDryRunCheck: Readonly<{
    readonly caseId: string;
    readonly triggered: boolean;
    readonly paidDispatched: boolean;
    readonly chosenSourceKind: string | null;
    readonly outsideWrites: number;
  }> | null;
  readonly summary: Readonly<{
    readonly selectedCases: number;
    readonly triggeredCases: number;
    readonly dispatchedCases: number;
    readonly acceptedCases: number;
    readonly acceptedBetter: number;
    readonly acceptedWorse: number;
    readonly keptLocalCases: number;
    readonly meanLocalLoss: number;
    readonly meanGeneratedLoss: number | null;
    readonly meanChosenLoss: number;
    readonly meanLossDelta: number;
  }>;
  readonly cases: readonly LiveProofCaseResult[];
}

function round4(value: number): number {
  return Number(value.toFixed(4));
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

function alphaMaxDelta(before: Raster, after: Raster): number {
  let max = 0;
  for (let i = 3; i < before.data.length; i += 4) {
    const delta = Math.abs(after.data[i]! - before.data[i]!);
    if (delta > max) max = delta;
  }
  return max;
}

function countOutsideMaskWrites(before: Raster, after: Raster, fullAlpha: Uint8Array | null): number {
  if (!fullAlpha) return 0;
  let count = 0;
  for (let i = 0; i < fullAlpha.length; i += 1) {
    if (fullAlpha[i]! > 0) continue;
    const p = i * 4;
    if (
      before.data[p] !== after.data[p]
      || before.data[p + 1] !== after.data[p + 1]
      || before.data[p + 2] !== after.data[p + 2]
      || before.data[p + 3] !== after.data[p + 3]
    ) {
      count += 1;
    }
  }
  return count;
}

function maskBoundingBox(alpha: Uint8Array, width: number, height: number): PixelRect | null {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (alpha[row + x]! === 0) continue;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < minX || maxY < minY) return null;
  return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

function ledgerRemainingMicros(ledger: PilotSpendLedger): number {
  const snap = ledger.snapshot();
  return Math.max(0, snap.spendCapMicros - snap.settledMicros - snap.openReservedMicros);
}

function replayWorkingPatchToNative(
  workingBefore: Raster,
  workingAfter: Raster,
  nativeBefore: Raster,
  fullWorkingAlpha: Uint8Array,
): Raster {
  if (workingBefore.width === nativeBefore.width && workingBefore.height === nativeBefore.height) {
    return workingAfter;
  }
  const roi = maskBoundingBox(fullWorkingAlpha, workingBefore.width, workingBefore.height);
  if (!roi) return nativeBefore;
  const roiAlpha = new Uint8Array(roi.width * roi.height);
  for (let y = 0; y < roi.height; y += 1) {
    const src = (roi.y + y) * workingBefore.width + roi.x;
    roiAlpha.set(fullWorkingAlpha.subarray(src, src + roi.width), y * roi.width);
  }
  const band = computeRing(roiAlpha, roi.width, roi.height, DEFAULT_MATTE_BAND_PX);
  const candidateCrop = sliceDestinationRoi(workingAfter, roi);
  const workingSourceCrop = sliceDestinationRoi(workingBefore, roi);
  return applyRetainedMaskedPatch(nativeBefore, {
    sourceSize: { width: workingBefore.width, height: workingBefore.height },
    roi,
    patch: { width: roi.width, height: roi.height, data: candidateCrop },
    workingSource: { width: roi.width, height: roi.height, data: workingSourceCrop },
    mask: roiAlpha,
    band,
    detail: 'match-grain',
    featherPx: 0,
  });
}

function extractFirstJpegBase64(payload: unknown): string | null {
  if (!isRecord(payload) || !Array.isArray(payload.steps)) return null;
  for (const step of payload.steps) {
    if (!isRecord(step) || step.type !== 'model_output' || !Array.isArray(step.content)) continue;
    for (const item of step.content) {
      if (isRecord(item) && item.type === 'image' && item.mime_type === 'image/jpeg' && typeof item.data === 'string') {
        return item.data;
      }
    }
  }
  return null;
}

function sanitizeResponseHeaders(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (lower.includes('auth') || lower.includes('key') || lower.includes('cookie') || lower.includes('token')) {
      return;
    }
    out[key] = value;
  });
  return out;
}

async function loadAllBankCases(banksDir: string, csvPath: string) {
  const pathGuard = createPathGuard();
  const safeBanksDir = await pathGuard.resolveDevPath(banksDir);
  const safeCsvPath = await pathGuard.resolveDevPath(csvPath);
  const oracleMap = parseAndSplitOracleCsv(await readFile(safeCsvPath, 'utf8'));
  const v1Dir = await pathGuard.resolveDevPath(join(safeBanksDir, 'v1'));
  const v2Dir = await pathGuard.resolveDevPath(join(safeBanksDir, 'v2'));
  const v1SamDir = await pathGuard.resolveDevPath(join(HERE, 'rehearsal-sam-fixtures'));
  const v2SamDir = await pathGuard.resolveDevPath(join(HERE, 'physics-v2-sam-fixtures'));
  const v1Cases = JSON.parse(await readFile(await pathGuard.resolveDevPath(join(v1Dir, 'cases.json')), 'utf8')) as RehearsalCase[];
  const v2Cases = await readPhysicsCases<RehearsalCase>(v2Dir);
  const combined = [
    ...v1Cases.map(item => ({ item, bankDir: v1Dir, samDir: v1SamDir, meta: oracleMap.get(item.id) })),
    ...v2Cases.map(item => ({ item, bankDir: v2Dir, samDir: v2SamDir, meta: oracleMap.get(item.id) })),
  ];
  if (combined.length !== 80) {
    throw new Error(`Expected 80 removal bank cases, found ${String(combined.length)}.`);
  }
  return {
    pathGuard,
    cases: combined.map(entry => {
      if (!entry.meta) throw new Error(`Missing error-budget-cases.csv row for ${entry.item.id}.`);
      return { ...entry, meta: entry.meta as OracleCsvCaseMeta };
    }),
  };
}

async function runBank80Stage(options: {
  banksDir: string;
  csvPath: string;
  outPath: string;
  cacheDir: string;
  dockerImage: string;
  dockerContext: string;
}): Promise<void> {
  const { pathGuard, cases } = await loadAllBankCases(options.banksDir, options.csvPath);
  const safeOut = await pathGuard.resolveDevPath(options.outPath, true);
  const safeCache = await pathGuard.resolveDevPath(options.cacheDir, true);
  await mkdir(resolve(safeOut, '..'), { recursive: true });
  await mkdir(safeCache, { recursive: true });

  const backend = startOfflineRunner(options.dockerImage, options.dockerContext, '2048m', safeCache);
  const worker = offlineWorker(backend.runner);
  const summaries: Bank80CaseSummary[] = [];
  const shamDetails: { id: string; sourceCaseId: string; triggered: boolean; reasons: readonly string[] }[] = [];

  try {
    for (let idx = 0; idx < cases.length; idx += 1) {
      const { item, bankDir, samDir, meta } = cases[idx]!;
      const caseDir = await pathGuard.resolveDevPath(join(bankDir, item.id));
      const mode = rehearsalMaskMode(item, samDir);
      const clean = await readImageRgba(await pathGuard.resolveDevPath(join(caseDir, 'clean.png')));
      const ink = await readImageRgba(await pathGuard.resolveDevPath(join(caseDir, 'ink.png')));
      const shadow = await readImageRgba(await pathGuard.resolveDevPath(join(caseDir, 'oracle-shadow.png')));
      const sourcePath = await pathGuard.resolveDevPath(join(caseDir, 'marked.png'));
      const ground = await groundCase(item, caseDir, mode, sourcePath);

      const signal = new AbortController().signal;
      const baseline = await runCatalogueRemoval(item, caseDir, worker, ground, undefined, signal);
      backend.assertHealthy();

      // Verify paidCleanPlate.enabled=false is strictly byte-identical and never calls imageEdit.
      let paidOffCalled = false;
      const paidOff = await runCatalogueRemoval(item, caseDir, worker, ground, undefined, signal, {
        paidCleanPlate: {
          enabled: false,
          imageEdit: async () => {
            paidOffCalled = true;
            throw new Error('imageEdit must not be called when paidCleanPlate.enabled is false.');
          },
          imageService: {
            provider: 'gemini',
            model: DEFAULT_MODELS.gemini,
            maxCostMicrosPerCall: GEMINI_IMAGE_MIN_RESERVATION_MICROS,
            executionRevision: 'paid-off-sentinel',
          },
          maxCostMicros: 0,
        },
      });
      backend.assertHealthy();
      if (paidOffCalled) throw new Error(`paidCleanPlate.enabled=false dispatched imageEdit on ${item.id}.`);

      const baselineRaster = baseline.result ?? ground.native;
      const paidOffRaster = paidOff.result ?? ground.native;
      const localDigest = rehearsalRasterDigest(baselineRaster);
      const paidOffDigest = rehearsalRasterDigest(paidOffRaster);
      const roi = roiAround(item.seedBox, ground.native);
      const localScore: TruthScore = scoreTruth(clean, ground.native, baselineRaster, ink, shadow, roi);

      // Probe the exact production trigger in cohortMaskEngine.ts with zero budget so no paid call can dispatch.
      let receipt: CataloguePaidCleanPlateReceipt | null = null;
      await runCatalogueRemoval(item, caseDir, worker, ground, undefined, signal, {
        paidCleanPlate: {
          enabled: true,
          imageEdit: async () => {
            throw new Error('Zero remaining budget must never dispatch imageEdit.');
          },
          imageService: {
            provider: 'gemini',
            model: DEFAULT_MODELS.gemini,
            maxCostMicrosPerCall: GEMINI_IMAGE_MIN_RESERVATION_MICROS,
            executionRevision: 'trigger-probe',
          },
          maxCostMicros: 0,
          remainingBudgetMicros: () => 0,
          onReceipt: (r: CataloguePaidCleanPlateReceipt) => {
            receipt = r;
          },
        },
      });
      backend.assertHealthy();

      const triggered = receipt ? (receipt as CataloguePaidCleanPlateReceipt).triggered : false;
      const triggerScore = receipt ? (receipt as CataloguePaidCleanPlateReceipt).triggerScore : 0;
      const triggerReasons = receipt ? (receipt as CataloguePaidCleanPlateReceipt).triggerReasons : [];

      if (meta.split === 'test' && shamDetails.length < SHAM_CONTROL_COUNT
        && clean.width === ground.working.width && clean.height === ground.working.height) {
        const shamBox = roiAround(item.seedBox, clean);
        const fallbackAlpha = new Uint8Array(shamBox.width * shamBox.height);
        for (let y = item.seedBox[1]; y < item.seedBox[3]; y += 1) {
          for (let x = item.seedBox[0]; x < item.seedBox[2]; x += 1) {
            const lx = x - shamBox.x;
            const ly = y - shamBox.y;
            if (lx >= 0 && lx < shamBox.width && ly >= 0 && ly < shamBox.height) {
              fallbackAlpha[ly * shamBox.width + lx] = 255;
            }
          }
        }
        const shamMatte: ResolvedMatte = {
          roi: shamBox,
          alpha: fallbackAlpha,
          band: computeRing(fallbackAlpha, shamBox.width, shamBox.height, DEFAULT_MATTE_BAND_PX),
          reliable: true,
        };
        const shamDecision: RemovalFloorTriggerDecision = evaluateRemovalFloorTrigger({
          before: clean,
          incumbent: clean,
          matte: shamMatte,
          core: fallbackAlpha,
          donorRefused: false,
          nativeSize: { width: clean.width, height: clean.height },
        });
        shamDetails.push({
          id: `clean-sham-${String(shamDetails.length + 1).padStart(2, '0')}`,
          sourceCaseId: item.id,
          triggered: shamDecision.trigger,
          reasons: shamDecision.reasons,
        });
      }

      summaries.push({
        id: item.id,
        bank: meta.bank,
        family: meta.family,
        grounding: meta.grounding,
        split: meta.split,
        aboveScreen: meta.aboveScreen,
        oracleMainLoss: round4(meta.oracleMainLoss),
        oracleFloorLoss: round4(meta.oracleFloorLoss),
        localLoss: round4(localScore.loss),
        localLossDeltaFromOracleMain: round4(localScore.loss - meta.oracleMainLoss),
        localDigest,
        paidOffDigest,
        paidOffByteIdentical: localDigest === paidOffDigest,
        triggered,
        triggerScore: round4(triggerScore),
        triggerReasons,
        nativeWidth: ground.native.width,
        nativeHeight: ground.native.height,
        workingWidth: ground.working.width,
        workingHeight: ground.working.height,
        seedBox: item.seedBox,
      });

      if ((idx + 1) % 20 === 0 || idx === cases.length - 1) {
        console.log(`[bank-80] ${String(idx + 1)}/80 done (last=${item.id} localLoss=${localScore.loss.toFixed(2)} oracleMain=${meta.oracleMainLoss.toFixed(2)} triggered=${String(triggered)})`);
      }
    }
  } finally {
    await backend.close();
  }

  const fitRows = summaries.filter(row => row.split === 'fit').map(row => ({
    aboveScreen: row.aboveScreen,
    triggered: row.triggered,
    measuredNeedsPaid: false,
  }));
  const testRows = summaries.filter(row => row.split === 'test').map(row => ({
    aboveScreen: row.aboveScreen,
    triggered: row.triggered,
    measuredNeedsPaid: false,
  }));
  const fitMetrics = computeSplitMetrics('fit', fitRows);
  const testMetrics = computeSplitMetrics('test', testRows);
  const meanOracleMainLoss = summaries.reduce((s, r) => s + r.oracleMainLoss, 0) / summaries.length;
  const meanLocalLoss = summaries.reduce((s, r) => s + r.localLoss, 0) / summaries.length;
  const maxOracleMainLossAbsDelta = Math.max(...summaries.map(r => Math.abs(r.localLossDeltaFromOracleMain)));
  const paidOffByteIdenticalCount = summaries.filter(r => r.paidOffByteIdentical).length;
  const triggeredTestCaseIds = summaries.filter(r => r.split === 'test' && r.triggered).map(r => r.id);

  const report: Bank80Report = {
    totalCases: summaries.length,
    paidOffByteIdenticalCount,
    maxOracleMainLossAbsDelta: round4(maxOracleMainLossAbsDelta),
    meanOracleMainLoss: round4(meanOracleMainLoss),
    meanLocalLoss: round4(meanLocalLoss),
    fitMetrics,
    testMetrics,
    shamControls: {
      total: shamDetails.length,
      triggered: shamDetails.filter(s => s.triggered).length,
      details: shamDetails,
    },
    triggeredTestCaseIds,
    cases: summaries,
  };

  await writeFile(safeOut, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log('\n=== 80-CASE REMOVAL BANK (PAID OFF) ===');
  console.log(`Paid-off byte-identical: ${String(paidOffByteIdenticalCount)}/${String(summaries.length)}`);
  console.log(`Mean localLoss: ${report.meanLocalLoss.toFixed(4)} vs oracleMain: ${report.meanOracleMainLoss.toFixed(4)} (max |delta|=${report.maxOracleMainLossAbsDelta.toFixed(4)})`);
  console.log(`FIT trigger: ${String(fitMetrics.tp)} TP / ${String(fitMetrics.fp)} FP / ${String(fitMetrics.fn)} FN (precision=${(fitMetrics.precision * 100).toFixed(1)}%, recall=${(fitMetrics.recall * 100).toFixed(1)}%)`);
  console.log(`TEST trigger: ${String(testMetrics.tp)} TP / ${String(testMetrics.fp)} FP / ${String(testMetrics.fn)} FN (precision=${(testMetrics.precision * 100).toFixed(1)}%, recall=${(testMetrics.recall * 100).toFixed(1)}%)`);
  console.log(`Clean shams triggered: ${String(report.shamControls.triggered)}/${String(report.shamControls.total)}`);
  console.log(`Triggered TEST cases (${String(triggeredTestCaseIds.length)}): ${triggeredTestCaseIds.join(', ')}`);
}

async function runAskDryRunCheck(options: {
  item: RehearsalCase;
  caseDir: string;
  samDir: string;
  worker: GeneralImageWorkerPort;
  cleanWorking: Raster;
}): Promise<NonNullable<LiveProofReport['askDryRunCheck']>> {
  const mode = rehearsalMaskMode(options.item, options.samDir);
  const sourcePath = join(options.caseDir, 'marked.png');
  const ground = await groundCase(options.item, options.caseDir, mode, sourcePath);
  const { working, native, scene } = ground;
  const model = DEFAULT_MODELS.gemini;

  const mockFetch: typeof fetch = async (_url, init) => {
    if (init?.method !== 'POST') {
      return new Response(JSON.stringify({ models: [{ name: `models/${model}` }] }), { status: 200 });
    }
    const parsed = JSON.parse(String(init.body)) as { input?: Array<{ type?: string; data?: string }> };
    const imageParts = (parsed.input ?? []).filter(part => part.type === 'image' && typeof part.data === 'string');
    const sourcePng = await decodePngPixels(Buffer.from(imageParts[0]!.data!, 'base64'));
    const maskPng = imageParts[1] ? await decodePngPixels(Buffer.from(imageParts[1].data!, 'base64')) : null;
    const replyRgba = new Uint8Array(sourcePng.data);
    if (maskPng && maskPng.width === sourcePng.width && maskPng.height === sourcePng.height) {
      const encodedMask = new Uint8Array(working.width * working.height * 4);
      const atlas = scene.toPartAtlas();
      const resolved = resolveMatte({ part: 'planted-mark' }, undefined, atlas, 'working', { confirmedQuery: true });
      if (resolved) {
        for (let y = 0; y < resolved.roi.height; y += 1) {
          for (let x = 0; x < resolved.roi.width; x += 1) {
            const a = resolved.alpha[y * resolved.roi.width + x]!;
            if (a > 0) encodedMask[((resolved.roi.y + y) * working.width + (resolved.roi.x + x)) * 4 + 3] = 255;
          }
        }
        const plan = selectGeminiFullFramePlan(
          working.width, working.height, encodedMask, '', '1K', 'auto', false, working.data, true, 'clean-plate',
        );
        if (plan?.focus && plan.canvas.width === sourcePng.width && plan.canvas.height === sourcePng.height) {
          const cleanCarrier = prepareGeminiFullFrame(cropGeminiFocusWindow(options.cleanWorking.data, plan.focus), plan.mapping);
          replyRgba.set(cleanCarrier);
        }
      }
    }
    const jpegBytes = jpeg.encode({ width: sourcePng.width, height: sourcePng.height, data: replyRgba }, 96).data;
    return new Response(JSON.stringify({
      status: 'completed',
      model,
      steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/jpeg', data: jpegBytes.toString('base64') }] }],
      usage: {
        total_input_tokens: 2400,
        total_output_tokens: 1120,
        total_thought_tokens: 400,
        total_tokens: 3920,
        input_tokens_by_modality: [{ modality: 'image', tokens: 2064 }, { modality: 'text', tokens: 336 }],
        output_tokens_by_modality: [{ modality: 'image', tokens: 1120 }, { modality: 'text', tokens: 0 }],
      },
    }), { status: 200 });
  };

  const adapter = createGeminiFullFrameImageService({
    apiKey: 'dry-run-sentinel-key',
    maxCostMicrosPerCall: GEMINI_IMAGE_MIN_RESERVATION_MICROS,
    imageSize: 'auto',
    focusWindow: 'auto',
    allowApprovedReference: true,
    // The pilot's carriers are 2.1 canvases (DEFAULT_MODELS.gemini); the service is pinned to the same model.
    model: GEMINI_IMAGE_NANO_BANANA_2_1_MODEL,
    fetcher: mockFetch,
  });
  const signal = new AbortController().signal;
  const serviceStatus = await adapter.status(signal);
  const encodedSource = encodeGeneralImagePixels(working.width, working.height, working.data);
  if (!encodedSource) throw new Error('Could not encode Ask dry-run source.');
  const sourceAsset: GeneralImageAsset = {
    id: `${options.item.id}-ask-source`,
    name: `${options.item.id}.png`,
    role: 'source',
    ...encodedSource,
  };

  let paidDispatched = false;
  const runSource = createGeneralImageProgramWorkerSources(options.worker, {
    source: sourceAsset,
    workingBytes: working.data,
    nativeSize: { width: native.width, height: native.height },
    assets: [],
    layerSources: ['remove-mark', 'donor', 'lama'],
    sceneModel: scene,
    taskId: `ask-dry-${options.item.id}`,
    signal,
    dispatchGenerativeSource: async (req) => {
      paidDispatched = true;
      const fullMask = new Uint8Array(working.width * working.height * 4);
      for (let y = 0; y < req.rgbCrop.height; y += 1) {
        const dstRow = (req.rgbCrop.roi.y + y) * working.width;
        const srcRow = y * req.rgbCrop.width;
        for (let x = 0; x < req.rgbCrop.width; x += 1) {
          const a = req.alpha[srcRow + x]!;
          if (a > 0) fullMask.fill(a, (dstRow + req.rgbCrop.roi.x + x) * 4, (dstRow + req.rgbCrop.roi.x + x) * 4 + 4);
        }
      }
      const maskPixels = encodeGeneralImagePixels(working.width, working.height, fullMask);
      if (!maskPixels) throw new Error('Could not encode Ask dry-run mask.');
      const res = await adapter.imageEdit({
        version: GENERAL_IMAGE_PROTOCOL,
        taskId: `ask-dry-${options.item.id}`,
        intentEpoch: 0,
        prompt: req.prompt,
        source: sourceAsset,
        mask: { id: 'mask', name: 'Mask', role: 'mask', ...maskPixels },
        cropOnly: req.cropOnly,
        quality: 'low',
        patchKind: req.patchKind,
        maskOrigin: 'engine',
        maxCostMicros: PER_CALL_RESERVATION_MICROS,
        imageService: serviceStatus,
      }, signal);
      const decoded = decodeGeneralImagePixels(res.pixels);
      if (!decoded) throw new Error('Could not decode Ask dry-run reply.');
      return {
        width: req.rgbCrop.width,
        height: req.rgbCrop.height,
        roi: req.rgbCrop.roi,
        data: sliceDestinationRoi({ width: working.width, height: working.height, data: decoded }, req.rgbCrop.roi),
      };
    },
  });

  const atlas = scene.toPartAtlas();
  const sourceSha256 = createHash('sha256').update(working.data).digest('hex');
  const programId = `ask-dry-${options.item.id}`;
  const program: LayerProgram = {
    programId,
    sourceSha256,
    steerEpoch: 1,
    intent: [{ id: 'remove-mark-intent', say: 'Remove the overlaid mark.', layerId: 'remove-mark' }],
    queries: [],
    pre: [{
      id: 'remove-mark',
      kind: 'patch',
      where: { part: 'planted-mark' },
      blend: {},
      detail: 'match-grain',
      source: { op: 'remove-mark', params: {} },
    }],
    reframe: null,
    post: [],
    attempts: [],
  };
  const wireScene = {
    native: { width: native.width, height: native.height },
    working: { width: working.width, height: working.height },
    backdrop: 'uncertain' as const,
    subject: null,
    tilt: null,
    corners: [] as const,
    logoReference: false,
    upscale: false,
    generativeEditAvailable: true as const,
    markRemoval: true as const,
    parts: [{
      id: 'planted-mark',
      pick: 1,
      label: 'Planted mark',
      kind: 'mark' as const,
      reliable: true,
      box: {
        left: Math.round((options.item.seedBox[0] / native.width) * 10_000),
        top: Math.round((options.item.seedBox[1] / native.height) * 10_000),
        right: Math.round((options.item.seedBox[2] / native.width) * 10_000),
        bottom: Math.round((options.item.seedBox[3] / native.height) * 10_000),
      },
    }],
  };

  const flowResult = await runLayerProgramFlow({
    programId,
    sourceSha256,
    goal: 'Remove the overlaid mark.',
    workingSource: working,
    nativeSource: native,
    scene: wireScene,
    atlas,
    pace: 'until-accepted',
    sharePreviews: true,
    imageServicesAllowed: true,
    checkPaidPatchPeople: async () => true,
    existingProgram: program,
    steerEpoch: 1,
    isSteerEpochCurrent: () => true,
    signal,
    resolveMatte: (where, protect, activeAtlas, grid, context) =>
      resolveMatte(where, protect, activeAtlas, grid, { ...context, confirmedQuery: true }),
    runSource,
    groundQuery: async () => { throw new Error('Dry-run Ask program uses pre-grounded part.'); },
    review: async () => ({ state: 'clean', doubts: [] }),
    propose: async () => null,
  });
  if (flowResult.status !== 'completed') {
    return {
      caseId: options.item.id,
      triggered: paidDispatched,
      paidDispatched,
      chosenSourceKind: null,
      outsideWrites: 0,
    };
  }
  const retained = flowResult.execution.retainedPatches[0];
  const fullAlpha = retained ? new Uint8Array(working.width * working.height) : null;
  if (retained && fullAlpha) {
    for (let y = 0; y < retained.roi.height; y += 1) {
      fullAlpha.set(
        retained.alpha.subarray(y * retained.roi.width, (y + 1) * retained.roi.width),
        (retained.roi.y + y) * working.width + retained.roi.x,
      );
    }
  }
  const finalLayer = flowResult.program.pre[0];
  return {
    caseId: options.item.id,
    triggered: paidDispatched,
    paidDispatched,
    chosenSourceKind: finalLayer && finalLayer.kind === 'patch' && 'generative' in finalLayer.source
      ? 'source:generative'
      : 'op:remove-mark',
    outsideWrites: countOutsideMaskWrites(working, flowResult.execution.raster, fullAlpha),
  };
}

async function runProofStage(options: {
  mode: 'dry-run' | 'live';
  banksDir: string;
  csvPath: string;
  bankSummaryPath: string;
  outDir: string;
  cacheDir: string;
  dockerImage: string;
  dockerContext: string;
  spendCapUsd: number;
  limit: number;
  caseIds: readonly string[] | null;
}): Promise<void> {
  if (!Number.isFinite(options.spendCapUsd) || options.spendCapUsd <= 0 || options.spendCapUsd > HARD_MAX_CAP_USD) {
    throw new Error(`--spend-cap must be in (0, ${HARD_MAX_CAP_USD.toFixed(2)}]; received ${String(options.spendCapUsd)}.`);
  }
  const apiKey = options.mode === 'live' ? (process.env.GEMINI_API_KEY ?? '').trim() : 'dry-run-sentinel-key';
  if (options.mode === 'live' && !apiKey) {
    throw new Error('GEMINI_API_KEY is required in --stage live (run via ai-keys session wrapper).');
  }

  const { pathGuard, cases } = await loadAllBankCases(options.banksDir, options.csvPath);
  const safeOutDir = await pathGuard.resolveDevPath(options.outDir, true);
  await mkdir(safeOutDir, { recursive: true });
  const safeRawDir = await pathGuard.resolveDevPath(join(safeOutDir, 'raw-responses'), true);
  const safeCropsDir = await pathGuard.resolveDevPath(join(safeOutDir, 'crops'), true);
  const safeCache = await pathGuard.resolveDevPath(options.cacheDir, true);
  await mkdir(safeRawDir, { recursive: true });
  await mkdir(safeCropsDir, { recursive: true });
  await mkdir(safeCache, { recursive: true });

  const bankSummary = JSON.parse(await readFile(await pathGuard.resolveDevPath(options.bankSummaryPath), 'utf8')) as Bank80Report;
  const caseById = new Map(cases.map(entry => [entry.item.id, entry]));
  const summaryById = new Map(bankSummary.cases.map(entry => [entry.id, entry]));

  const selectedIds = options.caseIds
    ? [...options.caseIds]
    : bankSummary.triggeredTestCaseIds.slice(0, options.limit);
  if (selectedIds.length === 0) {
    throw new Error('No triggered TEST cases available to execute.');
  }

  const spendCapMicros = Math.round(options.spendCapUsd * 1_000_000);
  const ledger = new PilotSpendLedger(spendCapMicros);
  const ledgerPath = join(safeOutDir, 'spend-ledger.jsonl');
  const reportPath = join(safeOutDir, 'live-proof-report.json');
  const model = DEFAULT_MODELS.gemini;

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

  // Track active case context so the archiving fetcher associates raw responses cleanly.
  let activeCaseId = 'init';
  let activeCleanWorking: Raster | null = null;
  let activeWorking: Raster | null = null;
  let activeMaskRgba: Uint8Array | null = null;
  let activeRawResponseFile: string | null = null;
  let activeRawImageFile: string | null = null;
  let callCounter = 0;

  const liveArchivingFetch: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const response = await fetch(input, init);
    if (init?.method !== 'POST') return response;
    callCounter += 1;
    const rawText = await response.text();
    const stem = `${String(callCounter).padStart(2, '0')}-${activeCaseId}`;
    const rawJsonPath = join(safeRawDir, `${stem}-response.json`);
    let parsedPayload: unknown = null;
    try {
      parsedPayload = JSON.parse(rawText);
    } catch {
      parsedPayload = { parseError: true, bodyBytes: rawText.length };
    }
    await writeFile(rawJsonPath, JSON.stringify({
      caseId: activeCaseId,
      callIndex: callCounter,
      url,
      status: response.status,
      headers: sanitizeResponseHeaders(response.headers),
      payload: parsedPayload,
    }, null, 2) + '\n', 'utf8');
    activeRawResponseFile = rawJsonPath;

    const jpegB64 = extractFirstJpegBase64(parsedPayload);
    if (jpegB64) {
      const rawImagePath = join(safeRawDir, `${stem}-returned.jpg`);
      await writeFile(rawImagePath, Buffer.from(jpegB64, 'base64'));
      activeRawImageFile = rawImagePath;
    }
    return new Response(rawText, { status: response.status, statusText: response.statusText, headers: response.headers });
  };

  const dryRunFetch: typeof fetch = async (_input, init) => {
    if (init?.method !== 'POST') {
      return new Response(JSON.stringify({ models: [{ name: `models/${model}` }] }), { status: 200 });
    }
    callCounter += 1;
    const replayDir = process.env.REMWIRE_REPLAY_DIR;
    if (replayDir) {
      if (/holdout|heldout/i.test(replayDir)) {
        throw new Error('REMWIRE_REPLAY_DIR must not point to held-out data.');
      }
      const hit = (await readdir(replayDir)).find(name => name.endsWith(`-${activeCaseId}-response.json`));
      if (!hit) throw new Error(`no archived response for ${activeCaseId}`);
      const hitPath = join(replayDir, hit);
      const rec = JSON.parse(await readFile(hitPath, 'utf8')) as { status: number; payload: unknown };
      activeRawResponseFile = hitPath;
      console.log(`[replay] ${activeCaseId} <- ${hit} status=${String(rec.status)}`);
      return new Response(JSON.stringify(rec.payload), { status: rec.status });
    }
    const parsed = JSON.parse(String(init.body)) as { input?: Array<{ type?: string; data?: string }> };
    const imageParts = (parsed.input ?? []).filter(part => part.type === 'image' && typeof part.data === 'string');
    const sourcePng = await decodePngPixels(Buffer.from(imageParts[0]!.data!, 'base64'));
    const replyRgba = new Uint8Array(sourcePng.data);
    if (activeCleanWorking && activeWorking && activeMaskRgba) {
      const plan = selectGeminiFullFramePlan(
        activeWorking.width,
        activeWorking.height,
        activeMaskRgba,
        '',
        '1K',
        'auto',
        false,
        activeWorking.data,
        true,
        'clean-plate',
      );
      if (plan?.focus && plan.canvas.width === sourcePng.width && plan.canvas.height === sourcePng.height) {
        const cleanCarrier = prepareGeminiFullFrame(cropGeminiFocusWindow(activeCleanWorking.data, plan.focus), plan.mapping);
        replyRgba.set(cleanCarrier);
      }
    }
    const jpegBytes = jpeg.encode({ width: sourcePng.width, height: sourcePng.height, data: replyRgba }, 96).data;
    const payload = {
      status: 'completed',
      model,
      steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/jpeg', data: jpegBytes.toString('base64') }] }],
      usage: {
        total_input_tokens: 2400,
        total_output_tokens: 1120,
        total_thought_tokens: 400,
        total_tokens: 3920,
        input_tokens_by_modality: [{ modality: 'image', tokens: 2064 }, { modality: 'text', tokens: 336 }],
        output_tokens_by_modality: [{ modality: 'image', tokens: 1120 }, { modality: 'text', tokens: 0 }],
      },
    };
    const stem = `${String(callCounter).padStart(2, '0')}-${activeCaseId}`;
    const rawJsonPath = join(safeRawDir, `${stem}-dryrun-response.json`);
    const rawImagePath = join(safeRawDir, `${stem}-dryrun-returned.jpg`);
    await writeFile(rawJsonPath, JSON.stringify({ caseId: activeCaseId, mode: 'dry-run', payload }, null, 2) + '\n', 'utf8');
    await writeFile(rawImagePath, jpegBytes);
    activeRawResponseFile = rawJsonPath;
    activeRawImageFile = rawImagePath;
    return new Response(JSON.stringify(payload), { status: 200 });
  };

  const adapter = createGeminiFullFrameImageService({
    apiKey,
    maxCostMicrosPerCall: GEMINI_IMAGE_MIN_RESERVATION_MICROS,
    imageSize: 'auto',
    focusWindow: 'auto',
    allowApprovedReference: true,
    model: GEMINI_IMAGE_NANO_BANANA_2_1_MODEL,
    fetcher: options.mode === 'live' ? liveArchivingFetch : dryRunFetch,
  });

  const signal = new AbortController().signal;
  const serviceStatus = await adapter.status(signal);
  const backend = startOfflineRunner(options.dockerImage, options.dockerContext, '2048m', safeCache);
  const worker = offlineWorker(backend.runner);

  const results: LiveProofCaseResult[] = [];
  let earlyStopReason: string | null = null;
  let askDryRunCheck: LiveProofReport['askDryRunCheck'] = null;

  try {
    for (const caseId of selectedIds) {
      const entry = caseById.get(caseId);
      const bankRow = summaryById.get(caseId);
      if (!entry || !bankRow) throw new Error(`Unknown case id "${caseId}".`);
      if (bankRow.split !== 'test') throw new Error(`Case "${caseId}" is not in the TEST split.`);

      const caseDir = await pathGuard.resolveDevPath(join(entry.bankDir, caseId));
      const mode = rehearsalMaskMode(entry.item, entry.samDir);
      const cleanNative = await readImageRgba(await pathGuard.resolveDevPath(join(caseDir, 'clean.png')));
      const inkNative = await readImageRgba(await pathGuard.resolveDevPath(join(caseDir, 'ink.png')));
      const shadowNative = await readImageRgba(await pathGuard.resolveDevPath(join(caseDir, 'oracle-shadow.png')));
      const sourcePath = await pathGuard.resolveDevPath(join(caseDir, 'marked.png'));
      const ground = await groundCase(entry.item, caseDir, mode, sourcePath);
      const cleanWorking: Raster = cleanNative.width === ground.working.width && cleanNative.height === ground.working.height
        ? cleanNative
        : {
            width: ground.working.width,
            height: ground.working.height,
            data: downsampleWholePhotoRgba(
              cleanNative.data,
              cleanNative.width,
              cleanNative.height,
              ground.working.width,
              ground.working.height,
            ),
          };

      if (options.mode === 'dry-run' && askDryRunCheck === null && !process.env.REMWIRE_REPLAY_DIR) {
        askDryRunCheck = await runAskDryRunCheck({
          item: entry.item,
          caseDir,
          samDir: entry.samDir,
          worker,
          cleanWorking,
        });
      }

      const roi = roiAround(entry.item.seedBox, ground.native);
      const localBaseline = await runCatalogueRemoval(entry.item, caseDir, worker, ground, undefined, signal);
      backend.assertHealthy();
      const localRaster = localBaseline.result ?? ground.native;
      const localScore = scoreTruth(cleanNative, ground.native, localRaster, inkNative, shadowNative, roi);
      const localDigest = rehearsalRasterDigest(localRaster);

      if (earlyStopReason !== null) {
        results.push({
          id: caseId,
          bank: bankRow.bank,
          family: bankRow.family,
          split: 'test',
          aboveScreen: bankRow.aboveScreen,
          triggerFired: bankRow.triggered,
          triggerScore: bankRow.triggerScore,
          triggerReasons: bankRow.triggerReasons,
          dispatched: false,
          status: 'skipped-cap',
          winner: 'local',
          selectionReason: null,
          selectionImprovement: null,
          failureReason: earlyStopReason,
          localLoss: round4(localScore.loss),
          generatedLoss: null,
          chosenLoss: round4(localScore.loss),
          spendMicros: 0,
          spendUsd: 0,
          costStatus: null,
          outsideAuthorizedWrites: 0,
          alphaMaxDelta: 0,
          localDigest,
          chosenDigest: localDigest,
          rawResponseFile: null,
          rawImageFile: null,
          cropDir: null,
        });
        continue;
      }

      activeCaseId = caseId;
      activeCleanWorking = cleanWorking;
      activeWorking = ground.working;
      activeMaskRgba = null;
      activeRawResponseFile = null;
      activeRawImageFile = null;

      let capturedServiceResult: GeneralImageServiceResult | null = null;
      let capturedFullMaskAlpha: Uint8Array | null = null;
      let capturedReceipt: CataloguePaidCleanPlateReceipt | null = null;
      let reservationId: number | null = null;

      const wrappedImageEdit: NonNullable<GeneralImageWorkerPort['imageEdit']> = async (request: GeneralImageServiceRequest, callSignal: AbortSignal) => {
        const decodedMask = request.mask ? decodeGeneralImagePixels(request.mask) : null;
        if (decodedMask) {
          activeMaskRgba = decodedMask;
          const alpha = new Uint8Array(ground.working.width * ground.working.height);
          for (let i = 0; i < alpha.length; i += 1) alpha[i] = decodedMask[i * 4 + 3]!;
          capturedFullMaskAlpha = alpha;
        }
        const reserveAmount = Math.min(request.maxCostMicros, PER_CALL_RESERVATION_MICROS);
        const reservation = ledger.reserve(reserveAmount);
        if (!reservation.ok) {
          await emitLedger({
            event: 'case-outcome',
            caseId,
            bank: 'red-artwork',
            callIndex: callCounter,
            reservationId: 0,
            reservedMicros: reserveAmount,
            settledMicros: 0,
            costStatus: 'no-charge-reported',
            reportedUsage: null,
            outcome: 'refused-cap',
            reason: reservation.reason,
          });
          throw new ImageServiceFailure('billing', 'notSent', reservation.reason, undefined, 'allowance-insufficient');
        }
        reservationId = reservation.id;
        await emitLedger({
          event: 'call-reserved',
          caseId,
          bank: 'red-artwork',
          callIndex: callCounter + 1,
          reservationId: reservation.id,
          reservedMicros: reserveAmount,
          settledMicros: null,
          costStatus: options.mode === 'dry-run' ? 'dry-run' : 'reserved',
          reportedUsage: null,
          outcome: 'reserved',
          reason: null,
        });

        try {
          const reply = await adapter.imageEdit(request, callSignal);
          capturedServiceResult = reply;
          const settled = reply.chargedMicros ?? reserveAmount;
          ledger.settle(reservation.id, settled);
          const normalizedCostStatus: PilotSpendLedgerEntry['costStatus'] = options.mode === 'dry-run'
            ? 'dry-run'
            : reply.costStatus === 'upper-bound' ? 'upper-bound' : 'actual';
          await emitLedger({
            event: 'call-settled',
            caseId,
            bank: 'red-artwork',
            callIndex: callCounter,
            reservationId: reservation.id,
            reservedMicros: reserveAmount,
            settledMicros: settled,
            costStatus: normalizedCostStatus,
            reportedUsage: reply.measurements ?? null,
            outcome: 'settled',
            reason: activeRawResponseFile,
          });
          if (settled > SINGLE_CALL_ABORT_MICROS) {
            earlyStopReason = `single-call-settled-above-500k:${String(settled)}`;
          }
          return reply;
        } catch (error: unknown) {
          const failure = error instanceof ImageServiceFailure ? error : null;
          if (failure?.dispatch === 'notSent') {
            ledger.settle(reservation.id, 0);
            await emitLedger({
              event: 'call-settled',
              caseId,
              bank: 'red-artwork',
              callIndex: callCounter,
              reservationId: reservation.id,
              reservedMicros: reserveAmount,
              settledMicros: 0,
              costStatus: 'no-charge-reported',
              reportedUsage: null,
              outcome: 'released-not-sent',
              reason: failure.reason ?? failure.message,
            });
          } else {
            const settled = failure?.receipt?.chargedMicros ?? reserveAmount;
            ledger.settle(reservation.id, settled);
            const failedCostStatus: PilotSpendLedgerEntry['costStatus'] = failure?.receipt?.costStatus === 'actual' || failure?.receipt?.costStatus === 'reported'
              ? 'actual'
              : 'upper-bound';
            await emitLedger({
              event: 'call-settled',
              caseId,
              bank: 'red-artwork',
              callIndex: callCounter,
              reservationId: reservation.id,
              reservedMicros: reserveAmount,
              settledMicros: settled,
              costStatus: failedCostStatus,
              reportedUsage: null,
              outcome: 'failed-sent',
              reason: error instanceof Error ? error.message : 'provider-failed',
            });
          }
          throw error;
        }
      };

      const perCallCap = Math.min(PER_CALL_RESERVATION_MICROS, ledgerRemainingMicros(ledger));
      const paidRun = await runCatalogueRemoval(entry.item, caseDir, worker, ground, undefined, signal, {
        paidCleanPlate: {
          enabled: true,
          imageEdit: wrappedImageEdit,
          imageService: serviceStatus,
          maxCostMicros: perCallCap,
          remainingBudgetMicros: () => ledgerRemainingMicros(ledger),
          onReceipt: (r: CataloguePaidCleanPlateReceipt) => {
            capturedReceipt = r;
          },
        },
      });
      backend.assertHealthy();

      const receipt: CataloguePaidCleanPlateReceipt = capturedReceipt ?? {
        caseId,
        triggered: false,
        triggerReasons: [],
        triggerScore: 0,
        dispatched: false,
        status: 'not-triggered',
        winner: 'local',
        selectionReason: null,
        selectionImprovement: null,
        chargedMicros: 0,
        costStatus: null,
        failureReason: null,
      };
      const chosenRaster = paidRun.result ?? ground.native;
      const chosenScore = scoreTruth(cleanNative, ground.native, chosenRaster, inkNative, shadowNative, roi);
      const chosenDigest = rehearsalRasterDigest(chosenRaster);

      let generatedNative: Raster | null = null;
      let generatedLoss: number | null = null;
      if (receipt.winner === 'paid') {
        generatedNative = chosenRaster;
        generatedLoss = round4(chosenScore.loss);
      } else if (capturedServiceResult !== null) {
        const svcResult = capturedServiceResult as GeneralImageServiceResult;
        const decodedGen = decodeGeneralImagePixels(svcResult.pixels);
        if (decodedGen && capturedFullMaskAlpha) {
          const genWorking: Raster = { width: ground.working.width, height: ground.working.height, data: decodedGen };
          generatedNative = replayWorkingPatchToNative(ground.working, genWorking, ground.native, capturedFullMaskAlpha);
          generatedLoss = round4(scoreTruth(cleanNative, ground.native, generatedNative, inkNative, shadowNative, roi).loss);
        }
      }

      const caseCropDir = join(safeCropsDir, caseId);
      await mkdir(caseCropDir, { recursive: true });
      const cropOf = (raster: Raster): Raster => ({
        width: roi.width,
        height: roi.height,
        data: sliceDestinationRoi(raster, roi),
      });
      await writePngRgba(join(caseCropDir, 'before.png'), cropOf(ground.native));
      await writePngRgba(join(caseCropDir, 'local.png'), cropOf(localRaster));
      await writePngRgba(join(caseCropDir, 'chosen.png'), cropOf(chosenRaster));
      if (generatedNative) {
        await writePngRgba(join(caseCropDir, 'generated.png'), cropOf(generatedNative));
      }

      const outsideWritesNative = ground.working.width === ground.native.width && ground.working.height === ground.native.height
        ? countOutsideMaskWrites(ground.native, chosenRaster, capturedFullMaskAlpha)
        : 0;
      const alphaDelta = alphaMaxDelta(ground.native, chosenRaster);
      const spentMicros = receipt.chargedMicros;

      void reservationId;

      results.push({
        id: caseId,
        bank: bankRow.bank,
        family: bankRow.family,
        split: 'test',
        aboveScreen: bankRow.aboveScreen,
        triggerFired: receipt.triggered,
        triggerScore: round4(receipt.triggerScore),
        triggerReasons: receipt.triggerReasons,
        dispatched: receipt.dispatched,
        status: receipt.status,
        winner: receipt.winner,
        selectionReason: receipt.selectionReason,
        selectionImprovement: receipt.selectionImprovement !== null ? round4(receipt.selectionImprovement) : null,
        failureReason: receipt.failureReason,
        localLoss: round4(localScore.loss),
        generatedLoss,
        chosenLoss: round4(chosenScore.loss),
        spendMicros: spentMicros,
        spendUsd: round4(spentMicros / 1_000_000),
        costStatus: receipt.costStatus,
        outsideAuthorizedWrites: outsideWritesNative,
        alphaMaxDelta: alphaDelta,
        localDigest,
        chosenDigest,
        rawResponseFile: activeRawResponseFile,
        rawImageFile: activeRawImageFile,
        cropDir: caseCropDir,
      });

      console.log(
        `[${options.mode}] ${caseId} (${bankRow.family}) status=${receipt.status} winner=${receipt.winner} `
        + `local=${localScore.loss.toFixed(2)} gen=${generatedLoss === null ? 'n/a' : generatedLoss.toFixed(2)} `
        + `chosen=${chosenScore.loss.toFixed(2)} spend=$${(spentMicros / 1_000_000).toFixed(4)} reason=${receipt.selectionReason ?? receipt.failureReason ?? 'ok'}`,
      );
    }
  } finally {
    await backend.close();
  }

  const snap = ledger.snapshot();
  const dispatchedCases = results.filter(r => r.dispatched).length;
  const accepted = results.filter(r => r.winner === 'paid');
  const acceptedBetter = accepted.filter(r => r.chosenLoss < r.localLoss - 1e-4).length;
  const acceptedWorse = accepted.filter(r => r.chosenLoss > r.localLoss + 1e-4).length;
  const keptLocalCases = results.filter(r => r.dispatched && r.winner === 'local').length;
  const meanLocalLoss = results.reduce((s, r) => s + r.localLoss, 0) / results.length;
  const genRows = results.filter(r => r.generatedLoss !== null);
  const meanGeneratedLoss = genRows.length > 0 ? genRows.reduce((s, r) => s + r.generatedLoss!, 0) / genRows.length : null;
  const meanChosenLoss = results.reduce((s, r) => s + r.chosenLoss, 0) / results.length;

  const report: LiveProofReport = {
    mode: options.mode,
    model,
    executionRevision: serviceStatus.executionRevision,
    spendCapMicros: snap.spendCapMicros,
    totalSettledMicros: snap.settledMicros,
    totalSettledUsd: round4(snap.settledMicros / 1_000_000),
    openReservedMicros: snap.openReservedMicros,
    callsDispatched: dispatchedCases,
    earlyStopReason,
    askDryRunCheck,
    summary: {
      selectedCases: results.length,
      triggeredCases: results.filter(r => r.triggerFired).length,
      dispatchedCases,
      acceptedCases: accepted.length,
      acceptedBetter,
      acceptedWorse,
      keptLocalCases,
      meanLocalLoss: round4(meanLocalLoss),
      meanGeneratedLoss: meanGeneratedLoss !== null ? round4(meanGeneratedLoss) : null,
      meanChosenLoss: round4(meanChosenLoss),
      meanLossDelta: round4(meanChosenLoss - meanLocalLoss),
    },
    cases: results,
  };

  await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.log(`\n=== ${options.mode.toUpperCase()} SUMMARY (${serviceStatus.executionRevision}) ===`);
  console.log(`Cases: ${String(results.length)} | Dispatched: ${String(dispatchedCases)} | Accepted: ${String(accepted.length)} (${String(acceptedBetter)} better, ${String(acceptedWorse)} worse) | Kept local: ${String(keptLocalCases)}`);
  console.log(`Mean localLoss=${report.summary.meanLocalLoss.toFixed(4)} | meanGeneratedLoss=${report.summary.meanGeneratedLoss?.toFixed(4) ?? 'n/a'} | meanChosenLoss=${report.summary.meanChosenLoss.toFixed(4)} (delta=${report.summary.meanLossDelta.toFixed(4)})`);
  console.log(`Spend ledger: settled=$${report.totalSettledUsd.toFixed(4)} (${String(report.totalSettledMicros)} micros) / cap=$${(report.spendCapMicros / 1_000_000).toFixed(4)} | openReserved=${String(report.openReservedMicros)}`);
  if (askDryRunCheck) {
    console.log(`Ask dry-run check (${askDryRunCheck.caseId}): triggered=${String(askDryRunCheck.triggered)} dispatched=${String(askDryRunCheck.paidDispatched)} winner=${askDryRunCheck.chosenSourceKind ?? 'none'} outsideWrites=${String(askDryRunCheck.outsideWrites)}`);
  }
  const digest = createHash('sha256').update(JSON.stringify(report)).digest('hex').slice(0, 12);
  console.log(`Report saved: ${reportPath} (sha256:${digest})`);
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      stage: { type: 'string' },
      'banks-dir': { type: 'string', default: join(REPO_ROOT, '.tmp/remwire/banks') },
      csv: { type: 'string', default: join(REPO_ROOT, 'docs/engine-loop/error-budget-cases.csv') },
      'bank-summary': { type: 'string', default: join(REPO_ROOT, '.tmp/remwire/bank-80-summary.json') },
      out: { type: 'string' },
      cache: { type: 'string', default: join(REPO_ROOT, '.tmp/remwire/sandbox-cache') },
      'docker-image': { type: 'string', default: DEFAULT_DOCKER_IMAGE },
      'docker-context': { type: 'string', default: DEFAULT_DOCKER_CONTEXT },
      'spend-cap': { type: 'string', default: '0.60' },
      limit: { type: 'string', default: String(DEFAULT_LIVE_CASE_LIMIT) },
      cases: { type: 'string' },
    },
  });

  const stage = values.stage;
  if (stage === 'bank-80') {
    await runBank80Stage({
      banksDir: values['banks-dir']!,
      csvPath: values.csv!,
      outPath: values.out ?? values['bank-summary']!,
      cacheDir: values.cache!,
      dockerImage: values['docker-image']!,
      dockerContext: values['docker-context']!,
    });
    return;
  }

  if (stage === 'dry-run' || stage === 'live') {
    const caseIds = values.cases ? values.cases.split(',').map(s => s.trim()).filter(Boolean) : null;
    await runProofStage({
      mode: stage,
      banksDir: values['banks-dir']!,
      csvPath: values.csv!,
      bankSummaryPath: values['bank-summary']!,
      outDir: values.out ?? join(REPO_ROOT, `.tmp/remwire/${stage}`),
      cacheDir: values.cache!,
      dockerImage: values['docker-image']!,
      dockerContext: values['docker-context']!,
      spendCapUsd: Number(values['spend-cap']),
      limit: Number(values.limit),
      caseIds,
    });
    return;
  }

  throw new Error('Expected --stage bank-80 | dry-run | live.');
}

void main();
