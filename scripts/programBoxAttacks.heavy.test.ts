// Every attack on the Mac app's program box in the real Electron: nightly, and before a landing that touches the box.
// It needs a Mac with the Mac app's packages (`npm --prefix desktop ci`); elsewhere it is skipped and says so, and in the gate on a Mac it fails.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

import { expect, it } from 'vitest';

import { canTestBox } from '../desktop/scripts/askHarness/boxPort';

/** A change of any of these chooses this test (`scripts/test-heavy.mjs`). */
const BOX = [
  'desktop/scripts/codeBoxAttacks/run.mjs', 'desktop/scripts/codeBoxAttacks/main.ts', 'desktop/scripts/codeBoxAttacks/attacks.mjs', 'desktop/scripts/codeBoxAttacks/attacksFront4.mjs', 'desktop/scripts/buildCodeBox.mjs',
  'desktop/src/codeBox/electron.ts', 'desktop/src/codeBox/host.ts', 'desktop/src/codeBox/pagePreload.ts', 'desktop/src/codeBox/worker.ts',
  'src/lib/automation/programBox/programBox.ts', 'src/lib/automation/programBox/programBoxRun.ts', 'src/lib/automation/programBox/boxOwnNames.ts', 'src/lib/automation/programBox/hiddenNotes.ts', 'src/lib/automation/programBox/wordFiles.ts',
  'src/lib/automation/generalImage/capability/capabilityBrowserSandbox.ts', 'desktop/package-lock.json',
];

it.runIf(canTestBox())('no attack on the program box gets through', async () => {
  expect(BOX.filter(file => !existsSync(file))).toEqual([]);
  // The runner itself ends when an attack stands still for 150 s; these limits are only for a runner that hangs.
  // Not spawnSync: it holds this worker for over a minute, and Vitest then ends red though all went well.
  const { status, stdout } = await new Promise<{ status: number | null; stdout: string }>((resolve, reject) => {
    const child = spawn(process.execPath, [BOX[0]!], { stdio: ['ignore', 'pipe', 'inherit'], timeout: 880_000 });
    let out = '';
    child.stdout.setEncoding('utf8').on('data', (piece: string) => { out += piece; });
    child.once('error', reject);
    child.once('close', (code) => { resolve({ status: code, stdout: out }); });
  });
  const notHeld = stdout.split('\n').filter(line => /^(?:THROUGH|SILENT)/u.test(line));
  expect(notHeld, `Not held:\n${notHeld.join('\n')}`).toEqual([]);
  expect(status).toBe(0);
}, 900_000);
