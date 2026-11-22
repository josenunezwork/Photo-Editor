import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { writePngRgba } from './imageIo';
import { summarizeEvalBatches, summarizeEvalSets } from './report';
import { parseCliArgs, planEvalQueueItems } from './run';
import { evalTaskSet, evalTaskSplit, isFreshHoldout } from './taskSets';
import { loadEvalTaskSelection, parseEvalTaskFile, verifyEvalTaskFixtures } from './tasks';

const path = resolve('scripts/engine-eval/tasks.json');

it('keeps the hard default and runs the selected development sets', async () => {
  const legacy = parseCliArgs(['--out', '/tmp/eval']);
  expect((await loadEvalTaskSelection(path, legacy.sets)).tasks).toHaveLength(13);
  const options = parseCliArgs(['--out', '/tmp/eval', '--set', 'everyday', '--set', 'ladder', '--set', 'followup', '--repeats', '2']);
  const selected = await loadEvalTaskSelection(path, options.sets);
  expect(selected.tasks.filter(task => evalTaskSet(task) === 'hard')).toHaveLength(0);
  expect(selected.tasks.filter(task => task.set === 'everyday')).toHaveLength(10);
  expect(selected.tasks.filter(task => task.set === 'ladder')).toHaveLength(6);
  expect(selected.tasks.filter(task => task.set === 'followup')).toHaveLength(2);
  const all = parseCliArgs(['--out', '/tmp/eval', '--set', 'all']);
  expect((await loadEvalTaskSelection(path, all.sets)).tasks).toHaveLength(31);
  expect(() => parseCliArgs(['--out', '/tmp/eval', '--set'])).toThrow('--set');
  expect(() => parseCliArgs(['--out', '/tmp/eval', '--set', 'moon'])).toThrow('--set');
  const planned = planEvalQueueItems(selected.tasks, options);
  expect(planned).toHaveLength(54);
  expect(new Set(planned.map(item => item.runKey)).size).toBe(54);
  const batch = planned.filter(item => item.task.category === 'catalogue');
  expect(batch).toHaveLength(20);
  expect(batch.slice(0, 10).map(item => item.photoIndex)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  expect(batch.at(-1)).toMatchObject({ runTag: 'r2', photoIndex: 9, runKey: 'E15-ten-photo-catalogue__r2__p10' });
  const rows = planned.map(item => ({ item, record: null }));
  expect(summarizeEvalSets(rows)).toMatchObject([
    { set: 'everyday', tasks: 10, planned: 38, recorded: 0 },
    { set: 'ladder', tasks: 6, planned: 12, outputs: 0 },
    { set: 'followup', tasks: 2, planned: 4, improved: 0 },
  ]);
  expect(summarizeEvalBatches(rows)).toMatchObject([
    { planned: 10, outputs: 0, layoutScore: null, consistent: false },
    { planned: 10, outputs: 0, layoutScore: null, consistent: false },
  ]);
});

it('selects 31 dev and 19 held-out tasks with ten distinct fresh source photos', async () => {
  const options = parseCliArgs(['--out', '/tmp/eval', '--split', 'all', '--repeats', '3']);
  const { tasks } = await loadEvalTaskSelection(path, options.sets, options.split);
  const development = tasks.filter(task => evalTaskSplit(task) === 'dev');
  const heldout = tasks.filter(task => evalTaskSplit(task) === 'heldout');
  const fresh = heldout.filter(isFreshHoldout);
  expect(development).toHaveLength(31);
  expect(development.filter(task => evalTaskSet(task) === 'hard')).toHaveLength(13);
  expect(heldout).toHaveLength(19);
  expect(fresh).toHaveLength(10);
  expect((await loadEvalTaskSelection(path, options.sets, 'heldout')).tasks).toEqual(heldout);
  const used = new Set(tasks.filter(task => !isFreshHoldout(task)).flatMap(task =>
    [...task.photoPaths, ...(task.referencePhotoPaths ?? [])].map(path => basename(path))));
  for (const task of fresh) {
    expect(task.photoPaths).toHaveLength(1);
    const file = basename(task.photoPaths[0]!);
    expect(used.has(file)).toBe(false);
    used.add(file);
  }
  const planned = planEvalQueueItems(tasks, options);
  expect(planned).toHaveLength(174);
  expect(planned.some(item => item.task.id === 'T9-upscale-01')).toBe(false);
  for (const family of ['glass', 'composite', 'framing', 'upscale']) {
    expect(planned.some(item => item.task.category === family)).toBe(true);
  }
});

it('records the broken fixture and permits an explicit diagnostic run', async () => {
  const { tasks, ...file } = await loadEvalTaskSelection(path, ['hard']);
  const task = tasks.find(task => task.id === 'T9-upscale-01')!;
  expect(task).toMatchObject({ status: 'quarantined', quarantineReason: expect.stringContaining('different framing') });
  expect(() => parseEvalTaskFile({ ...file, tasks: [{ ...task, quarantineReason: '' }] })).toThrow('written reason');
  const options = parseCliArgs(['--out', '/tmp/eval', '--only', task.id]);
  expect(planEvalQueueItems(tasks, options).map(item => item.task.id)).toEqual([task.id]);
});

it('rejects the wrong bytes for a saved near miss before worker dispatch', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'engine-eval-verify-'));
  try {
    const { tasks } = await loadEvalTaskSelection(path, ['followup']);
    const task = tasks[0]!;
    const raster = { width: 1, height: 1, data: Uint8Array.of(255, 255, 255, 255) };
    await writePngRgba(join(dir, 'saved.png'), raster);
    await expect(verifyEvalTaskFixtures([{
      ...task, followup: { ...task.followup!, resultPath: 'saved.png' },
    }], dir, dir)).rejects.toThrow('checksum mismatch');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
