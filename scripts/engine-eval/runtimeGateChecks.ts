/** Core checks and pure evaluators for the pre-merge offline runtime gate. */
import { execFile } from 'node:child_process';
import { lstat, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, parse, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import jpeg from 'jpeg-js';
import { runLayerProgramFlow } from '@/automationRuntime/generalImage/layerProgramFlow';
import type { PartAtlas, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { decontaminateMatteRim } from '@/lib/automation/generalImage/matteEdge';
import {
  alignCandidateToSourceOutsideMask,
  createCanonicalApprovedRegion,
  GeneralImagePixelLockViolationError,
  inwardFeatherWeights,
  verifyCandidatePixelLock,
  verifyDocumentStripsAgainstCanonicalRegion,
} from '@/lib/automation/generalImage/pixelLock';
import { bytesToBase64, decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageExperimentRequest } from '@/lib/automation/generalImage/protocol';
import { synthesizeVerdict } from '@/lib/automation/generalImage/reviewContract';
import { screenedPoissonBlend } from '@/lib/automation/generalImage/screenedPoissonBlend';
import { runSourceWithContext, SourceUnavailableError } from '@/lib/automation/generalImage/sources';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageExperimentOutcome } from '@/lib/automation/generalImage/types';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { srgbLuma709 } from '@/lib/marketplace/color';
import { resolveIsolatedPython } from '../gate/pythonRuntime.mjs';
import { composePaidCarrierResult } from '../generalImageWorker/composePaidCarrierResult';
import { cropGeminiFocusWindow, prepareGeminiFullFrame, registerGeminiCarrierFrame } from '../generalImageWorker/geminiFrameMapping';
import { createGeminiFullFrameImageService, GEMINI_IMAGE_DEFAULT_MODEL, selectGeminiFullFramePlan } from '../generalImageWorker/geminiImageService';
import { createImageProviderFallback } from '../generalImageWorker/imageProviderFallback';
import { executeWorkerLayerSource } from '../generalImageWorker/layerSourceExecutor';
import { createOpenAIImageService, planOpenAIFocusWindow } from '../generalImageWorker/openAIImageService';
import { prepareGeneralImageProgram } from '../generalImageWorker/pythonPreludes';
import { GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, qualifiedGeneralImagePythonTools } from '../generalImageWorker/pythonToolContext';
import type { GeneralImageComputeRunner } from '../generalImageWorker/service';
import { loadPaidCarrierCassette, replayPaidCarrierCassette } from './paidCarrierCassette';
import { collectCoreFlowGuardCounters, CORE_FLOW_GUARD_IDS } from './guardCensusCoreFlow';
import {
  CENSUS_EXECUTION_TARGETS,
  ratchetCounterIssues,
  type GuardCeilings,
  type GuardRatchetFloorSpec,
} from './guardRatchet';
import { generateBank, PAID_CARRIER_BANK_DIR, PAID_CARRIER_BANK_MANIFEST, type BankManifestEntry } from './generatePaidCarrierCassetteBank';
import { fixtureFor, matrixRecipes } from './neighbourAttackCases';
import { auditNeighbourRung, hasNeighbourViolation } from './neighbourAttackHarness';
import { competitionRecipes, retryRecipes, runNeighbourRepair } from './neighbourAttackHost';
import { auditPaidNeighbours, paidNeighbourIds } from './paidNeighbourAttacks';
import { runPaidPipelineDryRun } from './paidPipelineDryRun';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Check ids, results and paths — Check ids, result shapes, subset ids, the development-path guard, Python resolution and timing.
//   2. Receipt evaluation — Insertion, damage-repair and blocked-verdict receipt checks.
//   3. Subset and turn-1 checks — Insertion and damage subsets and the turn-1 local-first and crop-hold check.
//   4. Worker and paid-carrier check — The Python exec driver, boundary measures and the worker plus paid-carrier check.
//   5. Typecheck, cassette and ratchet checks — Scripts typecheck, cassette replay, the paid dry run and the live guard ratchet.
//   6. Runner — Runs the selected checks within the budget and summarises them.
// Search for "── N." to jump. Readers that parse this file as text: none.

// ── 1. Check ids, results and paths ──────────────────────────────────────────
const exec = promisify(execFile);

export const RUNTIME_GATE_CHECK_IDS = [
  'insertion-blend-subset',
  'damage-repair-subset',
  'turn1-local-first-and-crop-hold',
  'worker-and-paid-carrier-entrypoints',
  'typecheck-scripts',
  'guard-ratchet',
  'paid-carrier-cassette-replay',
  'paid-pipeline-dry-run',
] as const;

export type RuntimeGateCheckId = typeof RUNTIME_GATE_CHECK_IDS[number];

export interface RuntimeGateCheckResult {
  readonly id: RuntimeGateCheckId;
  readonly passed: boolean;
  readonly elapsedSeconds: number;
  readonly reason: string | null;
  readonly executed: Readonly<Record<string, number>>;
  readonly metrics: Readonly<Record<string, number | string | boolean | null>>;
}

export interface RuntimeGateSummary {
  readonly schema: 1;
  readonly verdict: 'ready' | 'blocked';
  readonly passed: boolean;
  readonly revision: string;
  readonly mainRevision: string;
  readonly elapsedSeconds: number;
  readonly budgetSeconds: number;
  readonly paidCalls: 0;
  readonly networkCalls: 0;
  readonly checks: readonly RuntimeGateCheckResult[];
  readonly failures: readonly string[];
}

export const INSERTION_SUBSET_IDS = [
  '00-surface-graphic-add-0',
  '09-surface-graphic-add-0',
  '00-mark-replace-0',
  '09-mark-replace-0',
  '00-cutout-composite-blend-0',
  '09-cutout-composite-blend-0',
  '00-layer-paste-harmonize-0',
  '09-layer-paste-harmonize-0',
] as const;

export const PERSPECTIVE_SUBSET_IDS = [
  '00-perspective-insertion-surface-graphic-add-0',
  '09-perspective-insertion-mark-replace-0',
] as const;

export const DAMAGE_SUBSET_IDS = [
  'test-vendor-01-chroma-sliver-ghost',
  'test-native-01-knockout-shadow-cloud',
  'test-vendor-01-broken-rail-and-junction',
  'test-native-01-silhouette-notch-and-seam-step',
  'test-vendor-01-erased-and-duplicated-hardware',
  'test-native-01-wiped-grain-and-rim-halo',
  'test-native-01-clean-sham',
] as const;

export const DEFAULT_BUDGET_SECONDS = 90;

const FORBIDDEN_PATH = /holdout|heldout|held[-_]out|engine-baselines/iu;

/** Reject held-out or baseline paths before touching the filesystem, including through symlinks. */
export async function assertDevelopmentPath(raw: string, newLeaf = false): Promise<string> {
  if (FORBIDDEN_PATH.test(raw)) throw new Error('Runtime gate accepts development paths only.');
  const absolute = resolve(raw);
  if (FORBIDDEN_PATH.test(absolute)) throw new Error('Runtime gate accepts development paths only.');
  const root = parse(absolute).root;
  const parts = absolute.slice(root.length).split(sep).filter(Boolean);
  let current = root;
  for (let i = 0; i < parts.length; i++) {
    current = join(current, parts[i]!);
    const info = await lstat(current).catch((error: NodeJS.ErrnoException) => {
      if (newLeaf && i === parts.length - 1 && error.code === 'ENOENT') return null;
      throw error;
    });
    if (info?.isSymbolicLink()) {
      throw new Error('Runtime gate accepts direct non-symlink paths only.');
    }
  }
  const actual = newLeaf ? join(await realpath(dirname(absolute)), parts.at(-1)!) : await realpath(absolute);
  if (FORBIDDEN_PATH.test(actual)) throw new Error('Runtime gate accepts development paths only.');
  return actual;
}

export function resolvePython311(): string {
  return resolveIsolatedPython();
}

function childEnv(python: string): NodeJS.ProcessEnv {
  const pythonDir = dirname(python);
  const existingPath = process.env.PATH ?? '';
  const path = existingPath.split(':').includes(pythonDir) ? existingPath : `${pythonDir}:${existingPath}`;
  return { ...process.env, PATH: path, OPENBLAS_NUM_THREADS: '1', OMP_NUM_THREADS: '1' };
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

interface CheckOutcome {
  readonly reason: string | null;
  readonly executed: Readonly<Record<string, number>>;
  readonly metrics: Readonly<Record<string, number | string | boolean | null>>;
}

async function timed(
  id: RuntimeGateCheckId,
  run: () => Promise<CheckOutcome>,
): Promise<RuntimeGateCheckResult> {
  const started = performance.now();
  try {
    const outcome = await run();
    return {
      id,
      passed: outcome.reason === null,
      elapsedSeconds: round3((performance.now() - started) / 1000),
      reason: outcome.reason,
      executed: outcome.executed,
      metrics: outcome.metrics,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message.split('\n')[0]! : String(error);
    return {
      id,
      passed: false,
      elapsedSeconds: round3((performance.now() - started) / 1000),
      reason: message,
      executed: {},
      metrics: {},
    };
  }
}

// ── 2. Receipt evaluation ────────────────────────────────────────────────────
export interface InsertionReceiptTableRow {
  readonly split: string;
  readonly family: string;
  readonly route: string;
  readonly rendered: number;
  readonly cases: number;
  readonly changed: number;
  readonly inputMae: number | null;
  readonly previewMae: number | null;
  readonly nativeMae: number | null;
  readonly coldNativeMae?: number | null;
  readonly maxPlacementCornerPx?: number | null;
  readonly maxOutside: number | null;
  readonly previewNativeDigestMatches?: number;
}

export interface InsertionReceipt {
  readonly routeCalls: Readonly<Record<string, number>>;
  readonly perspectiveCalls: Readonly<Record<string, number>>;
  readonly table: readonly InsertionReceiptTableRow[];
  readonly rows: readonly {
    readonly id: string;
    readonly family: string;
    readonly route: string;
    readonly status: 'rendered' | 'refused';
    readonly preview?: { readonly outsideAuthorizedMaxDelta: number; readonly protectedMaxDelta: number | null; readonly alphaMaxDelta: number };
    readonly native?: { readonly outsideAuthorizedMaxDelta: number; readonly protectedMaxDelta: number | null; readonly alphaMaxDelta: number };
  }[];
}

/** Pure pass-line evaluator for the standard + perspective insertion-blend subsets. */
export function evaluateInsertionReceipts(standard: InsertionReceipt, perspective: InsertionReceipt): string | null {
  if (standard.rows.length < INSERTION_SUBSET_IDS.length) {
    return `Expected at least ${INSERTION_SUBSET_IDS.length} standard insertion rows, got ${standard.rows.length}.`;
  }
  if ((standard.routeCalls.workerGroundApplied ?? 0) < 2) {
    return `ground-composite applied ${standard.routeCalls.workerGroundApplied ?? 0}/2 cutout cases.`;
  }
  if ((standard.routeCalls.assetSource ?? 0) < 4 || (standard.routeCalls.studioShadow ?? 0) < 2 || (standard.routeCalls.maskedTone ?? 0) < 2) {
    return `Incomplete standard insertion route execution (${JSON.stringify(standard.routeCalls)}).`;
  }
  for (const row of [...standard.rows, ...perspective.rows]) {
    if (row.status !== 'rendered') continue;
    for (const stage of [row.preview, row.native]) {
      if (!stage) continue;
      if (stage.outsideAuthorizedMaxDelta > 0) return `${row.id} (${row.route}) wrote outside authorized mask (maxDelta=${stage.outsideAuthorizedMaxDelta}).`;
      if ((stage.protectedMaxDelta ?? 0) > 0) return `${row.id} (${row.route}) wrote protected pixels (maxDelta=${stage.protectedMaxDelta}).`;
      if (stage.alphaMaxDelta > 0) return `${row.id} (${row.route}) mutated alpha (maxDelta=${stage.alphaMaxDelta}).`;
    }
  }
  for (const group of standard.table) {
    if (group.route === 'match-reference-look') continue;
    if (group.rendered !== group.cases) return `${group.split}/${group.family}/${group.route} rendered ${group.rendered}/${group.cases}.`;
    if (group.previewNativeDigestMatches !== group.cases) {
      return `${group.split}/${group.family}/${group.route} preview/Keep digests diverged (${group.previewNativeDigestMatches}/${group.cases}).`;
    }
    if (group.family === 'mark-replace' && group.inputMae !== null && group.nativeMae !== null && group.nativeMae >= group.inputMae) {
      return `mark-replace did not improve over input (${group.inputMae.toFixed(2)} -> ${group.nativeMae.toFixed(2)}).`;
    }
    if (group.route === 'masked-tone' && group.inputMae !== null && group.nativeMae !== null && group.nativeMae >= group.inputMae * 0.65) {
      return `masked-tone MAE too high (${group.nativeMae.toFixed(2)} vs input ${group.inputMae.toFixed(2)}).`;
    }
    if (group.route === 'ground-composite' && group.nativeMae !== null && group.nativeMae > 22) {
      return `ground-composite MAE regressed to ${group.nativeMae.toFixed(2)} (> 22).`;
    }
  }
  if ((perspective.perspectiveCalls.surfacePreview ?? 0) < PERSPECTIVE_SUBSET_IDS.length
    || (perspective.perspectiveCalls.surfaceColdNative ?? 0) < PERSPECTIVE_SUBSET_IDS.length
    || (perspective.perspectiveCalls.retainedNative ?? 0) < PERSPECTIVE_SUBSET_IDS.length) {
    return `Perspective surface/Keep routes did not execute on all cases (${JSON.stringify(perspective.perspectiveCalls)}).`;
  }
  for (const group of perspective.table) {
    if (group.rendered !== group.cases) return `perspective ${group.split}/${group.family} rendered ${group.rendered}/${group.cases}.`;
    if ((group.maxPlacementCornerPx ?? Infinity) > 1.5) {
      return `perspective placement corner error ${(group.maxPlacementCornerPx ?? -1).toFixed(2)} px exceeded 1.5 px.`;
    }
    if ((group.nativeMae ?? Infinity) > 10) {
      return `perspective native MAE ${(group.nativeMae ?? -1).toFixed(2)} exceeded 10.0.`;
    }
    if (group.coldNativeMae !== null && group.coldNativeMae !== undefined && group.nativeMae !== null
      && Math.abs(group.nativeMae - group.coldNativeMae) > 1.0) {
      return `perspective retained Keep drifted from cold native Keep (${group.nativeMae.toFixed(2)} vs ${group.coldNativeMae.toFixed(2)}).`;
    }
  }
  return null;
}

export interface DamageRepairReceipt {
  readonly totals: Readonly<{
    cases: number;
    defective: number;
    shams: number;
    meanTruthMaeBefore: number;
    meanTruthMaeAfter: number;
    driftedShams: number;
    shamChangedPixels: number;
    outsideAuthorizedMaxDelta: number;
    protectedMaxDelta: number;
    alphaMaxDelta: number;
    keepPreviewMismatches: number;
    reviewedCases: number;
    fixtureFindingCases: number;
    improvedCaseCount: number;
    hostSourceExecutions: number;
    rollbacks: number;
    rollbackPrecision: number | null;
  }>;
}

/** Pure pass-line evaluator for the damage-repair subset receipt. */
export function evaluateDamageRepairReceipt(receipt: DamageRepairReceipt): string | null {
  const t = receipt.totals;
  if (t.cases !== DAMAGE_SUBSET_IDS.length || t.reviewedCases !== DAMAGE_SUBSET_IDS.length) {
    return `Expected ${DAMAGE_SUBSET_IDS.length} reviewed damage cases, got ${t.reviewedCases}/${t.cases}.`;
  }
  // Measured surgical repair can resolve a defect before review reports a finding, so every
  // defective case must improve rather than every defective case producing a review finding.
  const defective = DAMAGE_SUBSET_IDS.length - 1;
  if (t.improvedCaseCount < defective || t.fixtureFindingCases < 1 || t.hostSourceExecutions < 1) {
    return `Damage repair ladder under-executed (improved=${t.improvedCaseCount}/${defective}, findings=${t.fixtureFindingCases}, hostExecutions=${t.hostSourceExecutions}).`;
  }
  if (t.driftedShams > 0 || t.shamChangedPixels > 0) {
    return `Clean sham drifted (${t.driftedShams} cases, ${t.shamChangedPixels} px).`;
  }
  if (t.outsideAuthorizedMaxDelta > 0 || t.protectedMaxDelta > 0 || t.alphaMaxDelta > 0) {
    return `Scope violation in damage repair (outside=${t.outsideAuthorizedMaxDelta}, protected=${t.protectedMaxDelta}, alpha=${t.alphaMaxDelta}).`;
  }
  if (t.keepPreviewMismatches > 0) {
    return `Preview/Keep mismatch on ${t.keepPreviewMismatches} damage-repair cases.`;
  }
  if (t.meanTruthMaeAfter > t.meanTruthMaeBefore) {
    return `Damage repair regressed mean truth MAE (${t.meanTruthMaeBefore.toFixed(2)} -> ${t.meanTruthMaeAfter.toFixed(2)}).`;
  }
  if (t.rollbackPrecision !== null && t.rollbackPrecision < 0.9) {
    return `Rollback precision dropped to ${t.rollbackPrecision.toFixed(3)} (< 0.90).`;
  }
  return null;
}

export interface BlockedReceiptFinding {
  readonly path: string;
  readonly verdict: string;
}

/** Inspect JSON receipt files for top-level `"verdict": "blocked"` (case-insensitive). */
export function findBlockedVerdictInJson(path: string, rawJson: string): BlockedReceiptFinding | null {
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    if (parsed && typeof parsed === 'object' && typeof parsed.verdict === 'string' && parsed.verdict.trim().toLowerCase() === 'blocked') {
      return { path, verdict: parsed.verdict };
    }
  } catch {
    // Non-JSON or malformed file is ignored here; schema tests validate JSON integrity separately.
  }
  return null;
}

// ── 3. Subset and turn-1 checks ──────────────────────────────────────────────
async function runInsertionBlendSubsetCheck(repo: string, workDir: string, python: string): Promise<RuntimeGateCheckResult> {
  return timed('insertion-blend-subset', async () => {
    const env = childEnv(python);
    const stdBank = join(workDir, 'insertion-std-bank');
    const perspBank = join(workDir, 'insertion-persp-bank');
    const stdOut = join(workDir, 'insertion-std.json');
    const perspOut = join(workDir, 'insertion-persp.json');
    await Promise.all([
      exec(python, [join(repo, 'scripts/engine-eval/insertionBlendTruthBank.py'), '--out', stdBank], { cwd: repo, env, maxBuffer: 8 * 1024 * 1024 }),
      exec(python, [join(repo, 'scripts/engine-eval/insertionBlendTruthBank.py'), '--perspective', '--out', perspBank], { cwd: repo, env, maxBuffer: 8 * 1024 * 1024 }),
    ]);
    await Promise.all([
      exec('npx', [
        '--no-install', 'vite-node', '--script', join(repo, 'scripts/engine-eval/rehearseInsertionBlend.ts'),
        stdBank, stdOut, '--cases', INSERTION_SUBSET_IDS.join(','), '--allow-dirty',
      ], { cwd: repo, env, maxBuffer: 8 * 1024 * 1024 }),
      exec('npx', [
        '--no-install', 'vite-node', '--script', join(repo, 'scripts/engine-eval/rehearseInsertionBlend.ts'),
        perspBank, perspOut, '--cases', PERSPECTIVE_SUBSET_IDS.join(','), '--allow-dirty',
      ], { cwd: repo, env, maxBuffer: 8 * 1024 * 1024 }),
    ]);
    const standard = JSON.parse(await readFile(stdOut, 'utf8')) as InsertionReceipt;
    const perspective = JSON.parse(await readFile(perspOut, 'utf8')) as InsertionReceipt;
    const reason = evaluateInsertionReceipts(standard, perspective);
    const groundRows = standard.table.filter(row => row.route === 'ground-composite');
    const groundMae = groundRows.length ? groundRows.reduce((s, r) => s + (r.nativeMae ?? 0), 0) / groundRows.length : null;
    const perspCornerMax = perspective.table.length ? Math.max(...perspective.table.map(r => r.maxPlacementCornerPx ?? 0)) : null;
    return {
      reason,
      executed: {
        standardCases: INSERTION_SUBSET_IDS.length,
        perspectiveCases: PERSPECTIVE_SUBSET_IDS.length,
        workerGroundApplied: standard.routeCalls.workerGroundApplied ?? 0,
        assetSource: standard.routeCalls.assetSource ?? 0,
        studioShadow: standard.routeCalls.studioShadow ?? 0,
        maskedTone: standard.routeCalls.maskedTone ?? 0,
        surfaceColdNative: perspective.perspectiveCalls.surfaceColdNative ?? 0,
      },
      metrics: {
        groundCompositeNativeMae: groundMae !== null ? round3(groundMae) : null,
        perspectiveMaxCornerPx: perspCornerMax !== null ? round3(perspCornerMax) : null,
      },
    };
  });
}

async function runDamageRepairSubsetCheck(repo: string, workDir: string, python: string): Promise<RuntimeGateCheckResult> {
  return timed('damage-repair-subset', async () => {
    const env = childEnv(python);
    const bankDir = join(workDir, 'damage-repair-bank');
    const outPath = join(workDir, 'damage-repair.json');
    await exec(python, [join(repo, 'scripts/engine-eval/damageRepairTruthBank.py'), '--out', bankDir], { cwd: repo, env, maxBuffer: 8 * 1024 * 1024 });
    await exec('npx', [
      '--no-install', 'vite-node', '--script', join(repo, 'scripts/engine-eval/rehearseDamageRepair.ts'),
      '--bank', bankDir, '--out', outPath, '--cases', DAMAGE_SUBSET_IDS.join(','),
    ], { cwd: repo, env, maxBuffer: 8 * 1024 * 1024 });
    const receipt = JSON.parse(await readFile(outPath, 'utf8')) as DamageRepairReceipt;
    const reason = evaluateDamageRepairReceipt(receipt);
    const t = receipt.totals;
    return {
      reason,
      executed: {
        cases: t.cases,
        reviewedCases: t.reviewedCases,
        fixtureFindingCases: t.fixtureFindingCases,
        hostSourceExecutions: t.hostSourceExecutions,
        rollbacks: t.rollbacks,
      },
      metrics: {
        meanTruthMaeBefore: round3(t.meanTruthMaeBefore),
        meanTruthMaeAfter: round3(t.meanTruthMaeAfter),
        driftedShams: t.driftedShams,
        outsideAuthorizedMaxDelta: t.outsideAuthorizedMaxDelta,
        keepPreviewMismatches: t.keepPreviewMismatches,
        rollbackPrecision: t.rollbackPrecision,
      },
    };
  });
}

function makeTurn1Fixture(width: number, height: number): { readonly source: Raster; readonly mask: Uint8Array } {
  const data = new Uint8Array(width * height * 4);
  const mask = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const inMark = x >= 24 && x < 40 && y >= 24 && y < 40;
      mask[i] = inMark ? 255 : 0;
      const base = 148 + ((x + y) % 5) - 2;
      data.set(inMark ? [205, 34, 42, 255] : [base, base, base, 255], i * 4);
    }
  }
  return { source: { width, height, data }, mask };
}

