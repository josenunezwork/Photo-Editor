import { cp, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isRecord } from '@/lib/guards';
import type { EvalQueueItem } from './evalPlan';
import type { EvalReportTrial } from './report';
import { archiveEvalTrial, EVAL_CHECKPOINT, evalDigest, hasReusableJudgeVerdict, readEvalCheckpoint, readVerifiedEvalTrial, trialEvidenceDigest, writeEvalTrialReceipt } from './resume';
import { compareRubricScores, matchesBaselineProtocol, rubricReceiptDigest, scoreRubricReceipts, type RubricObservation } from './score';
import { matchesScoreTrial } from './scoreArchive';
import { resolvePrivateEvalFile } from './splitArtifacts';
import type { EvalTaskRunRecord } from './types';

export function generationPairKeys(baseline: readonly EvalReportTrial[]): ReadonlySet<string> {
  return new Set(baseline.filter(row => (row.record?.paidImageCalls ?? 0) > 0).map(row => row.item.runKey));
}

export async function readImageOffQualification(input: {
  summary: string;
  items: readonly EvalQueueItem[];
  cohortDigest: string;
  protocol: string;
  baseline: { revision: string; receiptDigest: string; rubric: ReadonlyMap<string, RubricObservation> };
}) {
  const root = join(dirname(input.summary), 'heldout');
  const [summary, checkpoint] = await Promise.all([
    readFile(input.summary, 'utf8').then(data => JSON.parse(data) as unknown),
    resolvePrivateEvalFile(join(root, EVAL_CHECKPOINT), 'Image-off qualification checkpoint').then(readEvalCheckpoint),
  ]);
  const protocol = isRecord(summary) && typeof summary.protocol === 'string' ? JSON.parse(summary.protocol) as unknown : null;
  if (!checkpoint || !isRecord(summary) || summary.version !== 1 || summary.stopReason !== null
    || summary.outcome === 'invalid' || summary.recorded !== input.items.length
    || typeof summary.protocol !== 'string' || summary.revision !== checkpoint.binding.revision
    || summary.cohortDigest !== input.cohortDigest || !isRecord(summary.resources)
    || !isRecord(summary.resources.candidate) || summary.resources.candidate.paidImageTasks !== 0
    || !matchesBaselineProtocol(summary.protocol, input.protocol, false, { allowImageServiceOff: true })
    || !isRecord(protocol) || protocol.imageProvider !== 'none' || protocol.imageCostMicros !== 0
    || !isRecord(summary.baseline) || summary.baseline.revision !== input.baseline.revision
    || evalDigest(summary.baseline.receiptDigests) !== evalDigest([input.baseline.receiptDigest])
    || checkpoint.settledMicros !== 0 || checkpoint.providerOverage
    || checkpoint.freshComparisonDigest !== evalDigest({
      replay: null, rubric: rubricReceiptDigest(input.baseline.rubric), tiers: [],
    })) {
    throw new Error('Image-off qualification archive does not match the protocol, fixtures or comparison.');
  }
  const trials = await Promise.all(input.items.map(async item => {
    const record = await readVerifiedEvalTrial(root, item, checkpoint.protocolDigest, false);
    if (!record) throw new Error('Image-off qualification has a receipt with a mismatched identity or evidence seal.');
    const row = { item, record };
    if (!matchesScoreTrial(row) || (record.resultFile && !record.modelRefusal && !hasReusableJudgeVerdict(item, record, false, true))
      || record.paidImageCalls !== 0 || record.settledImageMicros !== 0
      || record.heldImageMicros !== 0 || record.imageProvider !== null
      || ((record.sourceFile || record.resultFile) && record.sourceFile !== `runs/${item.runKey}/source.png`)
      || (record.resultFile && record.resultFile !== `runs/${item.runKey}/result.png`)
      || (record.followup && record.followup.originalFile !== `runs/${item.runKey}/original.png`)) {
      throw new Error('Image-off qualification archive includes an unverified or non-zero-spend receipt.');
    }
    return { item, record };
  }));
  return { root, revision: checkpoint.binding.revision, trials, digest: evalDigest([checkpoint.protocolDigest, trials]) };
}

export async function copyImageOffTrial(
  sourceRoot: string, outRoot: string, row: { item: EvalQueueItem; record: EvalTaskRunRecord }, protocolDigest: string,
) {
  const { item, record } = row;
  const key = item.runKey;
  const existing = await readVerifiedEvalTrial(outRoot, item, protocolDigest, false);
  const evidence = await trialEvidenceDigest(sourceRoot, record);
  if (!evidence) throw new Error('Image-off trial evidence is missing.');
  if (existing && evalDigest(existing) === evalDigest(record) && await trialEvidenceDigest(outRoot, existing) === evidence) return;
  await archiveEvalTrial(outRoot, key);
  if (record.sourceFile) {
    await cp(join(sourceRoot, 'runs', key), join(outRoot, 'runs', key), { recursive: true, errorOnExist: true, force: false });
  }
  if (await trialEvidenceDigest(outRoot, record) !== evidence) throw new Error('Copied image-off evidence differs from its archive.');
  // Keep the original verdict with the exact archived source, result and optional follow-up pixels.
  await writeEvalTrialReceipt(join(outRoot, 'runs', `${key}.json`), record, protocolDigest);
}

