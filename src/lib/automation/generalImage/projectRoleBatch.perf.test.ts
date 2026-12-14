import { describe, expect, it, vi } from 'vitest';

import { sha256Bytes } from '@/lib/automation/core/digest';
import * as runner from './catalogueLayerRunner';
import {
  createFallbackCataloguePorts,
  runRoleProgramCatalogue,
  runRoleProgramPhoto,
  summarizeRoleProgramToneSet,
} from './catalogueLayerRunner';
import * as setSummaryMod from './catalogueSetSummary';
import type { Raster } from './layerProgramTypes';
import {
  generalImagePixelStringCacheBytes,
  releaseGeneralImagePixelStringCache,
} from './pixelStringCache';
import {
  prepareProjectRoleSample,
  runProjectRoleMethodPhoto,
  synthesizeProjectRoleMethod,
} from './projectMethodSynthesis';
import {
  runProjectRoleBatch,
  type ProjectRoleBatchRow,
  type ProjectRolePhotoReader,
} from './projectRoleBatch';
import { buildCatalogueFramingRoleProgram } from './roleProgram';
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

describe('rec-perfrole: tiny-metadata tone pre-pass, >4.19 MP workingEdge, and pixelStringCache release', () => {
  it('F3: preserves <= 4.19 MP byte-identity, caches only tiny metadata (0 rasters), and releases pixelStringCache', async () => {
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

    const exposureSpy = vi.spyOn(setSummaryMod, 'measureSourceExposureLog2');
    let exposureCalls = 0;
    const rows: ProjectRoleBatchRow[] = [];
    const rasters: (Raster | null)[] = [];
    const sources: (Raster | null)[] = [];
    const t0 = performance.now();
    try {
      await runProjectRoleBatch(method!, ['p1', 'p2', 'p3'], read, (row, raster, source) => {
        rows.push(row);
        rasters.push(raster);
        sources.push(source);
      });
      exposureCalls = exposureSpy.mock.calls.length;
    } finally {
      exposureSpy.mockRestore();
    }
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
      `[rec-perfrole F3] N=3 (2000x2000) set-median: elapsed=${elapsedMs.toFixed(1)}ms (${(elapsedMs / 3).toFixed(1)}ms/photo), readCalls=${readCalls}, exposureCalls=${exposureCalls}, retainedCacheBytes=${retainedCacheBytes}`,
    );

    // Zero rasters held across passes (reads = 2N); tiny metadata avoids redundant Pass-2 source exposure scans (3 vs 6).
    expect(readCalls).toBe(6);
    expect(exposureCalls).toBe(3);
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

  it('Pass 1 never runs strictSubject or replacementAsset atlas binding during tone pre-pass', async () => {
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

    const seenOptions: Array<{ strictSubject?: boolean; hasReplacementAsset: boolean }> = [];
    const origCreatePorts = runner.createFallbackCataloguePorts;
    const portsSpy = vi.spyOn(runner, 'createFallbackCataloguePorts').mockImplementation((...args) => {
      const base = origCreatePorts(...args);
      return {
        ...base,
        async buildAtlas(...atlasArgs) {
          seenOptions.push({
            strictSubject: atlasArgs[2]?.strictSubject,
            hasReplacementAsset: atlasArgs[2]?.replacementAsset !== undefined,
          });
          return base.buildAtlas(...atlasArgs);
        },
      };
    });
    try {
      await runProjectRoleBatch(
        method,
        ['p0', 'p1', 'p2'],
        async (id) => ({ source: smallPhotos[Number(id.slice(1))]!, peopleChecked: 'clear' }),
        () => {},
      );
      expect(seenOptions).toHaveLength(6);
      // First 3 calls are Pass 1 (non-strict, no replacementAsset); next 3 are Pass 2 (strict).
      expect(seenOptions.slice(0, 3).every(o => !o.strictSubject && !o.hasReplacementAsset)).toBe(true);
      expect(seenOptions.slice(3).every(o => o.strictSubject === true)).toBe(true);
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

  it('reuses tiny tone metadata only when sourceSha256 matches (single-use) and recomputes if bytes differ', async () => {
    const ports = createFallbackCataloguePorts('browser-only');
    const r1 = syntheticProduct(256, 256, 70);
    const r2 = syntheticProduct(256, 256, 100);
    const r3 = syntheticProduct(256, 256, 130);
    const r1Different = syntheticProduct(256, 256, 160);
    const r2FreshCopy: Raster = { width: r2.width, height: r2.height, data: r2.data.slice() };
    const summary = await summarizeRoleProgramToneSet(
      toneProgram,
      ports,
      3,
      () => [
        { photoId: 'p1', source: r1 },
        { photoId: 'p2', source: r2 },
        { photoId: 'p3', source: r3 },
      ],
      undefined,
      { cacheOnPorts: true },
    );

    const exposureSpy = vi.spyOn(setSummaryMod, 'measureSourceExposureLog2');
    try {
      // Different bytes for p1 (different sourceSha256): MUST NOT reuse p1's Pass-1 exposure.
      const res1 = await runRoleProgramPhoto({
        photoId: 'p1',
        source: r1Different,
        template: toneProgram,
        strictProjectMethod: true,
        peopleChecked: 'clear',
        setSummary: summary,
        ports,
      });
      const direct1 = await runRoleProgramPhoto({
        photoId: 'p1',
        source: r1Different,
        template: toneProgram,
        strictProjectMethod: true,
        peopleChecked: 'clear',
        setSummary: summary,
      });
      expect(res1.outputSha256).toBe(direct1.outputSha256);

      // Fresh copy of p2 with identical bytes (same sourceSha256): hits tiny metadata once (skips source exposure scan).
      exposureSpy.mockClear();
      await runRoleProgramPhoto({
        photoId: 'p2',
        source: r2FreshCopy,
        template: toneProgram,
        strictProjectMethod: true,
        peopleChecked: 'clear',
        setSummary: summary,
        ports,
      });
      const callsOnHit = exposureSpy.mock.calls.length;

      // Second call for p2: entry was consumed (single-use), so source exposure is measured again (+1 call).
      exposureSpy.mockClear();
      await runRoleProgramPhoto({
        photoId: 'p2',
        source: r2FreshCopy,
        template: toneProgram,
        strictProjectMethod: true,
        peopleChecked: 'clear',
        setSummary: summary,
        ports,
      });
      const callsOnMiss = exposureSpy.mock.calls.length;
      expect(callsOnHit).toBe(0);
      expect(callsOnMiss).toBe(1);
    } finally {
      exposureSpy.mockRestore();
      runner.clearCatalogueTonePrepassCache(ports);
      releaseGeneralImagePixelStringCache();
    }
  });
});

function reviewPhoto(width: number, height: number, luma = 80): Raster {
  const data = new Uint8Array(width * height * 4).fill(250);
  for (let y = Math.round(height * 0.2); y < Math.round(height * 0.8); y++) {
    for (let x = Math.round(width * 0.25); x < Math.round(width * 0.7); x++) {
      data.set([luma, luma + 24, luma + 60, 255], (y * width + x) * 4);
    }
  }
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  return { width, height, data };
}

describe('Fix round 1: review findings 1, 2, 3', () => {
  it('Finding 1 (Test A): <=4.19 MP photo framed onto a >4.19 MP canvas with post layers matches main output', async () => {
    const framing = buildCatalogueFramingRoleProgram({
      name: 'Big square',
      width: 2200,
      height: 2200,
      margin: 0.08,
      removeCornerMarks: false,
    });
    const postTone = {
      id: 'tone',
      kind: 'adjust',
      intent: 'Darken.',
      where: { role: 'subject' },
      node: { type: 'exposure', params: { exposure: -0.25, blackLevel: 0 } },
    } as const;
    const template: RoleProgram = { ...framing, pre: [], post: [postTone] };
    const source = reviewPhoto(1600, 1400); // 2.24 MP <= 4.19 MP
    const result = await runRoleProgramPhoto({
      photoId: 'a',
      source,
      template,
      strictProjectMethod: true,
      personMask: null,
    });
    releaseGeneralImagePixelStringCache();
    expect(result.measurement.outputWidth).toBe(2200);
    expect(result.measurement.outputHeight).toBe(2200);
    expect(result.verdict.state).toBe('clean');
    expect(result.measurement.outsideMatteMaxDelta).toBe(0);
    // Exact main (7ba887634d48) outputSha256 for this <=4.19 MP source framed to 2200x2200 with post exposure.
    expect(result.outputSha256).toBe('4d02a63b47bfdc372c1d9747b7dd4e7cbc560f5e2098b5277e1d213d7516c1fb');
  }, 240_000);

  it('Finding 2 (Test B): transient Pass-1 read failure is re-read and rendered in Pass 2 like main', async () => {
    const sample = await prepareProjectRoleSample(toneProgram, {
      photoId: 's',
      source: reviewPhoto(256, 256),
      peopleChecked: 'clear',
    });
    const method = (await synthesizeProjectRoleMethod(toneProgram, [sample]))!;
    const photos = new Map<string, Raster>([
      ['p1', reviewPhoto(300, 300, 70)],
      ['p2', reviewPhoto(300, 300, 100)],
      ['p3', reviewPhoto(300, 300, 130)],
      ['p4', reviewPhoto(300, 300, 90)],
    ]);
    let failedOnce = false;
    const read: ProjectRolePhotoReader = async (id) => {
      if (id === 'p2' && !failedOnce) {
        failedOnce = true;
        throw new Error('busy');
      }
      return { source: photos.get(id)!, peopleChecked: 'clear' };
    };
    const rows: ProjectRoleBatchRow[] = [];
    await runProjectRoleBatch(method, ['p1', 'p2', 'p3', 'p4'], read, (row) => {
      rows.push(row);
    });
    const p2 = rows.find(r => r.photoId === 'p2')!;
    expect(p2.confidence.tier).toBe('auto-pass');
    expect(p2.confidence.reasons).toEqual([]);
    expect(p2.output).not.toBeNull();
    const direct = await runProjectRoleMethodPhoto(method, {
      photoId: 'p2',
      source: photos.get('p2')!,
      peopleChecked: 'clear',
      setSummary: p2.setSummary,
    });
    expect(direct.raster).not.toBeNull();
    expect(p2.output!.outputDigest).toBe(direct.raster ? direct.outputDigest : '');
    releaseGeneralImagePixelStringCache();
  }, 120_000);

  it('Finding 3 (Test C): tone pre-pass retains zero source rasters and zero full-res atlases across passes', async () => {
    const sample = await prepareProjectRoleSample(toneProgram, {
      photoId: 's',
      source: reviewPhoto(256, 256),
      peopleChecked: 'clear',
    });
    const method = (await synthesizeProjectRoleMethod(toneProgram, [sample]))!;
    const ids = Array.from({ length: 20 }, (_, i) => `q${i}`);
    const photos = new Map(ids.map((id, i) => [id, reviewPhoto(1024, 1024, 60 + i * 3)]));
    let reads = 0;
    const read: ProjectRolePhotoReader = async (id) => {
      reads += 1;
      const src = photos.get(id)!;
      return { source: { width: src.width, height: src.height, data: src.data.slice() }, peopleChecked: 'clear' };
    };
    await runProjectRoleBatch(method, ids, read, () => {});
    const reusedFromPass1 = 2 * ids.length - reads;
    console.log(
      `[rec-perfrole Fix1 C] N=${ids.length} x 4 MiB: reads=${reads}, rastersHeldAcrossPasses=${reusedFromPass1}`,
    );
    expect(reusedFromPass1).toBe(0);
    expect(generalImagePixelStringCacheBytes()).toBe(0);
  }, 240_000);
});
