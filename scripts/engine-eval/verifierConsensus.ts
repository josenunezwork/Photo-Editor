import { readFile, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isRecord } from '@/lib/guards';
import {
  GENERAL_IMAGE_CALIBRATED_VERIFIER_MODEL,
  GENERAL_IMAGE_VERIFIER_AGREEMENT,
  GENERAL_IMAGE_VERIFIER_MIN_ADMISSION,
  GENERAL_IMAGE_VERIFIER_MIN_CONSENSUS,
} from '@/lib/automation/generalImage/boundedVerification';
import type { Primitive } from '@/lib/automation/generalImage/layerProgramTypes';
import {
  D3_MIN_CLEAN_COVERAGE,
  D4_LAYER_KIND_BAR,
  D4_MIN_KIND_SUPPORT,
  D4_MIN_OVERALL_SUPPORT,
  D4_OVERALL_BAR,
  REVIEW_PRIMITIVES,
  type PrimitiveCalibrationMetrics,
  type PrimitiveCalibrationTable,
  type ReviewLayerKind,
} from '@/lib/automation/generalImage/reviewContract';
import { assertDevPath, digest, findDevTask, type CalibrationOutput } from './calibrationData';
import { parseCalibrationChecks, type JudgeFamily } from './calibrationJudge';
import { loadVerifierReference } from './calibrateVerifier';
import { checkType, indexVotes, majoritiesFor } from './labelPack';
import type { CalibrationVote } from './rejudge';
import { loadEvalTaskSelection } from './tasks';
import { EVAL_TASK_SETS } from './types';

const referenceFamilies: readonly JudgeFamily[] = ['codex-cli', 'agy-cli'];
const rubricAliases: Readonly<Record<string, readonly string[]>> = {
  'badge/badge-removed': ['badge removal'],
  'badge/locker-unchanged': ['product preservation'],
  'badge/background-clean': ['cleanup quality'],
  'badge+framing/product-faithful': ['product preservation'],
  'overlay/text-removed': ['text removal'],
  'overlay/product-faithful': ['product preservation'],
  'overlay/hardware-and-labels': ['hardware detail'],
  'overlay/background-preserved': ['outside preservation'],
  'recolor/finish': ['color change', 'color coverage'],
  'surface-text/surface-mark-removed': ['text removal'],
  'surface-text/surface-reconstructed': ['cleanup quality'],
  'surface-text/surrounding-detail-preserved': ['product preservation'],
};

const CHECK_ID_TO_PRIMITIVE: Readonly<Record<string, Primitive>> = Object.freeze({
  'badge-removed': 'edit-effect',
  'text-removed': 'edit-effect',
  'surface-mark-removed': 'edit-effect',
  'background-replaced': 'edit-effect',
  'red-text-gone': 'edit-effect',
  'red-custom-gone': 'edit-effect',
  'background-clean': 'seam',
  'clean-background': 'seam',
  'corner-clean': 'seam',
  'edge-integration': 'seam',
  'surface-reconstructed': 'seam',
  'locker-unchanged': 'protected-detail',
  'product-faithful': 'protected-detail',
  'hardware-and-labels': 'protected-detail',
  'hardware-preserved': 'protected-detail',
  'people-room-preserved': 'protected-detail',
  'people-and-product-intact': 'protected-detail',
  'background-preserved': 'protected-detail',
  'outside-unchanged': 'protected-detail',
  'surrounding-detail-preserved': 'protected-detail',
  'geometry-faithful': 'protected-detail',
  'product-fidelity': 'protected-detail',
  'doors-and-locks-intact': 'protected-detail',
  'us-mail-plate-intact': 'protected-detail',
  'bronze-mailbox-faithful': 'protected-detail',
  'silver-doors-faithful': 'protected-detail',
  'outgoing-and-usmail': 'protected-detail',
  'no-invented-detail': 'protected-detail',
  finish: 'surface',
  'dark-blue-finish': 'surface',
  'glass-plausibility': 'surface',
  'interior-realism': 'surface',
  'lighting-match': 'surface',
  'floor-shadow': 'surface',
  sharpness: 'surface',
  'target-dimensions': 'composition',
  framing: 'composition',
  'requested-edits': 'intent',
});

