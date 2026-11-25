import removalCases from './devMarkRemovalCases.json';
import { expect, it } from 'vitest';
import { groupEvalDispatch, planEvalQueueItems } from './evalPlan';
import { classifyTaskTier, devTierRegistry, parseTaskPassCounts, tieredCandidateItems } from './taskTiers';
import { FRAMING_ROUTE_TASKS, evalTaskSplit, isFramingRouteTask } from './taskSets';
import { planScoreStages, scoreRandom } from './sequentialScore';
import { loadEvalTaskSelection } from './tasks';
import { EVAL_TASK_SETS } from './types';

it('requires both judges to agree on an extreme tier', () => {
  expect(classifyTaskTier([5, 6])).toBe('canary');
  expect(classifyTaskTier([1, 0])).toBe('frontier');
  expect(classifyTaskTier([5, 3])).toBe('signal');
  expect(classifyTaskTier([0, 6])).toBe('signal');
  expect(classifyTaskTier([1, 2])).toBe('signal');
});

it('rejects incomplete, out-of-range, or stale tier registers', () => {
  expect(() => parseTaskPassCounts({ version: 1, tasks: {} }, ['T1'])).toThrow('every planned task');
  expect(() => parseTaskPassCounts({ version: 1, tasks: { T1: [5, 7] } }, ['T1'])).toThrow('out of six');
  expect(() => parseTaskPassCounts({ version: 1, tasks: { T1: [5, 5] } }, ['T2'])).toThrow('out of six');
});

it('screens signal and variable frontier tasks and repeats only variable non-canaries', async () => {
  const { tasks } = await loadEvalTaskSelection('scripts/engine-eval/tasks.json', EVAL_TASK_SETS, 'dev');
  const items = planEvalQueueItems(tasks, { repeats: 3, only: null, runTag: null, runTags: null, repeatOnly: null, repeatTag: 'r2' });
  const tiers = devTierRegistry(items);
  const counts = [...tiers.values()].map(classifyTaskTier);
  expect(counts.filter(tier => tier === 'canary')).toHaveLength(7);
  expect(counts.filter(tier => tier === 'frontier')).toHaveLength(20);
  expect(counts.filter(tier => tier === 'signal')).toHaveLength(15);
  const { screen, sequential } = tieredCandidateItems(items, tiers, ['T3-mailbox-text-02', 'T4-mailbox-text-04']);
  const repeats = (id: string) => sequential.filter(item => item.task.id === id).map(item => item.runTag);
  const screenIds = new Set(screen.map(item => item.task.id));
  expect(screen.every(item => item.runTag === 'r1')).toBe(true);
  expect(screenIds).not.toContain('T3-mailbox-text-02');
  expect(screenIds).toContain('T4-mailbox-text-04');
  expect(screenIds).toContain('T2-composite');
  expect(screenIds).not.toContain('T6-badge-55');
  expect(sequential.filter(item => item.task.id === 'T3-mailbox-text-02').map(item => item.runTag)).toEqual(['r1']);
  expect(repeats('T4-mailbox-text-04')).toEqual(['r1']);
  expect(repeats('T2-composite')).toEqual(['r1', 'r2', 'r3']);
  expect(repeats('T5-mailbox-text-39')).toEqual(['r1', 'r2', 'r3']);
  expect(sequential.some(item => item.task.id === 'T6-badge-55')).toBe(false);
  expect(screen.filter(item => item.task.id === 'E15-ten-photo-catalogue')).toHaveLength(10);
  expect(groupEvalDispatch(sequential).filter(group => group.setKey?.startsWith('E15')).map(group => group.photos.length)).toEqual([10, 10, 10]);
});

it('runs each registered framing case three times even when both main arms agree', async () => {
  const { tasks } = await loadEvalTaskSelection('scripts/engine-eval/tasks.json', EVAL_TASK_SETS, 'dev');
  const extension = FRAMING_ROUTE_TASKS.filter(task => evalTaskSplit(task) === 'dev');
  expect(extension).toHaveLength(6);
  expect(new Set(extension.flatMap(task => task.photoPaths)).size).toBe(6);
  const options = { repeats: 3, only: null, runTag: null, runTags: null, repeatOnly: null, repeatTag: 'r2' };
  const tiers = devTierRegistry(planEvalQueueItems(tasks, options));
  const staged = tieredCandidateItems(planEvalQueueItems([...tasks, ...extension], options), tiers, extension.map(task => task.id));
  const screen = planScoreStages(groupEvalDispatch(staged.screen), 'screen', scoreRandom(60984));
  const dispatched = screen.flatMap(stage => stage.groups.flatMap(group => group.photos));
  expect(dispatched.filter(item => isFramingRouteTask(item.task))).toHaveLength(18);
  expect(dispatched.filter(item => !isFramingRouteTask(item.task)).every(item => item.runTag === 'r1')).toBe(true);
  expect(staged.sequential.filter(item => isFramingRouteTask(item.task))).toHaveLength(18);
  const fresh = FRAMING_ROUTE_TASKS.filter(task => evalTaskSplit(task) === 'heldout');
  expect(fresh.map(task => task.prompt)).toEqual(extension.map(task => task.prompt));
  expect(fresh.every(task => task.photoPaths[0]!.startsWith('holdout-fixtures/'))).toBe(true);
});

it('runs three repeats for every registered mark case in the screen and sequential schedule', () => {
  const seed = FRAMING_ROUTE_TASKS.find(task => evalTaskSplit(task) === 'dev')!;
  const cases = removalCases.map(entry => ({ ...seed, id: entry.id, category: 'mark-removal' as const }));
  const options = { repeats: 3, only: null, runTag: null, runTags: null, repeatOnly: null, repeatTag: 'r2' };
  const items = planEvalQueueItems(cases, options);
  const planned = tieredCandidateItems(items, new Map(), cases.map(task => task.id));
  expect(planned.screen).toHaveLength(36);
  expect(planned.sequential).toHaveLength(36);
  const stages = planScoreStages(groupEvalDispatch(planned.screen), 'screen', scoreRandom(60984));
  const dispatched = stages.flatMap(stage => stage.groups.flatMap(group => group.photos));
  expect(dispatched.map(item => item.runKey).sort()).toEqual(planned.screen.map(item => item.runKey).sort());
  expect(planned.assumedCanaries).toEqual([]);
});
