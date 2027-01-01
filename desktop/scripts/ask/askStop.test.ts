/** Stop, as a terminal sends it under npm: to the command itself, and once more from npm. */
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { canTestDesk } from '../pydesk/lockedPython';

const ROOT = resolve(import.meta.dirname, '../../..'), PHOTO = join(ROOT, 'src/ui/hub/samples/sample-product-mug.jpg');
/** Has the command say each time that it begins to hear a Stop. */
const EARS = `data:text/javascript,${encodeURIComponent("const on = process.on.bind(process); process.on = (name, heard) => { on(name, heard); if (name === 'SIGINT') process.stderr.write('It hears.\\n'); return process; };")}`;

describe.runIf(canTestDesk())('Stop', { timeout: 90_000 }, () => {
  let at = '';
  beforeAll(() => { at = realpathSync(mkdtempSync(join(tmpdir(), 'ask-stop-'))); copyFileSync(PHOTO, join(at, 'mug.jpg')); writeFileSync(join(at, 'long.py'), "open('began', 'w').write('1')\nwhile True: pass"); });
  afterAll(() => { rmSync(at, { recursive: true, force: true }); });
  /** Stops it many times within a tenth of a second, for two that come at the very same moment are one, as soon as `isTime` says so of what it has said so far. */
  const stopped = async (out: string, isTime: (said: string) => boolean): Promise<readonly unknown[]> => {
    const child = spawn(process.execPath, ['--import', EARS, join(ROOT, 'desktop/scripts/ask/start.mjs'), 'python', '--json', '--run', 'long.py', '--in', 'mug.jpg', '--out', out], { cwd: ROOT, env: { ...process.env, INIT_CWD: at }, stdio: ['ignore', 'pipe', 'pipe'] });
    let said = '', rows = '', isSent = false;
    const look = setInterval(() => { if (isSent || !isTime(said)) return; isSent = true; for (let ms = 0; ms < 100; ms += 2) setTimeout(() => { child.kill('SIGINT'); }, ms); }, 5);
    child.stderr.setEncoding('utf8').on('data', (piece: string) => { said += piece; }); child.stdout.setEncoding('utf8').on('data', (piece: string) => { rows += piece; });
    const [code, signal] = await new Promise<readonly [number | null, string | null]>((done) => { child.once('close', (...end) => { done(end); }); });
    clearInterval(look);
    return [code, signal, said.replaceAll('It hears.\n', ''), rows];
  };
  const TOLD = [1, null, 'Stopped.\n', '{"is":"sum","failed":"Stopped."}\n'];

  it('is told while the command still loads', async () => { expect(await stopped('early', (said) => said.includes('It hears.'))).toEqual(TOLD); });
  it('is told while a program runs, though it comes more than once', async () => { expect(await stopped('late', () => existsSync(join(at, 'late/.ask/python/work/began')))).toEqual(TOLD); });
});