const CHECK_TYPE_TO_PRIMITIVE: Readonly<Record<string, Primitive>> = Object.freeze({
  'badge removal': 'edit-effect',
  'text removal': 'edit-effect',
  'background replacement': 'edit-effect',
  'color change': 'edit-effect',
  'color coverage': 'edit-effect',
  'tone change': 'edit-effect',
  'cleanup quality': 'seam',
  'product preservation': 'protected-detail',
  'hardware detail': 'protected-detail',
  'outside preservation': 'protected-detail',
  'product and people preservation': 'protected-detail',
  'glass appearance': 'surface',
  'interior realism': 'surface',
  'composite integration': 'surface',
  sharpness: 'surface',
  dimensions: 'composition',
  'dimensions and background': 'composition',
  framing: 'composition',
  'straightening and dimensions': 'composition',
});

/** Maps a verifier check id or rubric check type to its §3 / D4 `Primitive`. */
export function checkPrimitiveForRubric(checkId: string, rubricType?: string): Primitive {
  const byId = CHECK_ID_TO_PRIMITIVE[checkId];
  if (byId) return byId;
  if (rubricType) {
    const byType = CHECK_TYPE_TO_PRIMITIVE[rubricType];
    if (byType) return byType;
  }
  return 'intent';
}

/** Maps an evaluation task category to the D4 `ReviewLayerKind` bucket. */
export function layerKindForTaskCategory(category: string): ReviewLayerKind {
  switch (category) {
    case 'exposure':
      return 'adjust';
    case 'background':
      return 'patch-fill';
    case 'old-badge':
    case 'overlay-text':
    case 'mark-removal':
      return 'patch-inpaint';
    case 'color-variant':
      return 'patch-op';
    case 'glass':
    case 'composite':
      return 'patch-generative';
    case 'framing':
    case 'catalogue':
      return 'reframe-frame';
    case 'straighten':
      return 'reframe-straighten';
    case 'upscale':
      return 'reframe-upscale';
    default:
      return 'unknown';
  }
}

export interface BoundedVerifierPrediction {
  readonly admitted: boolean;
  readonly checks: Readonly<Record<string, 'pass' | 'fail' | 'unclear'>>;
}

interface ConfusionBucket {
  consensus: number;
  passReference: number;
  failReference: number;
  tp: number;
  fp: number;
  fn: number;
  tn: number;
  missing: number;
  unclear: number;
}

function emptyConfusion(): ConfusionBucket {
  return { consensus: 0, passReference: 0, failReference: 0, tp: 0, fp: 0, fn: 0, tn: 0, missing: 0, unclear: 0 };
}

function recordConfusion(bucket: ConfusionBucket, reference: 'pass' | 'fail', predicted: 'pass' | 'fail' | 'unclear' | undefined) {
  bucket.consensus += 1;
  if (reference === 'pass') bucket.passReference += 1;
  else bucket.failReference += 1;
  if (predicted === undefined) {
    bucket.missing += 1;
    if (reference === 'fail') bucket.fn += 1;
    return;
  }
  if (predicted === 'unclear') {
    bucket.unclear += 1;
    if (reference === 'fail') bucket.fn += 1;
    return;
  }
  if (reference === 'fail' && predicted === 'fail') bucket.tp += 1;
  else if (reference === 'pass' && predicted === 'fail') bucket.fp += 1;
  else if (reference === 'fail' && predicted === 'pass') bucket.fn += 1;
  else bucket.tn += 1;
}

export interface PrimitiveCalibrationRow {
  readonly primitive: Primitive;
  readonly layerKind: ReviewLayerKind | 'all';
  readonly consensus: number;
  readonly passReference: number;
  readonly failReference: number;
  readonly tp: number;
  readonly fp: number;
  readonly fn: number;
  readonly tn: number;
  readonly missing: number;
  readonly unclear: number;
  readonly agreement: number | null;
  readonly defectPrecision: number | null;
  readonly defectRecall: number | null;
  readonly passPrecision: number | null;
  readonly gating: boolean;
  readonly gatingNote: string;
}

