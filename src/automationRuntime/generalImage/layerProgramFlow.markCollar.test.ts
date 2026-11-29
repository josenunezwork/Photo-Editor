import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PNG } from 'pngjs';
import { sliceDestinationRoi } from '@/lib/automation/generalImage/detailTransfer';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
import type { Doubt, LayerProgram, PartAtlas, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { MARK_COLLAR_RUNG } from '@/lib/automation/generalImage/markCollarRepair';
import { projectWriteScope } from '@/lib/automation/generalImage/matteExpr';
import { SourceUnavailableError } from '@/lib/automation/generalImage/sources';
import { runLayerProgramFlow } from './layerProgramFlow';

function loadFixture(folder: string, name: string): Raster {
  const { data, width, height } = PNG.sync.read(readFileSync(resolve('tests/fixtures/photos/mark-collar', folder, name + '.png')));
  return { data: new Uint8Array(data), width, height };
}

function fixtureMask(image: Raster): Uint8Array {
  return Uint8Array.from({ length: image.width * image.height }, (_, i) => image.data[i * 4]!);
}

describe('retained price-tag repair ladder', () => {
  it.each([
    { folder: 'grey-grille-price-tag', residualCount: 24, primitive: 'seam' },
    { folder: 'wood-door-seam-price-tag', residualCount: 12, primitive: 'seam' },
    { folder: 'wood-door-seam-price-tag', residualCount: 12, primitive: 'protected-detail' },
  ] as const)('refits the donor around the $folder pigment after a $primitive finding', async ({ folder, residualCount, primitive }) => {
    const source = loadFixture(folder, 'source');
    const donor = loadFixture(folder, 'donor');
    const archive = loadFixture(folder, 'archive');
    const truth = fixtureMask(loadFixture(folder, 'truth'));
    const matte = fixtureMask(loadFixture(folder, 'matte'));
    const archiveMatte = fixtureMask(loadFixture(folder, 'archive-matte'));
    const permission = fixtureMask(loadFixture(folder, 'scope'));
    const { width, height } = source;
    const size = { width, height };
    const residual: number[] = [];
    for (let i = 0; i < matte.length; i++) {
      const pixel = i * 4;
      if (truth[i] && source.data.subarray(pixel, pixel + 4).every((value, c) => value === donor.data[pixel + c])
        && source.data.subarray(pixel, pixel + 4).some((value, c) => value !== archive.data[pixel + c])) residual.push(i);
    }
    expect(residual).toHaveLength(residualCount);
    expect(residual.every(i => matte[i] === 0)).toBe(true);
    const markMask: PartAtlas['getMask'] = (ref, _grid, roi) => 'part' in ref && ref.part === 'tag'
      ? roi ? projectWriteScope(matte, size, size, roi) : matte : null;
    const atlas: PartAtlas = {
      workingSize: size, nativeSize: size,
      getMask: markMask,
      getMarkCore: markMask,
      isReliable: ref => 'part' in ref && ref.part === 'tag',
      listParts: () => ['tag'],
      listPicks: () => [],
    };
    const layerId = 'remove-tag';
    const where = { part: 'tag' } as const;
    const program: LayerProgram = {
      programId: 'price-tag', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
      pre: [{ id: layerId, kind: 'patch', detail: 'none', source: { op: 'remove-mark', params: {} }, where }],
      intent: [{ id: 'tag', layerId, say: 'Remove the price tag.' }],
      queries: [], post: [], reframe: null, attempts: [],
    };
    const doubt: Doubt = {
      layerId, primitive, about: 'where', from: 'review', gating: true,
      box: { left: 4000, right: 7500, top: 2000, bottom: 6200 },
      note: 'Pigment remains at the edge of the mark.',
    };
    const applied: string[] = [];
    const reviewResidue: number[] = [];
    let replayedArchive = false;
    const outcome = await runLayerProgramFlow({
      programId: program.programId, sourceSha256: program.sourceSha256, workingSource: source, existingProgram: program,
      scene: { native: size, working: size, backdrop: 'plain', subject: null, tilt: null, corners: [],
        logoReference: false, upscale: false, inpaintDonorAvailable: true, markRemoval: true, parts: [] },
      atlas, writePermissionMask: { alpha: permission, size },
      pace: 'until-complete', sharePreviews: true, imageServicesAllowed: false,
      steerEpoch: 0, isSteerEpochCurrent: () => true, signal: new AbortController().signal,
      runSource: (method, crop, alpha) => {
        if (!('inpaint' in method) || method.inpaint !== 'donor') {
          throw new SourceUnavailableError('op:remove-mark', 'The available methods could not establish a supported removal.');
        }
        const archived = projectWriteScope(archiveMatte, size, size, crop.roi);
        const matchesArchive = alpha.every((value, i) => value === archived[i]);
        replayedArchive ||= matchesArchive;
        return { ...crop, data: sliceDestinationRoi(matchesArchive ? archive : donor, crop.roi) };
      },
      groundQuery: () => { throw new Error('The fixture already contains its grounded target.'); },
      propose: async () => null,
      competitionConfig: { enabledKinds: { removal: false } },
      onProgram: current => {
        for (const attempt of current.attempts) {
          if (attempt.outcome === 'applied' && !applied.includes(attempt.rung)) applied.push(attempt.rung);
        }
      },
      review: async ({ after }) => {
        const left = residual.filter(i => source.data.subarray(i * 4, i * 4 + 4).every((value, c) => value === after.data[i * 4 + c])).length;
        reviewResidue.push(left);
        return left === 0 ? { state: 'clean', doubts: [] } : { state: 'look', doubts: [doubt] };
      },
    });
    expect(applied).toEqual(['host:retry-source:inpaint:donor', MARK_COLLAR_RUNG]);
    expect(replayedArchive).toBe(true);
    expect(reviewResidue).toEqual([residualCount, 0]);
    expect(outcome.status).toBe('completed');
    if (outcome.status !== 'completed') throw new Error('Expected an accepted local repair.');
    const steps = buildLayerProgramOperationRaster(outcome.execution).programSteps ?? [];
    const kept = renderLayerProgramPublication(source, steps, permission).after;
    expect(Buffer.from(outcome.execution.raster.data).equals(archive.data)).toBe(true);
    expect(Buffer.from(kept.data).equals(archive.data)).toBe(true);
    const cleanChanges = truth.reduce((count, covered, i) => count + Number(!covered
      && source.data.subarray(i * 4, i * 4 + 4).some((value, c) => value !== kept.data[i * 4 + c])), 0);
    expect(cleanChanges).toBe(0);
  });
});
