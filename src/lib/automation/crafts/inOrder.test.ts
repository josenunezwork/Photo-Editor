import { describe, expect, it } from 'vitest';

import { inOrder, leaseNow, typicalPixels, workersFor, type Room } from './inOrder';

const GIB = 1024 ** 3, WIDE: Room = { byteLimit: 6 * GIB, hasRoom: () => true };
const rest = (): Promise<void> => new Promise((go) => { setTimeout(go, 1); });
const small = (): { working: number; result: number } => ({ working: 1000, result: 100 });
const upTo = (count: number): number[] => Array.from({ length: count }, (_, n) => n);

/** Number 4 finds no memory while anything runs beside it. */
function maker(): { readonly tries: number[]; readonly make: (n: number) => Promise<number> } {
  const tries: number[] = [];
  let beside = 0;
  return { tries, make: async (n) => {
    const others = beside;
    tries.push(n);
    beside += 1;
    await rest();
    beside -= 1;
    if (n === 4 && others > 0) throw new RangeError('Array buffer allocation failed');
    return n;
  } };
}

describe('inOrder', () => {
  it('makes the one that ran out of memory again, alone, and keeps all in order; side by side without it the batch is lost', async () => {
    const plain = maker(), { make, tries } = maker(), kept: number[] = [];
    await expect(Promise.all(upTo(10).map(plain.make))).rejects.toThrow(RangeError);
    await inOrder({ end: 10, workers: 3, room: WIDE, needs: small, make, keep: (_, made) => { kept.push(made); return true; }, failed: () => -1 });
    expect(kept).toEqual(upTo(10));
    expect(tries.filter((n) => n === 4)).toHaveLength(2);
    expect(tries).toHaveLength(11);
  });

  it('does not trust what was made while memory was short', async () => {
    let used = 0, poor = 0;
    const kept: string[] = [], room: Room = { byteLimit: 4 * GIB, hasRoom: (bytes) => used + bytes <= 4 * GIB };
    await inOrder({
      end: 4, workers: 2, room, needs: () => ({ working: GIB, result: 0 }), failed: () => 'failed', keep: (_, made) => { kept.push(made); return true; },
      make: async (n) => {
        // Number 2 takes far more than it said.
        const takes = n === 2 ? 3.75 * GIB : GIB;
        used += takes;
        await rest();
        const isPoor = used > 4 * GIB;
        used -= takes;
        if (isPoor) poor += 1;
        return isPoor ? 'poor' : 'good';
      },
    });
    expect(poor).toBeGreaterThan(0);
    expect(kept).toEqual(['good', 'good', 'good', 'good']);
  });

  it('makes healthy photos once, goes on where it was stopped, and is not narrowed by one large file', async () => {
    const tries: number[] = [], kept: number[] = [], make = async (n: number): Promise<number> => { tries.push(n); await rest(); return n; }, plan = { end: 6, workers: 2, room: WIDE, needs: small, make, failed: () => -1 };
    await inOrder({ ...plan, keep: () => true });
    expect(tries).toEqual(upTo(6));
    await inOrder({ ...plan, keep: (n, made) => { if (n === 3) return false; kept.push(made); return true; } });
    await inOrder({ ...plan, from: 3, keep: (_, made) => { kept.push(made); return true; } });
    expect(kept).toEqual(upTo(6));
    const sizes = [24e6, 48e6, 24e6, 24e6], of = (pixels: number): number => workersFor({ cores: 10, count: 500, byteLimit: 6 * GIB, pixels });
    expect([of(typicalPixels(sizes)), of(Math.max(...sizes))]).toEqual([4, 2]);
  });

  it('never repeats what was paid for, and the others go on', async () => {
    const { make, tries } = maker(), kept: number[] = [];
    await inOrder({ end: 6, workers: 3, room: WIDE, needs: small, make, mayRepeat: (n) => n !== 4, keep: (_, made) => { kept.push(made); return true; }, failed: () => -1 });
    expect(kept).toEqual([0, 1, 2, 3, -1, 5]);
    expect(tries).toHaveLength(6);
  });
});

describe('leaseNow', () => {
  it('gives the owner one minute after the clock was set back, and leaves a good lease alone', () => {
    const at = 1_800_000_000_000, lease = { owner: 'one', until: at + 30_000, seen: at }, back = at - 600_000, now = leaseNow(lease, back);
    expect(leaseNow(lease, at + 10_000)).toBe(lease);
    expect(leaseNow(lease, at + 30_001)).toBeNull();
    expect(now).toEqual({ owner: 'one', until: back + 60_000, seen: back });
    expect(leaseNow(now!, back + 59_000)).toBe(now);
    expect(leaseNow(now!, back + 60_001)).toBeNull();
  });
});
