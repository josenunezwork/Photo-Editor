import { isRecord } from '@/lib/guards';
import { createHash } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { CALIBRATION_MODELS, parseCalibrationChecks, type CalibrationCheck } from './calibrationJudge';
import { hasQualificationEvidence, hasSingleJudgeGeminiEvidence } from './candidateJudge';
import type { EvalQueueItem } from './evalPlan';
import { applyArchiveMeasurements } from './measuredRubric';
import type { EvalReportTrial } from './report';
import { rubricReceiptDigest, scoreRubricReceipts } from './score';
import { matchesScoreTrial, readDevScoreArchive, readRetiredGlassReceipts, readScoreTrialImages, readScoreTrials } from './scoreArchive';
import { resolvePrivateEvalFile } from './splitArtifacts';
import { evalTaskSplit } from './taskSets';
import { classifyTaskTier, type TaskPassCounts } from './taskTiers';

export const CANARY_CONFIRM_TAG = 'confirm';
type Arm = Awaited<ReturnType<typeof readDevScoreArchive>>;
type Verdict = 'pass' | 'fail' | 'incomplete';

async function readPrivateJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(await resolvePrivateEvalFile(path, 'Held-out baseline evidence'), 'utf8')) as unknown;
}

async function readHeldoutArm(arm: Arm, items: readonly EvalQueueItem[], geminiPath: string | null, singleJudgeGemini = false) {
  const root = await realpath(join(dirname(arm.scoreFile), 'heldout'));
  if (root !== join(dirname(arm.scoreFile), 'heldout') || ((await stat(root)).mode & 0o077) !== 0
    || await realpath(join(root, 'runs')) !== join(root, 'runs')) {
    throw new Error('Expected the private baseline directory next to score.json.');
  }
  const trials = await readScoreTrials(items, () => root);
  const sol = scoreRubricReceipts(trials);
  const retiredHeldout = arm.legacyGlassArchive ? await readRetiredGlassReceipts(root, 'heldout', false) : null;
  const fullRubric = new Map([
    ...arm.rubric,
    ...(arm.legacyGlassDevRubric ?? []),
    ...sol,
    ...(retiredHeldout?.rubric ?? []),
  ]);
  if (!trials.every(matchesScoreTrial) || rubricReceiptDigest(fullRubric) !== arm.receiptDigest) {
    throw new Error('Held-out baseline receipts are incomplete or differ from score.json.');
  }

  const gemini = new Set<string>();
  const geminiChecks = new Map<string, readonly CalibrationCheck[]>();
  if (geminiPath === null) {
    if (!trials.every(singleJudgeGemini ? hasSingleJudgeGeminiEvidence : hasQualificationEvidence)) {
      throw new Error(singleJudgeGemini
        ? 'Registered Neon main receipts need single-judge Gemini verdicts.'
        : 'Registered main receipts need both qualification judges.');
    }
    const solPass = new Set<string>();
    for (const { item, record } of trials) {
      const evidence = record.judge?.candidateEvidence;
      if (!record.resultFile || record.modelRefusal || !evidence) continue;
      const passes = (call: typeof evidence.sol) => evidence.measures.every(check => check.pass)
        && (call?.checks.every(check => check.label === 'pass') ?? true);
      if (!singleJudgeGemini && passes(evidence.sol)) solPass.add(item.runKey);
      if (passes(evidence.gemini)) gemini.add(item.runKey);
    }
    return { solPass, gemini, geminiChecks, trials, root, embeddedConsensus: true };
  }

  const keys = new Set(items.map(item => item.runKey));
  const votes = new Map<string, Record<string, unknown>>();
  const raw = await readFile(await resolvePrivateEvalFile(geminiPath, 'Held-out Gemini replay'), 'utf8');
  for (const line of raw.split('\n').filter(Boolean)) {
    const row: unknown = JSON.parse(line);
    if (!isRecord(row) || typeof row.key !== 'string') throw new Error('Invalid saved Gemini verdict.');
    if (keys.has(row.key)) votes.set(row.key, row);
  }
  for (const { item, record } of trials) {
    if (!record.resultFile) continue;
    const vote = votes.get(item.runKey);
    const base = `runs/${item.runKey}`;
    const files = [base + '/source.png', base + '/result.png', ...(item.task.followup ? [base + '/original.png'] : [])];
    if (record.sourceFile !== files[0] || record.resultFile !== files[1] || record.followup?.originalFile !== files[2]
      || !vote || vote.error !== null || !Array.isArray(vote.assets) || vote.assets.length !== files.length) {
      throw new Error('Held-out Gemini replay evidence is missing or mismatched.');
    }
    for (const [i, file] of files.entries()) {
      const path = join(root, file);
      if (await realpath(path) !== path || createHash('sha256').update(await readFile(path)).digest('hex') !== vote.assets[i]) {
        throw new Error('Held-out Gemini verdict does not match its saved images.');
      }
    }
    const checks = parseCalibrationChecks(JSON.stringify({ checks: vote.checks }), item.task.rubric.map(check => check.id));
    geminiChecks.set(item.runKey, checks);
    if ((!record.modelRefusal || record.modelRefusal.role === 'judge') && checks.every(check => check.label === 'pass')) {
      gemini.add(item.runKey);
    }
  }
  return { solPass: new Set([...sol].filter(([, observation]) => observation.pass).map(([key]) => key)), gemini, geminiChecks, trials, root, embeddedConsensus: false };
}

export async function readHeldoutTaskPassCounts(
  directory: string, items: readonly EvalQueueItem[], a: Arm, b: Arm,
): Promise<ReadonlyMap<string, TaskPassCounts>> {
  return (await readHeldoutBaselineEvidence(directory, items, a, b)).counts;
}

