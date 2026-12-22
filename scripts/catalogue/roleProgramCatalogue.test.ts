import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFallbackCataloguePorts } from '@/lib/automation/generalImage/catalogueLayerRunner';
import { buildCatalogueFramingRoleProgram } from '@/lib/automation/generalImage/roleProgram';
import { ROLE_PROGRAM_SCHEMA, type RoleProgram } from '@/lib/automation/generalImage/roleProgramTypes';
import { encodePngBytes } from '../engine-eval/imageIo';
import { decodeSource } from '../marketplaceBatch/decode';
import {
  encodeRoleProgramPng,
  roleBatchWorkerCount,
  runRoleProgramCatalogueFiles,
} from './roleProgramCatalogue';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { parseRoleCatalogueArgs } from './args';
import { refuseHeldOutPath } from './batchJournal';
import { runRoleProgramBatch } from './roleProgramBatch';
import { runCatalogue } from './run';

function makeTinyProductPng(width: number, height: number, background = 250, shade = 0, cornerBadge = false): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      const inBadge = cornerBadge && x >= 6 && x < 24 && y >= 6 && y < 18;
      const inside = x >= width * 0.25 && x < width * 0.75 && y >= height * 0.25 && y < height * 0.75;
      if (inBadge) {
        data[p] = 25; data[p + 1] = 28; data[p + 2] = 35; data[p + 3] = 255;
      } else {
        data[p] = inside ? Math.min(255, 90 + shade) : background;
        data[p + 1] = inside ? Math.min(255, 60 + shade) : background;
        data[p + 2] = inside ? Math.min(255, 40 + shade) : background;
        data[p + 3] = 255;
      }
    }
  }
  return encodePngBytes({ width, height, data });
}

const framingProgram: RoleProgram = {
  schema: ROLE_PROGRAM_SCHEMA,
  templateId: 'catalogue-frame',
  name: 'Frame 256 max 1.0x',
  description: 'Frame without enlargement.',
  execution: 'device-local',
  parameters: [],
  pre: [],
  reframe: {
    kind: 'frame',
    width: 256,
    height: 256,
    square: true,
    margin: 0.08,
    marginPixels: null,
    subject: { role: 'subject' },
    padding: [255, 255, 255],
    maxEnlargement: 1,
    whenTooSmall: 'needs-check',
  },
  post: [],
  policies: { personProtection: 'fail-closed', browserFallback: 'degrade', maxEnlargement: 1, whenTooSmall: 'needs-check' },
};

const dirs: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  while (dirs.length) await rm(dirs.pop()!, { recursive: true, force: true });
});

describe('layer-program output root: runRoleProgramCatalogueFiles writes held/partial photos as <name>-result.png in the output root', () => {
  it('does not publish <name>-result.png in outDir when a photo fails gating checks (verdict.state === partial)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'audit-f8-'));
    dirs.push(dir);
    const inDir = join(dir, 'in');
    const outDir = join(dir, 'out');
    await mkdir(inDir);
    const photoPath = join(inDir, 'too-small.png');
    await writeFile(photoPath, makeTinyProductPng(64, 64));

    const result = await runRoleProgramCatalogueFiles({
      programOrMethod: framingProgram,
      photoPaths: [photoPath],
      outDir,
    });

    expect(result.photos[0]!.verdict.state).toBe('partial');
    expect(result.outliers[0]!.reasons).toContain('enlargement-exceeded');

    const publishedResultPng = join(outDir, 'too-small-result.png');
    const exists = await access(publishedResultPng).then(() => true, () => false);
    expect(exists).toBe(false);
    expect(await access(join(outDir, 'needs-check', 'too-small-result.png')).then(() => true, () => false)).toBe(true);
    expect(await access(join(outDir, '.role-staging')).then(() => true, () => false)).toBe(false);
  });

  it('publishes a clean photo in the output root and nothing under needs-check/', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'role-catalogue-clean-'));
    dirs.push(dir);
    const inDir = join(dir, 'in');
    const outDir = join(dir, 'out');
    await mkdir(inDir);
    const photoPath = join(inDir, 'big.png');
    await writeFile(photoPath, makeTinyProductPng(512, 512, 255));
    const result = await runRoleProgramCatalogueFiles({ programOrMethod: framingProgram, photoPaths: [photoPath], outDir });
    expect(result.photos[0]!.verdict.state).toBe('clean');
    expect(result.outliers).toHaveLength(0);
    expect(await access(join(outDir, 'big-result.png')).then(() => true, () => false)).toBe(true);
    expect(await access(join(outDir, 'needs-check')).then(() => true, () => false)).toBe(false);
    expect(await access(join(outDir, '.role-staging')).then(() => true, () => false)).toBe(false);
  });
});

