import { describe, expect, it } from 'vitest';
import type { Doubt, LayerProgram, PixelRect, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY } from '@/lib/automation/generalImage/layerProgramCopy';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { buildTier0SceneModel, createScenePartMaskHandle, pixelBoxToNormalizedBox } from '@/lib/automation/generalImage/sceneModel';
import { createSceneModelQueryResolver, runLayerProgramFlow } from './layerProgramFlow';

// A removal whose review finding carries no box. The scoped host fallback has no region to scope to; it must not
// count as a failed source for the layer nor close the planner's repair turn.

type Rgb = readonly [number, number, number];
const grey: Rgb = [160, 160, 160];
const red: Rgb = [220, 30, 30];
const rect = (x: number, y: number, width: number, height: number): PixelRect => ({ x, y, width, height });
const markBox = rect(30, 40, 20, 20);
const contains = (box: PixelRect, x: number, y: number) =>
  x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height;

function photo(size: Pick<Raster, 'width' | 'height'>): Raster {
  const { width, height } = size;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const wx = Math.floor((x + 0.5) * 100 / width), wy = Math.floor((y + 0.5) * 100 / height);
      data.set(contains(markBox, wx, wy) ? red : grey, (y * width + x) * 4);
      data[(y * width + x) * 4 + 3] = 255;
    }
  }
  return { ...size, data };
}

async function runRemoval(box: PixelRect | null) {
  const size = { width: 100, height: 100 };
  const nativeSize = size;
  const working = photo(size);
  const native = photo(nativeSize);
  const scene = buildTier0SceneModel({
    pixels: encodeGeneralImagePixels(size.width, size.height, working.data)!,
    nativeSize, documentRevision: 'unboxed-repair',
  })!;
  const template = scene.getPart('backdrop') ?? scene.listParts()[0]!;
  const alpha = Uint8Array.from({ length: 10_000 }, (_, i) => contains(markBox, i % 100, Math.floor(i / 100)) ? 255 : 0);
  const { unreliable: _unreliable, ...reliable } = template;
  scene.registerPart({
    ...reliable, name: 'mark', kind: 'mark', label: 'mark', tier: 1, provenance: 'derived', markCore: alpha,
    bounds: { working: markBox, native: markBox, normalized: pixelBoxToNormalizedBox(markBox, size) },
    coverage: markBox.width * markBox.height / 10_000,
    mask: createScenePartMaskHandle({ workingAlpha: alpha, working: size, native: nativeSize }),
  });
  const layerId = 'remove';
  const program: LayerProgram = {
    programId: 'unboxed-repair', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
    pre: [{ id: layerId, kind: 'patch', where: { part: 'mark' }, detail: 'none', source: { op: 'remove-mark', params: {} } }],
    post: [], reframe: null, queries: [], attempts: [],
    intent: [{ id: 'goal', layerId, say: 'Remove the printed mark.' }],
  };
  const doubt: Doubt = { layerId, primitive: 'seam', about: 'what', from: 'review', gating: true,
    box: box ? pixelBoxToNormalizedBox(box, size) : null, note: 'A seam remains where the mark was.' };
  const sources: string[] = [];
  const repairTurns: string[] = [];
  let reviews = 0;
  let latest = program;
  const result = await runLayerProgramFlow({
    programId: program.programId, sourceSha256: program.sourceSha256, workingSource: working, existingProgram: program,
    scene: { native: nativeSize, working: size, backdrop: 'plain', subject: null, tilt: null, corners: [],
      logoReference: false, upscale: false, inpaintDonorAvailable: true, markRemoval: true, parts: [] },
    atlas: scene.toPartAtlas(native), pace: 'until-complete', sharePreviews: true, imageServicesAllowed: false, steerEpoch: 0,
    isSteerEpochCurrent: () => true, signal: new AbortController().signal,
    runSource: (source, crop) => {
      sources.push(JSON.stringify(source));
      // The first removal leaves a one-level seam; the donor fill matches the surround.
      const fill: Rgb = 'op' in source ? [158, 158, 158] : grey;
      const data = crop.data.slice();
      for (let i = 0; i < data.length; i += 4) data.set(fill, i);
      return { ...crop, data };
    },
    groundQuery: createSceneModelQueryResolver(scene),
    propose: async ctx => {
      if (ctx.mode === 'repair') repairTurns.push(ctx.repair?.targetLayerId ?? '');
      return null;
    },
    competitionConfig: { enabledKinds: { removal: false } },
    onProgram: current => { latest = current; },
    review: async () => {
      reviews++;
      return { state: 'look', doubts: [doubt] };
    },
  });
  const attempts = latest.attempts.map(attempt => `${attempt.rung} ${attempt.sourceKind} ${attempt.outcome}`);
  return { result, sources, repairTurns, reviews, attempts, program: latest };
}

describe('removal repair on an unboxed finding', () => {
  it('runs the reviewed host retry and the planner repair turn instead of closing the layer', async () => {
    const run = await runRemoval(null);
    // The donor retry ran on the whole layer and was re-executed and reviewed like any host step.
    expect(run.sources).toContain(JSON.stringify({ inpaint: 'donor' }));
    expect(run.attempts[0]).toBe('host:retry-source:inpaint:donor source:inpaint:donor applied');
    // The donor source was never recorded as a refused or superseded rung for the layer.
    expect(run.attempts.filter(line => line.includes('inpaint:donor') && /(refused|superseded)$/.test(line))).toEqual([]);
    expect(run.program.attempts.filter(attempt => attempt.outcome === 'refused' || attempt.outcome === 'superseded')
      .map(attempt => attempt.sourceKind)).not.toContain('source:inpaint:donor');
    // The planner's repair turn was not closed by the unboxed finding.
    expect(run.repairTurns).toEqual(['remove']);
    // The task still ends unmet here (the review never clears and the stub planner declines), but only after the
    // planner's turn, and not with the closed-layer reason main gave.
    expect(run.attempts.indexOf('model:repair-layer model:repair-layer refused'))
      .toBeLessThan(run.attempts.indexOf('cannot-meet cannot-meet cannot-meet'));
    expect(run.program.attempts.at(-1)?.reason).not.toBe(COPY.unresolvedRemovalDefect);
  });

  it('keeps a boxed finding on the scoped fallback path', async () => {
    const run = await runRemoval(rect(28, 38, 24, 24));
    expect({ attempts: run.attempts, sources: run.sources, repairTurns: run.repairTurns, reviews: run.reviews,
      status: run.result.status }).toMatchInlineSnapshot(`
        {
          "attempts": [
            "host:retry-source:inpaint:donor source:inpaint:donor superseded",
            "cannot-meet cannot-meet cannot-meet",
          ],
          "repairTurns": [],
          "reviews": 1,
          "sources": [
            "{"op":"remove-mark","params":{}}",
          ],
          "status": "cannot-meet",
        }
      `);
  });
});
