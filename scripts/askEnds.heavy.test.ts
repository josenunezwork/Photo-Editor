// `npm run ask`, ended from outside in the middle of its work: nothing that it started goes on, such as a Claude whose answer costs and that nobody hears.
// The real command, with a stand-in for Claude. It needs a Mac with the Mac app's packages (`npm --prefix desktop ci`), and for the Python program the
// desk's Python; elsewhere it is skipped and says so.

import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import jpeg from 'jpeg-js';
import { expect, it, vi } from 'vitest';

import { canTestBox } from '../desktop/scripts/askHarness/boxPort';
import { canTestDesk } from '../desktop/scripts/pydesk/lockedPython';

/** A change of any of these chooses this test (`scripts/test-heavy.mjs`). */
const ASK = ['desktop/scripts/ask/start.mjs', 'desktop/scripts/ask/askCli.ts', 'desktop/scripts/askHarness/chainPorts.ts', 'desktop/scripts/pydesk/kernelProcess.ts', 'desktop/src/spawnTied.ts'];
const LINE = JSON.stringify({ type: 'result', is_error: false, result: '```js\nphoto.light(0.3)\n```', total_cost_usd: 0.01 });
/** It is signed in to a plan, and writes the line that it is asked for first. Asked to look at the picture, it leaves a sign and is busy for ten minutes. */
const CLAUDE = `#!/bin/sh
case "$1 $2" in
'auth --help') printf 'Usage: claude auth\\n  login  in\\n  status  who\\n';;
'auth status') echo '{"loggedIn":true,"authMethod":"claude.ai","apiProvider":"firstParty","subscriptionType":"max"}';;
*) if mkdir "$0.asked"; then printf '%s\\n' '${LINE}'; else touch "$0.busy"; exec sleep 600; fi;;
esac
`;
/** Python answers nobody while this is matched, not even the end of its input. */
const BUSY = "import re\nopen('busy', 'w').close()\nre.match('(a+)+$', 'a' * 60 + 'b')\n";
const WISH = ['--say', 'brighter', '--with', 'plan', '--yes', '--most', '1'];
const TINY_JPG = jpeg.encode({ width: 160, height: 120, data: Buffer.alloc(160 * 120 * 4, 180) }, 85).data;

const isThere = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
/** Every process that was started below this one, by its words. */
function below(root: number): readonly (readonly [pid: number, words: string])[] {
  const all = [...execFileSync('/bin/ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8' }).matchAll(/^ *(\d+) +(\d+) (.*)$/gmu)].map(([, pid, parent, words]) => ({ pid: Number(pid), parent: Number(parent), words: words! }));
  const under = (one: number): (readonly [number, string])[] => all.filter(({ parent }) => parent === one).flatMap(({ pid, words }) => [[pid, words], ...under(pid)]);
  return under(root);
}

it.runIf(canTestBox())('leaves nothing running, however it is ended, and hands over a finished picture unless it is itself ended hard', async () => {
  expect(ASK.filter((file) => !existsSync(file))).toEqual([]);
  const here = mkdtempSync(join(tmpdir(), 'ask-ends-')), commands: ChildProcess[] = [];
  let left: ReturnType<typeof below> = [];
  const busy = async (name: string, words: readonly string[], through: readonly string[] = [], env: NodeJS.ProcessEnv = {}): Promise<ChildProcess> => {
    const own = join(here, name), [file, ...args] = [...through, process.execPath, ASK[0]!, ...words, '--in', 'mug.jpg', '--out', 'out'];
    mkdirSync(join(own, 'bin'), { recursive: true });
    writeFileSync(join(own, 'mug.jpg'), TINY_JPG);
    writeFileSync(join(own, 'bin/claude'), CLAUDE, { mode: 0o755 });
    writeFileSync(join(own, 'busy.py'), BUSY);
    const command = spawn(file!, args, { stdio: 'ignore', env: { ...process.env, INIT_CWD: own, TMPDIR: own, PATH: `${join(own, 'bin')}:${process.env.PATH!}`, ...env } });
    commands.push(command);
    await vi.waitFor(() => { expect(readdirSync(own, { recursive: true, encoding: 'utf8' }).filter((path) => path.endsWith('busy'))).toHaveLength(1); }, { timeout: 150_000, interval: 100 });
    return command;
  };
  try {
    const [told, ...hard] = await Promise.all([
      busy('told', WISH), busy('hard', WISH), busy('npm', WISH, ['/bin/sh', '-c', '"$@" & wait', 'npm'], { npm_lifecycle_event: 'ask' }), ...(canTestDesk() ? [busy('python', ['python', '--run', 'busy.py'])] : []),
    ]);
    const started = commands.map(({ pid }) => below(pid!));
    left = started.flat();
    expect(started.filter((some) => !some.length)).toEqual([]);
    const ended = once(told, 'exit');
    told.kill();
    for (const one of hard) one.kill('SIGKILL');
    expect((await ended)[0]).toBe(1);
    await vi.waitFor(() => { expect(left.filter(([pid]) => isThere(pid)).map(([, words]) => words)).toEqual([]); }, { timeout: 30_000, interval: 100 });
    expect(['told', 'npm'].filter((name) => !readdirSync(join(here, name, 'out')).some((file) => file.endsWith('.jpg')))).toEqual([]);
  } finally {
    for (const [pid] of [...commands.flatMap((one) => below(one.pid!)), ...left]) if (isThere(pid)) process.kill(pid, 'SIGKILL');
    for (const one of commands) one.kill('SIGKILL');
    rmSync(here, { recursive: true, force: true });
  }
});