describe('roleProgramCatalogue pool sizing, PNG encoding, and parallel streaming parity', () => {
  it('sizes the worker pool from availableParallelism, available memory, and photo count', () => {
    const GiB = 1024 ** 3;
    // 30 cores, 64 GiB free, 4 MP photo -> capped at 12 auto workers
    expect(roleBatchWorkerCount(undefined, 300, { cores: 30, available: 64 * GiB, largestSourcePixels: 4_000_000 })).toBe(12);
    // 30 cores, 8 GiB free, 24 MP photo (~2.93 GiB/worker) -> floor((8-1)/2.93) = 2
    expect(roleBatchWorkerCount(undefined, 300, { cores: 30, available: 8 * GiB, largestSourcePixels: 24_000_000 })).toBe(2);
    // Low memory always yields at least 1
    expect(roleBatchWorkerCount(undefined, 300, { cores: 30, available: 2 * GiB, largestSourcePixels: 24_000_000 })).toBe(1);
    // Unknown photo dimensions use conservative 5 GiB/worker estimate
    expect(roleBatchWorkerCount(undefined, 300, { cores: 30, available: 16 * GiB })).toBe(3);
    // Capped to photoCount so small batches never start idle workers
    expect(roleBatchWorkerCount(undefined, 3, { cores: 30, available: 64 * GiB, largestSourcePixels: 4_000_000 })).toBe(3);
    // Explicit override wins over auto sizing, capped to photoCount
    expect(roleBatchWorkerCount(6, 10, { cores: 4, available: 2 * GiB })).toBe(6);
    expect(roleBatchWorkerCount(6, 2, { cores: 30, available: 64 * GiB })).toBe(2);
    // Invalid explicit counts throw
    for (const bad of [0, 33, -1, 1.5]) {
      expect(() => roleBatchWorkerCount(bad, 10)).toThrow(/Jobs must be an integer from 1 to 32/u);
    }
  });

  it('encodes PNG via png-wasm by default, respects GIMPSHOP_PNG_ENCODER=js, and falls back to JS on wasm failure', () => {
    const width = 64, height = 64;
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < data.length; i += 4) {
      data[i] = (i * 7) & 255;
      data[i + 1] = (i * 13) & 255;
      data[i + 2] = (i * 19) & 255;
      data[i + 3] = 255;
    }
    const raster = { width, height, data };
    const jsRef = encodePngBytes(raster);

    vi.stubEnv('GIMPSHOP_PNG_ENCODER', 'js');
    expect(encodeRoleProgramPng(raster)).toEqual(jsRef);

    vi.unstubAllEnvs();
    const wasmBytes = encodeRoleProgramPng(raster);
    const decodedWasm = decodeSource(wasmBytes);
    expect(decodedWasm.ok).toBe(true);
    if (decodedWasm.ok) {
      let maxAbsDiff = 0;
      for (let i = 0; i < data.length; i++) {
        const diff = Math.abs(decodedWasm.source.rgba[i]! - data[i]!);
        if (diff > maxAbsDiff) maxAbsDiff = diff;
      }
      expect(maxAbsDiff).toBe(0);
    }

    // Simulated wasm failure falls back to JS reference bytes
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const failingEncoder = { encodeRgba8: () => null, encodeMask: () => null };
      expect(encodeRoleProgramPng(raster, { encoder: failingEncoder })).toEqual(jsRef);
    } finally {
      errSpy.mockRestore();
    }
  });

  it('matches serial JS bit-for-bit across parallel streamed workers with brand-mark learning, outliers, and corrupt inputs', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'role-cat-stream-'));
    dirs.push(dir);
    const inDir = join(dir, 'in');
    await mkdir(inDir);

    const files = [
      ['01-clean.png', makeTinyProductPng(512, 512, 255, 0, true)],
      ['02-clean.png', makeTinyProductPng(512, 512, 255, 15, true)],
      ['03-corrupt.png', Buffer.from('corrupt-bytes')],
      ['04-small.png', makeTinyProductPng(64, 64, 250, 5, true)],
      ['05-clean.png', makeTinyProductPng(512, 512, 255, 30, true)],
    ] as const;
    const photoPaths: string[] = [];
    for (const [name, bytes] of files) {
      const p = join(inDir, name);
      await writeFile(p, bytes);
      photoPaths.push(p);
    }

    const base = buildCatalogueFramingRoleProgram({
      name: 'Streamed Catalogue', width: 256, height: 256, margin: 0.08,
      background: [255, 255, 255], removeCornerMarks: true, shadow: 'remove',
    });
    const program: RoleProgram = {
      ...base,
      reframe: base.reframe?.kind === 'frame' ? { ...base.reframe, maxEnlargement: 1 } : base.reframe,
      policies: { ...base.policies, maxEnlargement: 1 },
    };

    vi.stubEnv('GIMPSHOP_PNG_ENCODER', 'js');
    const outSerial = join(dir, 'out-serial');
    const serial = await runRoleProgramCatalogueFiles({
      programOrMethod: program, photoPaths, outDir: outSerial, concurrency: 1,
    });

    vi.unstubAllEnvs();
    const outParallel = join(dir, 'out-parallel');
    const parallel = await runRoleProgramCatalogueFiles({
      programOrMethod: program, photoPaths, outDir: outParallel, concurrency: 3,
    });

    expect(parallel.failedInputs).toEqual(serial.failedInputs);
    expect(parallel.failedInputs.map(f => f.photo)).toEqual(['03-corrupt.png']);
    expect(parallel.photos.map(p => p.photoId)).toEqual(serial.photos.map(p => p.photoId));
    expect(parallel.photos.map(p => p.outputSha256)).toEqual(serial.photos.map(p => p.outputSha256));
    expect(parallel.outliers).toEqual(serial.outliers);
    expect(parallel.summary).toEqual(serial.summary);
    expect(await readFile(join(outParallel, 'set-summary.json'), 'utf8'))
      .toBe(await readFile(join(outSerial, 'set-summary.json'), 'utf8'));

    // Held/outlier photo is isolated under needs-check/ and never in output root; staging is removed
    expect(await access(join(outParallel, '04-small-result.png')).then(() => true, () => false)).toBe(false);
    expect(await access(join(outParallel, 'needs-check', '04-small-result.png')).then(() => true, () => false)).toBe(true);
    expect(await access(join(outParallel, '.role-staging')).then(() => true, () => false)).toBe(false);

    // Lazy raster getter decodes bit-identical RGBA pixels (maxAbsDiff === 0)
    for (let i = 0; i < serial.photos.length; i++) {
      const a = serial.photos[i]!.raster;
      const b = parallel.photos[i]!.raster;
      expect(b.width).toBe(a.width);
      expect(b.height).toBe(a.height);
      const da = a.data;
      const db = b.data;
      let maxAbsDiff = 0;
      for (let p = 0; p < da.length; p++) {
        const diff = Math.abs(da[p]! - db[p]!);
        if (diff > maxAbsDiff) maxAbsDiff = diff;
      }
      expect(maxAbsDiff).toBe(0);
    }
  }, 60_000);

  it('honors custom in-process ports without bypassing them into workers and respects AbortSignal', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'role-cat-ports-'));
    dirs.push(dir);
    const inDir = join(dir, 'in');
    await mkdir(inDir);
    const p1 = join(inDir, 'a.png');
    const p2 = join(inDir, 'b.png');
    await writeFile(p1, makeTinyProductPng(512, 512, 255));
    await writeFile(p2, makeTinyProductPng(512, 512, 255, 10));

    const fallback = createFallbackCataloguePorts('browser-only');
    let renderCalls = 0;
    const spyPorts = {
      ...fallback,
      render: async (...args: Parameters<typeof fallback.render>) => {
        renderCalls++;
        return fallback.render(...args);
      },
    };
    const outDir = join(dir, 'out');
    const res = await runRoleProgramCatalogueFiles({
      programOrMethod: framingProgram,
      photoPaths: [p1, p2],
      outDir,
      ports: spyPorts,
      concurrency: 2,
    });
    expect(renderCalls).toBe(2);
    expect(res.photos).toHaveLength(2);
    expect(await access(join(outDir, '.role-staging')).then(() => true, () => false)).toBe(false);

    const controller = new AbortController();
    controller.abort(new Error('cancelled'));
    await expect(runRoleProgramCatalogueFiles({
      programOrMethod: framingProgram,
      photoPaths: [p1, p2],
      outDir: join(dir, 'out-aborted'),
      signal: controller.signal,
    })).rejects.toThrow('cancelled');
  }, 30_000);
});

