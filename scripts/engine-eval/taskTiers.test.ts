import { expect, it } from 'vitest';
import { groupEvalDispatch, planEvalQueueItems } from './evalPlan';
import { classifyTaskTier, devTierRegistry, parseTaskPassCounts, tieredCandidateItems } from './taskTiers';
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

it('uses only the first signal repeat for screening, adding one frontier repeat for sequential scoring', async () => {
  const { tasks } = await loadEvalTaskSelection('scripts/engine-eval/tasks.json', EVAL_TASK_SETS, 'dev');
  const items = planEvalQueueItems(tasks, { repeats: 3, only: null, runTag: null, runTags: null, repeatOnly: null, repeatTag: 'r2' });
  const tiers = devTierRegistry(items);
  const counts = [...tiers.values()].map(classifyTaskTier);
  expect(counts.filter(tier => tier === 'canary')).toHaveLength(7);
  expect(counts.filter(tier => tier === 'frontier')).toHaveLength(26);
  expect(counts.filter(tier => tier === 'signal')).toHaveLength(16);
  const screen = tieredCandidateItems(items, tiers, 'screen');
  const sequential = tieredCandidateItems(items, tiers, 'sequential');
  expect(screen).toHaveLength(25);
  expect(sequential).toHaveLength(101);
  expect(sequential.filter(item => item.task.id === 'T1-glass').map(item => item.runTag)).toEqual(['r1']);
  expect(sequential.some(item => item.task.id === 'T6-badge-55')).toBe(false);
  expect(screen.filter(item => item.task.id === 'E15-ten-photo-catalogue')).toHaveLength(10);
  expect(groupEvalDispatch(sequential).filter(group => group.setKey?.startsWith('E15')).map(group => group.photos.length)).toEqual([10, 10, 10]);
});
