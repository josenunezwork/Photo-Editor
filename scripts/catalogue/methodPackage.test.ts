import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile, access, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { unzipSync } from 'fflate';
import { expect, it, vi, afterEach } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { localMethodFixture, localMethodPixels } from '@/test/localMethodFixture';
import { packageMethodCatalogue } from './methodPackage';
import { runMethodFiles, type MethodRunRow } from './methodRun';
import { executeMethodWork } from './methodWorker';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { type ImportProjectArchiveDeps, importProjectArchive, openProjectArchive } from '@/lib/project/projectArchive';
import { syncArchiveToSnapshot } from '@/lib/library/syncArchive';
import { describe } from 'vitest';
import { resolveLocalMethodInvocation } from '@/lib/automation/generalImage/methodInvocation';
import { createMethodFile } from './methodCreate';
import { STALE_METHOD_FILE } from './methodSubjectAdmission';
import { upgradeMethodFile } from './methodUpgrade';
import type { Options } from './args';
import {
  CATALOGUE_PACKAGE_USAGE,
  formatCataloguePackageSummary,
  packageCatalogueRelease,
  parseCataloguePackageArgs,
  runCataloguePackageCommand,
} from './cataloguePackage';
import { runCatalogueRelease } from './release';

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
});

describe('methodUpgrade', () => {
  const exec = promisify(execFile);
  const roots: string[] = [];

  afterEach(async () => {
    await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
  });

  async function makeRoot() {
    const root = await mkdtemp(join(tmpdir(), 'method-upgrade-'));
    roots.push(root);
    return root;
  }

  function opaqueProductPng() {
    const width = 1200;
    const height = 1000;
    const data = new Uint8Array(width * height * 4).fill(250);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const o = (y * width + x) * 4;
        if (x >= 200 && x < 1000 && y >= 100 && y < 900) {
          data.fill(170, o, o + 3);
        }
        data[o + 3] = 255;
      }
    }
    return encodeRgba8Png({ width, height, data });
  }

  async function sampleFolder(root: string, photo: Uint8Array = opaqueProductPng()) {
    const sample = join(root, 'sample-photos');
    await mkdir(sample);
    await writeFile(join(sample, 'product.png'), photo);
    return sample;
  }

  it('refreshes stale helper and check digests into a runnable look while preserving settings', async () => {
    const root = await makeRoot();
    vi.stubEnv('GIMPSHOP_LOCAL_OBJECT_MODEL', 'off');
    const original = join(root, 'original.look.json');
    const stale = join(root, 'stale.look.json');
    const upgraded = join(root, 'upgraded.look.json');

    await createMethodFile({
      file: original,
      name: 'Shop studio',
      size: '1000x1000',
      margin: '0.12',
      background: '#f4f2ee',
      shadow: 'remove',
      maxEnlargement: '1.5',
      whenTooSmall: 'keep-size',
      keepSizeMinFill: '0.65',
      removeLogo: false,
    });

    const parsed = JSON.parse(await readFile(original, 'utf8'));
    parsed.artifact.helpers[0].digest = '0'.repeat(64);
    parsed.artifact.checks[0].digest = 'f'.repeat(64);
    parsed.artifact.helpers.find((h: { op: string }) => h.op === 'frame-subject').edgeClipped = 'anchor-flush';
    await writeFile(stale, JSON.stringify(parsed, null, 2) + '\n');

    await expect(resolveLocalMethodInvocation(JSON.parse(await readFile(stale, 'utf8')))).rejects.toThrow('local-capability-mismatch');

    const result = await upgradeMethodFile({ input: stale, out: upgraded, sample: await sampleFolder(root) });
    expect(result.changed).toBe(true);
    expect(result.file).toBe(upgraded);
    expect(result.previousDigest).not.toBe(result.methodDigest);

    const invocation = await resolveLocalMethodInvocation(JSON.parse(await readFile(upgraded, 'utf8')));
    expect(invocation.methodDigest).toBe(result.methodDigest);
    expect(invocation.parameters).toEqual({ margin: 0.12 });
    expect(invocation.method.artifact).toMatchObject({
      targetProfile: { width: 1000, height: 1000, background: '#f4f2ee', shadow: 'remove' },
      maxEnlargement: 1.5,
      whenTooSmall: 'keep-size',
      keepSizeMinFill: 0.65,
      logos: { policy: 'keep' },
    });
    expect(invocation.method.artifact.helpers.find(h => h.op === 'frame-subject')).toMatchObject({
      edgeClipped: 'anchor-flush',
    });
  });

  it('reports changed: false when upgrading an already-current look', async () => {
    const root = await makeRoot();
    const current = join(root, 'current.look.json');
    const out = join(root, 'copy.look.json');
    await createMethodFile({ file: current, name: 'Current', size: '1000x1000', removeLogo: false });
    const result = await upgradeMethodFile({ input: current, out });
    expect(result.changed).toBe(false);
    expect(result.previousDigest).toBe(result.methodDigest);
  });

  it('refuses reference-tone looks, stale capability bindings, older schemas, and existing outputs without writing', async () => {
    const root = await makeRoot();
    const refPhoto = join(root, 'ref.png');
    const refLook = join(root, 'ref.look.json');
    await writeFile(refPhoto, opaqueProductPng());
    await createMethodFile({ file: refLook, name: 'Ref', size: '1000x1000', removeLogo: false, referencePhoto: refPhoto });

    const refOut = join(root, 'ref-out.look.json');
    await expect(upgradeMethodFile({ input: refLook, out: refOut })).rejects.toThrow(/reference tone.*--reference-photo/i);
    await expect(access(refOut)).rejects.toMatchObject({ code: 'ENOENT' });

    const oldLook = join(root, 'old.look.json');
    const oldOut = join(root, 'old-out.look.json');
    await writeFile(oldLook, JSON.stringify({ schema: 'general-image-method-v5' }));
    await expect(upgradeMethodFile({ input: oldLook, out: oldOut })).rejects.toThrow(/older look \(general-image-method-v5\)/i);
    await expect(access(oldOut)).rejects.toMatchObject({ code: 'ENOENT' });

    const recorded = join(root, 'rec.json');
    const recOut = join(root, 'rec-out.look.json');
    await writeFile(recorded, JSON.stringify({ schema: 'recorded-automation-v1' }));
    await expect(upgradeMethodFile({ input: recorded, out: recOut })).rejects.toThrow(/recorded automation/i);
    await expect(access(recOut)).rejects.toMatchObject({ code: 'ENOENT' });

    // Stale custom capability binding cannot be silently dropped or refreshed.
    const base = join(root, 'base.look.json');
    await createMethodFile({ file: base, name: 'Cap', size: '1000x1000', removeLogo: false });
    const withStaleCap = JSON.parse(await readFile(base, 'utf8'));
    withStaleCap.artifact.capabilities = [{
      capabilityId: 'cap-verdict',
      name: 'Verdict check',
      sentence: 'Check corner.',
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      runtimeDigest: '0'.repeat(64),
      stage: 'pre-check',
      inputKind: 'photo-rgba8',
      outputKind: 'verdict',
      limits: { maxCodeBytes: 4096, maxMemoryBytes: 4 * 1024 * 1024, maxFuel: 100_000, maxMilliseconds: 200 },
      source: 'return { ok: true };',
      sourceDigest: 'a'.repeat(64),
      proofDigest: 'b'.repeat(64),
      contentDigest: 'c'.repeat(64),
    }];
    const capFile = join(root, 'cap.look.json');
    const capOut = join(root, 'cap-out.look.json');
    await writeFile(capFile, JSON.stringify(withStaleCap, null, 2) + '\n');
    await expect(upgradeMethodFile({ input: capFile, out: capOut })).rejects.toThrow(/cannot be upgraded automatically/i);
    await expect(access(capOut)).rejects.toMatchObject({ code: 'ENOENT' });

    // Refuses existing output, non-.look.json extension, symlinks, and held-out paths.
    await expect(upgradeMethodFile({ input: base, out: base })).rejects.toThrow(/existing files are not overwritten/i);
    await expect(upgradeMethodFile({ input: base, out: join(root, 'out.json') })).rejects.toThrow(/\.look\.json/);
    await expect(upgradeMethodFile({ input: base, out: join(root, 'heldout.look.json') })).rejects.toThrow(/held-out/i);
    const link = join(root, 'alias.look.json');
    await symlink(base, link);
    await expect(upgradeMethodFile({ input: link, out: join(root, 'link-out.look.json') })).rejects.toThrow();
  });

  it('writes no refreshed look until it has finished a sample photo', async () => {
    const root = await makeRoot();
    vi.stubEnv('GIMPSHOP_LOCAL_OBJECT_MODEL', 'off');
    const stale = join(root, 'stale.look.json');
    const out = join(root, 'out.look.json');
    await createMethodFile({ file: join(root, 'base.look.json'), name: 'Sample', size: '1000x1000', removeLogo: false });
    const parsed = JSON.parse(await readFile(join(root, 'base.look.json'), 'utf8'));
    parsed.artifact.helpers[0].digest = '0'.repeat(64);
    await writeFile(stale, JSON.stringify(parsed));
    await expect(upgradeMethodFile({ input: stale, out })).rejects.toThrow(/--sample PHOTO_DIR/);
    // Nothing stands out in a flat picture, so the look holds it.
    const flat = encodeRgba8Png({ width: 1200, height: 1000, data: new Uint8Array(1200 * 1000 * 4).fill(255) });
    await expect(upgradeMethodFile({ input: stale, out, sample: await sampleFolder(root, flat) })).rejects.toThrow(/no look file was written/);
    await expect(access(out)).rejects.toMatchObject({ code: 'ENOENT' });
  }, 60_000);

  it('exposes method upgrade on the CLI and names it in STALE_METHOD_FILE', async () => {
    expect(STALE_METHOD_FILE).toContain('npm --silent run method -- upgrade --in OLD.look.json --out NEW.look.json --sample PHOTO_DIR');
    const root = await makeRoot();
    const base = join(root, 'base.look.json');
    const stale = join(root, 'stale.look.json');
    const upgraded = join(root, 'upgraded.look.json');
    await createMethodFile({ file: base, name: 'CLI upgrade', size: '1000x1000', removeLogo: false });
    const parsed = JSON.parse(await readFile(base, 'utf8'));
    parsed.artifact.helpers[0].digest = '0'.repeat(64);
    await writeFile(stale, JSON.stringify(parsed, null, 2) + '\n');

    const { stdout, stderr } = await exec(process.execPath, [
      'node_modules/vite-node/vite-node.mjs', 'scripts/method.ts',
      'upgrade', '--in', stale, '--out', upgraded, '--sample', await sampleFolder(root),
    ]);
    expect(stderr).toBe('');
    const summary = JSON.parse(stdout);
    expect(summary).toMatchObject({ type: 'upgraded-look', file: upgraded, changed: true });
    const invocation = await resolveLocalMethodInvocation(JSON.parse(await readFile(upgraded, 'utf8')));
    expect(invocation.methodDigest).toBe(summary.methodDigest);
  }, 60_000);

  it('rebuilds a hand-built look when a helper revision changes', async () => {
    const root = await makeRoot();
    const original = join(root, 'original.look.json');
    const stale = join(root, 'stale-rev.look.json');
    const upgraded = join(root, 'rebuilt.look.json');
    await createMethodFile({
      file: original,
      name: 'Revision rebuild',
      size: '1200x1200',
      margin: '0.1',
      background: '#ffffff',
      shadow: 'keep',
      removeLogo: false,
    });
    const parsed = JSON.parse(await readFile(original, 'utf8'));
    parsed.artifact.helpers[0].revision = 'subject-evidence-v0';
    await writeFile(stale, JSON.stringify(parsed, null, 2) + '\n');

    const result = await upgradeMethodFile({ input: stale, out: upgraded, sample: await sampleFolder(root) });
    expect(result.changed).toBe(true);
    const invocation = await resolveLocalMethodInvocation(JSON.parse(await readFile(upgraded, 'utf8')));
    expect(invocation.methodDigest).toBe(result.methodDigest);
    expect(invocation.method.artifact.logos).toEqual({ policy: 'keep' });
  });

  it('refuses a rebuild that would change a setting the hand-built form cannot carry', async () => {
    const root = await makeRoot();
    const original = join(root, 'original.look.json');
    const stale = join(root, 'stale-tuned.look.json');
    const out = join(root, 'tuned-out.look.json');
    await createMethodFile({ file: original, name: 'Tuned', size: '1200x1200', removeLogo: false });
    const parsed = JSON.parse(await readFile(original, 'utf8'));
    parsed.artifact.helpers[0].revision = 'subject-evidence-v0';
    const fill = parsed.artifact.checks.find((c: { metric: string }) => c.metric === 'subject-fill');
    fill.tolerance = 0.06;
    await writeFile(stale, JSON.stringify(parsed, null, 2) + '\n');

    await expect(upgradeMethodFile({ input: stale, out })).rejects.toThrow(/cannot be upgraded automatically/i);
    await expect(access(out)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});

describe('cataloguePackage', () => {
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
});
