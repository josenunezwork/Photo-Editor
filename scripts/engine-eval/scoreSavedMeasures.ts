import { lstat, realpath } from 'node:fs/promises';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { assertDevPath } from './calibrationData';
import removalCases from './devMarkRemovalCases.json';
import { computeOutsideChangeReport, readImageRgba, type RgbaImage } from './imageIo';
import { scoreEvalMeasures, type EvalMeasureResult } from './measures';
import { loadRemovalRouteTasks } from './removalTasks';
import { evalTaskSplit } from './taskSets';
import { loadEvalTasks, resolveEvalPhotoPath } from './tasks';
import type { EvalTaskDefinition } from './types';
import { isEntryModule } from '../lib/isEntryModule';

interface SavedMeasureRow {
  readonly taskId: string;
  readonly status: 'scored' | 'missing-result';
  readonly measures: readonly EvalMeasureResult[];
}

interface SavedMeasurePass {
  readonly pass: string;
  readonly root: string;
  readonly rows: readonly SavedMeasureRow[];
  readonly skipped: number;
}

function assertDevelopmentName(path: string): void {
  assertDevPath(path);
  if (/holdout|held[-_]?out/i.test(path) || /holdout|held[-_]?out/i.test(resolve(path))) {
    throw new Error('Saved measures require development paths.');
  }
}

async function devPath(path: string, kind: 'file' | 'directory', inside?: string): Promise<string> {
  assertDevelopmentName(path);
  const actual = await realpath(path);
  assertDevelopmentName(actual);
  if (inside !== undefined) {
    const child = relative(inside, actual);
    if (actual !== path || !child || isAbsolute(child) || child === '..' || child.startsWith(`..${sep}`)) {
      throw new Error('Expected an ordinary file inside the development archive.');
    }
  }
  const stat = await lstat(actual);
  if (kind === 'file' ? !stat.isFile() : !stat.isDirectory()) {
    throw new Error(`Expected a development ${kind} at ${path}.`);
  }
  return actual;
}

async function archiveImage(root: string, taskId: string, file: 'source.png' | 'result.png') {
  const path = join(root, 'runs', taskId, file);
  try {
    return await devPath(path, 'file', root);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    // A dangling link is an invalid archive entry even when its destination is absent.
    const entry = await lstat(path).catch((failure: NodeJS.ErrnoException) => {
      if (failure.code !== 'ENOENT') throw failure;
    });
    if (entry) throw new Error('Expected an ordinary file inside the development archive.');
    return null;
  }
}

function scorePair(task: EvalTaskDefinition, source: RgbaImage, result: RgbaImage): SavedMeasureRow {
  const outside = task.measures?.some(measure => measure.kind === 'outside')
    ? computeOutsideChangeReport(source, result, {
      approvedBoxes: task.approvedArea === 'engine-finds-it' ? null : task.approvedArea.boxes,
      evaluationTargetBoxes: task.evaluationTargetBoxes ?? null,
      engineMaskAlpha8: null,
    }) : null;
  return { taskId: task.id, status: 'scored', measures: scoreEvalMeasures(task, source, result, outside) };
}

export async function scoreSavedPass(path: string, tasks: readonly EvalTaskDefinition[]): Promise<SavedMeasurePass> {
  const root = await devPath(path, 'directory');
  const rows: SavedMeasureRow[] = [];
  for (const task of tasks) {
    const sourcePath = await archiveImage(root, task.id, 'source.png');
    if (!sourcePath) continue;
    const resultPath = await archiveImage(root, task.id, 'result.png');
    if (!resultPath) {
      rows.push({ taskId: task.id, status: 'missing-result', measures: [] });
      continue;
    }
    const source = await readImageRgba(sourcePath);
    rows.push(scorePair(task, source, await readImageRgba(resultPath)));
  }
  return { pass: basename(root), root, rows, skipped: tasks.length - rows.length };
}

const USAGE = 'Usage: scoreSavedMeasures.ts --tasks <file> [--archive <passDir>]... [--removal-dev <dir>] [--only <ids>] [--source-self] [--json]';

async function scoreSavedMeasures(args: string[]) {
  const { values } = parseArgs({ args, options: {
    tasks: { type: 'string' }, archive: { type: 'string', multiple: true },
    'removal-dev': { type: 'string' }, only: { type: 'string' }, 'source-self': { type: 'boolean' }, json: { type: 'boolean' },
  } });
  if (!values.tasks || (!values.archive?.length && !values['source-self'])) throw new Error(USAGE);
  for (const path of [values.tasks, ...(values.archive ?? []), values['removal-dev']]) {
    if (path !== undefined) assertDevelopmentName(path);
  }
  const tasksFile = await devPath(values.tasks, 'file');
  const { defaultPhotoRoot, tasks: fromFile } = await loadEvalTasks(tasksFile);
  assertDevelopmentName(defaultPhotoRoot);
  const removal = values['removal-dev'];
  const available = [...fromFile];
  if (removal) {
    const root = await devPath(removal, 'directory');
    for (const { id } of removalCases) {
      await devPath(join(root, id, 'marked.png'), 'file', root);
      await devPath(join(root, id, 'meta.json'), 'file', root);
    }
    available.push(...await loadRemovalRouteTasks(root));
  }
  const dev = available.filter(task => evalTaskSplit(task) === 'dev' && task.status === 'frontier');
  const tasks = values.only === undefined ? dev : [...new Set(values.only.split(',').map(value => {
    const id = value.trim().toLowerCase();
    const matches = dev.filter(task => task.id.toLowerCase() === id || task.id.toLowerCase().startsWith(`${id}-`));
    if (matches.length !== 1) throw new Error('Expected one development task for each --only entry.');
    return matches[0]!;
  }))];
  if (!tasks.length || new Set(tasks.map(task => task.id)).size !== tasks.length) {
    throw new Error('Expected a non-empty selection of unique development tasks.');
  }
  for (const task of tasks) {
    for (const path of [...task.photoPaths, ...(task.referencePhotoPaths ?? [])]) assertDevelopmentName(path);
  }

  const passes: SavedMeasurePass[] = [];
  for (const path of values.archive ?? []) passes.push(await scoreSavedPass(path, tasks));
  if (values['source-self']) {
    const rows: SavedMeasureRow[] = [];
    for (const task of tasks) {
      const path = resolveEvalPhotoPath(task.photoPaths[0]!, defaultPhotoRoot);
      const source = await readImageRgba(await devPath(path, 'file'));
      rows.push(scorePair(task, source, source));
    }
    passes.push({ pass: 'source-self', root: defaultPhotoRoot, rows, skipped: 0 });
  }
  if (values.json) {
    console.log(JSON.stringify({ tasksFile, passes }, null, 2));
    return;
  }
  for (const { pass, rows, skipped } of passes) {
    for (const row of rows) {
      const readings = row.measures.map(({ id, value, unit, score }) =>
        `${id}=${value === null ? 'unavailable' : `${value.toFixed(2)} ${unit}`} (${score.toFixed(3)})`);
      console.log([pass, row.taskId, row.status, ...readings].join(' | '));
    }
    const missing = rows.filter(row => row.status === 'missing-result').length;
    console.log(`${pass} | ${rows.length - missing} scored, ${missing} missing result, ${skipped} absent`);
  }
}

if (isEntryModule(import.meta.url)) {
  void scoreSavedMeasures(process.argv.slice(2)).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
