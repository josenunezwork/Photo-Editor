import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { adaptResolveMatteForRunner } from '@/automationRuntime/generalImage/layerProgramFlow';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from './layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram } from './layerProgramRunner';
import type { LayerProgram, PartQuery, PixelRect, Raster, Rgb } from './layerProgramTypes';
import { encodeGeneralImagePixels } from './pixels';
import { buildTier0SceneModel, createScenePartMaskHandle, pixelBoxToNormalizedBox } from './sceneModel';
import { analyzePartSurface, buildScenePartBounds } from './sceneModelAnalysis';
import type { SceneModel, SceneModelTools, ScenePartKind, ScenePartQuery, SceneRawSegmentMask } from './sceneModelTypes';

type Find = Extract<PartQuery, { kind: 'find' }>;
const rect = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
const red = [225, 25, 25] as const;
const blue = [20, 65, 220] as const;
const gray = (value: number): Rgb => [value, value, value];
const digest = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
const within = { within: { part: 'product' } } as const;
const find = (noun: string, scope?: Partial<Find>): Find => ({ kind: 'find', noun, count: 'all', ...scope });

function fixture(edge = 300, background = 150) {
  const size = { width: edge, height: edge };
  const data = new Uint8Array(edge * edge * 4);
  for (let i = 0; i < data.length; i += 4) data.set([background, background, background, 255], i);
  const mask = (...boxes: PixelRect[]) => {
    const alpha = new Uint8Array(edge * edge);
    for (const box of boxes) {
      for (let y = box.y; y < box.y + box.height; y++) {
        alpha.fill(255, y * edge + box.x, y * edge + box.x + box.width);
      }
    }
    return alpha;
  };
  const paint = (rgb: Rgb, ...boxes: PixelRect[]) => {
    const alpha = mask(...boxes);
    for (let i = 0; i < alpha.length; i++) if (alpha[i]) data.set(rgb, i * 4);
    return alpha;
  };
  return { ...size, data, mask, paint, near: (box: PixelRect) => ({ near: pixelBoxToNormalizedBox(box, size) }) };
}

type Image = ReturnType<typeof fixture>;
const hit = (image: Image, alpha: Uint8Array, score: number): SceneRawSegmentMask =>
  ({ width: image.width, height: image.height, alpha, score, scoreKind: 'detector-confidence' });
const strokes = (count: number, x: number, y: number, step: number, width: number, height: number) =>
  Array.from({ length: count }, (_, i) => rect(x + step * i, y, width, height));
const texts = (reply: Record<string, SceneRawSegmentMask>): SceneModelTools =>
  ({ segmentText: async prompt => reply[prompt] ? [reply[prompt]] : [] });
const boxes = (...masks: SceneRawSegmentMask[]): SceneModelTools =>
  ({ segmentBox: async () => masks.map(mask => ({ ...mask, scoreKind: 'predicted-iou' })) });

