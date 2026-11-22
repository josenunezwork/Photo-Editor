import { chmod, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import type { JudgeInput } from './judge';
import { createJudgeCache, judgeCacheIdentity } from './judgeCache';
import { loadEvalTaskSelection } from './tasks';
import { EVAL_TASK_SETS } from './types';

it('reuses exact evidence across instances, keeps splits private, and invalidates changes to evidence or judge', async () => {
  const { tasks } = await loadEvalTaskSelection('scripts/engine-eval/tasks.json', EVAL_TASK_SETS, 'dev');
  const source = { width: 1, height: 1, data: new Uint8Array([0, 0, 0, 255]) };
  const result = { ...source, data: new Uint8Array([255, 255, 255, 255]) };
  const input: JudgeInput = { task: tasks[0]!, runKey: 'first', source, result };
  const first = judgeCacheIdentity(input, 'Gemini-v1');
  expect(judgeCacheIdentity({ ...input, runKey: 'different-repeat' }, 'Gemini-v1').key).toBe(first.key);
  expect(judgeCacheIdentity({ ...input, source: result }, 'Gemini-v1').key).not.toBe(first.key);
  expect(judgeCacheIdentity({ ...input, result: source }, 'Gemini-v1').key).not.toBe(first.key);
  expect(judgeCacheIdentity({ ...input, original: source }, 'Gemini-v1').key).not.toBe(first.key);
  expect(judgeCacheIdentity({ ...input, task: { ...input.task, rubric: input.task.rubric.slice(1) } }, 'Gemini-v1').key).not.toBe(first.key);
  expect(judgeCacheIdentity(input, 'Sol-v1').key).not.toBe(first.key);

  const parent = await mkdtemp(join(tmpdir(), 'candidate-judge-cache-'));
  try {
    const root = join(parent, 'private');
    const parse = (value: unknown) => {
      if (typeof value !== 'string') throw new Error('invalid cache value');
      return value;
    };
    const dispatch = vi.fn(async () => 'pass');
    const cache = createJudgeCache(root, 'dev');
    const pair = await Promise.all([cache.get(first, parse, dispatch), cache.get(first, parse, dispatch)]);
    expect(pair.map(row => row.hit).sort()).toEqual([false, true]);
    expect(dispatch).toHaveBeenCalledOnce();
    expect(await createJudgeCache(root, 'dev').get(first, parse, dispatch)).toEqual({ value: 'pass', hit: true });
    expect((await createJudgeCache(root, 'heldout').get(first, parse, dispatch)).hit).toBe(false);
    expect(dispatch).toHaveBeenCalledTimes(2);

    const failed = judgeCacheIdentity(input, 'failed');
    const refusal = vi.fn(async () => { throw new Error('refused'); });
    await expect(cache.get(failed, parse, refusal)).rejects.toThrow('refused');
    expect((await cache.get(failed, parse, dispatch)).hit).toBe(false);

    await chmod(root, 0o755);
    await expect(createJudgeCache(root, 'heldout').get(first, parse, dispatch)).rejects.toThrow('private ordinary directory');
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});
