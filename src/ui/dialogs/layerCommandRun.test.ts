import { beforeEach, describe, expect, it, vi } from 'vitest';

import { BLEND_MODES } from '@/engine/blendModes';
import { EDITOR_COMMAND_PARAMETERS_V1 } from '@/lib/automation/recipe/editorCommandExecution';
import { parseEditorCommandParameters } from '@/lib/automation/recipe/editorCommandParameters';
import type { EditorCommandParamSpec } from '@/lib/automation/recipe/editorCommands';
import { BADGE_DESIGNS } from '@/lib/badge/badgeDesigns';
import { layerContentPosition, layerContentSize } from '@/lib/layer/layerContentGeometry';
import { LONGEST_WORDS, WORDS_ARRANGEMENTS, WORDS_SIZE } from '@/lib/text/wordsOnPhoto/arrangements';
import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer, createTextContent } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

import { SMALLEST_CODE } from './codes/codePlace';
import { runLayerCommand, type LayerCommandName } from './layerCommandRun';

// Reading a code back needs its pixels; what is held here is what may go into one.
vi.mock('./codes/useCodeCheck', () => ({ readCodeProblem: () => null }));

const state = () => useEditorStore.getState();
const size = { width: 1200, height: 800 };
const specs = (id: string) => EDITOR_COMMAND_PARAMETERS_V1['editor.layer.' + id]!;
const read = (id: string, values: object) => parseEditorCommandParameters(specs(id), values);
const run = async (name: LayerCommandName, id: string, values: object) => {
  const parsed = read(id, values);
  if (!parsed.ok) throw new Error(parsed.code);
  return runLayerCommand(name, state().document, parsed.value);
};
const code = { holds: 'url', content: 'https://example.com/a', width: 300, foreground: '#000000', background: '#ffffff' };

beforeEach(() => {
  state().setDocument(createDocument({ ...size, name: 'Photo', activeLayerId: 'set', layers: [
    createRasterLayer({ ...size, id: 'photo', name: 'Photo' }),
    { ...createGroupLayer({ ...size, name: 'Set' }), id: 'set', collapsed: true },
    createRasterLayer({ ...size, id: 'inside', name: 'Inside', parentId: 'set' }),
  ] }));
});

describe('layer commands with their values given', () => {
  it.each([
    ['addLayer', 'new-layer', { name: 'Paper', fill: 'white' }], ['addGroup', 'new-group', { name: 'Labels' }],
    ['renameLayer', 'rename-layer', { layer: 2, name: 'Named' }], ['ungroupLayer', 'ungroup-layer', { layer: 0 }],
    ['addCode', 'add-qr-code', code],
  ] as const)('%s is one step with a receipt, and one Undo takes it back', async (name, id, values) => {
    const before = state().document!;
    const receipt = await run(name, id, values);
    expect(receipt).toEqual({ status: 'applied', sideEffect: 'document', documentRevisionBefore: before.revision, documentRevisionAfter: state().document!.revision });
    expect(state().history.undoStack).toHaveLength(1);
    state().undo();
    expect(state().document!.layers).toEqual(before.layers);
  });

  it('counts layers from the top of the panel, also inside a closed group', async () => {
    await run('renameLayer', 'rename-layer', { layer: 2, name: 'Named' });
    expect(state().document!.layers.find(({ id }) => id === 'inside')!.name).toBe('Named');
  });

  it('never gets past the question that Ungroup asks a person', async () => {
    state().setLayerOpacity('set', 0.5);
    const before = state().document;
    expect(await run('ungroupLayer', 'ungroup-layer', { layer: 0 })).toMatchObject({ status: 'no-op', reason: expect.stringContaining('50% opacity') });
    expect(state().document).toBe(before);
  });

  it.each(['javascript:alert(1)', 'file:///etc/hosts', 'https://bank.com@evil.example', 'https://example.com/\u200b'])('puts no such link into a code: %s', async (content) => {
    const before = state().document;
    expect(await run('addCode', 'add-qr-code', { ...code, content })).toMatchObject({ status: 'no-op' });
    expect(state().document).toBe(before);
  });

  it('names a code by what it holds, also after the code is changed', async () => {
    await run('addCode', 'add-qr-code', code);
    const layer = state().document!.layers.find(({ vector }) => vector)!;
    expect(layer.name).toBe('QR Code: https://example.com/a');
    state().updateVectorContent(layer.id, { ...layer.vector!, code: { ...layer.vector!.code!, fields: { url: 'https://example.org' } } }, 'Edit QR code');
    expect(state().document!.layers.find(({ id }) => id === layer.id)!.name).toBe('QR Code: https://example.org');
  });
});

