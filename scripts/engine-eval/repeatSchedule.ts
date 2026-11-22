import type { EvalQueueItem } from './evalPlan';
import type { EvalReportTrial } from './report';
import { matchesScoreTrial } from './scoreArchive';
import { evalTaskPhotoCount, evalTaskSplit } from './taskSets';

const REPLAYED_PAIRS = [[
  '13fd42d179da3e4c5b531a95d40f069b8bdd9fbcde93a1ace6920fc8256cb237',
  'f67ee7c60e9d43ce37f5016d5f5e897ee386587c934f3fd9ff736d766056a4df',
]] as const;

export function evalAdaptiveScheduleValidated(main: string, noise: string): boolean {
  return REPLAYED_PAIRS.some(([a, b]) => main === a && noise === b);
}

function outcome({ item, record }: EvalReportTrial): string | null {
  if (!record || record.modelRefusal || record.error || !matchesScoreTrial({ item, record })) return null;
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
