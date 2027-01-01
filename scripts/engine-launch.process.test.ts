import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

/** Hears a stop as the engine does, each signal once. Then it goes on, and says so, until its picture is answered. */
const ENGINE = `
const { appendFileSync, existsSync } = require('node:fs'), note = word => { appendFileSync(__dirname + '/notes', word + '\\n'); };
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {
  note(signal);
  setInterval(() => { process.stderr.write('Still here.\\n'); if (existsSync(__dirname + '/answer')) { note('settled'); process.exit(0); } }, 20);
});
setInterval(() => undefined, 1000);
note(process.pid);`;

const ends: (() => void)[] = [];
afterEach(() => { for (const end of ends.splice(0)) end(); });

async function launched() {
  const at = realpathSync(mkdtempSync(join(tmpdir(), 'engine-launch-')));
  writeFileSync(join(at, 'engine.js'), ENGINE);
  // As the key wrapper may do, it ends at the first signal and leaves the engine alone.
  writeFileSync(join(at, 'vite-node'), `#!/bin/sh\n'${process.execPath}' '${join(at, 'engine.js')}' & wait\n`, { mode: 0o700 });
  const launcher = spawn(process.execPath, [resolve(import.meta.dirname, 'engine-launch.mjs')], { env: { ...process.env, GIMPSHOP_ENGINE_KEYS: 'ambient', PATH: [at, process.env.PATH].join(delimiter) }, stdio: ['ignore', 'pipe', 'pipe'] });
  const notes = () => (existsSync(join(at, 'notes')) ? readFileSync(join(at, 'notes'), 'utf8').trim().split('\n') : []);
  const isNoted = (word: string) => vi.waitFor(() => { expect(notes()).toContain(word); }, { timeout: 10_000, interval: 10 });
  const ended = new Promise<void>((done) => { launcher.once('exit', () => { done(); }); });
  await vi.waitFor(() => { expect(notes()).toHaveLength(1); }, { timeout: 10_000, interval: 10 });
  const engine = Number(notes()[0]);
  ends.push(() => { for (const pid of [launcher.pid!, engine]) try { process.kill(pid, 'SIGKILL'); } catch { /* It has ended. */ } rmSync(at, { recursive: true, force: true }); });
  return { launcher, isNoted, ended, heard: () => notes().slice(1), answer: () => { writeFileSync(join(at, 'answer'), ''); } };
}

describe('the engine, started by its launcher', { timeout: 30_000 }, () => {
  it.each<readonly [string, readonly NodeJS.Signals[]]>([
    ['its window is closed, which the shell and the system both tell', ['SIGHUP', 'SIGHUP']],
    ['the app stops it and then quits', ['SIGTERM', 'SIGTERM']],
    ['a person presses Ctrl+C, which npm passes on once more', ['SIGINT', 'SIGINT']],
  ])('finishes what costs money when %s', async (_name, [first, again]) => {
    const { launcher, isNoted, ended, heard, answer } = await launched();
    // Whoever read its words is gone with the window.
    launcher.stdout.destroy(); launcher.stderr.destroy();
    launcher.kill(first);
    await isNoted('SIGINT');
    launcher.kill(again);
    await new Promise((done) => { setTimeout(done, 100); });
    answer();
    await ended;
    expect(heard()).toEqual(['SIGINT', 'settled']);
  });

  it('ends at once at a second Ctrl+C, as soon as the person has been told of it', async () => {
    const { launcher, isNoted, ended, heard } = await launched();
    launcher.kill('SIGINT');
    await isNoted('SIGINT');
    await new Promise<void>((told) => { launcher.stderr.setEncoding('utf8').on('data', (said: string) => { if (said.includes('Ctrl+C')) told(); }); });
    launcher.kill('SIGINT');
    await ended;
    expect(heard()).toEqual(['SIGINT']);
  });
});
