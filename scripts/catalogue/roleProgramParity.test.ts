import { devPhotosPath } from '@/test/devPhotos';
import { readRealPhotoWith } from '@/test/realPhotoCache';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';
import { compileMethodV6ToRoleProgram } from '@/lib/automation/generalImage/roleProgram';
import {
  createFallbackCataloguePorts,
  buildCataloguePartAtlas,
  InMemoryLayerRenderCache,
  runRoleProgramCatalogue,
  runRoleProgramPhoto,
  type CataloguePhotoInput,
} from '@/lib/automation/generalImage/catalogueLayerRunner';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { handBuiltMethodVersion } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { readImageRgba, resizeRgbaBilinear } from '../engine-eval/imageIo';
import { catalogueFramingRoleProgramFromPrompt } from './roleProgramCatalogue';
import { parseRoleCatalogueArgs } from './args';
import { runCatalogue } from './run';
import { runMethodFiles, runRoleProgramMethodFiles } from './methodRun';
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

function darkenSubject(raster: Raster, factor: number): Raster {
  const data = raster.data.slice();
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i]!;
    const g = data[i + 1]!;
    const b = data[i + 2]!;
    // Darken non-white subject pixels while leaving the pure white backdrop intact.
    if (r < 240 || g < 240 || b < 240) {
      data[i] = Math.round(r * factor);
      data[i + 1] = Math.round(g * factor);
      data[i + 2] = Math.round(b * factor);
    }
  }
  return { width: raster.width, height: raster.height, data };
}

function injectCornerStamp(raster: Raster): Raster {
  const data = raster.data.slice();
  const x0 = Math.floor(raster.width * 0.01);
  const y0 = Math.floor(raster.height * 0.01);
  const x1 = Math.floor(raster.width * 0.06);
  const y1 = Math.floor(raster.height * 0.06);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const p = (y * raster.width + x) * 4;
      data[p] = 20;
      data[p + 1] = 20;
      data[p + 2] = 20;
      data[p + 3] = 255;
    }
  }
  return { width: raster.width, height: raster.height, data };
}

