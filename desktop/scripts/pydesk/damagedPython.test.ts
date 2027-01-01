/** Whatever is missing or damaged in the Python, a person reads the same one plain sentence, and not what Python or macOS says of it. */
import { execFileSync } from 'node:child_process';
import { closeSync, mkdirSync, mkdtempSync, openSync, realpathSync, rmSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startKernel } from './kernelProcess';
import { canTestDesk, damagedDesk, deskEnv } from './lockedPython';

describe.runIf(canTestDesk())('a damaged Python', { timeout: 60_000 }, () => {
  let at = '';
  beforeAll(() => { at = realpathSync(mkdtempSync(join(tmpdir(), 'py-damaged-'))); mkdirSync(join(at, 'request/work/.tmp'), { recursive: true }); });
  afterAll(() => { rmSync(at, { recursive: true, force: true }); });

  it.each<[string, (env: string) => void]>([
    ['its program is gone', (env) => { rmSync(join(env, 'bin/python')); }],
    ['its own encodings are gone', (env) => { rmSync(join(env, 'lib/python3.12/encodings'), { recursive: true }); }],
    ['OpenCV is not as it was signed', (env) => {
      // macOS looks at a page when it is first read, so all of the code is written over, and not its head.
      const file = openSync(join(env, 'lib/python3.12/site-packages/cv2/cv2.abi3.so'), 'r+');
      try { writeSync(file, Buffer.alloc(16 << 20, 1), 0, 16 << 20, 1 << 16); } finally { closeSync(file); }
    }],
  ])('is told in one sentence: %s', async (name, damage) => {
    const env = join(at, name);
    // Shares the blocks of the disk until one is written.
    execFileSync('/bin/cp', ['-Rc', deskEnv(), env]);
    damage(env);
    await expect(startKernel(join(at, 'request'), env)).rejects.toThrow(new Error(damagedDesk()));
  });
});
