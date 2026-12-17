// The photos section against a stub helper (a node script); the real helper is never launched here, and
// nothing reads a Photos library.

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as nodePath from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { parseResponse } from '../../../src/lib/platform/host/desktopBridgeContract';
import type { SectionContext } from '../ipcRouter';
import { createSection, parseHelperLine, PHOTOS_TEMP_PREFIX, type PhotosDeps } from './photos';

let dir = '';
let tempRoot = '';
let stub = '';

// The stub reads its mode from argv[2], then takes the helper's own `--out <folder> --max <n>`.
const STUB = `
const fs = require('node:fs'); const path = require('node:path');
const [mode, flagOut, out, flagMax, max] = process.argv.slice(2);
if (flagOut !== '--out' || flagMax !== '--max') { console.log('{"status":"failed"}'); process.exit(0); }
const say = (o) => console.log(JSON.stringify(o));
const put = (name, size, fill = 1) => fs.writeFileSync(path.join(out, name), Buffer.alloc(size, fill));
switch (mode) {
  case 'ok': put('photo-1.heic', 10, 1); put('photo-2.jpg', 12, 2); say({ status: 'ok', files: ['photo-1.heic', 'photo-2.jpg'] }); break;
  case 'max': { const files = []; for (let i = 1; i <= Number(max); i++) { put('photo-' + i + '.jpg', 4); files.push('photo-' + i + '.jpg'); } say({ status: 'ok', files }); break; }
  case 'cancelled': say({ status: 'cancelled' }); break;
  case 'denied': say({ status: 'denied' }); break;
  case 'crash': put('photo-1.jpg', 8); process.exit(3);
  case 'garbage': put('photo-1.jpg', 8); console.log('not json'); break;
  case 'hang': put('photo-1.jpg', 8); setInterval(() => {}, 1000); break;
  case 'oversize': put('photo-1.jpg', 4096); say({ status: 'ok', files: ['photo-1.jpg'] }); break;
  case 'mixed': put('photo-1.jpg', 4096); put('photo-2.png', 6); say({ status: 'ok', files: ['photo-1.jpg', 'photo-2.png'] }); break;
  case 'escape': {
    const outside = path.join(out, '..', 'outside.jpg'); fs.writeFileSync(outside, 'x');
    fs.symlinkSync(outside, path.join(out, 'photo-1.jpg'));
    fs.mkdirSync(path.join(out, 'photo-2.jpg'));
    put('notes.txt', 4); put('photo-3.png', 5);
    say({ status: 'ok', files: ['../outside.jpg', 'photo-1.jpg', 'photo-2.jpg', 'notes.txt', '/etc/hosts', 'photo-3.png'] }); break;
  }
  default: say({ status: 'failed' });
}
`;

beforeEach(() => {
  dir = mkdtempSync(nodePath.join(tmpdir(), 'photos-section-test-'));
  tempRoot = nodePath.join(dir, 'tmp');
  mkdirSync(tempRoot);
  stub = nodePath.join(dir, 'stub.cjs');
  writeFileSync(stub, STUB);
});
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

const context = { emit: () => undefined, getWindow: () => null, userDataPath: '/none', isPackaged: false, isSmoke: false } as unknown as SectionContext;

function setup(mode: string, overrides: Partial<PhotosDeps> = {}) {
  const spawns = [] as Array<{ command: string; args: readonly string[]; env: Readonly<Record<string, string>> }>;
  const deps: PhotosDeps = {
    helperPath: () => '/Applications/GIMPshop.app/Contents/Resources/native/photosPicker',
    spawn: (command, args, env) => {
      spawns.push({ command, args, env });
      return spawn(process.execPath, [stub, mode, ...args], { env: { ...env }, stdio: ['ignore', 'pipe', 'ignore'] });
    },
    tempRoot: () => tempRoot,
    timeoutMs: 5_000,
    maxFileBytes: 1024,
    ...overrides,
  };
  const section = createSection(context, deps);
  const handler = section.handlers['photos.pick'] as unknown as (r: { max: number }) => Promise<{ items: Array<{ name: string; bytes: Uint8Array }> }>;
  const pick = async (max = 10): Promise<{ ok: true; value: { items: Array<{ name: string; bytes: Uint8Array }> } } | { ok: false; code: string }> => {
    try { return { ok: true, value: await handler({ max }) }; } catch (error) { return { ok: false, code: (error as { desktopCode: string }).desktopCode }; }
  };
  return { section, spawns, pick };
}

const tempLeft = (): string[] => readdirSync(tempRoot).filter(name => name.startsWith(PHOTOS_TEMP_PREFIX));

