import { readFile, realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, isAbsolute, join, normalize, sep } from 'node:path';
import { isRecord } from '@/lib/guards';
import { assertDevPath } from './calibrationData';
import type { EvalQueueItem } from './evalPlan';
import { readImageRgba } from './imageIo';
import type { EvalReportTrial } from './report';
import { rubricReceiptDigest, scoreRefusalSummary, scoreRubricReceipts, summarizeCohortScores, type EvalScore, type RubricObservation } from './score';
import { evalTaskSplit } from './taskSets';
import type { EvalTaskRunRecord } from './types';

export function isCompleteScoreReceipt({ item, record }: EvalReportTrial): boolean {
  return Boolean(record && record.runKey === item.runKey && record.taskId === item.task.id
    && (record.modelRefusal || !record.resultFile || (!record.error && record.judge && !record.judge.error)));
}

export function matchesEditedScoreTrial(row: EvalReportTrial): boolean {
  return matchesScoreTrialIdentity(row, false);
}

export function matchesScoreTrial(row: EvalReportTrial): boolean {
  return isCompleteScoreReceipt(row) && matchesScoreTrialIdentity(row, false);
}

export function matchesScoreTrialIdentity({ item, record }: EvalReportTrial, dryRun: boolean): boolean {
  if (!record || record.runKey !== item.runKey || record.taskId !== item.task.id
    || record.runTag !== item.runTag || record.dryRun !== dryRun
    || record.prompt !== item.task.prompt || (record.batchMember !== undefined && record.batchMember !== item.photoIndex + 1)) return false;
  const followup = record.sourceFile ? item.task.followup : undefined;
  if (followup && record.followup?.firstResultSha256 !== followup.sha256) return false;
  const expected = normalize(followup?.resultPath ?? item.task.photoPaths[item.photoIndex]!);
  const observed = normalize(record.sourcePhoto);
  // Historical receipts used an absolute path in the scoring checkout. The fixture digest checks its bytes.
  return observed === expected || (!isAbsolute(expected) && isAbsolute(observed) && observed.endsWith(sep + expected));
}

export function scoreDispatchDigest(trials: readonly EvalReportTrial[]): string {
  const keys = trials.map(({ item, record }) => [item.runKey, record?.startedAt, record?.finishedAt] as const);
  keys.sort((a, b) => a[0].localeCompare(b[0]));
  return createHash('sha256').update(JSON.stringify(keys)).digest('hex');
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

export async function readScoreTrialImages(root: string, { item, record }: EvalReportTrial, devOnly: boolean, includeOriginal = false) {
  const base = `runs/${item.runKey}`;
  if (record?.sourceFile !== `${base}/source.png` || record.resultFile !== `${base}/result.png`) {
    throw new Error('Saved score images do not match their trial receipt.');
  }
  const directory = devOnly ? await resolveDevPath(root) : await realpath(root);
  const load = async (file: string) => {
    const path = join(directory, file);
    const actual = devOnly ? await resolveDevPath(path) : await realpath(path);
    if (actual !== path) throw new Error('Expected an ordinary score image inside its report directory.');
    return readImageRgba(actual);
  };
  const originalFile = includeOriginal && item.task.followup ? record.followup?.originalFile : undefined;
  if (includeOriginal && item.task.followup && originalFile !== `${base}/original.png`) {
    throw new Error('Saved original image does not match its follow-up receipt.');
  }
  const [source, result, original] = await Promise.all([
    load(record.sourceFile), load(record.resultFile), originalFile ? load(originalFile) : undefined,
  ]);
  return { source, result, ...(original ? { original } : {}) };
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
  const { revision, protocol, cohortDigest, receiptDigest, devCohortDigest, devDispatchDigest, cohorts } = raw;
  const trials = await readScoreTrials(items, () => dirname(scoreFile), true);
  const rubric = scoreRubricReceipts(trials);
  const totals = summarizeCohortScores(items, rubric);
  const mismatch = trials.find(row => !matchesScoreTrial(row));
  if (mismatch) throw new Error(`Development baseline receipt ${mismatch.item.runKey} does not match its planned trial.`);
  const sameValue = (actual: unknown, expected: unknown) => typeof actual === 'number' && typeof expected === 'number'
    ? Math.abs(actual - expected) < 1e-12 : actual === expected;
  if (rubric.size !== items.length || scoreRefusalSummary(trials).invalid
    || (raw.devReceiptDigest !== undefined && rubricReceiptDigest(rubric) !== raw.devReceiptDigest)
    || (devDispatchDigest !== undefined && scoreDispatchDigest(trials) !== devDispatchDigest)
    || totals.some(total => {
      const matches = cohorts.filter(row => isRecord(row) && row.cohort === total.cohort);
      return matches.length !== 1 || Object.entries(total).some(([field, value]) => !sameValue(matches[0]?.[field], value));
    })) throw new Error('Development baseline receipts are incomplete or differ from score.json.');
  return { scoreFile, revision, protocol, cohortDigest, receiptDigest, devCohortDigest,
    ...(typeof devDispatchDigest === 'string' ? { devDispatchDigest } : {}), rubric, trials };
}

export function requireScoreBaselinePair(
  a: Awaited<ReturnType<typeof readDevScoreArchive>>, b: Awaited<ReturnType<typeof readDevScoreArchive>>,
  protocol: string, devCohortDigest?: string,
): void {
  const sameRun = a.devDispatchDigest && b.devDispatchDigest ? a.devDispatchDigest === b.devDispatchDigest : a.receiptDigest === b.receiptDigest;
  if (a.revision !== b.revision || a.cohortDigest !== b.cohortDigest || sameRun
    || (a.devCohortDigest !== undefined && b.devCohortDigest !== undefined && a.devCohortDigest !== b.devCohortDigest)
    || [a, b].some(arm => arm.protocol !== protocol
      || (devCohortDigest !== undefined && arm.devCohortDigest !== undefined && arm.devCohortDigest !== devCohortDigest))) {
    throw new Error('Sequential scoring requires two separate, protocol-matched main archives with matching fixtures and revision.');
  }
}

export async function readBaselineRubric(
  baselinePath: string, baseline: Pick<EvalScore, 'receiptDigest'>, items: readonly EvalQueueItem[], checkTrial = isCompleteScoreReceipt,
  rescore?: (rows: readonly EvalReportTrial[], root: (item: EvalQueueItem) => string) => Promise<ReadonlyMap<string, RubricObservation>>,
) {
  const dev = dirname(baselinePath);
  const root = (item: EvalQueueItem) => evalTaskSplit(item.task) === 'dev' ? dev : join(dev, 'heldout');
  const rows = await readScoreTrials(items, root);
  const observations = scoreRubricReceipts(rows);
  if (!rows.every(checkTrial) || rubricReceiptDigest(observations) !== baseline.receiptDigest) {
    throw new Error('Baseline rubric receipts are incomplete or differ from score.json.');
  }
  return rescore ? rescore(rows, root) : observations;
}
