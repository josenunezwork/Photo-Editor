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
  'desktop/python/kernel.py', 'desktop/python/cg/seeing.py', 'desktop/python/lock.sb',
];
const hasModel = existsSync(join(homedir(), '.cache/gimpshop/models/isnet-general-use-1024-f32.tflite'));

it.runIf(canTestDesk(lacksDesk() ?? (hasModel ? null : 'The cut-out model is not on this Mac.')))('cuts out a sample photo for a cell, and works it out once', async () => {
  expect(DESK.filter((file) => !existsSync(file))).toEqual([]);
  const { stdout } = await promisify(execFile)('npx', ['vite-node', DESK[0]!], { timeout: 170_000 }), { again, cut } = JSON.parse(stdout) as Record<'cut' | 'again', { readonly why: string | null; readonly printed: string; readonly calls: readonly { readonly tool: string; readonly isKept: boolean }[] }>;
  expect([cut.why, again.why]).toEqual([null, null]);
  expect(cut.calls).toMatchObject([{ tool: 'cutout', isKept: false }]);
  // As large as the photo, float, from 0 to 1, and the mug is about a quarter of it.
  expect(cut.printed).toMatch(/^\[True, 'float32', 0\.0, 1\.0, 0\.2/u);
  expect(again.calls[0]).toMatchObject({ tool: 'cutout', isKept: true });
  expect(again.printed).toMatch(/^True\n/u);
});
