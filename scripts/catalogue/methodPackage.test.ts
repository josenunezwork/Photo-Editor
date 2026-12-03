import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { unzipSync } from 'fflate';
import { expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { localMethodFixture, localMethodPixels } from '@/test/localMethodFixture';
import { packageMethodCatalogue } from './methodPackage';
import { runMethodFiles } from './methodRun';
import { executeMethodWork } from './methodWorker';

it('packages only complete verified PNG outputs under explicit SKU names and exits 2 for a partial catalogue', async () => {
  const root = await mkdtemp(join(tmpdir(), 'method-package-'));
  try {
    const input = join(root, 'input'), out = join(root, 'out'), file = join(root, 'catalogue.zip');
    const skuMap = join(root, 'sku.json');
    await mkdir(join(input, 'lockers'), { recursive: true });
    const pixels = localMethodPixels();
    await writeFile(join(input, 'lockers', 'product.png'), encodeRgba8Png({ ...pixels, data: pixels.rgba }));
    await writeFile(join(input, 'held.png'), 'damaged');
    await writeFile(skuMap, JSON.stringify({ 'lockers/product.png': 'LKR-12-001', 'held.png': 'HELD-001' }));
    const run = await runMethodFiles({ input, out, method: await localMethodFixture(), execute: executeMethodWork });
    const written = run.rows.find(row => row.status === 'written')!;
    const target = written.outputs.find(item => item.path.endsWith('.png'))!;
    const original = await readFile(join(out, target.path));

    const result = await promisify(execFile)(process.execPath, [
      './node_modules/vite-node/vite-node.mjs', 'scripts/method.ts',
      'package', '--in', input, '--out', out, '--file', file, '--sku-map', skuMap,
    ]).then(({ stdout }) => ({ code: 0, stdout }), (failure: unknown) => {
      const { code, stdout, stderr } = failure as { code: number; stdout: string; stderr: string };
      if (code !== 2) throw new Error(stderr, { cause: failure });
      return { code, stdout };
    });
    expect(result.code).toBe(2);
    const archive = await readFile(file);
    expect(JSON.parse(result.stdout)).toMatchObject({
      type: 'catalogue-package',
      count: 2, written: 1, needsCheck: 1,
      sha256: createHash('sha256').update(archive).digest('hex'),
      photos: [{ name: 'LKR-12-001.png', source: 'lockers/product.png', sha256: target.sha256, width: 120, height: 120 }],
    });
    const files = unzipSync(archive);
    expect(Object.keys(files)).toEqual(['LKR-12-001.png']);
    expect(Buffer.from(files['LKR-12-001.png']!)).toEqual(original);
    await expect(packageMethodCatalogue({ input, out, file, skuMap })).rejects.toThrow('Existing files');
    await expect(packageMethodCatalogue({ input, out, file: join(input, 'inside.zip'), skuMap })).rejects.toThrow('separate');
    expect(await readFile(file)).toEqual(archive);

    const other = join(root, 'other.zip');
    await writeFile(skuMap, JSON.stringify({ 'lockers/product.png': 'SAME', 'held.png': 'same' }));
    await expect(packageMethodCatalogue({ input, out, file: other, skuMap })).rejects.toThrow('Duplicate');
    await writeFile(skuMap, JSON.stringify({ 'lockers/product.png': '../elsewhere' }));
    await expect(packageMethodCatalogue({ input, out, file: other, skuMap })).rejects.toThrow('Invalid portable SKU');
    await writeFile(skuMap, JSON.stringify({ 'lockers/product.png': 'VALID' }));
    await writeFile(join(out, target.path), 'changed');
    await expect(packageMethodCatalogue({ input, out, file: other, skuMap })).rejects.toThrow('resume-output-hash-mismatch');
    await writeFile(join(out, target.path), original);
    await writeFile(join(out, 'receipt.json'), JSON.stringify({ ...run, written: 2 }));
    await expect(packageMethodCatalogue({ input, out, file: other, skuMap })).rejects.toThrow('does not match its journal');
    expect((await readdir(root)).sort()).toEqual(['catalogue.zip', 'input', 'out', 'sku.json']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('refuses an empty package for an entirely held run', async () => {
  const root = await mkdtemp(join(tmpdir(), 'method-package-empty-'));
  try {
    const input = join(root, 'input'), out = join(root, 'out'), file = join(root, 'catalogue.zip');
    const skuMap = join(root, 'sku.json');
    await mkdir(input);
    await writeFile(join(input, 'broken.jpg'), 'damaged');
    await writeFile(skuMap, '{}');
    await runMethodFiles({ input, out, method: await localMethodFixture(), execute: executeMethodWork });
    await expect(packageMethodCatalogue({ input, out, file, skuMap })).rejects.toThrow('no written photos');
    expect((await readdir(root)).sort()).toEqual(['input', 'out', 'sku.json']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('keeps two different looks scoped to their photo folders in one catalogue ZIP', async () => {
  const root = await mkdtemp(join(tmpdir(), 'method-package-scoped-'));
  try {
    const input = join(root, 'input'), file = join(root, 'catalogue.zip'), skuMap = join(root, 'sku.json');
    const runs = join(root, 'runs.json');
    const pixels = localMethodPixels();
    const source = encodeRgba8Png({ ...pixels, data: pixels.rgba });
    const method = await localMethodFixture();
    for (const folder of ['lockers', 'mailboxes']) {
      const group = join(input, folder);
      await mkdir(group, { recursive: true });
      await writeFile(join(group, 'same-filename.png'), source);
      await runMethodFiles({ input: group, out: join(root, folder + '-run'),
        method: { ...method, name: folder }, execute: executeMethodWork, brandMarks: 'off' });
    }
    await writeFile(skuMap, JSON.stringify({ 'lockers/same-filename.png': 'LKR-001', 'mailboxes/same-filename.png': 'MBX-001' }));
    await writeFile(runs, JSON.stringify({ lockers: 'mailboxes-run', mailboxes: 'lockers-run' }));
    await expect(packageMethodCatalogue({ input, runs, file, skuMap })).rejects.toThrow('does not match');
    await writeFile(runs, JSON.stringify({ lockers: 'lockers-run', LOCKERS: 'lockers-run' }));
    await expect(packageMethodCatalogue({ input, runs, file, skuMap })).rejects.toThrow('distinct without case');
    await writeFile(runs, JSON.stringify({ lockers: 'lockers-run', mailboxes: 'mailboxes-run' }));
    const result = await packageMethodCatalogue({ input, runs, file, skuMap });
    expect(result.photos.map(photo => [photo.source, photo.name])).toEqual([
      ['lockers/same-filename.png', 'LKR-001.png'], ['mailboxes/same-filename.png', 'MBX-001.png'],
    ]);
    expect(result.methods?.map(row => row.folder)).toEqual(['lockers', 'mailboxes']);
    expect(new Set(result.methods?.map(row => row.methodDigest)).size).toBe(2);
    expect(Object.keys(unzipSync(await readFile(file)))).toEqual(['LKR-001.png', 'MBX-001.png']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it('reports a size histogram and refuses to publish even a partial ZIP when a selected output has the wrong size', async () => {
  const root = await mkdtemp(join(tmpdir(), 'method-package-size-'));
  try {
    const input = join(root, 'input'), file = join(root, 'catalogue.zip'), skuMap = join(root, 'sku.json');
    const runs = join(root, 'runs.json');
    const pixels = localMethodPixels();
    const png = encodeRgba8Png({ ...pixels, data: pixels.rgba });
    const method = await localMethodFixture();
    for (const [folder, width] of [['first', 120], ['second', 119]] as const) {
      const group = join(input, folder);
      await mkdir(group, { recursive: true });
      await writeFile(join(group, 'photo.png'), png);
      await writeFile(join(group, 'ignored.png'), 'not part of the run');
      const run = await runMethodFiles({ input: group, out: join(root, folder), brandMarks: 'off',
        method: { ...method, artifact: { ...method.artifact, targetProfile: { ...method.artifact.targetProfile, width } } },
        execute: executeMethodWork, sources: ['photo.png'] });
      expect(run.written).toBe(1);
    }
    await writeFile(runs, JSON.stringify({ first: 'first', second: 'second' }));
    await writeFile(skuMap, JSON.stringify({ 'first/photo.png': 'FIRST', 'second/photo.png': 'SECOND' }));
    const options = { input, runs, file, skuMap };
    const result = await packageMethodCatalogue(options);
    expect(result.dimensions).toEqual({ '120x120': 1, '119x120': 1 });
    const refused = join(root, 'refused.zip');
    await expect(packageMethodCatalogue({ ...options, file: refused, requireTargetSize: { width: 120, height: 120 } }))
      .rejects.toThrow(/120x120.*"119x120":1.*"120x120":1/);
    await expect(readFile(refused)).rejects.toMatchObject({ code: 'ENOENT' });
    expect((await readdir(root)).some(name => name.startsWith('.method-'))).toBe(false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
