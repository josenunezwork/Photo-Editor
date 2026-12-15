import { homedir } from 'node:os';
import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import type {
  ForgeFamily,
  ForgedCase,
  Raster,
  Rgb,
} from '@/lib/automation/generalImage/layerProgramTypes';
import { applyOperationsPreviewRgba } from '@/lib/automation/generalImage/methodLocalOperations';
import { executeGeneralImageOperationPlan } from '@/lib/automation/generalImage/operationPlanRunner';
import type { OperationCorner } from '@/lib/automation/generalImage/operationRegistry';
import {
  applyGeneralImageRemovalPatch,
  generalImageRemovalWindow,
  resolveGeneralImageRemovalMask,
  type GeneralImageRemovalPatch,
} from '@/lib/automation/generalImage/operationRemoval';
import { measureGeneralImageOperationScene } from '@/lib/automation/generalImage/operationSceneFacts';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { sliceRgbaRect } from '@/lib/automation/generalImage/areaEdit';
import { loadDevOutputs, type CalibrationOutput } from './calibrationData';
import { ciede2000Rgb, measureForgedError, type ForgedErrorMetrics } from './forge';
import {
  buildForgeRecipes,
  DEFAULT_DEV_SMB_ROOT,
  DEFAULT_DEV_STORES_ROOT,
  listDevSmbPhotos,
  listHighResStorePhotos,
  materializeForgedCases,
} from './forgeCorpus';
import {
  buildRealPathMatteAtlas,
  extractRealChangeMask,
  searchBestMatteExpr,
  verifyZeroOutsideMatteDelta,
} from './forgeMatteSearch';
import { cropRgba, readImageRgba, resizeRgbaBilinear } from './imageIo';
import { loadEvalTaskSelection } from './tasks';
import { EVAL_TASK_SETS, type EvalTaskDefinition } from './types';
import { resolveIsolatedPython } from '../gate/pythonRuntime.mjs';
import { isEntryModule } from '../lib/isEntryModule';

const execFileAsync = promisify(execFile);
const EXECUTORS_PY = fileURLToPath(new URL('./forgeExecutors.py', import.meta.url));

const SCRATCH_OUT_ROOT = '/private/tmp/claude-501/-Users-USER--claude-spares-spare-HM34va/9338108a-b2be-4bf6-b52f-720f3f41bf21/scratchpad/codex/out';
export const DEFAULT_CONSENSUS_ARCHIVES = [
  `${SCRATCH_OUT_ROOT}/loopnoise2.report/main-a`,
  `${SCRATCH_OUT_ROOT}/loopnoise2.report/main-b`,
  `${SCRATCH_OUT_ROOT}/loopnoise6.report/main-b`,
] as const;
export const DEFAULT_CONSENSUS_REFERENCE = `${homedir()}/.gimpshop-worktrees/cx-plan-judges1/node_modules/.cache/engine-judge-calibration/run`;
export const DEFAULT_MAIN_A2_ARCHIVE = `${homedir()}/.gimpshop-worktrees/cx-v2fix1b/.tmp/v2fix1b-operator/main-a2`;
export const DEFAULT_EXPANDED_MAIN_A = `${SCRATCH_OUT_ROOT}/plan-baseline5.report/main-a`;
export const DEFAULT_EXPANDED_MAIN_B = `${SCRATCH_OUT_ROOT}/plan-baseline5.report/main-b`;

/** Average-tie rank vector (1-based) for rank correlation metrics. */
function averageRanks(values: readonly number[]): number[] {
  const indexed = values.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const ranks = new Array<number>(values.length);
  let i = 0;
  while (i < indexed.length) {
    let j = i;
    while (j + 1 < indexed.length && indexed[j + 1]!.v === indexed[i]!.v) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) ranks[indexed[k]!.i] = avg;
    i = j + 1;
  }
  return ranks;
}

/** Spearman rank correlation rho in [-1, 1]; returns 0 for constant or <2 inputs. */
export function spearmanRankCorrelation(xs: readonly number[], ys: readonly number[]): number {
  if (xs.length !== ys.length || xs.length < 2) return 0;
  const rx = averageRanks(xs);
  const ry = averageRanks(ys);
  const mx = rx.reduce((a, b) => a + b, 0) / rx.length;
  const my = ry.reduce((a, b) => a + b, 0) / ry.length;
  let num = 0;
  let dx2 = 0;
  let dy2 = 0;
  for (let i = 0; i < rx.length; i++) {
    const dx = rx[i]! - mx;
    const dy = ry[i]! - my;
    num += dx * dy;
    dx2 += dx * dx;
    dy2 += dy * dy;
  }
  return dx2 > 0 && dy2 > 0 ? Number((num / Math.sqrt(dx2 * dy2)).toFixed(4)) : 0;
}

/** Kendall tau-b rank correlation in [-1, 1]. */
export function kendallTau(xs: readonly number[], ys: readonly number[]): number {
  if (xs.length !== ys.length || xs.length < 2) return 0;
  let conc = 0;
  let disc = 0;
  let tx = 0;
  let ty = 0;
  for (let i = 0; i < xs.length; i++) {
    for (let j = i + 1; j < xs.length; j++) {
      const sx = Math.sign(xs[i]! - xs[j]!);
      const sy = Math.sign(ys[i]! - ys[j]!);
      if (sx === 0 && sy === 0) continue;
      if (sx === 0) tx++;
      else if (sy === 0) ty++;
      else if (sx === sy) conc++;
      else disc++;
    }
  }
  const denom = Math.sqrt((conc + disc + tx) * (conc + disc + ty));
  return denom > 0 ? Number(((conc - disc) / denom).toFixed(4)) : 0;
}

export type KillTestVerdict = 'pass' | 'change' | 'abandon';

export function evaluateKt0Decision(input: {
  readonly familySpearman: number;
  readonly withinExecutorAgreement: number;
}): { readonly verdict: KillTestVerdict; readonly reason: string } {
  // Forge sanity passes if forged error agrees positively with consensus archive rankings across families
  // and ranks stronger within-family executors ahead of weaker ones.
  if (input.familySpearman >= 0.5 && input.withinExecutorAgreement >= 0.75) {
    return {
      verdict: 'pass',
      reason: `Forged error tracks consensus archive ranking (family Spearman rho=${input.familySpearman}, within-family executor ordering=${(input.withinExecutorAgreement * 100).toFixed(1)}%).`,
    };
  }
  return {
    verdict: 'change',
    reason: `Forged error does not cleanly match consensus archive ranking (family Spearman rho=${input.familySpearman}, within-family=${(input.withinExecutorAgreement * 100).toFixed(1)}%); fall back to consensus replay for affected proofs.`,
  };
}

export function evaluateKt1Decision(input: {
  readonly forgedReachNoBox: number;
  readonly forgedReachOracleBox: number;
  readonly realReachNoBox: number;
  readonly realReachOracleBox: number;
  readonly maxOutsideMatteDelta: number;
}): {
  readonly verdict: KillTestVerdict;
  readonly d1KeepNearField: boolean;
  readonly d1DeltaForgedPts: number;
  readonly d1DeltaRealPts: number;
  readonly reason: string;
} {
  const bestForged = Math.max(input.forgedReachNoBox, input.forgedReachOracleBox);
  const bestReal = Math.max(input.realReachNoBox, input.realReachOracleBox);
  const d1DeltaForgedPts = Number(((input.forgedReachOracleBox - input.forgedReachNoBox) * 100).toFixed(2));
  const d1DeltaRealPts = Number(((input.realReachOracleBox - input.realReachNoBox) * 100).toFixed(2));
  const d1KeepNearField = d1DeltaForgedPts >= 10 || d1DeltaRealPts >= 10;

  if (input.maxOutsideMatteDelta > 0) {
    return {
      verdict: 'abandon',
      d1KeepNearField,
      d1DeltaForgedPts,
      d1DeltaRealPts,
      reason: `Non-zero outside-matte delta (${input.maxOutsideMatteDelta}) violates arithmetic pixel lock.`,
    };
  }
  if (bestForged >= 0.88 && bestReal >= 0.78) {
    return {
      verdict: 'pass',
      d1KeepNearField,
      d1DeltaForgedPts,
      d1DeltaRealPts,
      reason: `Device-owned where clears KT1 bars (best forged ${(bestForged * 100).toFixed(1)}% >= 88%, best real ${(bestReal * 100).toFixed(1)}% >= 78%, 0 outside-matte delta).`,
    };
  }
  return {
    verdict: 'abandon',
    d1KeepNearField,
    d1DeltaForgedPts,
    d1DeltaRealPts,
    reason: `Tier-0 matte reach falls below KT1 bar (best forged ${(bestForged * 100).toFixed(1)}% vs 88%, best real ${(bestReal * 100).toFixed(1)}% vs 78%; 0 outside-matte delta).`,
  };
}

