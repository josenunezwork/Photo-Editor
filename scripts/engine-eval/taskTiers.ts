import { isRecord } from '@/lib/guards';
import devTaskPasses from './devTaskPasses.json';
import type { EvalQueueItem } from './evalPlan';
import { isRemovalRouteTask } from './removalTasks';
import { applyRepeatSchedule } from './repeatSchedule';
import type { EvalTaskDefinition } from './types';
import { evalTaskSplit, isFramingRouteTask } from './taskSets';

export type TaskPassCounts = readonly [sol: number, gemini: number];
export type TaskTier = 'canary' | 'signal' | 'frontier';
export const DEV_TIER_BASELINE_REVISION = devTaskPasses.baselineRevision;
export const isSupplementalScoreTask = (task: EvalTaskDefinition): boolean => isFramingRouteTask(task) || isRemovalRouteTask(task);

export const ASSUMED_CANARY_EVIDENCE = 'assumed — weekly check';
export interface AssumedCanaryScore {
  readonly taskId: string;
  readonly evidence: typeof ASSUMED_CANARY_EVIDENCE;
  readonly difference: 0;
}

export function classifyTaskTier([sol, gemini]: TaskPassCounts): TaskTier {
  if (Math.min(sol, gemini) >= 5) return 'canary';
  if (Math.max(sol, gemini) <= 1) return 'frontier';
  return 'signal';
}

export function parseTaskPassCounts(raw: unknown, taskIds: readonly string[]): ReadonlyMap<string, TaskPassCounts> {
  const counts = new Map<string, TaskPassCounts>();
  if (!isRecord(raw) || raw.version !== 1 || !isRecord(raw.tasks)
    || Object.keys(raw.tasks).length !== new Set(taskIds).size) {
    throw new Error('The tier register must cover every planned task.');
  }
  for (const id of new Set(taskIds)) {
    const pair: unknown = raw.tasks[id];
    const valid = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 6;
    if (!Array.isArray(pair) || pair.length !== 2 || !valid(pair[0]) || !valid(pair[1])) {
      throw new Error(`The tier register needs two pass counts out of six for ${id}.`);
    }
    counts.set(id, [pair[0], pair[1]]);
  }
  return counts;
}

export function devTierRegistry(items: readonly EvalQueueItem[]): ReadonlyMap<string, TaskPassCounts> {
  if (items.some(item => evalTaskSplit(item.task) !== 'dev')) throw new Error('The development tier register requires dev tasks.');
  return parseTaskPassCounts(devTaskPasses, items.map(item => item.task.id));
}

export function tieredCandidateItems(
  items: readonly EvalQueueItem[], counts: ReadonlyMap<string, TaskPassCounts>, stableTasks: readonly string[],
) {
  const stable = new Set(stableTasks);
  const supplemental = ({ task }: EvalQueueItem) => isSupplementalScoreTask(task);
  const canaries = new Set<string>();
  const eligible = items.flatMap(item => {
    if (supplemental(item)) return [{ item, tier: 'signal' as const }];
    const pair = counts.get(item.task.id);
    if (!pair) throw new Error(`Missing tier for ${item.task.id}.`);
    const tier = classifyTaskTier(pair);
    if (tier !== 'canary') return [{ item, tier }];
    canaries.add(item.task.id);
    return [];
  });
  const assumedCanaries: readonly AssumedCanaryScore[] = [...canaries].map(taskId => ({
    taskId, evidence: ASSUMED_CANARY_EVIDENCE, difference: 0,
  }));
  return {
    assumedCanaries,
    screen: eligible.filter(({ item, tier }) => supplemental(item)
      || item.runTag === 'r1' && (tier === 'signal' || !stable.has(item.task.id)))
      .map(({ item }) => item),
    sequential: applyRepeatSchedule(eligible.map(({ item }) => item), stableTasks.filter(id =>
      !items.some(item => item.task.id === id && supplemental(item)))),
  };
}