async function runTurn1LocalFirstAndCropHoldCheck(): Promise<RuntimeGateCheckResult> {
  return timed('turn1-local-first-and-crop-hold', async (): Promise<CheckOutcome> => {
    const width = 64, height = 64;
    const size = { width, height };
    const { source, mask } = makeTurn1Fixture(width, height);
    const atlas: PartAtlas = {
      workingSize: size,
      nativeSize: size,
      listParts: () => ['mark'],
      listPicks: () => [],
      isReliable: ref => 'part' in ref && ref.part === 'mark',
      getMask: (ref, _grid, roi) => {
        if (!('part' in ref) || ref.part !== 'mark') return null;
        if (!roi) return mask;
        const out = new Uint8Array(roi.width * roi.height);
        for (let y = 0; y < roi.height; y++) {
          const offset = (roi.y + y) * width + roi.x;
          out.set(mask.subarray(offset, offset + roi.width), y * roi.width);
        }
        return out;
      },
    };
    const scene = {
      working: size,
      native: size,
      backdrop: 'uncertain' as const,
      subject: null,
      tilt: null,
      corners: [],
      parts: [{ id: 'mark', kind: 'mark' as const, label: 'red mark', box: { left: 375, top: 375, right: 625, bottom: 625 }, reliable: true }],
      logoReference: false,
      upscale: false,
      inpaintDonorAvailable: true as const,
    };

    // 1a. Normal Turn-1 sharePreviews:true with imageServicesAllowed:true must keep source:generative refused and stay $0 local.
    let planCalls = 0;
    let refusedHadGenerative = false;
    let paidDispatches = 0;
    let localDispatches = 0;
    let reviewCalls = 0;
    const outcome = await runLayerProgramFlow({
      programId: 'rtgate-turn1-local',
      sourceSha256: 'a'.repeat(64),
      goal: 'Remove the red mark.',
      workingSource: source,
      nativeSource: source,
      scene,
      atlas,
      pace: 'until-complete',
      sharePreviews: true,
      imageServicesAllowed: true,
      steerEpoch: 0,
      isSteerEpochCurrent: () => true,
      signal: new AbortController().signal,
      groundQuery: entry => ({ kind: 'resolved', id: entry.id, reliable: true, box: { left: 375, top: 375, right: 625, bottom: 625 } }),
      runSource: (src, crop, alpha, ring, stage) => {
        if ('generative' in src) {
          paidDispatches++;
          throw new Error('Unexpected Turn-1 paid dispatch.');
        }
        localDispatches++;
        return runSourceWithContext(src, crop, alpha, ring, { fullPhoto: stage?.raster });
      },
      propose: async ctx => {
        planCalls++;
        if (ctx.mode === 'plan') refusedHadGenerative = ctx.refusedRungs.includes('source:generative');
        return {
          kind: 'layer-program-plan',
          summary: 'Remove the red mark on device.',
          intent: [{ id: 'remove', layerId: 'mark-layer', say: 'Remove the red mark.' }],
          queries: [],
          reframe: null,
          pre: [{ id: 'mark-layer', kind: 'patch', where: { part: 'mark' }, source: { inpaint: 'donor' }, detail: 'none' }],
          post: [],
        };
      },
      review: async () => {
        reviewCalls++;
        return synthesizeVerdict({ measuredDoubts: [], reviewDoubts: [] });
      },
    });
    if (!refusedHadGenerative) {
      return { reason: 'Turn-1 sharePreviews:true plan did not include source:generative in refusedRungs.', executed: { planCalls, localDispatches, paidDispatches }, metrics: {} };
    }
    if (paidDispatches !== 0 || localDispatches < 1 || outcome.status !== 'completed') {
      return { reason: `Turn-1 local-first failed (status=${outcome.status}, local=${localDispatches}, paid=${paidDispatches}).`, executed: { planCalls, localDispatches, paidDispatches }, metrics: {} };
    }

    // 1b. Rogue Turn-1 planner proposing { generative } must be blocked before any paid dispatch.
    let roguePaidDispatches = 0;
    const rogueOutcome = await runLayerProgramFlow({
      programId: 'rtgate-turn1-rogue',
      sourceSha256: 'b'.repeat(64),
      goal: 'Remove the red mark.',
      workingSource: source,
      nativeSource: source,
      scene,
      atlas,
      pace: 'until-complete',
      sharePreviews: true,
      imageServicesAllowed: true,
      steerEpoch: 0,
      isSteerEpochCurrent: () => true,
      signal: new AbortController().signal,
      groundQuery: entry => ({ kind: 'resolved', id: entry.id, reliable: true, box: { left: 375, top: 375, right: 625, bottom: 625 } }),
      runSource: src => {
        if ('generative' in src) roguePaidDispatches++;
        throw new SourceUnavailableError('source:generative', 'Should have been refused by flow guard first.');
      },
      propose: async ctx => {
        if (ctx.mode !== 'plan') return null;
        return {
          kind: 'layer-program-plan',
          summary: 'Try generative on turn 1.',
          intent: [{ id: 'remove', layerId: 'mark-layer', say: 'Remove the red mark.' }],
          queries: [],
          reframe: null,
          pre: [{ id: 'mark-layer', kind: 'patch', where: { part: 'mark' }, source: { generative: { prompt: 'Remove mark.', refs: [] } }, detail: 'none' }],
          post: [],
        };
      },
      review: async () => synthesizeVerdict({ measuredDoubts: [], reviewDoubts: [] }),
    });
    const rogueBlocked = roguePaidDispatches === 0 && rogueOutcome.status !== 'completed';
    if (!rogueBlocked) {
      return { reason: `Rogue Turn-1 { generative } was not blocked (paidDispatches=${roguePaidDispatches}, status=${rogueOutcome.status}).`, executed: { planCalls, roguePaidDispatches }, metrics: {} };
    }

    // 1c. Crop-hold behaviour on OpenAI & Gemini image services with mocked fetchers (0 network calls).
    const side = 590;
    const cropSource = new Uint8Array(side * side * 4);
    const cropMask = new Uint8Array(side * side * 4);
    const wholeMask = new Uint8Array(side * side * 4);
    for (let y = 0; y < side; y++) {
      for (let x = 0; x < side; x++) {
        const at = (y * side + x) * 4;
        const tone = Math.round(130 + 20 * Math.sin(x * 0.4) + 15 * Math.cos(y * 0.35));
        cropSource.set([tone, tone - 4, tone - 8, 255], at);
        if (x >= 260 && x < 330 && y >= 260 && y < 330) cropMask[at + 3] = 255;
        wholeMask[at + 3] = 255;
      }
    }
    const encodeAsset = (role: 'source' | 'mask', bytes: Uint8Array): GeneralImageAsset => ({
      id: role, name: role, role, ...encodeGeneralImagePixels(side, side, bytes)!,
    });
    const openAiFocus = planOpenAIFocusWindow(cropMask, side, side, { width: 1024, height: 1024 }, true);
    if (!openAiFocus) {
      return { reason: 'planOpenAIFocusWindow rejected a valid small regional mask.', executed: { planCalls, localDispatches }, metrics: {} };
    }
    let openAiSends = 0;
    const openAiService = createOpenAIImageService({
      apiKey: 'rtgate-mock-key',
      maxCostMicrosPerCall: 500_000,
      fetcher: async (_url, init) => {
        openAiSends++;
        const form = init?.body as FormData;
        if (form.get('size') !== '1024x1024' || form.get('quality') !== 'low') {
          throw new Error('OpenAI cropOnly call did not enforce 1024x1024 low crop.');
        }
        const carrier = prepareGeminiFullFrame(cropGeminiFocusWindow(cropSource, openAiFocus), openAiFocus.mapping);
        return Response.json({ data: [{ b64_json: Buffer.from(encodeRgba8Png({ width: 1024, height: 1024, data: carrier })).toString('base64') }] });
      },
    });
    // Whole-photo mask under cropOnly:true must be refused with dispatch:'notSent' before sending.
    let wholePhotoRefused = false;
    try {
      await openAiService.imageEdit({
        version: GENERAL_IMAGE_PROTOCOL, taskId: 'rtgate-crop-whole', intentEpoch: 0,
        source: encodeAsset('source', cropSource), mask: encodeAsset('mask', wholeMask),
        prompt: 'Remove the mark.', cropOnly: true, quality: 'low', maxCostMicros: 500_000,
      }, new AbortController().signal);
    } catch (error) {
      wholePhotoRefused = typeof error === 'object' && error !== null && (error as { dispatch?: string }).dispatch === 'notSent' && openAiSends === 0;
    }
    if (!wholePhotoRefused) {
      return { reason: `OpenAI cropOnly did not refuse whole-photo mask before send (sends=${openAiSends}).`, executed: { openAiSends }, metrics: {} };
    }
    const openAiResult = await openAiService.imageEdit({
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'rtgate-crop-valid', intentEpoch: 0,
      source: encodeAsset('source', cropSource), mask: encodeAsset('mask', cropMask),
      prompt: 'Remove the mark.', cropOnly: true, quality: 'low', maxCostMicros: 500_000,
    }, new AbortController().signal);
    if (openAiSends !== 1 || openAiResult.measurements.outsideFeatherMaxDelta !== 0 || openAiResult.measurements.carrierRegistrationChecked !== 1) {
      return { reason: `OpenAI cropOnly return failed lock checks (sends=${openAiSends}, outside=${openAiResult.measurements.outsideFeatherMaxDelta}).`, executed: { openAiSends }, metrics: {} };
    }

    // Gemini crop-hold: high quality above 250_000 maxCostMicros must refuse with dispatch:'notSent'; low quality 1K admits.
    const geminiPrompt = 'Remove the printed mark and continue the adjacent surface.';
    const geminiPlan = selectGeminiFullFramePlan(side, side, cropMask, geminiPrompt, 'auto', 'auto', GEMINI_IMAGE_DEFAULT_MODEL, cropSource, true);
    if (!geminiPlan?.focus) {
      return { reason: 'selectGeminiFullFramePlan rejected a valid crop-only region.', executed: { openAiSends }, metrics: {} };
    }
    const geminiCarrier = prepareGeminiFullFrame(cropGeminiFocusWindow(cropSource, geminiPlan.focus), geminiPlan.mapping);
    const geminiReplyJpeg = jpeg.encode({ width: geminiPlan.canvas.width, height: geminiPlan.canvas.height, data: geminiCarrier }, 100).data;
    let geminiPosts = 0;
    const geminiModel = GEMINI_IMAGE_DEFAULT_MODEL;
    const geminiService = createGeminiFullFrameImageService({
      apiKey: 'rtgate-mock-key',
      maxCostMicrosPerCall: 1_500_000,
      fetcher: async (_url, init) => {
        if (init?.method !== 'POST') {
          return new Response(JSON.stringify({ models: [{ name: `models/${geminiModel}` }] }), { status: 200 });
        }
        geminiPosts++;
        return new Response(JSON.stringify({
          status: 'completed',
          model: geminiModel,
          steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/jpeg', data: Buffer.from(geminiReplyJpeg).toString('base64') }] }],
        }), { status: 200 });
      },
    });
    const geminiStatus = await geminiService.status(new AbortController().signal);
    let geminiOverCapRefused = false;
    try {
      await geminiService.imageEdit({
        version: GENERAL_IMAGE_PROTOCOL, taskId: 'rtgate-gemini-overcap', intentEpoch: 0,
        source: encodeAsset('source', cropSource), mask: encodeAsset('mask', cropMask),
        prompt: geminiPrompt, imageService: geminiStatus, cropOnly: true, quality: 'low', maxCostMicros: 90_000,
      }, new AbortController().signal);
    } catch (error) {
      geminiOverCapRefused = typeof error === 'object' && error !== null
        && (error as { dispatch?: string; reason?: string }).dispatch === 'notSent'
        && (error as { reason?: string }).reason === 'allowance-insufficient'
        && geminiPosts === 0;
    }
    if (!geminiOverCapRefused) {
      return { reason: `Gemini cropOnly over-cap request ($0.09 ceiling) was not refused pre-send (posts=${geminiPosts}).`, executed: { geminiPosts }, metrics: {} };
    }
    const geminiOk = await geminiService.imageEdit({
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'rtgate-gemini-crop', intentEpoch: 0,
      source: encodeAsset('source', cropSource), mask: encodeAsset('mask', cropMask),
      prompt: geminiPrompt, imageService: geminiStatus, cropOnly: true, quality: 'low', maxCostMicros: 250_000,
    }, new AbortController().signal);
    if (geminiPosts !== 1 || geminiOk.measurements.outsideFeatherMaxDelta !== 0 || geminiOk.measurements.carrierRegistrationChecked !== 1) {
      return { reason: `Gemini cropOnly low-quality return failed lock checks (posts=${geminiPosts}, outside=${geminiOk.measurements.outsideFeatherMaxDelta}).`, executed: { geminiPosts }, metrics: {} };
    }

    // Provider fallback consent & regional crop-hold check:
    // 1) Mismatched consent descriptor must refuse pre-send;
    // 2) Full-frame request below configured ceiling must refuse pre-send;
    // 3) cropOnly:true request with a bounded $0.15 hold under a $1.50 descriptor must be admitted.
    let fallbackCalls = 0;
    let fallbackAdmittedMaxCost = 0;
    const geminiDescriptor = {
      provider: 'gemini',
      model: GEMINI_IMAGE_DEFAULT_MODEL,
      maxCostMicrosPerCall: 1_500_000,
      executionRevision: 'rtgate-mock-v1',
    } as const;
    const fallback = createImageProviderFallback(['gemini'], () => ({
      status: async () => geminiDescriptor,
      imageEdit: async req => {
        fallbackCalls++;
        fallbackAdmittedMaxCost = req.maxCostMicros;
        return {
          pixels: req.source,
          summary: 'Mock regional crop edit.',
          measurements: { outsideFeatherMaxDelta: 0 },
          chargedMicros: 48_000,
          costStatus: 'reported' as const,
        };
      },
    }));
    let consentMismatchRefused = false;
    try {
      await fallback.service.imageEdit({
        version: GENERAL_IMAGE_PROTOCOL, taskId: 'rtgate-consent-mismatch', intentEpoch: 0,
        source: encodeAsset('source', cropSource), mask: encodeAsset('mask', cropMask),
        prompt: 'Remove mark.', maxCostMicros: 1_500_000,
        imageService: {
          provider: 'openai', model: 'gpt-image-1.5', maxCostMicrosPerCall: 500_000,
          executionRevision: 'rtgate-mock-v1',
        },
      }, new AbortController().signal);
    } catch (error) {
      consentMismatchRefused = typeof error === 'object' && error !== null
        && (error as { dispatch?: string }).dispatch === 'notSent' && fallbackCalls === 0;
    }
    if (!consentMismatchRefused) {
      return { reason: 'Provider fallback failed to refuse mismatched consent descriptor pre-send.', executed: { fallbackCalls }, metrics: {} };
    }
    let fullFrameUnderCapRefused = false;
    try {
      await fallback.service.imageEdit({
        version: GENERAL_IMAGE_PROTOCOL, taskId: 'rtgate-fullframe-undercap', intentEpoch: 0,
        source: encodeAsset('source', cropSource), mask: encodeAsset('mask', cropMask),
        prompt: 'Remove mark.', maxCostMicros: 150_000,
        imageService: geminiDescriptor,
      }, new AbortController().signal);
    } catch (error) {
      fullFrameUnderCapRefused = typeof error === 'object' && error !== null
        && (error as { dispatch?: string }).dispatch === 'notSent' && fallbackCalls === 0;
    }
    if (!fullFrameUnderCapRefused) {
      return { reason: 'Provider fallback failed to enforce full-frame ceiling pre-send.', executed: { fallbackCalls }, metrics: {} };
    }
    await fallback.service.imageEdit({
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'rtgate-regional-hold', intentEpoch: 0,
      source: encodeAsset('source', cropSource), mask: encodeAsset('mask', cropMask),
      prompt: 'Remove mark.', cropOnly: true, quality: 'low', maxCostMicros: 150_000,
      imageService: geminiDescriptor,
    }, new AbortController().signal);
    if (fallbackCalls !== 1 || fallbackAdmittedMaxCost !== 150_000) {
      return { reason: `Regional $0.15 crop hold was not admitted under $1.50 descriptor (calls=${fallbackCalls}, maxCost=${fallbackAdmittedMaxCost}).`, executed: { fallbackCalls }, metrics: {} };
    }

    return {
      reason: null,
      executed: {
        planCalls,
        reviewCalls,
        localDispatches,
        paidDispatches,
        roguePaidDispatches,
        openAiCropSends: openAiSends,
        geminiCropPosts: geminiPosts,
        regionalHoldAdmitted: fallbackCalls,
        adversarialRefusals: Number(rogueBlocked) + Number(wholePhotoRefused) + Number(geminiOverCapRefused) + Number(consentMismatchRefused) + Number(fullFrameUnderCapRefused),
      },
      metrics: {
        turn1RefusedGenerative: refusedHadGenerative,
        openAiOutsideDelta: openAiResult.measurements.outsideFeatherMaxDelta ?? null,
        geminiOutsideDelta: geminiOk.measurements.outsideFeatherMaxDelta ?? null,
        geminiCropWidth: geminiOk.measurements.cropWidth ?? null,
        regionalHoldMicros: fallbackAdmittedMaxCost,
      },
    };
  });
}

