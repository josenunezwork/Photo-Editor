import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { checkChunkEvaluation } from './check-chunk-evaluation';

const folders: string[] = [];
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }); });

function distOf(chunks: Record<string, string>): string {
  const dist = mkdtempSync(join(tmpdir(), 'chunk-evaluation-'));
  folders.push(dist);
  const manifest: Record<string, { file: string; isEntry?: boolean }> = {};
  for (const [file, source] of Object.entries({ 'assets/editor-core-abc.js': 'export {};', ...chunks })) {
    mkdirSync(dirname(join(dist, file)), { recursive: true });
    writeFileSync(join(dist, file), source);
    manifest[file] = { file, ...(file === 'assets/index.js' ? { isEntry: true } : {}) };
  }
  mkdirSync(join(dist, '.vite'), { recursive: true });
  writeFileSync(join(dist, '.vite/manifest.json'), JSON.stringify(manifest));
  return dist;
}

const failuresOf = async (dist: string): Promise<string> => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  try { return await checkChunkEvaluation(dist).then(() => '', (error: Error) => error.message); }
  finally { vi.restoreAllMocks(); }
};

// Each probe reuses a browser tab (ProbeTab), so these hold what a new browser context used to give for free.
describe('chunk evaluation probes', () => {
  it('starts every probe without the globals, modules or local data of the one before', async () => {
    const leave = `
      if (globalThis.__seen) throw new Error('kept a global');
      globalThis.__seen = true;
      if (localStorage.length + sessionStorage.length + document.cookie.length + window.name.length) throw new Error('kept web storage');
      localStorage.setItem('a', '1'); sessionStorage.setItem('a', '1'); document.cookie = 'a=1'; window.name = 'a';
      if ((await indexedDB.databases()).length) throw new Error('kept a database');
      await new Promise((done, fail) => { const open = indexedDB.open('a'); open.onsuccess = done; open.onerror = fail; });
      if ((await caches.keys()).length) throw new Error('kept a cache');
      await caches.open('a');
      const files = await navigator.storage.getDirectory();
      for await (const name of files.keys()) throw new Error('kept file ' + name);
      await files.getFileHandle('a', { create: true });
    `;
    const chunks: Record<string, string> = { 'assets/index.js': 'export {};', 'assets/leave.js': leave };
    for (let index = 0; index < 8; index++) chunks[`assets/user-${String(index)}.js`] = "import './leave.js';";
    expect(await failuresOf(distOf(chunks))).toBe('');
  });

  it('reports a chunk that needs the entry first, one the entry breaks, and an error thrown after the import', async () => {
    const message = await failuresOf(distOf({
      'assets/index.js': 'globalThis.__entry = true;',
      'assets/needs.js': "if (!globalThis.__entry) throw new Error('needs entry');",
      'assets/breaks.js': "if (globalThis.__entry) throw new Error('breaks after entry');",
      'assets/late.js': "queueMicrotask(() => { throw new Error('late error'); });",
      'assets/fine.js': 'export const fine = 1;',
    }));
    const failed = message.split('\n').filter(line => /^(?:cold|entry then) /u.test(line)).map(line => line.replace(/Error: page\.evaluate: /u, ''));
    expect(failed).toEqual([
      'entry then assets/breaks.js: Error: breaks after entry',
      'cold assets/late.js: Error: late error',
      'entry then assets/late.js: Error: late error',
      'cold assets/needs.js: Error: needs entry',
    ]);
  });

  it('lets no probe reach another host or another port of this machine', async () => {
    let reached = 0;
    const other = createServer((_request, response) => { reached++; response.setHeader('Access-Control-Allow-Origin', '*'); response.end('ok'); });
    other.on('upgrade', (_request, socket) => { reached++; socket.destroy(); });
    await new Promise<void>(accept => { other.listen(0, '127.0.0.1', accept); });
    try {
      const port = String((other.address() as AddressInfo).port);
      const message = await failuresOf(distOf({
        'assets/index.js': `
          for (const url of ['http://127.0.0.1:${port}/', 'http://localhost:${port}/', 'https://127.0.0.1:${port}/', 'http://provider.example/']) {
            await fetch(url).then(() => { throw new Error('reached ' + url); }, () => {});
          }
          await new Promise(done => { const socket = new WebSocket('ws://127.0.0.1:${port}/'); socket.onclose = done; });
        `,
      }));
      expect(message).toBe('');
      expect(reached).toBe(0);
    } finally { await new Promise(done => { other.close(done); }); }
  });
});
