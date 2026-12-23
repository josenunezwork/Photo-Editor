import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { parseManifest, sha256 } from '../graphicsPack/contract';
import { prepare, type Options } from './prepare';
import { MAX_ENTRIES, namesIn } from './paths';

let root: string;
const png = encodeRgba8Png({ width: 16, height: 12, data: new Uint8Array(16 * 12 * 4).fill(255) });
beforeEach(async () => { root = await mkdtemp(join(await realpath(tmpdir()), 'intake-test-')); });
afterEach(async () => { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }); });
async function folder(name = 'originals'): Promise<string> {
  const path = join(root, name); await mkdir(path); await writeFile(join(path, 'master.png'), png); return path;
}
function baseOptions(path: string, out = 'prepared', allowHeld = false): Options {
  return { mode: 'folder', root: path, out: join(root, out), sizes: ['square=8x8', 'wide=12x6'], approvedSrgbWhite: true, allowHeld };
}

describe.each([false, true])('operator intake (allowHeld=%s)', allowHeld => {
  const options = (path: string, out?: string): Options => baseOptions(path, out, allowHeld);

  it('prepares in a large output parent while refusing exact, folded and dangling-symlink collisions', async () => {
    const input = await folder(), parent = join(root, 'busy-destination');
    await mkdir(parent);
    for (let i = 0; i <= MAX_ENTRIES; i++) await writeFile(join(parent, `other-${i}.txt`), 'keep');
    const out = join(parent, 'prepared');
    const result = await prepare({ ...options(input), out });
    expect(result.out).toBe(out);
    expect(result.planned).toBe(2);
    expect((await readdir(out)).sort()).toEqual(['manifest.json', 'review.txt']);
    const manifest = await readFile(join(out, 'manifest.json'));
    expect(sha256(manifest)).toBe(result.manifestSha256);
    expect(parseManifest(JSON.parse(manifest.toString())).assets).toHaveLength(1);
    for (const name of ['prepared', 'PREPARED', 'ＰＲＥＰＡＲＥＤ']) {
      await expect(prepare({ ...options(input), out: join(parent, name) })).rejects.toThrow('output-exists-or-case-collides');
    }
    await writeFile(join(parent, 'ＴＡＫＥＮ'), 'keep');
    await expect(prepare({ ...options(input), out: join(parent, 'taken') })).rejects.toThrow('output-exists-or-case-collides');
    await symlink(join(parent, 'missing-target'), join(parent, 'LINKED'));
    await expect(prepare({ ...options(input), out: join(parent, 'linked') })).rejects.toThrow('output-exists-or-case-collides');
    expect((await lstat(join(parent, 'LINKED'))).isSymbolicLink()).toBe(true);
    expect(await readFile(join(out, 'manifest.json'))).toEqual(manifest);
    for (const name of ['other-0.txt', `other-${MAX_ENTRIES}.txt`, 'ＴＡＫＥＮ']) {
      expect(await readFile(join(parent, name), 'utf8')).toBe('keep');
    }
  });

  it('retains the source directory entry cap and refuses before publication', async () => {
    expect(MAX_ENTRIES).toBe(4096);
    const input = await folder();
    for (let i = 1; i < MAX_ENTRIES; i++) await writeFile(join(input, `notes-${i}.txt`), 'skip');
    expect(await namesIn(input)).toHaveLength(MAX_ENTRIES);
    await writeFile(join(input, 'one-too-many.txt'), 'skip');
    await expect(prepare(options(input))).rejects.toThrow('directory-entry-limit');
    await expect(lstat(options(input).out)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