export async function readHeldoutBaselineEvidence(
  directory: string | null, items: readonly EvalQueueItem[], a: Arm, b: Arm,
) {
  if (!items.length || items.some(item => evalTaskSplit(item.task) !== 'heldout')) {
    throw new Error('Private tier registration requires the complete held-out trial keys.');
  }
  if (directory !== null) {
    const binding = await readPrivateJson(join(directory, 'gemini-transport.json'));
    if (!isRecord(binding) || binding.model !== CALIBRATION_MODELS['agy-cli'] || binding.votesPerOutput !== 1) {
      throw new Error('Held-out tier registration requires the saved Gemini replay binding.');
    }
  }
  const arms = await Promise.all([
    readHeldoutArm(a, items, directory === null ? null : join(directory, 'gemini-main-a.jsonl')),
    readHeldoutArm(b, items, directory === null ? null : join(directory, 'gemini-main-b.jsonl')),
  ] as const);
  const counts = new Map<string, TaskPassCounts>();
  const repeats = new Map<string, EvalQueueItem[]>();
  for (const item of items) {
    const key = `${item.task.id}__${item.runTag}`;
    const photos = repeats.get(key) ?? [];
    photos.push(item);
    repeats.set(key, photos);
  }
  for (const photos of repeats.values()) {
    const id = photos[0]!.task.id;
    const [sol, gemini] = counts.get(id) ?? [0, 0];
    counts.set(id, [
      sol + arms.filter(arm => photos.every(photo => arm.solPass.has(photo.runKey))).length,
      gemini + arms.filter(arm => photos.every(photo => arm.gemini.has(photo.runKey))).length,
    ]);
  }
  return { counts, main: arms[0], comparison: arms[1] };
}

export async function readEmbeddedHeldoutBaseline(arm: Arm, items: readonly EvalQueueItem[], singleJudgeGemini = false) {
  if (!items.length || items.some(item => evalTaskSplit(item.task) !== 'heldout')) {
    throw new Error('Private qualification requires the complete held-out trial keys.');
  }
  return readHeldoutArm(arm, items, null, singleJudgeGemini);
}

export async function scoreHeldoutBaselineConsensus(
  archive: Awaited<ReturnType<typeof readHeldoutArm>>, items: readonly EvalQueueItem[],
) {
  const keys = new Set(items.map(item => item.runKey));
  const trials = archive.trials.filter(row => keys.has(row.item.runKey));
  if (archive.embeddedConsensus) return scoreRubricReceipts(trials);
  const measured = await applyArchiveMeasurements(trials, row => readScoreTrialImages(archive.root, row, false));
  return scoreRubricReceipts(measured.rows.map(row => {
    const { record, item } = row;
    const judge = record?.judge;
    if (!record?.resultFile || record.modelRefusal || !judge || judge.error !== null) return row;
    const gemini = new Map(archive.geminiChecks.get(item.runKey)?.map(check => [check.id, check.label]));
    const deterministic = new Set(measured.measured.get(item.runKey)?.map(check => check.id));
    const checks = judge.checks.map(check => ({
      ...check, pass: check.pass && (deterministic.has(check.id) || gemini.get(check.id) === 'pass'),
    }));
    return { item, record: { ...record, judge: { ...judge, checks, overallPass: checks.every(check => check.pass) } } };
  }));
}

export function canaryTaskIds(counts: ReadonlyMap<string, TaskPassCounts>): ReadonlySet<string> {
  return new Set([...counts].filter(([, pair]) => classifyTaskTier(pair) === 'canary').map(([id]) => id));
}

export function canaryTrialVerdict(row: EvalReportTrial): Verdict {
  const { record } = row;
  if (!record || !matchesScoreTrial(row) || record.heldImageMicros > 0) return 'incomplete';
  if (record.modelRefusal) return 'incomplete';
  if (!record.resultFile) return 'fail';
  if (!hasQualificationEvidence(row) || record.judge?.candidateEvidence?.measures.length !== 0) return 'incomplete';
  return record.judge.overallPass ? 'pass' : 'fail';
}

export function summarizeCanaryAttempts(
  counts: ReadonlyMap<string, TaskPassCounts>, initial: readonly EvalReportTrial[], confirmation: readonly EvalReportTrial[],
) {
  const photosByTask = (rows: readonly EvalReportTrial[]) => {
    const grouped = new Map<string, Verdict[]>();
    for (const row of rows) {
      const id = row.item.task.id;
      const verdicts = grouped.get(id) ?? [];
      verdicts.push(canaryTrialVerdict(row));
      grouped.set(id, verdicts);
    }
    return grouped;
  };
  const first = photosByTask(initial);
  const second = photosByTask(confirmation);
  const verdict = (photos: readonly Verdict[]): Verdict => {
    if (photos.includes('incomplete')) return 'incomplete';
    return photos.includes('fail') ? 'fail' : 'pass';
  };
  return [...first].map(([taskId, photos]) => {
    const baseline = counts.get(taskId);
    if (!baseline || classifyTaskTier(baseline) !== 'canary') throw new Error('Expected a registered canary baseline.');
    const trial = verdict(photos);
    const rerun = second.get(taskId);
    const confirmed = trial === 'pass' ? null : rerun?.length === photos.length ? verdict(rerun) : 'incomplete';
    const outcome = trial === 'pass' ? 'pass'
      : confirmed === 'pass' ? 'cleared-on-confirmation'
      : trial === 'fail' && confirmed === 'fail' ? 'regression' : 'incomplete';
    const [sol, gemini] = baseline;
    return { taskId, baseline: { sol, gemini, repeats: 6 }, trial, confirmation: confirmed, outcome };
  });
}
