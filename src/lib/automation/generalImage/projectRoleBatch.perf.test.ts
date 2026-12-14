import { describe, expect, it, vi } from 'vitest';

import { sha256Bytes } from '@/lib/automation/core/digest';
import * as runner from './catalogueLayerRunner';
import {
  createFallbackCataloguePorts,
  runRoleProgramCatalogue,
  runRoleProgramPhoto,
  summarizeRoleProgramToneSet,
} from './catalogueLayerRunner';
import type { Raster } from './layerProgramTypes';
import {
  generalImagePixelStringCacheBytes,
  releaseGeneralImagePixelStringCache,
} from './pixelStringCache';
import {
  prepareProjectRoleSample,
  synthesizeProjectRoleMethod,
} from './projectMethodSynthesis';
import {
  runProjectRoleBatch,
  type ProjectRoleBatchRow,
  type ProjectRolePhotoReader,
} from './projectRoleBatch';
import { ROLE_PROGRAM_SCHEMA, type RoleProgram } from './roleProgramTypes';

function syntheticProduct(width: number, height: number, productLuma: number): Raster {
  const data = new Uint8Array(width * height * 4);
  const x0 = Math.floor(width * 0.25);
  const x1 = Math.floor(width * 0.75);
  const y0 = Math.floor(height * 0.25);
  const y1 = Math.floor(height * 0.75);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      const inside = x >= x0 && x < x1 && y >= y0 && y < y1;
      data[p] = inside ? productLuma : 248;
      data[p + 1] = inside ? Math.max(10, productLuma - 15) : 248;
      data[p + 2] = inside ? Math.max(10, productLuma - 30) : 248;
      data[p + 3] = 255;
    }
  }
  return { width, height, data };
}

const toneProgram: RoleProgram = {
  schema: ROLE_PROGRAM_SCHEMA,
  templateId: 'perf-tone-sync',
  name: 'Match tone',
  description: 'Match product brightness to set median.',
  execution: 'device-local',
  parameters: [],
  pre: [
    {
      id: 'match-tone',
      kind: 'adjust',
      intent: 'Match product exposure to set median',
      where: { role: 'subject' },
      node: { type: 'exposure', params: { exposure: 0.25 } },
      toneSync: { mode: 'set-median', maxExposureEv: 1.0, matchWhiteBalance: false },
    },
  ],
  reframe: null,
  post: [],
  policies: {
    personProtection: 'fail-closed',
    browserFallback: 'degrade',
    toneSync: 'set-median',
  },
};

const simpleProgram: RoleProgram = {
  schema: ROLE_PROGRAM_SCHEMA,
  templateId: 'perf-cache-leak',
  name: 'Brighten subject',
  description: 'Brighten product.',
  execution: 'device-local',
  parameters: [],
  pre: [
    {
      id: 'brighten',
      kind: 'adjust',
      intent: 'Brighten product',
      where: { role: 'subject' },
      node: { type: 'exposure', params: { exposure: 0.3 } },
    },
  ],
  reframe: null,
  post: [],
  policies: { personProtection: 'fail-closed', browserFallback: 'degrade' },
};

