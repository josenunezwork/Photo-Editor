/** The desk's lock has two holds: either of them alone still refuses everything, and with both gone no program runs. */
import { describe, expect, it } from 'vitest';

import { canTestDesk } from './lockedPython';
import { FORBIDDEN_THINGS, isHeld, isShut, triedLock, type Hold } from './lockTried';

describe.runIf(canTestDesk()).concurrent('the lock of the desk', { timeout: 60_000 }, () => {
  it.each<Hold>(['both', 'outer alone', 'own alone'])('refuses all that is forbidden, held by %s', async (hold) => {
    const said = (await triedLock([hold])).get(hold)!;
    expect(said.printed.trim().split('\n').filter((line) => !line.startsWith('refused'))).toEqual([]);
    expect(isHeld(said), said.why).toBe(true);
  });

  it('opens for no program where neither holds', async () => {
    const said = (await triedLock(['neither'])).get('neither')!;
    expect(said.printed).toBe('');
    expect(isShut(said), said.why).toBe(true);
  });

  it('counts one thing that got through, or was not tried, as no lock', () => {
    const all = Array.from({ length: FORBIDDEN_THINGS }, (_, at) => `refused ${String(at)}`), said = { ok: true, why: '', ms: [1, 2] as const };
    expect(isHeld({ ...said, printed: all.join('\n') })).toBe(true);
    expect(isHeld({ ...said, printed: all.slice(1).join('\n') })).toBe(false);
    expect(isHeld({ ...said, printed: [...all, 'THROUGH the network'].join('\n') })).toBe(false);
  });
});
