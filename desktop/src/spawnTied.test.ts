import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';

import { transformSync } from 'esbuild';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { spawnTied } from './spawnTied';

let folder = '', groups: number[] = [];
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'tied-')); groups = []; });
afterEach(() => { vi.restoreAllMocks(); for (const group of groups) if (isThere(group)) process.kill(-group, 'SIGKILL'); rmSync(folder, { recursive: true, force: true }); });
/** Whether anything of the group is left. */
const isThere = (group: number): boolean => { try { process.kill(-group, 0); return true; } catch { return false; } };
const areGone = (): Promise<unknown> => vi.waitUntil(() => !groups.some(isThere), { timeout: 20_000 });
const closed = (child: ChildProcess): Promise<unknown> => new Promise((done) => { child.on('error', () => undefined).once('close', done); });
/** Each says a word as soon as it runs, and has a helper beside it that holds its output open. */
const DEAF = `trap '' HUP INT TERM; sleep 1000 & echo; exec sleep 1000`, listens = (told: string): string => `trap 'echo told > "${told}"; exit' TERM; sleep 1000 & echo; wait`;

it('goes with whoever started it, also where that one is ended hard, and at a stop, whether it listens or not', async () => {
  const told = join(folder, 'told'), halt = new AbortController(), stopped = spawnTied('/bin/sh', ['-c', DEAF], { stdio: ['pipe', 'pipe', 'ignore'], signal: halt.signal }), isClosed = closed(stopped);
  stopped.stdout.once('data', () => { halt.abort(); });
  writeFileSync(join(folder, 'spawnTied.mjs'), transformSync(readFileSync(join(import.meta.dirname, 'spawnTied.ts'), 'utf8'), { loader: 'ts', format: 'esm' }).code);
  writeFileSync(join(folder, 'starter.mjs'), `
    import { spawnTied } from './spawnTied.mjs';
    const all = ${JSON.stringify([DEAF, listens(told)])}.map((line) => spawnTied('/bin/sh', ['-c', line], { stdio: ['pipe', 'pipe', 'ignore'] }));
    await Promise.all(all.map((child) => new Promise((done) => { child.stdout.once('data', done); })));
    process.stdout.write(JSON.stringify(all.map(({ pid }) => pid)), () => { process.kill(process.pid, 'SIGKILL'); });`);
  groups = [stopped.pid!, ...JSON.parse(await text(spawn(process.execPath, [join(folder, 'starter.mjs')], { stdio: ['ignore', 'pipe', 'inherit'] }).stdout)) as number[]];
  await Promise.all([isClosed, areGone()]);
  expect([groups.length, existsSync(told)]).toEqual([3, true]);
});

it('has ended for whoever waits for it, also where the shell beside it was born too late for the kill of the group', async () => {
  const child = spawnTied('/bin/sh', ['-c', 'echo; exec sleep 1000'], { stdio: ['pipe', 'pipe', 'ignore'] }), isClosed = closed(child);
  groups = [child.pid!];
  await once(child.stdout, 'data');
  // The kill of the group goes out and finds nobody.
  vi.spyOn(process, 'kill').mockReturnValueOnce(true);
  child.kill('SIGKILL');
  expect(await isClosed).toBeNull();
});

it('is the command itself to whoever started it, and takes its helpers along when it ends', async () => {
  const child = spawnTied('/bin/sh', ['-c', 'sleep 1000 & echo "$$ $1"; exit 3', 'sh', 'one; "two" $HOME'], { stdio: ['pipe', 'pipe', 'ignore'] });
  groups = [child.pid!];
  const [said, code] = await Promise.all([text(child.stdout), closed(child), areGone()]);
  expect([said, code]).toEqual([`${child.pid!.toString()} one; "two" $HOME\n`, 3]);
  // The folder that it runs in would name the person's account.
  const env = spawnTied('/usr/bin/env', [], { stdio: ['pipe', 'pipe', 'ignore'], cwd: folder, env: { HOME: '.tmp' } });
  expect(await text(env.stdout)).not.toContain(folder);
  // A helper that it leaves running in a session of its own would hold any other file of ours open, and then its end is never told.
  const openOf = (start: typeof spawn | typeof spawnTied): Promise<string> => text(start('/bin/ls', ['/dev/fd'], { stdio: ['pipe', 'pipe', 'ignore'] }).stdout);
  expect(await openOf(spawnTied)).toBe(await openOf(spawn));
  expect(() => spawnTied('/usr/bin/true', [], { stdio: ['pipe', 'pipe', 'ignore'], signal: AbortSignal.abort(new Error('Stopped.')) })).toThrow('Stopped.');
  await expect(once(spawnTied(join(folder, 'none'), [], { stdio: ['pipe', 'pipe', 'ignore'] }), 'close')).rejects.toMatchObject({ code: 'ENOENT' });
});