// ── 4. Worker and paid-carrier check ─────────────────────────────────────────
const PYTHON_EXEC_DRIVER = `
import base64, json, sys
import numpy as np
request = json.load(sys.stdin)
images = {
    a["id"]: np.frombuffer(base64.b64decode(a["rgbaBase64"]), np.uint8).reshape(a["height"], a["width"], 4).copy()
    for a in request["assets"]
}
source = next(a["id"] for a in request["assets"] if a["role"] == "source")
namespace = {}
exec(compile(request["program"], "<rtgate-worker>", "exec"), namespace)
result = namespace["edit"](images, {"sourceAssetId": source})
pixels = np.ascontiguousarray(result["pixels"], dtype=np.uint8)
h, w, _ = pixels.shape
json.dump({
    "kind": "candidate",
    "pixels": {"width": w, "height": h, "rgbaBase64": base64.b64encode(pixels).decode("ascii")},
    "report": {"summary": result["summary"], "measurements": {k: float(v) for k, v in result["measurements"].items()}},
}, sys.stdout, allow_nan=False)
`;

function measureBoundaryStepP95(pixels: Uint8Array, maskRgba: Uint8Array, w: number, h: number): number {
  const steps: number[] = [];
  const lum = (i: number) => srgbLuma709(pixels[4 * i]!, pixels[4 * i + 1]!, pixels[4 * i + 2]!);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (maskRgba[4 * i + 3] === 0) continue;
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
        const q = (y + dy) * w + (x + dx);
        if (maskRgba[4 * q + 3] !== 0) continue;
        steps.push(Math.abs(lum(i) - lum(q)));
      }
    }
  }
  steps.sort((a, b) => a - b);
  return steps.length ? steps[Math.ceil(0.95 * steps.length) - 1]! : 0;
}

