import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { unzipSync } from 'fflate';
import { afterEach, describe, expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import type { Options } from './args';
import {
  CATALOGUE_PACKAGE_USAGE,
  formatCataloguePackageSummary,
  packageCatalogueRelease,
  parseCataloguePackageArgs,
  runCataloguePackageCommand,
} from './cataloguePackage';
import type { MethodRunRow } from './methodRun';
import { runCatalogueRelease } from './release';

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

type Rgb = readonly [number, number, number];
const WHITE: Rgb = [255, 255, 255];

function makePng(fg: Rgb): Uint8Array {
  const size = 24;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const c = x >= 6 && x < 18 && y >= 6 && y < 18 ? fg : WHITE;
      const p = (y * size + x) * 4;
      data[p] = c[0];
      data[p + 1] = c[1];
      data[p + 2] = c[2];
      data[p + 3] = 255;
    }
  }
  return encodeRgba8Png({ width: size, height: size, data });
}

function makeFakeJpeg(tag: string): Uint8Array {
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(tag, 'utf8'), Buffer.from([0xff, 0xd9])]);
}

const sha = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');

async function tempRoot(prefix = 'catalogue-package-test-'): Promise<string> {
  await mkdir('.tmp', { recursive: true });
  const root = resolve(await mkdtemp(`.tmp/${prefix}`));
  roots.push(root);
  return root;
}

async function put(folder: string, name: string, bytes: Uint8Array | string) {
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, name), bytes);
  return { path: name, sha256: sha(bytes) };
}

interface StubSpec {
  prepare?: readonly string[];
  method?: readonly string[];
  outline?: readonly string[];
}

function releasePorts(spec: StubSpec) {
  const prepareSet = new Set(spec.prepare ?? []);
  const methodSet = new Set(spec.method ?? []);
  const outlineSet = new Set(spec.outline ?? []);
  return {
    prepare: async (options: Options) => {
      const { listings } = JSON.parse(await readFile(options.listings, 'utf8')) as {
        listings: { id: string; images: { path: string }[] }[];
      };
      const rows = [];
      for (const listing of listings) {
        const source = listing.images[0]!.path;
        const approved = prepareSet.has(source);
        const outputs = approved
          ? [await put(options.out, `${listing.id}-1.jpg`, makeFakeJpeg(`prepare:${source}`))]
          : [];
        rows.push({
          sourceImage: source,
          listingId: listing.id,
          imageId: source,
          status: approved ? 'prepared' as const : 'held' as const,
          complete: true,
          approvedForRelease: approved,
          sourceSha256: sha(await readFile(join(options.assets, source))),
          outputs,
          exceptions: approved ? [] : [{ reason: 'components', blocking: true }],
        });
      }
      return rows;
    },
    method: async ({ sources, out, input, mattes }: {
      sources?: readonly string[];
      out: string;
      input: string;
      mattes?: string;
    }): Promise<MethodRunRow[]> => {
      const rows: MethodRunRow[] = [];
      const activeSet = mattes ? outlineSet : methodSet;
      for (const source of sources ?? []) {
        const stem = source.replace(/\.[^.]+$/u, '');
        const outputs = activeSet.has(source)
          ? [
              { ...await put(out, `${stem}-result.png`, makePng(mattes ? [20, 140, 80] : [160, 40, 40])), verified: true as const },
              { ...await put(out, `${stem}-result.gimpshop`, `gimpshop:${source}`), verified: true as const },
            ]
          : [];
        rows.push({
          source,
          status: outputs.length ? 'written' : 'needs-check',
          failures: outputs.length ? [] : ['not-separated'],
          sourceSha256: sha(await readFile(join(input, source))),
          originalUnchanged: true,
          outputs,
        });
      }
      return rows;
    },
    ...(outlineSet.size
      ? {
          outline: async ({ out }: { input: string; out: string; rows: readonly MethodRunRow[]; capMicros: number; maxPhotos?: number }) => ({
            admittedSources: [...outlineSet],
            mattes: join(out, 'outline', 'mattes'),
            summary: {
              model: 'stub-outline',
              revision: 'v1',
              eligible: outlineSet.size,
              sent: outlineSet.size,
              admitted: outlineSet.size,
              refused: 0,
              failed: 0,
              cached: 0,
              notSent: 0,
              spend: { capMicros: 500_000, reservePerPhotoMicros: 50_000, thisRunMicros: 40_000, ledgerMicros: 40_000 },
              photos: [...outlineSet].map(source => ({ source, status: 'admitted' as const })),
            },
          }),
        }
      : {}),
  };
}

