import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import type { ImportProjectArchiveDeps } from '@/lib/project/projectArchive';
import { importProjectArchive, openProjectArchive } from '@/lib/project/projectArchive';
import { syncArchiveToSnapshot } from '@/lib/library/syncArchive';
import { localMethodFixture, localMethodPixels } from '@/test/localMethodFixture';
import { runMethodFiles } from './methodRun';
import { executeMethodWork } from './methodWorker';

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
      expect(snapshot.composite.data).toEqual(expectedPng.data);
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
