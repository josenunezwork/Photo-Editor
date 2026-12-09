import { mkdtemp, mkdir, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { main } from './cli';
import { LIMITS, sha256, type Asset, type Manifest } from './contract';
import { runPack } from './pipeline';
import { outputIdentity } from './files';
import { verifyPack, verifyRows } from './verify';
import type { Report } from './report';

let root: string;
beforeEach(async () => { root = await realpath(await mkdtemp(join(tmpdir(), 'graphics-pack-'))); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

async function setup(): Promise<{ manifest: Manifest; path: string; sources: Buffer[] }> {
  const assets: Asset[] = [], sources: Buffer[] = [];
  for (let i = 0; i < 3; i++) {
    await mkdir(join(root, `source-${i}`));
    const width = i === 2 ? 2 : 12, height = i === 2 ? 2 : 8;
    const data = new Uint8Array(width * height * 4);
    for (let p = 0; p < data.length; p += 4) data.set([20 + i * 50, 80, 180, 255], p);
    const bytes = Buffer.from(encodeRgba8Png({ width, height, data })); sources.push(bytes);
    const path = `source-${i}/same.png`; await writeFile(join(root, path), bytes);
    assets.push({ id: ['../CON:<script>\\evil?', '..\\CON|script/evil*', 'too-small'][i]!, path, sha256: sha256(bytes), approved: true, colorSpace: 'srgb' });
  }
  const manifest: Manifest = { schemaVersion: 1, assets, targets: [
    { id: 'site / square?', width: 6, height: 6, background: 'white' },
    { id: 'Native:landscape', width: 12, height: 8, background: 'white' },
  ] };
  const path = join(root, 'pack.json'); await writeFile(path, JSON.stringify(manifest));
  return { manifest, path, sources };
}

describe('disk publication and independent receipts', () => {
  it('refuses saved manifest expansion before creating output or reading sources', async () => {
    const { path, manifest } = await setup();
    const fill = (pathLength: number): string => {
      manifest.assets = Array.from({ length: 200 }, (_, i) => ({
        ...manifest.assets[0]!, id: String(i), path: 'x'.repeat(pathLength), attribution: 'a'.repeat(2000),
      }));
      return JSON.stringify(manifest);
    };
    manifest.targets = [manifest.targets[0]!];
    // Fill the compact input to within one byte per asset of the limit, so the saved (indented, absolute-path)
    // form is over it whatever the temp folder's length is (short on Linux /tmp, long on macOS /private/var).
    const slack = LIMITS.manifestBytes - Buffer.byteLength(fill(3000));
    const input = fill(3000 + Math.floor(slack / 200));
    expect(Buffer.byteLength(input)).toBeLessThanOrEqual(LIMITS.manifestBytes);
    expect(LIMITS.manifestBytes - Buffer.byteLength(input)).toBeLessThan(200);
    await writeFile(path, input);
    await expect(runPack(path, join(root, 'oversize-manifest'))).rejects.toThrow('saved-manifest-byte-limit');
    expect(await readdir(root)).not.toContain('oversize-manifest');
  });
  it('refuses absolute source paths that cannot be replayed within the manifest schema', async () => {
    const { path, manifest } = await setup();
    manifest.assets = [{ ...manifest.assets[0]!, path: 'x'.repeat(4096) }];
    await writeFile(path, JSON.stringify(manifest));
    await expect(runPack(path, join(root, 'oversize-path'))).rejects.toThrow('schema: invalid text');
    expect(await readdir(root)).not.toContain('oversize-path');
  });
  it('produces a truthful partial pack, safe colliding names and navigable proof', async () => {
    const { path, manifest, sources } = await setup();
    const output = join(root, 'delivery'); const report = await runPack(path, output);
    expect(report).toMatchObject({ planned: 6, completed: 4, withheld: 2, status: 'partial' });
    expect(report.rows.slice(4).map(row => row.reason)).toEqual(['upscale-required', 'upscale-required']);
    const names = report.rows.flatMap(row => row.output ? [row.output] : []);
    expect(new Set(names).size).toBe(4);
    expect(names.every(name => /^[a-z0-9.-]+\.png$/u.test(name))).toBe(true);
    expect(await verifyPack(output)).toMatchObject({ status: 'partial', checkedOutputs: 4 });
    expect(await main(['--verify', output], () => undefined)).toBe(2);
    const proof = await readFile(join(output, 'proof.html'), 'utf8');
    expect(proof).toContain('4 / 6'); expect(proof).toContain('WITHHELD'); expect(proof).not.toContain('<script>');
    for (let i = 0; i < manifest.assets.length; i++) expect(await readFile(join(root, manifest.assets[i]!.path))).toEqual(sources[i]);
    expect((await readdir(output)).some(name => name.endsWith('.pending'))).toBe(false);
  });
  it('returns zero only for complete, verified output and protects repeated runs', async () => {
    const { path, manifest } = await setup(); manifest.assets.pop(); await writeFile(path, JSON.stringify(manifest));
    const output = join(root, 'delivery');
    expect(await main(['--manifest', path, '--out', output], () => undefined)).toBe(0);
    const before = await readFile(join(output, 'verification.json'));
    expect(await main(['--manifest', path, '--out', output], () => undefined)).toBe(1);
    expect(await readFile(join(output, 'verification.json'))).toEqual(before);
    const saved = JSON.parse(await readFile(join(output, 'manifest.json'), 'utf8')) as Manifest;
    expect(saved.assets[0]!.path).toBe(join(root, manifest.assets[0]!.path));
    expect(await main(['--manifest', join(output, 'manifest.json'), '--out', join(root, 'retry')], () => undefined)).toBe(0);
    expect(await main(['--verify', output], () => undefined)).toBe(0);
  });
  it('withholds hash mismatches and rejects existing files and symlink parents', async () => {
    const { path, manifest } = await setup();
    await writeFile(join(root, manifest.assets[0]!.path), 'changed');
    const report = await runPack(path, join(root, 'partial'));
    expect(report.rows[0]?.reason).toBe('source-sha256-mismatch');
    await symlink(root, join(root, 'alias'));
    expect(await main(['--manifest', path, '--out', join(root, 'alias', 'output')], () => undefined)).toBe(1);
    expect(await main(['--manifest', path, '--out', path], () => undefined)).toBe(1);
    await symlink(join(root, manifest.assets[1]!.path), join(root, 'alias.png'));
    manifest.assets = [{ ...manifest.assets[1]!, path: 'alias.png' }]; await writeFile(path, JSON.stringify(manifest));
    const linkReport = await runPack(path, join(root, 'source-link'));
    expect(linkReport.completed).toBe(0); expect(linkReport.rows[0]?.reason).toContain('symlink-refused');
  });
  it('refuses interrupted output, extra files, tampering and output symlinks', async () => {
    const { path } = await setup(); const output = join(root, 'delivery');
    const report = await runPack(path, output);
    await writeFile(join(output, 'extra.png'), 'stray');
    await expect(verifyPack(output)).rejects.toThrow(/file-set/u);
    await rm(join(output, 'extra.png'));
    const name = report.rows[0]!.output!; const saved = await readFile(join(output, name));
    await writeFile(join(output, name), saved.subarray(0, -1));
    await expect(verifyPack(output)).rejects.toThrow(/digest/u);
    await rm(join(output, name)); await symlink(join(root, 'source-0/same.png'), join(output, name));
    await expect(verifyPack(output)).rejects.toThrow(/symlink/u);
    await rm(join(output, name)); await writeFile(join(output, name), saved);
    await rm(join(output, 'COMPLETE.json'));
    expect(await main(['--verify', output], () => undefined)).toBe(1);
  });
  it('consumes recomputable disk checks and bounded historical oracle evidence', async () => {
    const { path } = await setup(), output = join(root, 'evidence');
    const original = await runPack(path, output), folder = await outputIdentity(output);
    for (const [key, value] of [['paddingPixels', -1], ['nonWhitePixels', -1], ['opaquePixels', 0], ['oracleSamples', 0], ['oracleMaxError', 2]] as const) {
      const report: Report = structuredClone(original);
      report.rows[0]!.checks![key] = value;
      await writeFile(join(output, 'report.json'), JSON.stringify(report));
      await expect(verifyRows(folder)).rejects.toThrow('output-check-evidence-mismatch');
    }
    await writeFile(join(output, 'report.json'), JSON.stringify(original));
    await expect(verifyRows(folder)).resolves.toMatchObject({ checkedOutputs: 4 });
  });
  it('rechecks white padding even when encoded and pixel hashes are recomputed', async () => {
    const { path } = await setup(), output = join(root, 'padding-tamper');
    const report = await runPack(path, output), row = report.rows[0]!, target = { width: 6, height: 6 };
    const pixels = new Uint8Array(6 * 6 * 4).fill(255);
    pixels.set([12, 34, 56, 255], 0);
    const encoded = encodeRgba8Png({ ...target, data: pixels });
    await writeFile(join(output, row.output!), encoded);
    row.outputSha256 = sha256(encoded); row.bytes = encoded.length; row.checks!.pixelSha256 = sha256(pixels);
    await writeFile(join(output, 'report.json'), JSON.stringify(report));
    await expect(verifyRows(await outputIdentity(output))).rejects.toThrow('padding-pixel-mismatch');
  });
  it('detects saved manifest tamper and documents source-independent disk verification', async () => {
    const { path, manifest } = await setup(), output = join(root, 'manifest-tamper');
    await runPack(path, output);
    await writeFile(join(root, manifest.assets[0]!.path), 'source changed after delivery');
    await expect(verifyPack(output)).resolves.toMatchObject({ checkedOutputs: 4 });
    const saved = await readFile(join(output, 'manifest.json'));
    await writeFile(join(output, 'manifest.json'), Buffer.concat([saved, Buffer.from(' ')]));
    await expect(verifyPack(output)).rejects.toThrow('file-digest-mismatch: manifest.json');
  });
});
