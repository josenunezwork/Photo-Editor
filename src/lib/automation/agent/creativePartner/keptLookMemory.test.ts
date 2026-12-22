import { describe, expect, it } from 'vitest';
import { withNewOpVersionedParams } from '@/engine/ops/registry';
import { parseEffects } from '@/lib/project/gimpshop';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { createDocument, type Document } from '@/model/Document';
import { createAdjustmentLayer, createRasterLayer, type Layer } from '@/model/Layer';
import type { CreativeAssignmentOperationValueV1 } from './assignmentTypes';
import { COLOR_RANGES } from './colorTreatments';
import { scaleCreativeAssignmentNodeV1 } from './documentUnits';
import { readSavedLooksV1, savedMaskIsProductV1 } from './keptLookMemory';
import { mapCreativeAssignmentTreatmentV1 } from './treatmentMapping';

const WIDTH = 4032, HEIGHT = 3024;
/** The effect a Keep writes for `value` on a 12 MP photo, as a saved project gives it back. */
function kept(value: CreativeAssignmentOperationValueV1, id = 'cp-global-1', edge = WIDTH): AdjustmentNode {
  const node = mapCreativeAssignmentTreatmentV1(value, id)!;
  scaleCreativeAssignmentNodeV1(node, edge / 1500);
  return parseEffects(JSON.parse(JSON.stringify([{ ...node, params: withNewOpVersionedParams(node.type, node.params) }])))[0]!;
}
const exposure = (exposureMilliEv = 350): CreativeAssignmentOperationValueV1 => ({ kind: 'exposure', exposureMilliEv });
const photo = (effects: AdjustmentNode[] = []): Layer => ({ ...createRasterLayer({ id: 'base', name: 'Background', width: WIDTH, height: HEIGHT }), effects });
const look = (effects: AdjustmentNode[], more: Partial<Layer> = {}): Layer => ({
  ...createAdjustmentLayer({ id: 'cp-adjustment-1', name: 'Photo', width: WIDTH, height: HEIGHT, effects }), ...more });
const documentOf = (...layers: Layer[]): Document => createDocument({ id: 'doc', name: 'Photo', width: WIDTH, height: HEIGHT, layers, activeLayerId: 'base' });

const colorRange = { kind: 'color-range', ...Object.fromEntries(COLOR_RANGES.flatMap((range, index) =>
  ['Hue', 'Saturation', 'Lightness'].map((field, at) => [`${range}${field}Permille`, index * 30 - at * 45]))) } as unknown as CreativeAssignmentOperationValueV1;
const EVERY_LOOK = [
  exposure(), exposure(-2263),
  { kind: 'curves', blackPermille: 24, toePermille: -48, midPermille: 15, shoulderPermille: 21, whitePermille: -54 },
  { kind: 'temperature', temperaturePermille: -415, tintPermille: 37 },
  { kind: 'brightness-contrast', brightnessPermille: 0, contrastPermille: 438 },
  { kind: 'vibrance', vibrancePermille: 211, saturationPermille: -90 },
  { kind: 'clarity', amountPermille: 333, radiusPixels: 8 },
  { kind: 'gaussian-blur', stdDevMilliPixels: 1500 },
  { kind: 'sharpen', stdDevMilliPixels: 1500, scalePermille: 610, thresholdPermille: 0 },
  { kind: 'vignette', vignettePermille: -300 },
  { kind: 'vignette', vignettePermille: -300, centerXPermille: 420, centerYPermille: 610, radiusXPermille: 700, radiusYPermille: 900 },
  { kind: 'film-grain', grainPermille: 200 }, { kind: 'sepia', sepiaPermille: 450 }, { kind: 'glow', glowPermille: 300 },
  { kind: 'shadows-highlights', shadowsPermille: 250, highlightsPermille: -120 },
  { kind: 'split-tone', splitTonePermille: 260 }, { kind: 'split-tone', splitTonePermille: -260 }, colorRange,
] as CreativeAssignmentOperationValueV1[];