describe('roleProgramBatch', () => {
  const tempDirs: string[] = [];
  afterEach(async () => {
    vi.unstubAllEnvs();
    while (tempDirs.length) await rm(tempDirs.pop()!, { recursive: true, force: true });
  });

  async function makeTempDir(prefix: string): Promise<string> {
    await mkdir('.tmp', { recursive: true });
    const dir = refuseHeldOutPath(await mkdtemp(join('.tmp', prefix)));
    tempDirs.push(dir);
    return dir;
  }

  function cataloguePhoto(stamped: boolean, shade = 0, cornerBadge = false) {
    const width = 256, height = 256;
    const data = new Uint8Array(width * height * 4).fill(255);
    function paint(x: number, y: number, w: number, h: number, rgb: readonly number[]) {
      for (let row = y; row < y + h; row++) for (let col = x; col < x + w; col++) {
        data.set(rgb, (row * width + col) * 4);
      }
    }
    paint(88, 25, 80, 206, [96 + shade, 110 + shade, 124 + shade, 255]);
    if (cornerBadge) paint(8, 8, 26, 14, [24, 28, 34, 255]);
    if (stamped) for (let glyph = 0; glyph < 7; glyph++) {
      paint(43 + 28 * glyph, 182 - 19 * glyph, 4, 16, [215, 45, 48, 255]);
    }
    return encodeRgba8Png({ width, height, data });
  }

  it('reports a surviving cross-subject stamp even when the corner patches are clean', async () => {
    const dir = await makeTempDir('role-program-verdict-');
    const assets = join(dir, 'assets');
    await mkdir(assets);
    await writeFile(join(assets, 'clean.png'), cataloguePhoto(false));
    await writeFile(join(assets, 'stamp.png'), cataloguePhoto(true));
    const program = buildCatalogueFramingRoleProgram({
      name: 'Catalogue', width: 256, height: 256, margin: 0.075,
      background: [255, 255, 255], removeCornerMarks: true, shadow: 'remove',
    });
    const result = await runRoleProgramBatch({
      program: { ...program, reframe: null, pre: program.pre.filter(layer => layer.id === 'remove-corner-marks') },
      assets, destination: join(dir, 'out'), names: ['clean.png', 'stamp.png'],
      dryRun: false, resume: false, log: () => {},
    });
    expect(result?.failedInputs).toEqual([]);
    const [clean, stamped] = result!.photos;
    expect(clean?.verdict.state).toBe('clean');
    expect(stamped?.measurement.cornerMarkResidual).toBe(0);
    expect(stamped?.verdict).toMatchObject({ state: 'partial', doubts: expect.arrayContaining([
      expect.objectContaining({ layerId: 'remove-overlay-text', from: 'measured', gating: true, box: expect.any(Object) }),
    ]) });
  }, 60_000);

  it('parses --concurrency and --jobs for --program runs and rejects invalid or conflicting values', () => {
    const base = ['--program', 'p.json', '--assets', 'assets', '--out', 'out', '--local-only'];
    expect(parseRoleCatalogueArgs(base).concurrency).toBeUndefined();
    expect(parseRoleCatalogueArgs([...base, '--concurrency', '4']).concurrency).toBe(4);
    expect(parseRoleCatalogueArgs([...base, '--jobs', '12']).concurrency).toBe(12);
    expect(parseRoleCatalogueArgs([...base, '--jobs', '32']).concurrency).toBe(32);

    for (const bad of ['0', '33', '-1', '1.5', 'four', '04']) {
      expect(() => parseRoleCatalogueArgs([...base, '--concurrency', bad]), bad).toThrow(/expected an integer from 1 to 32/u);
      expect(() => parseRoleCatalogueArgs([...base, '--jobs', bad]), bad).toThrow(/expected an integer from 1 to 32/u);
    }
    expect(() => parseRoleCatalogueArgs([...base, '--concurrency', '2', '--jobs', '2'])).toThrow(/Repeated argument/u);
    expect(() => parseRoleCatalogueArgs([...base, '--jobs', '2', '--jobs', '3'])).toThrow(/Repeated argument/u);
  });

  it('matches serial JS output bit-for-bit under parallel workers, wasm PNG, journal order, and --resume', async () => {
    const dir = await makeTempDir('role-program-parallel-');
    const assets = join(dir, 'assets');
    await mkdir(assets);
    await writeFile(join(assets, '01-alpha.png'), cataloguePhoto(false, 0, true));
    await writeFile(join(assets, '02-beta.png'), cataloguePhoto(false, 12, true));
    await writeFile(join(assets, '03-corrupt.png'), Buffer.from('not-a-valid-png'));
    await writeFile(join(assets, '04-gamma.png'), cataloguePhoto(false, 24, true));
    await writeFile(join(assets, '05-delta.png'), cataloguePhoto(false, 36, true));

    const program = buildCatalogueFramingRoleProgram({
      name: 'Parallel Catalogue', width: 256, height: 256, margin: 0.08,
      background: [255, 255, 255], removeCornerMarks: true, shadow: 'remove',
    });
    const names = ['01-alpha.png', '02-beta.png', '03-corrupt.png', '04-gamma.png', '05-delta.png'];

    // Reference: serial + pure-JS PNG encoder
    vi.stubEnv('GIMPSHOP_PNG_ENCODER', 'js');
    const outJsSerial = join(dir, 'out-js-serial');
    const serial = (await runRoleProgramBatch({
      program, assets, destination: outJsSerial, names,
      dryRun: false, resume: false, log: () => {}, concurrency: 1,
    }))!;

    // Parallel + pure-JS PNG encoder (PNG bytes must also be byte-identical to serial JS)
    const outJsParallel = join(dir, 'out-js-parallel');
    const parallelJs = (await runRoleProgramBatch({
      program, assets, destination: outJsParallel, names,
      dryRun: false, resume: false, log: () => {}, concurrency: 3,
    }))!;

    // Parallel + default png-wasm encoder (decoded pixels must be bit-identical; PNG framing may differ)
    vi.unstubAllEnvs();
    const outWasmParallel = join(dir, 'out-wasm-parallel');
    const parallelWasm = (await runRoleProgramBatch({
      program, assets, destination: outWasmParallel, names,
      dryRun: false, resume: false, log: () => {}, jobs: 3,
    }))!;

    expect(serial.failedInputs).toHaveLength(1);
    expect(serial.failedInputs[0]!.photo).toBe('03-corrupt.png');
    expect(parallelJs.failedInputs).toEqual(serial.failedInputs);
    expect(parallelWasm.failedInputs).toEqual(serial.failedInputs);

    const expectedOrder = ['01-alpha.png', '02-beta.png', '04-gamma.png', '05-delta.png'];
    expect(serial.photos.map(p => p.photoId)).toEqual(expectedOrder);
    expect(parallelJs.photos.map(p => p.photoId)).toEqual(expectedOrder);
    expect(parallelWasm.photos.map(p => p.photoId)).toEqual(expectedOrder);

    // Journal rows stay in exact sorted order across parallel runs
    const readKeys = async (root: string) => (await readFile(join(root, 'rows.ndjson'), 'utf8'))
      .trim().split('\n').map(line => (JSON.parse(line) as { key: string }).key);
    const expectedJournalKeys = ['@set', ...names];
    expect(await readKeys(outJsSerial)).toEqual(expectedJournalKeys);
    expect(await readKeys(outJsParallel)).toEqual(expectedJournalKeys);
    expect(await readKeys(outWasmParallel)).toEqual(expectedJournalKeys);

    // Set summary and per-photo outputSha256 + decoded pixels match bit-for-bit
    expect(await readFile(join(outJsParallel, 'set-summary.json'), 'utf8'))
      .toBe(await readFile(join(outJsSerial, 'set-summary.json'), 'utf8'));
    expect(await readFile(join(outWasmParallel, 'set-summary.json'), 'utf8'))
      .toBe(await readFile(join(outJsSerial, 'set-summary.json'), 'utf8'));

    for (let i = 0; i < serial.photos.length; i++) {
      const fileName = `${serial.photos[i]!.photoId.replace(/\.[^.]+$/u, '')}-result.png`;
      expect(parallelJs.photos[i]!.outputSha256).toBe(serial.photos[i]!.outputSha256);
      expect(parallelWasm.photos[i]!.outputSha256).toBe(serial.photos[i]!.outputSha256);
      expect(await readFile(join(outJsParallel, fileName))).toEqual(await readFile(join(outJsSerial, fileName)));

      const dSerial = decodeSource(await readFile(join(outJsSerial, fileName)));
      const dWasm = decodeSource(await readFile(join(outWasmParallel, fileName)));
      expect(dSerial.ok && dWasm.ok).toBe(true);
      if (dSerial.ok && dWasm.ok) {
        let maxAbsDiff = 0;
        for (let p = 0; p < dSerial.source.rgba.length; p++) {
          const diff = Math.abs(dSerial.source.rgba[p]! - dWasm.source.rgba[p]!);
          if (diff > maxAbsDiff) maxAbsDiff = diff;
        }
        expect(maxAbsDiff).toBe(0);
      }
    }

    // Resume reuses completed receipts without appending duplicate rows for succeeded photos
    const journalBeforeResume = await readFile(join(outWasmParallel, 'rows.ndjson'), 'utf8');
    const resumed = (await runRoleProgramBatch({
      program, assets, destination: outWasmParallel, names,
      dryRun: false, resume: true, log: () => {}, concurrency: 2,
    }))!;
    expect(resumed.photos.map(p => p.outputSha256)).toEqual(parallelWasm.photos.map(p => p.outputSha256));
    const resumedKeys = await readKeys(outWasmParallel);
    // Only the previously failed row (03-corrupt.png) retries on resume; all completed rows and @set are reused
    expect(resumedKeys.filter(k => k === '@set')).toHaveLength(1);
    expect(resumedKeys.filter(k => k === '01-alpha.png')).toHaveLength(1);
    expect(journalBeforeResume.length).toBeGreaterThan(0);

    // CLI path through runCatalogue forwards --jobs
    const programPath = join(dir, 'program.json');
    await writeFile(programPath, JSON.stringify(program));
    const cliOut = join(dir, 'out-cli');
    const cliArgs = ['--program', programPath, '--assets', assets, '--out', cliOut, '--local-only',
      '--jobs', '2', '--photo', '01-alpha.png', '--photo', '02-beta.png'];
    const cliResult = await runCatalogue(parseRoleCatalogueArgs(cliArgs), () => {});
    expect(cliResult?.photos.map(p => p.photoId)).toEqual(['01-alpha.png', '02-beta.png']);

    // The same command keeps finished photos; another program must not overwrite their files without being asked to.
    const again = await runCatalogue(parseRoleCatalogueArgs(cliArgs), () => {});
    expect(again?.tally).toMatchObject({ done: 0, alreadyDone: 2 });
    const finished = await readFile(join(cliOut, '01-alpha-result.png'));
    await writeFile(programPath, JSON.stringify({ ...program, name: 'Another Catalogue' }));
    await expect(runCatalogue(parseRoleCatalogueArgs(cliArgs), () => {})).rejects.toThrow('--out holds a run of a different program');
    expect(await readFile(join(cliOut, '01-alpha-result.png'))).toEqual(finished);
  }, 90_000);
});
