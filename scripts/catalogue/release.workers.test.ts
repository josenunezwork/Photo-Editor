import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { crc32 } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Options } from './args';
import type { MethodRunOptions, MethodRunRow } from './methodRun';
import { methodWorkerCount } from './methodWorker';
import { planCatalogueRelease, releaseWorkers, runCatalogueRelease } from './release';

const GIB = 1024 ** 3;
const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

/** A PNG signature, IHDR and IEND: enough for a header read, never decoded. */
function pngHeader(width: number, height: number): Uint8Array {
  const chunk = (type: string, data: Uint8Array) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0); out.write(type, 4, 'latin1'); Buffer.from(data).copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IEND', new Uint8Array())]);
}

async function folder(files: Readonly<Record<string, Uint8Array | string>>) {
  await mkdir('.tmp', { recursive: true });
  const root = resolve(await mkdtemp('.tmp/release-workers-test-')); roots.push(root);
  const input = join(root, 'input');
  for (const [name, bytes] of Object.entries(files)) {
    await mkdir(join(input, name, '..'), { recursive: true });
    await writeFile(join(input, name), bytes);
  }
  return { root, input, out: join(root, 'out') };
}

/** Prepare holds every original, so Method and the person check see them all. */
const holdAll = vi.fn(async (options: Options) => {
  const { listings } = JSON.parse(await readFile(options.listings, 'utf8')) as { listings: { images: { path: string }[] }[] };
  return listings.map(listing => listing.images[0]!.path).map(source => ({ sourceImage: source, listingId: source, imageId: source,
    status: 'held' as const, complete: true, approvedForRelease: false, sourceSha256: 'a'.repeat(64), outputs: [], exceptions: [] }));
});
/** A Method stand-in whose outputs depend only on the sources, never on the worker count. */
const writeAll = async (options: MethodRunOptions): Promise<MethodRunRow[]> => (options.sources ?? []).map(source => ({
  source, status: 'written' as const, failures: [], sourceSha256: 'a'.repeat(64), originalUnchanged: true,
  outputs: [{ path: source + '-result.png', sha256: 'c'.repeat(64), verified: true as const }] }));

const machine = (available: number, cores = 18) => () => ({ available, cores });
const MP1 = { 'a.png': pngHeader(1000, 1000), 'b.png': pngHeader(800, 600) };
const MP48 = { 'a.png': pngHeader(8000, 6000), 'b.png': pngHeader(1000, 1000) };
/** What main derived: Method's count for an unknown photo size, capped at eight. */
const onMain = (available: number, cores = 18) => Math.min(8, methodWorkerCount(undefined, available, cores));

