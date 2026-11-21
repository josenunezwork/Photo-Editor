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