describe('the text value', () => {
  it.each(['', '  ', 'x'.repeat(121)])('refuses a name of the wrong length', (name) => {
    expect(read('new-group', { name })).toEqual({ ok: false, code: 'params-out-of-bounds' });
  });
  it.each(['a\nb', 'a\u0000b', 'a\u001bb', 'a\u202eb', 'a\u2028b', 'a\ud800b', 7])('refuses what a name could hide: %j', (name) => {
    expect(read('new-group', { name })).toEqual({ ok: false, code: 'params-invalid' });
  });
  it('takes new lines only where several lines are meant, and keeps the words as they are', () => {
    const words = ' Zwei\nZeilen 👩‍🍳 ';
    const parsed = read('add-text-layer', { words, size: 40, color: '#ffffff', align: 'left', place: 'top', font: 'Serif' });
    expect(parsed).toMatchObject({ ok: true, value: { words } });
  });
});

it('offers what the windows have', () => {
  const spec = (id: string, name: string): EditorCommandParamSpec => specs(id).find((each) => each.name === name)!;
  expect(spec('add-badge', 'design')).toMatchObject({ options: BADGE_DESIGNS.map(({ id }) => id) });
  expect(spec('words-on-photo', 'arrangement')).toMatchObject({ options: WORDS_ARRANGEMENTS.map(({ id }) => id) });
  expect(spec('words-on-photo', 'size')).toMatchObject(WORDS_SIZE);
  for (const [part, maxLength] of Object.entries(LONGEST_WORDS)) expect(spec('words-on-photo', part)).toMatchObject({ maxLength });
  expect(spec('add-qr-code', 'width')).toMatchObject({ min: SMALLEST_CODE });
  expect(spec('set-blend-mode', 'mode')).toMatchObject({ options: BLEND_MODES.map(({ id }) => id) });
});

