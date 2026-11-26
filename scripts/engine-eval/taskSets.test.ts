import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { writePngRgba } from './imageIo';
import { summarizeEvalBatches, summarizeEvalSets } from './report';
import { parseCliArgs, planEvalQueueItems } from './run';
import { evalTaskSet, evalTaskSplit, HOLDOUT_FIXTURE_PREFIX, isFreshHoldout, isRetiredHoldout } from './taskSets';
import { loadEvalTaskSelection, parseEvalTaskFile, resolveEvalPhotoPath, verifyEvalTaskFixtures } from './tasks';

const path = resolve('scripts/engine-eval/tasks.json');

it('keeps the hard default and runs the selected development sets', async () => {
  const legacy = parseCliArgs(['--out', '/tmp/eval']);
  expect((await loadEvalTaskSelection(path, legacy.sets)).tasks).toHaveLength(11);
  const options = parseCliArgs(['--out', '/tmp/eval', '--set', 'everyday', '--set', 'ladder', '--set', 'followup', '--repeats', '2']);
  const selected = await loadEvalTaskSelection(path, options.sets);
  expect(selected.tasks.filter(task => evalTaskSet(task) === 'hard')).toHaveLength(0);
  expect(selected.tasks.filter(task => task.set === 'everyday')).toHaveLength(23);
  expect(selected.tasks.filter(task => task.set === 'ladder')).toHaveLength(6);
  expect(selected.tasks.filter(task => task.set === 'followup')).toHaveLength(3);
  const all = parseCliArgs(['--out', '/tmp/eval', '--set', 'all']);
  expect((await loadEvalTaskSelection(path, all.sets)).tasks).toHaveLength(43);
  expect(() => parseCliArgs(['--out', '/tmp/eval', '--set'])).toThrow('--set');
  expect(() => parseCliArgs(['--out', '/tmp/eval', '--set', 'moon'])).toThrow('--set');
  const planned = planEvalQueueItems(selected.tasks, options);
  expect(planned).toHaveLength(82);
  expect(new Set(planned.map(item => item.runKey)).size).toBe(82);
  const batch = planned.filter(item => item.task.category === 'catalogue');
  expect(batch).toHaveLength(20);
  expect(batch.slice(0, 10).map(item => item.photoIndex)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  expect(batch.at(-1)).toMatchObject({ runTag: 'r2', photoIndex: 9, runKey: 'E15-ten-photo-catalogue__r2__p10' });
  const rows = planned.map(item => ({ item, record: null }));
  expect(summarizeEvalSets(rows)).toMatchObject([
    { set: 'everyday', tasks: 23, planned: 64, recorded: 0 },
    { set: 'ladder', tasks: 6, planned: 12, outputs: 0 },
    { set: 'followup', tasks: 3, planned: 6, improved: 0 },
  ]);
  expect(summarizeEvalBatches(rows)).toMatchObject([
    { planned: 10, outputs: 0, layoutScore: null, consistent: false },
    { planned: 10, outputs: 0, layoutScore: null, consistent: false },
  ]);
});

it('moves the 16 previous holdout tasks into a second development cohort', async () => {
  const options = parseCliArgs(['--out', '/tmp/eval', '--split', 'dev']);
  const { tasks } = await loadEvalTaskSelection(path, options.sets, options.split);
  const retired = tasks.filter(isRetiredHoldout);
  expect(retired).toHaveLength(16);
  expect(retired.filter(task => /^H[0-9]+$/.test(task.id))).toHaveLength(8);
  expect(tasks.filter(task => evalTaskSplit(task) === 'dev' && !isRetiredHoldout(task))).toHaveLength(27);
  expect(tasks.some(task => (task.category as string) === 'glass')).toBe(false);
});

it('selects the fresh fixtures only for held-out runs and resolves them inside the checkout', async () => {
  const options = parseCliArgs(['--out', '/tmp/eval/heldout', '--split', 'heldout', '--repeats', '3']);
  const { tasks, defaultPhotoRoot } = await loadEvalTaskSelection(path, options.sets, options.split);
  const development = (await loadEvalTaskSelection(path, options.sets)).tasks;
  const used = new Set(development.flatMap(task => [...task.photoPaths, ...(task.referencePhotoPaths ?? [])].map(file => basename(file))));
  expect(tasks).toHaveLength(19);
  const photoCounts: Record<string, number> = {};
  for (const task of tasks) {
    expect(isFreshHoldout(task)).toBe(true);
    expect(isRetiredHoldout(task)).toBe(false);
    expect(task.rubric.length).toBeGreaterThanOrEqual(3);
    expect(task.measures?.some(check => check.kind === 'size')).toBe(true);
    photoCounts[task.category] = (photoCounts[task.category] ?? 0) + task.photoPaths.length;
    for (const file of task.photoPaths) {
      expect(file.startsWith(HOLDOUT_FIXTURE_PREFIX)).toBe(true);
      const localPath = resolve('tests/fixtures/photos/smb', file);
      const fallbackPath = resolve(defaultPhotoRoot, file);
      expect(resolveEvalPhotoPath(file, defaultPhotoRoot)).toBe(
        !existsSync(localPath) && existsSync(fallbackPath) ? fallbackPath : localPath,
      );
      expect(used.has(basename(file))).toBe(false);
      used.add(basename(file));
    }
  }
  expect(photoCounts).toEqual({ catalogue: 8, straighten: 5, framing: 4, composite: 4, upscale: 4 });
  expect(planEvalQueueItems(tasks, options)).toHaveLength(75);
});

it('plans both development cohorts and the fresh holdout while skipping quarantine', async () => {
  const options = parseCliArgs(['--out', '/tmp/eval', '--split', 'all', '--repeats', '3']);
  const { tasks } = await loadEvalTaskSelection(path, options.sets, options.split);
  const planned = planEvalQueueItems(tasks, options);
  expect(planned).toHaveLength(228);
  expect(planned.filter(item => evalTaskSplit(item.task) === 'dev')).toHaveLength(153);
  expect(planned.filter(item => isRetiredHoldout(item.task))).toHaveLength(48);
  expect(planned.filter(item => isFreshHoldout(item.task))).toHaveLength(75);
  expect(planned.every(item => item.task.status === 'frontier')).toBe(true);
  expect(planned.some(item => (item.task.category as string) === 'glass')).toBe(false);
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

it('prefers worktree holdout fixtures when present and falls back to defaultPhotoRoot in fresh worktrees', async () => {
  const root = await mkdtemp(join(tmpdir(), 'engine-eval-photo-root-'));
  try {
    const worktreeRoot = join(root, 'worktree');
    const mainRoot = join(root, 'main');
    const fixture = `${HOLDOUT_FIXTURE_PREFIX}sample-1.jpg`;
    await mkdir(join(mainRoot, HOLDOUT_FIXTURE_PREFIX), { recursive: true });
    await writeFile(join(mainRoot, fixture), 'main-bytes');
    // Fresh worktree has no local holdout copy: fall back to defaultPhotoRoot.
    expect(resolveEvalPhotoPath(fixture, mainRoot, worktreeRoot)).toBe(resolve(mainRoot, fixture));
    // Worktree with its own private holdout copy takes precedence over defaultPhotoRoot.
    await mkdir(join(worktreeRoot, HOLDOUT_FIXTURE_PREFIX), { recursive: true });
    await writeFile(join(worktreeRoot, fixture), 'worktree-bytes');
    expect(resolveEvalPhotoPath(fixture, mainRoot, worktreeRoot)).toBe(resolve(worktreeRoot, fixture));
    // Missing in both roots returns the worktree path for consistent error reporting.
    const missing = `${HOLDOUT_FIXTURE_PREFIX}missing-1.jpg`;
    expect(resolveEvalPhotoPath(missing, mainRoot, worktreeRoot)).toBe(resolve(worktreeRoot, missing));
    // Non-holdout paths always resolve against defaultPhotoRoot.
    expect(resolveEvalPhotoPath('lockers/example.jpg', mainRoot, worktreeRoot)).toBe(resolve(mainRoot, 'lockers/example.jpg'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