function countLabels(values: readonly (string | null | undefined)[]) {
  const counts = new Map<string, number>();
  for (const value of values) {
    // Structured codes only. Receipt summaries, model prose, filenames and candidate IDs stay private.
    const label = value == null ? 'unrecorded' : /^[a-z][a-z0-9:-]{0,48}$/.test(value) ? value : 'other';
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return Object.fromEntries([...counts].sort(([left], [right]) => left.localeCompare(right)));
}

function armDiagnostics(rows: readonly EvalReportTrial[]) {
  const records = rows.flatMap(({ record }) => record ?? []);
  const selected = records.map(record => record.candidates.find(candidate => candidate.id === record.selectedCandidateId));
  return {
    delivered: records.filter(record => record.resultFile).length,
    paidCalls: records.reduce((total, record) => total + record.paidImageCalls, 0),
    settledImageMicros: records.reduce((total, record) => total + record.settledImageMicros, 0),
    phases: countLabels(records.map(record => record.finalPhase)),
    terminalReasons: countLabels(records.map(record => record.terminalReason)),
    deliveryBasis: countLabels(records.map(record => record.deliveryBasis)),
    selectedReview: countLabels(selected.map(candidate => candidate?.review)),
    selectedReviewHardChecks: countLabels(selected.map(candidate => candidate?.hardChecks)),
    selectedMeasuredRoutes: countLabels(selected.map(candidate => candidate?.measuredRoute)),
    layerProgramReview: countLabels(records.map(record => record.layerProgramVerdict?.state)),
    reviewFindingCategories: countLabels(records.flatMap(record => record.layerProgramVerdict?.doubts.map(doubt => doubt.about) ?? [])),
    layerProgramSources: countLabels(records.flatMap(record => record.resultFile
      ? record.layerProgram?.layers.flatMap(layer => layer.sourceKind ?? []) ?? [] : [])),
    operationRoutes: countLabels(records.map(record => record.operationRoute?.route)),
  };
}

export function summarizeGenerationPair(input: {
  baseline: readonly EvalReportTrial[];
  baselineRubric: ReadonlyMap<string, RubricObservation>;
  imageOff: readonly EvalReportTrial[];
  generationOn: readonly EvalReportTrial[];
}) {
  const eligible = generationPairKeys(input.baseline);
  const imageOffRubric = scoreRubricReceipts(input.imageOff);
  const generationOnRubric = scoreRubricReceipts(input.generationOn);
  const arm = (candidate: readonly EvalReportTrial[], rubric: ReadonlyMap<string, RubricObservation>, keys: ReadonlySet<string>) => {
    const rows = candidate.filter(row => keys.has(row.item.runKey));
    const summarize = (subset: readonly EvalReportTrial[]) => {
      const comparison = compareRubricScores(subset.map(row => row.item), input.baselineRubric, rubric, false)
        .find(row => row.cohort === 'heldout-fresh');
      if (!comparison) return null;
      const references = input.baseline.filter(row => subset.some(candidateRow => candidateRow.item.runKey === row.item.runKey));
      return {
        requests: comparison.planned,
        matchedDrafts: subset.filter(({ item }) => input.baselineRubric.get(item.runKey)?.delivered && rubric.get(item.runKey)?.delivered).length,
        allRequests: comparison.allRequests, bothDelivered: comparison.bothDelivered,
        baseline: armDiagnostics(references), candidate: armDiagnostics(subset),
      };
    };
    return {
      total: summarize(rows),
      families: [...new Set(rows.map(row => row.item.task.category))].sort()
        .map(family => ({ family, comparison: summarize(rows.filter(row => row.item.task.category === family)) })),
    };
  };
  const local = new Set(input.baseline.map(row => row.item.runKey).filter(key => !eligible.has(key)));
  const bothPaid = new Set(input.generationOn.filter(row => eligible.has(row.item.runKey) && (row.record?.paidImageCalls ?? 0) > 0)
    .map(row => row.item.runKey));
  return {
    eligible: eligible.size, reusedImageOff: local.size, bothPaid: bothPaid.size,
    imageOffAgainstPaid: arm(input.imageOff, imageOffRubric, eligible),
    neitherPaid: arm(input.imageOff, imageOffRubric, local),
    generationOnAgainstPaid: arm(input.generationOn, generationOnRubric, eligible),
    bothActuallyPaid: arm(input.generationOn, generationOnRubric, bothPaid),
  };
}
