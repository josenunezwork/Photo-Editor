import { readFile, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, normalize, sep } from 'node:path';
import { isRecord } from '@/lib/guards';
import { assertDevPath } from './calibrationData';
import type { EvalQueueItem } from './evalPlan';
import type { EvalReportTrial } from './report';
import { rubricReceiptDigest, scoreRefusalSummary, scoreRubricReceipts, summarizeCohortScores, type EvalScore } from './score';
import { evalTaskSplit } from './taskSets';
import type { EvalTaskRunRecord } from './types';

export function isCompleteScoreReceipt({ item, record }: EvalReportTrial): boolean {
  return Boolean(record && record.runKey === item.runKey && record.taskId === item.task.id
    && (record.modelRefusal || !record.resultFile || (!record.error && record.judge && !record.judge.error)));
}

export function matchesScoreTrial({ item, record }: EvalReportTrial): boolean {
  if (!record || !isCompleteScoreReceipt({ item, record }) || record.runTag !== item.runTag || record.dryRun !== false
    || record.prompt !== item.task.prompt || (record.batchMember !== undefined && record.batchMember !== item.photoIndex + 1)) return false;
  const followup = record.sourceFile ? item.task.followup : undefined;
  if (followup && record.followup?.firstResultSha256 !== followup.sha256) return false;
  const expected = normalize(followup?.resultPath ?? item.task.photoPaths[item.photoIndex]!);
  const observed = normalize(record.sourcePhoto);
  // Historical receipts used an absolute path in the scoring checkout. The fixture digest checks its bytes.
  return observed === expected || (!isAbsolute(expected) && isAbsolute(observed) && observed.endsWith(sep + expected));
}

export async function readScoreTrials(items: readonly EvalQueueItem[], root: (item: EvalQueueItem) => string, devOnly = false) {
  return Promise.all(items.map(async item => {
    const path = join(root(item), 'runs', `${item.runKey}.json`);
    const record = JSON.parse(await readFile(devOnly ? await resolveDevPath(path) : path, 'utf8')) as EvalTaskRunRecord;
    return { item, record };
  }));
}

async function resolveDevPath(path: string) {
  assertDevPath(path);
  const resolved = await realpath(path);
  assertDevPath(resolved);
  return resolved;
}

export async function readDevScoreArchive(scorePath: string, items: readonly EvalQueueItem[]) {
  if (!items.length || items.some(item => evalTaskSplit(item.task) !== 'dev')) {
    throw new Error('Development archive loading requires development trial keys.');
  }
  const scoreFile = await resolveDevPath(scorePath);
  const raw: unknown = JSON.parse(await readFile(scoreFile, 'utf8'));
  if (!isRecord(raw) || raw.version !== 2 || typeof raw.revision !== 'string' || !/^[a-f0-9]{40}$/.test(raw.revision)
    || typeof raw.protocol !== 'string' || typeof raw.cohortDigest !== 'string' || !/^[a-f0-9]{64}$/.test(raw.cohortDigest)
    || typeof raw.receiptDigest !== 'string' || !/^[a-f0-9]{64}$/.test(raw.receiptDigest) || !Array.isArray(raw.cohorts)
    || (raw.devCohortDigest !== undefined && (typeof raw.devCohortDigest !== 'string' || !/^[a-f0-9]{64}$/.test(raw.devCohortDigest)))) {
    throw new Error('Development baseline needs a complete score.json archive.');
  }
  const { revision, protocol, cohortDigest, receiptDigest, devCohortDigest, cohorts } = raw;
  const trials = await readScoreTrials(items, () => dirname(scoreFile), true);
  const rubric = scoreRubricReceipts(trials);
  const totals = summarizeCohortScores(items, rubric);
  const mismatch = trials.find(row => !matchesScoreTrial(row));
  if (mismatch) throw new Error(`Development baseline receipt ${mismatch.item.runKey} does not match its planned trial.`);
  const sameValue = (actual: unknown, expected: unknown) => typeof actual === 'number' && typeof expected === 'number'
    ? Math.abs(actual - expected) < 1e-12 : actual === expected;
  if (rubric.size !== items.length || scoreRefusalSummary(trials).invalid
    || (raw.devReceiptDigest !== undefined && rubricReceiptDigest(rubric) !== raw.devReceiptDigest)
    || totals.some(total => {
      const matches = cohorts.filter(row => isRecord(row) && row.cohort === total.cohort);
      return matches.length !== 1 || Object.entries(total).some(([field, value]) => !sameValue(matches[0]?.[field], value));
    })) throw new Error('Development baseline receipts are incomplete or differ from score.json.');
  return { scoreFile, revision, protocol, cohortDigest, receiptDigest, devCohortDigest, rubric, trials };
}

export function requireScoreBaselinePair(
  a: Awaited<ReturnType<typeof readDevScoreArchive>>, b: Awaited<ReturnType<typeof readDevScoreArchive>>,
  protocol: string, devCohortDigest?: string,
): void {
  if (a.revision !== b.revision || a.cohortDigest !== b.cohortDigest || a.receiptDigest === b.receiptDigest
    || (a.devCohortDigest !== undefined && b.devCohortDigest !== undefined && a.devCohortDigest !== b.devCohortDigest)
    || [a, b].some(arm => arm.protocol !== protocol
      || (devCohortDigest !== undefined && arm.devCohortDigest !== undefined && arm.devCohortDigest !== devCohortDigest))) {
    throw new Error('Sequential scoring requires two separate, protocol-matched main archives with matching fixtures and revision.');
  }
}

export async function readBaselineRubric(
  baselinePath: string, baseline: Pick<EvalScore, 'receiptDigest'>, items: readonly EvalQueueItem[], checkTrial = isCompleteScoreReceipt,
) {
  const dev = dirname(baselinePath);
  const rows = await readScoreTrials(items, item => evalTaskSplit(item.task) === 'dev' ? dev : join(dev, 'heldout'));
  const observations = scoreRubricReceipts(rows);
  if (!rows.every(checkTrial) || rubricReceiptDigest(observations) !== baseline.receiptDigest) {
    throw new Error('Baseline rubric receipts are incomplete or differ from score.json.');
  }
  return observations;
}