describe('photos section with a stub helper', () => {
  it('success: answers name and bytes only, contract-valid, and removes the temp folder', async () => {
    const s = setup('ok');
    const reply = await s.pick(5);
    expect(reply.ok).toBe(true);
    if (!reply.ok) return;
    expect(reply.value.items.map(i => [i.name, i.bytes.byteLength, i.bytes[0]])).toEqual([['photo-1.heic', 10, 1], ['photo-2.jpg', 12, 2]]);
    expect(Object.keys(reply.value.items[0]!).sort()).toEqual(['bytes', 'name']);
    expect(parseResponse('photos.pick', { ok: true, value: reply.value }).ok).toBe(true);
    expect(JSON.stringify(reply.value.items.map(i => i.name))).not.toContain(dir);
    expect(tempLeft()).toEqual([]);
  });

  it('spawns the helper with an argument array and a minimal env', async () => {
    const s = setup('ok');
    await s.pick(7);
    expect(s.spawns).toHaveLength(1);
    const [call] = s.spawns;
    expect(call!.command).toBe('/Applications/GIMPshop.app/Contents/Resources/native/photosPicker');
    expect(call!.args).toHaveLength(4);
    expect(call!.args[0]).toBe('--out');
    expect(nodePath.dirname(call!.args[1]!)).toBe(tempRoot);
    expect(nodePath.basename(call!.args[1]!).startsWith(PHOTOS_TEMP_PREFIX)).toBe(true);
    expect(call!.args.slice(2)).toEqual(['--max', '7']);
    expect(call!.env).toEqual({ PATH: '/usr/bin:/bin', LANG: 'C' });
  });

  it('honours max', async () => {
    const reply = await setup('max').pick(3);
    expect(reply.ok && reply.value.items.map(i => i.name)).toEqual(['photo-1.jpg', 'photo-2.jpg', 'photo-3.jpg']);
  });

  it.each([
    ['cancelled', 'cancelled'],
    ['denied', 'denied'],
    ['crash', 'failed'],
    ['garbage', 'failed'],
    ['oversize', 'too-large'],
  ])('%s answers %s and leaves no temp folder', async (mode, code) => {
    expect(await setup(mode).pick()).toEqual({ ok: false, code });
    expect(tempLeft()).toEqual([]);
  });

  it('skips an oversized file but keeps the rest', async () => {
    const reply = await setup('mixed').pick();
    expect(reply.ok && reply.value.items.map(i => i.name)).toEqual(['photo-2.png']);
    expect(tempLeft()).toEqual([]);
  });

  it('timeout: kills the helper, answers timeout, removes the temp folder', async () => {
    const s = setup('hang', { timeoutMs: 300 });
    const started = Date.now();
    expect(await s.pick()).toEqual({ ok: false, code: 'timeout' });
    expect(Date.now() - started).toBeLessThan(4_000);
    expect(tempLeft()).toEqual([]);
  });

  it('ignores names outside the folder, symlinks, folders, unsafe names and other extensions', async () => {
    const reply = await setup('escape').pick();
    expect(reply.ok && reply.value.items.map(i => i.name)).toEqual(['photo-3.png']);
    expect(tempLeft()).toEqual([]);
  });

  it('no helper answers unavailable without spawning or making a folder', async () => {
    const s = setup('ok', { helperPath: () => null });
    expect(await s.pick()).toEqual({ ok: false, code: 'unavailable' });
    expect(s.spawns).toEqual([]);
    expect(tempLeft()).toEqual([]);
  });

  it('one pick at a time; stop kills a running helper and removes its folder', async () => {
    const s = setup('hang', { timeoutMs: 10_000 });
    const first = s.pick();
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(await s.pick()).toEqual({ ok: false, code: 'unavailable' });
    await s.section.stop?.();
    expect(tempLeft()).toEqual([]);
    expect(await first).toEqual({ ok: false, code: 'failed' });
    expect(s.spawns).toHaveLength(1);
  });

  it('start sweeps only stale photos temp folders', async () => {
    const stale = nodePath.join(tempRoot, `${PHOTOS_TEMP_PREFIX}old`);
    const fresh = nodePath.join(tempRoot, `${PHOTOS_TEMP_PREFIX}new`);
    const other = nodePath.join(tempRoot, 'someone-else');
    for (const path of [stale, fresh, other]) mkdirSync(path);
    const old = new Date(Date.now() - 2 * 60 * 60_000);
    utimesSync(stale, old, old);
    utimesSync(other, old, old);
    await setup('ok').section.start?.();
    expect([existsSync(stale), existsSync(fresh), existsSync(other)]).toEqual([false, true, true]);
  });
});

describe('parseHelperLine', () => {
  it('reads the last line and refuses anything unknown', () => {
    expect(parseHelperLine('noise\n{"status":"ok","files":["a.jpg",3]}\n')).toEqual({ status: 'ok', files: ['a.jpg'] });
    expect(parseHelperLine('{"status":"denied"}')).toEqual({ status: 'denied', files: [] });
    expect(parseHelperLine('{"status":"weird"}').status).toBe('failed');
    expect(parseHelperLine('[]').status).toBe('failed');
    expect(parseHelperLine('').status).toBe('failed');
  });
});