describe('E15 catalogue parity and seeded outlier escalation (0 tokens/photo)', () => {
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

  it.skipIf(!hasRealDevPhotos)(
    'achieves 20/20 deterministic parity across 2 repeats of the 10 real E15 catalogue photos at 0 tokens per photo',
    async () => {
      const savedLook = await handBuiltMethodVersion({
        name: 'E15 Catalogue Framing',
        request: E15_PROMPT,
        size: { width: 1000, height: 1000 },
        margin: 0.08,
        background: '#ffffff',
        shadow: 'remove',
        logos: { policy: 'remove' },
      });
      const roleProgram = compileMethodV6ToRoleProgram(savedLook.definition, {
        sourceMethodDigest: savedLook.contentDigest,
      });
      const promptProgram = catalogueFramingRoleProgramFromPrompt(E15_PROMPT);
      expect(promptProgram.reframe).toMatchObject({ width: 1000, height: 1000, margin: 0.08 });

      const repeatDigests: string[][] = [];
      let totalClean = 0;
      let totalTrials = 0;

      await mkdir('.tmp', { recursive: true });
      const work = await mkdtemp(join('.tmp', 'role-catalogue-proof-'));
      try {
        const programPath = join(work, 'program.json');
        await writeFile(programPath, JSON.stringify(roleProgram), { flag: 'wx' });
        // Two repeats: the CLI run and the saved-look entrypoint run must agree byte for byte (and run 0 is pinned).
        for (let repeat = 0; repeat < 2; repeat++) {
          const out = join(work, `repeat-${repeat}`);
          const result = repeat === 1
            ? await runRoleProgramMethodFiles({
                method: savedLook.definition,
                input: dirname(E15_BATCH_PHOTOS[0]!),
                out,
                sources: E15_BATCH_PHOTOS.map(path => basename(path)),
              })
            : await runCatalogue(parseRoleCatalogueArgs([
                '--program', programPath, '--assets', dirname(E15_BATCH_PHOTOS[0]!),
                '--out', out, '--local-only',
                ...E15_BATCH_PHOTOS.flatMap(path => ['--photo', basename(path)]),
              ]), () => {});
          if (!result) throw new Error('Catalogue run produced no receipt.');
          expect(result.failedInputs).toEqual([]);
          expect(result.writtenFiles).toHaveLength(11);
          expect(result.tokensUsed).toBe(0);
          expect(result.providerCalls).toBe(0);
          expect(result.spendMicros).toBe(0);
          expect(result.photos).toHaveLength(10);
          expect(result.outliers).toEqual([]);
          expect(result.escalationPlan).toBeNull();
          expect(result.summary.cleanCount).toBe(10);

          const digests: string[] = [];
          for (const row of result.photos) {
            totalTrials++;
            if (row.verdict.state === 'clean') totalClean++;
            digests.push(row.outputSha256);
            expect(row.raster.width).toBe(1000);
            expect(row.raster.height).toBe(1000);
            expect(row.measurement.subjectFound).toBe(true);
            expect(row.measurement.backgroundResidualRms).toBeLessThanOrEqual(3.0);
            expect(row.measurement.cornerMarkResidual).toBeLessThanOrEqual(0.015);
            expect(row.measurement.fill).toBeGreaterThanOrEqual(0.76);
            expect(row.measurement.fill).toBeLessThanOrEqual(0.92);
            expect(Math.abs((row.measurement.center?.[0] ?? 0) - 0.5)).toBeLessThanOrEqual(0.04);
            expect(Math.abs((row.measurement.center?.[1] ?? 0) - 0.5)).toBeLessThanOrEqual(0.04);
          }
          repeatDigests.push(digests);
        }

      } finally {
        await rm(work, { recursive: true, force: true });
      }

      expect(repeatDigests[0]).toEqual(baselineDigests.roleProgram);
      expect(totalTrials).toBe(20);
      expect(totalClean).toBe(20);
      // Determinism: both repeats produce byte-identical outputs on every photo.
      expect(repeatDigests[1]).toEqual(repeatDigests[0]);
    },
    90_000,
  );

  it.skipIf(!hasRealDevPhotos)(
    'captures and escalates seeded outliers on real E15 photos strictly from run measurements',
    async () => {
      const template = catalogueFramingRoleProgramFromPrompt(E15_PROMPT);
      const tightTemplate = {
        ...template,
        reframe: template.reframe?.kind === 'frame'
          ? { ...template.reframe, maxEnlargement: 1.35 }
          : template.reframe,
      };
      const basePhotos = await Promise.all(E15_BATCH_PHOTOS.slice(0, 4).map(async path => ({
        photoId: path.split('/').at(-1)!,
        source: await readRealPhoto(path),
      })));

      // Seeded outlier 1: severely underexposed (crushed) copy of real locker photo.
      const darkOutlier: CataloguePhotoInput = {
        photoId: 'seeded-dark-exposure.jpg',
        source: darkenSubject(basePhotos[0]!.source, 0.12),
      };
      // Seeded outlier 2: downscaled real photo that exceeds maxEnlargement (1.35x).
      const tinyOutlier: CataloguePhotoInput = {
        photoId: 'seeded-tiny-source.jpg',
        source: resizeRgbaBilinear(basePhotos[1]!.source, 250, 250),
      };
      // Seeded outlier 3: person mask present (fail-closed protection holds original pixels).
      const personPhoto = basePhotos[2]!.source;
      const personMask = new Uint8Array(personPhoto.width * personPhoto.height);
      for (let y = 100; y < 220; y++) for (let x = 100; x < 180; x++) personMask[y * personPhoto.width + x] = 255;
      const personOutlier: CataloguePhotoInput = {
        photoId: 'seeded-person-present.jpg',
        source: personPhoto,
        personMask,
      };
      // Seeded outlier 4: empty white frame with no product subject.
      const emptyOutlier: CataloguePhotoInput = {
        photoId: 'seeded-empty-frame.jpg',
        source: { width: 400, height: 400, data: new Uint8Array(400 * 400 * 4).fill(255) },
      };

      const result = await runRoleProgramCatalogue({
        template: tightTemplate,
        photos: [...basePhotos, darkOutlier, tinyOutlier, personOutlier, emptyOutlier],
        perPhotoCapMicros: 500_000,
      });

      expect(result.tokensUsed).toBe(0);
      expect(result.providerCalls).toBe(0);
      expect(result.spendMicros).toBe(0);

      const outlierMap = new Map(result.outliers.map(o => [o.photoId, o]));
      expect(outlierMap.get('seeded-dark-exposure.jpg')?.reasons).toContain('exposure-outlier');
      expect(outlierMap.get('seeded-tiny-source.jpg')?.reasons).toContain('enlargement-exceeded');
      expect(outlierMap.get('seeded-person-present.jpg')?.reasons).toContain('person-detected');
      expect(outlierMap.get('seeded-empty-frame.jpg')?.reasons).toContain('subject-missing');

      // Clean real photos stay unflagged.
      for (const clean of basePhotos) {
        expect(outlierMap.has(clean.photoId)).toBe(false);
      }

      // Escalation plan uses exact cap arithmetic and zero spend.
      expect(result.escalationPlan).not.toBeNull();
      const escalatedPhotos = result.escalationPlan!.requests.map(req => req.photo);
      expect(escalatedPhotos).toContain('seeded-tiny-source.jpg');
      expect(escalatedPhotos).toContain('seeded-person-present.jpg');
      expect(escalatedPhotos).toContain('seeded-empty-frame.jpg');
      expect(result.escalationPlan!.totalCapMicros).toBe(result.escalationPlan!.requests.length * 500_000);
    },
    30_000,
  );

  it.skipIf(!hasRealDevPhotos)(
    'detects a seeded residual corner stamp and degrades gracefully in browser-only tier on real E15 photos',
    async () => {
      const realPhoto = await readRealPhoto(E15_BATCH_PHOTOS[0]!);
      const baseTemplate = catalogueFramingRoleProgramFromPrompt(E15_PROMPT);

      // 1) Browser-only graceful degradation when template prefers a worker-only solver.
      const lamaTemplate = {
        ...baseTemplate,
        pre: baseTemplate.pre.map(layer => layer.id === 'remove-corner-marks' && layer.kind === 'patch'
          ? { ...layer, source: { inpaint: 'lama' as const }, optional: false }
          : layer),
      };
      const degraded = await runRoleProgramPhoto({
        photoId: 'real-degraded.jpg',
        source: realPhoto,
        template: lamaTemplate,
        ports: createFallbackCataloguePorts('browser-only'),
        cache: new InMemoryLayerRenderCache(),
      });
      expect(degraded.tokensUsed).toBe(0);
      expect(degraded.raster.width).toBe(1000);
      expect(degraded.raster.height).toBe(1000);
      expect(degraded.degradations).toHaveLength(1);
      expect(degraded.verdict.state).toBe('look');

      // 2) Seeded unremoved corner stamp after rendering is caught by measurement-driven outlier detection.
      const fallback = createFallbackCataloguePorts('browser-only');
      const stampedPorts = {
        ...fallback,
        async render(...args: Parameters<typeof fallback.render>) {
          const out = await fallback.render(...args);
          return injectCornerStamp(out);
        },
      };
      const stampedRun = await runRoleProgramCatalogue({
        template: baseTemplate,
        photos: [{ photoId: 'real-stamped.jpg', source: realPhoto }],
        ports: stampedPorts,
        perPhotoCapMicros: 500_000,
      });
      expect(stampedRun.outliers).toHaveLength(1);
      expect(stampedRun.outliers[0]?.reasons).toContain('corner-mark-residual');
      expect(stampedRun.escalationPlan?.requests[0]?.photo).toBe('real-stamped.jpg');
    },
    20_000,
  );
});
