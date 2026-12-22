import { describe, expect, it, vi } from 'vitest';
import { createGeneralImageDeliveryQueue } from './generalImageDeliveryQueue';

describe('serial checked delivery queue', () => {
  it('allows both simultaneous ready results to publish in sequence', async () => {
    const queue = createGeneralImageDeliveryQueue();
    let finish!: () => void; let active = 0; let peak = 0;
    const first = queue(async () => { active += 1; peak = Math.max(peak, active); await new Promise<void>(resolve => { finish = resolve; }); active -= 1; return true; }, () => true);
    const second = queue(async () => { active += 1; peak = Math.max(peak, active); active -= 1; return true; }, () => true);
    await Promise.resolve(); finish();
    expect(await first).toBe(true); expect(await second).toBe(true); expect(peak).toBe(1);
  });
  it('serializes simultaneous completions and rechecks a queued Stop before writing', async () => {
    const queue = createGeneralImageDeliveryQueue();
    let finish!: () => void; let current = true;
    const firstWork = vi.fn(async () => { await new Promise<void>(resolve => { finish = resolve; }); return true; });
    const secondWork = vi.fn(async () => true);
    const first = queue(firstWork, () => current);
    const second = queue(secondWork, () => current);
    await Promise.resolve();
    expect(firstWork).toHaveBeenCalledOnce();
    expect(secondWork).not.toHaveBeenCalled();
    current = false; finish();
    expect(await first).toBe(false);
    expect(await second).toBe(false);
    expect(secondWork).not.toHaveBeenCalled();
  });
});
