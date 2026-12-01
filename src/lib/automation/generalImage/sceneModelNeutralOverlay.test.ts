import { describe, expect, it, vi } from 'vitest';
import { adaptResolveMatteForRunner, createSceneModelQueryResolver } from '@/automationRuntime/generalImage/layerProgramFlow';
import { sliceRgbaRect } from './areaEdit';
import { buildLayerProgramOperationRaster, renderNativeLayerProgramPublication } from './layerProgramKeep';
import { groundLayerProgramQueries } from './layerProgramGrounding';
import { createLayerRenderCache, executeLayerProgram } from './layerProgramRunner';
import type { LayerProgram, PixelRect, Raster } from './layerProgramTypes';
import { encodeGeneralImagePixels } from './pixels';
import { buildTier0SceneModel, createScenePartMaskHandle } from './sceneModel';

const size = { width: 320, height: 240 };
const background = [245, 245, 245, 255] as const;
const red = [205, 31, 50, 255] as const;
const blue = [35, 65, 205, 255] as const;
const green = [25, 150, 40, 255] as const;
const goal = 'Remove the promo text. Keep the product intact.';

function photo(colour: readonly number[], x = 108, y = 189) {
  const data = new Uint8Array(size.width * size.height * 4);
  const ink = new Uint8Array(size.width * size.height);
  const paint = (left: number, top: number, width: number, height: number, rgba: readonly number[]) => {
    for (let py = top; py < top + height; py++) {
      for (let px = left; px < left + width; px++) data.set(rgba, (py * size.width + px) * 4);
    }
  };
  paint(0, 0, size.width, size.height, background);
  paint(65, 30, 190, 130, [61, 68, 76, 255]);
  const caption = (left: number, top: number, rgba: readonly number[]) => {
    for (const letter of ['H', 'E', 'L', 'L', 'O']) {
      for (let row = 0; row < 18; row++) {
        for (let col = 0; col < 12; col++) {
          const on = col < 3 || (letter === 'H' && (col >= 9 || (row >= 7 && row < 10)))
            || (letter === 'E' && (row < 3 || (row >= 7 && row < 10) || row >= 15))
            || (letter === 'L' && row >= 15) || (letter === 'O' && (col >= 9 || row < 3 || row >= 15));
          if (!on) continue;
          const index = (top + row) * size.width + left + col;
          data.set(rgba, index * 4);
          ink[index] = 255;
        }
      }
      left += 16;
    }
  };
  caption(x, y, colour);
  return { raster: { ...size, data } satisfies Raster, ink, caption, paint };
}

function sceneFor(raster: Raster, native: { width: number; height: number } = size) {
  const segmentText = vi.fn(async () => []);
  const scene = buildTier0SceneModel({
    pixels: encodeGeneralImagePixels(raster.width, raster.height, raster.data)!,
    nativeSize: native, documentRevision: 'neutral-overlay',
    tools: { segmentText },
  })!;
  return { scene, segmentText };
}

function program(noun = 'promo text'): LayerProgram {
  return {
    programId: 'overlay', sourceSha256: 'a'.repeat(64), steerEpoch: 0, attempts: [],
    queries: [{ id: 'overlay', query: { kind: 'find', noun, count: 'one' } }],
    intent: [{ id: 'remove-overlay', layerId: 'repair', say: goal }],
    pre: [{ id: 'repair', kind: 'patch', where: { part: 'overlay' }, source: { op: 'remove-mark', params: {} }, detail: 'none' }],
    reframe: null, post: [],
  };
}

const ground = (scene: ReturnType<typeof sceneFor>['scene'], noun = 'promo text') =>
  groundLayerProgramQueries(program(noun), createSceneModelQueryResolver(scene), new AbortController().signal, goal);

function changedOutside(before: Raster, after: Raster, ink: Uint8Array) {
  let inside = 0;
  let outside = 0;
  let alpha = 0;
  for (let i = 0; i < ink.length; i++) {
    const offset = i * 4;
    if (before.data[offset + 3] !== after.data[offset + 3]) alpha++;
    if (before.data[offset] === after.data[offset] && before.data[offset + 1] === after.data[offset + 1]
      && before.data[offset + 2] === after.data[offset + 2]) continue;
    if (ink[i]) inside++;
    else outside++;
  }
  return { inside, outside, alpha };
}

function nativePixels(raster: Raster, ink: Uint8Array) {
  const native = { width: 641, height: 479, data: new Uint8Array(641 * 479 * 4) };
  const nativeInk = new Uint8Array(native.width * native.height);
  for (let y = 0; y < native.height; y++) {
    for (let x = 0; x < native.width; x++) {
      const source = Math.floor((y + 0.5) * raster.height / native.height) * raster.width
        + Math.floor((x + 0.5) * raster.width / native.width);
      const index = y * native.width + x;
      native.data.set(raster.data.subarray(source * 4, source * 4 + 4), index * 4);
      nativeInk[index] = ink[source]!;
    }
  }
  return { native, nativeInk };
}

