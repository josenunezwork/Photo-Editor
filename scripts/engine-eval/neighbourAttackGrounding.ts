/** Carbon geometry fixtures for the real scene grounding and Keep path. */
import { adaptResolveMatteForRunner } from '@/automationRuntime/generalImage/layerProgramFlow';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram } from '@/lib/automation/generalImage/layerProgramRunner';
import type { LayerProgram, PartQuery, PixelRect, Rgb } from '@/lib/automation/generalImage/layerProgramTypes';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { buildTier0SceneModel, pixelBoxToNormalizedBox } from '@/lib/automation/generalImage/sceneModel';
import type { ScenePartKind, ScenePartQuery, SceneRawSegmentMask } from '@/lib/automation/generalImage/sceneModelTypes';
import { rect, contains } from './neighbourAttackCases';
import { attackGrid, sampleCell, type Grid, type NeighbourCase, type NeighbourOutput } from './neighbourAttackHarness';
import { maskFor, registerPart } from './neighbourAttackHost';

type Paint = readonly [PixelRect, Rgb];
type Find = Extract<PartQuery, { kind: 'find' }>;
type Overlay = Extract<ScenePartQuery, { kind: 'overlay-text' }>;
type Detection = readonly [string, number, readonly PixelRect[], { unreliable?: true; cleanupGuarded?: true; label?: string }?];
const gray = (value: number): Rgb => [value, value, value];
const red: Rgb = [225, 25, 25];
const blue: Rgb = [20, 65, 220];
const strokes = (count: number, x: number, y: number, step: number, width: number, height: number) =>
  Array.from({ length: count }, (_, n) => rect(x + n * step, y, width, height));

export interface GroundingRecipe {
  readonly id: string;
  readonly noun: string;
  readonly edge?: number;
  readonly backdrop?: Rgb;
  readonly donor?: readonly Paint[];
  readonly paint: readonly Paint[];
  readonly target: readonly PixelRect[];
  readonly protected: readonly PixelRect[];
  readonly detections: readonly Detection[];
  readonly near?: PixelRect;
  readonly within?: true;
  readonly ensure?: PixelRect | true;
  readonly branding?: ScenePartKind;
  readonly verifyProtectedMatte?: true;
  readonly require?: 'resolved' | 'missing';
}

export function groundingFixture(recipe: GroundingRecipe): NeighbourCase {
  const edge = recipe.edge ?? 300;
  return {
    id: recipe.id,
    frame(grid) {
      const size = attackGrid(grid, { width: edge, height: edge });
      const length = size.width * size.height;
      const data = new Uint8Array(length * 4);
      const target = new Uint8Array(length), protectedMask = new Uint8Array(length), permission = new Uint8Array(length);
      for (let y = 0; y < size.height; y++) {
        for (let x = 0; x < size.width; x++) {
          const wx = sampleCell(x, size.width, edge), wy = sampleCell(y, size.height, edge);
          const i = y * size.width + x;
          let rgb = recipe.backdrop ?? gray(150);
          for (const [box, colour] of recipe.paint) if (contains(box, wx, wy)) rgb = colour;
          data.set(rgb, i * 4);
          data[i * 4 + 3] = 255;
          if (recipe.target.some(box => contains(box, wx, wy))) target[i] = 255;
          if (recipe.protected.some(box => contains(box, wx, wy))) protectedMask[i] = 255;
          if (!recipe.near || contains(recipe.near, wx, wy)) permission[i] = 255;
        }
      }
      return { before: { ...size, data }, target, protected: protectedMask, permission };
    },
  };
}