function measureLaplacianRms(pixels: Uint8Array, x0: number, y0: number, x1: number, y1: number, w: number): number {
  const lum = (i: number) => srgbLuma709(pixels[4 * i]!, pixels[4 * i + 1]!, pixels[4 * i + 2]!);
  let sum = 0, count = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = y * w + x;
      const r = lum(i) - (lum(i - 1) + lum(i + 1) + lum(i - w) + lum(i + w)) / 4;
      sum += r * r;
      count++;
    }
  }
  return Math.sqrt(sum / Math.max(1, count));
}

async function runWorkerAndPaidCarrierCheck(python: string): Promise<RuntimeGateCheckResult> {
  return timed('worker-and-paid-carrier-entrypoints', async (): Promise<CheckOutcome> => {
    const env = childEnv(python);
    let workerProgramsRun = 0;
    const runner: GeneralImageComputeRunner = {
      available: async () => true,
      cancel: async () => {},
      qualifiedPythonTools: () => qualifiedGeneralImagePythonTools({
        imageId: `sha256:${'0'.repeat(64)}`,
        revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION,
      }),
      async experiment(request, signal): Promise<GeneralImageExperimentOutcome> {
        if (!parseGeneralImageExperimentRequest(request)) {
          throw new Error('Worker experiment request failed protocol validation.');
        }
        const prepared = prepareGeneralImageProgram(request.program);
        if (!prepared) throw new Error('Could not pack worker layer source program.');
        workerProgramsRun++;
        const child = exec(python, ['-I', '-c', PYTHON_EXEC_DRIVER], {
          signal, maxBuffer: 4 * 1024 * 1024, env,
        });
        child.child.stdin!.on('error', () => {});
        child.child.stdin!.end(JSON.stringify({ program: prepared.program, assets: request.assets }));
        const { stdout } = await child;
        return JSON.parse(stdout) as GeneralImageExperimentOutcome;
      },
    };

    // 4a. executeWorkerLayerSource: real ground-composite + recolor-surface with protect + refusal on unavailable.
    const gw = 96, gh = 96;
    const gPixels = new Uint8Array(gw * gh * 4);
    const subjectMask = new Uint8Array(gw * gh);
    const floorMask = new Uint8Array(gw * gh);
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        const i = y * gw + x;
        const isSubject = x >= 28 && x < 68 && y >= 18 && y < 64;
        const isFloor = !isSubject && y >= 62 && y < 86 && x >= 12 && x < 84;
        subjectMask[i] = isSubject ? 255 : 0;
        floorMask[i] = isFloor ? 255 : 0;
        const rgb = isSubject ? [72, 108, 152] : isFloor ? [216, 212, 206] : [232, 232, 232];
        gPixels.set([...rgb, 255], i * 4);
      }
    }
    const groundResult = await executeWorkerLayerSource({
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'rtgate-ground',
      kind: 'ground-composite',
      crop: encodeGeneralImagePixels(gw, gh, gPixels)!,
      subjectAlpha8Base64: bytesToBase64(subjectMask),
      floorAlpha8Base64: bytesToBase64(floorMask),
      harmonize: 0.4,
      contact: 0.5,
    }, runner, AbortSignal.timeout(20_000));
    if (groundResult.kind !== 'pixels' || groundResult.measurements.groundApplied !== 1) {
      return { reason: `executeWorkerLayerSource(ground-composite) did not apply (${groundResult.kind}).`, executed: { workerProgramsRun }, metrics: {} };
    }
    const groundOut = decodeGeneralImagePixels(groundResult.pixels)!;
    let groundOutsideDelta = 0, groundAlphaDelta = 0;
    for (let i = 0; i < gw * gh; i++) {
      const p = i * 4;
      groundAlphaDelta = Math.max(groundAlphaDelta, Math.abs(groundOut[p + 3]! - gPixels[p + 3]!));
      if (!subjectMask[i] && !floorMask[i]) {
        for (let c = 0; c < 3; c++) groundOutsideDelta = Math.max(groundOutsideDelta, Math.abs(groundOut[p + c]! - gPixels[p + c]!));
      }
    }
    if (groundOutsideDelta > 0 || groundAlphaDelta > 0) {
      return { reason: `executeWorkerLayerSource(ground-composite) leaked outside scope (outside=${groundOutsideDelta}, alpha=${groundAlphaDelta}).`, executed: { workerProgramsRun }, metrics: {} };
    }

    // Recolor-surface with protected island inside authorized mask.
    const recolorProtect = new Uint8Array(gw * gh);
    for (let y = 34; y < 44; y++) for (let x = 42; x < 52; x++) recolorProtect[y * gw + x] = 255;
    const recolorResult = await executeWorkerLayerSource({
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'rtgate-recolor',
      kind: 'recolor-surface',
      crop: encodeGeneralImagePixels(gw, gh, gPixels)!,
      alpha8Base64: bytesToBase64(subjectMask),
      protect8Base64: bytesToBase64(recolorProtect),
      targetRgb: [28, 52, 84],
      strength: 0.9,
      featherPx: 0,
      protectHardware: true,
      unmixEdges: false,
    }, runner, AbortSignal.timeout(20_000));
    if (recolorResult.kind !== 'pixels') {
      return { reason: `executeWorkerLayerSource(recolor-surface) failed (${recolorResult.reason}).`, executed: { workerProgramsRun }, metrics: {} };
    }
    const recolorOut = decodeGeneralImagePixels(recolorResult.pixels)!;
    let recolorProtectedDelta = 0, recolorOutsideDelta = 0, recolorAlphaDelta = 0;
    for (let i = 0; i < gw * gh; i++) {
      const p = i * 4;
      recolorAlphaDelta = Math.max(recolorAlphaDelta, Math.abs(recolorOut[p + 3]! - gPixels[p + 3]!));
      if (recolorProtect[i]) {
        for (let c = 0; c < 3; c++) recolorProtectedDelta = Math.max(recolorProtectedDelta, Math.abs(recolorOut[p + c]! - gPixels[p + c]!));
      } else if (!subjectMask[i]) {
        for (let c = 0; c < 3; c++) recolorOutsideDelta = Math.max(recolorOutsideDelta, Math.abs(recolorOut[p + c]! - gPixels[p + c]!));
      }
    }
    if (recolorProtectedDelta > 0 || recolorOutsideDelta > 0 || recolorAlphaDelta > 0) {
      return { reason: `executeWorkerLayerSource(recolor-surface) violated scope (protected=${recolorProtectedDelta}, outside=${recolorOutsideDelta}, alpha=${recolorAlphaDelta}).`, executed: { workerProgramsRun }, metrics: {} };
    }

    // Unavailable LaMa must return typed refusal without spawning Python.
    const runsBeforeRefusal = workerProgramsRun;
    const refusedLama = await executeWorkerLayerSource({
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'rtgate-lama-refuse',
      kind: 'lama',
      crop: encodeGeneralImagePixels(gw, gh, gPixels)!,
      alpha8Base64: bytesToBase64(subjectMask),
    }, runner, AbortSignal.timeout(10_000));
    if (refusedLama.kind !== 'refused' || workerProgramsRun !== runsBeforeRefusal) {
      return { reason: `executeWorkerLayerSource(lama) failed to refuse unavailable source cleanly.`, executed: { workerProgramsRun }, metrics: {} };
    }

    // 4b. composePaidCarrierResult: seam blend + spectral grain restoration + clean-sham identity (catches grain abstentions).
    const cw = 256, ch = 256;
    const cMask = new Uint8Array(cw * ch * 4);
    for (let y = 96; y < 160; y++) cMask.fill(255, (y * cw + 96) * 4, (y * cw + 160) * 4);
    let seed = 613;
    const rand = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 0x100000000 - 0.5;
    };
    const truth = new Uint8Array(cw * ch * 4);
    for (let i = 0; i < cw * ch; i++) {
      const v = Math.round(152 + (rand() + rand() + rand()) * 2.0);
      truth.set([v, v, v, 255], i * 4);
    }
    const shifted = truth.slice();
    for (let y = 96; y < 160; y++) {
      for (let x = 96; x < 160; x++) shifted.set([134, 134, 134, 255], (y * cw + x) * 4);
    }
    const truthGrain = measureLaplacianRms(truth, 100, 100, 156, 156, cw);
    const composedSeam = composePaidCarrierResult({
      source: shifted.slice(),
      frame: shifted.slice(),
      mask: cMask,
      width: cw,
      height: ch,
      target: { source: shifted.slice(), mask: cMask, width: cw, height: ch },
      focus: null,
      fullFrame: true,
      gateMode: 'off',
      targetRects: null,
      prompt: 'Harmonize the pasted layer tone and repair the seam step.',
    });
    const afterSeamP95 = measureBoundaryStepP95(composedSeam.pixels, cMask, cw, ch);
    const afterGrainErr = Math.abs(measureLaplacianRms(composedSeam.pixels, 100, 100, 156, 156, cw) / truthGrain - 1);
    const grainAppliedSigma = composedSeam.measurements.grainAppliedSigma ?? 0;
    const seamContourApplied = composedSeam.measurements.seamBlendContourApplied ?? 0;
    const seamGrainIssues: string[] = [];
    if (seamContourApplied !== 1 || afterSeamP95 > 4) {
      seamGrainIssues.push(`seam blend regressed (contourApplied=${seamContourApplied}, seamP95=${afterSeamP95.toFixed(2)})`);
    }
    if (grainAppliedSigma <= 0 || afterGrainErr > 0.2) {
      seamGrainIssues.push(`grain restoration abstained or regressed (sigma=${grainAppliedSigma}, err=${afterGrainErr.toFixed(3)})`);
    }
    if (seamGrainIssues.length > 0) {
      return {
        reason: `composePaidCarrierResult ${seamGrainIssues.join('; ')}.`,
        executed: { workerProgramsRun },
        metrics: { afterSeamP95: round3(afterSeamP95), grainAppliedSigma: round3(grainAppliedSigma), afterGrainErr: round3(afterGrainErr) },
      };
    }
    if (composedSeam.measurements.outsideFeatherMaxDelta !== 0) {
      return { reason: `composePaidCarrierResult leaked outside feather (maxDelta=${composedSeam.measurements.outsideFeatherMaxDelta}).`, executed: { workerProgramsRun }, metrics: {} };
    }

    // Clean-sham counterfactual must stay byte-identical.
    const sham = composePaidCarrierResult({
      source: truth.slice(),
      frame: truth.slice(),
      mask: cMask,
      width: cw,
      height: ch,
      target: { source: truth.slice(), mask: cMask, width: cw, height: ch },
      focus: null,
      fullFrame: true,
      gateMode: 'off',
      targetRects: null,
      prompt: 'Harmonize the pasted layer tone and repair the seam step.',
    });
    if (!Buffer.from(sham.pixels).equals(Buffer.from(truth))) {
      return { reason: 'composePaidCarrierResult mutated a clean-sham surface.', executed: { workerProgramsRun }, metrics: {} };
    }

    // 4c. Regional independent carrier scale recovery + canonical region pixel lock.
    const rw = 320, rh = 256;
    const rMask = new Uint8Array(rw * rh * 4);
    for (let y = 40; y < 216; y++) {
      for (let x = 50; x < 270; x++) {
        if (!(x >= 222 && x < 229 && y >= 88 && y < 96) && x !== 83) rMask[(y * rw + x) * 4 + 3] = 255;
      }
    }
    const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
    const renderPanel = (dx = 0, dy = 0, scaleX = 1, scaleY = 1, edited = false) => {
      const out = new Uint8Array(rw * rh * 4);
      for (let y = 0; y < rh; y++) {
        for (let x = 0; x < rw; x++) {
          const sx = (x - 159.5 - dx) / scaleX + 159.5;
          const sy = (y - 127.5 - dy) / scaleY + 127.5;
          const edge = Math.min(sx - 42, 277 - sx, sy - 32, 223 - sy);
          const steel = 120 + 18 * Math.sin(sx / 7 + sy / 13) + 11 * Math.cos(sx / 11 - sy / 4);
          const rim = steel + 34 * clamp01((8 - edge) / 3);
          const plate = rim + 10 * clamp01((edge - 6) / 3);
          const edit = edited && sx > 118 && sx < 208 && sy > 108 && sy < 158 ? 12 : 0;
          const coverage = clamp01((edge + 1.5) / 3);
          const idx = (y * rw + x) * 4;
          out[idx] = Math.round(255 + coverage * (plate + edit - 255));
          out[idx + 1] = Math.round(255 + coverage * (plate + edit + 5 - 255));
          out[idx + 2] = Math.round(255 + coverage * (plate + edit + 10 - 255));
          out[idx + 3] = 255;
        }
      }
      return out;
    };
    const rSource = renderPanel();
    const fit = registerGeminiCarrierFrame({
      candidate: renderPanel(18, -18, 0.96, 1.03, true),
      reference: rSource,
      mask: rMask,
      mapping: null,
      requireFarAgreement: true,
      candidateWidth: rw,
      candidateHeight: rh,
      targetWidth: rw,
      targetHeight: rh,
    });
    if (!fit.reRegistered || Math.abs(fit.scaleX - 0.96) > 0.006 || Math.abs(fit.scaleY - 1.03) > 0.006) {
      return { reason: `Regional independent carrier scale recovery failed (reRegistered=${fit.reRegistered}, scaleX=${fit.scaleX}, scaleY=${fit.scaleY}).`, executed: { workerProgramsRun }, metrics: {} };
    }
    const aligned = alignCandidateToSourceOutsideMask(rSource, fit.pixels, rMask, rw, rh, 0);
    if (!aligned.ok) {
      return { reason: `Regional scale-recovered frame failed alignment check (${aligned.reason}).`, executed: { workerProgramsRun }, metrics: {} };
    }
    const regComposed = composePaidCarrierResult({
      frame: fit.pixels,
      source: rSource,
      mask: rMask,
      width: rw,
      height: rh,
      regionalPatch: true,
      fullFrame: true,
      target: { source: rSource, mask: rMask, width: rw, height: rh },
      focus: null,
      targetRects: null,
      gateMode: 'off',
      prompt: 'Change the surface tone inside the marked area.',
      carrierRegistration: fit,
    });
    const canonical = await createCanonicalApprovedRegion(rMask, rw, rh);
    const keepLock = await verifyDocumentStripsAgainstCanonicalRegion({
      canonicalRegion: canonical,
      rect: { x: 0, y: 0, width: rw, height: rh },
      committedLayerRgba: regComposed.pixels,
      form: 'replacement',
      readBeforeStrip: async strip => rSource.subarray(strip.y * rw * 4, (strip.y + strip.height) * rw * 4),
      stripRows: 32,
    });
    if (!keepLock || !keepLock.ok || keepLock.outsideChangedPixels !== 0 || regComposed.measurements.outsideFeatherMaxDelta !== 0) {
      return { reason: `Regional carrier composition violated pixel lock (outsideChanged=${keepLock?.outsideChangedPixels ?? -1}).`, executed: { workerProgramsRun }, metrics: {} };
    }

    // Adversarial pixel-lock rejection: dark boundary spill + 1-byte exterior mutation witness.
    const white = new Uint8Array(cw * ch * 4).fill(245);
    for (let i = 0; i < cw * ch; i++) white[i * 4 + 3] = 255;
    const spillFrame = white.slice();
    for (let y = 108; y < 148; y++) for (let x = 86; x < 126; x++) spillFrame.set([0, 0, 0, 255], (y * cw + x) * 4);
    let spillRejected = false;
    try {
      composePaidCarrierResult({
        source: white, frame: spillFrame, mask: cMask, width: cw, height: ch,
        target: { source: white, mask: cMask, width: cw, height: ch },
        focus: null, fullFrame: true, gateMode: 'off', targetRects: null, regionalPatch: true, prompt: 'Remove the mark.',
      });
    } catch {
      spillRejected = true;
    }
    let mutationCaught = false;
    const mutated = regComposed.pixels.slice();
    const protectedAt = (88 * rw + 222) * 4;
    mutated[protectedAt] = mutated[protectedAt]! ^ 1;
    try {
      verifyCandidatePixelLock(rSource, mutated, inwardFeatherWeights(rMask, rw, rh));
    } catch (error) {
      mutationCaught = error instanceof GeneralImagePixelLockViolationError;
    }
    if (!spillRejected || !mutationCaught) {
      return { reason: `Pixel-lock adversarial rejection failed (spillRejected=${spillRejected}, mutationCaught=${mutationCaught}).`, executed: { workerProgramsRun }, metrics: {} };
    }

    // 4d. Zero-permission matteEdge alpha lock (catches matte rim alpha writes outside permission).
    const ms = 48;
    const mData = new Uint8Array(ms * ms * 4);
    const mHard = new Uint8Array(ms * ms);
    const zeroPerm = new Uint8Array(ms * ms);
    for (let y = 0; y < ms; y++) {
      for (let x = 0; x < ms; x++) {
        const i = y * ms + x;
        const d = 14 - Math.hypot(x - 24, y - 24);
        const inside = d >= 0;
        mHard[i] = inside ? 255 : 0;
        const mix = d >= -1.5 && d <= 1.5 ? 0.5 : inside ? 1 : 0;
        const r = Math.round(244 * (1 - mix) + 42 * mix);
        const g = Math.round(244 * (1 - mix) + 64 * mix);
        const b = Math.round(244 * (1 - mix) + 102 * mix);
        mData.set([r, g, b, 255], i * 4);
      }
    }
    const matteRes = decontaminateMatteRim(
      { width: ms, height: ms, roi: { x: 0, y: 0, width: ms, height: ms }, data: mData.slice() },
      mHard,
      { permission: zeroPerm, rimRadiusPx: 3 },
    );
    let matteAlphaLeaked = 0;
    let matteRgbLeaked = 0;
    for (let i = 0; i < ms * ms; i++) {
      if (matteRes.alpha[i] !== mHard[i]) matteAlphaLeaked++;
      const p = i * 4;
      if (matteRes.raster.data[p] !== mData[p] || matteRes.raster.data[p + 1] !== mData[p + 1]
        || matteRes.raster.data[p + 2] !== mData[p + 2] || matteRes.raster.data[p + 3] !== mData[p + 3]) matteRgbLeaked++;
    }
    if (matteAlphaLeaked > 0 || matteRgbLeaked > 0) {
      return {
        reason: `decontaminateMatteRim leaked outside zero permission (alphaLeaked=${matteAlphaLeaked}, rgbLeaked=${matteRgbLeaked}).`,
        executed: { workerProgramsRun, matteReached: matteRes.counters.reached },
        metrics: { matteAlphaLeaked, matteRgbLeaked },
      };
    }

    // 4e. Screened-Poisson 4x preview-vs-native scale invariance (catches cold native Keep drift).
    const solveSeamAtScale = (scale: number) => {
      const w = 128 * scale;
      const h = 128 * scale;
      const edge = 12 * scale;
      const d = new Uint8Array(w * h * 4);
      const m = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = y * w + x;
          const v = x < edge ? 180 : 120;
          d.set([v, v, v, 255], i * 4);
          m[i] = x >= edge ? 255 : 0;
        }
      }
      return screenedPoissonBlend({ width: w, height: h, data: d }, m, undefined, undefined, scale);
    };
    const seamPreview = solveSeamAtScale(1);
    const seamNative4x = solveSeamAtScale(4);
    let maxKeepScaleDrift = 0;
    for (let x = 12; x < 128; x++) {
      const pVal = seamPreview.raster.data[(64 * 128 + x) * 4]!;
      const nAvg = (
        seamNative4x.raster.data[(258 * 512 + 4 * x) * 4]!
        + seamNative4x.raster.data[(258 * 512 + 4 * x + 1) * 4]!
        + seamNative4x.raster.data[(258 * 512 + 4 * x + 2) * 4]!
        + seamNative4x.raster.data[(258 * 512 + 4 * x + 3) * 4]!
      ) / 4;
      maxKeepScaleDrift = Math.max(maxKeepScaleDrift, Math.abs(pVal - nAvg));
    }
    if (maxKeepScaleDrift > 1.5) {
      return {
        reason: `screenedPoissonBlend 4x native Keep drifted from preview (maxDrift=${maxKeepScaleDrift.toFixed(2)} > 1.5 sRGB).`,
        executed: { workerProgramsRun, seamPreviewDriven: seamPreview.drivenSamples, seamNativeDriven: seamNative4x.drivenSamples },
        metrics: { maxKeepScaleDrift: round3(maxKeepScaleDrift) },
      };
    }

    return {
      reason: null,
      executed: {
        workerProgramsRun,
        groundApplied: groundResult.measurements.groundApplied ?? 0,
        composeCalls: 4,
        matteReached: matteRes.counters.reached,
        seamNativeDriven: seamNative4x.drivenSamples,
        adversarialRejected: Number(spillRejected) + Number(mutationCaught) + 1,
      },
      metrics: {
        seamP95After: round3(afterSeamP95),
        grainAppliedSigma: round3(grainAppliedSigma),
        grainRatioErr: round3(afterGrainErr),
        regionalScaleX: round3(fit.scaleX),
        regionalScaleY: round3(fit.scaleY),
        matteAlphaLeaked,
        maxKeepScaleDrift: round3(maxKeepScaleDrift),
        outsideFeatherMaxDelta: regComposed.measurements.outsideFeatherMaxDelta ?? null,
      },
    };
  });
}