describe('catalogue release default worker count', () => {
  it('sizes a folder from its headers, setting the one shared SAM 3.1 child aside once', async () => {
    const ports = { prepare: holdAll, method: vi.fn(writeAll), personCheck: vi.fn(async () => new Map()), machine: machine(32 * GIB) };
    await runCatalogueRelease(await folder(MP1), ports);
    expect(onMain(32 * GIB)).toBe(6);
    // (32 - 1) / (5.25 + 4 x 2) GiB = 2 shared children of 4 workers each (Method groups 4 to a child): 8 jobs. One
    // child with 8 workers was slower than two with 4 each (w-samscale), so the default adds children, not workers.
    expect(ports.method).toHaveBeenCalledWith(expect.objectContaining({ jobs: 8 }));
    expect(holdAll).toHaveBeenLastCalledWith(expect.objectContaining({ concurrency: 8 }));
    // The person check still receives Method's own job count and sizes its workers from it.
    expect(ports.personCheck).toHaveBeenCalledWith(expect.objectContaining({ jobs: 8 }));
    // 24 GiB: (24 - 1) / 13.25 = 1 child, so 4 workers, as before.
    expect(await releaseWorkers({}, { largestSourcePixels: async () => 1e6, available: 24 * GIB, cores: 18 })).toEqual({ concurrency: 4, jobs: 4 });
    // 64 GiB fits 4 children; the ceiling of 8 workers needs 2.
    expect(await releaseWorkers({}, { largestSourcePixels: async () => 1e6, available: 64 * GIB, cores: 18 })).toEqual({ concurrency: 8, jobs: 8 });
    // 16 GiB free gave 2 workers when each worker was floored at 7.25 GiB for its own child; now it gives 4.
    expect(await releaseWorkers({}, { largestSourcePixels: async () => 1e6, available: 16 * GIB, cores: 18 })).toEqual({ concurrency: 4, jobs: 4 });
    expect(onMain(9 * GIB)).toBe(1);
    expect(await releaseWorkers({}, { largestSourcePixels: async () => 1e6, available: 9 * GIB, cores: 18 })).toEqual({ concurrency: 1, jobs: 1 });
    // Cores still cap the count.
    expect(await releaseWorkers({}, { largestSourcePixels: async () => 1e6, available: 64 * GIB, cores: 2 })).toEqual({ concurrency: 2, jobs: 2 });
  });

  it('gives a folder with a 48 MP photo no more workers than main', async () => {
    const ports = { prepare: holdAll, method: vi.fn(writeAll), machine: machine(32 * GIB) };
    await runCatalogueRelease(await folder(MP48), ports);
    const jobs = ports.method.mock.calls[0]![0].jobs!;
    expect(jobs).toBeLessThanOrEqual(onMain(32 * GIB));
    expect(jobs).toBe(4);
  });

  it('never gives an unreadable folder more workers than main', async () => {
    const ports = { prepare: holdAll, method: vi.fn(writeAll), machine: machine(32 * GIB) };
    await runCatalogueRelease(await folder({ ...MP1, 'c.jpg': 'not a photo' }), ports);
    expect(ports.method).toHaveBeenCalledWith(expect.objectContaining({ jobs: 4 }));
    expect(onMain(32 * GIB)).toBeGreaterThanOrEqual(4);
    expect(await releaseWorkers({}, { largestSourcePixels: async () => undefined, available: 9 * GIB, cores: 18 })).toEqual({ concurrency: onMain(9 * GIB), jobs: onMain(9 * GIB) });
  });

  it('passes explicit numbers through without reading a header', async () => {
    const largestSourcePixels = vi.fn(async () => 1e6);
    expect(await releaseWorkers({ jobs: 3, concurrency: 2 }, { largestSourcePixels, available: 64 * GIB, cores: 18 })).toEqual({ concurrency: 2, jobs: 3 });
    expect(largestSourcePixels).not.toHaveBeenCalled();
    const ports = { prepare: holdAll, method: vi.fn(writeAll), machine: machine(32 * GIB) };
    await runCatalogueRelease({ ...(await folder(MP1)), jobs: 3 }, ports);
    expect(ports.method).toHaveBeenCalledWith(expect.objectContaining({ jobs: 3 }));
    expect(holdAll).toHaveBeenLastCalledWith(expect.objectContaining({ concurrency: 8 }));
    expect(await releaseWorkers({ jobs: 3 }, { largestSourcePixels: async () => 48e6, available: 2 * GIB, cores: 1 })).toEqual({ concurrency: 1, jobs: 3 });
  });

  it('sizes each folder of a recursive release on its own photos', async () => {
    const files = { 'small/a.png': MP1['a.png'], 'small/b.png': MP1['b.png'], 'big/a.png': MP48['a.png'], 'big/b.png': MP48['b.png'] };
    const { root: _root, ...options } = await folder(files);
    const ports = { prepare: holdAll, method: vi.fn(writeAll), machine: machine(32 * GIB) };
    await runCatalogueRelease({ ...options, recursive: true }, ports);
    const byFolder = Object.fromEntries(ports.method.mock.calls.map(([call]) => [relative(options.input, call.input), call.jobs]));
    // 1 MP: two children of 4 at 32 GiB; 48 MP (4.36 GiB a worker): one child of 4.
    expect(byFolder).toEqual({ small: 8, big: 4 });
    const plan = await planCatalogueRelease({ ...options, recursive: true, dryRun: true, jobs: 2 });
    expect(plan).toMatchObject({ jobs: 2, folders: [{ folder: 'big', jobs: 2 }, { folder: 'small', jobs: 2 }] });
  });

  it('writes byte-identical outputs whatever the job count', async () => {
    const outputs = [];
    for (const jobs of [1, 3, undefined]) {
      const { root, ...options } = await folder(MP1);
      await runCatalogueRelease({ ...options, ...(jobs ? { jobs } : {}) }, { prepare: holdAll, method: writeAll, machine: machine(32 * GIB) });
      const files = (await readdir(options.out)).filter(name => name !== '.batch-locks').sort();
      outputs.push(await Promise.all(files.map(async name => [name, (await readFile(join(options.out, name), 'utf8')).replaceAll(root, '<root>')])));
    }
    expect(outputs[1]).toEqual(outputs[0]);
    expect(outputs[2]).toEqual(outputs[0]);
  });
});
