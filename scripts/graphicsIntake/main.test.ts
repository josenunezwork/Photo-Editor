import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { link, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { caseName, LIMITS, parseManifest, sha256 } from '../graphicsPack/contract';
import { crc32 } from '../graphicsPack/decode';
import * as packFiles from '../graphicsPack/files';
import * as packRender from '../graphicsPack/render';
import { HELP, plannedSummary, withheldSummary } from './copy';
import { main, parseArgs } from './main';
import { prepare, type Options } from './prepare';
import { fold, localPath, MAX_ENTRIES, namesIn, snapshot, unchanged } from './paths';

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

function withGamma(bytes: Uint8Array): Buffer {
  const chunk = Buffer.alloc(16);
  chunk.writeUInt32BE(4); chunk.write('gAMA', 4); chunk.writeUInt32BE(45455, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, 12)), 12);
  return Buffer.concat([bytes.subarray(0, 33), chunk, bytes.subarray(33)]);
}

describe.each([false, true])('operator intake (allowHeld=%s)', allowHeld => {
  const options = (path: string, out?: string): Options => baseOptions(path, out, allowHeld);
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
    expect(parseArgs(['folder', input, '--size', 's=8x8', '--out', 'one', '--allow-held']).allowHeld).toBe(true);
  });

  it('prepares two distinct folders deterministically with same-basename identities and skipped files', async () => {
    const a = await folder('Café 東京'), b = await folder('second');
    await writeFile(join(a, 'notes.txt'), 'not an image'); await mkdir(join(a, 'nested'));
    await writeFile(join(a, 'nested', 'master.png'), png);
    const before = sha256(await readFile(join(a, 'master.png')));
    const first = await prepare(options(a)), second = await prepare(options(b, 'second-plan'));
    const repeated = await prepare(options(a, 'repeat-plan'));
    expect(first.planned).toBe(2); expect(second.planned).toBe(2);
    expect(first.eligible).toBe(2); expect(first.predictedWithheld).toBe(0);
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
    await expect(prepare({ ...options(input), allowHeld: false, sizes: ['huge=20x20'] })).rejects.toThrow('upscale-required');
    await expect(prepare({ ...options(input), sizes: Array.from({ length: 33 }, (_, i) => `s${i}=8x8`) })).rejects.toThrow('target-count-limit');
    await writeFile(join(input, 'bad.png'), 'not a PNG');
    await expect(prepare(options(input))).rejects.toThrow('source-byte-limit-or-truncated');
    await rm(join(input, 'bad.png'));
    for (let i = 0; i < 200; i++) await writeFile(join(input, `image-${i}.png`), png);
    await expect(prepare(options(input))).rejects.toThrow('source-or-planned-count-limit');
  });

  it('keeps per-source byte and dimension failures fatal', async () => {
    const input = await folder(), path = join(input, 'master.png');
    await truncate(path, LIMITS.sourceBytes + 1);
    await expect(prepare(options(input))).rejects.toThrow(/byte|size/);
    const oversized = withGamma(png);
    oversized.writeUInt32BE(LIMITS.sourceSide + 1, 16);
    oversized.writeUInt32BE(crc32(oversized.subarray(12, 29)), 29);
    await writeFile(path, oversized);
    await expect(prepare(options(input))).rejects.toThrow('source-dimensions-limit');
    await expect(lstat(options(input).out)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('detects a replaced source during the audit/hash window', async () => {
    const input = await folder(), before = await snapshot(input);
    await writeFile(join(input, 'master.png'), Buffer.from(png).fill(0));
    await expect(unchanged(input, before)).rejects.toThrow('source-tree-changed-during-preparation');
  });
});

describe('deliberate partial preparation', () => {
  it('retains the small source and every target, reports three eligible pairs and one explicit hold', async () => {
    const input = await folder(); await rm(join(input, 'master.png'));
    const originals = new Map<string, Uint8Array>();
    for (const size of [64, 300]) {
      const bytes = encodeRgba8Png({ width: size, height: size, data: new Uint8Array(size * size * 4).fill(255) });
      originals.set(`image-${size}.png`, bytes); await writeFile(join(input, `image-${size}.png`), bytes);
    }
    const args = ['folder', input, '--size', 'small=32x32', '--size', 'large=128x128', '--out', join(root, 'partial'), '--approved-srgb-white'];
    expect(await main(args, () => {})).toBe(1);
    await expect(lstat(join(root, 'partial'))).rejects.toMatchObject({ code: 'ENOENT' });
    const lines: string[] = [];
    expect(await main([...args, '--allow-held'], line => lines.push(line))).toBe(2);
    const manifest = parseManifest(JSON.parse(await readFile(join(root, 'partial/manifest.json'), 'utf8')));
    expect(manifest.assets).toHaveLength(2); expect(manifest.targets).toHaveLength(2);
    const ai = manifest.assets.findIndex(asset => asset.id === 'image-64.png');
    const hold = { source: 'image-64.png', target: 'large', reason: 'upscale-required',
      output: caseName(manifest.assets[ai]!, manifest.targets[1]!, ai, 1) };
    const review = await readFile(join(root, 'partial/review.txt'), 'utf8');
    for (const output of [review, lines.join('\n')]) {
      expect(output).toContain(plannedSummary(4, 3, 1)); expect(output).toContain(withheldSummary(hold));
    }
    for (const asset of manifest.assets) {
      expect(asset.sha256).toBe(sha256(originals.get(asset.id)!));
      expect(await readFile(asset.path)).toEqual(Buffer.from(originals.get(asset.id)!));
    }
  });

  it('hash-binds metadata holds for every target and keeps surfaced checksum/target errors fatal', async () => {
    const input = await folder(), bytes = withGamma(png);
    await writeFile(join(input, 'metadata.png'), bytes);
    await expect(prepare(baseOptions(input))).rejects.toThrow('png-colour-orientation-animation-unsupported: gAMA');
    const result = await prepare(baseOptions(input, 'partial', true));
    expect(result.planned).toBe(4); expect(result.eligible).toBe(2); expect(result.predictedWithheld).toBe(2);
    expect(result.withheld.map(row => [row.source, row.target, row.reason])).toEqual([
      ['metadata.png', 'square', 'png-colour-orientation-animation-unsupported: gAMA'],
      ['metadata.png', 'wide', 'png-colour-orientation-animation-unsupported: gAMA'],
    ]);
    const manifest = parseManifest(JSON.parse(await readFile(join(result.out, 'manifest.json'), 'utf8')));
    expect(manifest.assets.find(asset => asset.id === 'metadata.png')?.sha256).toBe(sha256(bytes));
    await rm(join(input, 'master.png'));
    await expect(prepare({ ...baseOptions(input, 'bad-target', true), sizes: ['huge=4097x2'] })).rejects.toThrow('target-dimensions-limit');
    const allHeld = await prepare(baseOptions(input, 'all-held', true));
    expect(allHeld.eligible).toBe(0); expect(allHeld.predictedWithheld).toBe(2);
    const uncheckedTail = bytes.subarray(0, 49);
    await writeFile(join(input, 'metadata.png'), uncheckedTail);
    const tailHeld = await prepare(baseOptions(input, 'unchecked-tail', true));
    expect(tailHeld.eligible).toBe(0); expect(tailHeld.predictedWithheld).toBe(2);
    const tailManifest = parseManifest(JSON.parse(await readFile(join(tailHeld.out, 'manifest.json'), 'utf8')));
    expect(tailManifest.assets[0]!.sha256).toBe(sha256(uncheckedTail));
    bytes[45] = bytes[45]! ^ 1;
    await writeFile(join(input, 'metadata.png'), bytes);
    await expect(prepare(baseOptions(input, 'malformed', true))).rejects.toThrow('png-invalid-chunk-or-checksum');
  });

  it.each(['resample-work-or-memory-limit', 'unclassified-fit-refusal'])('keeps %s fatal with the opt-in', async message => {
    const input = await folder();
    vi.spyOn(packRender, 'planFit').mockImplementation(() => { throw new Error(message); });
    await expect(prepare(baseOptions(input, 'fatal', true))).rejects.toThrow(message);
    await expect(lstat(join(root, 'fatal'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('never classifies a bounded-read failure as a metadata hold', async () => {
    const input = await folder(), message = 'png-colour-orientation-animation-unsupported: gAMA';
    vi.spyOn(packFiles, 'readBounded').mockRejectedValue(new Error(message));
    await expect(prepare(baseOptions(input, 'read-error', true))).rejects.toThrow(message);
    await expect(lstat(join(root, 'read-error'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('keeps the full planned count and disk budget even when every source has a metadata hold', async () => {
    const input = await folder(); await rm(join(input, 'master.png'));
    for (let i = 0; i < 200; i++) await writeFile(join(input, `metadata-${i}.png`), withGamma(png));
    await expect(prepare({ ...baseOptions(input, 'disk-limit', true), sizes: ['large=4000x2000'] })).rejects.toThrow('batch-disk-limit');
    await expect(prepare({ ...baseOptions(input, 'row-limit', true), sizes: Array.from({ length: 6 }, (_, i) => `s${i}=8x8`) })).rejects.toThrow('source-or-planned-count-limit');
    for (const out of ['disk-limit', 'row-limit']) await expect(lstat(join(root, out))).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