// ── 5. Typecheck, cassette and ratchet checks ────────────────────────────────
async function runTypecheckScriptsCheck(repo: string): Promise<RuntimeGateCheckResult> {
  return timed('typecheck-scripts', async () => {
    try {
      await exec('npx', ['--no-install', 'tsc', '-p', 'tsconfig.scripts.json'], { cwd: repo, maxBuffer: 8 * 1024 * 1024 });
      return { reason: null, executed: { tscRuns: 1 }, metrics: { errors: 0 } };
    } catch (error) {
      const stdout = typeof error === 'object' && error !== null && 'stdout' in error ? String((error as { stdout: unknown }).stdout) : '';
      const stderr = typeof error === 'object' && error !== null && 'stderr' in error ? String((error as { stderr: unknown }).stderr) : '';
      const lines = `${stdout}\n${stderr}`.split('\n').map(line => line.trim()).filter(Boolean);
      const firstError = lines.find(line => line.includes('error TS')) ?? lines[0] ?? 'tsc -p tsconfig.scripts.json failed.';
      const errorCount = lines.filter(line => line.includes('error TS')).length;
      return {
        reason: `typecheck:scripts failed (${errorCount || 1} error${errorCount === 1 ? '' : 's'}): ${firstError}`,
        executed: { tscRuns: 1 },
        metrics: { errors: errorCount || 1 },
      };
    }
  });
}

