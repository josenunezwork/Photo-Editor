import { mkdir, readdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, isAbsolute, join, normalize, sep } from 'node:path';
import { isRecord } from '@/lib/guards';
import { assertDevPath } from './calibrationData';
import type { EvalQueueItem } from './evalPlan';
import { readImageRgba } from './imageIo';
import { isRemovalRouteTask } from './removalTasks';
import type { EvalReportTrial } from './report';
import {
  isLegacyGlassScore, matchesBaselineCohortDigest, matchesBaselineProtocol, projectLegacyCohortTotals,
  RETIRED_GLASS_DEV_TASK_IDS, RETIRED_GLASS_HELDOUT_TASK_IDS, rubricReceiptDigest, scoreRefusalSummary,
  scoreRubricReceipts, summarizeCohortScores, type EvalScore, type RubricObservation,
} from './score';
import { evalTaskSplit } from './taskSets';
import type { EvalTaskRunRecord, EvalTaskSplit } from './types';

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

type DispatchEntry = readonly [string, string | undefined, string | undefined];

export function scoreDispatchDigest(
  trials: readonly EvalReportTrial[], extraEntries: readonly DispatchEntry[] = [],
): string {
  const keys: DispatchEntry[] = [
    ...trials.map(({ item, record }): DispatchEntry => [item.runKey, record?.startedAt, record?.finishedAt]),
    ...extraEntries,
  ];
  keys.sort((a, b) => a[0].localeCompare(b[0]));
  return createHash('sha256').update(JSON.stringify(keys)).digest('hex');
}

function archivedGlassObservation(record: EvalTaskRunRecord): RubricObservation {
  const judge = record.resultFile && !record.modelRefusal && record.judge?.error === null ? record.judge : null;
  const checks = judge?.checks ?? [];
  return {
    rubric: checks.length ? checks.filter(check => check.pass).length / checks.length : 0,
    delivered: Boolean(record.resultFile),
    judged: judge !== null,
    pass: judge?.overallPass ?? false,
  };
}

/**
 * Reads archived retired-glass trial receipts solely to verify legacy `score.json` SHA-256 digests
 * before dropping those trials from every comparison and aggregate.
 */
