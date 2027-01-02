// The Python desk with the real cut-out model on a sample photo: the mask comes through the bridge, and the second time out of the store.
// It needs a Mac with desktop/python/setup.sh run and the cut-out model in its cache; elsewhere it is skipped and says so, or fails with PYDESK_REQUIRED=1.

import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, expect, it } from 'vitest';

import { restModels } from '../desktop/scripts/askHarness/largeModels';
import { runOnSample } from '../desktop/scripts/askHarness/pyDeskOnSample';
import { runRims } from '../desktop/scripts/askHarness/pyDeskRims';
import { canTestDesk, lacksDesk } from '../desktop/scripts/pydesk/lockedPython';

/** A change of any of these chooses this test (`scripts/test-heavy.mjs`). */
const DESK = [
  'desktop/scripts/askHarness/pyDeskOnSample.ts', 'desktop/scripts/askHarness/pyDeskRims.ts', 'desktop/scripts/pydesk/pyDesk.ts', 'desktop/scripts/askHarness/pyDeskTools.ts', 'desktop/scripts/pydesk/deskStore.ts', 'desktop/scripts/pydesk/kernelProcess.ts', 'desktop/scripts/pydesk/frames.ts', 'desktop/scripts/pydesk/lockedPython.ts',
  'desktop/python/kernel.py', 'desktop/python/cg/seeing.py', 'desktop/python/cg/known_cuts.py', 'desktop/python/cg/edges.py', 'desktop/python/cg/laying.py', 'desktop/python/cg/selfcheck.py', 'desktop/python/lock.sb',
  'desktop/scripts/askHarness/pyDeskEdge.ts', 'desktop/scripts/askHarness/fineEdge/finerEdge.ts', 'desktop/scripts/askHarness/fineEdge/edgeHost.ts', 'desktop/python/cg/fine_edge.py', 'desktop/python/finer_edge.py',
];
const hasModel = existsSync(join(homedir(), '.cache/gimpshop/models/isnet-general-use-1024-f32.tflite'));

const canCut = canTestDesk(lacksDesk() ?? (hasModel ? null : 'The cut-out model is not on this Mac.'));
const sharedCuts = canCut ? mkdtempSync(join(tmpdir(), 'py-desk-heavy-cuts-')) : '';

afterAll(async () => { await restModels(); if (sharedCuts) rmSync(sharedCuts, { recursive: true, force: true }); });

it.runIf(canCut)('cuts out a sample photo for a cell, and works it out once', async () => {
  expect(DESK.filter((file) => !existsSync(file))).toEqual([]);
  const { again, cut, twelveMegapixelsMs } = await runOnSample({ check: true, cuts: sharedCuts });
  expect([cut.why, again.why, Array.isArray(twelveMegapixelsMs)]).toEqual([null, null, true]);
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
  const rims = await runRims({ check: true, cuts: sharedCuts });
  expect(rims.map(({ photo, soft, why }) => [photo, soft, why])).toEqual([['sample-product-backpack.jpg', false, undefined], ['sample-product-mug.jpg', false, undefined], ['sample-photo-dog.jpg', true, undefined]]);
  expect(Object.keys(rims.at(-1)?.seconds ?? {})).toEqual(['2', '12']);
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
