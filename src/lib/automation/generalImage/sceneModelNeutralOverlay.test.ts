import { describe, expect, it, vi } from 'vitest';
import { adaptResolveMatteForRunner, createSceneModelQueryResolver } from '@/automationRuntime/generalImage/layerProgramFlow';
import { sliceRgbaRect } from './areaEdit';
import { buildLayerProgramOperationRaster, renderNativeLayerProgramPublication } from './layerProgramKeep';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY } from './layerProgramCopy';
import { groundLayerProgramQueries } from './layerProgramGrounding';
import { createLayerRenderCache, executeLayerProgram } from './layerProgramRunner';
import type { LayerProgram, PixelRect, Raster } from './layerProgramTypes';
import { encodeGeneralImagePixels } from './pixels';
import { buildTier0SceneModel, createScenePartMaskHandle } from './sceneModel';
import * as overlayMeasurement from './neutralOverlayGrounding';
import type { SceneRawSegmentMask } from './sceneModelTypes';

const size = { width: 320, height: 240 };
const background = [245, 245, 245, 255] as const;
const red = [205, 31, 50, 255] as const;
const blue = [35, 65, 205, 255] as const;
const green = [25, 150, 40, 255] as const;
const gray = [110, 112, 109, 255] as const;
const goal = 'Remove the promo text. Keep the product intact.';
const grayGoal = 'Remove the gray caption. Keep the product intact.';

function photo(colour: readonly number[], x = 108, y = 189, matte: readonly number[] = background) {
  const data = new Uint8Array(size.width * size.height * 4);
  const ink = new Uint8Array(size.width * size.height);
  const paint = (left: number, top: number, width: number, height: number, rgba: readonly number[]) => {
    for (let py = top; py < top + height; py++) {
      for (let px = left; px < left + width; px++) data.set(rgba, (py * size.width + px) * 4);
    }
  };
  paint(0, 0, size.width, size.height, matte);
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
  const segmentText = vi.fn(async (): Promise<readonly SceneRawSegmentMask[]> => []);
  const scene = buildTier0SceneModel({
    pixels: encodeGeneralImagePixels(raster.width, raster.height, raster.data)!,
    nativeSize: native, documentRevision: 'neutral-overlay',
    tools: { segmentText },
  })!;
  return { scene, segmentText };
}