export async function readRetiredGlassReceipts(
  root: string, split: EvalTaskSplit, devOnly: boolean,
): Promise<{ readonly rubric: ReadonlyMap<string, RubricObservation>; readonly dispatchEntries: readonly DispatchEntry[] }> {
  const runsDir = join(root, 'runs');
  const resolvedRuns = devOnly ? await resolveDevPath(runsDir) : await realpath(runsDir);
  const taskIds = split === 'dev' ? RETIRED_GLASS_DEV_TASK_IDS : RETIRED_GLASS_HELDOUT_TASK_IDS;
  const entries = (await readdir(resolvedRuns, { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.json'))
    .map(entry => entry.name)
    .sort();
  const rubric = new Map<string, RubricObservation>();
  const dispatchEntries: DispatchEntry[] = [];
  for (const name of entries) {
    const runKey = name.slice(0, -'.json'.length);
    const taskId = runKey.split('__')[0]!;
    if (!taskIds.has(taskId)) continue;
    const filePath = join(resolvedRuns, name);
    const resolvedFile = devOnly ? await resolveDevPath(filePath) : await realpath(filePath);
    const record = JSON.parse(await readFile(resolvedFile, 'utf8')) as EvalTaskRunRecord;
    const complete = Boolean(record && record.runKey === runKey && record.taskId === taskId
      && record.category === 'glass' && record.dryRun === false
      && (record.modelRefusal || !record.resultFile || (!record.error && record.judge && !record.judge.error)));
    if (!complete) {
      throw new Error(`Archived glass receipt ${runKey} is incomplete or mismatched.`);
    }
    rubric.set(runKey, archivedGlassObservation(record));
    dispatchEntries.push([runKey, record.startedAt, record.finishedAt]);
  }
  return { rubric, dispatchEntries };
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

async function readArchivedTrialSource(root: string, runKey: string) {
  const path = join(root, 'runs', runKey, 'source.png');
  if (await realpath(path) !== path) throw new Error('Expected an ordinary source image in the registered archive.');
  return path;
}

export async function recoverQualificationFollowups(scorePath: string, items: readonly EvalQueueItem[], destination: string) {
  const archiveRoot = dirname(await resolveDevPath(scorePath));
  for (const { task, runKey, runTag } of items) {
    if (runTag !== 'r1' || !task.followup) continue;
    const root = evalTaskSplit(task) === 'heldout' ? join(archiveRoot, 'heldout') : archiveRoot;
    if (root !== archiveRoot && (await realpath(root) !== root || ((await stat(root)).mode & 0o077) !== 0)) {
      throw new Error('Expected the private baseline directory next to score.json.');
    }
    const bytes = await readFile(await readArchivedTrialSource(root, runKey));
    if (createHash('sha256').update(bytes).digest('hex') !== task.followup.sha256) {
      throw new Error('Saved draft checksum mismatch in the registered archive.');
    }
    const target = join(destination, task.followup.resultPath);
    await mkdir(dirname(target), { recursive: true, mode: 0o700 });
    try {
      await writeFile(target, bytes, { flag: 'wx', mode: 0o600 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || await realpath(target) !== target
        || !(await readFile(target)).equals(bytes)) throw error;
    }
  }
}

async function matchesRelocatedRemovalFixture(row: EvalReportTrial, root: string): Promise<boolean> {
  const { item, record } = row;
  const expected = item.task.photoPaths[item.photoIndex]!;
  const suffix = join(item.task.id, 'marked.png');
  if (!record || !isRemovalRouteTask(item.task) || record.category !== 'mark-removal'
    || !isAbsolute(record.sourcePhoto) || !record.sourcePhoto.endsWith(sep + suffix)
    || !isAbsolute(expected) || !expected.endsWith(sep + suffix)
    || record.sourceFile !== `runs/${item.runKey}/source.png`
    || !matchesScoreTrial({ item, record: { ...record, sourcePhoto: expected } })) return false;
  const [current, archived] = await Promise.all([
    readImageRgba(await resolveDevPath(expected)), readImageRgba(await readArchivedTrialSource(root, item.runKey)),
  ]);
  return current.width === archived.width && current.height === archived.height
    && Buffer.from(current.data).equals(Buffer.from(archived.data));
}

export async function readDevScoreArchive(scorePath: string, items: readonly EvalQueueItem[], allowRelocatedRemovalFixtures = false) {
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
  const legacyGlassArchive = isLegacyGlassScore(raw);
  const trials = await readScoreTrials(items, () => dirname(scoreFile), true);
  const rubric = scoreRubricReceipts(trials);
  const totals = summarizeCohortScores(items, rubric);
  for (const row of trials) {
    if (matchesScoreTrial(row)) continue;
    if (allowRelocatedRemovalFixtures && legacyGlassArchive && await matchesRelocatedRemovalFixture(row, dirname(scoreFile))) continue;
    throw new Error(`Development baseline receipt ${row.item.runKey} does not match its planned trial.`);
  }
  const sameValue = (actual: unknown, expected: unknown) => typeof actual === 'number' && typeof expected === 'number'
    ? Math.abs(actual - expected) < 1e-12 : actual === expected;
  const retiredGlass = legacyGlassArchive ? await readRetiredGlassReceipts(dirname(scoreFile), 'dev', true) : null;
  const digestRubric = retiredGlass ? new Map([...rubric, ...retiredGlass.rubric]) : rubric;
  const expectedCohorts = legacyGlassArchive
    ? projectLegacyCohortTotals(cohorts, raw.families as readonly unknown[])
    : cohorts;
  if (!expectedCohorts || rubric.size !== items.length || scoreRefusalSummary(trials).invalid
    || (raw.devReceiptDigest !== undefined && rubricReceiptDigest(digestRubric) !== raw.devReceiptDigest)
    || (devDispatchDigest !== undefined && scoreDispatchDigest(trials, retiredGlass?.dispatchEntries) !== devDispatchDigest)
    || totals.some(total => {
      const matches = expectedCohorts.filter(row => isRecord(row) && row.cohort === total.cohort);
      return matches.length !== 1 || Object.entries(total).some(([field, value]) => !sameValue(matches[0]?.[field], value));
    })) throw new Error('Development baseline receipts are incomplete or differ from score.json.');
  return {
    scoreFile, revision, protocol, cohortDigest, receiptDigest, devCohortDigest,
    ...(typeof devDispatchDigest === 'string' ? { devDispatchDigest } : {}),
    ...(legacyGlassArchive ? { legacyGlassArchive: true as const, legacyGlassDevRubric: retiredGlass!.rubric } : {}),
    rubric, trials,
  };
}

export function requireScoreBaselinePair(
  a: Awaited<ReturnType<typeof readDevScoreArchive>>, b: Awaited<ReturnType<typeof readDevScoreArchive>>,
  protocol: string, devCohortDigest?: string,
): void {
  const sameRun = a.devDispatchDigest && b.devDispatchDigest ? a.devDispatchDigest === b.devDispatchDigest : a.receiptDigest === b.receiptDigest;
  if (a.revision !== b.revision || a.cohortDigest !== b.cohortDigest || a.protocol !== b.protocol || sameRun
    || (a.devCohortDigest !== undefined && b.devCohortDigest !== undefined && a.devCohortDigest !== b.devCohortDigest)
    || [a, b].some(arm => !matchesBaselineProtocol(arm.protocol, protocol, Boolean(arm.legacyGlassArchive))
      || (devCohortDigest !== undefined && arm.devCohortDigest !== undefined
        && !matchesBaselineCohortDigest(arm.devCohortDigest, devCohortDigest, Boolean(arm.legacyGlassArchive))))) {
    throw new Error('Sequential scoring requires two separate, protocol-matched main archives with matching fixtures and revision.');
  }
}

export async function readBaselineRubric(
  baselinePath: string,
  baseline: Pick<EvalScore, 'receiptDigest'> & { readonly legacyGlassArchive?: boolean },
  items: readonly EvalQueueItem[],
  checkTrial = isCompleteScoreReceipt,
  rescore?: (rows: readonly EvalReportTrial[], root: (item: EvalQueueItem) => string) => Promise<ReadonlyMap<string, RubricObservation>>,
) {
  const dev = dirname(baselinePath);
  const root = (item: EvalQueueItem) => evalTaskSplit(item.task) === 'dev' ? dev : join(dev, 'heldout');
  const rows = await readScoreTrials(items, root);
  const observations = scoreRubricReceipts(rows);
  let digestObservations: ReadonlyMap<string, RubricObservation> = observations;
  if (baseline.legacyGlassArchive) {
    const devGlass = await readRetiredGlassReceipts(dev, 'dev', false);
    const hasHeldout = items.some(item => evalTaskSplit(item.task) === 'heldout');
    const heldoutGlass = hasHeldout ? await readRetiredGlassReceipts(join(dev, 'heldout'), 'heldout', false) : null;
    digestObservations = new Map([...observations, ...devGlass.rubric, ...(heldoutGlass?.rubric ?? [])]);
  }
  if (!rows.every(checkTrial) || rubricReceiptDigest(digestObservations) !== baseline.receiptDigest) {
    throw new Error('Baseline rubric receipts are incomplete or differ from score.json.');
  }
  return rescore ? rescore(rows, root) : observations;
}