function summarizeConfusion(
  primitive: Primitive,
  layerKind: ReviewLayerKind | 'all',
  bucket: ConfusionBucket,
  overallClears?: boolean,
): PrimitiveCalibrationRow {
  const matched = bucket.tp + bucket.tn;
  const agreement = bucket.consensus > 0 ? matched / bucket.consensus : null;
  const defectPrecision = bucket.tp + bucket.fp > 0 ? bucket.tp / (bucket.tp + bucket.fp) : null;
  const defectRecall = bucket.tp + bucket.fn > 0 ? bucket.tp / (bucket.tp + bucket.fn) : null;
  const passPrecision = bucket.tn + bucket.fn > 0 ? bucket.tn / (bucket.tn + bucket.fn) : null;

  let gating = false;
  let gatingNote = 'advisory';
  if (layerKind === 'all') {
    if (bucket.consensus < D4_MIN_OVERALL_SUPPORT) {
      gatingNote = `advisory (support ${bucket.consensus} < ${D4_MIN_OVERALL_SUPPORT})`;
    } else if (defectPrecision === null || defectRecall === null) {
      gatingNote = 'advisory (unmeasured defect recall/precision — needs negatives)';
    } else if (defectPrecision >= D4_OVERALL_BAR && defectRecall >= D4_OVERALL_BAR) {
      gating = true;
      gatingNote = 'clears 85% overall P/R bar';
    } else {
      gatingNote = `advisory (P=${(defectPrecision * 100).toFixed(1)}% R=${(defectRecall * 100).toFixed(1)}% < 85%)`;
    }
  } else {
    if (!overallClears) {
      gatingNote = 'advisory (overall primitive below 85% bar)';
    } else if (bucket.consensus < D4_MIN_KIND_SUPPORT) {
      gatingNote = `advisory (support ${bucket.consensus} < ${D4_MIN_KIND_SUPPORT})`;
    } else if (defectPrecision === null || defectRecall === null) {
      gatingNote = 'advisory (unmeasured defect recall/precision — needs negatives)';
    } else if (defectPrecision >= D4_LAYER_KIND_BAR && defectRecall >= D4_LAYER_KIND_BAR) {
      gating = true;
      gatingNote = 'gating (clears 85% overall and 75% kind P/R)';
    } else {
      gatingNote = `advisory (P=${(defectPrecision * 100).toFixed(1)}% R=${(defectRecall * 100).toFixed(1)}% < 75%)`;
    }
  }

  return Object.freeze({
    primitive,
    layerKind,
    consensus: bucket.consensus,
    passReference: bucket.passReference,
    failReference: bucket.failReference,
    tp: bucket.tp,
    fp: bucket.fp,
    fn: bucket.fn,
    tn: bucket.tn,
    missing: bucket.missing,
    unclear: bucket.unclear,
    agreement,
    defectPrecision,
    defectRecall,
    passPrecision,
    gating,
    gatingNote,
  });
}

export function doublyRejudgedOutputs(outputs: readonly CalibrationOutput[], votes: readonly CalibrationVote[]) {
  const index = indexVotes(votes);
  return outputs.filter(output => referenceFamilies.every(family =>
    index.get(output.id)?.filter(vote => vote.phase === 'rejudge' && vote.family === family).length === 3));
}

function referenceChecks(output: CalibrationOutput, scope: string, id: string): string[] {
  const rubric = output.task.rubric;
  if (rubric.some(check => check.id === id)) return [id];
  const aliases = rubricAliases[`${scope}/${id}`];
  if (!aliases) return [];
  const matching = aliases.map(alias => rubric.filter(check => checkType(output.task, check.id) === alias));
  if (matching.some(group => group.length > 1) || (scope === 'recolor' && id === 'finish' && matching[0]?.length !== 1)) return [];
  return matching.flat().map(check => check.id);
}

function scopeForTaskCategory(category: string): string {
  if (category === 'old-badge') return 'badge';
  if (category === 'color-variant') return 'recolor';
  if (category === 'overlay-text') return 'overlay';
  if (category === 'surface-text') return 'surface-text';
  if (category === 'framing' || category === 'margin-fit') return 'framing';
  return category || 'general';
}