describe('rec-perfrole: tone-sync single read/atlas, >4.19 MP workingEdge, and pixelStringCache release', () => {
  it('F3: reads each photo once, avoids repeated atlas builds, releases pixelStringCache, and matches baseline outputs <= 4.19 MP', async () => {
    const smallSample = syntheticProduct(256, 256, 80);
    const sample = await prepareProjectRoleSample(toneProgram, {
      photoId: 'sample-0',
      source: smallSample,
      peopleChecked: 'clear',
    });
    expect(sample.raster).not.toBeNull();
    const method = await synthesizeProjectRoleMethod(toneProgram, [sample]);
    expect(method).not.toBeNull();

    releaseGeneralImagePixelStringCache();
    expect(generalImagePixelStringCacheBytes()).toBe(0);

    // Three 2000x2000 (4 MP) synthetic photos: <= GENERAL_IMAGE_LIMITS.maxPixels (4,194,304)
    const photos = new Map<string, Raster>([
      ['p1', syntheticProduct(2000, 2000, 70)],
      ['p2', syntheticProduct(2000, 2000, 100)],
      ['p3', syntheticProduct(2000, 2000, 130)],
    ]);
    let readCalls = 0;
    const read: ProjectRolePhotoReader = async (photoId) => {
      readCalls += 1;
      return { source: photos.get(photoId)!, peopleChecked: 'clear' };
    };

    const rows: ProjectRoleBatchRow[] = [];
    const rasters: (Raster | null)[] = [];
    const sources: (Raster | null)[] = [];
    const t0 = performance.now();
    await runProjectRoleBatch(method!, ['p1', 'p2', 'p3'], read, (row, raster, source) => {
      rows.push(row);
      rasters.push(raster);
      sources.push(source);
    });
    const elapsedMs = performance.now() - t0;
    const retainedCacheBytes = generalImagePixelStringCacheBytes();

    // Verify outputs & digests are byte-identical to independent single-photo strict runs with the same setSummary.
    expect(rows).toHaveLength(3);
    expect(rows.every(r => r.setSummary !== undefined)).toBe(true);
    for (let i = 0; i < rows.length; i++) {
      const id = rows[i]!.photoId;
      expect(sources[i]).toBe(photos.get(id));
      const direct = await runRoleProgramPhoto({
        photoId: id,
        source: photos.get(id)!,
        template: toneProgram,
        strictProjectMethod: true,
        peopleChecked: 'clear',
        setSummary: rows[i]!.setSummary,
      });
      if (rasters[i]) {
        expect(await sha256Bytes(rasters[i]!.data)).toBe(direct.outputSha256);
      }
    }
    releaseGeneralImagePixelStringCache();

    console.log(
      `[rec-perfrole F3] N=3 (2000x2000) set-median: elapsed=${elapsedMs.toFixed(1)}ms (${(elapsedMs / 3).toFixed(1)}ms/photo), readCalls=${readCalls}, retainedCacheBytes=${retainedCacheBytes}`,
    );

    expect(readCalls).toBe(3);
    expect(retainedCacheBytes).toBe(0);
  });

  it('F3 (>4.19 MP) & CLI F3: summarizeRoleProgramToneSet and non-strict runRoleProgramPhoto pass workingEdge above 4.19 MP', async () => {
    const bigPhoto = syntheticProduct(2500, 2000, 40); // 5 MP > 4,194,304 px
    const ports = createFallbackCataloguePorts('browser-only');
    let bigSubjectMaskNull = false;
    const seenWorkingEdges: (number | undefined)[] = [];
    const wrappedPorts = {
      ...ports,
      async buildAtlas(...args: Parameters<typeof ports.buildAtlas>) {
        seenWorkingEdges.push(args[2]?.workingEdge);
        const atlas = await ports.buildAtlas(...args);
        if (atlas.getMask({ part: 'subject' }, 'working') === null) bigSubjectMaskNull = true;
        return atlas;
      },
    };
    const summary = await summarizeRoleProgramToneSet(toneProgram, wrappedPorts, 3, () => [
      { photoId: 'b1', source: bigPhoto },
      { photoId: 'b2', source: bigPhoto },
      { photoId: 'b3', source: bigPhoto },
    ]);

    expect(bigSubjectMaskNull).toBe(false);
    expect(seenWorkingEdges).toEqual([1024, 1024, 1024]);
    // Dark product (luma ~40) has deeply negative log2 exposure; whole-frame average would be near 0.
    expect(summary?.exposureLog2?.median).toBeDefined();
    expect(summary!.exposureLog2!.median).toBeLessThan(-2.0);

    // Non-strict runRoleProgramPhoto / runRoleProgramCatalogue on > 4.19 MP (2050x2050 = 4,202,500 px)
    const bigNonStrict = syntheticProduct(2050, 2050, 60);
    const nonStrictResult = await runRoleProgramPhoto({
      photoId: 'big-non-strict',
      source: bigNonStrict,
      template: simpleProgram,
    });
    expect(nonStrictResult.measurement.subjectFound).toBe(true);
    expect(nonStrictResult.verdict.state).toBe('clean');

    releaseGeneralImagePixelStringCache();
  });

  it('F10: releases pixelStringCache in finally for runProjectRoleBatch and runRoleProgramCatalogue (normal and error/abort)', async () => {
    const sample = await prepareProjectRoleSample(simpleProgram, {
      photoId: 's0',
      source: syntheticProduct(256, 256, 60),
      peopleChecked: 'clear',
    });
    const method = await synthesizeProjectRoleMethod(simpleProgram, [sample]);
    expect(method).not.toBeNull();

    releaseGeneralImagePixelStringCache();
    expect(generalImagePixelStringCacheBytes()).toBe(0);

    const pA = syntheticProduct(2000, 2000, 55);
    const pB = syntheticProduct(2000, 2000, 65);
    const pC = syntheticProduct(2000, 2000, 75);
    const byId = new Map([['a', pA], ['b', pB], ['c', pC]]);
    const read: ProjectRolePhotoReader = async (id) => ({
      source: byId.get(id)!,
      peopleChecked: 'clear',
    });

    await runProjectRoleBatch(method!, ['a', 'b', 'c'], read, () => {});
    const retainedAfterBatch = generalImagePixelStringCacheBytes();
    console.log(
      `[rec-perfrole F10] Retained pixelStringCache after runProjectRoleBatch: ${retainedAfterBatch} bytes`,
    );
    expect(retainedAfterBatch).toBe(0);

    // Also verify runRoleProgramCatalogue releases pixelStringCache.
    await runRoleProgramCatalogue({
      template: simpleProgram,
      learnBrandMarks: false,
      photos: [
        { photoId: 'a', source: pA },
        { photoId: 'b', source: pB },
        { photoId: 'c', source: pC },
      ],
    });
    expect(generalImagePixelStringCacheBytes()).toBe(0);

    // Verify release even when visit throws mid-batch.
    await expect(
      runProjectRoleBatch(method!, ['a', 'b', 'c'], read, () => {
        throw new Error('stop-early');
      }),
    ).rejects.toThrow('stop-early');
    expect(generalImagePixelStringCacheBytes()).toBe(0);
  });

  it('bounds pre-pass atlas work to one buildCataloguePartAtlas per photo on set-median batches', async () => {
    const smallPhotos = [
      syntheticProduct(256, 256, 70),
      syntheticProduct(256, 256, 100),
      syntheticProduct(256, 256, 130),
    ];
    const sample = await prepareProjectRoleSample(toneProgram, {
      photoId: 's0',
      source: smallPhotos[1]!,
      peopleChecked: 'clear',
    });
    const method = (await synthesizeProjectRoleMethod(toneProgram, [sample]))!;

    let atlasCalls = 0;
    const origCreatePorts = runner.createFallbackCataloguePorts;
    const portsSpy = vi.spyOn(runner, 'createFallbackCataloguePorts').mockImplementation((...args) => {
      const base = origCreatePorts(...args);
      return {
        ...base,
        async buildAtlas(...atlasArgs) {
          atlasCalls += 1;
          return base.buildAtlas(...atlasArgs);
        },
      };
    });
    try {
      let readCalls = 0;
      await runProjectRoleBatch(
        method,
        ['p0', 'p1', 'p2'],
        async (id) => {
          readCalls += 1;
          return { source: smallPhotos[Number(id.slice(1))]!, peopleChecked: 'clear' };
        },
        () => {},
      );
      expect(readCalls).toBe(3);
      expect(atlasCalls).toBe(3);
    } finally {
      portsSpy.mockRestore();
      releaseGeneralImagePixelStringCache();
    }
  });

  it('keeps workingEdge undefined at <= 4.19 MP (2048x2048 boundary) and passes 1024 above 4.19 MP', async () => {
    const atBoundary = syntheticProduct(2048, 2048, 80); // 4,194,304 px === GENERAL_IMAGE_LIMITS.maxPixels
    const basePorts = createFallbackCataloguePorts('browser-only');
    const seenEdges: (number | undefined)[] = [];
    const ports = {
      ...basePorts,
      buildAtlas(...args: Parameters<typeof basePorts.buildAtlas>) {
        seenEdges.push(args[2]?.workingEdge);
        return basePorts.buildAtlas(...args);
      },
    };
    await runRoleProgramPhoto({
      photoId: 'boundary-4mp',
      source: atBoundary,
      template: simpleProgram,
      ports,
    });
    expect(seenEdges).toEqual([undefined]);
    releaseGeneralImagePixelStringCache();
  });

  it('enforces the 64 MiB source byte cap on larger batches while keeping outputs byte-identical', async () => {
    const smallSample = syntheticProduct(256, 256, 80);
    const sample = await prepareProjectRoleSample(toneProgram, {
      photoId: 'sample-cap',
      source: smallSample,
      peopleChecked: 'clear',
    });
    const method = (await synthesizeProjectRoleMethod(toneProgram, [sample]))!;

    // 5 photos x 2000x2000 RGBA (16,000,000 B each = 80,000,000 B > 64 MiB = 67,108,864 B):
    // First 4 (64,000,000 B <= 64 MiB) stay cached; the 5th is dropped after Pass 1 and re-read in Pass 2.
    const ids = ['c1', 'c2', 'c3', 'c4', 'c5'];
    const lumas = [70, 85, 100, 115, 130];
    const photos = new Map<string, Raster>(ids.map((id, idx) => [id, syntheticProduct(2000, 2000, lumas[idx]!)]));
    const perPhotoReads = new Map<string, number>();
    let totalReads = 0;
    const read: ProjectRolePhotoReader = async (photoId) => {
      totalReads += 1;
      perPhotoReads.set(photoId, (perPhotoReads.get(photoId) ?? 0) + 1);
      return { source: photos.get(photoId)!, peopleChecked: 'clear' };
    };

    const rows: ProjectRoleBatchRow[] = [];
    const rasters: (Raster | null)[] = [];
    await runProjectRoleBatch(method, ids, read, (row, raster) => {
      rows.push(row);
      rasters.push(raster);
    });

    expect(totalReads).toBe(6);
    expect(perPhotoReads.get('c1')).toBe(1);
    expect(perPhotoReads.get('c4')).toBe(1);
    expect(perPhotoReads.get('c5')).toBe(2);
    expect(generalImagePixelStringCacheBytes()).toBe(0);

    // The 5th (re-read) photo still matches a direct strict render with the run's setSummary.
    const direct5 = await runRoleProgramPhoto({
      photoId: 'c5',
      source: photos.get('c5')!,
      template: toneProgram,
      strictProjectMethod: true,
      peopleChecked: 'clear',
      setSummary: rows[4]!.setSummary,
    });
    expect(rasters[4]).not.toBeNull();
    expect(await sha256Bytes(rasters[4]!.data)).toBe(direct5.outputSha256);
    releaseGeneralImagePixelStringCache();
  });

  it('releases pixelStringCache when aborted mid-batch', async () => {
    const sample = await prepareProjectRoleSample(simpleProgram, {
      photoId: 's-abort',
      source: syntheticProduct(256, 256, 60),
      peopleChecked: 'clear',
    });
    const method = (await synthesizeProjectRoleMethod(simpleProgram, [sample]))!;

    releaseGeneralImagePixelStringCache();
    const controller = new AbortController();
    const big = syntheticProduct(2000, 2000, 75);
    await expect(
      runProjectRoleBatch(
        method,
        ['a1', 'a2'],
        async () => ({ source: big, peopleChecked: 'clear' }),
        () => {
          controller.abort();
        },
        controller.signal,
      ),
    ).rejects.toThrow();
    expect(generalImagePixelStringCacheBytes()).toBe(0);
  });

  it('never reuses a tone pre-pass entry if the Raster object identity differs', async () => {
    const basePorts = createFallbackCataloguePorts('browser-only');
    let buildCalls = 0;
    const ports = {
      ...basePorts,
      buildAtlas(...args: Parameters<typeof basePorts.buildAtlas>) {
        buildCalls += 1;
        return basePorts.buildAtlas(...args);
      },
    };
    const r1 = syntheticProduct(256, 256, 70);
    const r2 = syntheticProduct(256, 256, 100);
    const r3 = syntheticProduct(256, 256, 130);
    const r1Clone: Raster = { width: r1.width, height: r1.height, data: r1.data.slice() };
    await summarizeRoleProgramToneSet(
      toneProgram,
      ports,
      3,
      () => [
        { photoId: 'p1', source: r1 },
        { photoId: 'p2', source: r2 },
        { photoId: 'p3', source: r3 },
      ],
      undefined,
      { cacheOnPorts: true, strictProjectMethod: true },
    );
    expect(buildCalls).toBe(3);

    // Passing a cloned (distinct reference) Raster for p1 must NOT hit the pre-pass cache.
    await runRoleProgramPhoto({
      photoId: 'p1',
      source: r1Clone,
      template: toneProgram,
      strictProjectMethod: true,
      peopleChecked: 'clear',
      ports,
    });
    expect(buildCalls).toBe(4);

    // Passing the exact Raster reference for p2 hits the pre-pass cache once (buildCalls stays 4).
    await runRoleProgramPhoto({
      photoId: 'p2',
      source: r2,
      template: toneProgram,
      strictProjectMethod: true,
      peopleChecked: 'clear',
      ports,
    });
    expect(buildCalls).toBe(4);

    // A second call for p2 must rebuild because entries are single-use.
    await runRoleProgramPhoto({
      photoId: 'p2',
      source: r2,
      template: toneProgram,
      strictProjectMethod: true,
      peopleChecked: 'clear',
      ports,
    });
    expect(buildCalls).toBe(5);
    runner.clearCatalogueTonePrepassCache(ports);
    releaseGeneralImagePixelStringCache();
  });
});
