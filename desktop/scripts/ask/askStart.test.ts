/** `start.mjs` begins once more in its own place, so that macOS takes freed memory back: nobody outside may notice. */
import { spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '../../..'), HERE = realpathSync(tmpdir()), SPARE = 'MallocLargeCache', { [SPARE]: _, ...bare } = process.env;
const script = (code: string): string => `data:text/javascript,${encodeURIComponent(code)}`;
/** Each start says who it is; the one that has the variable goes no further. */
const TELL = script(`const { argv, env, execArgv, pid, ppid } = process;
process.stderr.write(JSON.stringify({ pid, ppid, spare: env.${SPARE} ?? null, argv: argv.slice(2), flags: execArgv.length, cwd: process.cwd() }) + '\\n');
if (env.${SPARE} !== undefined) { let all = ''; for await (const piece of process.stdin) all += piece; process.stdout.write(all); process.exit(7); }`);
/** Each start is counted, and a fourth one ended. */
const COUNT = script("process.stderr.write('start\\n'); process.env.STARTS = `${process.env.STARTS ?? ''}x`; if (process.env.STARTS.length > 3) process.exit(9);");
const WORDS = ['python', '--say', 'a  b "c" \'d\' $HOME \\\\ größer', '', '--json'];

async function started(hook: string, words: readonly string[], env: NodeJS.ProcessEnv, typed = '', cwd = HERE): Promise<{ readonly pid: number | undefined; readonly code: number | null; readonly out: string; readonly err: string }> {
  const child = spawn(process.execPath, ['--import', hook, join(ROOT, 'desktop/scripts/ask/start.mjs'), ...words], { cwd, env, stdio: 'pipe' });
  let out = '', err = '';
  child.stdout.setEncoding('utf8').on('data', (piece: string) => { out += piece; }); child.stderr.setEncoding('utf8').on('data', (piece: string) => { err += piece; });
  child.stdin.on('error', () => undefined); child.stdin.end(typed);
  const code = await new Promise<number | null>((done) => { child.once('close', done); });
  return { pid: child.pid, code, out, err };
}
const rows = (err: string): unknown[] => err.trim().split('\n').map((line) => JSON.parse(line) as unknown);

describe.runIf(process.platform === 'darwin')('the start of Ask', { timeout: 60_000 }, () => {
  it('begins anew once as the same process, with the same words, flags, folder, input and exit code, and says nothing', async () => {
    const { code, err, out, pid } = await started(TELL, WORDS, bare, 'Grüße\n'), same = { pid, ppid: process.pid, argv: WORDS, flags: 2, cwd: HERE };
    expect([rows(err), out, code]).toEqual([[{ ...same, spare: null }, { ...same, spare: '0' }], 'Grüße\n', 7]);
  });
  it.each([[undefined, 2], ['0', 1], ['1', 1], ['', 1], ['no', 1]])('never goes round in a circle: with the variable at %j it starts %i times and does its work', async (spare, times) => {
    const { code, err, out } = await started(COUNT, ['--help'], { ...bare, ...(spare === undefined ? {} : { [SPARE]: spare }) }, '', ROOT);
    expect([err, code]).toEqual(['start\n'.repeat(times), 0]);
    expect(out).toContain('npm run ask');
  });
  it.each([['is gone', "process.execPath = '/nowhere/node';"], ['may not be started', "process.execPath = '/etc/hosts';"], ['cannot be replaced', "process.execve = () => { process.emitWarning('process.execve is an experimental feature', 'ExperimentalWarning'); throw new Error('no'); };"]])('goes on as it is, without a word, where node %s', async (_why, fault) => {
    const { code, err, out } = await started(script(fault), ['--help'], bare, '', ROOT);
    expect([code, err]).toEqual([0, '']);
    expect(out).toContain('npm run ask');
  });
  it('runs as one piece of code, and not file by file', async () => {
    const { code, err } = await started(script("process.on('exit', () => { process.stderr.write(String(globalThis[Symbol.for('gimpshop.ask.code')]).length + ' ' + process.argv.some((one) => one.includes('vite-node'))); });"), ['--help'], { ...bare, [SPARE]: '0' }, '', ROOT);
    expect([code, err]).toEqual([0, '64 false']);
  });
  it('still says every other warning', async () => {
    const { err } = await started(script("process.execve = () => { process.emitWarning('Another one.'); throw new Error('no'); };"), ['--help'], bare, '', ROOT);
    expect(err).toContain('Another one.');
  });
});
