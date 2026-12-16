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