function native2x(working: Raster): Raster {
  const width = working.width * 2, height = working.height * 2;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (Math.floor(y / 2) * working.width + Math.floor(x / 2)) * 4;
      data.set(working.data.subarray(i, i + 4), (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

function sceneState(scene: SceneModel) {
  const { tier0ElapsedMs: _elapsed, ...tierState } = scene.tierState;
  const parts = scene.listParts().map(({ mask, markCore, writeScope, ...part }) => ({
    ...part, mask: digest(mask.resolveWorkingMask()), grown: mask.alreadyGrown, regionId: mask.regionId,
    markCore: markCore && digest(markCore),
    writeScope: writeScope && digest(writeScope('working', rect(0, 0, scene.source.width, scene.source.height))),
  }));
  return digest(JSON.stringify({ tierState, parts, scene: scene.toCompactDescription(),
    grids: scene.listGrids(), geometry: scene.geometry, atlas: scene.toPartAtlas().listPartMeta?.() }));
}

function writtenMask(before: Raster, after: Raster) {
  const alpha = new Uint8Array(before.width * before.height);
  let pixels = 0;
  for (let i = 0; i < alpha.length; i++) {
    const offset = i * 4;
    if (before.data[offset] !== after.data[offset] || before.data[offset + 1] !== after.data[offset + 1]
      || before.data[offset + 2] !== after.data[offset + 2] || before.data[offset + 3] !== after.data[offset + 3]) {
      alpha[i] = 255;
      pixels++;
    }
  }
  return { pixels, sha256: digest(alpha) };
}

async function observe(
  image: Image,
  query: Find | Extract<ScenePartQuery, { kind: 'overlay-text' }>,
  tools: SceneModelTools = {},
  options?: { readonly goal: string; readonly protectedPart?: { readonly kind: ScenePartKind; readonly box: PixelRect } },
) {
  const { width, height, data } = image;
  const working = { width, height, data };
  const native = native2x(working);
  const scene = buildTier0SceneModel({
    pixels: encodeGeneralImagePixels(width, height, data)!, nativeSize: native,
    documentRevision: 'review-geometry', tools,
  })!;
  if ('within' in query && query.within) {
    const frame = rect(0, 0, width, height), workingAlpha = image.mask(frame);
    scene.registerPart({
      name: 'product', kind: 'product', label: 'product', tier: 0, coverage: 1,
      bounds: buildScenePartBounds(frame, working, native), surface: analyzePartSurface(working, workingAlpha, frame),
      confidence: 1, scoreKind: 'classical', provenance: 'tier0-classical',
      mask: createScenePartMaskHandle({ workingAlpha, working, native }),
    });
  }
  if (options?.protectedPart) {
    const { kind, box } = options.protectedPart;
    const workingAlpha = image.mask(box);
    scene.registerPart({
      name: 'branding', kind, label: 'printed product label', tier: 0, coverage: box.width * box.height / (width * height),
      bounds: buildScenePartBounds(box, working, native), surface: analyzePartSurface(working, workingAlpha, box),
      confidence: 1, scoreKind: 'classical', provenance: 'tier0-classical',
      mask: createScenePartMaskHandle({ workingAlpha, working, native }),
    });
  }
  const part = query.kind === 'overlay-text' ? 'text:overlay' : 'target';
  const status = query.kind === 'overlay-text'
    ? (await scene.ensurePart(query)).length ? 'resolved' : 'missing'
    : (await scene.groundPartQuery(part, query, undefined, options && { goal: options.goal })).status;
  const say = query.kind === 'overlay-text' ? query.texts[0]! : `Remove the ${query.noun}.`;
  const program: LayerProgram = {
    programId: 'review-geometry', sourceSha256: 'a'.repeat(64), steerEpoch: 0, attempts: [], queries: [], reframe: null, post: [],
    intent: [{ id: 'intent', layerId: 'repair', say }],
    pre: [{ id: 'repair', kind: 'patch', where: { part }, source: { fill: 'match-ring' }, detail: 'none' }],
  };
  const preview = await executeLayerProgram({
    program, atlas: scene.toPartAtlas(native), cache: createLayerRenderCache(), target: 'preview', workingSource: working, goal: say,
    resolveMatte: adaptResolveMatteForRunner(),
    runSource: (_source, crop) => ({ ...crop, data: crop.data.map((value, i) => i % 4 === 3 ? value : 245) }),
  });
  const steps = buildLayerProgramOperationRaster(preview).programSteps ?? [];
  const kept = renderLayerProgramPublication(native, steps).after;
  return { status, scene: sceneState(scene), preview: writtenMask(working, preview.raster), keep: writtenMask(native, kept) };
}

// Snapshots pin the entire scene and the binary write masks at preview and 2× native Keep on a429242d7.
it.each(['cabinet', 'watermark'])('rejects fragmented guarded detector masks for %s', async noun => {
  const image = fixture();
  const fragments = Array.from({ length: 120 }, (_, i) => rect(10 + i % 12 * 23, 10 + Math.floor(i / 12) * 26, 2, 2));
  const alpha = image.paint(gray(25), ...fragments);
  const specks = { ...hit(image, alpha, 0.85), unreliable: true, cleanupGuarded: true } as const;
  expect(await observe(image, find(noun), texts({ [noun]: specks }))).toMatchSnapshot();
});

it.each([
  ['red sticker', 'red sticker', rect(102, 110, 12, 12), red],
  ['price tag', 'sticker', rect(102, 110, 16, 16), gray(18)],
] as const)('preserves main on the product hardware mistaken for %s', async (noun, prompt, area, rgb) => {
  const image = fixture();
  const mask = hit(image, image.paint(rgb, area), 0.52);
  expect(await observe(image, find(noun, within), texts({ [prompt]: mask }))).toMatchSnapshot();
});

it.each(['find', 'ensure'] as const)('preserves printed black branding on an unscoped %s', async route => {
  const image = fixture();
  const mask = hit(image, image.paint(gray(15), rect(110, 122, 30, 14)), 0.62);
  const query = route === 'find' ? find('watermark') : { kind: 'overlay-text', texts: ['Remove the watermark.'] } as const;
  expect(await observe(image, query, texts({ words: mask }))).toMatchSnapshot();
});

it.each([
  ['logo and detector label', 'logo', true],
  ['detector label alone', null, true],
  ['logo', 'logo', false],
  ['label', 'label', false],
  ['hardware', 'hardware', false],
  ['glass pane', 'glass-pane', false],
  ['product subpart', 'product-subpart', false],
  ['person', 'person', false],
] as const)('keeps permanent print out of an alias fallback with %s evidence', async (_case, kind, label) => {
  const image = fixture(300, 155);
  const top = rect(90, 48, 60, 14);
  const asText = (box: PixelRect, score: number): SceneRawSegmentMask => ({
    ...hit(image, image.paint(gray(20), box), score),
    ...(label ? { label: 'printed product label' } : {}),
  });
  const printed = [asText(top, 0.91), asText(rect(90, 220, 60, 14), 0.89)];
  const tools: SceneModelTools = { segmentText: async noun => noun === 'words' || noun === 'letters' ? printed : [] };
  const result = await observe(image, find('top watermark', { count: 'one' }), tools, {
    goal: 'Remove the top watermark.',
    ...(kind ? { protectedPart: { kind, box: top } } : {}),
  });
  expect(result.status).toBe('missing');
  expect(result.preview.pixels).toBe(0);
  expect(result.keep.pixels).toBe(0);
});

it.each([
  ['bottom watermark', 'watermark', 48, 0.65, {}],
  ['top sticker', 'label', 230, 0.55, within],
] as const)('declines %s when the only detector hit is at the opposite end', async (noun, prompt, y, score, scope) => {
  const image = fixture();
  const mask = hit(image, image.paint(gray(25), rect(100, y, 40, 14)), score);
  expect(await observe(image, find(noun, scope), texts({ [prompt]: mask }))).toMatchSnapshot();
});

it('keeps a low-score blemish detection over a face out of the edit', async () => {
  const image = fixture();
  const alpha = image.paint([190, 115, 85], rect(110, 115, 40, 50));
  expect(await observe(image, find('blemish'), texts({ person: hit(image, alpha, 0.75), blemish: hit(image, alpha, 0.62) })))
    .toMatchSnapshot();
});

it.each([
  ['red text', 'words', 0.65, {}],
  ['red badge', 'logo', 0.55, within],
  ['two stickers', 'label', 0.55, within],
] as const)('preserves blue branding when asked for %s', async (noun, prompt, score, scope) => {
  const image = fixture();
  const mask = hit(image, image.paint(blue, rect(114, 120, 40, 16)), score);
  expect(await observe(image, find(noun, scope), texts({ [prompt]: mask }))).toMatchSnapshot();
});

it('retains the ordinary mask when it fills the tight box', async () => {
  const image = fixture(200);
  const area = rect(80, 90, 40, 20);
  const mask = hit(image, image.paint(gray(35), area), 0.95);
  expect(await observe(image, find('watermark', image.near(area)), boxes(mask))).toMatchSnapshot();
});

it.each(['dust spot', 'scratch', 'barcode'])('retains the ordinary foreground fallback for %s', async noun => {
  const image = fixture();
  image.paint(gray(50), rect(114, 120, 20, 12));
  expect(await observe(image, find(noun, image.near(rect(105, 110, 42, 34))), texts({}))).toMatchSnapshot();
});

it('retains the unscoped red-sticker edit offline', async () => {
  const image = fixture();
  image.paint(red, rect(115, 130, 30, 20));
  expect(await observe(image, find('red sticker'))).toMatchSnapshot();
});

it('retains the ordinary text footprint above a dark nameplate', async () => {
  const image = fixture(1000);
  const ink = hit(image, image.paint([225, 20, 30], rect(420, 450, 80, 16)), 0.92);
  image.paint(gray(25), rect(420, 468, 80, 16));
  const noun = 'red overlay text';
  expect(await observe(image, find(noun, image.near(rect(400, 425, 120, 80))), texts({ [noun]: ink, watermark: ink })))
    .toMatchSnapshot();
});

it.each([
  ['red overlay text', 'words', strokes(4, 100, 108, 9, 3, 6)],
  ['red badge', 'logo', [rect(100, 106, 26, 10)]],
] as const)('keeps vividly opposed mixed-colour ink out of %s', async (noun, prompt, ink) => {
  const image = fixture();
  image.paint(red, ...ink);
  const mixed = image.paint(blue, rect(100, 130, 50, 18));
  const inkMask = image.mask(...ink);
  for (let i = 0, count = 0; i < mixed.length && count < 50; i++) {
    if (inkMask[i]) { mixed[i] = 255; count++; }
  }
  expect(await observe(image, find(noun, image.near(rect(90, 100, 100, 65))), texts({ [prompt]: hit(image, mixed, 0.65) })))
    .toMatchSnapshot();
});

it.each(['red watermark', 'bottom watermark', 'two captions'])('leaves a blue wordmark untouched for overlay request %s', async noun => {
  const image = fixture();
  const mark = hit(image, image.paint(blue, ...strokes(8, 55, 55, 9, 6, 15)), 0.55);
  const permissionMask = image.mask(rect(45, 45, 110, 35));
  expect(await observe(image, { kind: 'overlay-text', texts: [`Remove the ${noun}.`], permissionMask }, texts({ words: mark })))
    .toMatchSnapshot();
});

it.each([
  ['red diagonal watermark', 'words', true],
  ['red promotional watermark', 'watermark', true],
  ['red promo', 'words', true],
  ['red corner sticker', 'label', false],
  ['red round badge', 'logo', false],
  ['red seal', 'stamp', false],
] as const)('retains the ordinary foreground fallback for descriptive query %s', async (noun, prompt, lettering) => {
  const image = fixture();
  image.paint(red, rect(95, 102, 30, 10));
  const areas = lettering ? strokes(8, 95, 128, 9, 6, 15) : [rect(95, 130, 40, 10), rect(105, 127, 20, 16)];
  const mark = hit(image, image.paint(blue, ...areas), 0.60);
  expect(await observe(image, find(noun, { count: 'one', ...image.near(rect(85, 95, 115, 70)) }), texts({ [prompt]: mark })))
    .toMatchSnapshot();
});

it('retains a single top watermark in a box with a separate dark keyhole', async () => {
  const image = fixture();
  const top = hit(image, image.paint(gray(35), rect(90, 50, 40, 14)), 0.94);
  image.paint(gray(20), rect(90, 115, 40, 15));
  const noun = 'top watermark';
  expect(await observe(image, find(noun, image.near(rect(80, 40, 100, 110))), texts({ [noun]: top, watermark: top })))
    .toMatchSnapshot();
});

it.each(['top watermark', 'small blemish', 'bottom price tag'])('retains an ordinary unscoped hit for %s without peers', async noun => {
  const image = fixture();
  const mark = hit(image, image.paint(gray(35), rect(90, 50, 40, 14)), 0.94);
  expect(await observe(image, find(noun), texts({ [noun]: mark }))).toMatchSnapshot();
});

it.each(['watermark', 'bottom watermark'])('retains faint %s at a two-tone seam', async noun => {
  const image = fixture(300, 115);
  image.paint(gray(185), rect(150, 0, 150, 300));
  const mark = hit(image, image.paint(gray(93), rect(121, 139, 25, 10)), 0.94);
  expect(await observe(image, find(noun, image.near(rect(118, 130, 30, 30))), boxes(mark))).toMatchSnapshot();
});

it('keeps a separate anodized plate near a seam outside the promotional text edit', async () => {
  const image = fixture(500, 245);
  image.paint(gray(150), rect(152, 80, 260, 340));
  const lettering = strokes(8, 160, 160, 9, 6, 15);
  const plate = rect(160, 233, 80, 16);
  image.paint([225, 20, 30], ...lettering);
  image.paint(gray(100), plate);
  const mark = hit(image, image.mask(...lettering, plate), 0.92);
  expect(await observe(image, find('red promotional text'), texts({ watermark: mark }))).toMatchSnapshot();
});

it('retains only the ordinary collar where promotional ink touches adjacent branding', async () => {
  const image = fixture(400);
  const lettering = strokes(6, 100, 160, 8, 5, 12);
  const brand = rect(145, 160, 60, 18);
  image.paint(red, ...lettering);
  image.paint(blue, brand);
  const mark = hit(image, image.mask(...lettering, brand), 0.85);
  expect(await observe(image, find('red promotional text'), texts({ words: mark }))).toMatchSnapshot();
});

it('retains the first ordinary box response beside a higher-contrast keyhole', async () => {
  const image = fixture(300, 115);
  image.paint(gray(185), rect(150, 0, 150, 300));
  const faint = hit(image, image.paint(gray(93), rect(120, 126, 25, 10)), 0.94);
  const keyhole = hit(image, image.paint(gray(25), rect(125, 148, 16, 6), rect(130, 154, 6, 10)), 0.81);
  expect(await observe(image, find('sticker', image.near(rect(115, 120, 33, 50))), boxes(faint, keyhole))).toMatchSnapshot();
});