export function verifierConsensus(
  outputs: readonly CalibrationOutput[],
  votes: readonly CalibrationVote[],
  predictions: ReadonlyMap<string, BoundedVerifierPrediction>,
  families = referenceFamilies,
) {
  const index = indexVotes(votes);
  const eligible = outputs.filter(output => families.every(family =>
    index.get(output.id)?.filter(vote => vote.phase === 'rejudge' && vote.family === family).length === 3));
  const drafts = new Map<string, CalibrationOutput[]>();
  let archivedChecks = 0;
  let archivedContested = 0;
  let archivedUncertain = 0;
  const archiveTypes = new Map<string, { total: number; contested: number; uncertain: number }>();
  for (const output of eligible) {
    const peers = drafts.get(output.pixels) ?? [];
    peers.push(output);
    drafts.set(output.pixels, peers);
    for (const check of output.task.rubric) {
      const labels = majoritiesFor(index, output, check.id, families);
      const type = checkType(output.task, check.id);
      const counts = archiveTypes.get(type) ?? { total: 0, contested: 0, uncertain: 0 };
      archiveTypes.set(type, counts);
      counts.total++;
      archivedChecks++;
      if (new Set(labels).size !== 1) { archivedContested++; counts.contested++; }
      else if (labels[0] !== 'pass' && labels[0] !== 'fail') { archivedUncertain++; counts.uncertain++; }
    }
  }

  const rows = new Map<string, {
    total: number; unmapped: number; contested: number; uncertainReference: number; consensus: number;
    passReference: number; failReference: number; matched: number; missing: number; unclear: number;
    falsePass: number; falseFail: number;
  }>();
  const primitiveOverall = new Map<Primitive, ConfusionBucket>(
    REVIEW_PRIMITIVES.map(primitive => [primitive, emptyConfusion()]),
  );
  const primitiveByKind = new Map<string, ConfusionBucket>();

  let admitted = 0;
  let complete = 0;
  let consensusDrafts = 0;
  let consensusPass = 0;
  let consensusFail = 0;
  let baselineReady = 0;
  let baselineReadyPass = 0;
  let baselineReadyFalseAccept = 0;
  let verifierAllPassReady = 0;
  let verifierAllPassTruePass = 0;
  let verifierAllPassFalseAccept = 0;

  for (const [pixels, peers] of drafts) {
    const output = peers[0]!;
    const prediction = predictions.get(pixels);
    const scope = scopeForTaskCategory(output.task.category);
    const checkIdSet = new Set<string>([
      ...output.task.rubric.map(item => item.id),
      ...Object.keys(prediction?.checks ?? {}),
    ]);
    const checks = [...checkIdSet].map(id => ({ id }));
    const layerKind = layerKindForTaskCategory(output.task.category);
    if (prediction?.admitted) admitted++;
    if (prediction?.admitted && checks.every(check => Object.hasOwn(prediction.checks, check.id))) complete++;

    // Draft-level two-family consensus: fail if any rubric check is consensus fail, pass if all are consensus pass.
    let anyConsensusFail = false;
    let allConsensusPass = output.task.rubric.length > 0;
    for (const rubricCheck of output.task.rubric) {
      const labels = peers.flatMap(peer => majoritiesFor(index, peer, rubricCheck.id, families));
      if (new Set(labels).size === 1 && (labels[0] === 'pass' || labels[0] === 'fail')) {
        if (labels[0] === 'fail') { anyConsensusFail = true; allConsensusPass = false; }
      } else {
        allConsensusPass = false;
      }
    }
    const overallConsensus = anyConsensusFail ? 'fail' : allConsensusPass ? 'pass' : 'contested';
    if (overallConsensus !== 'contested') {
      consensusDrafts++;
      if (overallConsensus === 'pass') consensusPass++; else consensusFail++;
      if (output.ready) {
        baselineReady++;
        if (overallConsensus === 'pass') baselineReadyPass++; else baselineReadyFalseAccept++;
      }
      if (prediction?.admitted && checks.every(check => prediction.checks[check.id] === 'pass')) {
        verifierAllPassReady++;
        if (overallConsensus === 'pass') verifierAllPassTruePass++; else verifierAllPassFalseAccept++;
      }
    }

    for (const { id } of checks) {
      const key = `${scope}/${id}`;
      const row = rows.get(key) ?? {
        total: 0, unmapped: 0, contested: 0, uncertainReference: 0, consensus: 0, passReference: 0, failReference: 0,
        matched: 0, missing: 0, unclear: 0, falsePass: 0, falseFail: 0,
      };
      rows.set(key, row);
      row.total++;
      const references = referenceChecks(output, scope, id);
      if (!references.length) { row.unmapped++; continue; }
      const byCheck = references.map(ref => peers.flatMap(peer => majoritiesFor(index, peer, ref, families)));
      if (byCheck.some(labels => new Set(labels).size !== 1)) { row.contested++; continue; }
      if (byCheck.some(labels => labels[0] !== 'pass' && labels[0] !== 'fail')) { row.uncertainReference++; continue; }
      const reference = byCheck.every(labels => labels[0] === 'pass') ? 'pass' : 'fail';
      row.consensus++;
      if (reference === 'pass') row.passReference++; else row.failReference++;
      const result = prediction?.admitted && Object.hasOwn(prediction.checks, id) ? prediction.checks[id] : undefined;
      if (result === undefined) row.missing++;
      else if (result === 'unclear') row.unclear++;
      else if (result === reference) row.matched++;
      else if (result === 'pass') row.falsePass++;
      else row.falseFail++;

      const primitive = checkPrimitiveForRubric(id, references[0] ? checkType(output.task, references[0]) : undefined);
      recordConfusion(primitiveOverall.get(primitive)!, reference, result);
      const kindKey = `${primitive}/${layerKind}`;
      const kindBucket = primitiveByKind.get(kindKey) ?? emptyConfusion();
      recordConfusion(kindBucket, reference, result);
      primitiveByKind.set(kindKey, kindBucket);
    }
  }

  const admission = drafts.size > 0 ? admitted / drafts.size : 0;
  const checks = [...rows].sort(([a], [b]) => a.localeCompare(b)).map(([key, row]) => ({
    key, ...row, agreement: row.consensus ? row.matched / row.consensus : null,
    coverage: row.consensus ? (row.consensus - row.missing - row.unclear) / row.consensus : null,
    eligible: admission >= GENERAL_IMAGE_VERIFIER_MIN_ADMISSION && row.consensus >= GENERAL_IMAGE_VERIFIER_MIN_CONSENSUS
      && row.matched / row.consensus >= GENERAL_IMAGE_VERIFIER_AGREEMENT,
  }));

  const overallRows = REVIEW_PRIMITIVES.map(primitive =>
    summarizeConfusion(primitive, 'all', primitiveOverall.get(primitive)!),
  );
  const overallClearsMap = new Map(overallRows.map(row => [row.primitive, row.gating]));
  const byKindRows = [...primitiveByKind.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([compound, bucket]) => {
      const [primitive, layerKind] = compound.split('/') as [Primitive, ReviewLayerKind];
      return summarizeConfusion(primitive, layerKind, bucket, overallClearsMap.get(primitive) ?? false);
    });

  const cleanCoverageRate = consensusPass > 0 ? verifierAllPassTruePass / consensusPass : null;
  const overallTable: Partial<Record<Primitive, PrimitiveCalibrationMetrics>> = {};
  for (const row of overallRows) {
    if (row.defectPrecision !== null && row.defectRecall !== null) {
      overallTable[row.primitive] = Object.freeze({
        precision: row.defectPrecision,
        recall: row.defectRecall,
        support: row.consensus,
      });
    }
  }
  const byKindTable: Partial<Record<ReviewLayerKind, Partial<Record<Primitive, PrimitiveCalibrationMetrics>>>> = {};
  for (const row of byKindRows) {
    if (row.layerKind === 'all' || row.defectPrecision === null || row.defectRecall === null) continue;
    const slot = (byKindTable[row.layerKind] ??= {});
    slot[row.primitive] = Object.freeze({
      precision: row.defectPrecision,
      recall: row.defectRecall,
      support: row.consensus,
    });
  }
  const primitiveTable: PrimitiveCalibrationTable = Object.freeze({
    overall: Object.freeze(overallTable),
    byLayerKind: Object.freeze(byKindTable),
    ...(cleanCoverageRate !== null ? { cleanCoverageRate } : {}),
  });

  return {
    archive: {
      eligible: eligible.length, total: outputs.length, archivedChecks, archivedContested, archivedUncertain,
      byType: Object.fromEntries([...archiveTypes].sort(([a], [b]) => a.localeCompare(b))),
    },
    drafts: { total: drafts.size, admitted, complete, admission },
    readySummary: {
      consensusDrafts,
      consensusPass,
      consensusFail,
      cleanCoverageRate,
      meetsD3CoverageFloor: cleanCoverageRate !== null && cleanCoverageRate >= D3_MIN_CLEAN_COVERAGE,
      baseline: {
        ready: baselineReady,
        passing: baselineReadyPass,
        falseAccept: baselineReadyFalseAccept,
        precision: baselineReady ? baselineReadyPass / baselineReady : null,
        falseAcceptRate: baselineReady ? baselineReadyFalseAccept / baselineReady : null,
      },
      verifierAllPass: {
        ready: verifierAllPassReady,
        passing: verifierAllPassTruePass,
        falseAccept: verifierAllPassFalseAccept,
        precision: verifierAllPassReady ? verifierAllPassTruePass / verifierAllPassReady : null,
        falseAcceptRate: verifierAllPassReady ? verifierAllPassFalseAccept / verifierAllPassReady : null,
      },
    },
    checks,
    calibration: Object.fromEntries(checks.filter(row => row.eligible)
      .map(({ key, matched, consensus }) => [key, { matched, consensus }])),
    primitiveCalibration: {
      overall: overallRows,
      byLayerKind: byKindRows,
      table: primitiveTable,
    },
  };
}

