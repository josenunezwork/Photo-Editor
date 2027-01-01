import { describe, expect, it } from 'vitest';
import { LIMIT_MS, size, box, target, nothing, below, drawn } from './geminiImageService.hardMask.testkit';

describe('the mask sent for a photo too large for a soft-zone picture', () => {
  it.each([[0.06, 40, 10], [0.1, 40, 10], [0.4, 90, 10], [0.4, 30, 80]])('sends the older request rather than cut a shadow nobody measured: %f dark, %i px long, %i px rim', async (strength, length, soft) => {
    expect((await drawn([], nothing, target, below(strength, length, soft), false).shadowLeft()).asToday).toBe(true);
  }, LIMIT_MS);

  const wood = (x: number, y: number) => 20 * Math.sin(y / 37) + 10 * Math.sin(y / 3 + Math.sin(x / 41) * 2), boards = (x: number) => Math.floor(x / 60) % 2 ? 9 : -9;
  it.each([['wood', wood, 0.06], ['wood', wood, 0.08], ['boards', boards, 0.1]] as const)('does not cut an unmeasured shadow on $0, $2 dark', async (_name, relief, strength) => {
    expect(await drawn([], nothing, target, below(strength, 40, 10), false, size, relief).shadowLeft()).toMatchObject({ out: 0, asToday: true });
  }, LIMIT_MS);
  it.each([['wood', wood, 0.08], ['boards', boards, 0.1]] as const)('covers the same shadow when measured, or sends the older request, on %s', async (_name, relief, strength) => {
    expect(await drawn([], nothing, target, below(strength, 40, 10), true, size, relief).shadowLeft()).toMatchObject({ out: 0 });
  }, LIMIT_MS);
  it.each([[25, 0.1], [25, 0.12], [35, 0.1]])('keeps the older request for a faint shadow apart from the target, %i px below it, %f dark', async (gap, strength) => {
    const on = box(920, 1040 + gap, 1080, 1070 + gap);
    const { shadow, out, asToday } = await drawn([], nothing, target, (x, y) => on(x, y) ? strength : 0, false).shadowLeft();
    expect(shadow).toBe(4800);
    expect(asToday ? 0 : out).toBe(0);
  }, LIMIT_MS);
  it('keeps the older request for a 6 px cord the outline missed, 45 px long, inside the write area', async () => {
    const { out, asToday } = await drawn([], nothing, target, (x, y) => box(996, 1040, 1002, 1085)(x, y) ? 0.6 : 0, false).shadowLeft();
    expect(asToday ? 0 : out).toBe(0);
  }, LIMIT_MS);
});