function median(values: readonly number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

function mean(values: readonly number[]): number {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
}

function percentile(values: readonly number[], p: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]!;
}

async function runPythonExecutorBatch(jobs: readonly Record<string, unknown>[]): Promise<Map<string, Record<string, unknown>>> {
  if (!jobs.length) return new Map();
  const payload = JSON.stringify({ jobs });
  const child = execFileAsync(resolveIsolatedPython(), [EXECUTORS_PY], {
    maxBuffer: 256 * 1024 * 1024,
  });
  // Write JSON batch over stdin cleanly.
  const proc = child.child;
  proc.stdin?.end(payload);
  const { stdout } = await child;
  const parsed = JSON.parse(stdout) as { results: Record<string, unknown>[] };
  return new Map(parsed.results.map(r => [String(r.id), r]));
}

function bytesToBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
}

function base64ToBytes(b64: string): Uint8Array {
  const buf = Buffer.from(b64, 'base64');
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

/** Executes main's TypeScript device executors for a forged case when applicable. */
function runDeviceExecutor(item: ForgedCase): { readonly output: Raster | null; readonly executor: string } {
  const encoded = encodeGeneralImagePixels(item.source.width, item.source.height, item.source.data);
  if (!encoded) return { output: null, executor: 'none' };
  const facts = measureGeneralImageOperationScene(encoded, { width: item.source.width, height: item.source.height }, undefined, false);
  if (!facts) return { output: null, executor: 'none' };
  const enabledAll = {
    ...facts,
    scene: {
      ...facts.scene,
      enabledTypedFamilies: ['framing', 'mark-removal', 'catalogue', 'upscale', 'overlay-text', 'color-variant', 'old-badge', 'compound-corner-framing', 'composite', 'cutout', 'masked-exposure'] as const,
    },
  };

  switch (item.family) {
    case 'corner-badge':
    case 'corner-specks': {
      const corners = facts.scene.corners;
      if (!corners.length) return { output: null, executor: 'remove-corner-mark' };
      const requestedCorner = item.metadata.corner as OperationCorner | undefined;
      if (requestedCorner && !corners.includes(requestedCorner)) return { output: null, executor: 'remove-corner-mark' };
      const targetCorners = requestedCorner ? [requestedCorner] : corners;
      const ops = targetCorners.map(corner => ({ kind: 'remove-corner-mark' as const, parameters: { corner } }));
      const draft = executeGeneralImageOperationPlan({ kind: 'operation-plan', operations: ops }, enabledAll);
      if (!draft) return { output: null, executor: 'remove-corner-mark' };
      const data = base64ToBytes(draft.pixels.rgbaBase64);
      return { output: { width: draft.pixels.width, height: draft.pixels.height, data }, executor: 'remove-corner-mark' };
    }

    case 'framing': {
      const margin = (item.metadata.margin as number | undefined) ?? 0.08;
      const target = item.metadata.targetSize as { width: number; height: number } | undefined;
      const draft = executeGeneralImageOperationPlan({
        kind: 'operation-plan',
        operations: [{
          kind: 'frame',
          parameters: {
            width: target?.width ?? item.truth.width,
            height: target?.height ?? item.truth.height,
            square: (target?.width ?? item.truth.width) === (target?.height ?? item.truth.height),
            margin,
            marginPixels: 0,
          },
        }],
      }, enabledAll);
      if (!draft) return { output: null, executor: 'frame' };
      return { output: { width: draft.pixels.width, height: draft.pixels.height, data: base64ToBytes(draft.pixels.rgbaBase64) }, executor: 'frame' };
    }

    case 'corner-badge-framing': {
      const margin = (item.metadata.margin as number | undefined) ?? 0.08;
      const target = item.metadata.targetSize as { width: number; height: number } | undefined;
      const ops: ({ kind: 'remove-corner-mark'; parameters: { corner: OperationCorner } } | { kind: 'frame'; parameters: { width: number; height: number; square: boolean; margin: number; marginPixels: number } })[] = [];
      for (const corner of facts.scene.corners) ops.push({ kind: 'remove-corner-mark', parameters: { corner } });
      ops.push({
        kind: 'frame',
        parameters: {
          width: target?.width ?? item.truth.width,
          height: target?.height ?? item.truth.height,
          square: (target?.width ?? item.truth.width) === (target?.height ?? item.truth.height),
          margin,
          marginPixels: 0,
        },
      });
      const draft = executeGeneralImageOperationPlan({ kind: 'operation-plan', operations: ops }, enabledAll);
      if (!draft) return { output: null, executor: 'corner-badge+frame' };
      return { output: { width: draft.pixels.width, height: draft.pixels.height, data: base64ToBytes(draft.pixels.rgbaBase64) }, executor: 'corner-badge+frame' };
    }

    case 'straighten': {
      const draft = executeGeneralImageOperationPlan({
        kind: 'operation-plan',
        operations: [{ kind: 'straighten', parameters: { width: item.truth.width, height: item.truth.height } }],
      }, enabledAll);
      if (!draft) return { output: null, executor: 'straighten' };
      return { output: { width: draft.pixels.width, height: draft.pixels.height, data: base64ToBytes(draft.pixels.rgbaBase64) }, executor: 'straighten' };
    }

    case 'cutout-background': {
      const bg = (item.metadata.targetBackdrop as Rgb | undefined) ?? [255, 255, 255];
      const draft = executeGeneralImageOperationPlan({
        kind: 'operation-plan',
        operations: [{ kind: 'replace-background', parameters: { mode: 'solid', red: bg[0], green: bg[1], blue: bg[2] } }],
      }, enabledAll);
      if (!draft) return { output: null, executor: 'replace-background' };
      return { output: { width: draft.pixels.width, height: draft.pixels.height, data: base64ToBytes(draft.pixels.rgbaBase64) }, executor: 'replace-background' };
    }

    case 'masked-tone': {
      const ev = (item.metadata.exposureMilliEv as number | undefined) ?? 650;
      const lifted = applyOperationsPreviewRgba(item.source.data, item.source.width, item.source.height, [{ kind: 'exposure', exposureMilliEv: ev }]);
      const mask = facts.frame?.matte;
      if (!mask) return { output: null, executor: 'masked-tone' };
      const out = item.source.data.slice();
      for (let i = 0; i < mask.length; i++) {
        const a = mask[i]!;
        if (a === 0) continue;
        const o = i * 4;
        const t = a / 255;
        out[o] = Math.round(lifted[o]! * t + out[o]! * (1 - t));
        out[o + 1] = Math.round(lifted[o + 1]! * t + out[o + 1]! * (1 - t));
        out[o + 2] = Math.round(lifted[o + 2]! * t + out[o + 2]! * (1 - t));
      }
      return { output: { width: item.source.width, height: item.source.height, data: out }, executor: 'masked-tone' };
    }

    default:
      return { output: null, executor: 'python' };
  }
}

/** Loads consensus archive family pass rates (all 263 receipts) and intact consensus-passed drafts. */
async function loadConsensusArchiveSummary() {
  const selection = await loadEvalTaskSelection('scripts/engine-eval/tasks.json', EVAL_TASK_SETS, 'dev');
  const tasksById = new Map<string, EvalTaskDefinition>(selection.tasks.map(t => [t.id, t]));

  const corpusRaw = JSON.parse(await readFile(join(DEFAULT_CONSENSUS_REFERENCE, 'corpus.json'), 'utf8')) as {
    outputs: { id: string; runKey: string; pixels: string; archive: number }[];
  };
  const votesByOutput = new Map<string, Map<string, { sol: string[]; gem: string[] }>>();
  for (const [fam, key] of [['codex-cli', 'sol'], ['agy-cli', 'gem']] as const) {
    const raw = await readFile(join(DEFAULT_CONSENSUS_REFERENCE, `${fam}.jsonl`), 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const row = JSON.parse(line) as {
        outputId: string;
        phase: string;
        error: string | null;
        checks: { id: string; label: string }[] | null;
      };
      if (row.phase !== 'rejudge' || row.error !== null || !row.checks) continue;
      let checkMap = votesByOutput.get(row.outputId);
      if (!checkMap) { checkMap = new Map(); votesByOutput.set(row.outputId, checkMap); }
      for (const c of row.checks) {
        let entry = checkMap.get(c.id);
        if (!entry) { entry = { sol: [], gem: [] }; checkMap.set(c.id, entry); }
        entry[key].push(c.label);
      }
    }
  }
  const majority = (xs: readonly string[]): 'pass' | 'fail' | 'uncertain' | null => {
    if (xs.length !== 3) return null;
    for (const label of ['pass', 'fail', 'uncertain'] as const) {
      if (xs.filter(v => v === label).length >= 2) return label;
    }
    return 'uncertain';
  };

  // Load intact saved DEV archives so KT1 reads verified PNG bytes even if older scratch archives were pruned.
  const expanded = await loadDevOutputs([DEFAULT_EXPANDED_MAIN_A, DEFAULT_EXPANDED_MAIN_B], 'scripts/engine-eval/tasks.json');
  const intactByPixels = new Map<string, CalibrationOutput>();
  const intactByTask = new Map<string, CalibrationOutput>();
  try {
    const ln6 = await loadDevOutputs([DEFAULT_CONSENSUS_ARCHIVES[2]], 'scripts/engine-eval/tasks.json');
    for (const out of ln6.outputs) {
      if (!intactByPixels.has(out.pixels)) intactByPixels.set(out.pixels, out);
    }
  } catch {
    // Older loopnoise6 archive may have been pruned; fall back to intact expanded Main A/B drafts below.
  }
  for (const out of expanded.outputs) {
    if (!intactByPixels.has(out.pixels)) intactByPixels.set(out.pixels, out);
    if (out.savedPass === true && !intactByTask.has(out.task.id)) intactByTask.set(out.task.id, out);
  }

  const byCategory = new Map<string, { agreedPass: number; agreedTotal: number; draftsPass: number; draftsTotal: number }>();
  const uniquePassed: CalibrationOutput[] = [];
  const seenPassed = new Set<string>();

  for (const entry of corpusRaw.outputs) {
    const taskId = entry.runKey.split('__')[0]!;
    const task = tasksById.get(taskId);
    if (!task) continue;
    const cat = task.category;
    const row = byCategory.get(cat) ?? { agreedPass: 0, agreedTotal: 0, draftsPass: 0, draftsTotal: 0 };
    row.draftsTotal++;
    const checkMap = votesByOutput.get(entry.id);
    let allAgreedPass = true;
    for (const check of task.rubric) {
      const pair = checkMap?.get(check.id);
      const sol = pair ? majority(pair.sol) : null;
      const gem = pair ? majority(pair.gem) : null;
      if (sol !== null && sol === gem && (sol === 'pass' || sol === 'fail')) {
        row.agreedTotal++;
        if (sol === 'pass') row.agreedPass++;
        else allAgreedPass = false;
      } else {
        allAgreedPass = false;
      }
    }
    if (allAgreedPass && task.rubric.length > 0) {
      row.draftsPass++;
      const intact = intactByPixels.get(entry.pixels) ?? intactByTask.get(task.id);
      if (intact && !seenPassed.has(intact.pixels)) {
        seenPassed.add(intact.pixels);
        uniquePassed.push(intact);
      }
    }
    byCategory.set(cat, row);
  }

  const expandedPassed: CalibrationOutput[] = [];
  const seenExpanded = new Set<string>();
  for (const out of expanded.outputs) {
    if (out.savedPass === true && !seenExpanded.has(out.pixels)) {
      seenExpanded.add(out.pixels);
      expandedPassed.push(out);
    }
  }

  return { byCategory, uniquePassed, expandedPassed };
}

/**
 * KT0 — Forge sanity: runs ~204 forged cases through main's executors and checks whether forged error
 * ranks main's executors consistently with the consensus archive.
 */
export async function runKt0(cases: readonly ForgedCase[]) {
  const { byCategory } = await loadConsensusArchiveSummary();

  // Prepare Python batch jobs for mark removal (opaque, periodic, overlay-text, margin-caption) & recolor.
  const pyJobs: Record<string, unknown>[] = [];
  const markCropInfo = new Map<string, { readonly crop: { x: number; y: number; width: number; height: number }; readonly mask: Uint8Array }>();

  for (const item of cases) {
    if (item.family === 'opaque-mark' || item.family === 'periodic-mark' || item.family === 'overlay-text' || item.family === 'margin-caption') {
      const win = generalImageRemovalWindow(item.truthMattes.editBox, { width: item.source.width, height: item.source.height });
      if (!win) continue;
      const cropRgbaBuf = sliceRgbaRect(item.source.data, item.source.width, win.crop);
      const resolved = resolveGeneralImageRemovalMask({ ...win.crop, data: cropRgbaBuf }, win);
      const maskU8 = Uint8Array.from(resolved.pixels, v => (v ? 255 : 0));
      markCropInfo.set(item.id, { crop: win.crop, mask: maskU8 });
      pyJobs.push({
        id: item.id,
        kind: 'measured-mark-all',
        width: win.crop.width,
        height: win.crop.height,
        rgbaBase64: bytesToBase64(cropRgbaBuf),
        maskBase64: bytesToBase64(maskU8),
      });
    } else if (item.family === 'recolor-variant') {
      const targetRgb = item.metadata.targetRgb as Rgb;
      // Run both guarded (`protect_hardware=True`, main v11) and unguarded (`protect_hardware=False`) for within-family ordering.
      const encoded = encodeGeneralImagePixels(item.source.width, item.source.height, item.source.data);
      const facts = encoded ? measureGeneralImageOperationScene(encoded, { width: item.source.width, height: item.source.height }, undefined, false) : null;
      const prodMask = facts?.frame?.matte ?? item.truthMattes.edit;
      pyJobs.push({
        id: `${item.id}::guarded`,
        kind: 'recolor',
        width: item.source.width,
        height: item.source.height,
        rgbaBase64: bytesToBase64(item.source.data),
        maskBase64: bytesToBase64(prodMask),
        targetRgb,
        protectHardware: true,
        unmixEdges: true,
      });
      pyJobs.push({
        id: `${item.id}::unguarded`,
        kind: 'recolor',
        width: item.source.width,
        height: item.source.height,
        rgbaBase64: bytesToBase64(item.source.data),
        maskBase64: bytesToBase64(prodMask),
        targetRgb,
        protectHardware: false,
        unmixEdges: false,
      });
    }
  }

  const pyResults = await runPythonExecutorBatch(pyJobs);

  const familyStats = new Map<ForgeFamily, {
    delivered: number;
    total: number;
    errors: number[];
    deltaEP95s: number[];
    outsideMaxes: number[];
  }>();

  // Within-family executor comparison counters:
  // 1. Opaque marks: LaMa vs clean-sample-fill vs unmix.
  // 2. Overlay text: unmix vs clean-sample-fill.
  // 3. Recolor: protect_hardware=True (v11 guided rim) vs protect_hardware=False.
  const withinStats = {
    opaqueLamaWinsVsClean: 0,
    opaqueLamaTotal: 0,
    opaqueLamaMae: [] as number[],
    opaqueCleanMae: [] as number[],
    opaqueUnmixMae: [] as number[],
    overlayUnmixWinsVsClean: 0,
    overlayTotal: 0,
    overlayUnmixMae: [] as number[],
    overlayCleanMae: [] as number[],
    recolorGuardedWinsVsUnguarded: 0,
    recolorTotal: 0,
    recolorGuardedErr: [] as number[],
    recolorUnguardedErr: [] as number[],
    periodicLamaMae: [] as number[],
    periodicCleanMae: [] as number[],
    periodicUnmixMae: [] as number[],
    periodicVentGuardTriggers: 0,
    periodicTotal: 0,
  };

  for (const item of cases) {
    const stat = familyStats.get(item.family) ?? { delivered: 0, total: 0, errors: [], deltaEP95s: [], outsideMaxes: [] };
    stat.total++;

    let output: Raster | null = null;
    if (item.family === 'opaque-mark' || item.family === 'periodic-mark' || item.family === 'overlay-text' || item.family === 'margin-caption') {
      const py = pyResults.get(item.id);
      const info = markCropInfo.get(item.id);
      if (py?.ok && info) {
        const splice = (b64: string): Raster => {
          const patch: GeneralImageRemovalPatch = {
            native: { width: item.source.width, height: item.source.height },
            box: info.crop,
            before: sliceRgbaRect(item.source.data, item.source.width, info.crop),
            rgba: base64ToBytes(b64),
            receipt: { method: 'lama', reason: 'occluded-texture' },
          };
          return applyGeneralImageRemovalPatch(item.source, patch);
        };
        const routedOut = splice(String(py.routedBase64));
        const cleanOut = splice(String(py.cleanBase64));
        const unmixOut = splice(String(py.unmixBase64));
        const lamaOut = splice(String(py.lamaBase64));

        const routedMethod = String(py.routedMethod);
        output = routedMethod !== 'fallback' ? routedOut : null;

        const cleanErr = measureForgedError(item.truth, cleanOut, item.truthMattes);
        const unmixErr = measureForgedError(item.truth, unmixOut, item.truthMattes);
        const lamaErr = measureForgedError(item.truth, lamaOut, item.truthMattes);

        if (item.family === 'opaque-mark' && py.lamaOk) {
          withinStats.opaqueLamaTotal++;
          withinStats.opaqueLamaMae.push(lamaErr.insideRgbMae);
          withinStats.opaqueCleanMae.push(cleanErr.insideRgbMae);
          withinStats.opaqueUnmixMae.push(unmixErr.insideRgbMae);
          if (lamaErr.compositeError < cleanErr.compositeError) withinStats.opaqueLamaWinsVsClean++;
        } else if (item.family === 'periodic-mark' && py.lamaOk) {
          withinStats.periodicTotal++;
          withinStats.periodicLamaMae.push(lamaErr.insideRgbMae);
          withinStats.periodicCleanMae.push(cleanErr.insideRgbMae);
          withinStats.periodicUnmixMae.push(unmixErr.insideRgbMae);
          if (Number(py.ventGuardTriggered) === 1) withinStats.periodicVentGuardTriggers++;
        } else if (item.family === 'overlay-text') {
          withinStats.overlayTotal++;
          withinStats.overlayUnmixMae.push(unmixErr.insideRgbMae);
          withinStats.overlayCleanMae.push(cleanErr.insideRgbMae);
          if (unmixErr.compositeError < cleanErr.compositeError) withinStats.overlayUnmixWinsVsClean++;
        }
      }
    } else if (item.family === 'recolor-variant') {
      // Within-family recolor check also compares protected hardware preservation directly.
      const guarded = pyResults.get(`${item.id}::guarded`);
      const unguarded = pyResults.get(`${item.id}::unguarded`);
      if (guarded?.ok) {
        output = { width: item.source.width, height: item.source.height, data: base64ToBytes(String(guarded.rgbaBase64)) };
        if (unguarded?.ok) {
          const ungOut: Raster = { width: item.source.width, height: item.source.height, data: base64ToBytes(String(unguarded.rgbaBase64)) };
          const gErr = measureForgedError(item.truth, output, item.truthMattes);
          const uErr = measureForgedError(item.truth, ungOut, item.truthMattes);
          withinStats.recolorTotal++;
          withinStats.recolorGuardedErr.push(gErr.protectDeltaEMean);
          withinStats.recolorUnguardedErr.push(uErr.protectDeltaEMean);
          if (gErr.protectDeltaEMean <= uErr.protectDeltaEMean) withinStats.recolorGuardedWinsVsUnguarded++;
        }
      }
    } else {
      output = runDeviceExecutor(item).output;
    }

    if (output) {
      stat.delivered++;
      const err: ForgedErrorMetrics = measureForgedError(item.truth, output, item.truthMattes);
      stat.errors.push(err.compositeError);
      stat.deltaEP95s.push(err.insideDeltaEP95);
      stat.outsideMaxes.push(err.outsideMaxDelta);
    } else {
      // Undelivered / fallback receives high penalty error matching 0-credit nondelivery.
      stat.errors.push(40);
      stat.deltaEP95s.push(40);
    }
    familyStats.set(item.family, stat);
  }

  // Compare main's forged family quality ranking against the consensus archive's agreed-check pass rate ranking
  // across the shared categories present in the consensus archive.
  const familyToConsensusCategory: readonly { readonly label: string; readonly forgeFamilies: readonly ForgeFamily[]; readonly archiveCat: string }[] = [
    { label: 'old-badge', forgeFamilies: ['corner-badge', 'corner-specks'], archiveCat: 'old-badge' },
    { label: 'exposure', forgeFamilies: ['masked-tone'], archiveCat: 'exposure' },
    { label: 'color-variant', forgeFamilies: ['recolor-variant'], archiveCat: 'color-variant' },
    { label: 'framing', forgeFamilies: ['framing', 'corner-badge-framing'], archiveCat: 'framing' },
    { label: 'overlay-text', forgeFamilies: ['overlay-text', 'margin-caption'], archiveCat: 'overlay-text' },
  ];

  const comparisonRows = familyToConsensusCategory.map(row => {
    const errs = row.forgeFamilies.flatMap(f => familyStats.get(f)?.errors ?? []);
    const medErr = Number(median(errs).toFixed(3));
    const qualityScore = Number((1 / (1 + medErr / 10)).toFixed(4));
    const arch = byCategory.get(row.archiveCat);
    const consensusCheckPassRate = arch && arch.agreedTotal > 0 ? Number((arch.agreedPass / arch.agreedTotal).toFixed(4)) : 0;
    const consensusDraftPassRate = arch && arch.draftsTotal > 0 ? Number((arch.draftsPass / arch.draftsTotal).toFixed(4)) : 0;
    return {
      category: row.label,
      forgedCount: errs.length,
      forgedMedianError: medErr,
      forgedQualityScore: qualityScore,
      consensusCheckPassRate,
      consensusDraftPassRate,
      consensusAgreedChecks: arch ? `${arch.agreedPass}/${arch.agreedTotal}` : '0/0',
    };
  });

  const familySpearman = spearmanRankCorrelation(
    comparisonRows.map(r => r.forgedQualityScore),
    comparisonRows.map(r => r.consensusCheckPassRate),
  );
  const familyKendall = kendallTau(
    comparisonRows.map(r => r.forgedQualityScore),
    comparisonRows.map(r => r.consensusCheckPassRate),
  );

  // Within-family executor ranking checks (3 known ground-truth executor orderings from lessons.md & ledger.md):
  // 1) Opaque marks: LaMa beats clean-sample-fill (lessons.md §8)
  // 2) Translucent overlay text: unmix beats clean-sample-fill (ledger.md)
  // 3) Recolour: guided hardware protection beats unguarded (ledger.md landfix1)
  const checks = [
    mean(withinStats.opaqueLamaMae) < mean(withinStats.opaqueCleanMae),
    mean(withinStats.overlayUnmixMae) < mean(withinStats.overlayCleanMae),
    mean(withinStats.recolorGuardedErr) <= mean(withinStats.recolorUnguardedErr),
  ];
  const withinExecutorAgreement = checks.filter(Boolean).length / checks.length;

  const decision = evaluateKt0Decision({ familySpearman, withinExecutorAgreement });

  return {
    totalForgedCases: cases.length,
    perFamily: Object.fromEntries([...familyStats].map(([fam, s]) => [fam, {
      total: s.total,
      delivered: s.delivered,
      medianCompositeError: Number(median(s.errors).toFixed(3)),
      medianDeltaEP95: Number(median(s.deltaEP95s).toFixed(3)),
      maxOutsideDelta: s.outsideMaxes.length ? Math.max(...s.outsideMaxes) : 0,
    }])),
    consensusComparison: comparisonRows,
    familySpearman,
    familyKendall,
    withinFamilyOrdering: {
      opaqueLamaMeanMae: Number(mean(withinStats.opaqueLamaMae).toFixed(2)),
      opaqueCleanMeanMae: Number(mean(withinStats.opaqueCleanMae).toFixed(2)),
      opaqueUnmixMeanMae: Number(mean(withinStats.opaqueUnmixMae).toFixed(2)),
      opaqueLamaWinRate: withinStats.opaqueLamaTotal ? Number((withinStats.opaqueLamaWinsVsClean / withinStats.opaqueLamaTotal).toFixed(3)) : 0,
      overlayUnmixMeanMae: Number(mean(withinStats.overlayUnmixMae).toFixed(2)),
      overlayCleanMeanMae: Number(mean(withinStats.overlayCleanMae).toFixed(2)),
      overlayUnmixWinRate: withinStats.overlayTotal ? Number((withinStats.overlayUnmixWinsVsClean / withinStats.overlayTotal).toFixed(3)) : 0,
      recolorGuardedMeanErr: Number(mean(withinStats.recolorGuardedErr).toFixed(3)),
      recolorUnguardedMeanErr: Number(mean(withinStats.recolorUnguardedErr).toFixed(3)),
      recolorGuardedWinRate: withinStats.recolorTotal ? Number((withinStats.recolorGuardedWinsVsUnguarded / withinStats.recolorTotal).toFixed(3)) : 0,
      withinExecutorAgreement,
    },
    decision,
  };
}

/**
 * KT1 — Matte reach: best <=3-term MatteExpr against truthMattes (forged) and against change masks of
 * consensus-passed drafts (real), both without and with an oracle `near` box (detector seed ONLY).
 * Also verifies strictly 0 outside-matte delta under a hostile Source across 100% of cases. Decides D1.
 */
export async function runKt1(cases: readonly ForgedCase[]) {
  const IOU_BAR = 0.88;
  let maxOutsideDelta = 0;

  // 1. Forged cases (~204 cases).
  let forgedPassNoBox = 0;
  let forgedPassOracle = 0;
  const forgedByFamily = new Map<ForgeFamily, { total: number; passNoBox: number; passOracle: number; iousNoBox: number[]; iousOracle: number[] }>();

  for (const item of cases) {
    const atlasNoBox = await buildRealPathMatteAtlas(item.source, { request: item.request });
    const resNoBox = searchBestMatteExpr(item.truthMattes.edit, atlasNoBox, 3);
    const dNoBox = verifyZeroOutsideMatteDelta(item.source, resNoBox.alpha);
    if (dNoBox > maxOutsideDelta) maxOutsideDelta = dNoBox;

    const atlasOracle = await buildRealPathMatteAtlas(item.source, { request: item.request, oracleNear: item.truthMattes.editBox });
    const resOracle = searchBestMatteExpr(item.truthMattes.edit, atlasOracle, 3);
    const dOracle = verifyZeroOutsideMatteDelta(item.source, resOracle.alpha);
    if (dOracle > maxOutsideDelta) maxOutsideDelta = dOracle;

    const row = forgedByFamily.get(item.family) ?? { total: 0, passNoBox: 0, passOracle: 0, iousNoBox: [], iousOracle: [] };
    row.total++;
    row.iousNoBox.push(resNoBox.iou);
    row.iousOracle.push(resOracle.iou);
    if (resNoBox.iou >= IOU_BAR) { row.passNoBox++; forgedPassNoBox++; }
    if (resOracle.iou >= IOU_BAR) { row.passOracle++; forgedPassOracle++; }
    forgedByFamily.set(item.family, row);
  }

  // 2. Real consensus-passed drafts (strict intact 3x3 consensus archive + expanded Main A/B passed drafts).
  const { uniquePassed, expandedPassed } = await loadConsensusArchiveSummary();

  const evalRealCohort = async (cohort: readonly CalibrationOutput[]) => {
    let passNoBox = 0;
    let passOracle = 0;
    const rows: {
      readonly taskId: string;
      readonly category: string;
      readonly runKey: string;
      readonly sameSize: boolean;
      readonly changedPixels: number;
      readonly iouNoBox: number;
      readonly iouOracle: number;
      readonly termsNoBox: number;
      readonly termsOracle: number;
    }[] = [];
    for (const output of cohort) {
      const source = await readImageRgba(output.assets.source.path, output.assets.source.sha256);
      const result = await readImageRgba(output.assets.result.path, output.assets.result.sha256);
      const change = extractRealChangeMask(source, result);
      const sameSize = source.width === result.width && source.height === result.height;

      const atlasNoBox = await buildRealPathMatteAtlas(source, { request: output.task.prompt });
      const resNoBox = searchBestMatteExpr(change.mask, atlasNoBox, 3);
      const dNoBox = verifyZeroOutsideMatteDelta(source, resNoBox.alpha);
      if (dNoBox > maxOutsideDelta) maxOutsideDelta = dNoBox;

      const atlasOracle = await buildRealPathMatteAtlas(source, { request: output.task.prompt, oracleNear: change.normBox });
      const resOracle = searchBestMatteExpr(change.mask, atlasOracle, 3);
      const dOracle = verifyZeroOutsideMatteDelta(source, resOracle.alpha);
      if (dOracle > maxOutsideDelta) maxOutsideDelta = dOracle;

      if (resNoBox.iou >= IOU_BAR) passNoBox++;
      if (resOracle.iou >= IOU_BAR) passOracle++;
      rows.push({
        taskId: output.task.id,
        category: output.task.category,
        runKey: output.runKey,
        sameSize,
        changedPixels: change.changedPixels,
        iouNoBox: resNoBox.iou,
        iouOracle: resOracle.iou,
        termsNoBox: resNoBox.terms,
        termsOracle: resOracle.terms,
      });
    }
    return {
      total: rows.length,
      passNoBox,
      reachNoBox: rows.length ? Number((passNoBox / rows.length).toFixed(4)) : 0,
      passOracleBox: passOracle,
      reachOracleBox: rows.length ? Number((passOracle / rows.length).toFixed(4)) : 0,
      byCategory: Object.fromEntries(
        [...new Set(rows.map(r => r.category))].sort().map(cat => {
          const sub = rows.filter(r => r.category === cat);
          return [cat, {
            total: sub.length,
            passNoBox: sub.filter(r => r.iouNoBox >= IOU_BAR).length,
            passOracleBox: sub.filter(r => r.iouOracle >= IOU_BAR).length,
            medianIouNoBox: Number(median(sub.map(r => r.iouNoBox)).toFixed(4)),
            medianIouOracle: Number(median(sub.map(r => r.iouOracle)).toFixed(4)),
          }];
        }),
      ),
      drafts: rows,
    };
  };

  const strictReal = await evalRealCohort(uniquePassed);
  const strictPixelEdits = strictReal.drafts.filter(d => d.category !== 'catalogue');
  const strictPixelReachNoBox = strictPixelEdits.length
    ? Number((strictPixelEdits.filter(d => d.iouNoBox >= IOU_BAR).length / strictPixelEdits.length).toFixed(4))
    : 0;
  const strictPixelReachOracleBox = strictPixelEdits.length
    ? Number((strictPixelEdits.filter(d => d.iouOracle >= IOU_BAR).length / strictPixelEdits.length).toFixed(4))
    : 0;
  const expandedReal = await evalRealCohort(expandedPassed);
  const expandedPixelEdits = expandedReal.drafts.filter(d => d.category !== 'catalogue');

  const forgedReachNoBox = cases.length ? forgedPassNoBox / cases.length : 0;
  const forgedReachOracleBox = cases.length ? forgedPassOracle / cases.length : 0;

  const decisionAllStrict = evaluateKt1Decision({
    forgedReachNoBox,
    forgedReachOracleBox,
    realReachNoBox: strictReal.reachNoBox,
    realReachOracleBox: strictReal.reachOracleBox,
    maxOutsideMatteDelta: maxOutsideDelta,
  });
  const decisionPixelEdits = evaluateKt1Decision({
    forgedReachNoBox,
    forgedReachOracleBox,
    realReachNoBox: strictPixelReachNoBox,
    realReachOracleBox: strictPixelReachOracleBox,
    maxOutsideMatteDelta: maxOutsideDelta,
  });

  return {
    iouBar: IOU_BAR,
    forged: {
      total: cases.length,
      passNoBox: forgedPassNoBox,
      reachNoBox: Number(forgedReachNoBox.toFixed(4)),
      passOracleBox: forgedPassOracle,
      reachOracleBox: Number(forgedReachOracleBox.toFixed(4)),
      byFamily: Object.fromEntries([...forgedByFamily].map(([fam, r]) => [fam, {
        total: r.total,
        passNoBox: r.passNoBox,
        reachNoBox: Number((r.passNoBox / r.total).toFixed(4)),
        medianIouNoBox: Number(median(r.iousNoBox).toFixed(4)),
        passOracleBox: r.passOracle,
        reachOracleBox: Number((r.passOracle / r.total).toFixed(4)),
        medianIouOracle: Number(median(r.iousOracle).toFixed(4)),
      }])),
    },
    realConsensusPassed: strictReal,
    realConsensusPixelEditsExcludingReframe: {
      total: strictPixelEdits.length,
      passNoBox: strictPixelEdits.filter(d => d.iouNoBox >= IOU_BAR).length,
      reachNoBox: strictPixelReachNoBox,
      passOracleBox: strictPixelEdits.filter(d => d.iouOracle >= IOU_BAR).length,
      reachOracleBox: strictPixelReachOracleBox,
    },
    realExpandedPassed: expandedReal,
    realExpandedPixelEditsExcludingReframe: {
      total: expandedPixelEdits.length,
      passNoBox: expandedPixelEdits.filter(d => d.iouNoBox >= IOU_BAR).length,
      reachNoBox: expandedPixelEdits.length ? Number((expandedPixelEdits.filter(d => d.iouNoBox >= IOU_BAR).length / expandedPixelEdits.length).toFixed(4)) : 0,
      passOracleBox: expandedPixelEdits.filter(d => d.iouOracle >= IOU_BAR).length,
      reachOracleBox: expandedPixelEdits.length ? Number((expandedPixelEdits.filter(d => d.iouOracle >= IOU_BAR).length / expandedPixelEdits.length).toFixed(4)) : 0,
    },
    maxOutsideMatteDelta: maxOutsideDelta,
    decision: decisionAllStrict,
    decisionExcludingReframe: decisionPixelEdits,
  };
}

/**
 * KT2 — Baseline half:
 * (A) Main `9356d2e68` post-landfix1 typed Sources vs saved legacy passing outputs on `old-badge` and `color-variant` (D2, D7).
 * (B) Incumbent LaMa vs `clean-sample-fill` vs `unmix` vs `measuredMarkRemoval` on forged periodic surfaces (D6 baseline).
 * (C) 16 MP real shop photos working-res (1024px) bilinear upsample baseline without HF detail transfer vs ΔE p95 <= 2 (D6 baseline).
 */
export async function runKt2Baseline(cases: readonly ForgedCase[], storesRoot = DEFAULT_DEV_STORES_ROOT) {
  // --- Part A: Typed Sources vs saved legacy passing outputs on old-badge & color-variant ---
  const { outputs: legacyOutputs } = await loadDevOutputs([DEFAULT_MAIN_A2_ARCHIVE, DEFAULT_EXPANDED_MAIN_A, DEFAULT_EXPANDED_MAIN_B], 'scripts/engine-eval/tasks.json');
  const legacyPassingByTask = new Map<string, CalibrationOutput>();
  for (const out of legacyOutputs) {
    if (out.savedPass === true && (out.task.category === 'old-badge' || out.task.category === 'color-variant')) {
      if (!legacyPassingByTask.has(out.task.id)) legacyPassingByTask.set(out.task.id, out);
    }
  }

  // Also grab any consensus-passed outputs from the 217-draft archive for badge/recolor.
  const { uniquePassed } = await loadConsensusArchiveSummary();
  for (const out of uniquePassed) {
    if ((out.task.category === 'old-badge' || out.task.category === 'color-variant') && !legacyPassingByTask.has(out.task.id)) {
      legacyPassingByTask.set(out.task.id, out);
    }
  }

  const badgeRows: Record<string, unknown>[] = [];
  const recolorJobs: Record<string, unknown>[] = [];
  const recolorContext = new Map<string, { readonly output: CalibrationOutput; readonly source: Raster; readonly legacy: Raster; readonly targetRgb: Rgb; readonly prodMask: Uint8Array }>();

  for (const [taskId, out] of [...legacyPassingByTask].sort((a, b) => a[0].localeCompare(b[0]))) {
    const source = await readImageRgba(out.assets.source.path, out.assets.source.sha256);
    const legacy = await readImageRgba(out.assets.result.path, out.assets.result.sha256);
    if (source.width !== legacy.width || source.height !== legacy.height) continue;

    if (out.task.category === 'old-badge') {
      const encoded = encodeGeneralImagePixels(source.width, source.height, source.data)!;
      const facts = measureGeneralImageOperationScene(encoded, { width: source.width, height: source.height }, undefined, false);
      if (!facts) continue;
      const enabled = {
        ...facts,
        scene: { ...facts.scene, enabledTypedFamilies: ['old-badge', 'mark-removal'] as const },
      };
      const ops = facts.scene.corners.map(corner => ({ kind: 'remove-corner-mark' as const, parameters: { corner } }));
      const draft = ops.length ? executeGeneralImageOperationPlan({ kind: 'operation-plan', operations: ops }, enabled) : null;
      const typed: Raster | null = draft
        ? { width: draft.pixels.width, height: draft.pixels.height, data: base64ToBytes(draft.pixels.rgbaBase64) }
        : null;

      // Measure badge-corner whiteness and exterior preservation (outside evaluation/approved box).
      const evalBoxes = out.task.approvedArea !== 'engine-finds-it'
        ? out.task.approvedArea.boxes
        : (out.task.evaluationTargetBoxes ?? [{ x: Math.round(source.width * 0.65), y: Math.round(source.height * 0.78), width: Math.round(source.width * 0.35), height: Math.round(source.height * 0.22) }]);
      const evalMask = new Uint8Array(source.width * source.height);
      for (const box of evalBoxes) {
        for (let y = box.y; y < Math.min(source.height, box.y + box.height); y++) {
          evalMask.fill(255, y * source.width + box.x, Math.min(source.width, box.x + box.width) + y * source.width);
        }
      }
      const measureCorner = (img: Raster) => {
        let cornerMaxFromWhite = 0;
        let cornerMeanFromWhite = 0;
        let cornerCount = 0;
        let extChanged = 0;
        let extCount = 0;
        let extMax = 0;
        for (let i = 0; i < evalMask.length; i++) {
          const o = i * 4;
          if (evalMask[i]!) {
            // Only measure corner pixels where source differed from pure white (the badge footprint) or changed.
            const srcDiffW = Math.max(255 - source.data[o]!, 255 - source.data[o + 1]!, 255 - source.data[o + 2]!);
            if (srcDiffW > 12) {
              const dW = Math.max(255 - img.data[o]!, 255 - img.data[o + 1]!, 255 - img.data[o + 2]!);
              cornerMeanFromWhite += dW;
              if (dW > cornerMaxFromWhite) cornerMaxFromWhite = dW;
              cornerCount++;
            }
          } else {
            extCount++;
            const d = Math.max(
              Math.abs(source.data[o]! - img.data[o]!),
              Math.abs(source.data[o + 1]! - img.data[o + 1]!),
              Math.abs(source.data[o + 2]! - img.data[o + 2]!),
            );
            if (d > extMax) extMax = d;
            if (d > 2) extChanged++;
          }
        }
        return {
          cornerMeanFromWhite: Number((cornerCount ? cornerMeanFromWhite / cornerCount : 0).toFixed(2)),
          cornerMaxFromWhite,
          exteriorMaxDelta: extMax,
          exteriorChangedPct: Number((extCount ? (extChanged / extCount) * 100 : 0).toFixed(3)),
        };
      };
      badgeRows.push({
        taskId,
        legacyRunKey: out.runKey,
        cornersDetected: facts.scene.corners,
        typedDelivered: typed !== null,
        legacyMetrics: measureCorner(legacy),
        typedMetrics: typed ? measureCorner(typed) : null,
      });
    } else if (out.task.category === 'color-variant') {
      const encoded = encodeGeneralImagePixels(source.width, source.height, source.data)!;
      const facts = measureGeneralImageOperationScene(encoded, { width: source.width, height: source.height }, undefined, false);
      if (!facts) continue;
      const prodMask = facts.frame?.matte;
      if (!prodMask) continue;
      // Extract the legacy passing output's achieved median painted RGB inside the product mask as the swatch target.
      const rs: number[] = [];
      const gs: number[] = [];
      const bs: number[] = [];
      for (let i = 0; i < prodMask.length; i++) {
        if (prodMask[i]! < 128) continue;
        const o = i * 4;
        const r = legacy.data[o]!;
        const g = legacy.data[o + 1]!;
        const b = legacy.data[o + 2]!;
        const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        if (luma > 235 || luma < 20) continue;
        // Require visibly shifted pixels so neutral handles/holes don't skew the target swatch.
        const delta = Math.abs(r - source.data[o]!) + Math.abs(g - source.data[o + 1]!) + Math.abs(b - source.data[o + 2]!);
        if (delta < 25) continue;
        rs.push(r);
        gs.push(g);
        bs.push(b);
      }
      if (rs.length < 100) continue;
      rs.sort((a, b) => a - b);
      gs.sort((a, b) => a - b);
      bs.sort((a, b) => a - b);
      const targetRgb: Rgb = [rs[Math.floor(rs.length / 2)]!, gs[Math.floor(gs.length / 2)]!, bs[Math.floor(bs.length / 2)]!];
      recolorContext.set(taskId, { output: out, source, legacy, targetRgb, prodMask });
      recolorJobs.push({
        id: `kt2-recolor-${taskId}`,
        kind: 'recolor',
        width: source.width,
        height: source.height,
        rgbaBase64: bytesToBase64(source.data),
        maskBase64: bytesToBase64(prodMask),
        targetRgb,
        protectHardware: true,
        unmixEdges: true,
      });
    }
  }

  // --- Part B: Incumbent LaMa vs baselines on forged periodic surfaces ---
  const periodicCases = cases.filter(c => c.family === 'periodic-mark');
  const periodicJobs: Record<string, unknown>[] = [];
  const periodicMeta = new Map<string, { readonly item: ForgedCase; readonly crop: { x: number; y: number; width: number; height: number } }>();
  for (const item of periodicCases) {
    const win = generalImageRemovalWindow(item.truthMattes.editBox, { width: item.source.width, height: item.source.height });
    if (!win) continue;
    const cropBuf = sliceRgbaRect(item.source.data, item.source.width, win.crop);
    const resolved = resolveGeneralImageRemovalMask({ ...win.crop, data: cropBuf }, win);
    const maskU8 = Uint8Array.from(resolved.pixels, v => (v ? 255 : 0));
    periodicMeta.set(item.id, { item, crop: win.crop });
    periodicJobs.push({
      id: item.id,
      kind: 'measured-mark-all',
      width: win.crop.width,
      height: win.crop.height,
      rgbaBase64: bytesToBase64(cropBuf),
      maskBase64: bytesToBase64(maskU8),
    });
  }

  const pyBatch = await runPythonExecutorBatch([...recolorJobs, ...periodicJobs]);

  // Summarize Part A recolor results.
  const recolorRows: Record<string, unknown>[] = [];
  for (const [taskId, ctx] of recolorContext) {
    const py = pyBatch.get(`kt2-recolor-${taskId}`);
    if (!py?.ok) continue;
    const typed: Raster = { width: ctx.source.width, height: ctx.source.height, data: base64ToBytes(String(py.rgbaBase64)) };
    // Compare typed v11 vs saved legacy passing output on:
    // 1. Exterior pixel preservation (outside product matte)
    // 2. Neutral metal hardware preservation (high-luma low-sat pixels inside product matte)
    // 3. Colour closeness to targetRgb on painted surface
    const measureRecolor = (img: Raster) => {
      let extChanged = 0;
      let extMax = 0;
      let extCount = 0;
      let hwDeltaSum = 0;
      let hwCount = 0;
      const paintDes: number[] = [];
      for (let i = 0; i < ctx.prodMask.length; i++) {
        const o = i * 4;
        if (ctx.prodMask[i]! === 0) {
          extCount++;
          const d = Math.max(
            Math.abs(ctx.source.data[o]! - img.data[o]!),
            Math.abs(ctx.source.data[o + 1]! - img.data[o + 1]!),
            Math.abs(ctx.source.data[o + 2]! - img.data[o + 2]!),
          );
          if (d > extMax) extMax = d;
          if (d > 2) extChanged++;
          continue;
        }
        const sr = ctx.source.data[o]!;
        const sg = ctx.source.data[o + 1]!;
        const sb = ctx.source.data[o + 2]!;
        const sMax = Math.max(sr, sg, sb);
        const sMin = Math.min(sr, sg, sb);
        const sLuma = 0.2126 * sr + 0.7152 * sg + 0.0722 * sb;
        // Neutral silver metal hardware or white holes in source: should stay neutral/unchanged.
        if ((sLuma > 150 && sMax - sMin < 14) || sLuma > 238) {
          hwCount++;
          hwDeltaSum += ciede2000Rgb(sr, sg, sb, img.data[o]!, img.data[o + 1]!, img.data[o + 2]!);
        } else if (sLuma >= 35 && sLuma <= 220 && i % 4 === 0) {
          paintDes.push(ciede2000Rgb(img.data[o]!, img.data[o + 1]!, img.data[o + 2]!, ctx.targetRgb[0], ctx.targetRgb[1], ctx.targetRgb[2]));
        }
      }
      return {
        exteriorMaxDelta: extMax,
        exteriorChangedPct: Number((extCount ? (extChanged / extCount) * 100 : 0).toFixed(3)),
        hardwareMeanDeltaE: Number((hwCount ? hwDeltaSum / hwCount : 0).toFixed(2)),
        targetMedianDeltaE: Number(median(paintDes).toFixed(2)),
        targetP95DeltaE: Number(percentile(paintDes, 0.95).toFixed(2)),
      };
    };
    recolorRows.push({
      taskId,
      legacyRunKey: ctx.output.runKey,
      targetRgb: ctx.targetRgb,
      typedMeasurements: py.measurements,
      legacyMetrics: measureRecolor(ctx.legacy),
      typedMetrics: measureRecolor(typed),
    });
  }

  // Summarize Part B periodic surfaces baseline.
  const periodicSummary = {
    cases: 0,
    lamaRgbMae: [] as number[],
    lamaDeltaEP95: [] as number[],
    lamaGradMae: [] as number[],
    cleanRgbMae: [] as number[],
    cleanGradMae: [] as number[],
    unmixRgbMae: [] as number[],
    unmixGradMae: [] as number[],
    ventGuardTriggered: 0,
    maxOutsideDelta: 0,
  };
  for (const [id, meta] of periodicMeta) {
    const py = pyBatch.get(id);
    if (!py?.ok || !py.lamaOk) continue;
    periodicSummary.cases++;
    if (Number(py.ventGuardTriggered) === 1) periodicSummary.ventGuardTriggered++;
    const splice = (b64: string): Raster => applyGeneralImageRemovalPatch(meta.item.source, {
      native: { width: meta.item.source.width, height: meta.item.source.height },
      box: meta.crop,
      before: sliceRgbaRect(meta.item.source.data, meta.item.source.width, meta.crop),
      rgba: base64ToBytes(b64),
    });
    const lamaErr = measureForgedError(meta.item.truth, splice(String(py.lamaBase64)), meta.item.truthMattes);
    const cleanErr = measureForgedError(meta.item.truth, splice(String(py.cleanBase64)), meta.item.truthMattes);
    const unmixErr = measureForgedError(meta.item.truth, splice(String(py.unmixBase64)), meta.item.truthMattes);
    periodicSummary.lamaRgbMae.push(lamaErr.insideRgbMae);
    periodicSummary.lamaDeltaEP95.push(lamaErr.insideDeltaEP95);
    periodicSummary.lamaGradMae.push(lamaErr.insideGradientMae);
    periodicSummary.cleanRgbMae.push(cleanErr.insideRgbMae);
    periodicSummary.cleanGradMae.push(cleanErr.insideGradientMae);
    periodicSummary.unmixRgbMae.push(unmixErr.insideRgbMae);
    periodicSummary.unmixGradMae.push(unmixErr.insideGradientMae);
    periodicSummary.maxOutsideDelta = Math.max(periodicSummary.maxOutsideDelta, lamaErr.outsideMaxDelta);
  }

  // --- Part C: 16 MP detail-transfer baseline (working-res 1024px bilinear upsample vs native 4000x4000 truth) ---
  const hiResPaths = await listHighResStorePhotos(storesRoot, 12_000_000);
  const detailRows: {
    readonly photo: string;
    readonly size: string;
    readonly patchPixels: number;
    readonly baselineBilinearDeltaEMean: number;
    readonly baselineBilinearDeltaEP95: number;
    readonly baselineBilinearGradMae: number;
    readonly outsideMaxDelta: number;
    readonly clearsTargetBar: boolean;
  }[] = [];

  for (const path of hiResPaths.slice(0, 5)) {
    const img = await readImageRgba(path);
    const { width, height } = img;
    // Take a textured 1024x1024 central native ROI (~1 MP patch inside a 16 MP photo) to measure exact 4x working->native loss.
    const roiSize = Math.min(1024, Math.floor(Math.min(width, height) * 0.35));
    const roiBox = {
      x: Math.floor((width - roiSize) / 2),
      y: Math.floor((height - roiSize) / 2),
      width: roiSize,
      height: roiSize,
    };
    const nativePatch = cropRgba(img, roiBox);
    // Simulate a working-res (1024px long edge -> ~4x downscale for 4000px photo) edit patch returned by a generative/local source
    // and bilinearly upsampled back to native ROI without high-frequency detail transfer.
    const scale = 1024 / Math.max(width, height);
    const workW = Math.max(64, Math.round(roiBox.width * scale));
    const workH = Math.max(64, Math.round(roiBox.height * scale));
    const down = resizeRgbaBilinear(nativePatch, workW, workH);
    const up = resizeRgbaBilinear(down, roiBox.width, roiBox.height);
    const fullMask = new Uint8Array(roiBox.width * roiBox.height).fill(255);
    const err = measureForgedError(nativePatch, up, {
      edit: fullMask,
      protect: null,
      editBox: { left: 0, top: 0, right: 10_000, bottom: 10_000 },
      size: { width: roiBox.width, height: roiBox.height },
    });
    detailRows.push({
      photo: path.split('/').slice(-2).join('/'),
      size: `${width}x${height}`,
      patchPixels: roiBox.width * roiBox.height,
      baselineBilinearDeltaEMean: err.insideDeltaEMean,
      baselineBilinearDeltaEP95: err.insideDeltaEP95,
      baselineBilinearGradMae: err.insideGradientMae,
      outsideMaxDelta: err.outsideMaxDelta,
      clearsTargetBar: err.insideDeltaEP95 <= 2.0,
    });
  }

  return {
    partA_typedVsLegacy: {
      oldBadge: {
        realTasksCompared: badgeRows.length,
        rows: badgeRows,
      },
      colorVariant: {
        realTasksCompared: recolorRows.length,
        rows: recolorRows,
      },
    },
    partB_periodicSurfaceBaseline: {
      cases: periodicSummary.cases,
      lamaMedianRgbMae: Number(median(periodicSummary.lamaRgbMae).toFixed(2)),
      lamaMeanRgbMae: Number(mean(periodicSummary.lamaRgbMae).toFixed(2)),
      lamaMedianDeltaEP95: Number(median(periodicSummary.lamaDeltaEP95).toFixed(2)),
      lamaMedianGradMae: Number(median(periodicSummary.lamaGradMae).toFixed(2)),
      cleanFillMedianRgbMae: Number(median(periodicSummary.cleanRgbMae).toFixed(2)),
      cleanFillMedianGradMae: Number(median(periodicSummary.cleanGradMae).toFixed(2)),
      unmixMedianRgbMae: Number(median(periodicSummary.unmixRgbMae).toFixed(2)),
      unmixMedianGradMae: Number(median(periodicSummary.unmixGradMae).toFixed(2)),
      ventGuardTriggered: periodicSummary.ventGuardTriggered,
      maxOutsideDelta: periodicSummary.maxOutsideDelta,
    },
    partC_detailTransfer16MpBaseline: {
      photosTested: detailRows.length,
      targetBarDeltaEP95: 2.0,
      baselineMedianDeltaEP95: Number(median(detailRows.map(r => r.baselineBilinearDeltaEP95)).toFixed(2)),
      baselineMaxDeltaEP95: detailRows.length ? Math.max(...detailRows.map(r => r.baselineBilinearDeltaEP95)) : 0,
      baselineMedianGradMae: Number(median(detailRows.map(r => r.baselineBilinearGradMae)).toFixed(2)),
      photosClearingBarWithoutDetailTransfer: detailRows.filter(r => r.clearsTargetBar).length,
      rows: detailRows,
    },
  };
}

async function main() {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter(a => a !== '--'),
    options: {
      kt: { type: 'string', default: 'all' },
      count: { type: 'string', default: '204' },
      'smb-root': { type: 'string', default: DEFAULT_DEV_SMB_ROOT },
      'stores-root': { type: 'string', default: DEFAULT_DEV_STORES_ROOT },
      out: { type: 'string' },
    },
  });
  const mode = values.kt ?? 'all';
  const count = Math.max(12, Number.parseInt(values.count ?? '204', 10));
  const inventory = await listDevSmbPhotos(values['smb-root']);
  const recipes = buildForgeRecipes(inventory, { targetCount: count });
  process.stderr.write(`[forge] Materializing ${recipes.length} forged cases from ${inventory.all.length} DEV photos...\n`);
  const t0 = performance.now();
  const cases = await materializeForgedCases(recipes);
  process.stderr.write(`[forge] Materialized ${cases.length} cases in ${((performance.now() - t0) / 1000).toFixed(1)}s.\n`);

  const report: Record<string, unknown> = {
    generatedAt: new Date().toISOString(),
    forgedCases: cases.length,
    smbPhotosAvailable: inventory.all.length,
  };
  if (mode === 'all' || mode === 'kt0') {
    const s = performance.now();
    process.stderr.write('[kt0] Starting forge sanity...\n');
    report.kt0 = await runKt0(cases);
    process.stderr.write(`[kt0] Done in ${((performance.now() - s) / 1000).toFixed(1)}s.\n`);
  }
  if (mode === 'all' || mode === 'kt1') {
    const s = performance.now();
    process.stderr.write('[kt1] Starting matte reach...\n');
    report.kt1 = await runKt1(cases);
    process.stderr.write(`[kt1] Done in ${((performance.now() - s) / 1000).toFixed(1)}s.\n`);
  }
  if (mode === 'all' || mode === 'kt2') {
    const s = performance.now();
    process.stderr.write('[kt2] Starting KT2 baseline half...\n');
    report.kt2Baseline = await runKt2Baseline(cases, values['stores-root']);
    process.stderr.write(`[kt2] Done in ${((performance.now() - s) / 1000).toFixed(1)}s.\n`);
  }

  const json = JSON.stringify(report, null, 2) + '\n';
  if (values.out) {
    await writeFile(resolve(values.out), json, 'utf8');
  }
  process.stdout.write(json);
}

if (isEntryModule(import.meta.url)) {
  void main().catch(error => {
    console.error(error instanceof Error ? error.stack ?? error.message : error);
    process.exitCode = 1;
  });
}