async function createFlatRelease(files: Record<string, Uint8Array | string>, spec: StubSpec) {
  const root = await tempRoot();
  const input = join(root, 'input');
  await mkdir(input, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    await writeFile(join(input, name), content);
  }
  const out = join(root, 'release');
  await runCatalogueRelease(
    {
      input,
      out,
      jobs: 1,
      concurrency: 1,
      ...(spec.outline?.length ? { paidOutlineCapMicros: 500_000 } : {}),
    },
    releasePorts(spec),
  );
  return { root, input, out };
}

describe('catalogue:package', () => {
  it('packages a flat release into --dir under original relative names with real output extensions and skips .gimpshop by default', async () => {
    const { root, out } = await createFlatRelease(
      {
        'mug.jpg': makePng([10, 20, 30]),
        'lamp.jpg': makePng([40, 50, 60]),
        'vase.png': makePng([70, 80, 90]),
      },
      { prepare: ['mug.jpg', 'vase.png'], method: ['lamp.jpg'] },
    );
    const releaseBefore = (await readdir(out)).sort();
    const dest = join(root, 'packaged');

    const result = await packageCatalogueRelease({ release: out, dir: dest });
    expect(result).toMatchObject({
      schema: 'catalogue-package-v1',
      localOnly: true,
      providerRequests: 0,
      providerSpend: 0,
      mode: 'dir',
      folders: ['.'],
      count: 3,
      released: 3,
      held: 0,
      skippedPhotos: 0,
      packagedFiles: 3,
      byRoute: { prepare: 2, method: 1, outline: 0 },
      byFormat: { jpg: 2, png: 1 },
      includeGimpshop: false,
      exitCode: 0,
    });
    expect(result.sha256).toBeUndefined();
    expect((await readdir(dest)).sort()).toEqual(['lamp.png', 'mug.jpg', 'vase.jpg']);
    expect(await readFile(join(dest, 'mug.jpg'))).toEqual(await readFile(join(out, 'prepared', 'product-2-1.jpg')));
    expect(await readFile(join(dest, 'vase.jpg'))).toEqual(await readFile(join(out, 'prepared', 'product-3-1.jpg')));
    expect(await readFile(join(dest, 'lamp.png'))).toEqual(await readFile(join(out, 'method', 'lamp-result.png')));
    expect((await readdir(out)).sort()).toEqual(releaseBefore);
    expect(formatCataloguePackageSummary(result)).toContain('Packaged 3 of 3 photos');
    expect(formatCataloguePackageSummary(result)).toContain('2 prepare, 1 method; 2 jpg, 1 png; exit 0');
  });

  it('packages a partial release (including outline route) into --file ZIP with exit 2 and supports --include-gimpshop', async () => {
    const { root, out } = await createFlatRelease(
      {
        'a.jpg': makePng([10, 20, 30]),
        'b.jpg': makePng([40, 50, 60]),
        'c.jpg': makePng([70, 80, 90]),
        'd.jpg': makePng([100, 110, 120]),
      },
      { prepare: ['a.jpg'], method: ['b.jpg'], outline: ['c.jpg'] },
    );
    const zipPath = join(root, 'catalogue.zip');
    const result = await packageCatalogueRelease({ release: out, file: zipPath });
    expect(result).toMatchObject({
      mode: 'zip',
      count: 4,
      released: 3,
      held: 1,
      packagedFiles: 3,
      byRoute: { prepare: 1, method: 1, outline: 1 },
      byFormat: { jpg: 1, png: 2 },
      includeGimpshop: false,
      exitCode: 2,
    });
    const archiveBytes = await readFile(zipPath);
    expect(result.sha256).toBe(sha(archiveBytes));
    expect(result.bytes).toBe(archiveBytes.byteLength);
    const unpacked = unzipSync(archiveBytes);
    expect(Object.keys(unpacked).sort()).toEqual(['a.jpg', 'b.png', 'c.png']);
    expect(Buffer.from(unpacked['b.png']!)).toEqual(await readFile(join(out, 'method', 'b-result.png')));
    expect(Buffer.from(unpacked['c.png']!)).toEqual(await readFile(join(out, 'outline', 'method', 'c-result.png')));

    const zipWithProjects = join(root, 'catalogue-with-projects.zip');
    const withSidecars = await packageCatalogueRelease({ release: out, file: zipWithProjects, includeGimpshop: true });
    expect(withSidecars.includeGimpshop).toBe(true);
    expect(withSidecars.packagedFiles).toBe(5);
    const unpackedSidecars = unzipSync(await readFile(zipWithProjects));
    expect(Object.keys(unpackedSidecars).sort()).toEqual(['a.jpg', 'b.gimpshop', 'b.png', 'c.gimpshop', 'c.png']);
    expect(Buffer.from(unpackedSidecars['b.gimpshop']!).toString('utf8')).toBe('gimpshop:b.jpg');
    expect(formatCataloguePackageSummary(withSidecars)).toContain('2 gimpshop; 1 held; exit 2');
  });

  it('packages a recursive release-tree.json preserving relative subfolders into both --dir and --file', async () => {
    const root = await tempRoot();
    const input = join(root, 'input');
    await mkdir(join(input, 'a'), { recursive: true });
    await mkdir(join(input, 'b', 'nested'), { recursive: true });
    await writeFile(join(input, 'root.jpg'), makePng([10, 20, 30]));
    await writeFile(join(input, 'a', 'mug.jpg'), makePng([40, 50, 60]));
    await writeFile(join(input, 'a', 'held.jpg'), makePng([70, 80, 90]));
    await writeFile(join(input, 'b', 'nested', 'lamp.jpg'), makePng([100, 110, 120]));
    await writeFile(join(input, 'b', 'nested', 'unsupported.tif'), 'tiff');

    const releaseOut = join(root, 'release');
    await runCatalogueRelease(
      { input, out: releaseOut, jobs: 1, concurrency: 1, recursive: true },
      releasePorts({ prepare: ['root.jpg', 'lamp.jpg'], method: ['mug.jpg'] }),
    );

    const dirOut = join(root, 'packaged-tree');
    const dirResult = await packageCatalogueRelease({ release: releaseOut, dir: dirOut });
    expect(dirResult).toMatchObject({
      mode: 'dir',
      folders: ['.', 'a', 'b/nested'],
      count: 4,
      released: 3,
      held: 1,
      skippedPhotos: 1,
      exitCode: 2,
    });
    expect(dirResult.files.map(entry => entry.name)).toEqual(['root.jpg', 'a/mug.png', 'b/nested/lamp.jpg']);
    expect(await readFile(join(dirOut, 'a', 'mug.png'))).toEqual(await readFile(join(releaseOut, 'a', 'method', 'mug-result.png')));
    expect(await readFile(join(dirOut, 'b', 'nested', 'lamp.jpg'))).toEqual(
      await readFile(join(releaseOut, 'b', 'nested', 'prepared', 'product-1-1.jpg')),
    );

    const zipOut = join(root, 'packaged-tree.zip');
    const zipResult = await packageCatalogueRelease({ release: releaseOut, file: zipOut });
    expect(zipResult.exitCode).toBe(2);
    expect(Object.keys(unzipSync(await readFile(zipOut)))).toEqual(['root.jpg', 'a/mug.png', 'b/nested/lamp.jpg']);
  });

  it('applies --sku-map on recursive releases and rejects invalid, missing, duplicate or symlinked maps', async () => {
    const root = await tempRoot();
    const input = join(root, 'input');
    await mkdir(join(input, 'lockers'), { recursive: true });
    await mkdir(join(input, 'mailboxes'), { recursive: true });
    await writeFile(join(input, 'lockers', 'photo.jpg'), makePng([10, 20, 30]));
    await writeFile(join(input, 'lockers', 'held.jpg'), makePng([40, 50, 60]));
    await writeFile(join(input, 'mailboxes', 'photo.jpg'), makePng([70, 80, 90]));
    const releaseOut = join(root, 'release');
    await runCatalogueRelease(
      { input, out: releaseOut, jobs: 1, concurrency: 1, recursive: true },
      releasePorts({ prepare: ['photo.jpg'], method: [] }),
    );
    // Re-release mailboxes with Method by writing a fresh release where lockers=prepare and mailboxes=method.
    const releaseMixed = join(root, 'release-mixed');
    let folderCalls = 0;
    await runCatalogueRelease(
      { input, out: releaseMixed, jobs: 1, concurrency: 1, recursive: true },
      {
        prepare: async (options: Options) => {
          folderCalls++;
          return releasePorts({ prepare: folderCalls === 1 ? ['photo.jpg'] : [] }).prepare(options);
        },
        method: releasePorts({ method: ['photo.jpg'] }).method,
      },
    );

    const skuMap = join(root, 'sku-map.json');
    await writeFile(skuMap, JSON.stringify({
      'lockers/photo.jpg': 'LKR-001',
      'lockers/held.jpg': 'LKR-HELD',
      'mailboxes/photo.jpg': 'MBX-001',
    }));
    const zipOut = join(root, 'skus.zip');
    const result = await packageCatalogueRelease({ release: releaseMixed, file: zipOut, skuMap });
    expect(result.exitCode).toBe(2);
    expect(result.files.map(entry => ({ source: entry.source, name: entry.name, sku: entry.sku }))).toEqual([
      { source: 'lockers/photo.jpg', name: 'LKR-001.jpg', sku: 'LKR-001' },
      { source: 'mailboxes/photo.jpg', name: 'MBX-001.png', sku: 'MBX-001' },
    ]);
    expect(Object.keys(unzipSync(await readFile(zipOut)))).toEqual(['LKR-001.jpg', 'MBX-001.png']);

    const badZip = join(root, 'bad.zip');
    await writeFile(skuMap, JSON.stringify({ 'lockers/photo.jpg': 'LKR-001' }));
    await expect(packageCatalogueRelease({ release: releaseMixed, file: badZip, skuMap })).rejects.toThrow('Missing --sku-map SKU');

    await writeFile(skuMap, JSON.stringify({
      'lockers/photo.jpg': 'LKR-001',
      'mailboxes/photo.jpg': 'MBX-001',
      'unknown.jpg': 'UNK-001',
    }));
    await expect(packageCatalogueRelease({ release: releaseMixed, file: badZip, skuMap })).rejects.toThrow('Unknown --sku-map source');

    await writeFile(skuMap, JSON.stringify({ 'lockers/photo.jpg': 'SAME', 'mailboxes/photo.jpg': 'same' }));
    await expect(packageCatalogueRelease({ release: releaseMixed, file: badZip, skuMap })).rejects.toThrow('Duplicate --sku-map SKU');

    await writeFile(skuMap, JSON.stringify({ 'lockers/photo.jpg': 'CON', 'mailboxes/photo.jpg': 'MBX-001' }));
    await expect(packageCatalogueRelease({ release: releaseMixed, file: badZip, skuMap })).rejects.toThrow('Invalid portable SKU');

    await writeFile(skuMap, '{"lockers/photo.jpg":"A","lockers/photo.jpg":"B","mailboxes/photo.jpg":"C"}');
    await expect(packageCatalogueRelease({ release: releaseMixed, file: badZip, skuMap })).rejects.toThrow('unique source paths');

    const linkMap = join(root, 'sku-link.json');
    await writeFile(skuMap, JSON.stringify({ 'lockers/photo.jpg': 'LKR-001', 'mailboxes/photo.jpg': 'MBX-001' }));
    await symlink(skuMap, linkMap);
    await expect(packageCatalogueRelease({ release: releaseMixed, file: badZip, skuMap: linkMap })).rejects.toThrow();
    await expect(readFile(badZip)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('refuses hash mismatches without creating --dir or --file and checks .gimpshop only when included', async () => {
    const { root, out } = await createFlatRelease(
      { 'a.jpg': makePng([10, 20, 30]), 'b.jpg': makePng([40, 50, 60]) },
      { prepare: ['a.jpg'], method: ['b.jpg'] },
    );
    await writeFile(join(out, 'method', 'b-result.gimpshop'), 'tampered sidecar');
    // Default skips .gimpshop, so packaging still succeeds.
    const cleanDir = join(root, 'clean-dir');
    const clean = await packageCatalogueRelease({ release: out, dir: cleanDir });
    expect(clean.packagedFiles).toBe(2);
    // Including .gimpshop catches the tampered sidecar and creates nothing.
    const sidecarDir = join(root, 'sidecar-dir');
    await expect(packageCatalogueRelease({ release: out, dir: sidecarDir, includeGimpshop: true }))
      .rejects.toThrow('Output hash mismatch');
    await expect(readdir(sidecarDir)).rejects.toMatchObject({ code: 'ENOENT' });

    // Tamper with a released image: both --dir and --file refuse and write nothing.
    await writeFile(join(out, 'method', 'b-result.png'), makePng([0, 0, 0]));
    const tamperedDir = join(root, 'tampered-dir');
    const tamperedZip = join(root, 'tampered.zip');
    await expect(packageCatalogueRelease({ release: out, dir: tamperedDir })).rejects.toThrow('Output hash mismatch');
    await expect(packageCatalogueRelease({ release: out, file: tamperedZip })).rejects.toThrow('Output hash mismatch');
    await expect(readdir(tamperedDir)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(readFile(tamperedZip)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('refuses incomplete releases, empty releases, target collisions, overwrites, overlaps, path escapes, symlinks and heldout paths', async () => {
    const { root, input, out } = await createFlatRelease(
      { 'item.jpg': makePng([10, 20, 30]), 'item.png': makePng([40, 50, 60]) },
      { prepare: [], method: ['item.jpg', 'item.png'] },
    );

    // Collision: both item.jpg and item.png released by Method -> item.png.
    await expect(packageCatalogueRelease({ release: out, dir: join(root, 'collide') }))
      .rejects.toThrow(/same package path.*"item\.png".*--sku-map/u);
    // Resolved with --sku-map.
    const skuMap = join(root, 'collide-sku.json');
    await writeFile(skuMap, JSON.stringify({ 'item.jpg': 'ITEM-JPG', 'item.png': 'ITEM-PNG' }));
    const emptyDir = join(root, 'empty-existing');
    await mkdir(emptyDir);
    const resolved = await packageCatalogueRelease({ release: out, dir: emptyDir, skuMap });
    expect((await readdir(emptyDir)).sort()).toEqual(['ITEM-JPG.png', 'ITEM-PNG.png']);
    expect(resolved.exitCode).toBe(0);

    // Existing non-empty --dir and existing --file are never overwritten.
    await expect(packageCatalogueRelease({ release: out, dir: emptyDir, skuMap }))
      .rejects.toThrow('Existing files are never overwritten');
    const existingZip = join(root, 'existing.zip');
    await writeFile(existingZip, 'keep-me');
    await expect(packageCatalogueRelease({ release: out, file: existingZip, skuMap }))
      .rejects.toThrow('Existing files are never overwritten');
    expect(await readFile(existingZip, 'utf8')).toBe('keep-me');

    // Destination overlapping release, input, or --sku-map.
    await expect(packageCatalogueRelease({ release: out, dir: join(out, 'sub'), skuMap })).rejects.toThrow('separate');
    await expect(packageCatalogueRelease({ release: out, dir: join(input, 'sub'), skuMap })).rejects.toThrow('separate');
    await expect(packageCatalogueRelease({ release: out, file: join(out, 'out.zip'), skuMap })).rejects.toThrow('separate');

    // Held-out path refusal.
    await expect(packageCatalogueRelease({ release: out, dir: join(root, 'heldout-pkg'), skuMap }))
      .rejects.toThrow('held-out');
    await expect(packageCatalogueRelease({ release: out, file: join(root, 'holdout.zip'), skuMap }))
      .rejects.toThrow('held-out');

    // Symlink output inside release refused.
    const realPng = join(out, 'method', 'item-result.png');
    const movedPng = join(out, 'method', 'item-target.png');
    await writeFile(movedPng, await readFile(realPng));
    await rm(realPng);
    await symlink(movedPng, realPng);
    await expect(packageCatalogueRelease({ release: out, dir: join(root, 'symlink-out'), skuMap })).rejects.toThrow();

    // Incomplete release refused.
    const incomplete = await createFlatRelease({ 'a.jpg': makePng([10, 20, 30]) }, { prepare: ['a.jpg'] });
    const rawReport = JSON.parse(await readFile(join(incomplete.out, 'report.json'), 'utf8')) as Record<string, unknown>;
    await writeFile(join(incomplete.out, 'report.json'), JSON.stringify({ ...rawReport, complete: false }));
    await expect(packageCatalogueRelease({ release: incomplete.out, dir: join(incomplete.root, 'out-inc') }))
      .rejects.toThrow('incomplete');

    // All-held release refused.
    const allHeld = await createFlatRelease({ 'a.jpg': makePng([10, 20, 30]) }, { prepare: [], method: [] });
    await expect(packageCatalogueRelease({ release: allHeld.out, dir: join(allHeld.root, 'out-empty') }))
      .rejects.toThrow('no released photos');

    // Path traversal in report output.path and row.source refused.
    const escaped = await createFlatRelease({ 'a.jpg': makePng([10, 20, 30]) }, { prepare: ['a.jpg'] });
    const escapeReport = JSON.parse(await readFile(join(escaped.out, 'report.json'), 'utf8')) as {
      rows: { source: string; outputs: { path: string; sha256: string }[] }[];
    };
    escapeReport.rows[0]!.outputs[0]!.path = '../escape.jpg';
    await writeFile(join(escaped.out, 'report.json'), JSON.stringify(escapeReport));
    await expect(packageCatalogueRelease({ release: escaped.out, dir: join(escaped.root, 'out-esc1') }))
      .rejects.toThrow('escapes the release folder');

    escapeReport.rows[0]!.source = '../escape.jpg';
    await writeFile(join(escaped.out, 'report.json'), JSON.stringify(escapeReport));
    await expect(packageCatalogueRelease({ release: escaped.out, dir: join(escaped.root, 'out-esc2') }))
      .rejects.toThrow('Invalid source path');
  });

  it('handles CLI parsing, --help/-h, JSON stdout, stderr summary and real vite-node invocation', async () => {
    expect(parseCataloguePackageArgs(['--help'])).toBe('help');
    expect(parseCataloguePackageArgs(['-h'])).toBe('help');
    expect(() => parseCataloguePackageArgs([])).toThrow('--release is required');
    expect(() => parseCataloguePackageArgs(['--release', '/tmp/a'])).toThrow('Choose exactly one of --dir OUT or --file OUT.zip');
    expect(() => parseCataloguePackageArgs(['--release', '/tmp/a', '--dir', '/tmp/b', '--file', '/tmp/c.zip']))
      .toThrow('Choose exactly one');
    expect(() => parseCataloguePackageArgs(['--release', '/tmp/a', '--dir', '/tmp/b', '--unknown']))
      .toThrow('Unknown argument');

    const { root, out } = await createFlatRelease(
      { 'a.jpg': makePng([10, 20, 30]), 'b.jpg': makePng([40, 50, 60]) },
      { prepare: ['a.jpg'], method: [] },
    );

    const helpLines: { out: string[]; err: string[] } = { out: [], err: [] };
    expect(await runCataloguePackageCommand(['--help'], {
      out: line => helpLines.out.push(line),
      err: line => helpLines.err.push(line),
    })).toBe(0);
    expect(helpLines.out.join('\n')).toBe(CATALOGUE_PACKAGE_USAGE);
    expect(helpLines.err).toEqual([]);

    const badLines: { out: string[]; err: string[] } = { out: [], err: [] };
    expect(await runCataloguePackageCommand(['--release', out, '--file', join(root, 'not-a-zip.tar')], {
      out: line => badLines.out.push(line),
      err: line => badLines.err.push(line),
    })).toBe(1);
    expect(badLines.out).toEqual([]);
    expect(badLines.err.join('\n')).toContain('--file must end in .zip.');

    const runLines: { out: string[]; err: string[] } = { out: [], err: [] };
    const dest = join(root, 'cli-out');
    expect(await runCataloguePackageCommand(['--', '--release', out, '--dir', dest], {
      out: line => runLines.out.push(line),
      err: line => runLines.err.push(line),
    })).toBe(2);
    expect(JSON.parse(runLines.out.join('\n'))).toMatchObject({
      schema: 'catalogue-package-v1',
      mode: 'dir',
      released: 1,
      held: 1,
      exitCode: 2,
    });
    expect(runLines.err.join('\n')).toContain('Packaged 1 of 2 photos');

    // Subprocess smoke tests through the real vite-node CLI entrypoint.
    const { stdout: cliHelp } = await promisify(execFile)(process.execPath, [
      './node_modules/vite-node/vite-node.mjs',
      'scripts/catalogue/cataloguePackageCli.ts',
      '--help',
    ]);
    expect(cliHelp).toContain('npm run catalogue:package -- --release DIR');

    const cliZip = join(root, 'cli-sub.zip');
    const subResult = await promisify(execFile)(process.execPath, [
      './node_modules/vite-node/vite-node.mjs',
      'scripts/catalogue/cataloguePackageCli.ts',
      '--release', out, '--file', cliZip,
    ]).then(({ stdout }) => ({ code: 0, stdout }), (failure: unknown) => {
      const { code, stdout, stderr } = failure as { code: number; stdout: string; stderr: string };
      if (code !== 2) throw new Error(stderr, { cause: failure });
      return { code, stdout };
    });
    expect(subResult.code).toBe(2);
    expect(JSON.parse(subResult.stdout)).toMatchObject({ schema: 'catalogue-package-v1', mode: 'zip', released: 1, held: 1 });
    expect(Object.keys(unzipSync(await readFile(cliZip)))).toEqual(['a.jpg']);
  });
});
