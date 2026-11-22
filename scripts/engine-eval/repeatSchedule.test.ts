import { expect, it } from 'vitest';
import { planEvalQueueItems } from './evalPlan';
import { applyRepeatSchedule, auditRepeatSchedule, stableRepeatTasks } from './repeatSchedule';
import { scoreRubricReceipts } from './score';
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
        error: null, overallPass: false, model: 'fixture', summary: '',
        durationMs: 0, settledMicros: 0, inputTokens: null, outputTokens: null,
        checks: item.task.rubric.map((check, index) => ({
          id: check.id, reason: 'fixture vote',
          pass: index === (flip && item.task === noisy && item.photoIndex === 2 && item.runTag === 'r3' ? 1 : 0),
        })),
      },
    } as unknown as EvalTaskRunRecord,
  }));
  const stableIds = stableRepeatTasks(arm(false), arm(true));
  expect(stableIds).toEqual([stable.id]);
  const selected = applyRepeatSchedule(items, stableIds);
  expect(selected.filter(item => item.task === stable).map(item => item.runTag)).toEqual(['r1']);
  expect(selected.filter(item => item.task === noisy)).toHaveLength(noisy.photoPaths.length * 3);
  expect(applyRepeatSchedule(items.map(item => ({ ...item, task: { ...item.task, split: 'heldout' } })), stableIds)).toHaveLength(items.length);
  expect(stableRepeatTasks(arm(false), arm(true).filter(row => row.item.runKey !== `${stable.id}__r2`))).toEqual([]);

  const a = scoreRubricReceipts(arm(false));
  const b = scoreRubricReceipts(arm(true));
  expect(auditRepeatSchedule(items, selected, a, b)).toMatchObject({
    accepted: true, falseAccepts: 0, registeredDetectableDifference: 0, scheduledDetectableDifference: 0,
  });
  const inventedStability = applyRepeatSchedule(items, [stable.id, noisy.id]);
  const shifted = new Map(b);
  const noisyRepeat = items.find(item => item.task === noisy && item.runTag === 'r3')!;
  shifted.set(noisyRepeat.runKey, { ...shifted.get(noisyRepeat.runKey)!, rubric: 0.9 });
  expect(auditRepeatSchedule(items, inventedStability, a, shifted).accepted).toBe(false);
});
