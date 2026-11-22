import { expect, it } from 'vitest';
import { planEvalQueueItems } from './evalPlan';
import { applyRepeatSchedule, stableRepeatTasks } from './repeatSchedule';
import { loadEvalTaskSelection } from './tasks';
import { EVAL_TASK_SETS, type EvalTaskRunRecord } from './types';

it('keeps one repeat only when both arms agree on every check and member in all six repeats', async () => {
  const { tasks } = await loadEvalTaskSelection('scripts/engine-eval/tasks.json', EVAL_TASK_SETS, 'dev');
  const stable = tasks.find(task => task.id === 'E01-blue-corner-logo')!;
  const noisy = tasks.find(task => task.id === 'E15-ten-photo-catalogue')!;
  const items = planEvalQueueItems([stable, noisy], {
    only: null, runTag: null, runTags: null, repeats: 3, repeatOnly: null, repeatTag: 'r2',
  });
  const arm = (flip: boolean) => items.map(item => ({
    item,
    record: {
      runKey: item.runKey, taskId: item.task.id, runTag: item.runTag, dryRun: false,
      prompt: item.task.prompt, sourcePhoto: item.task.photoPaths[item.photoIndex],
      finalPhase: 'ready', resultFile: 'result.png',
      judge: {
        error: null, overallPass: false,
        checks: item.task.rubric.map((check, index) => ({
          id: check.id, pass: index === (flip && item.task === noisy && item.photoIndex === 2 && item.runTag === 'r3' ? 1 : 0),
        })),
      },
    } as EvalTaskRunRecord,
  }));
  const stableIds = stableRepeatTasks(arm(false), arm(true));
  expect(stableIds).toEqual([stable.id]);
  const selected = applyRepeatSchedule(items, stableIds);
  expect(selected.filter(item => item.task === stable).map(item => item.runTag)).toEqual(['r1']);
  expect(selected.filter(item => item.task === noisy)).toHaveLength(noisy.photoPaths.length * 3);
  expect(applyRepeatSchedule(items.map(item => ({ ...item, task: { ...item.task, split: 'heldout' } })), stableIds)).toHaveLength(items.length);
  expect(stableRepeatTasks(arm(false), arm(true).filter(row => row.item.runKey !== `${stable.id}__r2`))).toEqual([]);
});
