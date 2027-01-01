import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { afterAll, describe, expect, it, vi } from 'vitest';

/** Hears a stop as the engine does, each signal once. Then it goes on, and says so, until its picture is answered. */
const ENGINE = `
const { appendFileSync, existsSync } = require('node:fs'), note = word => { appendFileSync(__dirname + '/notes', word + '\\n'); };
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {
  note(signal);
  setInterval(() => { process.stderr.write('Still here.\\n'); if (existsSync(__dirname + '/answer')) { note('settled'); process.exit(0); } }, 20);
});
setTimeout(process.exit, 30_000);
note('serves');`;

const ends: (() => void)[] = [];
afterAll(() => { for (const end of ends) end(); });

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
  const noted = (count: number) => vi.waitFor(() => { expect(notes().length).toBeGreaterThanOrEqual(count); }, { timeout: 20_000, interval: 10 });
  await noted(1);
  return { launcher, ended, heard: () => notes().slice(1), hears: () => noted(2), answer: () => { writeFileSync(join(at, 'answer'), ''); } };
}

describe.concurrent('the launcher of the engine', { timeout: 30_000 }, () => {
  it.each<readonly [string, NodeJS.Signals]>([
    ['its window is closed, which the shell and the system both tell', 'SIGHUP'],
    ['the app stops it and then quits', 'SIGTERM'],
    ['a person presses Ctrl+C, which npm passes on once more', 'SIGINT'],
  ])('lets the engine finish what costs money when %s', async (_name, signal) => {
    const { launcher, ended, heard, hears, answer } = await serving();
    // Whoever read its words is gone with the window.
    launcher.stdout.destroy(); launcher.stderr.destroy();
    launcher.kill(signal);
    await pause(50);
    launcher.kill(signal);
    await hears();
    await pause(100);
    answer();
    await ended;
    expect(heard()).toEqual(['SIGINT', 'settled']);
  });

  it('ends the engine at once at a second Ctrl+C, as soon as the person has been told of it', async () => {
    const { launcher, ended, heard } = await serving();
    launcher.kill('SIGINT');
    await new Promise<void>((told) => { launcher.stderr.setEncoding('utf8').on('data', (said: string) => { if (said.includes('Ctrl+C')) told(); }); });
    launcher.kill('SIGINT');
    await ended;
    expect(heard()).toEqual(['SIGINT']);
  });

  it('names the port when the engine could not start because another one has it', async () => {
    const other = createServer().listen(0, '127.0.0.1');
    await once(other, 'listening');
    const taken = String((other.address() as AddressInfo).port);
    const said = async (port: string) => {
      const { launcher, ended } = launch("echo 'Error: Worker startup failed.' >&2", ['--port', port]);
      let words = '';
      launcher.stderr.setEncoding('utf8').on('data', (piece: string) => { words += piece; });
      await ended;
      return words;
    };
    expect(await said(taken)).toContain(taken);
    // Nobody listens on port 1.
    expect(await said('1')).toBe('Error: Worker startup failed.\n');
    other.close();
  });
});
