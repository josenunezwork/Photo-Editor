// Every attack on the Mac app's program box in the real Electron: nightly, and before a landing that touches the box.
// It needs a Mac with the Mac app's packages (`npm --prefix desktop ci`); elsewhere it is reported as skipped.

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

import { expect, it } from 'vitest';

/** A change of any of these chooses this test (`scripts/test-heavy.mjs`). */
const BOX = [
  'desktop/scripts/codeBoxAttacks/run.mjs', 'desktop/scripts/codeBoxAttacks/main.ts', 'desktop/scripts/codeBoxAttacks/attacks.mjs', 'desktop/scripts/buildCodeBox.mjs',
  'desktop/src/codeBox/electron.ts', 'desktop/src/codeBox/host.ts', 'desktop/src/codeBox/pagePreload.ts', 'desktop/src/codeBox/worker.ts',
  'src/lib/automation/generalImage/capability/programBox.ts', 'src/lib/automation/generalImage/capability/programBoxRun.ts',
  'src/lib/automation/generalImage/capability/capabilityBrowserSandbox.ts', 'desktop/package-lock.json',
];

it.runIf(process.platform === 'darwin' && existsSync('desktop/node_modules/electron/dist'))('no attack on the program box gets through', () => {
  expect(BOX.filter(file => !existsSync(file))).toEqual([]);
  const { status, stdout } = spawnSync(process.execPath, [BOX[0]!], { encoding: 'utf8', timeout: 170_000 });
  expect(stdout.split('\n').filter(line => /^(?:THROUGH|SILENT)/u.test(line))).toEqual([]);
  expect(status).toBe(0);
}, 180_000);