type LiveRatchetRow = Readonly<{ id: string; grid: string; route: string; counts: Readonly<Record<string, number>> }>;
const ratchetCell = (row: Pick<LiveRatchetRow, 'id' | 'grid'>) => JSON.stringify([row.id, row.grid]);

/**
 * Measured guard counts from the live fast neighbour rows, compared with the committed ceilings and execution floors.
 * Only what this check really ran is compared: the failing cells (never above the baseline, no new failing id) and the
 * removal-competition / worker-retry executions. Cell totals of the full matrix and the worker, census and replay
 * counts are not measured here, so they are neither reported nor invented.
 */
export function evaluateLiveGuardRatchet(
  rows: readonly LiveRatchetRow[],
  baseline: Pick<GuardCeilings, 'neighbourFailing'> & { readonly failures: Pick<GuardCeilings['failures'], 'neighbours'> },
  executionFloors: Readonly<Record<string, number>>,
): { counts: { neighbourCells: number; neighbourFailing: number; removalCompetition: number; workerRetry: number }; issues: string[] } {
  const failing = [...new Set(rows.filter(row => ['protected', 'excluded', 'exterior', 'alpha'].some(key => (row.counts[key] ?? 0) > 0)).map(ratchetCell))].sort();
  const counts = {
    neighbourCells: new Set(rows.map(ratchetCell)).size,
    neighbourFailing: failing.length,
    removalCompetition: new Set(rows.filter(row => row.id.startsWith('competition/')).map(ratchetCell)).size,
    workerRetry: new Set(rows.filter(row => row.id.startsWith('worker-retry/') && row.route.includes('host:retry-source:')).map(ratchetCell)).size,
  };
  const issues: string[] = [];
  if (counts.neighbourFailing > baseline.neighbourFailing) issues.push(`neighbourFailing rose from ${baseline.neighbourFailing} to ${counts.neighbourFailing}.`);
  const known = new Set(baseline.failures.neighbours);
  const added = failing.filter(item => !known.has(item));
  if (added.length) issues.push(`neighbours added ${added.length} failing cells.`);
  for (const target of ['removalCompetition', 'workerRetry'] as const) {
    const floor = executionFloors[target] ?? 1;
    if (counts[target] < 1) issues.push(`${target} did not execute.`);
    else if (counts[target] < floor) issues.push(`${target} executions fell from ${floor} to ${counts[target]}.`);
  }
  return { counts, issues };
}

