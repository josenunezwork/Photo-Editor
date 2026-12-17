import { describe, expect, it } from 'vitest';
import { perspectiveRoomFixture } from '@/test/perspectiveRoomFixture';
import { GENERAL_IMAGE_UPSCALE_COPY } from './upscale';
import { createLayerRenderCache, executeLayerProgram } from './layerProgramRunner';
import type { LayerProgram, PartAtlas } from './layerProgramTypes';
import { planPerspectiveFrame } from './perspectiveStraighten';
import { PERSPECTIVE_STRAIGHTEN_COPY } from './perspectiveStraightenRequest';

// The planner's reply from a recorded live run (R03-r1, model-outputs.json entry 0); the intent wording is generic here.
const R03_PLAN = JSON.parse(`{"kind":"layer-program-plan","intent":[{"id":"i1","say":"Correct the perspective so the front face of the product is dead-on and rectangular, like a flat orthographic drawing.","layerId":"reframe"}],"queries":[],"pre":[],"reframe":{"kind":"perspective","width":0,"height":0},"post":[],"summary":"Whole-photo keystone correction so the front face of the product is square-on and rectangular."}`) as Pick<LayerProgram, 'intent' | 'queries' | 'pre' | 'reframe' | 'post'>;
const program: LayerProgram = Object.freeze({
  programId: 'r03', sourceSha256: 'a'.repeat(64), steerEpoch: 0, attempts: [],
  intent: R03_PLAN.intent, queries: R03_PLAN.queries, pre: R03_PLAN.pre, reframe: R03_PLAN.reframe, post: R03_PLAN.post,
});

const source = perspectiveRoomFixture();
const atlas: PartAtlas = { nativeSize: source, workingSize: source, getMask: () => null,
  isReliable: () => false, listPicks: () => [], listParts: () => [] };
// A face rectangle in the middle of the room's tilted rails.
const face = (() => {
  const alpha = new Uint8Array(source.width * source.height);
  for (let y = 90; y < 270; y++) for (let x = 150; x < 350; x++) alpha[y * source.width + x] = 255;
  return { alpha, size: { width: source.width, height: source.height } };
})();
const run = (input: Partial<Parameters<typeof executeLayerProgram>[0]>) => executeLayerProgram({
  program, target: 'preview', workingSource: source, cache: createLayerRenderCache(), atlas,
  resolveMatte: () => { throw new Error('No matte expected'); },
  runSource: () => { throw new Error('No pixel patch expected'); },
  signal: new AbortController().signal, ...input,
});
const tone = { id: 'tone', kind: 'adjust', where: { part: 'whole-photo' },
  node: { type: 'exposure', params: { exposure: 0.2, blackLevel: 0 } } } as const;

describe('a reframe-only perspective program under a marked face', () => {
  it('parses the recorded plan as reframe-only', () => {
    expect(program.reframe).toEqual({ kind: 'perspective', width: 0, height: 0 });
    expect([program.queries.length, program.pre.length, program.post.length]).toEqual([0, 0, 0]);
  });

  it.each([
    ['writePermissionMask', { writePermissionMask: face }],
    ['userPermissionMask', { userPermissionMask: face }],
    ['both masks', { writePermissionMask: face, userPermissionMask: face }],
  ] as const)('%s: runs a whole-photo frame measured inside the marked face (ag-persparea)', async (_label, masks) => {
    const unmasked = await run({});
    expect(unmasked.reframeFrame?.transform.perspective).toBeDefined();
    const masked = await run(masks);
    console.log(`[perspective-face-runner] ${_label} reached=1 bytesEqual=${String(Buffer.from(masked.raster.data).equals(Buffer.from(unmasked.raster.data)))}`);
    expect(masked.aborted).toBe(false);
    expect(masked.reframeFrame?.transform.perspective).toBeDefined();
    // The face's bounding box is the line-search region; the frame still rewrites the whole photo.
    expect(masked.reframeFrame).toEqual(planPerspectiveFrame(source, source, true, undefined, { x: 150, y: 90, width: 200, height: 180 }));
    expect(masked.traces).toEqual([]);
    expect(masked.retainedPatches).toEqual([]);
    expect(masked.retainedAdjustments).toEqual([]);
  });

  it('keeps the scope refusal for any layer or query under a mask, and for upscale', async () => {
    const refused: string[] = [];
    for (const [label, variant] of [
      ['post tone', { ...program, post: [tone] }],
      ['pre tone', { ...program, pre: [tone] }],
      ['post patch', { ...program, post: [{ id: 'p', kind: 'patch', where: { part: 'whole-photo' }, source: { fill: [255, 0, 0] }, detail: 'none' }] }],
      ['query', { ...program, queries: [{ id: 'q', query: { text: 'the front face' } }] }],
    ] as const) {
      for (const masks of [{ writePermissionMask: face }, { userPermissionMask: face }]) {
        await expect(run({ program: variant as unknown as LayerProgram, ...masks })).rejects.toThrow(PERSPECTIVE_STRAIGHTEN_COPY.scope);
        refused.push(label);
      }
    }
    expect(refused).toHaveLength(8);
    const upscale = { ...program, reframe: { kind: 'upscale', width: 0, height: 0, scale: 2 } } as unknown as LayerProgram;
    for (const masks of [{ writePermissionMask: face }, { userPermissionMask: face }]) {
      await expect(run({ program: upscale, ...masks })).rejects.toThrow(GENERAL_IMAGE_UPSCALE_COPY.scope);
    }
  });
});