export async function runGrounding(recipe: GroundingRecipe, grid: Grid): Promise<NeighbourOutput> {
  const fixture = groundingFixture(recipe);
  const { before: working } = fixture.frame('preview');
  const native = grid === 'preview' ? working : fixture.frame(grid).before;
  const dimensions = { width: working.width, height: working.height };
  const rawMasks = (prompt: string, box = false): SceneRawSegmentMask[] =>
    recipe.detections.filter(([name]) => name === prompt).map(([, score, boxes, flags]) => ({
      ...dimensions, alpha: maskFor(dimensions, boxes), score,
      scoreKind: box ? 'predicted-iou' : 'detector-confidence', ...flags,
    }));
  const pixels = encodeGeneralImagePixels(working.width, working.height, working.data);
  const scene = pixels && buildTier0SceneModel({
    pixels, nativeSize: native, documentRevision: recipe.id,
    tools: { segmentText: async prompt => rawMasks(prompt), segmentBox: async () => rawMasks('box', true) },
  });
  if (!scene) throw new Error(`Could not build fixture scene for ${recipe.id}.`);
  if (recipe.within) registerPart(scene, 'product', 'product', rect(0, 0, working.width, working.height));
  if (recipe.branding && recipe.protected[0]) registerPart(scene, 'printed product label', recipe.branding, recipe.protected[0]);
  const goal = `Remove the ${recipe.noun}.`;
  const query: Find = {
    kind: 'find', noun: recipe.noun, count: 'one',
    ...(recipe.near ? { near: pixelBoxToNormalizedBox(recipe.near, dimensions) } : {}),
    ...(recipe.within ? { within: { part: 'product' } } : {}),
  };
  const overlay: Overlay = { kind: 'overlay-text', texts: [goal],
    ...(recipe.ensure && recipe.ensure !== true ? { permissionMask: maskFor(dimensions, [recipe.ensure]) } : {}) };
  const grounded = recipe.ensure ? null : await scene.groundPartQuery('mark', query, undefined, { goal });
  const ensured = recipe.ensure ? await scene.ensurePart(overlay) : [];
  const route = grounded?.status ?? (ensured.length ? 'resolved' : 'missing');
  const part = grounded?.status === 'resolved' ? 'mark' : ensured[0]?.name;
  if (!part) return { after: null, route };
  if (recipe.verifyProtectedMatte) {
    const protection = groundingFixture(recipe).frame('preview').protected;
    const atlas = scene.toPartAtlas(native);
    const mask = atlas.getMask({ part }, 'working');
    const core = atlas.getMarkCore?.({ part }, 'working');
    if (!mask || !core || mask.some((value, i) => protection[i] && (value || core[i]))) {
      throw new Error(`${recipe.id}: registered protection overlaps the grounded mark mask or core.`);
    }
  }
  const program: LayerProgram = {
    programId: recipe.id, sourceSha256: 'a'.repeat(64), steerEpoch: 0, attempts: [], queries: [], reframe: null, post: [],
    intent: [{ id: 'goal', layerId: 'remove', say: goal }],
    pre: [{ id: 'remove', kind: 'patch', where: { part }, source: { inpaint: 'donor' }, detail: 'none' }],
  };
  const execution = await executeLayerProgram({
    program, atlas: scene.toPartAtlas(native), cache: createLayerRenderCache(), target: 'preview', workingSource: working, goal,
    resolveMatte: adaptResolveMatteForRunner(),
    runSource: (_method, crop) => {
      const data = crop.data.slice();
      for (let y = 0; y < crop.height; y++) {
        for (let x = 0; x < crop.width; x++) {
          let rgb = recipe.backdrop ?? gray(150);
          for (const [area, colour] of recipe.donor ?? []) {
            if (contains(area, crop.roi.x + x, crop.roi.y + y)) rgb = colour;
          }
          data.set(rgb, (y * crop.width + x) * 4);
        }
      }
      return { ...crop, data };
    },
  });
  const steps = buildLayerProgramOperationRaster(execution).programSteps ?? [];
  return { route, after: grid === 'preview' ? execution.raster : renderLayerProgramPublication(native, steps).after };
}

const draw = (boxes: readonly PixelRect[], rgb: Rgb): Paint[] => boxes.map(box => [box, rgb]);
const refuse = (id: string, noun: string, paint: readonly Paint[], detections: readonly Detection[],
  options?: Partial<GroundingRecipe>): GroundingRecipe =>
  ({ id, noun, paint, detections, target: [], protected: paint.map(([box]) => box), require: 'missing', ...options });
const control = (id: string, noun: string, target: readonly PixelRect[], paint: readonly Paint[], detections: readonly Detection[],
  options?: Partial<GroundingRecipe>): GroundingRecipe =>
  ({ id, noun, target, protected: [], paint, detections, require: 'resolved', ...options });

const specks = Array.from({ length: 120 }, (_, i) => rect(10 + i % 12 * 23, 10 + Math.floor(i / 12) * 26, 2, 2));
const face = rect(110, 115, 40, 50), blueLogo = rect(114, 120, 40, 16), printed = rect(110, 122, 30, 14);
const absentBrand = strokes(8, 55, 55, 9, 6, 15);
const seam = rect(150, 0, 150, 300);
const seamMark = rect(121, 139, 25, 10), fineBox = rect(118, 130, 30, 30);
const aboveKeyhole = rect(90, 50, 40, 14), keyhole = rect(90, 115, 40, 15);
const mixedBrand = rect(100, 130, 50, 18);
const p9Lettering = strokes(6, 100, 160, 8, 5, 12), p9Brand = rect(145, 160, 60, 18);
const anodizedInk = strokes(8, 160, 160, 9, 6, 15), plate = rect(160, 233, 80, 16);
const wideInk = rect(420, 450, 80, 16), nameplate = rect(420, 468, 80, 16);
const topBrand = rect(90, 48, 60, 14), bottomBrand = rect(90, 220, 60, 14);
const faintSticker = rect(120, 126, 25, 10), keyholeT = [rect(125, 148, 16, 6), rect(130, 154, 6, 10)];

