import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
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

/** The real launcher, with these words of a shell in the place of vite-node. */
function launch(words: string, args: readonly string[] = []) {
  const at = realpathSync(mkdtempSync(join(tmpdir(), 'engine-launch-')));
  writeFileSync(join(at, 'engine.js'), ENGINE);
  writeFileSync(join(at, 'vite-node'), `#!/bin/sh\ncd '${at}' && ${words}\n`, { mode: 0o700 });
  const launcher = spawn(process.execPath, [resolve(import.meta.dirname, 'engine-launch.mjs'), ...args], { env: { ...process.env, GIMPSHOP_ENGINE_KEYS: 'ambient', PATH: [at, process.env.PATH].join(delimiter) }, stdio: ['ignore', 'pipe', 'pipe'] });
  ends.push(() => { launcher.kill('SIGKILL'); rmSync(at, { recursive: true, force: true }); });
  return { at, launcher, ended: once(launcher, 'close') };
}

async function serving() {
  // As the key wrapper may do, the shell ends at the first signal and leaves the engine alone.
  const { at, launcher, ended } = launch(`{ '${process.execPath}' engine.js & wait; }`);
  const notes = () => (existsSync(join(at, 'notes')) ? readFileSync(join(at, 'notes'), 'utf8').trim().split('\n') : []);
  await vi.waitFor(() => { expect(notes()).toHaveLength(1); }, { timeout: 10_000, interval: 10 });
  const engine = Number(notes()[0]);
  ends.unshift(() => { try { process.kill(engine, 'SIGKILL'); } catch { /* It has ended. */ } });
  return {
    launcher, ended, heard: () => notes().slice(1), answer: () => { writeFileSync(join(at, 'answer'), ''); },
    isStopping: () => vi.waitFor(() => { expect(notes()).toContain('SIGINT'); }, { timeout: 10_000, interval: 10 }),
  };
}

describe('the engine, started by its launcher', { timeout: 30_000 }, () => {
  it.each<readonly [string, readonly NodeJS.Signals[]]>([
    ['its window is closed, which the shell and the system both tell', ['SIGHUP', 'SIGHUP']],
    ['the app stops it and then quits', ['SIGTERM', 'SIGTERM']],
    ['a person presses Ctrl+C, which npm passes on once more', ['SIGINT', 'SIGINT']],
  ])('finishes what costs money when %s', async (_name, [first, again]) => {
    const { launcher, ended, heard, answer, isStopping } = await serving();
    // Whoever read its words is gone with the window.
    launcher.stdout.destroy(); launcher.stderr.destroy();
    launcher.kill(first);
    await isStopping();
    launcher.kill(again);
    await new Promise((done) => { setTimeout(done, 100); });
    answer();
    await ended;
    expect(heard()).toEqual(['SIGINT', 'settled']);
  });

  it('ends at once at a second Ctrl+C, as soon as the person has been told of it', async () => {
    const { launcher, ended, heard, isStopping } = await serving();
    launcher.kill('SIGINT');
    await isStopping();
    await new Promise<void>((told) => { launcher.stderr.setEncoding('utf8').on('data', (said: string) => { if (said.includes('Ctrl+C')) told(); }); });
    launcher.kill('SIGINT');
    await ended;
    expect(heard()).toEqual(['SIGINT']);
  });

  it('is told of by its port, where an engine from before still has that', async () => {
    const before = createServer().listen(0, '127.0.0.1');
    await once(before, 'listening');
    const port = String((before.address() as AddressInfo).port);
    const said = async () => {
      const { launcher, ended } = launch("echo 'Error: Worker startup failed.' >&2", ['--port', port]);
      let words = '';
      launcher.stderr.setEncoding('utf8').on('data', (piece: string) => { words += piece; });
      await ended;
      return words;
    };
    expect(await said()).toContain(port);
    await new Promise((done) => { before.close(done); });
    expect(await said()).not.toContain(port);
  });
});
