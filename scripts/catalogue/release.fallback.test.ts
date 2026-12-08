import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import type { MethodRunOptions, MethodRunRow } from './methodRun';
import type { ImageRow } from './report';
import { releaseFallbackEdge, releaseShorterEdge, runCatalogueRelease } from './release';

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

const prepared = (source: string, status: ImageRow['status']) => ({
  sourceImage: source, listingId: source, imageId: source, status, complete: true, approvedForRelease: status === 'prepared',
  sourceSha256: 'a'.repeat(64), outputs: status === 'prepared' ? [{ path: source, sha256: 'b'.repeat(64) }] : [], exceptions: [],
});
const written = (source: string): MethodRunRow => ({ source, status: 'written', failures: [], sourceSha256: 'a'.repeat(64),
  originalUnchanged: true, outputs: [{ path: source + '.png', sha256: 'c'.repeat(64), verified: true }] });
const whitePng = (width: number, height: number) => encodeRgba8Png({ width, height, data: new Uint8Array(width * height * 4).fill(255) });

async function folder(files: Record<string, Uint8Array | string>) {
  await mkdir('.tmp', { recursive: true });
  const root = resolve(await mkdtemp('.tmp/release-fallback-test-')); roots.push(root);
  const input = join(root, 'input'); await mkdir(input);
  for (const [name, bytes] of Object.entries(files)) await writeFile(join(input, name), bytes);
  return { input, out: join(root, 'out') };
}

/** Runs a release on fake stages and returns the Look and options Method was handed, and the saved Prepare spec. */
async function release(files: Record<string, Uint8Array | string>) {
  const options = await folder(files);
  const names = Object.keys(files).sort();
  const runMethod = vi.fn(async (_: MethodRunOptions) => names.slice(3).map(written));
  const report = await runCatalogueRelease(options, {
    prepare: async () => names.map((name, i) => prepared(name, i < 3 ? 'prepared' : 'held')), method: runMethod });
  const spec = JSON.parse(await readFile(join(options.out, 'spec.json'), 'utf8')) as { sizes: { width: number; height: number }[] };
  const handed = runMethod.mock.calls[0]![0];
  const target = (handed.method as { artifact: { targetProfile: { width: number; height: number } } }).artifact.targetProfile;
  return { report, spec, handed, target };
}

describe('catalogue release fallback Look', () => {
  it('keeps 2000 when the median original reaches it within 1.25x or a size is unknown, else fits the median', () => {
    expect(releaseFallbackEdge([])).toBe(2000);
    expect(releaseFallbackEdge([1000, 1000, null])).toBe(2000);
    expect(releaseFallbackEdge([3000, 2400, 1600])).toBe(2000);
    expect(releaseFallbackEdge([1000, 1000, 1000, 1000, 1000])).toBe(1000);
    expect(releaseFallbackEdge([1000, 1500, 1500, 4000])).toBe(1200);
    expect(releaseFallbackEdge([1550, 1700])).toBe(1200);
    expect(releaseFallbackEdge([640])).toBe(1000);
    expect(releaseShorterEdge(whitePng(1000, 800))).toBe(800);
    expect(releaseShorterEdge(new TextEncoder().encode('not an image'))).toBeNull();
  });
  it('sizes both stages to a folder of 1000 px originals and lets Method learn from every original', async () => {
    const files = Object.fromEntries(['a', 'b', 'c', 'd', 'e'].map(name => [name + '.png', whitePng(1000, 1000)]));
    const { report, spec, handed, target } = await release(files);
    expect(spec.sizes).toEqual([{ name: 'square', width: 1000, height: 1000 }]);
    expect(target).toMatchObject({ width: 1000, height: 1000 });
    expect(handed).toMatchObject({ sources: ['d.png', 'e.png'], witnessSources: ['a.png', 'b.png', 'c.png', 'd.png', 'e.png'] });
    expect(report).toMatchObject({ released: 5, held: 0, exitCode: 0 });
  });
  it('keeps today\'s 2000 x 2000 Look for large originals and for files whose size the header does not give', async () => {
    const large = await release(Object.fromEntries(['a', 'b', 'c', 'd'].map(name => [name + '.png', whitePng(1600, 2400)])));
    expect(large.spec.sizes).toEqual([{ name: 'square', width: 2000, height: 2000 }]);
    expect(large.target).toMatchObject({ width: 2000, height: 2000 });
    const unknown = await release({ 'a.jpg': 'a', 'b.jpg': 'b', 'c.jpg': 'c', 'd.jpg': 'd' });
    expect(unknown.spec.sizes).toEqual([{ name: 'square', width: 2000, height: 2000 }]);
  });
});
