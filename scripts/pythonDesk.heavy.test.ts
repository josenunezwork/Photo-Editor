// The Python desk with the real cut-out model on a sample photo: the mask comes through the bridge, and the second time out of the store.
// It needs a Mac with desktop/python/setup.sh run and the cut-out model in its cache; elsewhere it is skipped and says so, or fails with PYDESK_REQUIRED=1.

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { expect, it } from 'vitest';

import { canTestDesk, lacksDesk } from '../desktop/scripts/pydesk/lockedPython';

/** A change of any of these chooses this test (`scripts/test-heavy.mjs`). */
const DESK = [
  'desktop/scripts/askHarness/pyDeskOnSample.ts', 'desktop/scripts/pydesk/pyDesk.ts', 'desktop/scripts/askHarness/pyDeskTools.ts', 'desktop/scripts/pydesk/deskStore.ts', 'desktop/scripts/pydesk/kernelProcess.ts', 'desktop/scripts/pydesk/frames.ts', 'desktop/scripts/pydesk/lockedPython.ts',
  'desktop/python/kernel.py', 'desktop/python/cg/seeing.py', 'desktop/python/cg/known_cuts.py', 'desktop/python/cg/edges.py', 'desktop/python/cg/laying.py', 'desktop/python/cg/selfcheck.py', 'desktop/python/lock.sb',
  'desktop/scripts/askHarness/pyDeskEdge.ts', 'desktop/scripts/askHarness/fineEdge/finerEdge.ts', 'desktop/scripts/askHarness/fineEdge/edgeHost.ts', 'desktop/python/cg/fine_edge.py', 'desktop/python/finer_edge.py',
];
const hasModel = existsSync(join(homedir(), '.cache/gimpshop/models/isnet-general-use-1024-f32.tflite'));

const canCut = canTestDesk(lacksDesk() ?? (hasModel ? null : 'The cut-out model is not on this Mac.'));

it.runIf(canCut)('cuts out a sample photo for a cell, and works it out once', async () => {
  expect(DESK.filter((file) => !existsSync(file))).toEqual([]);
  const { stdout } = await promisify(execFile)('npx', ['vite-node', DESK[0]!], { timeout: 170_000 }), { again, cut } = JSON.parse(stdout) as Record<'cut' | 'again', { readonly why: string | null; readonly printed: string; readonly calls: readonly { readonly tool: string; readonly isKept: boolean; readonly isPassing?: boolean }[] }>;
  expect([cut.why, again.why]).toEqual([null, null]);
  expect(cut.calls).toMatchObject([{ tool: 'cutout', isKept: false }, { tool: 'edge', isKept: false }]);
  const STAYED_OUT = 'cg\\.cutout: Its edge is that of the mask and may be finer another time: the networks that draw it stayed out, for (?:another large model is in memory on this Mac|this Mac has too little free memory now)\\.\\n';
  // As large as the photo, float, from 0 to 1, and the mug is about a quarter of it. Before it stand at most the smaller-model notice and then the stayed-out edge notice, in that order.
  expect(cut.printed).toMatch(/^(?:cg\.cutout: This Mac has only the smaller of the app’s two cut-out models\.[^\n]*\n)?(?:cg\.cutout: Its edge is that of the mask and may be finer another time: the networks that draw it stayed out, for (?:another large model is in memory on this Mac|this Mac has too little free memory now)\.\n)?\[True, 'float32', 0\.0, 1\.0, 0\.2/u);
  // An edge that stayed out is asked for again; if room opened between the two cells, the second cut has the finer edge and differs from the first.
  const wasPassing = cut.calls[1]!.isPassing === true, isStillPassing = again.calls[1]!.isPassing === true;
  expect(cut.printed.includes('the networks that draw it stayed out')).toBe(wasPassing);
  expect(again.calls.slice(0, 2)).toMatchObject([{ tool: 'cutout', isKept: true }, { tool: 'edge', isKept: !wasPassing }]);
  expect(again.printed).toMatch(new RegExp(`^${isStillPassing ? STAYED_OUT : ''}${wasPassing && !isStillPassing ? '(?:True|False)' : 'True'}\\n`, 'u'));
});

it.runIf(canCut)('takes the old ground out of the rim of sample photos on any new ground, and leaves the rest as it is', async () => {
  const { stdout } = await promisify(execFile)('npx', ['vite-node', 'desktop/scripts/askHarness/pyDeskRims.ts'], { timeout: 170_000 });
  const rims = stdout.trim().split('\n').map((line) => JSON.parse(line) as { readonly why?: string; readonly photo: string; readonly soft: boolean; readonly drawn: boolean; readonly before: readonly number[]; readonly after: readonly number[]; readonly after_soft: number | null; readonly inside: boolean; readonly mask_is_kept: boolean });
  expect(rims.map(({ photo, soft, why }) => [photo, soft, why])).toEqual([['sample-product-backpack.jpg', false, undefined], ['sample-product-mug.jpg', false, undefined], ['sample-photo-dog.jpg', true, undefined]]);
  for (const { after, after_soft: finer, before, drawn: isDrawn, inside, mask_is_kept: isKept, soft } of rims) {
    expect(before).toHaveLength(3);
    // On black, on white and on a loud color.
    before.forEach((was, n) => { expect(after[n]).toBeLessThan(was * 0.65); });
    expect([inside, isKept, finer !== null]).toEqual([true, true, soft]);
    // Where networks drew the edge hair by hair, .soft is the same cut-out.
    if (finer !== null && isDrawn) expect(finer).toBe(after[2]);
    else if (finer !== null) expect(finer).toBeLessThan(after[2]!);
  }
});
