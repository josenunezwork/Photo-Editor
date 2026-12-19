import { devPhotosPath } from '@/test/devPhotos';
import { existsSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { compileMethodV6ToRoleProgram } from '@/lib/automation/generalImage/roleProgram';
import { handBuiltMethodVersion } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { catalogueFramingRoleProgramFromPrompt } from './roleProgramCatalogue';
import { parseRoleCatalogueArgs } from './args';
import { runCatalogue } from './run';
import { runRoleProgramMethodFiles } from './methodRun';
import baselineDigests from './fixtures/marketplace-baseline-digests.json';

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

describe('E15 catalogue parity (role-program CLI vs entrypoint, 0 tokens/photo)', () => {
  const hasRealDevPhotos = E15_BATCH_PHOTOS.every(path => existsSync(path));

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
});