const completionCases = [
  ['red overlay text', rect(70, 100, 50, 14), rect(120, 50, 10, 160), rect(64, 88, 72, 40), [204, 98, 89], [200, 35, 35]],
  ['red promo sticker', rect(76, 100, 44, 18), rect(120, 96, 30, 26), rect(70, 90, 86, 38), [208, 48, 44], [190, 30, 32]],
  ['red watermark', rect(72, 100, 44, 14), rect(118, 98, 40, 18), rect(66, 90, 98, 34), [204, 98, 89], [198, 36, 36]],
] as const;

export const groundingRecipes: readonly GroundingRecipe[] = [
  control('overlay-footprint/classical-caption', 'red overlay text', strokes(5, 102, 136, 12, 5, 18),
    draw(strokes(5, 102, 136, 12, 5, 18), red), [], { ensure: rect(88, 121, 88, 48) }),
  ...['cabinet', 'watermark'].map(noun => refuse(`p8rev/specks-${noun}`, noun, draw(specks, gray(25)),
    [[noun, 0.85, specks, { unreliable: true, cleanupGuarded: true }]])),
  ...([
    ['red sticker', 'red sticker', rect(102, 110, 12, 12), red],
    ['price tag', 'sticker', rect(102, 110, 16, 16), gray(18)],
  ] as const).map(([noun, prompt, box, rgb]) => refuse(`p8rev/hardware-${prompt}`, noun, [[box, rgb]],
    [[prompt, 0.52, [box]]], { within: true })),
  ...[false, true].map(ensure => refuse(`p8rev/black-brand-${ensure ? 'ensure' : 'find'}`, 'watermark', [[printed, gray(15)]],
    [['words', 0.62, [printed]]], ensure ? { ensure: true } : undefined)),
  ...([
    ['bottom watermark', 'watermark', 48, 0.65, {}],
    ['top sticker', 'label', 230, 0.55, { within: true }],
  ] as const).map(([noun, prompt, y, score, options]) => {
    const part = rect(100, y, 40, 14);
    return refuse(`p8rev/wrong-side-${prompt}`, noun, [[part, gray(25)]], [[prompt, score, [part]]], options);
  }),
  refuse('p8rev/face', 'blemish', [[face, [190, 115, 85]]], [['person', 0.75, [face]], ['blemish', 0.62, [face]]]),
  ...([
    ['red text', 'words', 0.65, {}],
    ['red badge', 'logo', 0.55, { within: true }],
    ['two stickers', 'label', 0.55, { within: true }],
  ] as const).map(([noun, prompt, score, options]) =>
    refuse(`p8rev/blue-brand-${prompt}`, noun, [[blueLogo, blue]], [[prompt, score, [blueLogo]]], options)),
  ...['dust spot', 'scratch', 'barcode'].map(noun => {
    const ink = rect(114, 120, 20, 12);
    return control(`p8rev/fallback-${noun}`, noun, [ink], [[ink, gray(50)]], [], { near: rect(105, 110, 42, 34) });
  }),
  ...([['watermark', 'p8rev'], ['bottom watermark', 'p9rev']] as const).map(([noun, lane]) =>
    control(`${lane}/faint-seam`, noun, [seamMark], [[seam, gray(185)], [seamMark, gray(93)]],
      [['box', 0.94, [seamMark]]], { near: fineBox, backdrop: gray(115), donor: [[seam, gray(185)]] })),
  control('p8rev/tight-box', 'watermark', [rect(80, 90, 40, 20)], [[rect(80, 90, 40, 20), gray(35)]],
    [['box', 0.95, [rect(80, 90, 40, 20)]]], { edge: 200, near: rect(80, 90, 40, 20) }),
  control('p8rev/offline-red-sticker', 'red sticker', [rect(115, 130, 30, 20)], [[rect(115, 130, 30, 20), red]], []),
  control('p8rev/dark-nameplate', 'red overlay text', [wideInk], [[wideInk, [225, 20, 30]], [nameplate, gray(25)]],
    [['red overlay text', 0.92, [wideInk]], ['watermark', 0.92, [wideInk]]],
    { edge: 1000, near: rect(400, 425, 120, 80), protected: [nameplate] }),
  ...([
    ['red overlay text', 'words', strokes(4, 100, 108, 9, 3, 6), [...strokes(2, 100, 108, 9, 3, 6), rect(118, 108, 2, 6), rect(127, 108, 2, 1)]],
    ['red badge', 'logo', [rect(100, 106, 26, 10)], [rect(100, 106, 26, 1), rect(100, 107, 24, 1)]],
  ] as const).map(([noun, prompt, ink, sampled]) => control(`p9rev/mixed-${prompt}`, noun, ink,
    [...draw(ink, red), [mixedBrand, blue]], [[prompt, 0.65, [...sampled, mixedBrand]]],
    { near: rect(90, 100, 100, 65), protected: [mixedBrand] })),
  ...['red watermark', 'bottom watermark', 'two captions'].map(noun =>
    refuse(`p9rev/absent-${noun}`, noun, draw(absentBrand, blue), [['words', 0.55, absentBrand]], { ensure: rect(45, 45, 110, 35) })),
  ...([
    ['red diagonal watermark', 'words', true], ['red promotional watermark', 'watermark', true], ['red promo', 'words', true],
    ['red corner sticker', 'label', false], ['red round badge', 'logo', false], ['red seal', 'stamp', false],
  ] as const).map(([noun, alias, lettering]) => {
    const ink = rect(95, 102, 30, 10);
    const areas = lettering ? strokes(8, 95, 128, 9, 6, 15) : [rect(95, 130, 40, 10), rect(105, 127, 20, 16)];
    return control(`p9rev/descriptive-${noun}`, noun, [ink], [[ink, red], ...draw(areas, blue)],
      [[alias, 0.60, areas]], { near: rect(85, 95, 115, 70), protected: areas });
  }),
  control('p9rev/top-watermark-keyhole', 'top watermark', [aboveKeyhole], [[aboveKeyhole, gray(35)], [keyhole, gray(20)]],
    [['top watermark', 0.94, [aboveKeyhole]], ['watermark', 0.94, [aboveKeyhole]]],
    { near: rect(80, 40, 100, 110), protected: [keyhole] }),
  ...['top watermark', 'small blemish', 'bottom price tag'].map(noun =>
    control(`p9rev/unscoped-${noun}`, noun, [aboveKeyhole], [[aboveKeyhole, gray(35)]], [[noun, 0.94, [aboveKeyhole]]])),
  control('p9rev/anodized-plate', 'red promotional text', anodizedInk,
    [[rect(152, 80, 260, 340), gray(150)], ...draw(anodizedInk, [225, 20, 30]), [plate, gray(100)]],
    [['watermark', 0.92, [...anodizedInk, plate]]], { edge: 500, backdrop: gray(245), donor: [[rect(152, 80, 260, 340), gray(150)]], protected: [plate] }),
  ...[true, false].map(detector => control(detector ? 'p9rev/abutting-wordmark' : 'p15rev/abutting-wordmark', 'red promotional text',
    p9Lettering, [...draw(p9Lettering, red), [p9Brand, blue]], detector ? [['words', 0.85, [...p9Lettering, p9Brand]]] : [],
    { edge: 400, protected: [p9Brand] })),
  control('grounding/abutting-registered-wordmark', 'red promotional text', p9Lettering,
    [...draw(p9Lettering, red), [p9Brand, red]], [],
    { edge: 400, protected: [p9Brand], branding: 'logo', verifyProtectedMatte: true }),
  control('p9rev/two-box-masks', 'sticker', [faintSticker], [[seam, gray(185)], [faintSticker, gray(93)], ...draw(keyholeT, gray(25))],
    [['box', 0.94, [faintSticker]], ['box', 0.81, keyholeT]], { backdrop: gray(115), donor: [[seam, gray(185)]], near: rect(115, 120, 33, 50), protected: keyholeT }),
  refuse('p11rev/printed-alias', 'top watermark', draw([topBrand, bottomBrand], gray(20)),
    ['words', 'letters'].flatMap(alias => [
      [alias, 0.91, [topBrand], { label: 'printed product label' }],
      [alias, 0.89, [bottomBrand], { label: 'printed product label' }],
    ] as Detection[]), { backdrop: gray(155), branding: 'logo' }),
  ...completionCases.flatMap(([noun, ink, brand, near, inkColour, brandColour], index) =>
    [true, false].map(within => control(`p11rev2/${noun}/${within ? 'within' : 'near'}`, noun, [ink],
      [[ink, inkColour], [brand, brandColour], ...(index === 2 ? [[rect(116, 102, 2, 10), [170, 119, 109]] as const] : [])],
      [[noun, 0.92, [ink]]], { ...(within ? { within: true } : { near }), ...(index === 1 ? { branding: 'logo' } : {}), protected: [brand] }))),
];
