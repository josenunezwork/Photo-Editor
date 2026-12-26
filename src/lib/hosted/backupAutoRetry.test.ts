import { describe, expect, it } from 'vitest';

import { backupRetryDelayMs, startBackupAutoRetry } from '@/lib/hosted/backupAutoRetry';

function harness(options: { online?: boolean; holdRetry?: boolean } = {}) {
  const timers: { run: () => void; ms: number }[] = [];
  const tried: string[] = [];
  const held: (() => void)[] = [];
  let stoppedIds = ['p1'];
  let online = options.online ?? true;
  let onOnline: (() => void) | null = null;
  const retry = startBackupAutoRetry({
    listStopped: () => stoppedIds,
    retry: (id) => {
      tried.push(id);
      return options.holdRetry ? new Promise<void>((resolve) => { held.push(resolve); }) : Promise.resolve();
    },
    isOnline: () => online,
    watchOnline: (listener) => { onOnline = listener; return () => { onOnline = null; }; },
    setTimer: (run, ms) => { const timer = { run, ms }; timers.push(timer); return timer; },
    clearTimer: (handle) => { timers.splice(timers.indexOf(handle as never), 1); },
  });
  const settle = async () => { for (let i = 0; i < 4; i += 1) await Promise.resolve(); };
  const fire = async () => { timers.shift()!.run(); await settle(); };
  return {
    retry, timers, tried, fire, settle,
    finishHeld: async () => { held.shift()!(); await settle(); },
    heal: () => { stoppedIds = []; },
    fail: () => { stoppedIds = ['p1']; },
    goOnline: async () => { online = true; onOnline?.(); await settle(); },
    hasListener: () => onOnline !== null,
  };
}

describe('startBackupAutoRetry', () => {
  it('waits longer after each failed try and never more than one timer', async () => {
    const h = harness();
    const pauses: number[] = [];
    for (let i = 0; i < 7; i += 1) {
      expect(h.timers).toHaveLength(1);
      pauses.push(h.timers[0]!.ms);
      h.retry.notifyChanged();
      expect(h.timers).toHaveLength(1);
      await h.fire();
    }
    expect(pauses).toEqual([0, 1, 2, 3, 4, 5, 6].map(backupRetryDelayMs));
    expect(pauses[6]).toBe(30 * 60_000);
    expect(h.tried).toHaveLength(7);
  });

  it('does not try while offline, tries when the network comes back, and stops once backed up', async () => {
    const h = harness({ online: false });
    expect(h.timers).toHaveLength(0);
    expect(h.tried).toEqual([]);

    await h.goOnline();
    expect(h.tried).toEqual(['p1']);
    expect(h.timers).toHaveLength(1);

    h.heal();
    await h.fire();
    expect(h.tried).toEqual(['p1']);
    expect(h.timers).toHaveLength(0);

    h.retry.stop();
    expect(h.hasListener()).toBe(false);
  });

  it('starts again from the shortest pause after a backup works, even with a long pause armed', async () => {
    const h = harness();
    for (let i = 0; i < 6; i += 1) await h.fire();
    expect(h.timers[0]!.ms).toBe(30 * 60_000);

    // Try Again worked: the store changes and the long pause goes.
    h.heal();
    h.retry.notifyChanged();
    expect(h.timers).toHaveLength(0);

    // The connection is lost again a minute later.
    h.fail();
    h.retry.notifyChanged();
    expect(h.timers.map((timer) => timer.ms)).toEqual([backupRetryDelayMs(0)]);
  });

  it('runs one more pass at once when the network returns during a try still waiting on the old request', async () => {
    const h = harness({ holdRetry: true });
    for (let i = 0; i < 4; i += 1) {
      h.timers.shift()!.run();
      await h.finishHeld();
    }
    h.timers.shift()!.run();
    await h.settle();
    expect(h.tried).toHaveLength(5);

    await h.goOnline();
    expect(h.tried).toHaveLength(5);

    await h.finishHeld();
    expect(h.tried).toHaveLength(6);
    await h.finishHeld();
    // The online event started the pauses again: the next wait is the second shortest, not 16 or 30 minutes.
    expect(h.timers.map((timer) => timer.ms)).toEqual([backupRetryDelayMs(1)]);
  });
});