function program(noun = 'promo text', request = goal): LayerProgram {
  return {
    programId: 'overlay', sourceSha256: 'a'.repeat(64), steerEpoch: 0, attempts: [],
    queries: [{ id: 'overlay', query: { kind: 'find', noun, count: 'one' } }],
    intent: [{ id: 'remove-overlay', layerId: 'repair', say: request }],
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
  it.each([
    ['black', [20, 20, 20, 255], background, false],
    ['grey', gray, background, true],
    ['white', [240, 241, 240, 255], [135, 135, 135, 255], false],
  ] as const)('replays an Ask removal for an explicitly named %s caption', async (colour, rgba, matte, selected) => {
    const { raster, ink } = photo(rgba, 108, 189, matte);
    const { native, nativeInk } = nativePixels(raster, ink);
    const { scene, segmentText } = sceneFor(raster, native);
    expect(scene.hasPart('margin-mark:0')).toBe(true);
    const read = vi.fn(async (roi: PixelRect) => sliceRgbaRect(native.data, native.width, roi));
    const request = `Remove the ${colour} caption. Keep the product intact.`;
    const permission = new Uint8Array(native.width * native.height);
    for (let y = 350; y < 450; y++) permission.fill(255, y * native.width + 190, y * native.width + 400);
    const resolver = createSceneModelQueryResolver(scene, { size: native, read, ...(selected ? { permission } : {}) });
    const signal = new AbortController().signal;
    const removal = program('caption', request);
    const result = await groundLayerProgramQueries(removal, resolver, signal, request);
    expect(segmentText).toHaveBeenCalledWith('caption', expect.any(AbortSignal));
    expect(result.resolvedIds).toEqual(['overlay']);
    expect(read).toHaveBeenCalledTimes(1);
    expect(Buffer.compare(scene.getPart('overlay')!.markCore!, ink)).toBe(0);
    const atlas = scene.toPartAtlas(native);
    expect(Buffer.compare(atlas.getMarkCore!({ part: 'overlay' }, 'native-roi')!, nativeInk)).toBe(0);
    const preview = await executeLayerProgram({
      program: removal, atlas, cache: createLayerRenderCache(), target: 'preview', workingSource: raster,
      goal: request, resolveMatte: adaptResolveMatteForRunner(),
      runSource: (_source, crop) => ({ ...crop, data: crop.data.map((value, index) => index % 4 === 3 ? value : matte[index % 4]!) }),
    });
    const kept = await renderNativeLayerProgramPublication(native, buildLayerProgramOperationRaster(preview).programSteps!, signal);
    expect(changedOutside(raster, preview.raster, ink)).toEqual({ inside: ink.filter(Boolean).length, outside: 0, alpha: 0 });
    expect(changedOutside(native, kept.after, nativeInk)).toEqual({ inside: nativeInk.filter(Boolean).length, outside: 0, alpha: 0 });
  });

  it.each([
    ['warm gray', () => photo([128, 121, 116, 255])],
    ['swatches', () => {
      const image = photo(gray);
      for (let i = 0; i < 5; i++) image.paint(108 + i * 16, 189, 12, 18, gray);
      return image;
    }],
    ['a second caption', () => {
      const image = photo(gray);
      image.caption(120, 6, gray);
      return image;
    }],
    ['opposite polarity from engraving', () => {
      const image = photo(gray, 108, 189, [150, 150, 150, 255]);
      image.paint(108, 188, 1, 18, [210, 210, 210, 255]);
      return image;
    }],
    ['different matte above and below', () => {
      const image = photo(gray);
      image.paint(88, 210, 124, 13, [233, 233, 233, 255]);
      return image;
    }],
    ['a same-pigment neighbour touching the strokes', () => {
      const image = photo(gray);
      image.paint(179, 189, 105, 4, gray);
      return image;
    }],
  ] as const)('asks for a location when the achromatic margin contains %s', async (name, makePhoto) => {
    const measure = vi.spyOn(overlayMeasurement, 'measureNeutralOverlay');
    try {
      const { scene } = sceneFor(makePhoto().raster);
      const result = await groundLayerProgramQueries(program('gray caption', grayGoal),
        createSceneModelQueryResolver(scene), new AbortController().signal, grayGoal);
      expect(result.missingIds).toEqual(['overlay']);
      expect(result.doubts[0]?.note).toBe(COPY.groundingCaptionLocation);
      expect(scene.getPart('overlay')).toBeNull();
      expect(measure).toHaveBeenCalledTimes(name === 'a second caption' ? 0 : 1);
    } finally {
      measure.mockRestore();
    }
  });

  it.each(['cast shadow', 'contact shadow', 'printed specifications', 'collar crosses selection', 'native-only ink'] as const)(
    'asks for a location for %s even when the margin glyphs pass shape and luminance checks', async (neighbour) => {
      const { raster, ink, caption } = photo(gray);
      if (neighbour === 'printed specifications') caption(108, 80, gray);
      const { native } = nativePixels(raster, ink);
      const { scene, segmentText } = sceneFor(raster, native);
      const margin = scene.getPart('margin-mark:0')!;
      expect(margin).toBeDefined();
      const permission = new Uint8Array(native.width * native.height).fill(255);
      const permissionIndex = 373 * native.width + 202;
      if (neighbour === 'collar crosses selection') permission[permissionIndex] = 0;
      if (neighbour === 'native-only ink') native.data.set(gray, (382 * native.width + 215) * 4);
      if (neighbour === 'cast shadow') {
        scene.registerPart({ ...margin, name: 'cast-shadow', kind: 'cast-shadow', provenance: 'tier0-classical',
          mask: createScenePartMaskHandle({ workingAlpha: margin.markCore!, working: size, native }) });
      }
      if (neighbour === 'contact shadow') {
        const contact = new Uint8Array(size.width * size.height);
        contact[187 * size.width + 108] = 255;
        scene.registerPart({ ...margin, name: 'contact-shadow', kind: 'contact-shadow', provenance: 'tier0-classical',
          mask: createScenePartMaskHandle({ workingAlpha: contact, working: size, native }) });
      }
      if (neighbour === 'printed specifications') {
        const print = ink.slice();
        print.fill(0, size.width * 160);
        segmentText.mockResolvedValue([{ ...size, alpha: print, score: 0.95, scoreKind: 'predicted-iou' }]);
      }
      const read = vi.fn(async (roi: PixelRect) => sliceRgbaRect(native.data, native.width, roi));
      const measure = vi.spyOn(overlayMeasurement, 'measureNeutralOverlay');
      try {
        const result = await groundLayerProgramQueries(program('caption', grayGoal), createSceneModelQueryResolver(scene, {
          size: native, read, ...(neighbour === 'collar crosses selection' ? { permission } : {}),
        }), new AbortController().signal, grayGoal);
        expect(result.missingIds).toEqual(['overlay']);
        expect(result.doubts[0]?.note).toBe(COPY.groundingCaptionLocation);
        expect(scene.getPart('overlay')).toBeNull();
        expect(read).toHaveBeenCalledTimes(neighbour === 'native-only ink' ? 1 : 0);
        expect(segmentText).toHaveBeenCalledTimes(neighbour.endsWith('shadow') ? 0 : 1);
        expect(measure).toHaveBeenCalledTimes(neighbour === 'cast shadow' ? 0 : 1);
        if (neighbour !== 'cast shadow') {
          expect(measure.mock.results[0]).toMatchObject({ type: 'return', value: { alpha: expect.any(Uint8Array) } });
        }
      } finally {
        measure.mockRestore();
      }
    },
  );

  it('keeps an engraving inside the full product bounds out of the margin route', async () => {
    const { raster } = photo([190, 190, 190, 255], 108, 80);
    const { scene } = sceneFor(raster);
    expect(scene.hasPart('product')).toBe(true);
    const result = await groundLayerProgramQueries(program('caption', grayGoal),
      createSceneModelQueryResolver(scene), new AbortController().signal, grayGoal);
    expect(result.doubts[0]?.note).toBe(COPY.groundingCaptionLocation);
    expect(scene.getPart('overlay')).toBeNull();
  });

  it.each(['working', 'native'] as const)('refuses a collar inside the full %s extent, even in a matte gap', async grid => {
    const { raster, ink } = photo(gray);
    const { native } = nativePixels(raster, ink);
    const { scene } = sceneFor(raster, native);
    const product = scene.getPart('product')!;
    const margin = scene.getPart('margin-mark:0')!;
    const extent = product.bounds[grid];
    scene.registerPart({ ...product, bounds: { ...product.bounds,
      [grid]: { ...extent, height: margin.bounds[grid].y + 1 - extent.y },
    } });
    const read = vi.fn(async (roi: PixelRect) => sliceRgbaRect(native.data, native.width, roi));
    const measure = vi.spyOn(overlayMeasurement, 'measureNeutralOverlay');
    try {
      const result = await groundLayerProgramQueries(program('caption', grayGoal),
        createSceneModelQueryResolver(scene, { size: native, read }), new AbortController().signal, grayGoal);
      expect(result.doubts[0]?.note).toBe(COPY.groundingCaptionLocation);
      expect(scene.getPart('overlay')).toBeNull();
      expect(measure).toHaveBeenCalledTimes(1);
      expect(measure.mock.results[0]).toMatchObject({ type: 'return', value: { alpha: expect.any(Uint8Array) } });
      expect(read).toHaveBeenCalledTimes(grid === 'native' ? 1 : 0);
    } finally {
      measure.mockRestore();
    }
  });

  it.each(['white caption', 'red caption'])('does not let %s overrule the requested pigment', async noun => {
    const { scene, segmentText } = sceneFor(photo(gray).raster);
    const result = await groundLayerProgramQueries(program(noun, grayGoal),
      createSceneModelQueryResolver(scene), new AbortController().signal, grayGoal);
    expect(result.doubts[0]?.note).toBe(COPY.groundingCaptionLocation);
    expect(segmentText).not.toHaveBeenCalled();
  });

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
    ['near-grey', () => photo(gray)],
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
