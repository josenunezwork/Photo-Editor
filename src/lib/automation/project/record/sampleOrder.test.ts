import { describe, expect, it } from 'vitest';

import { sampleOf, sampleOrder, sampleSize } from './sampleOrder';

describe('sampleSize', () => {
  it('follows the worked examples', () => {
    expect(sampleSize(6)).toBe(6);
    expect(sampleSize(13)).toBe(8);
    expect(sampleSize(156)).toBe(13);
    expect(sampleSize(1000)).toBe(25);
    expect(sampleSize(0)).toBe(0);
    expect(sampleSize(-3)).toBe(0);
  });
});

describe('sampleOrder', () => {
  const ordinals = Array.from({ length: 40 }, (_, i) => i);
  it('gives the same order for the same input, and for shuffled input', async () => {
    const first = await sampleOrder('job-a', ordinals);
    expect(await sampleOrder('job-a', ordinals)).toEqual(first);
    expect(await sampleOrder('job-a', [...ordinals].reverse())).toEqual(first);
    expect([...first].sort((a, b) => a - b)).toEqual(ordinals);
  });

  it('reads nothing but the job id and the ordinals', () => {
    expect(sampleOrder.length).toBe(2);
    expect(sampleOf.length).toBe(2);
  });

  it('takes the first sampleSize of the order', async () => {
    expect(await sampleOf('job-a', ordinals)).toEqual((await sampleOrder('job-a', ordinals)).slice(0, 8));
  });

  it('picks every place in a run about equally often', async () => {
    const counts = new Array<number>(40).fill(0);
    for (let job = 0; job < 2000; job += 1) {
      const order = await sampleOrder(`job-${String(job).padStart(4, '0')}`, ordinals);
      for (const ordinal of order.slice(0, 5)) counts[ordinal]! += 1;
    }
    const expected = 250;
    const chiSquare = counts.reduce((sum, count) => sum + (count - expected) ** 2 / expected, 0);
    console.info(`sampleOrder fairness chi-square: ${chiSquare.toFixed(2)}`);
    expect(chiSquare).toBeLessThan(62.43);
  });
});
