import { expect, it } from 'vitest';
import { runOrderedMethodBatch } from './methodBatch';

it('keeps workers busy behind a slow first photo while capping work ahead of delivery', async () => {
  let releaseFirst!: () => void;
  const first = new Promise<void>(resolve => { releaseFirst = resolve; });
  let releaseWindow!: () => void;
  const fullWindow = new Promise<void>(resolve => { releaseWindow = resolve; });
  const started: number[] = [];
  const delivered: number[] = [];
  const busy = new Set<number>();

  const run = runOrderedMethodBatch([0, 1, 2, 3, 4, 5], [0, 1], async (photo, slot) => {
    expect(busy.has(slot)).toBe(false);
    busy.add(slot);
    started.push(photo);
    if (photo === 0) await first;
    if (photo === 3) releaseWindow();
    busy.delete(slot);
    return photo;
  }, photo => { delivered.push(photo); });

  await fullWindow;
  expect(started).toEqual([0, 1, 2, 3]);
  expect(delivered).toEqual([]);
  releaseFirst();
  await run;
  expect(delivered).toEqual([0, 1, 2, 3, 4, 5]);
});
