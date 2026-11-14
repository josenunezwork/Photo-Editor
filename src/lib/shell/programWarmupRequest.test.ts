import { expect, it, vi } from 'vitest';
import { createAdjustmentNode } from '@/engine/ops/registry';
import { registerProgramWarmup, requestProgramWarmup } from './programWarmupRequest';

it('does nothing without a scheduler or while its context is unavailable', () => {
  const nodes = [createAdjustmentNode('emboss')];
  expect(requestProgramWarmup(nodes, 40, 30)).toBe(false);
  const enqueue = vi.fn();
  const release = registerProgramWarmup({ enqueue }, () => false);
  try {
    expect(requestProgramWarmup(nodes, 40, 30)).toBe(false);
    expect(enqueue).not.toHaveBeenCalled();
  } finally { release(); }
});

it('passes exact nodes and dimensions, and only the current owner can release the scheduler', () => {
  const nodes = [createAdjustmentNode('emboss')];
  const old = { enqueue: vi.fn() };
  const scheduler = { enqueue: vi.fn() };
  const releaseOld = registerProgramWarmup(old, () => true);
  const release = registerProgramWarmup(scheduler, () => true);
  releaseOld();
  expect(requestProgramWarmup(nodes, 40, 30)).toBe(true);
  expect(scheduler.enqueue).toHaveBeenCalledExactlyOnceWith(nodes, 40, 30);
  expect(old.enqueue).not.toHaveBeenCalled();
  release();
  expect(requestProgramWarmup(nodes, 40, 30)).toBe(false);
});
