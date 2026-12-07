import { describe, expect, it } from 'vitest';

import { createOrderedReadPool } from './orderedReadPool';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('createOrderedReadPool', () => {
  it('reads no further than one pool width past what the consumer released', async () => {
    const started: number[] = [];
    const pool = createOrderedReadPool(10, 3, async (index) => { started.push(index); return index; });

    await tick();
    expect(started).toEqual([0, 1, 2]);

    expect(await pool.take(0)).toEqual({ value: 0 });
    pool.release(1);
    await tick();
    expect(started).toEqual([0, 1, 2, 3]);

    expect(await pool.stop()).toEqual([1, 2, 3]);
  });

  it('hands results over in input order whatever order the reads finish in, with errors in place', async () => {
    const pool = createOrderedReadPool(6, 3, async (index) => {
      await new Promise((resolve) => setTimeout(resolve, (6 - index) * 2));
      if (index === 2) throw new Error('bad');
      return `r${index.toString()}`;
    });
    const taken: unknown[] = [];
    for (let index = 0; index < 6; index += 1) {
      taken.push(await pool.take(index));
      pool.release(index + 1);
    }

    expect(taken.map((result) => ('value' in (result as object) ? (result as { value: string }).value : 'error')))
      .toEqual(['r0', 'r1', 'error', 'r3', 'r4', 'r5']);
    expect(await pool.stop()).toEqual([]);
  });

  it('answers halted for an item no lane read before the pool stopped', async () => {
    let stop = false;
    const pool = createOrderedReadPool(5, 2, async (index) => index, () => stop);

    expect(await pool.take(0)).toEqual({ value: 0 });
    stop = true;
    pool.release(1);
    expect(await pool.take(1)).toEqual({ value: 1 });
    expect(await pool.take(2)).toEqual({ halted: true });
    expect(await pool.stop()).toEqual([]);
  });

  it('starts nothing for an empty list', async () => {
    const pool = createOrderedReadPool(0, 4, async () => { throw new Error('never read'); });
    expect(await pool.take(0)).toEqual({ halted: true });
    expect(await pool.stop()).toEqual([]);
  });
});
