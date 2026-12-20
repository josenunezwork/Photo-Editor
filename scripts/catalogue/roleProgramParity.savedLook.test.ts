import { devPhotosPath } from '@/test/devPhotos';
import { readRealPhotoWith } from '@/test/realPhotoCache';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';
import { buildCataloguePartAtlas } from '@/lib/automation/generalImage/catalogueLayerRunner';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { handBuiltMethodVersion } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { readImageRgba } from '../engine-eval/imageIo';
import { runMethodFiles } from './methodRun';
import baselineDigests from './fixtures/marketplace-baseline-digests.json';
import { measureCataloguePhoto } from '@/lib/automation/generalImage/catalogueSetSummary';

/** The eval harness decoder, memoised per worker; each caller gets its own copy of the pixels. */
async function readRealPhoto(path: string): Promise<Raster> {
  const raster = await readRealPhotoWith(path, 'engine-eval-imageIo', async () => {
    const image = await readImageRgba(path);
    return { width: image.width, height: image.height, rgba: image.data };
  });
  return { width: raster.width, height: raster.height, data: raster.rgba };
}

const DEV_PHOTO_ROOT = devPhotosPath('smb');
const E15_BATCH_PHOTOS = [
  '01-61362GY-A_f1.jpg',
  '02-62362TN-A_f.jpg',
  '03-63362BL-A_f1.jpg',
  '05-66362GY-A_f.jpg',
  '06-66016TN-A_f.jpg',
  '07-51365GY-A_f.jpg',
  '08-52365TN-A_f1.jpg',
  '09-53365BL-A_f1.jpg',
  '10-54368TN-A_f.jpg',
  '20-S-61362GY-A_f3.jpg',
].map(file => join(DEV_PHOTO_ROOT, 'lockers-1000', file));

const E15_PROMPT = 'Use the same catalogue framing for this product as for the rest of the set. Remove the old corner brand badge. Make a 1000 × 1000 px square on pure white. Center the entire product with white margins balanced left to right and top to bottom, about 80 px on each end of its longest side. Preserve the product proportions and hardware.';

describe('E15 saved-look parity (wasm vs js encoder, 0 tokens/photo)', () => {
  const hasRealDevPhotos = E15_BATCH_PHOTOS.every(path => existsSync(path));

  it.skipIf(!hasRealDevPhotos)('runs the default saved-look entrypoint across the E15 trials', async () => {
    const savedLook = await handBuiltMethodVersion({
      name: 'E15 Catalogue Framing', request: E15_PROMPT, size: { width: 1000, height: 1000 },
      margin: 0.08, background: '#ffffff', shadow: 'remove', logos: { policy: 'remove' },
    });
    await mkdir('.tmp', { recursive: true });
    const work = await mkdtemp(join('.tmp', 'default-catalogue-proof-'));
    const hashes: string[][] = [], pixelHashes: string[][] = [];
    const holds: string[] = [];
    try {
      // Two runs in one process are what catch nondeterminism; a third adds no failure mode (every run is also pinned to a
      // saved digest). Run 0 saves with the CLI's pinned wasm PNG encoder; run 1 with GIMPSHOP_PNG_ENCODER=js, the
      // browser's encoder, whose bytes stay pinned to the pre-wasm baseline. Decoded pixels must match across both.
      for (let repeat = 0; repeat < 2; repeat++) {
        const out = join(work, `repeat-${repeat}`);
        vi.stubEnv('GIMPSHOP_PNG_ENCODER', repeat === 1 ? 'js' : 'wasm');
        const receipt = await runMethodFiles({ method: savedLook.definition, input: dirname(E15_BATCH_PHOTOS[0]!), out,
          sources: E15_BATCH_PHOTOS.map(path => basename(path)), jobs: 1 });
        expect(receipt.providerRequests).toBe(0);
        expect(receipt.providerSpend).toBe(0);
        vi.unstubAllEnvs();
        const repeatHashes: string[] = [], repeatPixels: string[] = [];
        for (const row of receipt.rows) {
          if (row.status !== 'written') {
            holds.push(`${row.source}: ${row.failures.join(', ')}`);
            continue;
          }
          const output = row.outputs.find(item => item.path.endsWith('-result.png'));
          if (!output) throw new Error(`Missing PNG for ${row.source}`);
          const source = await readRealPhoto(join(dirname(E15_BATCH_PHOTOS[0]!), row.source));
          const rendered = await readImageRgba(join(out, output.path));
          const atlas = buildCataloguePartAtlas(source, row.sourceSha256!);
          const measurement = measureCataloguePhoto({ photoId: row.source, sourceSha256: row.sourceSha256!, source, rendered, atlas,
            expectedBg: [255, 255, 255], outsideMatteMaxDelta: 0, cornerMarksDetected: 0, personDetected: false, enlargementScale: null });
          expect(rendered).toMatchObject({ width: 1000, height: 1000 });
          expect(measurement.subjectFound).toBe(true);
          expect(measurement.backgroundResidualRms).toBeLessThanOrEqual(3);
          expect(measurement.cornerMarkResidual).toBeLessThanOrEqual(0.015);
          expect(measurement.fill).toBeGreaterThanOrEqual(0.76);
          expect(measurement.fill).toBeLessThanOrEqual(0.92);
          expect(Math.abs((measurement.center?.[0] ?? 0) - 0.5)).toBeLessThanOrEqual(0.04);
          expect(Math.abs((measurement.center?.[1] ?? 0) - 0.5)).toBeLessThanOrEqual(0.04);
          repeatHashes.push(output.sha256);
          repeatPixels.push(createHash('sha256').update(rendered.data).digest('hex'));
        }
        hashes.push(repeatHashes);
        pixelHashes.push(repeatPixels);
      }
      expect(hashes[0]).toEqual(baselineDigests.savedLookWasm);
      expect(holds).toEqual([]);
      expect(hashes[0]).toHaveLength(10);
      expect(hashes[1]).toEqual(baselineDigests.savedLook);
      expect(pixelHashes[0]).toHaveLength(10);
      expect(pixelHashes[1]).toEqual(pixelHashes[0]);
    } finally {
      vi.unstubAllEnvs();
      await rm(work, { recursive: true, force: true });
    }
  }, 180_000);
});
