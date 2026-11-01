import { describe, expect, it } from 'vitest';
import { acquireGeneralImageActiveItemSlot } from './generalImageActiveItemSlots';

describe('browser shared finite-item slots', () => {
  it('holds two across callers, removes cancelled waiters and releases once', async () => {
    const first = (await acquireGeneralImageActiveItemSlot(new AbortController().signal))!;
    const second = (await acquireGeneralImageActiveItemSlot(new AbortController().signal))!;
    const cancelled = new AbortController();
    const third = acquireGeneralImageActiveItemSlot(cancelled.signal); cancelled.abort();
    expect(await third).toBeNull();
    let admitted = false;
    const next = acquireGeneralImageActiveItemSlot(new AbortController().signal).then(release => { admitted = true; return release; });
    await Promise.resolve(); expect(admitted).toBe(false);
    first(); first();
    const fourth = (await next)!;
    expect(admitted).toBe(true);
    second(); fourth();
  });
});
