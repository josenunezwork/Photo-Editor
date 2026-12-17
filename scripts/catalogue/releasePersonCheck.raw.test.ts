import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { PNG } from 'pngjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { writeSyntheticDng } from '@/lib/image/rawDng.testFixture';

// Review round 1 (F3): the release person check reads a DNG original through the RAW decoder, as Method does, so a
// Method-released DNG is not held as person-check-unavailable.
vi.mock('./localPersonEvidence', () => ({
  openLocalPersonModel: () => ({ segmentPeople: async () => null, close: async () => undefined }),
}));
vi.mock('./localMethod', async (original) => ({
  ...await original<typeof import('./localMethod')>(),
  openCatalogueSubjectSupport: async () => ({ support: {}, close: async () => undefined }),
}));

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

describe('release person check on a DNG Method released', () => {
  it('reads the DNG (clear), as it reads the PNG', async () => {
    await mkdir('.tmp', { recursive: true });
    const root = resolve(await mkdtemp('.tmp/release-person-raw-')); roots.push(root);
    const png = new PNG({ width: 32, height: 32 });
    png.data.fill(200);
    await writeFile(join(root, 'a.png'), PNG.sync.write(png));
    await writeFile(join(root, 'b.dng'), writeSyntheticDng({ patches: [[200, 60, 40], [60, 160, 80], [50, 80, 190], [128, 128, 128]], columns: 2, patchSize: 16 }).bytes);
    const { openReleasePersonReader, releasePersonHoldReason } = await import('./releasePersonCheck');
    const reader = openReleasePersonReader(root, {});
    try {
      expect(await reader.read('a.png')).toEqual({ verdict: 'clear' });
      const read = await reader.read('b.dng');
      expect(releasePersonHoldReason(read), JSON.stringify(read)).toBeNull();
    } finally { await reader.close(); }
  }, 240_000);
});
