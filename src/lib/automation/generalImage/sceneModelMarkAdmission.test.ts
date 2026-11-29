import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parseGroundingAttributes } from './groundingConfirmation';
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

describe('mark admission', () => {
  it.each([
    ['red sticker', 'red sticker', rect(102, 110, 12, 12), [220, 25, 25, 255]],
    ['price tag', 'sticker', rect(102, 110, 16, 16), [18, 18, 18, 255]],
  ] as const)('does not admit a lock dot or keyhole as a %s inside the whole product', async (noun, prompt, box, rgb) => {
    const image = fixture();
    const hardware = image.region(box, rgb, 0.52);
    const scene = image.scene(detect({ [prompt]: hardware }));
    expect((await scene.groundPartQuery('target', find(noun, { within: { part: 'product' } }))).status).toBe('missing');
  });

  it('rejects an unlabelled solid lock dot even inside a tight sticker seed', async () => {
    const image = fixture();
    const dot = image.region(rect(105, 124, 12, 12), [220, 25, 25, 255], 0.52);
    const scene = image.scene(detect({ 'red sticker': dot }));
    const result = await scene.groundPartQuery('target', find('red sticker', { near: image.near(rect(98, 116, 27, 28)) }));
    expect(result.status === 'resolved' && result.parts[0]?.provenance === 'tier1-sam').toBe(false);
  });

  it.each([
    ['red price tag', { colour: 'red' }],
    ['two price tags', { count: 2 }],
    ['top engraved number', { vertical: -1 }],
  ] as const)('retains attributes of the compound noun %s before aliasing', (noun, expected) => {
    expect(parseGroundingAttributes({ noun, includeMarkNouns: true })).toMatchObject(expected);
  });

  it('leaves a printed brand wordmark alone when an unscoped overlay search finds words', async () => {
    const image = fixture();
    const mark = image.region(rect(110, 122, 30, 14), [15, 15, 15, 255], 0.62);
    const scene = image.scene(detect({ words: mark }));
    expect((await scene.groundPartQuery('target', find('watermark'))).status).toBe('missing');
    expect(await scene.ensurePart({ kind: 'overlay-text', texts: ['Remove the watermark.'] })).toEqual([]);
  });

  it.each([
    ['bottom watermark', 'watermark', 48, 0.65, {}],
    ['top sticker', 'label', 230, 0.55, { within: { part: 'product' } }],
  ] as const)('does not infer %s from a lone detection on the other side', async (noun, prompt, y, score, scope) => {
    const image = fixture();
    const mark = image.region(rect(100, y, 40, 14), [25, 25, 25, 255], score);
    const scene = image.scene(detect({ [prompt]: mark }));
    expect((await scene.groundPartQuery('target', find(noun, scope))).status).toBe('missing');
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

  it.each([
    ['red text', 'words', 0.65],
    ['red badge', 'logo', 0.55],
    ['two stickers', 'label', 0.55],
  ] as const)('keeps the original attributes when searching for %s via %s', async (noun, prompt, score) => {
    const image = fixture();
    const mark = image.region(rect(114, 120, 40, 16), [20, 65, 220, 255], score);
    const scene = image.scene(detect({ [prompt]: mark }));
    const within = noun === 'red text' ? {} : { within: { part: 'product' } };
    expect((await scene.groundPartQuery('target', find(noun, within))).status).toBe('missing');
    // A tight seed permits a new detector search but does not supply the missing colour or count.
    const seeded = image.scene(detect({ [prompt]: mark }));
    const result = await seeded.groundPartQuery('target', find(noun, { ...within, near: image.near(rect(105, 110, 60, 36)) }));
    if (result.status === 'resolved') expect(result.parts[0]?.confidence).not.toBe(score);
  });

  it('confirms thin red ink inside a neutral detector collar', async () => {
    const image = fixture();
    const mask = image.region(rect(110, 120, 40, 20), [150, 150, 150, 255], 0.7);
    image.region(rect(110, 126, 40, 5), [220, 25, 25, 255], 0);
    const scene = image.scene(detect({ watermark: mask }));
    const near = image.near(rect(100, 110, 60, 40));
    const result = await scene.groundPartQuery('target', find('red overlay text', { near }));
    expect(result.status).toBe('resolved');
    expect(scene.getPart('target')?.provenance).toBe('tier1-sam');
  });

  it('keeps the lower detector cutoff inside a tight explicit scope', async () => {
    const image = fixture();
    const ink = image.region(rect(110, 122, 30, 14), [215, 20, 20, 255], 0.65);
    const scene = image.scene(detect({ watermark: ink }));
    const near = image.near(rect(30, 30, 240, 240));
    const result = await scene.groundPartQuery('target', find('red overlay text', { near }));
    expect(result.status).toBe('resolved');
    expect(scene.getPart('target')?.provenance).not.toBe('tier1-sam');
  });

  function lettering(image: ReturnType<typeof fixture>, x: number, y: number, step: number, rgb: number[], score: number) {
    const strokes = Array.from({ length: 8 }, (_, i) => image.region(rect(x + i * step, y + i * step, 6, 15), rgb, score));
    return { ...strokes[0]!, alpha: strokes[0]!.alpha.map((_, i) => strokes.some(stroke => stroke.alpha[i]) ? 255 : 0) };
  }

  it('admits sparse red lettering spanning both axes of a wide scope', async () => {
    const image = fixture();
    const ink = lettering(image, 58, 60, 24, [220, 25, 25, 255], 0.72);
    const scene = image.scene(detect({ watermark: ink }));
    const result = await scene.groundPartQuery('target', find('red overlay text', { near: image.near(rect(40, 40, 220, 220)) }));
    expect(result.status).toBe('resolved');
    expect(scene.getPart('target')?.provenance).toBe('tier1-sam');
  });

  it.each([true, false])('requires neutral caption geometry on a product (lettering: %s)', async isLettering => {
    const image = fixture();
    const rgb = [25, 25, 25, 255];
    const ink = isLettering ? lettering(image, 106, 115, 8, rgb, 0.65) : image.region(rect(106, 115, 30, 14), rgb, 0.65);
    const scene = image.scene(detect({ caption: ink }));
    await scene.groundPartQuery('target', find('overlay caption', { near: image.near(rect(96, 102, 86, 88)) }));
    expect(scene.getPart('target')?.provenance === 'tier1-sam').toBe(isLettering);
  });

  it.each([
    ['red promotional text', 0.81, true],
    ['red promotional text', 0.79, false],
    ['overlay text', 0.85, false],
  ] as const)('requires colour and ordinary detector confidence to alias unscoped %s at %s', async (noun, score, admitted) => {
    const image = fixture();
    const rgb = admitted || score < 0.8 ? [220, 25, 25, 255] : [25, 25, 25, 255];
    const ink = lettering(image, 58, 60, 12, rgb, score);
    const scene = image.scene(detect({ watermark: ink }));
    await scene.groundPartQuery('target', find(noun));
    expect(scene.getPart('target')?.provenance === 'tier1-sam').toBe(admitted);
  });

  it('requires contrast evidence at the candidate even when another feature contrasts inside the scope', async () => {
    const image = fixture();
    image.region(rect(140, 122, 20, 12), [30, 30, 30, 255], 0);
    const cleanArea = image.region(rect(104, 122, 20, 12), [150, 150, 150, 255], 0.68);
    const scene = image.scene(detect({ watermark: cleanArea }));
    const near = image.near(rect(95, 110, 74, 35));
    const result = await scene.groundPartQuery('target', find('watermark', { near }));
    expect(result.status).toBe('resolved');
    expect(scene.getPart('target')?.mask.resolveWorkingMask()[127 * 300 + 111]).toBe(0);
    expect(scene.getPart('target')?.provenance).not.toBe('tier1-sam');
  });

  it('does not confirm a relative position from a single mark candidate in a tight scope', async () => {
    const image = fixture();
    const ink = image.region(rect(110, 52, 30, 14), [30, 30, 30, 255], 0.68);
    const scene = image.scene(detect({ watermark: ink }));
    const near = image.near(rect(95, 45, 60, 30));
    const result = await scene.groundPartQuery('target', find('bottom watermark', { near }));
    expect(result.status).toBe('resolved');
    expect(scene.getPart('target')?.provenance).not.toBe('tier1-sam');
  });

  it.each([2, 12, 28])('protects a known %i-pixel-wide piece of hardware inside a tight seed', async width => {
    const image = fixture();
    const hardware = image.region(rect(100, 120, width, width), [32, 32, 32, 255], 0.95);
    const scene = image.scene(detect({ sticker: hardware }));
    const product = scene.getPart('product')!;
    scene.registerPart({
      ...product, name: 'known-lock', kind: 'hardware', label: 'lock',
      mask: createScenePartMaskHandle({ workingAlpha: hardware.alpha, working: scene.toPartAtlas().workingSize, native: scene.toPartAtlas().nativeSize }),
    });
    const result = await scene.groundPartQuery('target', find('sticker', { near: image.near(rect(90, 110, 54, 50)) }));
    expect(result.status).toBe('missing');
    expect(scene.toPartAtlas().getMask({ part: 'target' }, 'working')).toBeNull();
  });

  it('admits overlay text crossing an opening in the product contour', async () => {
    const image = fixture();
    const ink = image.region(rect(110, 120, 40, 10), [220, 25, 25, 255], 0.7);
    const hole = image.region(rect(125, 108, 8, 38), [150, 150, 150, 255], 0);
    image.region(rect(125, 120, 8, 10), [220, 25, 25, 255], 0);
    const scene = image.scene(detect({ watermark: ink }));
    const product = scene.getPart('product')!;
    const { workingSize, nativeSize } = scene.toPartAtlas();
    scene.registerPart({
      ...product, name: 'holes:product', kind: 'interior-hole', label: 'opening in the product',
      mask: createScenePartMaskHandle({ workingAlpha: hole.alpha, working: workingSize, native: nativeSize }),
    });
    const result = await scene.groundPartQuery('target', find('red overlay text', {
      near: image.near(rect(100, 102, 60, 52)),
    }));
    expect(result.status).toBe('resolved');
    expect(scene.getPart('target')?.provenance).toBe('tier1-sam');
  });

  it('protects an identified printed label unless that text is requested', async () => {
    const image = fixture();
    const print = image.region(rect(100, 120, 30, 14), [30, 30, 30, 255], 0.92);
    const scene = image.scene(detect({
      watermark: { ...print, label: 'printed product label' },
      label: { ...print, label: 'printed product label' },
    }));
    const near = image.near(rect(90, 110, 54, 39));
    const product = scene.getPart('product')!;
    scene.registerPart({
      ...product, name: 'known-label', kind: 'label', label: 'printed product label',
      mask: createScenePartMaskHandle({ workingAlpha: print.alpha, working: scene.toPartAtlas().workingSize, native: scene.toPartAtlas().nativeSize }),
    });
    expect((await scene.groundPartQuery('watermark', find('watermark', { near }))).status).toBe('missing');
    expect((await scene.groundPartQuery('label', find('label', { near }))).status).toBe('resolved');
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

  it('tries the box when alternate text detection covers only one word in a scoped caption', async () => {
    const image = fixture();
    const first = image.region(rect(95, 120, 24, 13), [225, 25, 25, 255], 0.7);
    const second = image.region(rect(132, 120, 42, 13), [225, 25, 25, 255], 0.7);
    const whole = first.alpha.map((value, i) => Math.max(value, second.alpha[i]!));
    const scene = image.scene({
      ...detect({ watermark: first }),
      segmentBox: async () => [{ ...first, alpha: whole, score: 0.75 }],
    });
    await scene.groundPartQuery('target', find('red overlay text', { near: image.near(rect(85, 110, 100, 40)) }));
    expect(scene.getPart('target')?.confidence).toBe(0.75);
    expect(scene.getPart('target')?.mask.resolveWorkingMask()).toEqual(whole);
  });

  it('uses ordinary exact-noun text before asking for a wider alias', async () => {
    const image = fixture();
    const noun = 'red overlay text';
    const exact = image.region(rect(110, 120, 40, 10), [220, 25, 25, 255], 0.92);
    const called: string[] = [];
    const scene = image.scene({ segmentText: async prompt => {
      called.push(prompt);
      return prompt === noun ? [exact] : [{ ...exact, score: 0.7 }];
    } });
    await scene.groundPartQuery('target', find(noun, { near: image.near(rect(100, 110, 60, 40)) }));
    expect(called).toEqual([noun]);
    expect(scene.getPart('target')?.confidence).toBe(0.92);
    expect(scene.getPart('target')?.mask.resolveWorkingMask()).toEqual(exact.alpha);
  });

  it('retains an ordinary box result before considering an alternate text prompt', async () => {
    const image = fixture();
    const noun = 'red overlay text';
    const ink = image.region(rect(110, 120, 40, 10), [220, 25, 25, 255], 0.93);
    const called: string[] = [];
    const scene = image.scene({
      segmentText: async prompt => {
        called.push(prompt);
        return prompt === 'watermark' ? [{ ...ink, score: 0.71 }] : [];
      },
      segmentBox: async () => [ink],
    });
    await scene.groundPartQuery('target', find(noun, { near: image.near(rect(100, 110, 60, 40)) }));
    expect(called).toEqual([noun]);
    expect(scene.getPart('target')?.confidence).toBe(0.93);
    expect(scene.getPart('target')?.mask.resolveWorkingMask()).toEqual(ink.alpha);
  });

  it('skips an ordinary exact-noun detection when its colour contradicts the requested overlay', async () => {
    const image = fixture();
    const noun = 'red overlay text';
    const wrong = image.region(rect(110, 120, 22, 12), [20, 65, 220, 255], 0.92);
    const right = image.region(rect(142, 120, 26, 14), [220, 25, 25, 255], 0.7);
    const scene = image.scene(detect({ [noun]: wrong, watermark: right }));
    await scene.groundPartQuery('target', find(noun, { near: image.near(rect(100, 110, 80, 36)) }));
    expect(scene.getPart('target')?.confidence).toBe(0.7);
    expect(scene.getPart('target')?.mask.resolveWorkingMask()).toEqual(right.alpha);
  });

  it('returns the first ordinary box result when a competing mask fails widened identity', async () => {
    const image = fixture();
    const first = image.region(rect(100, 120, 20, 10), [150, 150, 150, 255], 0.94);
    const compact = image.region(rect(140, 120, 20, 10), [35, 35, 35, 255], 0.95);
    const scene = image.scene({ segmentBox: async () => [first, compact] });
    await scene.groundPartQuery('target', find('watermark', { near: image.near(rect(90, 110, 90, 36)) }));
    expect(scene.getPart('target')?.confidence).toBe(0.94);
    expect(scene.getPart('target')?.mask.resolveWorkingMask()).toEqual(first.alpha);
  });

  it('matches the pinned main resolver byte for byte when wider admission declines', async () => {
    const outcomes: unknown[] = [];
    for (const noun of ['red overlay text', 'neutral caption', 'dust spot', 'scratch', 'barcode',
      'faint seam watermark', 'full-box watermark', 'red sticker']) {
      const image = fixture();
      const toolBox = rect(100, 110, 60, 40);
      const red = noun.startsWith('red');
      const full = noun === 'full-box watermark';
      const faint = noun === 'faint seam watermark';
      if (faint) image.region(rect(150, 0, 150, 300), [185, 185, 185, 255], 0);
      const ink = image.region(full ? toolBox : rect(110, 120, 32, 15),
        red ? [225, 25, 25, 255] : faint ? [122, 122, 122, 255] : [45, 45, 45, 255], full ? 0.95 : 0.94);
      if (noun === 'red overlay text') image.region(rect(110, 135, 32, 4), [54, 54, 54, 255], 0);
      const scene = image.scene(noun === 'red sticker' ? {} : {
        segmentText: async () => [{ ...ink, score: 0.49 }],
        ...(full || faint ? { segmentBox: async () => [ink] } : {}),
      });
      await scene.groundPartQuery('target', find(noun, noun === 'red sticker' ? {} : { near: image.near(toolBox) }));
      const part = scene.getPart('target')!;
      outcomes.push([
        noun, part.provenance, part.confidence, part.mask.alreadyGrown ?? null,
        createHash('sha256').update(part.mask.resolveWorkingMask()).digest('hex'),
      ]);
    }
    // These bytes come from the main resolver at a429242d7 with identical raster and tool inputs.
    expect(outcomes).toMatchInlineSnapshot(`
      [
        [
          "red overlay text",
          "tier1-mark-stroke",
          0.9,
          true,
          "139dd895c9d03de0f2876bdbad7835fa8f4f44a515345b88ad19b750630a78df",
        ],
        [
          "neutral caption",
          "tier1-mark-stroke",
          0.84,
          null,
          "0ceac87ce5c2266a1fdc9a2b5fc4625a764a1477695ee2da103b144b57d8ce91",
        ],
        [
          "dust spot",
          "tier1-mark-stroke",
          0.84,
          null,
          "0ceac87ce5c2266a1fdc9a2b5fc4625a764a1477695ee2da103b144b57d8ce91",
        ],
        [
          "scratch",
          "tier1-mark-stroke",
          0.84,
          null,
          "0ceac87ce5c2266a1fdc9a2b5fc4625a764a1477695ee2da103b144b57d8ce91",
        ],
        [
          "barcode",
          "tier1-mark-stroke",
          0.84,
          null,
          "0ceac87ce5c2266a1fdc9a2b5fc4625a764a1477695ee2da103b144b57d8ce91",
        ],
        [
          "faint seam watermark",
          "tier1-sam",
          0.94,
          null,
          "a29b1d66cc8eb53ca2b8be279d22ac950e71a39920bf3c76acb9ed2feb3e0ba0",
        ],
        [
          "full-box watermark",
          "tier1-sam",
          0.95,
          null,
          "091c1587dddf1d2ec1597c58cb35a321e95a5830b4d81936e39376a09e80e0ee",
        ],
        [
          "red sticker",
          "tier1-mark-stroke",
          0.9,
          true,
          "21c8804830a2b6a1eed41f965f34c5c0d51b38c31d8b8076314087b3d6884c06",
        ],
      ]
    `);
  });

  it('retains the main box fallback for faint ink at a seam', async () => {
    const image = fixture(300, 300, 115);
    image.region(rect(150, 0, 150, 300), [185, 185, 185, 255], 0);
    const ink = image.region(rect(125, 139, 25, 10), [93, 93, 93, 255], 0.94);
    const scene = image.scene({ segmentBox: async () => [ink] });
    const result = await scene.groundPartQuery('target', find('watermark', { near: image.near(rect(120, 130, 60, 30)) }));
    expect(result.status).toBe('resolved');
    expect(scene.getPart('target')?.confidence).toBe(0.94);
    expect(scene.getPart('target')?.mask.resolveWorkingMask()).toEqual(ink.alpha);
  });

  it('retains the main box fallback for a mask that fills the tight seed', async () => {
    const image = fixture(200);
    const box = rect(80, 90, 40, 20);
    const ink = image.region(box, [35, 35, 35, 255], 0.95);
    const scene = image.scene({ segmentBox: async () => [ink] });
    const result = await scene.groundPartQuery('target', find('watermark', { near: image.near(box) }));
    expect(result.status).toBe('resolved');
    expect(scene.getPart('target')?.confidence).toBe(0.95);
    expect(scene.getPart('target')?.mask.resolveWorkingMask()).toEqual(ink.alpha);
  });

  it.each(['dust spot', 'scratch', 'barcode'])('retains the main foreground fallback for %s after a SAM miss', async (noun) => {
    const image = fixture();
    image.region(rect(114, 120, 20, 12), [50, 50, 50, 255], 0);
    const scene = image.scene(detect({}));
    const result = await scene.groundPartQuery('target', find(noun, { near: image.near(rect(105, 110, 42, 34)) }));
    expect(result.status).toBe('resolved');
    expect(scene.getPart('target')?.provenance).toBe('tier1-mark-stroke');
  });

  it('retains the unscoped red-sticker fallback with the segmenter offline', async () => {
    const image = fixture();
    image.region(rect(115, 130, 30, 20), [225, 25, 25, 255], 0);
    const scene = image.scene();
    const result = await scene.groundPartQuery('target', find('red sticker'));
    expect(result.status).toBe('resolved');
    expect(scene.getPart('target')?.provenance).toBe('tier1-mark-stroke');
  });

  it.each(['classic', 'overlay alias'])('keeps the attached drop shadow in the %s footprint', async route => {
    const image = fixture(1000);
    const shadow = image.region(rect(420, 464, 80, 8), [48, 48, 48, 255], 0);
    image.region(rect(420, 450, 80, 16), [225, 20, 30, 255], 0);
    const scene = image.scene(detect({}));
    const near = image.near(rect(400, 425, 120, 80));
    if (route === 'overlay alias') {
      await scene.ensurePart({ kind: 'overlay-text', texts: ['Remove the red overlay text.'] });
    } else {
      await scene.groundPartQuery('target', find('red overlay text', { near }));
    }
    const id = route === 'overlay alias' ? 'text:overlay' : 'target';
    const alpha = scene.getPart(id)!.mask.resolveWorkingMask();
    expect(shadow.alpha.every((value, i) => !value || alpha[i])).toBe(true);
  });

  it.each(['exact text', 'scoped alias', 'unscoped alias', 'overlay part'])(
    'excludes a separate nameplate even when the %s detector includes it', async route => {
      const image = fixture(500);
      const noun = 'red overlay text';
      const ink = lettering(image, 160, 160, 8, [225, 20, 30, 255], 0.92);
      const plate = image.region(rect(160, 233, 80, 16), [25, 25, 25, 255], 0);
      const raw = { ...ink, alpha: ink.alpha.map((value, i) => Math.max(value, plate.alpha[i]!)) };
      const prompt = route === 'exact text' ? noun : route === 'overlay part' ? 'text caption overlay' : 'watermark';
      const scene = image.scene(detect({ [prompt]: raw }));
      const near = image.near(rect(145, 145, 111, 120));
      if (route === 'overlay part') {
        await scene.ensurePart({ kind: 'overlay-text', texts: ['Remove the red overlay text.'] });
      } else {
        await scene.groundPartQuery('target', find(noun, route === 'unscoped alias' ? {} : { near }));
      }
      const part = scene.getPart(route === 'overlay part' ? 'text:overlay' : 'target')!;
      const alpha = part.mask.resolveWorkingMask();
      expect(alpha.filter((value, i) => value && plate.alpha[i])).toHaveLength(0);
      expect(ink.alpha.every((value, i) => !value || alpha[i])).toBe(true);
    },
  );

  it.each(['SAM', 'classic', 'overlay alias'])('keeps a dark nameplate two pixels from red text out of the %s footprint', async route => {
    const image = fixture(1000);
    const ink = image.region(rect(420, 450, 80, 16), [225, 20, 30, 255], 0.92);
    const plate = image.region(rect(420, 468, 80, 16), [25, 25, 25, 255], 0);
    const scene = image.scene(detect(route === 'SAM' ? { watermark: ink, 'red overlay text': ink } : {}));
    const near = image.near(rect(400, 425, 120, 80));
    if (route === 'overlay alias') {
      await scene.ensurePart({ kind: 'overlay-text', texts: ['Remove the red overlay text.'] });
    } else {
      const result = await scene.groundPartQuery('target', find('red overlay text', { near }));
      expect(result.status).toBe('resolved');
    }
    const id = route === 'overlay alias' ? 'text:overlay' : 'target';
    const alpha = scene.toPartAtlas().getMask({ part: id }, 'working')!;
    expect(alpha.filter((value, i) => value && plate.alpha[i])).toHaveLength(0);
    expect(ink.alpha.every((value, i) => !value || alpha[i])).toBe(true);
  });
});