export async function runPaidCarrierCassetteReplayCheck(
  options: Readonly<{ manifestDir?: string; generate?: typeof generateBank; compose?: Parameters<typeof replayPaidCarrierCassette>[1] extends infer O ? O extends { compose?: infer C } ? C : never : never }> = {},
): Promise<RuntimeGateCheckResult> {
  return timed('paid-carrier-cassette-replay', async (): Promise<CheckOutcome> => {
    const manifestDir = await assertDevelopmentPath(options.manifestDir ?? PAID_CARRIER_BANK_DIR);
    const manifest = JSON.parse(await readFile(join(manifestDir, PAID_CARRIER_BANK_MANIFEST), 'utf8')) as { cassettes?: BankManifestEntry[] };
    const entries = manifest.cassettes ?? [];
    const rerecord = 'Re-record deliberately with: PAID_CARRIER_BANK_RECORD=1 npx vite-node scripts/engine-eval/generatePaidCarrierCassetteBank.ts, and review the manifest diff.';
    if (entries.length < 4) return { reason: `Paid carrier cassette manifest holds ${entries.length} cassettes; at least 4 are required. ${rerecord}`, executed: { cassettes: entries.length }, metrics: {} };
    // The cassettes are synthetic and generated here, in a temp dir, on every run; no image is committed.
    const bank = await mkdtemp(join(tmpdir(), 'paid-carrier-bank-'));
    const changed: string[] = [];
    let accepted = 0, refused = 0, pixelsChanged = 0, networkCalls = 0;
    try {
      const generated = await (options.generate ?? generateBank)(bank);
      const pinned = new Set(entries.map(entry => entry.name));
      for (const item of generated) if (!pinned.has(item.name)) changed.push(`${item.name}: generated but not pinned in the manifest`);
      for (const entry of entries) {
        if (!generated.some(item => item.name === entry.name)) { changed.push(`${entry.name}: in the manifest but no longer generated`); continue; }
        const report = replayPaidCarrierCassette(await loadPaidCarrierCassette(join(bank, entry.name)), options.compose ? { compose: options.compose } : {});
        networkCalls += report.networkCalls;
        pixelsChanged += report.pixels?.changedPixels ?? 0;
        if (entry.verdict === 'accepted') accepted++; else refused++;
        // Pinned to the manifest, the recording made now by the generator, and the replay on the current code: all must agree.
        if (report.recorded.verdict !== entry.verdict || report.recorded.rejectedCheck !== entry.rejectedCheck) {
          changed.push(`${entry.name}: manifest says ${entry.verdict}(${entry.rejectedCheck ?? '-'}) but the generated cassette recorded ${report.recorded.verdict}(${report.recorded.rejectedCheck ?? '-'})`);
        } else if (report.replay.verdict !== entry.verdict || report.replay.rejectedCheck !== entry.rejectedCheck) {
          changed.push(`${entry.name}: recorded ${entry.verdict}(${entry.rejectedCheck ?? '-'}) now replays ${report.replay.verdict}(${report.replay.rejectedCheck ?? '-'})`);
        } else if (entry.verdict === 'accepted' && (report.replay.outsideMaskChangedPixels ?? 0) > 0) {
          changed.push(`${entry.name}: accepted replay changed ${report.replay.outsideMaskChangedPixels} pixels outside the mask`);
        }
      }
    } finally {
      await rm(bank, { recursive: true, force: true });
    }
    const executed = { cassettes: entries.length, acceptedCassettes: accepted, refusedCassettes: refused };
    const metrics = { cassetteVerdictChanges: changed.length, replayPixelsChanged: pixelsChanged, networkCalls };
    if (networkCalls > 0) return { reason: `Paid carrier replay attempted ${networkCalls} network call(s).`, executed, metrics };
    if (changed.length > 0) return { reason: `Paid carrier verdict changed on ${changed.length} cassette(s): ${changed.join('; ')}. ${rerecord}`, executed, metrics };
    return { reason: null, executed, metrics };
  });
}

/**
 * $0 end-to-end paid removal dry run (paidPipelineDryRun): the real brief, request, Gemini adapter (stubbed fetcher, captured
 * POST JSON) and composition on synthetic live-shaped photos. Fails on any live-10 class: the target unnamed or named twice,
 * a mask image that is not the gate's geometry, a reframed reply composed, a ring, stipple or drift on the written core,
 * a pixel changed outside the zone, or a call reaching the provider host.
 */
export async function runPaidPipelineDryRunCheck(): Promise<RuntimeGateCheckResult> {
  return timed('paid-pipeline-dry-run', async (): Promise<CheckOutcome> => {
    const report = await runPaidPipelineDryRun();
    const accepted = report.scenarios.filter(item => item.outcome === 'accepted').length;
    const executed = {
      scenarios: report.scenarios.length,
      posts: report.scenarios.reduce((sum, item) => sum + item.posts, 0),
      acceptedReplies: accepted,
      refusedReplies: report.scenarios.length - accepted,
      maskImagesSent: report.scenarios.filter(item => item.sentImages === 2 && item.transport !== 'hard-mask').length,
      hardMaskCalls: report.scenarios.filter(item => item.transport === 'hard-mask').length,
    };
    const metrics = { networkCalls: report.networkCalls, issues: report.issues.length };
    if (executed.posts !== report.scenarios.length) return { reason: `Paid dry run sent ${executed.posts} POSTs for ${report.scenarios.length} scenarios.`, executed, metrics };
    if (report.issues.length > 0) return { reason: `Paid pipeline dry run: ${report.issues.join('; ')}.`, executed, metrics };
    return { reason: null, executed, metrics };
  });
}

/**
 * Engine-eval receipt JSON added or modified by the candidate diff (`baseRef...HEAD`) or by `checkCommit` alone.
 * A `checkCommit` that does not resolve, or whose diff fails, is refused: reading it as "no receipts" would report
 * ready for a commit the gate never saw. The `baseRef` path keeps reading a failed diff as no receipts.
 */
export async function listTouchedEngineEvalReceipts(
  repo: string,
  options: Readonly<{ baseRef: string; checkCommit?: string }>,
): Promise<{ readonly files: readonly string[] } | { readonly reason: string }> {
  const git = async (args: string[]) => (await exec('git', args, { cwd: repo, maxBuffer: 4 * 1024 * 1024 })).stdout.trim();
  const toJson = (out: string) => out.split('\n').map(s => s.trim()).filter(s => s.endsWith('.json'));
  const commit = options.checkCommit;
  if (commit === undefined) {
    return { files: toJson(await git(['diff', '--name-only', '--diff-filter=AM', `${options.baseRef}...HEAD`, '--', 'scripts/engine-eval']).catch(() => '')) };
  }
  const resolved = await git(['rev-parse', '--verify', '--quiet', `${commit}^{commit}`]).catch(() => '');
  if (!resolved) return { reason: `--check-commit ${commit} is not a commit in this repository; refusing to check receipts it cannot see.` };
  try {
    return { files: toJson(await git(['diff', '--name-only', '--diff-filter=AM', `${resolved}^1`, resolved, '--', 'scripts/engine-eval'])) };
  } catch {
    return { reason: `--check-commit ${commit} could not be diffed against its first parent; refusing to check receipts it cannot see.` };
  }
}

