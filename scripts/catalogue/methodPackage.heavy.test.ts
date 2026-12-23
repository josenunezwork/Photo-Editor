import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { unzipSync } from 'fflate';
import { expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { localMethodFixture, localMethodPixels } from '@/test/localMethodFixture';
import { packageMethodCatalogue } from './methodPackage';
import { runMethodFiles } from './methodRun';
import { executeMethodWork } from './methodWorker';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { type ImportProjectArchiveDeps, importProjectArchive, openProjectArchive } from '@/lib/project/projectArchive';
import { syncArchiveToSnapshot } from '@/lib/library/syncArchive';
import { describe } from 'vitest';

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

describe('methodReviewProject', () => {
  it('imports a CLI run into a portable project with exact editable results and separately identified held originals', async () => {
    const root = await mkdtemp(join(tmpdir(), 'method-project-'));
    try {
      const input = join(root, 'input'), out = join(root, 'out'), file = join(root, 'review.gimpshoproj');
      await mkdir(input);
      const pixels = localMethodPixels();
      const product = encodeRgba8Png({ ...pixels, data: pixels.rgba });
      const blank = encodeRgba8Png({ width: 10, height: 10, data: new Uint8Array(400).fill(255) });
      await writeFile(join(input, 'a-draft.png'), product);
      await writeFile(join(input, 'b-original.png'), blank);
      await writeFile(join(input, 'c-written.png'), product);
      await writeFile(join(input, 'z-broken.png'), 'damaged');
      const execute = vi.fn(executeMethodWork).mockImplementationOnce(async work => {
        const result = await executeMethodWork(work);
        return { ...result, status: 'needs-check', receipt: { ...result.receipt, failures: ['subject-fill'] } };
      });
      const run = await runMethodFiles({ input, out, method: await localMethodFixture(), execute, jobs: 1 });
      expect(run).toMatchObject({ count: 4, written: 1, needsCheck: 3 });

      const result = await promisify(execFile)(process.execPath, [
        './node_modules/vite-node/vite-node.mjs', 'scripts/method.ts',
        'review-project', '--in', input, '--out', out, '--file', file, '--name', 'Catalogue Review',
      ]).then(({ stdout }) => ({ code: 0, stdout }), (failure: unknown) => {
        const { code, stdout, stderr } = failure as { code: number; stdout: string; stderr: string };
        if (code !== 2) throw new Error(stderr, { cause: failure });
        return { code, stdout };
      });
      expect(result.code).toBe(2);
      expect(JSON.parse(result.stdout)).toMatchObject({ type: 'review-project', count: 4, included: 3, excluded: 1, photos: [
        { kind: 'draft', reason: 'subject-fill' }, { kind: 'original' }, { kind: 'written' }, { kind: 'excluded' },
      ] });
      const opened = await openProjectArchive(new Blob([await readFile(file)]));
      expect(opened.manifest.project.name).toBe('Catalogue Review');
      expect(opened.manifest.documents.map(doc => doc.sourceKind)).toEqual(['snapshot', 'handle', 'snapshot']);
      const addDocumentToProject = vi.fn<ImportProjectArchiveDeps['addDocumentToProject']>(async () => {});
      const expectedPng = await decodeRgba8Png(await readFile(join(out, run.rows[2]!.outputs.find(item => item.path.endsWith('.png'))!.path)));
      const saveSnapshot = vi.fn<ImportProjectArchiveDeps['saveSnapshot']>(async snapshot => {
        expect(snapshot.composite!.data).toEqual(expectedPng.data);
        expect(snapshot.document.layers.map(layer => [layer.id, layer.visible])).toEqual([['result', true], ['source', false]]);
        expect(snapshot.readLayerPixels(snapshot.document.layers[1]!)?.data).toEqual(pixels.rgba);
        expect(snapshot.readMaskPixels?.(snapshot.document.layers[1]!)).toBeDefined();
        return { tileDocumentId: 'tile', estimatedBytes: 1, fidelity: 'editable' };
      });
      const ingestFiles = vi.fn<ImportProjectArchiveDeps['ingestFiles']>(async ([source]) => {
        expect(source?.title).toContain('Needs check · Original');
        expect(source?.file.name).toBe('b-original.png');
        expect(new Uint8Array(await source!.file.arrayBuffer())).toEqual(blank);
        return { total: 1, added: 1, skipped: [], stopped: false };
      });
      const imported = await importProjectArchive(opened, {
        existingProjectNames: [],
        createProject: async ({ name }) => ({ id: 'new-local-project', name, createdAt: 1, updatedAt: 1, documents: [] }),
        addDocumentToProject,
        archiveToSnapshot: syncArchiveToSnapshot,
        saveSnapshot,
        ingestFiles,
      });
      expect(imported).toMatchObject({ added: 3, total: 3, skipped: [{ title: expect.stringContaining('z-broken.png') }] });
      expect(saveSnapshot).toHaveBeenCalledTimes(2);
      expect(ingestFiles).toHaveBeenCalledTimes(1);
      expect(addDocumentToProject.mock.calls.map(([, ref]) => ref.title)).toEqual([
        expect.stringContaining('Needs check · Draft · subject fill'),
        'c-written.png',
      ]);
      expect(await readFile(join(input, 'a-draft.png'))).toEqual(Buffer.from(product));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
