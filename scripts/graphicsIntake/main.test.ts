import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { link, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { parseManifest, sha256 } from '../graphicsPack/contract';
import { HELP } from './copy';
import { main, parseArgs } from './main';
import { prepare, type Options } from './prepare';
import { fold, localPath, MAX_ENTRIES, namesIn, snapshot, unchanged } from './paths';

let root: string;
const png = encodeRgba8Png({ width: 16, height: 12, data: new Uint8Array(16 * 12 * 4).fill(255) });
beforeEach(async () => { root = await mkdtemp(join(await realpath(tmpdir()), 'intake-test-')); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });
async function folder(name = 'originals'): Promise<string> {
  const path = join(root, name); await mkdir(path); await writeFile(join(path, 'master.png'), png); return path;
}
function options(path: string, out = 'prepared'): Options {
  return { mode: 'folder', root: path, out: join(root, out), sizes: ['square=8x8', 'wide=12x6'], approvedSrgbWhite: true, allowHeld: false };
}

describe('operator intake', () => {
  it('provides help and refuses missing approval, repeated flags and shell-like target names', async () => {
    const lines: string[] = [];
    expect(await main(['--help'], line => lines.push(line))).toBe(0);
    expect(lines).toEqual([HELP]);
    const input = await folder();
    await expect(prepare({ ...options(input), approvedSrgbWhite: false })).rejects.toThrow('explicit-approval-required');
    for (const args of [
      ['folder', input, '--size', 's=8x8', '--out', 'one', '--out', 'two'],
      ['folder', input, '--size', 's=8x8', '--out', 'one', '--approved-srgb-white', '--approved-srgb-white'],
      ['folder', input, '--size', 's=8x8', '--out', '--approved-srgb-white'],
      ['folder', input, '--wat'],
    ]) expect(() => parseArgs(args)).toThrow();
    await expect(prepare({ ...options(input), sizes: ['$(touch evil)=8x8'] })).rejects.toThrow('size-must');
    await expect(prepare({ ...options(input), allowHeld: true })).rejects.toThrow('allow-held-requires-batch');
  });

  it('prepares two distinct folders deterministically with same-basename identities and skipped files', async () => {
    const a = await folder('Café 東京'), b = await folder('second');
    await writeFile(join(a, 'notes.txt'), 'not an image'); await mkdir(join(a, 'nested'));
    await writeFile(join(a, 'nested', 'master.png'), png);
    const before = sha256(await readFile(join(a, 'master.png')));
    const first = await prepare(options(a)), second = await prepare(options(b, 'second-plan'));
    const repeated = await prepare(options(a, 'repeat-plan'));
    expect(first.planned).toBe(2); expect(second.planned).toBe(2);
    expect(first.manifestSha256).toBe(repeated.manifestSha256);
    const manifest = parseManifest(JSON.parse(await readFile(join(first.out, 'manifest.json'), 'utf8')));
    expect(manifest.assets[0]).toEqual({ id: 'master.png', path: join(a, 'master.png'), sha256: before, approved: true, colorSpace: 'srgb' });
    expect(manifest.targets.map(target => target.background)).toEqual(['white', 'white']);
    expect(sha256(await readFile(join(a, 'master.png')))).toBe(before);
    const review = await readFile(join(first.out, 'review.txt'), 'utf8');
    expect(review).toContain('notes.txt: unsupported extension');
    expect(review).toContain('nested: subfolder (not traversed)');
    expect(review).toContain(first.manifestSha256);
  });

  it('refuses symlinked roots, parents, source files, skipped files and hardlinks', async () => {
    const input = await folder();
    await symlink(input, join(root, 'linked-root'));
    await expect(prepare(options(join(root, 'linked-root')))).rejects.toThrow('symlink');
    await expect(prepare({ ...options(input), out: join(root, 'linked-root', 'out') })).rejects.toThrow('symlink');
    await symlink(join(input, 'master.png'), join(input, 'link.txt'));
    await expect(prepare(options(input))).rejects.toThrow('link-or-special');
    await rm(join(input, 'link.txt'));
    await link(join(input, 'master.png'), join(input, 'other.png'));
    await expect(prepare(options(input))).rejects.toThrow('link-or-special');
  });

  it('refuses traversal, unsafe names, existing outputs, case aliases and output in selected root', async () => {
    const input = await folder();
    expect(() => localPath(join(root, 'x') + '/../originals')).toThrow('unsafe-local-path');
    for (const value of ['https://remote/image.png', 'folder/*', 'folder\\name', 'bad\nname']) expect(() => localPath(value)).toThrow();
    await expect(prepare({ ...options(input), out: join(input, 'new') })).rejects.toThrow('outside-source-root');
    const alias = join(root, 'ORIGINALS');
    if (await realpath(alias).catch(() => '') === await realpath(input)) {
      await expect(prepare({ ...options(input), out: join(alias, 'new') })).rejects.toThrow('outside-source-root');
    }
    await prepare(options(input));
    await expect(prepare(options(input))).rejects.toThrow('output-exists-or-case-collides');
    await expect(prepare(options(input, 'PREPARED'))).rejects.toThrow('output-exists-or-case-collides');
    await writeFile(join(input, 'bad$name.png'), png);
    await expect(prepare(options(input, 'another'))).rejects.toThrow('unsafe-or-ambiguous-name');
  });

  it('rejects normalized source collisions and duplicate target IDs before writing', async () => {
    const input = await folder();
    await expect(prepare({ ...options(input), sizes: ['Square=8x8', 'square=8x8'] })).rejects.toThrow('duplicate-target-name');
    expect(fold('Ａ.png')).toBe(fold('a.png'));
    await writeFile(join(input, 'Ａ.png'), png); await writeFile(join(input, 'a.png'), png);
    await expect(prepare(options(input))).rejects.toThrow('case-or-unicode-name-collision');
  });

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

  it('rejects invalid images, upscaling and excessive dimensions or planned counts', async () => {
    const input = await folder();
    await expect(prepare({ ...options(input), sizes: ['huge=4097x2'] })).rejects.toThrow('target-dimensions-limit');
    await expect(prepare({ ...options(input), sizes: ['huge=20x20'] })).rejects.toThrow('upscale-required');
    await expect(prepare({ ...options(input), sizes: Array.from({ length: 33 }, (_, i) => `s${i}=8x8`) })).rejects.toThrow('target-count-limit');
    await writeFile(join(input, 'bad.png'), 'not a PNG');
    await expect(prepare(options(input))).rejects.toThrow('source-byte-limit-or-truncated');
    await rm(join(input, 'bad.png'));
    for (let i = 0; i < 200; i++) await writeFile(join(input, `image-${i}.png`), png);
    await expect(prepare(options(input))).rejects.toThrow('source-or-planned-count-limit');
  });

  it('detects a replaced source during the audit/hash window', async () => {
    const input = await folder(), before = await snapshot(input);
    await writeFile(join(input, 'master.png'), Buffer.from(png).fill(0));
    await expect(unchanged(input, before)).rejects.toThrow('source-tree-changed-during-preparation');
  });
});