/**
 * Loads the archived two-family corpus directly from `corpus.json` + vote JSONLs when raw PNGs were rotated,
 * binding each entry back to `tasks.json` by `runKey` and verified task digest.
 */
export async function loadCorpusOnlyReference(replayDir: string, tasksFile = 'scripts/engine-eval/tasks.json') {
  assertDevPath(replayDir);
  assertDevPath(tasksFile);
  const actual = await realpath(replayDir);
  assertDevPath(actual);
  const selection = await loadEvalTaskSelection(tasksFile, EVAL_TASK_SETS, 'dev');
  const tasks = new Map(selection.tasks.map(task => [task.id, task]));
  const corpusRaw: unknown = JSON.parse(await readFile(join(actual, 'corpus.json'), 'utf8'));
  if (!isRecord(corpusRaw) || !Array.isArray(corpusRaw.outputs)) {
    throw new Error('Invalid saved corpus.json.');
  }
  const outputs: CalibrationOutput[] = [];
  for (const row of corpusRaw.outputs) {
    if (!isRecord(row) || typeof row.id !== 'string' || typeof row.runKey !== 'string'
      || typeof row.task !== 'string' || typeof row.pixels !== 'string'
      || typeof row.archive !== 'number' || typeof row.ready !== 'boolean') {
      throw new Error('Invalid saved corpus output row.');
    }
    const task = findDevTask(`${row.runKey}.json`, tasks);
    if (!task) throw new Error(`Unknown DEV task for runKey ${row.runKey}.`);
    const currentDigest = digest(JSON.stringify(task));
    const { status: _status, quarantineReason: _quarantine, ...legacyTask } = task;
    const legacyDigest = digest(JSON.stringify(legacyTask));
    if (row.task !== currentDigest && row.task !== legacyDigest) {
      throw new Error(`Saved task digest mismatch for ${row.runKey}.`);
    }
    outputs.push({
      id: row.id,
      archive: row.archive,
      runKey: row.runKey,
      task,
      pixels: row.pixels,
      ready: row.ready,
      savedPass: typeof row.savedPass === 'boolean' ? row.savedPass : null,
      savedTonePass: null,
      assets: {
        source: { path: `/dev/archived/${row.runKey}/source.png`, sha256: row.pixels },
        result: { path: `/dev/archived/${row.runKey}/result.png`, sha256: row.pixels },
      },
    });
  }
  const byId = new Map(outputs.map(output => [output.id, output]));
  const votes: CalibrationVote[] = [];
  for (const family of referenceFamilies) {
    const content = await readFile(join(actual, `${family}.jsonl`), 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return '';
      throw error;
    });
    for (const line of content.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const row: unknown = JSON.parse(line);
      if (!isRecord(row) || row.family !== family || typeof row.outputId !== 'string' || !byId.has(row.outputId)
        || (row.phase !== 'rejudge' && row.phase !== 'label') || !Number.isSafeInteger(row.repeat)
        || typeof row.durationMs !== 'number' || (row.error !== null && typeof row.error !== 'string')) {
        throw new Error(`Invalid ${family} vote.`);
      }
      if (row.error !== null) continue;
      const checks = parseCalibrationChecks(
        JSON.stringify({ checks: row.checks }),
        byId.get(row.outputId)!.task.rubric.map(check => check.id),
      );
      votes.push({
        outputId: row.outputId,
        family,
        phase: row.phase,
        repeat: row.repeat as number,
        durationMs: row.durationMs,
        checks,
        error: null,
      });
    }
  }
  return { outputs, votes };
}

