/** The desk's lock has two holds: either of them alone still refuses everything, and with both gone, or one that lets something through, no program runs. */
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { describe, expect, it } from 'vitest';

import { canTestDesk, deskCode, deskEnv } from './lockedPython';
import { FORBIDDEN, FORBIDDEN_THINGS, isHeld, isShut, triedLock, type Hold } from './lockTried';

describe.runIf(canTestDesk()).concurrent('the lock of the desk', { timeout: 60_000 }, () => {
  it.each<Hold>(['both', 'outer alone', 'own alone'])('refuses all that is forbidden, held by %s', async (hold) => {
    const said = (await triedLock([hold])).get(hold)!;
    expect(said.printed.trim().split('\n').filter((line) => !line.startsWith('refused'))).toEqual([]);
    expect(isHeld(said), said.why).toBe(true);
  });

  it.each<Hold>(['neither', 'outer with a gap'])('opens for no program: %s', async (hold) => {
    const said = (await triedLock([hold])).get(hold)!;
    expect(said.printed).toBe('');
    expect(isShut(said), said.why).toBe(true);
  });

  it('tries only what goes through without a lock, so that a refusal says something', async () => {
    const at = mkdtempSync(join(tmpdir(), 'desk-open-')), cwd = join(at, 'request/work');
    try {
      mkdirSync(cwd, { recursive: true });
      const { stdout } = await promisify(execFile)(join(deskEnv(), 'bin/python'), ['-B', '-c', `import sys; sys.path.insert(0, ${JSON.stringify(deskCode())})\nimport cg, numpy as np\n${FORBIDDEN}`], { cwd });
      const said = stdout.trim().split('\n');
      expect(said.filter((line) => !line.startsWith('THROUGH'))).toEqual([]);
      expect(said).toHaveLength(FORBIDDEN_THINGS);
    } finally { rmSync(at, { recursive: true, force: true }); }
  });

  it('counts one thing that got through, or was not tried, as no lock', () => {
    const all = Array.from({ length: FORBIDDEN_THINGS }, (_, at) => `refused ${String(at)}`), said = { ok: true, why: '', ms: [1, 2] as const };
    expect(isHeld({ ...said, printed: all.join('\n') })).toBe(true);
    expect(isHeld({ ...said, printed: all.slice(1).join('\n') })).toBe(false);
    expect(isHeld({ ...said, printed: [...all, 'THROUGH the network'].join('\n') })).toBe(false);
  });
});