describe('opacity, blend mode, place and turn commands', () => {
  beforeEach(() => {
    state().setDocument(createDocument({
      ...size,
      name: 'Photo',
      activeLayerId: 'art',
      layers: [
        createRasterLayer({ ...size, id: 'photo', name: 'Photo' }),
        createRasterLayer({ width: 400, height: 200, id: 'art', name: 'Art' }),
        createAdjustmentLayer({ ...size, id: 'adj', name: 'Adj', effects: [] }),
      ],
    }));
  });

  it.each([
    ['setOpacity', 'set-opacity', { percent: 50 }],
    ['setBlendMode', 'set-blend-mode', { mode: 'multiply' }],
    ['placeLayer', 'place-layer', { x: 120, y: 80, width: 200 }],
    ['turnLayer', 'turn-layer', { degrees: 30 }],
  ] as const)('%s is one History step with a receipt and one Undo restores the layer', async (name, id, values) => {
    const before = state().document!;
    const receipt = await run(name, id, values);
    expect(receipt).toEqual({
      status: 'applied',
      sideEffect: 'document',
      documentRevisionBefore: before.revision,
      documentRevisionAfter: state().document!.revision,
    });
    expect(state().history.undoStack).toHaveLength(1);
    state().undo();
    expect(state().document!.layers).toEqual(before.layers);
  });

  it('places a layer keeping size for width 0, scales proportionally for positive width, and turns from upright', async () => {
    await run('placeLayer', 'place-layer', { x: 50, y: 75, width: 0 });
    const moved = state().document!.layers.find(({ id }) => id === 'art')!;
    expect(layerContentPosition(moved)).toEqual({ x: 50, y: 75 });
    expect(layerContentSize(moved)).toEqual({ w: 400, h: 200 });

    await run('placeLayer', 'place-layer', { x: 100, y: 40, width: 100 });
    const resized = state().document!.layers.find(({ id }) => id === 'art')!;
    expect(layerContentPosition(resized)).toEqual({ x: 100, y: 40 });
    expect(layerContentSize(resized)).toEqual({ w: 100, h: 50 });

    await run('turnLayer', 'turn-layer', { degrees: 45 });
    await run('turnLayer', 'turn-layer', { degrees: -15 });
    const turned = state().document!.layers.find(({ id }) => id === 'art')!;
    expect(turned.rotation).toBeCloseTo(-15 * Math.PI / 180, 6);
  });

  it('changes only the chosen layer opacity when multiple layers are selected', async () => {
    useEditorStore.setState({ selectedLayerIds: ['art', 'photo'], activeLayerId: 'art' });
    const receipt = await run('setOpacity', 'set-opacity', { percent: 40 });
    expect(receipt).toMatchObject({ status: 'applied', sideEffect: 'document' });
    expect(state().document!.layers.find(({ id }) => id === 'art')!.opacity).toBeCloseTo(0.4, 6);
    expect(state().document!.layers.find(({ id }) => id === 'photo')!.opacity).toBe(1);
  });

  it('refuses locked layers and locked groups for place and turn with actionable instructions', async () => {
    state().setLayerLocked('art', true, false);
    const before = state().document;
    expect(await run('placeLayer', 'place-layer', { x: 10, y: 20, width: 0 })).toMatchObject({
      status: 'no-op',
      reason: expect.stringContaining('Unlock Layer'),
    });
    expect(await run('turnLayer', 'turn-layer', { degrees: 15 })).toMatchObject({
      status: 'no-op',
      reason: expect.stringContaining('Unlock Layer'),
    });
    expect(state().document).toBe(before);

    state().setDocument(createDocument({
      ...size,
      name: 'Photo',
      activeLayerId: 'child',
      layers: [
        createRasterLayer({ ...size, id: 'photo', name: 'Photo' }),
        { ...createGroupLayer({ ...size, name: 'Locked Set' }), id: 'grp', locked: true },
        createRasterLayer({ width: 200, height: 100, id: 'child', name: 'Child', parentId: 'grp' }),
      ],
    }));
    const lockedGroupDoc = state().document;
    expect(await run('placeLayer', 'place-layer', { x: 10, y: 20, width: 0 })).toMatchObject({
      status: 'no-op',
      reason: expect.stringMatching(/Select the locked parent group.*Unlock Layer/),
    });
    expect(await run('turnLayer', 'turn-layer', { degrees: 15 })).toMatchObject({
      status: 'no-op',
      reason: expect.stringMatching(/Select the locked parent group.*Unlock Layer/),
    });
    expect(state().document).toBe(lockedGroupDoc);
  });

  it('places a rotated text layer with Place layer undo label and refuses a repeat with the same values', async () => {
    state().setDocument(createDocument({
      ...size,
      name: 'Photo',
      activeLayerId: 'title',
      layers: [
        createRasterLayer({ ...size, id: 'photo', name: 'Photo' }),
        {
          ...createRasterLayer({ id: 'title', name: 'Title', width: 520, height: 100 }),
          text: { ...createTextContent(520, 100), content: 'ALPINE LAKE', fontSize: 86.4 },
          rotation: -12 * Math.PI / 180,
        },
      ],
    }));
    expect(await run('placeLayer', 'place-layer', { x: 200, y: 150, width: 400 })).toMatchObject({
      status: 'applied',
      sideEffect: 'document',
    });
    expect(state().history.undoStack).toHaveLength(1);
    expect(state().history.undoStack[0]!.label).toBe('Place layer');
    const afterFirst = state().document;
    expect(await run('placeLayer', 'place-layer', { x: 200, y: 150, width: 400 })).toMatchObject({
      status: 'no-op',
    });
    expect(state().document).toBe(afterFirst);
    expect(state().history.undoStack).toHaveLength(1);
  });

  it('refuses pass-through on non-group layers, blend mode on adjustment layers, and out-of-range values', async () => {
    const before = state().document;
    expect(await run('setBlendMode', 'set-blend-mode', { mode: 'pass-through' })).toMatchObject({ status: 'no-op' });
    state().setActiveLayer('adj');
    expect(await run('setBlendMode', 'set-blend-mode', { mode: 'multiply' })).toMatchObject({ status: 'no-op' });
    expect(state().document?.revision).toBe(before?.revision);

    expect(read('set-opacity', { percent: -1 })).toEqual({ ok: false, code: 'params-out-of-bounds' });
    expect(read('set-opacity', { percent: 101 })).toEqual({ ok: false, code: 'params-out-of-bounds' });
    expect(read('set-blend-mode', { mode: 'not-a-mode' })).toEqual({ ok: false, code: 'params-invalid' });
    expect(read('place-layer', { x: 0, y: 0, width: -5 })).toEqual({ ok: false, code: 'params-out-of-bounds' });
    expect(read('turn-layer', { degrees: 181 })).toEqual({ ok: false, code: 'params-out-of-bounds' });
    expect(read('turn-layer', { degrees: -181 })).toEqual({ ok: false, code: 'params-out-of-bounds' });
  });
});
