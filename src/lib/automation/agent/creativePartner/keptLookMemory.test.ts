import { describe, expect, it } from 'vitest';
import { opVersionedParams, splitOpVersionedParams, withNewOpVersionedParams } from '@/engine/ops/registry';
import { parseEffects } from '@/lib/project/gimpshop';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { createDocument, remapImportedDocumentIds, type Document } from '@/model/Document';
import { createAdjustmentLayer, createRasterLayer, type Layer } from '@/model/Layer';
import type { CreativeAssignmentOperationValueV1 } from './assignmentTypes';
import { COLOR_RANGES } from './colorRanges';
import { scaleCreativeAssignmentNodeV1 } from './documentUnits';
import { reviewedSelectionAlpha8DigestV1 } from '@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan';
import { cloneLayerForest } from '@/state/layerStateHelpers';
import { keptProductLayerIdV1, keptProductMaskIsUntouchedV1, layersAskMayChangeV1, layerWithoutKeepV1, readSavedLooksV1, withLayerFingerprintV1 } from './keptLookMemory';
import { mapCreativeAssignmentTreatmentV1 } from './treatmentMapping';

const WIDTH = 4032, HEIGHT = 3024;
/** The effect a Keep writes for `value` on a 12 MP photo, as a saved project gives it back. */
function kept(value: CreativeAssignmentOperationValueV1, name = '1', edge = WIDTH): AdjustmentNode {
  const id = `cp-global-${name}`;
  const node = mapCreativeAssignmentTreatmentV1(value, id)!;
  scaleCreativeAssignmentNodeV1(node, edge / 1500);
  return parseEffects(JSON.parse(JSON.stringify([{ ...node, selection: 'ignore', params: withNewOpVersionedParams(node.type, node.params) }])))[0]!;
}
const exposure = (exposureMilliEv = 350): CreativeAssignmentOperationValueV1 => ({ kind: 'exposure', exposureMilliEv });
/** The layer as a Keep leaves it: its looks carry its fingerprint. */
const asKept = (layer: Layer) => withLayerFingerprintV1(layer, layer.type === 'raster', () => true);
const photo = (effects: AdjustmentNode[] = []): Layer => asKept({ ...createRasterLayer({ id: 'base', name: 'Background', width: WIDTH, height: HEIGHT }), effects });
const look = (effects: AdjustmentNode[], more: Partial<Layer> = {}, id = 'cp-adjustment-1'): Layer => ({
  ...asKept({ ...createAdjustmentLayer({ id, name: 'Photo', width: WIDTH, height: HEIGHT, adjustmentSelection: 'ignore',
    effects: effects.map(({ selection: _selection, ...effect }) => effect) }), hasMask: id.startsWith('cp-product-') }), ...more });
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

const sepia = { kind: 'sepia', sepiaPermille: 100 } as CreativeAssignmentOperationValueV1;
const MASK = reviewedSelectionAlpha8DigestV1(4, 2, Uint8Array.of(0, 9, 255, 255, 0, 0, 255, 128))!;
const onProduct = (effects: AdjustmentNode[], more: Partial<Layer> = {}) => look(effects, more, keptProductLayerIdV1(MASK));
const read = (document: Document, maskIsAsks = true) => readSavedLooksV1(document, layersAskMayChangeV1(document, new Map(), () => maskIsAsks));
const values = (document: Document) => read(document).map(({ operation: { instanceId: _id, scope: _scope, ...value } }) => value);