describe('neutral overlay grounding', () => {
  it.each([['red', red], ['blue', blue], ['green', green]] as const)(
    'recovers the same %s caption ink when the Ask plan omits the colour',
    async (name, colour) => {
      const { raster, ink } = photo(colour);
      const { scene: qualified } = sceneFor(raster);
      const ordinary = await qualified.groundPartQuery('qualified', { kind: 'find', noun: `${name} overlay text`, count: 'one' });
      expect(ordinary.status).toBe('resolved');

      const { scene, segmentText } = sceneFor(raster);
      expect(scene.hasPart('margin-mark:0')).toBe(true);
      const outcome = await ground(scene);
      expect(segmentText).toHaveBeenCalledWith('promo text', expect.any(AbortSignal));
      expect(outcome.resolvedIds).toEqual(['overlay']);
      expect(scene.getPart('overlay')?.markCore).toEqual(ink);
    },
  );

  it.each([
    ['near-grey', () => photo([110, 112, 109, 255])],
    ['printed lettering', () => photo(red, 108, 80)],
    ['colour swatches', () => {
      const image = photo(red, 108, 80);
      for (let i = 0; i < 5; i++) image.paint(108 + i * 16, 189, 12, 18, blue);
      return image;
    }],
    ['two captions', () => {
      const image = photo(red);
      image.caption(170, 7, blue);
      return image;
    }],
    ['same-colour touching stripe', () => {
      const image = photo(red);
      image.paint(179, 189, 105, 4, red);
      return image;
    }],
  ] as const)('leaves %s unresolved', async (_case, makePhoto) => {
    const { scene } = sceneFor(makePhoto().raster);
    expect((await ground(scene, 'overlay text')).missingIds).toEqual(['overlay']);
    expect(scene.getPart('overlay')).toBeNull();
  });

  it('does not clip a detached candidate at a protected hole and then accept the remainder', async () => {
    const { raster } = photo(red);
    const { scene } = sceneFor(raster);
    const margin = scene.getPart('margin-mark:0')!;
    const hole = new Uint8Array(size.width * size.height);
    hole[196 * size.width + 109] = 255;
    scene.registerPart({ ...margin, name: 'protected-artwork', kind: 'logo', provenance: 'tier0-corner',
      mask: createScenePartMaskHandle({ workingAlpha: hole, working: size, native: size }) });
    expect((await ground(scene)).missingIds).toEqual(['overlay']);
    expect(scene.getPart('overlay')).toBeNull();
  });

  it.each([true, false])('uses a cast-shadow witness only when it accounts for the entire candidate (%s)', async complete => {
    const { raster, paint, ink } = photo(blue);
    paint(98, 7, 82, 18, [135, 135, 135, 255]);
    const { scene } = sceneFor(raster);
    const proposals = scene.listParts().filter(part => part.provenance === 'tier0-margin-mark');
    expect(proposals).toHaveLength(2);
    const shadow = proposals.find(part => part.bounds.working.y < 30)!;
    const shadowAlpha = shadow.markCore!.slice();
    if (!complete) shadowAlpha[shadowAlpha.indexOf(255)] = 0;
    scene.registerPart({ ...shadow, name: 'cast-shadow', kind: 'cast-shadow', provenance: 'tier0-classical',
      mask: createScenePartMaskHandle({ workingAlpha: shadowAlpha, working: size, native: size }) });
    const result = await ground(scene);
    if (complete) {
      expect(result.resolvedIds).toEqual(['overlay']);
      expect(scene.getPart('overlay')?.markCore).toEqual(ink);
    } else {
      expect(result.missingIds).toEqual(['overlay']);
      expect(scene.getPart('overlay')).toBeNull();
    }
  });

  it.each([false, true])('checks exact native ink before grounding and confines preview and Keep (touching ink %s)', async touching => {
    const { raster, ink, caption } = photo(red);
    caption(108, 80, red);
    for (let i = 0; i < size.width * 160; i++) ink[i] = 0;
    const { native, nativeInk } = nativePixels(raster, ink);
    if (touching) native.data.set(red, (382 * native.width + 215) * 4);
    const { scene } = sceneFor(raster, native);
    const read = vi.fn(async (roi: PixelRect) => sliceRgbaRect(native.data, native.width, roi));
    const resolver = createSceneModelQueryResolver(scene, { size: native, read });
    const signal = new AbortController().signal;
    const removal = program();
    const result = await groundLayerProgramQueries(removal, resolver, signal, goal);
    expect(read).toHaveBeenCalledTimes(1);
    if (touching) {
      expect(result.missingIds).toEqual(['overlay']);
      expect(scene.getPart('overlay')).toBeNull();
      return;
    }
    expect(result.resolvedIds).toEqual(['overlay']);
    const atlas = scene.toPartAtlas(native);
    expect(atlas.getMarkCore?.({ part: 'overlay' }, 'native-roi')).toEqual(nativeInk);
    const preview = await executeLayerProgram({
      program: removal, atlas, cache: createLayerRenderCache(), target: 'preview', workingSource: raster,
      goal, resolveMatte: adaptResolveMatteForRunner(),
      runSource: (_source, crop) => ({ ...crop, data: crop.data.map((value, index) => index % 4 === 3 ? value : 245) }),
    });
    const steps = buildLayerProgramOperationRaster(preview).programSteps!;
    const kept = await renderNativeLayerProgramPublication(native, steps, signal);
    const previewDiff = changedOutside(raster, preview.raster, ink);
    const keepDiff = changedOutside(native, kept.after, nativeInk);
    expect(previewDiff).toEqual({ inside: ink.filter(Boolean).length, outside: 0, alpha: 0 });
    expect(keepDiff).toEqual({ inside: nativeInk.filter(Boolean).length, outside: 0, alpha: 0 });
  });
});
