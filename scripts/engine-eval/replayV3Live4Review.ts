/**
 * Offline replay of saved `v3live4` drafts (zero subscription reviewer calls, zero paid/judge calls):
 * 1. Measures crop coverage of judge-identified defect zones before vs after crop-packing improvements (`rankCrops`).
 * 2. Replays saved `v3live4` review findings through the legacy archived calibration vs the new dual-bar D4 calibration
 *    to measure how many `'look'` drafts now carry gating doubts mapped to concrete repair rungs.
 * 3. Estimates the expected change in wrong-`clean` rate on `v3live4`'s 11 `clean` drafts (4 false-`clean`: E13, T11, T12, H06)
 *    using the calibrated per-(primitive × layerKind) recall and crop coverage from the Truth Factory calibration set.
 */
import { homedir } from 'node:os';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  GENERAL_IMAGE_VERIFICATION_MAX_REGIONS,
  rankCropsWithOptions,
} from '@/lib/automation/generalImage/criticCoverageKernel';
import type { Doubt, LayerProgram, PixelRect, Primitive, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { REFRAME_LAYER_ID } from '@/lib/automation/generalImage/measuredVerification';
import {
  ARCHIVED_TWO_FAMILY_PRIMITIVE_CALIBRATION,
  CALIBRATED_PRIMITIVE_CALIBRATION,
  isPrimitiveGatingForKind,
  type PrimitiveCalibrationTable,
  type ReviewLayerKind,
} from '@/lib/automation/generalImage/reviewContract';
import {
  resolveRepairActionForDoubt,
  type CompetitionAlternative,
  type RepairRungCategory,
} from '@/lib/automation/generalImage/layerProgramRepair';
import { readImageRgba } from './imageIo';
import { assertDevPath } from './calibrationData';
import { cropCoversPixelBox } from './calibrateReviewPrimitives';

interface SavedV3Live4Trial {
  readonly taskId: string;
  readonly runKey: string;
  readonly category: string;
  readonly judgePassed: boolean;
  readonly judgeFailedChecks: readonly Readonly<{ id: string; reason: string; primitive: Primitive }>[];
  readonly savedVerdictState: 'clean' | 'look' | 'partial' | null;
  readonly savedDoubts: readonly Doubt[];
  readonly layerKinds: Readonly<Record<string, ReviewLayerKind>>;
  readonly program: LayerProgram | null;
  readonly competitionAlternatives: Readonly<Record<string, readonly CompetitionAlternative[]>>;
  readonly sourcePath: string;
  readonly resultPath: string;
  readonly evalBoxes: readonly Readonly<{ label: string; x: number; y: number; width: number; height: number }>[];
}

function inferPrimitiveFromJudgeCheck(id: string, reason: string): Primitive {
  const text = `${id} ${reason}`.toLowerCase();
  if (/hardware|handle|lock|plate|label|us[- ]mail|people|intact|preserved/.test(text)) return 'protected-detail';
  if (/halo|fringe|edge|seam|jagged|cutout/.test(text)) return 'seam';
  if (/sharp|blur|soft|smear|blotch|speckle|shadow|finish|surface/.test(text)) return 'surface';
  if (/ghost|text[- ]gone|remnant|unrecolored|missing|removed|cutout/.test(text)) return 'edit-effect';
  if (/margin|center|straight|dimension|size/.test(text)) return 'composition';
  return 'intent';
}

function layerKindFromReceiptLayer(layer: {
  kind: string;
  sourceKind?: string | null;
}): ReviewLayerKind {
  if (layer.kind === 'adjust') return 'adjust';
  const sk = layer.sourceKind ?? '';
  if (sk.startsWith('op:')) return 'patch-op';
  if (sk.startsWith('inpaint:')) return 'patch-inpaint';
  if (sk.startsWith('fill:')) return 'patch-fill';
  if (sk.startsWith('asset:')) return 'patch-asset';
  if (sk.startsWith('generative')) return 'patch-generative';
  return 'unknown';
}

function reframeKindFromReceipt(reframeKind: string | null | undefined): ReviewLayerKind | null {
  if (reframeKind === 'frame') return 'reframe-frame';
  if (reframeKind === 'straighten') return 'reframe-straighten';
  if (reframeKind === 'upscale') return 'reframe-upscale';
  return null;
}

function buildMinimalProgramFromReceipt(receipt: Record<string, unknown>): Readonly<{
  program: LayerProgram | null;
  layerKinds: Readonly<Record<string, ReviewLayerKind>>;
  competitionAlternatives: Readonly<Record<string, readonly CompetitionAlternative[]>>;
}> {
  const lp = receipt.layerProgram as {
    layers?: readonly {
      id: string;
      section: 'pre' | 'post';
      kind: 'adjust' | 'patch';
      sourceKind?: string | null;
      sourceParams?: Record<string, unknown> | null;
      adjustmentType?: string | null;
      detail?: 'none' | 'preserve-hf' | 'match-grain';
    }[];
    reframeKind?: 'frame' | 'straighten' | 'upscale' | null;
  } | undefined;
  if (!lp) return { program: null, layerKinds: {}, competitionAlternatives: {} };

  const layerKinds: Record<string, ReviewLayerKind> = {};
  const pre: LayerProgram['pre'][number][] = [];
  const post: LayerProgram['post'][number][] = [];
  const intent: LayerProgram['intent'][number][] = [];
  const competitionAlternatives: Record<string, readonly CompetitionAlternative[]> = {};

  for (const item of lp.layers ?? []) {
    const lk = layerKindFromReceiptLayer(item);
    layerKinds[item.id] = lk;
    intent.push({ id: `int-${item.id}`, layerId: item.id, say: String(receipt.prompt ?? item.id) });
    const layer: LayerProgram['pre'][number] = item.kind === 'adjust'
      ? {
          id: item.id,
          kind: 'adjust',
          where: { pick: 1 },
          node: { type: (item.adjustmentType as 'exposure') ?? 'exposure', params: { exposure: 0.3 }, opacity: 1 },
        }
      : {
          id: item.id,
          kind: 'patch',
          where: { pick: 1 },
          source: item.sourceKind?.startsWith('op:')
            ? { op: item.sourceKind.slice(3) as 'recolor-surface', params: item.sourceParams ?? {} }
            : item.sourceKind === 'inpaint:lama'
              ? { inpaint: 'lama' }
              : item.sourceKind === 'inpaint:donor'
                ? { inpaint: 'donor' }
                : item.sourceKind === 'fill:rgb'
                  ? { fill: [255, 255, 255] }
                  : { fill: 'match-ring' },
          detail: item.detail ?? 'none',
        };
    if (item.section === 'pre') pre.push(layer);
    else post.push(layer);

    // Reconstruct runner-up competition alternative if the receipt recorded a rank call with >= 2 labels.
    const turns = (receipt.plannerTurns ?? []) as readonly {
      proposalKind?: string;
      layerProgramRank?: { winner: string; ranking: readonly string[]; instructions?: string };
    }[];
    const rankTurn = turns.find(t => t.proposalKind === 'layer-program-rank' && t.layerProgramRank?.instructions?.includes(`[${item.id}]`));
    if (rankTurn?.layerProgramRank && rankTurn.layerProgramRank.ranking.length >= 2 && layer.kind === 'patch') {
      const runnerLabel = rankTurn.layerProgramRank.ranking[1] as 'A' | 'B' | 'C' | 'D';
      const altSource = 'op' in layer.source && layer.source.op === 'recolor-surface'
        ? { op: 'recolor-surface' as const, params: { ...(item.sourceParams ?? {}), unmixEdges: true, featherPx: 0 } }
        : 'op' in layer.source && layer.source.op === 'ground-composite'
          ? { op: 'ground-composite' as const, params: { ...(item.sourceParams ?? {}), harmonize: 0, contact: 0.65 } }
          : { inpaint: 'donor' as const };
      competitionAlternatives[item.id] = Object.freeze([{
        candidateId: `${item.id}:runner-${runnerLabel}`,
        label: runnerLabel,
        source: altSource,
        detail: 'none',
        sourceKind: 'op' in altSource ? `op:${altSource.op}` : `inpaint:${altSource.inpaint}`,
        rationale: `Runner-up candidate ${runnerLabel} from single-call contact-sheet competition.`,
        measuredScore: 0.85,
      }]);
    }
  }

  const refKind = reframeKindFromReceipt(lp.reframeKind);
  if (refKind) {
    layerKinds[REFRAME_LAYER_ID] = refKind;
    layerKinds.reframe = refKind;
  }
  const reframe: LayerProgram['reframe'] = lp.reframeKind === 'frame'
    ? { kind: 'frame', width: Number(receipt.resultWidth ?? 1000), height: Number(receipt.resultHeight ?? 1000), square: true, margin: 0.08, marginPixels: null, padding: [255, 255, 255] }
    : lp.reframeKind === 'straighten'
      ? { kind: 'straighten', width: Number(receipt.resultWidth ?? 1200), height: Number(receipt.resultHeight ?? 900), rotationDegrees: 2 }
      : lp.reframeKind === 'upscale'
        ? { kind: 'upscale', scale: 3, width: Number(receipt.resultWidth ?? 1000), height: Number(receipt.resultHeight ?? 1000) }
        : null;

  const program: LayerProgram = Object.freeze({
    programId: String(receipt.runKey ?? 'v3live4'),
    sourceSha256: '0'.repeat(64),
    steerEpoch: 0,
    intent: Object.freeze(intent),
    queries: Object.freeze([]),
    pre: Object.freeze(pre),
    reframe,
    post: Object.freeze(post),
    attempts: Object.freeze([]),
  });
  return { program, layerKinds: Object.freeze(layerKinds), competitionAlternatives: Object.freeze(competitionAlternatives) };
}

/** Loads all saved `v3live4` DEV receipts from a frontier-dev output directory. */
export async function loadSavedV3Live4Trials(
  v3live4Dir: string,
  tasksFile = 'scripts/engine-eval/tasks.json',
): Promise<readonly SavedV3Live4Trial[]> {
  assertDevPath(v3live4Dir);
  const root = resolve(v3live4Dir);
  const evalJson = JSON.parse(await readFile(join(root, 'evaluation.json'), 'utf8')) as {
    trials: readonly {
      taskId: string;
      runKey: string;
      judge?: { checks?: readonly { id: string; label?: string; result?: string; pass?: boolean; reason?: string; observation?: string }[] };
    }[];
  };
  const tasksJson = JSON.parse(await readFile(resolve(tasksFile), 'utf8')) as {
    tasks: readonly { id: string; cropBoxes?: readonly { label: string; x: number; y: number; width: number; height: number }[] }[];
  };
  const taskMap = new Map(tasksJson.tasks.map(t => [t.id, t]));

  const out: SavedV3Live4Trial[] = [];
  for (const trial of evalJson.trials) {
    const receipt = JSON.parse(await readFile(join(root, 'runs', `${trial.runKey}.json`), 'utf8')) as Record<string, unknown>;
    const checks = trial.judge?.checks ?? [];
    const failedChecks = checks
      .filter(c => c.label !== 'pass' && c.result !== 'pass' && c.pass !== true)
      .map(c => {
        const reason = c.reason ?? c.observation ?? '';
        return Object.freeze({ id: c.id, reason, primitive: inferPrimitiveFromJudgeCheck(c.id, reason) });
      });
    const verdict = receipt.layerProgramVerdict as { state?: 'clean' | 'look' | 'partial'; doubts?: readonly Doubt[] } | null | undefined;
    const built = buildMinimalProgramFromReceipt(receipt);
    const taskMeta = taskMap.get(trial.taskId);
    out.push(Object.freeze({
      taskId: trial.taskId,
      runKey: trial.runKey,
      category: String(receipt.category ?? ''),
      judgePassed: failedChecks.length === 0 && checks.length > 0,
      judgeFailedChecks: Object.freeze(failedChecks),
      savedVerdictState: verdict?.state ?? null,
      savedDoubts: Object.freeze([...(verdict?.doubts ?? [])]),
      layerKinds: built.layerKinds,
      program: built.program,
      competitionAlternatives: built.competitionAlternatives,
      sourcePath: join(root, String(receipt.sourceFile ?? `runs/${trial.runKey}/source.png`)),
      resultPath: join(root, String(receipt.resultFile ?? `runs/${trial.runKey}/result.png`)),
      evalBoxes: Object.freeze([...(taskMeta?.cropBoxes ?? [])]),
    }));
  }
  return Object.freeze(out);
}

/** Computes a bounding pixel box covering interior non-white unchanged hardware/detail pixels for recolor drafts lacking explicit cropBoxes. */
function detectInteriorDetailRegion(before: Raster, after: Raster): PixelRect | null {
  if (before.width !== after.width || before.height !== after.height) return null;
  const { width, height } = before;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const o = (row + x) * 4;
      const d = Math.max(
        Math.abs(before.data[o]! - after.data[o]!),
        Math.abs(before.data[o + 1]! - after.data[o + 1]!),
        Math.abs(before.data[o + 2]! - after.data[o + 2]!),
      );
      if (d >= 16) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX <= minX + 40 || maxY <= minY + 40) return null;
  let hMinX = width;
  let hMinY = height;
  let hMaxX = -1;
  let hMaxY = -1;
  for (let y = minY + 15; y < maxY - 15; y += 1) {
    const row = y * width;
    for (let x = minX + 15; x < maxX - 15; x += 1) {
      const o = (row + x) * 4;
      const d = Math.max(
        Math.abs(before.data[o]! - after.data[o]!),
        Math.abs(before.data[o + 1]! - after.data[o + 1]!),
        Math.abs(before.data[o + 2]! - after.data[o + 2]!),
      );
      if (d < 6 && !(before.data[o]! > 238 && before.data[o + 1]! > 238 && before.data[o + 2]! > 238)) {
        if (x < hMinX) hMinX = x;
        if (x > hMaxX) hMaxX = x;
        if (y < hMinY) hMinY = y;
        if (y > hMaxY) hMaxY = y;
      }
    }
  }
  if (hMaxX < hMinX || hMaxY < hMinY) return null;
  return Object.freeze({ x: hMinX, y: hMinY, width: hMaxX - hMinX + 1, height: hMaxY - hMinY + 1 });
}