async function runGuardRatchetCheck(
  repo: string,
  options: Readonly<{ baseRef: string; checkCommit?: string }>,
): Promise<RuntimeGateCheckResult> {
  return timed('guard-ratchet', async (): Promise<CheckOutcome> => {
    // 6a. Live fast neighbour + paid-neighbour guards (preview + keep-2x + keep-odd).
    const fastRecipes = [...competitionRecipes, ...retryRecipes];
    const lookup = new Map(fastRecipes.map(recipe => [recipe.id, recipe]));
    const [hostRows, paidRows] = await Promise.all([
      auditNeighbourRung(fastRecipes.map(fixtureFor), (fixture, grid) => runNeighbourRepair(lookup.get(fixture.id)!, grid)),
      auditPaidNeighbours(paidNeighbourIds),
    ]);
    const liveRows = [...hostRows, ...paidRows];
    const liveFailures = liveRows.filter(hasNeighbourViolation);
    const liveFailingCells = new Set(liveFailures.map(row => `${row.id}/${row.grid}`)).size;
    if (liveFailingCells > 0) {
      const first = liveFailures[0]!;
      return {
        reason: `Live fast neighbour guard failed on ${liveFailingCells} cell(s) (first: ${first.id}/${first.grid}).`,
        executed: { liveNeighbourCells: liveRows.length, paidNeighbourCells: paidRows.length },
        metrics: { liveFailingCells, verdict: 'blocked' },
      };
    }

    // 6b. Worker entrypoint packing & 32,768-char program budget headroom.
    const probePrograms = [
      'def edit(images, context):\n    source = images[context["sourceAssetId"]]\n    return {"pixels": source.copy(), "summary": "noop", "measurements": {"changed": 0}}\n',
      [
        'def edit(images, context):',
        '    source = images[context["sourceAssetId"]]',
        '    subject = images["subject-mask"][..., 3] > 0',
        '    floor = (images["floor-mask"][..., 3] > 0) & ~subject',
        '    h = harmonize_subject_to_scene(source, subject, strength=0.4, edit_mask=subject, fill_holes=False)',
        '    s = add_contact_shadow(source, subject, ground_mask=floor, edit_mask=floor, contact_strength=0.5, cast_strength=0)',
        '    m = composite_floor_shadow(h["pixels"], s["pixels"], floor, source_rgba=source, subject_mask=subject, edit_mask=floor, feather_px=0)',
        '    return {"pixels": m["pixels"], "summary": "ok", "measurements": {"groundApplied": 1}}',
      ].join('\n'),
    ];
    let maxPackedChars = 0;
    for (const source of probePrograms) {
      const prepared = prepareGeneralImageProgram(source);
      if (!prepared) {
        return { reason: 'Worker program packing failed for a shipped helper entrypoint.', executed: { liveNeighbourCells: liveRows.length }, metrics: { verdict: 'blocked' } };
      }
      maxPackedChars = Math.max(maxPackedChars, prepared.program.length);
    }
    const packingHeadroom = GENERAL_IMAGE_LIMITS.maxProgramCharacters - maxPackedChars;
    if (packingHeadroom < 5_000) {
      return {
        reason: `Packed worker program exceeded safe headroom (${maxPackedChars}/${GENERAL_IMAGE_LIMITS.maxProgramCharacters} chars, headroom=${packingHeadroom}).`,
        executed: { liveNeighbourCells: liveRows.length, packedPrograms: probePrograms.length },
        metrics: { maxPackedChars, packingHeadroom, verdict: 'blocked' },
      };
    }

    // 6c. Guard ratchet baseline contract, live counter floor check, & blocked-verdict scan on diff-touched receipts.
    const censusVitePath = await assertDevelopmentPath(join(repo, 'scripts/engine-eval/guardCensus.vite.ts'));
    const censusViteSrc = await readFile(censusVitePath, 'utf8');
    const instrumentedPaths = [...censusViteSrc.matchAll(/\['([^']+\.ts)'/g)].map(match => match[1]!);
    const instrumentedBodies = await Promise.all(
      instrumentedPaths.map(async rel => readFile(await assertDevelopmentPath(join(repo, rel)), 'utf8')),
    );
    const missingTargetSymbols = CENSUS_EXECUTION_TARGETS.filter(
      target => !instrumentedBodies.some(body => new RegExp(`\\b${target}\\b`).test(body)),
    );
    if (missingTargetSymbols.length > 0) {
      return {
        reason: `Census execution targets missing from instrumented modules: ${missingTargetSymbols.join(', ')}.`,
        executed: { liveNeighbourCells: liveRows.length, instrumentedModules: instrumentedPaths.length },
        metrics: { verdict: 'blocked' },
      };
    }

    const baselinePath = await assertDevelopmentPath(join(repo, 'scripts/engine-eval/guardRatchetMain.json'));
    const floorsPath = await assertDevelopmentPath(join(repo, 'scripts/engine-eval/guardRatchet.json'));
    const [baseline, floorSpec, liveGuardCounters] = await Promise.all([
      readFile(baselinePath, 'utf8').then(raw => JSON.parse(raw) as GuardCeilings),
      readFile(floorsPath, 'utf8').then(raw => JSON.parse(raw) as GuardRatchetFloorSpec),
      collectCoreFlowGuardCounters(),
    ]);
    const liveRatchet = evaluateLiveGuardRatchet(hostRows, baseline, floorSpec.executionFloors);
    const liveCounterIssues = ratchetCounterIssues(liveGuardCounters, floorSpec);
    const brokenCounterIssues = ratchetCounterIssues(
      { ...liveGuardCounters, photoPhysicsProfile: { reached: 1, triggered: 1, adversarialRejected: 0 } },
      floorSpec,
    );
    if (liveCounterIssues.length > 0 || brokenCounterIssues.length === 0 || liveRatchet.issues.length > 0) {
      return {
        reason: `Guard ratchet check failed (liveCounterIssues=${liveCounterIssues.join('; ') || '0'}, brokenCounterSelfTest=${brokenCounterIssues.length === 0 ? 'did not fire' : 'ok'}, liveRatchetIssues=${liveRatchet.issues.join('; ') || '0'}).`,
        executed: {
          liveNeighbourCells: liveRows.length,
          matrixRecipesCount: matrixRecipes.length,
          coreFlowGuards: CORE_FLOW_GUARD_IDS.length,
        },
        metrics: { verdict: 'blocked', ...liveRatchet.counts },
      };
    }

    // Check any engine-eval receipt JSON touched by the candidate diff (or explicit --check-commit) for verdict:"blocked".
    const git = async (args: string[]) => (await exec('git', args, { cwd: repo, maxBuffer: 4 * 1024 * 1024 })).stdout.trim();
    const touched = await listTouchedEngineEvalReceipts(repo, options);
    if ('reason' in touched) {
      return {
        reason: touched.reason,
        executed: { liveNeighbourCells: liveRows.length, paidNeighbourCells: paidRows.length, packedPrograms: probePrograms.length },
        metrics: { verdict: 'blocked' },
      };
    }
    const touchedFiles = touched.files;
    const blockedReceipts: BlockedReceiptFinding[] = [];
    for (const relative of touchedFiles) {
      const raw = options.checkCommit
        ? await git(['show', `${options.checkCommit}:${relative}`])
        : await readFile(await assertDevelopmentPath(join(repo, relative)), 'utf8');
      const blocked = findBlockedVerdictInJson(relative, raw);
      if (blocked) blockedReceipts.push(blocked);
    }
    if (blockedReceipts.length > 0) {
      const first = blockedReceipts[0]!;
      return {
        reason: `Blocked receipt verdict in diff: ${first.path} has verdict="${first.verdict}".`,
        executed: {
          liveNeighbourCells: liveRows.length,
          paidNeighbourCells: paidRows.length,
          packedPrograms: probePrograms.length,
          scannedReceipts: touchedFiles.length,
        },
        metrics: {
          liveFailingCells,
          packingHeadroom,
          blockedReceipts: blockedReceipts.length,
          verdict: 'blocked',
        },
      };
    }

    return {
      reason: null,
      executed: {
        liveNeighbourCells: liveRows.length,
        paidNeighbourCells: paidRows.length,
        packedPrograms: probePrograms.length,
        scannedReceipts: touchedFiles.length,
      },
      metrics: {
        liveFailingCells,
        maxPackedChars,
        packingHeadroom,
        blockedReceipts: 0,
        ...liveRatchet.counts,
        verdict: 'ready',
      },
    };
  });
}

// ── 6. Runner ────────────────────────────────────────────────────────────────
export interface RunRuntimeGateOptions {
  readonly repo: string;
  readonly only?: readonly RuntimeGateCheckId[];
  readonly baseRef?: string;
  readonly checkCommit?: string;
  readonly budgetSeconds?: number;
}

export async function runRuntimeGate(options: RunRuntimeGateOptions): Promise<RuntimeGateSummary> {
  const started = performance.now();
  const repo = await assertDevelopmentPath(options.repo);
  const selected = new Set<RuntimeGateCheckId>(options.only?.length ? options.only : RUNTIME_GATE_CHECK_IDS);
  const baseRef = options.baseRef ?? 'origin/main';
  const budgetSeconds = options.budgetSeconds ?? DEFAULT_BUDGET_SECONDS;
  const python = resolvePython311();
  const git = async (args: string[]) => (await exec('git', args, { cwd: repo })).stdout.trim();
  const [revision, mainRevision] = await Promise.all([
    git(['rev-parse', 'HEAD']),
    git(['rev-parse', baseRef]).catch(() => git(['rev-parse', 'HEAD'])),
  ]);

  const realTmp = await realpath(tmpdir());
  const workDir = await mkdtemp(join(realTmp, 'gimpshop-rtgate-'));
  const results = new Map<RuntimeGateCheckId, RuntimeGateCheckResult>();

  try {
    const tasks: Promise<void>[] = [];
    if (selected.has('typecheck-scripts')) {
      tasks.push(runTypecheckScriptsCheck(repo).then(res => { results.set(res.id, res); }));
    }
    if (selected.has('insertion-blend-subset')) {
      tasks.push(runInsertionBlendSubsetCheck(repo, workDir, python).then(res => { results.set(res.id, res); }));
    }
    if (selected.has('damage-repair-subset')) {
      tasks.push(runDamageRepairSubsetCheck(repo, workDir, python).then(res => { results.set(res.id, res); }));
    }
    if (selected.has('turn1-local-first-and-crop-hold')) {
      tasks.push(runTurn1LocalFirstAndCropHoldCheck().then(res => { results.set(res.id, res); }));
    }
    if (selected.has('worker-and-paid-carrier-entrypoints')) {
      tasks.push(runWorkerAndPaidCarrierCheck(python).then(res => { results.set(res.id, res); }));
    }
    if (selected.has('paid-carrier-cassette-replay')) {
      tasks.push(runPaidCarrierCassetteReplayCheck().then(res => { results.set(res.id, res); }));
    }
    if (selected.has('paid-pipeline-dry-run')) {
      tasks.push(runPaidPipelineDryRunCheck().then(res => { results.set(res.id, res); }));
    }
    if (selected.has('guard-ratchet')) {
      tasks.push(runGuardRatchetCheck(repo, { baseRef, checkCommit: options.checkCommit }).then(res => { results.set(res.id, res); }));
    }
    await Promise.all(tasks);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }

  const orderedChecks = RUNTIME_GATE_CHECK_IDS
    .filter(id => selected.has(id))
    .map(id => results.get(id)!);
  const elapsedSeconds = round3((performance.now() - started) / 1000);
  const failures = orderedChecks
    .filter(check => !check.passed)
    .map(check => `${check.id}: ${check.reason ?? 'failed'}`);
  if (elapsedSeconds > budgetSeconds) {
    failures.push(`runtime-budget: elapsed ${elapsedSeconds}s exceeded ${budgetSeconds}s budget.`);
  }
  const passed = failures.length === 0;

  return {
    schema: 1,
    verdict: passed ? 'ready' : 'blocked',
    passed,
    revision,
    mainRevision,
    elapsedSeconds,
    budgetSeconds,
    paidCalls: 0,
    networkCalls: 0,
    checks: orderedChecks,
    failures,
  };
}
