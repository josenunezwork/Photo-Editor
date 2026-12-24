import { expect, it } from 'vitest';
import { RESTART_COOLDOWN_MS, RESTART_HOLD_MS, RESTART_QUIET_MS, createRestartHold, type OpenEngineWork } from './restartHold';

const NONE: OpenEngineWork = { requests: 0, tasks: 0, settlingTasks: 0, sets: 0, paidCalls: 0 };

it('any open work is a no, and a no closes nothing', () => {
  for (const kind of Object.keys(NONE) as Array<keyof OpenEngineWork>) {
    const hold = createRestartHold(() => ({ ...NONE, [kind]: 1 }), () => 1_000);
    expect(hold.take(), kind).toBe(false);
    expect(hold.held(), kind).toBe(false);
  }
});

it('waits out the gap between two requests of a batch', () => {
  let time = 1_000;
  const hold = createRestartHold(() => NONE, () => time);
  hold.used();
  time += RESTART_QUIET_MS - 1;
  expect(hold.take()).toBe(false);
  time += 1;
  expect(hold.take()).toBe(true);
});

it('[R2-a] asking again neither lengthens a hold nor starts the next one at once', () => {
  let time = 1_000;
  const hold = createRestartHold(() => NONE, () => time);
  expect(hold.take()).toBe(true);
  // A page asking every second: work is refused for one hold, then served for the whole cooldown.
  let refused = 0;
  for (const end = time + RESTART_COOLDOWN_MS; time < end; time += 1_000) {
    if (time > 1_000) expect(hold.take()).toBe(false);
    if (hold.held()) refused += 1_000;
  }
  expect(refused).toBe(RESTART_HOLD_MS);
  time += RESTART_HOLD_MS;
  expect(hold.take()).toBe(true);
});

it('refuses new work once it said yes, and serves again if no stop came', () => {
  let time = 1_000;
  const hold = createRestartHold(() => NONE, () => time);
  expect(hold.take()).toBe(true);
  expect(hold.held()).toBe(true);
  time += RESTART_HOLD_MS;
  expect(hold.held()).toBe(false);
});