export interface V3Live4ReplayRow {
  readonly taskId: string;
  readonly category: string;
  readonly judgePassed: boolean;
  readonly savedVerdictState: 'clean' | 'look' | 'partial' | null;
  readonly oldGatingDoubts: number;
  readonly newGatingDoubts: number;
  readonly concreteRepairRungs: readonly Readonly<{
    layerId: string;
    primitive: Primitive;
    category: RepairRungCategory;
    rung: string;
    label: string;
  }>[];
  readonly cropCount: number;
  readonly cropReasons: readonly string[];
  readonly failureRegionCoveredByCrops: boolean | null;
  readonly expectedCatchProbability: number | null;
}

export async function replaySavedV3Live4Drafts(input: Readonly<{
  v3live4Dir: string;
  newCalibration: PrimitiveCalibrationTable;
  oldCalibration?: PrimitiveCalibrationTable;
  tasksFile?: string;
}>) {
  const oldCal = input.oldCalibration ?? ARCHIVED_TWO_FAMILY_PRIMITIVE_CALIBRATION;
  const newCal = input.newCalibration;
  const trials = await loadSavedV3Live4Trials(input.v3live4Dir, input.tasksFile);

  const rows: V3Live4ReplayRow[] = [];
  let savedCleanTotal = 0;
  let savedWrongClean = 0;
  let expectedRemainingWrongClean = 0;
  let savedLookTotal = 0;
  let oldLookWithGating = 0;
  let newLookWithGating = 0;
  let falseCleanWithCropCoverage = 0;
  let falseCleanTotal = 0;

  for (const trial of trials) {
    const before = await readImageRgba(trial.sourcePath);
    const after = await readImageRgba(trial.resultPath);
    const crops = rankCropsWithOptions(before, after, [], GENERAL_IMAGE_VERIFICATION_MAX_REGIONS, { includeControl: true });

    let oldGating = 0;
    let newGating = 0;
    const repairRungs: { layerId: string; primitive: Primitive; category: RepairRungCategory; rung: string; label: string }[] = [];

    for (const doubt of trial.savedDoubts) {
      const lk = trial.layerKinds[doubt.layerId] ?? Object.values(trial.layerKinds)[0] ?? 'unknown';
      const oldDec = isPrimitiveGatingForKind(doubt.primitive, lk, oldCal);
      const newDec = isPrimitiveGatingForKind(doubt.primitive, lk, newCal);
      if (oldDec.gating) oldGating += 1;
      if (newDec.gating) newGating += 1;
      if (trial.program) {
        const resolved = resolveRepairActionForDoubt(trial.program, { ...doubt, gating: newDec.gating }, {
          imageServicesAllowed: false,
          competitionAlternatives: trial.competitionAlternatives,
        });
        repairRungs.push({
          layerId: doubt.layerId,
          primitive: doubt.primitive,
          category: resolved.category,
          rung: resolved.suggestedFix.rung,
          label: resolved.suggestedFix.label,
        });
      }
    }

    let failureRegionCovered: boolean | null = null;
    let expectedCatchProb: number | null = null;

    if (trial.savedVerdictState === 'look') {
      savedLookTotal += 1;
      if (oldGating > 0) oldLookWithGating += 1;
      if (newGating > 0) newLookWithGating += 1;
    }

    if (trial.savedVerdictState === 'clean') {
      savedCleanTotal += 1;
      if (!trial.judgePassed) {
        savedWrongClean += 1;
        falseCleanTotal += 1;
        // Check whether our improved crop packer covers the judge's failure area.
        const boxes: PixelRect[] = trial.evalBoxes.length > 0
          ? trial.evalBoxes.filter(b => b.label !== 'badge-corner').map(b => ({ x: b.x, y: b.y, width: b.width, height: b.height }))
          : (() => {
              const det = detectInteriorDetailRegion(before, after);
              return det ? [det] : [{ x: Math.floor(after.width * 0.25), y: Math.floor(after.height * 0.25), width: Math.floor(after.width * 0.5), height: Math.floor(after.height * 0.5) }];
            })();
        failureRegionCovered = boxes.some(b => cropCoversPixelBox(b, crops, 0.12));
        if (failureRegionCovered) falseCleanWithCropCoverage += 1;

        // Estimate catch probability from calibrated recall on the judge-failed primitive(s) x layerKind when crop covers the defect.
        const primaryLayerKind = Object.values(trial.layerKinds)[0] ?? 'unknown';
        let missProb = 1;
        for (const failed of trial.judgeFailedChecks) {
          const kindMetrics = newCal.byLayerKind[primaryLayerKind]?.[failed.primitive];
          const overallMetrics = newCal.overall[failed.primitive];
          const recall = kindMetrics?.forgedRecall ?? kindMetrics?.recall ?? overallMetrics?.forgedRecall ?? overallMetrics?.recall ?? 0;
          const effRecall = failureRegionCovered ? recall : recall * 0.25;
          missProb *= (1 - Math.max(0, Math.min(1, effRecall)));
        }
        expectedCatchProb = Number((1 - missProb).toFixed(3));
        expectedRemainingWrongClean += missProb;
      }
    }

    rows.push(Object.freeze({
      taskId: trial.taskId,
      category: trial.category,
      judgePassed: trial.judgePassed,
      savedVerdictState: trial.savedVerdictState,
      oldGatingDoubts: oldGating,
      newGatingDoubts: newGating,
      concreteRepairRungs: Object.freeze(repairRungs),
      cropCount: crops.length,
      cropReasons: Object.freeze(crops.map(c => c.reason)),
      failureRegionCoveredByCrops: failureRegionCovered,
      expectedCatchProbability: expectedCatchProb,
    }));
  }

  const savedTrueClean = savedCleanTotal - savedWrongClean;
  const cleanPrecisionBefore = savedCleanTotal > 0 ? savedTrueClean / savedCleanTotal : null;
  const wrongCleanRateBefore = savedCleanTotal > 0 ? savedWrongClean / savedCleanTotal : null;
  // Account for calibrated clean false-positive rate on the true-clean drafts when estimating new clean denominator.
  const cleanCoverage = newCal.cleanCoverageRate ?? 0.9;
  const expectedTrueCleanAfter = savedTrueClean * cleanCoverage;
  const expectedCleanTotalAfter = expectedTrueCleanAfter + expectedRemainingWrongClean;
  const expectedWrongCleanRateAfter = expectedCleanTotalAfter > 0
    ? expectedRemainingWrongClean / expectedCleanTotalAfter
    : null;
  const expectedCleanPrecisionAfter = expectedCleanTotalAfter > 0
    ? expectedTrueCleanAfter / expectedCleanTotalAfter
    : null;

  return Object.freeze({
    totalDrafts: trials.length,
    savedCleanTotal,
    savedTrueClean,
    savedWrongClean,
    wrongCleanRateBefore,
    cleanPrecisionBefore,
    falseCleanWithCropCoverage,
    falseCleanTotal,
    expectedRemainingWrongClean: Number(expectedRemainingWrongClean.toFixed(2)),
    expectedWrongCleanRateAfter: expectedWrongCleanRateAfter !== null ? Number(expectedWrongCleanRateAfter.toFixed(4)) : null,
    expectedCleanPrecisionAfter: expectedCleanPrecisionAfter !== null ? Number(expectedCleanPrecisionAfter.toFixed(4)) : null,
    savedLookTotal,
    oldLookWithGating,
    newLookWithGating,
    rows: Object.freeze(rows),
  });
}

async function main() {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter(arg => arg !== '--'),
    options: {
      'v3live4-dir': { type: 'string' },
      'calibration-report': { type: 'string' },
    },
  });
  const v3live4Dir = values['v3live4-dir'] ?? `${homedir()}/.gimpshop-worktrees/cx-v3live4/.tmp/v3live4-score/frontier-dev-v2`;
  let newCal: PrimitiveCalibrationTable = CALIBRATED_PRIMITIVE_CALIBRATION;
  if (values['calibration-report']) {
    const raw = JSON.parse(await readFile(resolve(values['calibration-report']), 'utf8')) as {
      mergedTable?: PrimitiveCalibrationTable;
      primarySummary?: { table: PrimitiveCalibrationTable };
    };
    newCal = raw.mergedTable ?? raw.primarySummary?.table ?? CALIBRATED_PRIMITIVE_CALIBRATION;
  }
  const summary = await replaySavedV3Live4Drafts({ v3live4Dir, newCalibration: newCal });
  console.log(JSON.stringify(summary, null, 2));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void main().catch(error => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