describe('looks read back from a saved document', () => {
  it.each(EVERY_LOOK)('reads $kind back exactly as it was kept', value => {
    expect(readSavedLooksV1(documentOf(photo([kept(value)])))).toEqual([
      { effectId: 'cp-global-1', maskedLayerId: null, operation: { ...value, instanceId: 'cp-global-1', scope: { kind: 'whole-photo' } } }]);
  });

  it('reads looks on the photo and in layers, oldest first, with the layer whose mask holds one', () => {
    const looks = readSavedLooksV1(documentOf(photo([kept(exposure())]), look([kept({ kind: 'sepia', sepiaPermille: 100 }, 'cp-global-2')]),
      look([kept(exposure(90), 'cp-local-3')], { id: 'cp-region-adjustment-3', hasMask: true })));
    expect(looks.map(item => [item.effectId, item.maskedLayerId])).toEqual([['cp-global-1', null], ['cp-global-2', null], ['cp-local-3', 'cp-region-adjustment-3']]);
  });

  it.each<[string, Partial<Layer>]>([
    ['renamed', { name: 'My light' }], ['made see-through', { opacity: 0.5 }], ['blended', { blendMode: 'multiply' }], ['locked', { locked: true }],
    ['hidden', { visible: false }], ['clipped', { clipToBelow: true }], ['made by hand', { id: 'layer-1' }], ['given a switched-off mask', { hasMask: true, maskEnabled: false }],
  ])('leaves a layer that was %s, and every look under it, alone', (_, more) => {
    expect(readSavedLooksV1(documentOf(photo([kept(exposure())]), look([kept(exposure(), 'cp-global-2')], more)))).toEqual([]);
  });

  it.each<[string, AdjustmentNode]>([
    ['was added by hand', { ...kept(exposure()), id: 'effect-1' }],
    ['has a value Ask cannot set', { ...kept(exposure()), params: { exposure: 0.35, blackLevel: 0.1 } }],
    ['has a value between two Ask steps', { ...kept(exposure()), params: { exposure: 0.35042, blackLevel: 0 } }],
    ['was faded', { ...kept(exposure()), opacity: 0.4 }],
    ['has a radius from before a crop', kept({ kind: 'sharpen', stdDevMilliPixels: 1500, scalePermille: 610, thresholdPermille: 0 }, 'cp-global-1', 5011)],
    ['fills a colour', kept({ kind: 'color-fill', redByte: 255, greenByte: 255, blueByte: 255, opacityPermille: 1000, transparentPermille: 0 })],
  ])('leaves an effect that %s alone, and finds only the looks above it', (_, effect) => {
    const above = kept({ kind: 'sepia', sepiaPermille: 100 }, 'cp-global-9');
    expect(readSavedLooksV1(documentOf(photo([kept(exposure(), 'cp-global-0'), effect, above]))).map(item => item.effectId)).toEqual(['cp-global-9']);
  });

  it('passes over a look that is switched off or at nothing', () => {
    expect(readSavedLooksV1(documentOf(photo([kept(exposure()), { ...kept(exposure(), 'cp-global-2'), enabled: false }, kept(exposure(0), 'cp-global-3')])))
      .map(item => item.effectId)).toEqual(['cp-global-1']);
  });
});

describe('savedMaskIsProductV1', () => {
  const alpha = (width: number, height: number, inside: (x: number, y: number) => boolean) =>
    Uint8Array.from({ length: width * height }, (_, i) => inside((i % width + 0.5) / width, (Math.floor(i / width) + 0.5) / height) ? 255 : 0);
  const box = (right: number) => (x: number, y: number) => x > 0.25 && x < right && y > 0.2 && y < 0.8;
  const product = { width: 100, height: 80, alpha: alpha(100, 80, box(0.75)) };
  const saved = (inside: (x: number, y: number) => boolean) => ({ width: 400, height: 320,
    data: Uint8Array.from({ length: 400 * 320 * 4 }, (() => { const mask = alpha(400, 320, inside); return (_: unknown, i: number) => i % 4 ? 7 : mask[i >> 2]!; })()) });
  it('knows the product mask at another size, and no other area', () => {
    expect(savedMaskIsProductV1(saved(box(0.75)), product)).toBe(true);
    expect(savedMaskIsProductV1(saved(box(0.6)), product)).toBe(false);
    expect(savedMaskIsProductV1(saved((x, y) => !box(0.75)(x, y)), product)).toBe(false);
    expect(savedMaskIsProductV1(saved(() => true), product)).toBe(false);
    expect(savedMaskIsProductV1(saved(() => false), { ...product, alpha: new Uint8Array(8000) })).toBe(false);
  });
});
