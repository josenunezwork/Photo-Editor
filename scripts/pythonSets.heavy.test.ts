// Sets and variants of the Python desk with the real cut-out model in its own processes: seven sample photos in one look, and 50 cards from a list.
// It needs a Mac with desktop/python/setup.sh run, the Mac app's packages (`npm --prefix desktop ci`) and the cut-out model in its cache; elsewhere it is skipped and says so, or fails with PYDESK_REQUIRED=1. In the gate missing packages are a failure.

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { expect, it } from 'vitest';

import { canTestBox } from '../desktop/scripts/askHarness/boxPort';
import { thisMac } from '../desktop/scripts/askHarness/fineEdge/edgeHost';
import { canTestDesk, lacksDesk } from '../desktop/scripts/pydesk/lockedPython';

/** A change of any of these chooses this test (`scripts/test-heavy.mjs`). */
const SETS = [
  'desktop/scripts/askHarness/pyDeskOneLook.ts', 'desktop/scripts/askHarness/pyDeskTools.ts', 'desktop/scripts/askHarness/pyDeskSets.ts', 'desktop/scripts/askHarness/pyDeskLayered.ts', 'desktop/scripts/askHarness/pyDeskBoxes.ts', 'desktop/scripts/askHarness/knowAside.ts',
  'desktop/python/cg/sets.py', 'desktop/python/cg/one_look.py', 'desktop/python/cg/layered.py', 'desktop/python/cg/variants.py',
  'desktop/scripts/askHarness/pyDeskEdge.ts', 'desktop/scripts/askHarness/fineEdge/finerEdge.ts', 'desktop/scripts/askHarness/fineEdge/edgeHost.ts', 'desktop/python/cg/fine_edge.py', 'desktop/python/finer_edge.py',
];
const hasModel = existsSync(join(homedir(), '.cache/gimpshop/models/isnet-general-use-1024-f32.tflite'));
interface Said {
  readonly look: { readonly photos: readonly { readonly photo: string; /** Who drew it, or why the networks did not. */ readonly edge: string; readonly fills: number; readonly foot: number; readonly ground: readonly number[] }[]; readonly left: readonly string[] };
  readonly cards: { readonly made: number; readonly files: number; readonly left: readonly (readonly [string, string])[] };
}

it.runIf(canTestDesk(lacksDesk() ?? (hasModel ? null : 'The cut-out model is not on this Mac.')) && canTestBox())('brings the seven samples to one look, and makes a card for each row that can be made', async () => {
  expect(SETS.filter((file) => !existsSync(file))).toEqual([]);
  const { stdout } = await promisify(execFile)('npx', ['vite-node', SETS[0]!], { timeout: 170_000 }), { cards, look } = JSON.parse(stdout) as Said;
  expect([look.photos.length, look.left]).toEqual([7, []]);
  const EDGE = /^drawn$|(?:^| )Its edge is that of the mask and may be finer another time: the networks that draw it stayed out, for (?:another large model is in memory on this Mac|this Mac has too little free memory now)\.(?: |$)/u;
  for (const { edge, fills, foot, ground } of look.photos) {
    if (thisMac.lacks() === null) expect(edge).toMatch(EDGE);
    expect(Math.abs(fills / 0.7 - 1)).toBeLessThan(0.02);
    expect(Math.abs(foot - 0.86 * 1200)).toBeLessThanOrEqual(2);
    expect(ground).toEqual([0x2f, 0x9e, 0x6e, 255]);
  }
  expect([cards.made, cards.files, cards.left.map(([name]) => name)]).toEqual([48, 96, ['A-17', 'A-34']]);
});
