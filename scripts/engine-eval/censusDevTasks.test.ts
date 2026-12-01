import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { expect, it } from 'vitest';
import { parseAbOptions } from './runInterleavedAb';
import { CENSUS_DEV_TASK_FILE } from './taskSets';
import { loadEvalTaskSelection } from './tasks';

it('registers the census draw separately from the original development manifest', async () => {
  const options = ['--arm', 'A=main', '--arm', 'B=HEAD', '--passes', '1', '--out', '.tmp/census',
    '--dry-run', '--saved', 'A1=/a', '--saved', 'B1=/b'];
  expect(parseAbOptions(options).values.tasks).toBeUndefined();
  expect(parseAbOptions([...options, '--census-dev']).values.tasks).toBe(CENSUS_DEV_TASK_FILE);
  expect(() => parseAbOptions([...options, '--census-dev', '--removal-dev', '/a'])).toThrow();
  const liveOptions = [...options.slice(0, 8), '--live', '--image', 'A=local-a', '--image', 'B=local-b',
    '--sam-python', '/python', '--sam-code-root', '/code', '--sam-checkpoint', '/checkpoint'];
  expect(() => parseAbOptions(liveOptions)).toThrow('Live requires DEV');
  expect(parseAbOptions([...liveOptions, '--census-dev']).budget).toBe(0);

  const { tasks } = await loadEvalTaskSelection(CENSUS_DEV_TASK_FILE, ['hard']);
  expect(tasks).toHaveLength(24);
  expect(tasks.filter(task => task.category === 'old-badge')).toHaveLength(14);
  expect(tasks.filter(task => task.prompt.includes('diagonal'))).toHaveLength(3);
  expect(tasks.filter(task => task.prompt.includes('engraving'))).toHaveLength(1);
  expect(tasks.filter(task => task.prompt.includes('ordering note'))).toHaveLength(1);
  expect(new Set(tasks.flatMap(task => task.photoPaths)).size).toBe(24);
  for (const task of tasks) {
    expect(task).toMatchObject({ split: 'dev', paidCallCap: 0, approvedArea: 'engine-finds-it' });
    const [file] = task.photoPaths;
    expect(file).toBe(basename(file!));
    expect(file).toMatch(/^[a-f0-9]{64}\.jpg$/);
    expect(file!.startsWith(task.id.slice(4))).toBe(true);
    expect(task.evaluationTargetBoxes).toHaveLength(1);
    expect(task.rubric).toHaveLength(3);
  }
  const original = JSON.parse(await readFile('scripts/engine-eval/tasks.json', 'utf8')) as { tasks: { id: string }[] };
  expect(original.tasks.some(task => task.id.startsWith('T3-'))).toBe(true);
});
