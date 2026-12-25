import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildCatalogueFramingRoleProgram } from '@/lib/automation/generalImage/roleProgram';
import { type RoleProgram } from '@/lib/automation/generalImage/roleProgramTypes';
import { encodePngBytes } from '../engine-eval/imageIo';
import { decodeSource } from '../marketplaceBatch/decode';
import { runRoleProgramCatalogueFiles } from './roleProgramCatalogue';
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

const dirs: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  while (dirs.length) await rm(dirs.pop()!, { recursive: true, force: true });
});

describe('roleProgramCatalogue pool sizing, PNG encoding, and parallel streaming parity', () => {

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
  }, 180_000);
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
  }, 180_000);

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
  }, 180_000);
});
