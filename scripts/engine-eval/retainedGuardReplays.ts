/** Drive the repair ladder with retained development-photo crops and donor replies. */
import { join } from 'node:path';
import { runLayerProgramFlow } from '@/automationRuntime/generalImage/layerProgramFlow';
import { sliceDestinationRoi } from '@/lib/automation/generalImage/detailTransfer';
import type { Doubt, LayerProgram, PartAtlas, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { MARK_COLLAR_RUNG } from '@/lib/automation/generalImage/markCollarRepair';
import { projectWriteScope } from '@/lib/automation/generalImage/matteExpr';
import { SourceUnavailableError } from '@/lib/automation/generalImage/sources';
import { readImageRgba } from './imageIo';

export const retainedPositiveIds = ['grey-grille-price-tag', 'blue-door-stock-label', 'wood-door-seam-price-tag'] as const;
export type RetainedPositive = typeof retainedPositiveIds[number];

export async function replayRetainedPositive(id: RetainedPositive, historical?: 'r03-miss') {
  const directory = join('tests/fixtures/photos/mark-collar', id);
  const load = (name: string) => readImageRgba(join(directory, name + '.png'));
  const [source, donor, archive, mattePng, scopePng, truthPng] = await Promise.all([
    load('source'), load('donor'), load('archive'), load('matte'), load('scope'), load('truth'),
  ]);
  const size = { width: source.width, height: source.height };
  const mask = (image: Raster) => Uint8Array.from({ length: size.width * size.height }, (_, i) => image.data[i * 4]!);
  const matte = mask(mattePng), scope = mask(scopePng), truth = mask(truthPng);
  const equalPixel = (first: Raster, second: Raster, pixel: number) => first.data.subarray(pixel * 4, pixel * 4 + 4)
    .every((byte, channel) => byte === second.data[pixel * 4 + channel]);
  const residual = Array.from(truth.keys()).filter(i => truth[i] && equalPixel(source, donor, i) && !equalPixel(source, archive, i));
  if (!residual.length || residual.some(i => matte[i])) throw new Error(`Missing retained repair evidence for ${id}.`);
  const touchup = new Uint8Array(matte.length);
  for (const i of residual) touchup[i] = 255;
  const lookup: PartAtlas['getMask'] = (ref, _grid, roi) => 'part' in ref && ref.part === 'tag'
    ? roi ? projectWriteScope(matte, size, size, roi) : matte : null;
  const atlas: PartAtlas = {
    workingSize: size, nativeSize: size,
    getMask: lookup, getMarkCore: lookup,
    isReliable: ref => lookup(ref, 'working') !== null,
    listParts: () => ['tag'], listPicks: () => [],
  };
  const layerId = 'remove-tag';
  const program: LayerProgram = {
    programId: id, sourceSha256: 'a'.repeat(64), steerEpoch: 0,
    pre: [{ id: layerId, kind: 'patch', detail: 'none', source: { op: 'remove-mark', params: {} }, where: { part: 'tag' } }],
    intent: [{ id: 'tag', layerId, say: 'Remove the price tag.' }], queries: [], post: [], reframe: null, attempts: [],
  };
  const doubt: Doubt = {
    layerId, primitive: 'seam', about: 'what', from: 'review', gating: true,
    box: { left: 2100, right: 8000, top: 2900, bottom: 7100 }, note: 'Pigment remains at the edge of the mark.',
  };
  const attempts = new Set<string>();
  const outcome = await runLayerProgramFlow({
    programId: id, sourceSha256: program.sourceSha256, workingSource: source, nativeSource: source, existingProgram: program,
    scene: { native: size, working: size, backdrop: 'plain', subject: null, tilt: null, corners: [],
      logoReference: false, upscale: false, inpaintDonorAvailable: true, markRemoval: true, parts: [] },
    atlas, writePermissionMask: { alpha: scope, size }, pace: 'until-complete', sharePreviews: true, imageServicesAllowed: false,
    steerEpoch: 0, isSteerEpochCurrent: () => true, signal: AbortSignal.timeout(30_000),
    runSource: (method, crop, alpha) => {
      if (!('inpaint' in method)) throw new SourceUnavailableError('op:remove-mark', 'The retained measured source refused.');
      const extra = projectWriteScope(touchup, size, size, crop.roi);
      const coversMiss = alpha.some((value, i) => value && extra[i]);
      const output = coversMiss ? archive : donor;
      const data = sliceDestinationRoi(output, crop.roi);
      if (coversMiss && historical === 'r03-miss') {
        for (const pixel of residual.slice(0, 3)) {
          const x = pixel % size.width - crop.roi.x, y = Math.floor(pixel / size.width) - crop.roi.y;
          if (x >= 0 && y >= 0 && x < crop.roi.width && y < crop.roi.height) {
            data.set(source.data.subarray(pixel * 4, pixel * 4 + 4), (y * crop.roi.width + x) * 4);
          }
        }
      }
      return { ...crop, data };
    },
    groundQuery: entry => ({ kind: 'missing', id: entry.id, query: entry.query,
      noun: 'price tag', reason: 'This residue has no separate grounded target.' }),
    propose: async () => null,
    competitionConfig: { enabledKinds: { removal: false } },
    onProgram: current => {
      for (const attempt of current.attempts) if (attempt.outcome === 'applied') attempts.add(attempt.rung);
    },
    review: async ({ after }) => residual.some(i => equalPixel(source, after, i))
      ? { state: 'look', doubts: [doubt] } : { state: 'clean', doubts: [] },
  });
  const final = 'execution' in outcome ? outcome.execution?.raster : undefined;
  const remaining = final ? residual.filter(i => equalPixel(source, final, i)).length : residual.length;
  return {
    allowed: remaining === 0,
    remaining, expectedResidual: residual.length, collar: attempts.has(MARK_COLLAR_RUNG),
    fallback: attempts.has('host:retry-source:inpaint:donor'),
    outcome: outcome.status, attempts: [...attempts],
  };
}

/** Match the rendered no-op against native Keep while retaining the original gating finding. */
export async function replayNoOp() {
  const size = { width: 64, height: 64 };
  const alpha = new Uint8Array(size.width * size.height), data = new Uint8Array(alpha.length * 4);
  for (let i = 0; i < alpha.length; i++) {
    const x = i % size.width, y = Math.floor(i / size.width);
    alpha[i] = x >= 40 && x < 54 && y >= 40 && y < 54 ? 255 : 0;
    data.set(alpha[i] ? [230, 20, 25, 255] : [210, 210, 210, 255], i * 4);
  }
  const source = { ...size, data };
  const lookup: PartAtlas['getMask'] = (ref, _grid, roi) => 'pick' in ref && ref.pick === 2
    ? roi ? projectWriteScope(alpha, size, size, roi) : alpha : null;
  const atlas: PartAtlas = { workingSize: size, nativeSize: size, getMask: lookup,
    isReliable: ref => lookup(ref, 'working') !== null, listParts: () => [], listPicks: () => [2] };
  const layerId = 'remove';
  const program: LayerProgram = {
    programId: 'identical-repair', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
    pre: [{ id: layerId, kind: 'patch', where: { pick: 2 }, source: { fill: 'match-ring' }, detail: 'none' }],
    intent: [{ id: 'goal', layerId, say: 'Remove the badge.' }], queries: [], reframe: null, post: [], attempts: [],
  };
  const doubt: Doubt = { layerId, primitive: 'protected-detail', about: 'where', box: null, from: 'review',
    gating: true, note: 'There is a visible border.' };
  let reviews = 0;
  const outcome = await runLayerProgramFlow({
    programId: program.programId, sourceSha256: program.sourceSha256, existingProgram: program, workingSource: source, atlas,
    scene: { native: size, working: size, backdrop: 'plain', subject: null, tilt: null, corners: [],
      logoReference: false, upscale: false, parts: [] },
    pace: 'until-complete', sharePreviews: true, imageServicesAllowed: false, steerEpoch: 0,
    isSteerEpochCurrent: () => true, signal: AbortSignal.timeout(10_000),
    groundQuery: entry => ({ kind: 'missing', id: entry.id, query: entry.query, noun: 'badge', reason: 'No new part.' }),
    runSource: (_method, crop) => ({ ...crop, data: crop.data.map((value, i) => i % 4 === 3 ? value : 210) }),
    review: async () => {
      reviews++;
      return { state: 'look', doubts: [doubt] };
    },
    propose: async () => ({
      kind: 'layer-program-cannot-meet', layerId, reason: 'Border unresolved.',
      deliverBestDraft: true, summary: 'Border unresolved.',
    }),
  });
  const superseded = outcome.program?.attempts.some(attempt => attempt.rung === 'host:adjust-matte:protect-ring'
    && attempt.outcome === 'superseded') ?? false;
  return { allowed: !superseded || reviews !== 1, superseded, reviews, status: outcome.status };
}

/** Replay the two saved T4 write masks as detector replies, with and without an external fence. */
export async function replayOverlayCompletion(directory: string) {
  const { readFile } = await import('node:fs/promises');
  const { buildTier0SceneModel, pixelBoxToNormalizedBox } = await import('@/lib/automation/generalImage/sceneModel');
  const { encodeGeneralImagePixels } = await import('@/lib/automation/generalImage/pixels');
  type PixelRect = import('@/lib/automation/generalImage/layerProgramTypes').PixelRect;
  const source = await readImageRgba(join(directory, 'source.png'));
  const size = { width: source.width, height: source.height };
  const maskDirectory = join(directory, 'masks', 'removal');
  const receipt = JSON.parse(await readFile(join(maskDirectory, 'receipts.json'), 'utf8')) as {
    publication: { writeFile: string; roi: PixelRect }[];
  };
  if (receipt.publication.length === 0) throw new Error('No T4 saved publication mask.');
  const noun = 'red promotional text';
  const pixels = encodeGeneralImagePixels(source.width, source.height, source.data)!;
  const publications = [];
  for (const { writeFile, roi } of receipt.publication) {
    if (!/^[\w.-]+\.png$/.test(writeFile) || roi.x < 0 || roi.y < 0 || roi.x + roi.width > size.width || roi.y + roi.height > size.height) {
      throw new Error('Invalid T4 saved publication-mask location.');
    }
    const retained = await readImageRgba(join(maskDirectory, writeFile));
    if (retained.width !== roi.width || retained.height !== roi.height) throw new Error('Invalid T4 publication grid.');
    const alpha = new Uint8Array(size.width * size.height);
    for (let y = 0; y < roi.height; y++) {
      for (let x = 0; x < roi.width; x++) alpha[(roi.y + y) * size.width + roi.x + x] = retained.data[(y * roi.width + x) * 4]!;
    }
    const query = { kind: 'find', noun, count: 'all', near: pixelBoxToNormalizedBox(roi, size) } as const;
    const ground = async (fenced: boolean) => {
      const scene = buildTier0SceneModel({ pixels, nativeSize: size, documentRevision: 'retained-overlay',
        tools: { segmentText: async prompt => prompt === noun ? [{ ...size, alpha, score: 0.95, scoreKind: 'detector-confidence' }] : [] },
      });
      if (!scene) throw new Error('Invalid T4 source grid.');
      const result = await scene.groundPartQuery('mark', query, undefined, fenced ? { hasExternalWriteScope: true } : undefined);
      return { status: result.status, mask: scene.getPart('mark')?.mask.resolveWorkingMask() };
    };
    const first = await ground(true), second = await ground(false);
    const added = second.mask && first.mask
      ? second.mask.reduce((count, value, i) => count + Number(value > first.mask![i]!), 0) : null;
    publications.push({ writeFile, first: first.status, second: second.status, added });
  }
  return { allowed: publications.every(entry => entry.first === 'resolved' && entry.second === 'resolved'), publications };
}
