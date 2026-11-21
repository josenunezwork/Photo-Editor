import { describe, expect, it } from 'vitest';
import { acquireGeneralImageActiveItemSlot } from './generalImageActiveItemSlots';

describe('browser shared finite-item slots', () => {
  it('holds four across callers, removes cancelled waiters and releases once', async () => {
    const first = (await acquireGeneralImageActiveItemSlot(new AbortController().signal))!;
    const second = (await acquireGeneralImageActiveItemSlot(new AbortController().signal))!;
    const third = (await acquireGeneralImageActiveItemSlot(new AbortController().signal))!;
    const fourth = (await acquireGeneralImageActiveItemSlot(new AbortController().signal))!;
    const cancelled = new AbortController();
    const cancelledSlot = acquireGeneralImageActiveItemSlot(cancelled.signal); cancelled.abort();
    expect(await cancelledSlot).toBeNull();
    let admitted = false;
    const next = acquireGeneralImageActiveItemSlot(new AbortController().signal).then(release => { admitted = true; return release; });
    await Promise.resolve(); expect(admitted).toBe(false);
    first(); first();
    const fifth = (await next)!;
    expect(admitted).toBe(true);
    second(); third(); fourth(); fifth();
  });
});
