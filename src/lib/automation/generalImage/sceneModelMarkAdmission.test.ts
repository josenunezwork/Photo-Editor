import { describe, expect, it } from 'vitest';
import type { PartQuery, PixelRect } from './layerProgramTypes';
import { encodeGeneralImagePixels } from './pixels';
import { buildTier0SceneModel, createScenePartMaskHandle, pixelBoxToNormalizedBox } from './sceneModel';
import { analyzePartSurface, buildScenePartBounds } from './sceneModelAnalysis';
import type { SceneModelTools, SceneRawSegmentMask } from './sceneModelTypes';

type Find = Extract<PartQuery, { kind: 'find' }>;
const rect = (x: number, y: number, width: number, height: number): PixelRect => ({ x, y, width, height });

function fixture(width = 300, height = width, grey = 150) {
  const size = { width, height };
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set([grey, grey, grey, 255], i);
  const region = (box: PixelRect, rgb: readonly number[], score: number): SceneRawSegmentMask => {
    const alpha = new Uint8Array(width * height);
    for (let y = box.y; y < box.y + box.height; y++) {
      for (let x = box.x; x < box.x + box.width; x++) {
        const i = y * width + x;
        alpha[i] = 255;
        data.set(rgb, i * 4);
      }
    }
    return { ...size, alpha, score, scoreKind: 'detector-confidence' };
  };
  const scene = (tools: SceneModelTools = {}) => {
    const model = buildTier0SceneModel({
      pixels: encodeGeneralImagePixels(width, height, data)!, nativeSize: size, documentRevision: 'grounding', tools,
    })!;
    const frame = rect(0, 0, width, height);
    const workingAlpha = new Uint8Array(width * height).fill(255);
    model.registerPart({
      name: 'product', kind: 'product', label: 'product', tier: 0, coverage: 1,
      bounds: buildScenePartBounds(frame, size, size),
      surface: analyzePartSurface({ ...size, data }, workingAlpha, frame),
      confidence: 1, scoreKind: 'classical', provenance: 'tier0-classical',
      mask: createScenePartMaskHandle({ workingAlpha, working: size, native: size }),
    });
    return model;
  };
  return { scene, region, near: (box: PixelRect) => pixelBoxToNormalizedBox(box, size) };
}

const detect = (matches: Record<string, SceneRawSegmentMask>): SceneModelTools => ({
  segmentText: async (noun) => matches[noun] ? [matches[noun]] : [],
});
const find = (noun: string, scope: Partial<Find> = {}): Find => ({ kind: 'find', noun, count: 'all', ...scope });

describe('mark and person protection', () => {
  it.each([rect(102, 90, 94, 90), rect(164, 90, 32, 90)])('keeps a solid red product block out of a scoped text fallback (%j)', async box => {
    const image = fixture();
    image.region(rect(126, 112, 48, 42), [190, 22, 25, 255], 0.95);
    const near = image.near(box);
    const scene = image.scene(detect({}));
    expect((await scene.groundPartQuery('target', find('red overlay text', { near }))).status).toBe('missing');
    expect(scene.toPartAtlas().getMask({ part: 'target' }, 'working')).toBeNull();
  });

  it('records a person below the ordinary object cutoff and excludes that evidence from mark grounding', async () => {
    const image = fixture();
    const face = image.region(rect(110, 115, 40, 50), [190, 115, 85, 255], 0.75);
    const scene = image.scene(detect({ person: face, blemish: { ...face, score: 0.62 } }));
    const protection = await scene.groundPartQuery('people', { kind: 'auto-people' });
    expect(protection.status).toBe('resolved');
    expect(scene.toPartAtlas().getMask({ part: 'people' }, 'working')).toEqual(face.alpha);
    expect((await scene.groundPartQuery('target', find('blemish'))).status).toBe('missing');
  });

  it('records face protection when a person query misses', async () => {
    const image = fixture();
    const face = image.region(rect(110, 115, 40, 50), [190, 115, 85, 255], 0.75);
    const scene = image.scene(detect({ face }));
    expect((await scene.groundPartQuery('people', { kind: 'auto-people' })).status).toBe('resolved');
    expect(scene.toPartAtlas().getMask({ part: 'people' }, 'working')).toEqual(face.alpha);
  });

  it('leaves failed protection unresolved and retries when detection recovers', async () => {
    const image = fixture();
    const face = image.region(rect(110, 115, 40, 50), [190, 115, 85, 255], 0.75);
    let recovered = false;
    const scene = image.scene({ segmentText: async noun => recovered && noun === 'person' ? [face] : null });
    const result = await scene.groundPartQuery('people', { kind: 'auto-people' });
    expect(result.status).toBe('missing');
    expect(scene.toPartAtlas().getMask({ part: 'people' }, 'working')).toBeNull();
    recovered = true;
    expect((await scene.groundPartQuery('people', { kind: 'auto-people' })).status).toBe('resolved');
    expect(scene.toPartAtlas().getMask({ part: 'people' }, 'working')).toEqual(face.alpha);
  });

  it('requires its own completed protection check after an empty scene description search', async () => {
    const image = fixture();
    let working = true;
    const scene = image.scene({ segmentText: async () => working ? [] : null });
    await scene.ensurePart({ kind: 'people-and-products' });
    working = false;
    const protection = await scene.groundPartQuery('people', { kind: 'auto-people' });
    expect(protection.status).toBe('missing');
    expect(scene.toPartAtlas().getMask({ part: 'people' }, 'working')).toBeNull();
  });
});
