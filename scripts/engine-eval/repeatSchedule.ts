import { normalize } from 'node:path';
import { groupEvalDispatch, type EvalQueueItem } from './evalPlan';
import { wilson95 } from './labelPack';
import type { EvalReportTrial } from './report';
import type { RubricObservation } from './score';
import { matchesScoreTrial } from './scoreArchive';
import { evaluateDevLook, planScoreStages, poolScoreBaselines, scoreRandom } from './sequentialScore';
import { evalTaskPhotoCount, evalTaskSplit } from './taskSets';

export const REPEAT_REPLAY_DRAWS = 10_000;
export const REPEAT_REPLAY_SEED = 60984;

function outcome({ item, record }: EvalReportTrial): string | null {
  if (!record || record.modelRefusal || record.error || record.cappedReason || !matchesScoreTrial({ item, record })) return null;
  if (!record.resultFile) return JSON.stringify([record.finalPhase, record.terminalReason]);
  const votes = new Map(record.judge?.checks.map(check => [check.id, check.pass]));
  if (votes.size !== item.task.rubric.length || item.task.rubric.some(check => typeof votes.get(check.id) !== 'boolean')) return null;
  return JSON.stringify([record.finalPhase, record.judge?.overallPass, item.task.rubric.map(check => votes.get(check.id))]);
}

export function stableRepeatTasks(a: readonly EvalReportTrial[], b: readonly EvalReportTrial[]): readonly string[] {
  const right = new Map(b.map(row => [row.item.runKey, row]));
  const tasks = new Map<string, { readonly photoCount: number; readonly photos: Map<number, EvalReportTrial[]> }>();
  for (const row of a) {
    const { item } = row;
    const task = tasks.get(item.task.id) ?? { photoCount: evalTaskPhotoCount(item.task), photos: new Map<number, EvalReportTrial[]>() };
    const rows = task.photos.get(item.photoIndex) ?? [];
    rows.push(row);
    task.photos.set(item.photoIndex, rows);
    tasks.set(item.task.id, task);
  }
  return [...tasks].filter(([, task]) => task.photos.size === task.photoCount && [...task.photos.values()].every(rows => {
    if (rows.length !== 3 || !['r1', 'r2', 'r3'].every(tag => rows.some(row => row.item.runTag === tag))) return false;
    const expected = outcome(rows[0]!);
    return expected !== null && rows.every(row => {
      const paired = right.get(row.item.runKey);
      return paired && outcome(row) === expected && outcome(paired) === expected;
    });
  })).map(([id]) => id).sort();
}

export function applyRepeatSchedule(items: readonly EvalQueueItem[], stableTasks: readonly string[]): readonly EvalQueueItem[] {
  const stable = new Set(stableTasks);
  return items.filter(item => evalTaskSplit(item.task) !== 'dev' || item.runTag === 'r1' || !stable.has(item.task.id));
}

export function scoreReplayDraws(items: readonly EvalQueueItem[], seed: number) {
  const photoByKey = new Map(items.map(item => [item.runKey, normalize(item.task.photoPaths[item.photoIndex]!)]));
  const photos = [...new Set(photoByKey.values())];
  const random = scoreRandom(seed);
  return {
    photos: photos.length,
    next() {
      const signs = new Map(photos.map(photo => [photo, random() < 0.5 ? -1 : 1]));
      const orderSeed = Math.floor(random() * 2 ** 32);
      return { orderSeed, sign: (key: string) => signs.get(photoByKey.get(key)!)! };
    },
  };
}

export function auditRepeatSchedule(
  items: readonly EvalQueueItem[], selected: readonly EvalQueueItem[],
  a: ReadonlyMap<string, RubricObservation>, b: ReadonlyMap<string, RubricObservation>,
) {
  const registered = poolScoreBaselines(items, a, b);
  const scheduled = poolScoreBaselines(selected, a, b);
  const reference = { ...registered, observations: a };
  const detectableDifferenceChange = Math.abs(scheduled.detectableDifference - registered.detectableDifference);
  const withinTolerance = detectableDifferenceChange <= 0.1 * registered.detectableDifference;
  const draws = scoreReplayDraws(items, REPEAT_REPLAY_SEED);
  const groups = groupEvalDispatch(selected);
  let falseAccepts = 0;
  for (let i = 0; i < REPEAT_REPLAY_DRAWS; i++) {
    const { sign, orderSeed } = draws.next();
    const stages = planScoreStages(groups, 'sequential', scoreRandom(orderSeed));
    const stageItems: EvalQueueItem[] = [];
    const candidate = new Map<string, RubricObservation>();
    for (const stage of stages) {
      for (const item of stage.groups.flatMap(group => group.photos)) {
        const { runKey } = item;
        const before = a.get(runKey)!;
        const after = b.get(runKey)!;
        stageItems.push(item);
        candidate.set(runKey, { ...after, rubric: before.rubric + sign(runKey) * (after.rubric - before.rubric) });
      }
      if (!stage.look) continue;
      const { decision } = evaluateDevLook(stageItems, reference, candidate, stage.look);
      if (decision === 'efficacy') falseAccepts++;
      if (decision !== 'continue') break;
    }
  }
  const falseAcceptInterval = wilson95(falseAccepts, REPEAT_REPLAY_DRAWS)!;
  return {
    accepted: withinTolerance && falseAcceptInterval[1] <= 0.05,
    registeredDetectableDifference: registered.detectableDifference,
    scheduledDetectableDifference: scheduled.detectableDifference,
    falseAccepts, draws: REPEAT_REPLAY_DRAWS, seed: REPEAT_REPLAY_SEED, falseAcceptInterval,
  };
}
