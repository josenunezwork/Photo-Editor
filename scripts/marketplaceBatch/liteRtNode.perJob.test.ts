import { afterEach, expect, it, vi } from 'vitest';
import { applyLiteRtThreadsForWorkers, liteRtNodeThreadsForWorkers } from './liteRtNode';

afterEach(() => vi.unstubAllEnvs());

it('splits the cores across the workers, capped at 8 and floored at 1', () => {
  expect([1, 2, 3, 4, 8, 18, 40].map(workers => liteRtNodeThreadsForWorkers(workers, {}, 18))).toEqual([8, 8, 6, 4, 2, 1, 1]);
  expect(liteRtNodeThreadsForWorkers(1, {}, 4)).toBe(4);
  expect(liteRtNodeThreadsForWorkers(0, {}, 2)).toBe(2);
});

it('never overrides a value the person set, including off and 0', () => {
  for (const value of ['off', '0', '3', 'many']) expect(liteRtNodeThreadsForWorkers(1, { GIMPSHOP_OBJECT_MODEL_THREADS: value }, 18)).toBeUndefined();
  const env: NodeJS.ProcessEnv = { GIMPSHOP_OBJECT_MODEL_THREADS: 'off' };
  applyLiteRtThreadsForWorkers(1, env, 18)();
  expect(env.GIMPSHOP_OBJECT_MODEL_THREADS).toBe('off');
});

it('sets the variable for forked workers and restores the earlier state', () => {
  const env: NodeJS.ProcessEnv = {};
  const restore = applyLiteRtThreadsForWorkers(2, env, 18);
  expect(env.GIMPSHOP_OBJECT_MODEL_THREADS).toBe('8');
  restore();
  expect('GIMPSHOP_OBJECT_MODEL_THREADS' in env).toBe(false);
  const blank: NodeJS.ProcessEnv = { GIMPSHOP_OBJECT_MODEL_THREADS: ' ' };
  applyLiteRtThreadsForWorkers(9, blank, 18)();
  expect(blank.GIMPSHOP_OBJECT_MODEL_THREADS).toBe(' ');
});