async function readPrediction(directory: string, output: CalibrationOutput): Promise<BoundedVerifierPrediction | null> {
  const path = join(directory, `${output.pixels}.json`);
  const actual = await realpath(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (!actual) return null;
  assertDevPath(actual);
  if (actual !== path) throw new Error('Expected a regular receipt inside the DEV predictions directory.');
  const row: unknown = JSON.parse(await readFile(actual, 'utf8'));
  const currentTaskDigest = digest(JSON.stringify(output.task));
  const { status: _status, quarantineReason: _quarantine, ...legacyTask } = output.task;
  const legacyTaskDigest = digest(JSON.stringify(legacyTask));
  if (!isRecord(row) || (row.taskDigest !== currentTaskDigest && row.taskDigest !== legacyTaskDigest)
    || row.pixels !== output.pixels || typeof row.admitted !== 'boolean'
    || row.model !== GENERAL_IMAGE_CALIBRATED_VERIFIER_MODEL || !Array.isArray(row.checks)) {
    throw new Error('Prediction is not bound to the archived DEV draft and verifier model.');
  }
  const checks = new Map<string, 'pass' | 'fail' | 'unclear'>();
  for (const check of row.checks) {
    if (!isRecord(check) || typeof check.id !== 'string' || checks.has(check.id)
      || (check.result !== 'pass' && check.result !== 'fail' && check.result !== 'unclear')) throw new Error('Invalid saved verifier check.');
    checks.set(check.id, check.result);
  }
  return { admitted: row.admitted, checks: Object.fromEntries(checks) };
}

async function main() {
  const { values } = parseArgs({ args: process.argv.slice(2).filter(arg => arg !== '--'), options: {
    archive: { type: 'string', multiple: true },
    replay: { type: 'string' },
    predictions: { type: 'string' },
    'corpus-only': { type: 'boolean' },
  } });
  if (!values.replay || !values.predictions || (!values['corpus-only'] && !values.archive?.length)) {
    throw new Error('Supply --replay, --predictions, and either --archive <DEV root> or --corpus-only.');
  }
  const { outputs, votes } = values['corpus-only']
    ? await loadCorpusOnlyReference(values.replay)
    : await loadVerifierReference(values.archive!, values.replay);
  assertDevPath(values.predictions);
  const directory = await realpath(values.predictions);
  assertDevPath(directory);
  const predictions = new Map<string, BoundedVerifierPrediction>();
  for (const output of new Map(doublyRejudgedOutputs(outputs, votes).map(row => [row.pixels, row])).values()) {
    const prediction = await readPrediction(directory, output);
    if (prediction) predictions.set(output.pixels, prediction);
  }
  console.log(JSON.stringify(verifierConsensus(outputs, votes, predictions), null, 2));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void main().catch(error => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
}
