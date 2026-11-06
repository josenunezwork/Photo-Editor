import { mkdtemp, mkdir, readFile, writeFile, readdir, rm, realpath, link, symlink, truncate } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sha256 } from '../graphicsPack/contract';
import * as images from '../studioAssets/images';
import { args } from './args';
import { category, Refusal } from './contract';
import { normalize, verify } from './main';
import { exif, photo, prepend, segment } from './fixtures.test-support';

const roots: string[] = [];
async function workspace() {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'camera-test-')); roots.push(root);
  const input = join(root, 'input'); await mkdir(input);
  return { root, input, out: join(root, 'output'), assumeSrgb: true, allowHeld: false };
}
afterEach(async () => { vi.restoreAllMocks(); for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });
describe('local folder workflow', () => {
  it('preserves stems, original identity and every produced artifact under fresh verification', async () => {
    const { root: _root, ...options } = await workspace();
    const source = prepend(photo(), exif(6)); await writeFile(join(options.input, 'SKU 123-A.jpg'), source);
    const report = await normalize(options);
    expect(report.delivered).toBe(1); expect(report.newlyAdmitted).toBe(1);
    expect(await readdir(join(options.out, 'deliverables'))).toEqual(['SKU 123-A.png']);
    expect(sha256(await readFile(join(options.input, 'SKU 123-A.jpg')))).toBe(sha256(source));
    expect(await verify(options.out)).toEqual(report);
    for (const name of ['report.json', 'proof.html', 'receipt.json']) {
      expect((await readFile(join(options.out, name), 'utf8')).includes(options.input)).toBe(false);
    }
    await writeFile(join(options.out, 'deliverables/SKU 123-A.png'), Buffer.from('modified'));
    await expect(verify(options.out)).rejects.toThrow();
  });
  it('refuses strict known holds before output and produces deliberate partial subset', async () => {
    const { root: _root, ...options } = await workspace(), original = photo();
    await writeFile(join(options.input, 'good.jpg'), original);
    await writeFile(join(options.input, 'empty.jpg'), Buffer.alloc(0));
    await writeFile(join(options.input, 'held.jpg'), prepend(original, segment(0xe2, Buffer.from('ICC_PROFILE\0PRIVATE-ICC'))));
    await expect(normalize(options)).rejects.toThrow('strict-preflight-held');
    await expect(readdir(options.out)).rejects.toThrow();
    const report = await normalize({ ...options, allowHeld: true });
    expect([report.delivered, report.held, report.alreadyEligible]).toEqual([1, 2, 1]);
    expect((await readFile(join(options.out, 'report.json'), 'utf8'))).not.toContain('PRIVATE-ICC');
    expect(await verify(options.out)).toEqual(report);
  });
  it('refuses basename collisions, links, output overlap and source tampering', async () => {
    const { root, ...options } = await workspace();
    const a = join(options.input, 'sku.jpg'); await writeFile(a, photo());
    await writeFile(join(options.input, 'SKU.jpeg'), photo());
    await expect(normalize(options)).rejects.toThrow('output-basename-collision');
    await rm(join(options.input, 'SKU.jpeg'));
    await expect(normalize({ ...options, out: join(options.input, 'nested') })).rejects.toThrow();
    await link(a, join(root, 'hardlink.jpg'));
    await expect(normalize(options)).rejects.toThrow();
    await rm(join(root, 'hardlink.jpg'));
    await symlink(a, join(options.input, 'linked.jpg'));
    await expect(normalize(options)).rejects.toThrow();
    await rm(join(options.input, 'linked.jpg'));
    await normalize(options); await writeFile(a, Buffer.from('changed'));
    await expect(verify(options.out)).rejects.toThrow();
  });
  it('keeps CLI errors categorical and rejects operator input independently of image holds', () => {
    for (const argv of [[], ['normalize'], ['verify', '--out', 'x', '--assume-srgb'], ['normalize', '--input', 'x', '--out', 'y', '--profile', 'secret'],
      ['normalize', '--input', 'x', '--out', 'y', '--assume-srgb', '--assume-srgb']]) expect(() => args(argv)).toThrow();
    expect(category(new Error('/private/secret/path metadata-value'))).toBe('file-integrity-or-operation-refused');
    expect(category(new Refusal('embedded-icc-or-app2-unsupported'))).toBe('embedded-icc-or-app2-unsupported');
  });
  it('does not complete or deliver a lossless PNG that exceeds downstream source admission', async () => {
    const { root: _root, ...options } = await workspace();
    await writeFile(join(options.input, 'noise.jpg'), photo());
    vi.spyOn(images, 'encoded').mockResolvedValueOnce(new Uint8Array(32 * 1024 ** 2 + 1));
    await expect(normalize({ ...options, allowHeld: true })).rejects.toThrow('delivery-held-or-empty');
    expect(await readdir(join(options.out, 'deliverables'))).toEqual([]);
    await expect(readFile(join(options.out, 'COMPLETE.json'))).rejects.toThrow();
    expect((await readFile(join(options.out, 'report.json'), 'utf8'))).toContain('downstream-png-admission-refused');
  });
  it('refuses source byte and entry limits before allocating or rendering', async () => {
    const { root: _root, ...options } = await workspace();
    const source = join(options.input, 'large.jpg');
    await writeFile(source, Buffer.alloc(0)); await truncate(source, 32 * 1024 ** 2 + 1);
    await expect(normalize(options)).rejects.toThrow('source-byte-limit');
    await expect(readdir(options.out)).rejects.toThrow();
    await rm(source);
    await Promise.all(Array.from({ length: 201 }, (_, i) => writeFile(join(options.input, `sku-${i}.jpg`), Buffer.alloc(0))));
    await expect(normalize(options)).rejects.toThrow('source-count-limit');
    await expect(readdir(options.out)).rejects.toThrow();
  });
});
