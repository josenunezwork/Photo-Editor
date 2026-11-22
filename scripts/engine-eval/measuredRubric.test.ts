import { expect, it } from 'vitest';
import { computeOutsideChangeReport } from './imageIo';
import { measuredRubricVerdicts } from './measuredRubric';
import type { EvalMeasureResult } from './measures';
import { loadEvalTaskSelection } from './tasks';
import { EVAL_TASK_SETS } from './types';

const tasks = () => loadEvalTaskSelection('scripts/engine-eval/tasks.json', EVAL_TASK_SETS, 'dev');

it('uses measured dimensions for the exact check and preserves compound or exception-based visual checks', async () => {
  const { tasks: definitions } = await tasks();
  const upscale = definitions.find(task => task.id === 'T10-upscale-02')!;
  const compound = definitions.find(task => task.id === 'E08-square-single-locker')!;
  const size: EvalMeasureResult = {
    id: 'size', kind: 'size', value: 0, score: 1, full: 0, zero: 1, unit: 'px error',
    details: { width: 1000, height: 1000, targetWidth: 1000, targetHeight: 1000 },
  };
  const wrongSize = { ...size, value: 1, score: 0 };
  expect(measuredRubricVerdicts(upscale, [size], null)).toMatchObject([{ id: 'target-dimensions', pass: true }]);
  expect(measuredRubricVerdicts(upscale, [wrongSize], null)).toEqual([]);
  expect(measuredRubricVerdicts(compound, [size], null)).toEqual([]);
  expect(measuredRubricVerdicts(compound, [wrongSize], null)).toMatchObject([{ id: 'check-1', pass: false }]);
});

it('requires exact protected RGB and matching alpha before substituting for visual preservation', async () => {
  const { tasks: definitions } = await tasks();
  const task = definitions.find(row => row.id === 'E01-blue-corner-logo')!;
  const source = { width: 320, height: 320, data: new Uint8Array(320 * 320 * 4).fill(255) };
  const result = { ...source, data: source.data.slice() };
  result.data[(295 * 320 + 240) * 4] = 15;
  const report = () => computeOutsideChangeReport(source, result, {
    approvedBoxes: null, evaluationTargetBoxes: task.evaluationTargetBoxes!, engineMaskAlpha8: null,
  });
  expect(measuredRubricVerdicts(task, undefined, report())).toEqual([]);
  const evidence = { source, result };
  expect(measuredRubricVerdicts(task, undefined, report(), evidence)).toMatchObject([{ id: 'check-3', pass: true }]);
  result.data[3] = 254;
  expect(measuredRubricVerdicts(task, undefined, report(), evidence)).toEqual([]);
  result.data[3] = 255;
  result.data[0] = 254;
  expect(measuredRubricVerdicts(task, undefined, report(), evidence)).toEqual([]);
});
