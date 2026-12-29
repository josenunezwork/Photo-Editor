import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFallbackCataloguePorts } from '@/lib/automation/generalImage/catalogueLayerRunner';
import { ROLE_PROGRAM_SCHEMA, type RoleProgram } from '@/lib/automation/generalImage/roleProgramTypes';
import { encodePngBytes } from '../engine-eval/imageIo';
import { decodeSource } from '../marketplaceBatch/decode';
import {
  encodeRoleProgramPng,
  roleBatchWorkerCount,
  runRoleProgramCatalogueFiles,
} from './roleProgramCatalogue';
import { parseRoleCatalogueArgs } from './args';
import { runRoleProgramBatch } from './roleProgramBatch';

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

it('refuses two photos whose results would be one file on a Mac, before anything is written', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'role-same-name-'));
  dirs.push(dir);
  const assets = join(dir, 'in'), outDir = join(dir, 'out'), names = ['gr\u00fcn.png', 'gru\u0308n.jpg'];
  await mkdir(assets);
  for (const name of names) await writeFile(join(assets, name), makeTinyProductPng(64, 64));
  await expect(runRoleProgramCatalogueFiles({ programOrMethod: framingProgram, photoPaths: names.map(name => join(assets, name)), outDir })).rejects.toThrow('names would collide');
  // A dry run stops before any photo is rendered; the names are compared before that.
  await expect(runRoleProgramBatch({ program: framingProgram, assets, destination: outDir, names, dryRun: true, resume: false, log: () => undefined })).rejects.toThrow('names would collide');
  expect(await access(outDir).then(() => true, () => false)).toBe(false);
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
});