describe('looks read back from a saved document', () => {
  it.each(EVERY_LOOK)('reads $kind back exactly as it was kept', value => {
    const layer = photo([kept(value)]), { id } = layer.effects[0]!;
    expect(read(documentOf(layer))).toEqual([{ effectId: id, maskedLayerId: null, operation: { ...value, instanceId: id, scope: { kind: 'whole-photo' } } }]);
  });

  // A Keep from before an effect had a hidden setting wrote the same effect without it.
  it.each(EVERY_LOOK.filter(({ kind }) => Object.keys(opVersionedParams(mapCreativeAssignmentTreatmentV1({ ...EVERY_LOOK.find(look => look.kind === kind)! }, 'cp-global-1')!.type)).length))(
    'reads $kind back as it was kept before its newer rule, with the looks beside and under it', value => {
      const now = kept(value, '2'), before = { ...now, params: splitOpVersionedParams(now.type, now.params).settings } as AdjustmentNode;
      expect(before.params).not.toEqual(now.params);
      for (const effect of [before, now]) {
        expect(values(documentOf(photo([kept(exposure())]), look([kept(sepia), effect])))).toEqual([exposure(), sepia, value]);
      }
      const name = Object.keys(opVersionedParams(now.type))[0]!;
      expect(read(documentOf(photo([kept(exposure()), { ...now, params: { ...now.params, [name]: 2 } }])))).toEqual([]);
    });

  it('finds the same looks each time the photo is opened, whose ids are all new, and gives two open copies no id in common', () => {
    const saved = documentOf(photo([kept(exposure())]), look([kept(sepia, '2')]), onProduct([kept(exposure(90), '3')]));
    const once = remapImportedDocumentIds(saved).document, twice = remapImportedDocumentIds(once).document, copy = remapImportedDocumentIds(once).document;
    for (const document of [saved, once, twice, copy]) {
      expect(values(document)).toEqual([exposure(), sepia, exposure(90)]);
      expect(read(document).map(item => item.maskedLayerId)).toEqual([null, null, document.layers[2]!.id]);
    }
    const ids = [saved, once, twice, copy].flatMap(document => document.layers.flatMap(layer => [layer.id, ...layer.effects.map(effect => effect.id)]));
    expect(new Set(ids).size).toBe(ids.length);
    expect(keptProductMaskIsUntouchedV1(copy.layers[2]!.id, MASK)).toBe(true);
  });

  it('renews every other id in full, whoever wrote the file', () => {
    const foreign = documentOf(photo([{ ...kept(exposure()), id: 'effect-1' }]), look([kept(sepia)], { id: 'cp-image-0123456789abcdef-1' }), look([], { id: 'cp-region-adjustment-3' }),
      look([], { id: 'layer-cp-adjustment-1', effects: [{ ...kept(exposure()), id: `cp-global-${'f'.repeat(400)}` }] }));
    const { layers } = remapImportedDocumentIds(foreign).document;
    for (const layer of layers) expect(layer.id).toMatch(/^layer-[0-9a-f-]{36}$/u);
    expect(layers.map(layer => layer.effects[0]?.id.split('-')[0])).toEqual(['effect', 'cp', undefined, 'effect']);
    expect(read(remapImportedDocumentIds(foreign).document)).toEqual([]);
  });

  it('takes a duplicated layer for the person\'s', () => {
    const document = documentOf(photo(), look([kept(exposure())]));
    const { clones } = cloneLayerForest(document, [document.layers[1]!.id]);
    expect(read(documentOf(...document.layers, ...clones))).toEqual([]);
    expect(read(documentOf(photo(), ...clones))).toEqual([]);
  });

  it.each<[string, Partial<Layer>]>([
    ['renamed', { name: 'My light' }], ['made see-through', { opacity: 0.5 }], ['blended', { blendMode: 'multiply' }], ['locked', { locked: true }],
    ['hidden', { visible: false }], ['clipped', { clipToBelow: true }], ['made by hand', { id: 'layer-1' }], ['given a mask', { hasMask: true }],
    ['made to follow the selection', { adjustmentSelection: undefined }], ['labelled', { colorLabel: 'red' }], ['moved', { offset: { x: 4, y: 0 } }],
  ])('leaves a layer that was %s, and every look under it, alone', (_, more) => {
    expect(read(documentOf(photo([kept(exposure())]), look([kept(exposure())], more)))).toEqual([]);
  });

  it.each<[string, Partial<Layer>]>([
    ['switched off', { maskEnabled: false }], ['unlinked', { maskLinked: false }], ['removed', { hasMask: false }],
    ['inverted', { maskProperties: { inverted: true } }], ['thinned', { maskProperties: { density: 0.4 } }],
    ['feathered', { maskProperties: { feather: 1 } }], ['moved', { maskProperties: { offset: { x: 0, y: -1 } } }],
  ])('leaves a product look whose mask was %s alone', (_, more) => {
    expect(read(documentOf(photo(), onProduct([kept(exposure())], more)))).toEqual([]);
  });

  it('takes a folded row for untouched, and a mask that is not Ask\'s for the person\'s with every look under it', () => {
    const document = documentOf(photo([kept(exposure())]), onProduct([kept(sepia)], { collapsed: true }));
    expect(read(document)).toHaveLength(2);
    expect(read(document, false)).toEqual([]);
  });

  it.each<[string, Partial<Layer>]>([
    ['locked', { locked: true }], ['moved', { offset: { x: 1, y: 0 } }], ['turned', { rotation: 0.1 }], ['resized', { size: { w: 100, h: 100 } }], ['masked', { hasMask: true }],
    ['hidden', { visible: false }], ['labelled', { colorLabel: 'red' }], ['changed in a way layers cannot be yet', { futureSetting: 0 } as Partial<Layer>],
  ])('leaves a photo that was %s alone', (_, more) => {
    expect(read(documentOf({ ...photo([kept(exposure())]), ...more }))).toEqual([]);
    expect(values(documentOf({ ...photo([kept(exposure())]), ...more }, look([kept(sepia)])))).toEqual([sepia]);
  });

  it('changes nothing under pixels, whoever put them there', () => {
    expect(read(documentOf(photo([kept(exposure())]), createRasterLayer({ id: 'cp-patch-1', name: 'Photo', width: WIDTH, height: HEIGHT })))).toEqual([]);
  });

  it('holds a layer this session left to that very layer', () => {
    const cut = look([kept(exposure())], { id: 'cp-region-adjustment-1', hasMask: true }), left = new Map([[cut.id, cut]]);
    expect([...layersAskMayChangeV1(documentOf(photo(), cut), left, () => false)]).toEqual([cut.id, 'base']);
    expect([...layersAskMayChangeV1(documentOf(photo(), { ...cut, opacity: 0.9 }), left, () => false)]).toEqual([]);
  });

  const three = () => [kept(exposure(), '0'), kept(exposure(120), '1'), kept(sepia, '9')];
  it.each<[string, (effects: readonly AdjustmentNode[]) => AdjustmentNode[]]>([
    ['one was added by hand', effects => [...effects, { ...effects[0]!, id: 'effect-1' }]], ['one was doubled, id and all', effects => [...effects, effects[0]!]],
    ['the first was deleted', effects => effects.slice(1)], ['the last was deleted', effects => effects.slice(0, -1)], ['two were deleted', effects => effects.slice(1, 2)],
    ['the order was changed', ([a, b, c]) => [b!, a!, c!]],
    ...([
      ['was moved to another value Ask can set', { params: { exposure: 0.5, blackLevel: 0 } }], ['has a value Ask cannot set', { params: { exposure: 0.35, blackLevel: 0.1 } }],
      ['was faded', { opacity: 0.4 }], ['was switched off', { enabled: false }], ['has a property Ask has never heard of', { futureSetting: 1 }],
      ['was made by hand', { id: 'effect-1' }],
    ] satisfies [string, object][]).map(([what, more]): [string, (effects: readonly AdjustmentNode[]) => AdjustmentNode[]] =>
      [`one ${what}`, effects => effects.map((effect, index) => index === 1 ? { ...effect, ...more } as AdjustmentNode : effect)]),
  ])('leaves a layer alone, with every look in it and under it, once of its effects %s', (_, change) => {
    const base = photo(three()), upper = look(three());
    expect(read(documentOf(base, upper))).toHaveLength(6);
    expect(read(documentOf({ ...base, effects: change(base.effects) }))).toEqual([]);
    expect(read(documentOf(base, { ...upper, effects: change(upper.effects) }))).toEqual([]);
  });

  it('takes an Ask layer without looks for the person\'s, as Ask keeps none, and passes a photo without any', () => {
    expect(read(documentOf(photo([kept(exposure())]), look([])))).toEqual([]);
    expect([...layersAskMayChangeV1(documentOf(photo()), new Map(), () => true)]).toEqual(['base']);
  });

  it.each<[string, AdjustmentNode]>([
    ['follows the selection', { ...kept(exposure()), selection: undefined }], ['is Ask\'s but has a value between two steps', { ...kept(exposure()), params: { exposure: 0.35042, blackLevel: 0 } }],
    ['has a radius from before a crop', kept({ kind: 'sharpen', stdDevMilliPixels: 1500, scalePermille: 610, thresholdPermille: 0 }, '1', 5011)],
    ['fills a color', kept({ kind: 'color-fill', redByte: 255, greenByte: 255, blueByte: 255, opacityPermille: 1000, transparentPermille: 0 })],
  ])('leaves a layer alone when an effect in it %s, though Ask wrote it so', (_, effect) => {
    expect(read(documentOf(photo([kept(exposure(), '0'), effect, kept(sepia, '9')])))).toEqual([]);
  });

  it('never marks the person\'s effects, so a layer with one stays theirs when Ask adds to it', () => {
    const edited = { ...photo(three()), effects: photo(three()).effects.slice(1) };
    const added = withLayerFingerprintV1({ ...edited, effects: [...edited.effects, kept(exposure(90), 'new')] }, true, id => id.endsWith('-new'));
    expect(added.effects.slice(0, 2)).toEqual(edited.effects);
    expect(read(documentOf(added))).toEqual([]);
  });

  it('passes over a look at nothing', () => {
    expect(values(documentOf(photo([kept(exposure()), kept(exposure(0))])))).toEqual([exposure()]);
  });

  it('marks a look with the fingerprint of its layer and never changes its id for it', () => {
    const first = photo([kept(exposure())]), again = asKept(first), more = asKept({ ...first, effects: [...first.effects, kept(sepia)] });
    expect(first.effects[0]).toEqual({ ...kept(exposure()), asLeft: first.effects[0]!.asLeft });
    expect(again).toEqual(first);
    expect(more.effects[0]!.id).toBe(first.effects[0]!.id);
    expect(more.effects[0]!.asLeft).not.toBe(first.effects[0]!.asLeft);
  });

  it('still knows the looks of a project saved with the fingerprint in their ids, and marks them once it changes the layer', () => {
    const older = (layer: Layer): Layer => ({ ...layer, effects: layer.effects.map(({ asLeft, ...effect }) => ({ ...effect, id: effect.id.replace('cp-global-', `cp-global-${asLeft}-`) })) });
    const saved = older(photo(three())), opened = remapImportedDocumentIds(documentOf(saved)).document;
    expect(values(opened)).toHaveLength(3);
    const changed = asKept({ ...opened.layers[0]!, effects: [...opened.layers[0]!.effects, kept(sepia, 'new')] });
    expect(changed.effects.slice(0, 3).map(effect => effect.id)).toEqual(opened.layers[0]!.effects.map(effect => effect.id));
    expect(values(remapImportedDocumentIds(documentOf(changed)).document)).toHaveLength(4);
    expect(read(documentOf({ ...saved, effects: saved.effects.slice(1) }))).toEqual([]);
  });

  it('knows what is left after it took a Keep off itself, but not after the person took a look away', () => {
    const layer = photo(three()), [first, second] = layer.effects;
    const left = layerWithoutKeepV1(layer, true, new Set([first!.id]), new Map([[second!.id, second!.params]]));
    expect(read(documentOf(left)).map(look => look.effectId)).toEqual(layer.effects.slice(1).map(effect => effect.id));
    const theirs = { ...layer, effects: layer.effects.slice(1) };
    expect(read(documentOf(layerWithoutKeepV1(theirs, true, new Set([second!.id]), new Map())))).toEqual([]);
  });

  it('knows a product mask from the same mask with one pixel a level off', () => {
    const id = keptProductLayerIdV1(MASK);
    expect(keptProductMaskIsUntouchedV1(id, MASK)).toBe(true);
    expect(keptProductMaskIsUntouchedV1(id, reviewedSelectionAlpha8DigestV1(4, 2, Uint8Array.of(0, 10, 255, 255, 0, 0, 255, 128))!)).toBe(false);
    expect(keptProductMaskIsUntouchedV1('cp-region-adjustment-1', MASK)).toBe(false);
  });
});
