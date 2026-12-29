// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer, createTextContent, type Layer } from '@/model/Layer';
import { TOOL_IDS, type ToolId } from '@/model/toolRegistry';

import { moveTargetOffsets } from './gestureGeometry';
import { activeUnlockedRasterLayer, moveRefusedByLock, toolPressBlock, type ToolPressBlockInput } from './toolPressBlock';
import { isProtectedLayerRasterMutationTool } from './useCanvasInteraction';
import { useDrawableTarget } from './useDrawableTarget';

function docWith(layer: Layer, extra: Layer[] = []) {
  return createDocument({ name: 'press', width: 32, height: 32, layers: [...extra, layer], activeLayerId: layer.id });
}

function input(layer: Layer, overrides: Partial<ToolPressBlockInput> = {}, extra: Layer[] = []): ToolPressBlockInput {
  return { activeTool: 'brush', document: docWith(layer, extra), activeEditTarget: null, quickMaskActive: false, settingSource: false, ...overrides };
}

const raster = (options: Partial<Parameters<typeof createRasterLayer>[0]> = {}) =>
  createRasterLayer({ id: 'paint', name: 'Paint', width: 32, height: 32, ...options });

describe('toolPressBlock', () => {
  it('covers exactly the tools the press handler protects', () => {
    // A tool here that the press does not refuse would show "not allowed" over a working tool.
    // Move and Transform refuse a locked layer in their own press branches, outside that set.
    const covered = (tool: ToolId) => toolPressBlock(input(raster({ locked: true }), { activeTool: tool })) !== null;
    for (const tool of TOOL_IDS) {
      if (tool === 'move' || tool === 'transform') continue;
      expect(covered(tool), tool).toBe(isProtectedLayerRasterMutationTool(tool));
    }
  });

  it('leaves an ordinary unlocked visible pixel layer alone', () => {
    for (const tool of ['brush', 'eraser', 'clone', 'heal', 'smudge', 'liquify', 'gradient', 'bucket'] as const) {
      expect(toolPressBlock(input(raster(), { activeTool: tool })), tool).toBeNull();
    }
  });

  it('names a hidden layer, including one hidden by its group', () => {
    expect(toolPressBlock(input(raster({ visible: false })))?.kind).toBe('hidden');
    const group = createGroupLayer({ id: 'g', name: 'G', width: 32, height: 32, visible: false });
    expect(toolPressBlock(input(raster({ parentId: 'g' }), {}, [group]))?.kind).toBe('hidden');
  });

  it('names locked, non-pixel and live-content layers', () => {
    expect(toolPressBlock(input(raster({ locked: true })))?.kind).toBe('locked');
    const group = createGroupLayer({ id: 'g', name: 'G', width: 32, height: 32 });
    expect(toolPressBlock({ ...input(raster()), document: docWith(group) })?.kind).toBe('not-pixels');
    const text = { ...raster(), text: createTextContent(20, 10) };
    expect(toolPressBlock(input(text))).toMatchObject({ kind: 'text', reason: expect.stringMatching(/Text layers/) });
    expect(toolPressBlock(input({ ...raster(), vector: {} as Layer['vector'] }))?.kind).toBe('shape');
    // Ask, waiting for what should go, takes the photo's layer by itself; a spot it marks for healing does not.
    expect(toolPressBlock(input(text, { activeTool: 'heal', spotPointArmed: true, askTakesStroke: true }))).toBeNull();
    expect(toolPressBlock(input(text, { activeTool: 'heal', spotPointArmed: true }))?.kind).toBe('text');
    expect(toolPressBlock(input({ ...raster(), smartObject: {} as Layer['smartObject'] }))?.kind).toBe('smart-object');
  });

  it('names a mask target for the tools that only stroke layer pixels, and lets the rest through', () => {
    const masked = raster({ hasMask: true });
    const mask = { layerId: 'paint', kind: 'mask' } as ToolPressBlockInput['activeEditTarget'];
    for (const activeTool of ['clone', 'dodgeBurn', 'sponge', 'blurSharpen', 'smudge', 'liquify', 'heal'] as const) {
      expect(toolPressBlock(input(masked, { activeTool, activeEditTarget: mask }))?.kind, activeTool).toBe('mask');
      // The same tools on the layer's pixels are fine.
      expect(toolPressBlock(input(masked, { activeTool })), activeTool).toBeNull();
    }
    for (const activeTool of ['brush', 'pencil', 'eraser', 'gradient', 'bucket'] as const) {
      expect(toolPressBlock(input(masked, { activeTool, activeEditTarget: mask })), activeTool).toBeNull();
    }
    // A Clone or Healing press that sets the source, or a Healing press that marks Ask's spot, never paints the mask.
    expect(toolPressBlock(input(masked, { activeTool: 'clone', activeEditTarget: mask, settingSource: true }))).toBeNull();
    expect(toolPressBlock(input(masked, { activeTool: 'heal', activeEditTarget: mask, settingSource: true }))).toBeNull();
    expect(toolPressBlock(input(masked, { activeTool: 'heal', activeEditTarget: mask, spotPointArmed: true }))).toBeNull();
    // Hidden still outranks the mask refusal, as it does in the press handler.
    expect(toolPressBlock(input({ ...masked, visible: false }, { activeTool: 'smudge', activeEditTarget: mask }))?.kind).toBe('hidden');
  });

  it('lets a mask target through on a live-content or group layer, but not a hidden one', () => {
    const text = { ...raster({ hasMask: true }), text: createTextContent(20, 10) };
    const mask = { layerId: 'paint', kind: 'mask' } as ToolPressBlockInput['activeEditTarget'];
    expect(toolPressBlock(input(text, { activeEditTarget: mask }))).toBeNull();
    expect(toolPressBlock(input({ ...text, visible: false }, { activeEditTarget: mask }))?.kind).toBe('hidden');
  });

  it('follows quick mask: the three paint tools route to the mask, the rest pause', () => {
    const locked = raster({ locked: true });
    expect(toolPressBlock(input(locked, { quickMaskActive: true }))).toBeNull();
    expect(toolPressBlock(input(locked, { quickMaskActive: true, activeTool: 'eraser' }))).toBeNull();
    expect(toolPressBlock(input(raster(), { quickMaskActive: true, activeTool: 'clone' }))?.kind).toBe('quick-mask');
  });

  it('allows a Clone or Heal source press where the source can still be set', () => {
    for (const activeTool of ['clone', 'heal'] as const) {
      expect(toolPressBlock(input(raster({ visible: false }), { activeTool, settingSource: true }))).toBeNull();
      expect(toolPressBlock(input(raster({ locked: true }), { activeTool, settingSource: true }))).toBeNull();
      // The press still refuses live content before it reads the source.
      expect(toolPressBlock(input({ ...raster(), text: createTextContent(20, 10) }, { activeTool, settingSource: true }))?.kind).toBe('text');
    }
    // Alt does not set a source for the brush.
    expect(toolPressBlock(input(raster({ locked: true }), { settingSource: true }))?.kind).toBe('locked');
  });

  it('allows Alt-sampling through raster-mutation blocks on paint and fill tools when Sample Merged is enabled', () => {
    const group = createGroupLayer({ id: 'g', name: 'G', width: 32, height: 32 });
    const text = { ...raster(), text: createTextContent(20, 10) };
    const shape = { ...raster(), vector: {} as Layer['vector'] };
    for (const activeTool of ['brush', 'pencil', 'bucket', 'gradient'] as const) {
      expect(toolPressBlock(input(raster({ visible: false }), { activeTool, altKey: true, settingSource: true, pickerSampleMerged: true })), activeTool).toBeNull();
      expect(toolPressBlock(input(raster({ locked: true }), { activeTool, altKey: true, settingSource: true, pickerSampleMerged: true })), activeTool).toBeNull();
      expect(toolPressBlock(input(text, { activeTool, altKey: true, settingSource: true, pickerSampleMerged: true })), activeTool).toBeNull();
      expect(toolPressBlock(input(shape, { activeTool, altKey: true, settingSource: true, pickerSampleMerged: true })), activeTool).toBeNull();
      expect(toolPressBlock({ ...input(raster(), { activeTool, altKey: true, settingSource: true, pickerSampleMerged: true }), document: docWith(group) }), activeTool).toBeNull();
      // Without Sample Merged, the raster-mutation block still applies.
      expect(toolPressBlock(input(raster({ locked: true }), { activeTool, altKey: true, settingSource: true, pickerSampleMerged: false }))?.kind, activeTool).toBe('locked');
      // Clone's armed Set source toggle alone (altKey: false) never bypasses Brush/Fill blocks.
      expect(toolPressBlock(input(raster({ locked: true }), { activeTool, altKey: false, settingSource: true, pickerSampleMerged: true }))?.kind, activeTool).toBe('locked');
    }
    // Quick Mask still pauses Bucket and Gradient even with Alt held.
    expect(toolPressBlock(input(raster(), { activeTool: 'bucket', quickMaskActive: true, altKey: true, settingSource: true, pickerSampleMerged: true }))?.kind).toBe('quick-mask');
    expect(toolPressBlock(input(raster(), { activeTool: 'gradient', quickMaskActive: true, altKey: true, settingSource: true, pickerSampleMerged: true }))?.kind).toBe('quick-mask');
  });

  it('names a locked layer for Move only when the press is certain to target it', () => {
    const locked = raster({ locked: true });
    expect(toolPressBlock(input(locked, { activeTool: 'move', moveAutoSelect: 'off' }))?.kind).toBe('move-locked');
    // Auto-select picks an unlocked layer under the pointer instead.
    expect(toolPressBlock(input(locked, { activeTool: 'move', moveAutoSelect: 'layer' }))).toBeNull();
    expect(toolPressBlock(input(locked, { activeTool: 'move', moveAutoSelect: 'group' }))).toBeNull();
    expect(toolPressBlock(input(locked, { activeTool: 'move' }))).toBeNull();
    // A mask target always moves the active layer.
    const mask = { layerId: 'paint', kind: 'mask' } as ToolPressBlockInput['activeEditTarget'];
    expect(toolPressBlock(input(raster({ locked: true, hasMask: true }), { activeTool: 'move', moveAutoSelect: 'layer', activeEditTarget: mask }))?.kind).toBe('move-locked');
    // An unlocked layer moves.
    expect(toolPressBlock(input(raster(), { activeTool: 'move', moveAutoSelect: 'off' }))).toBeNull();
    // A guide on screen still drags under a Move press.
    const guided = { ...docWith(locked), guides: [{ id: 'g1', orientation: 'vertical' as const, position: 4 }] };
    expect(toolPressBlock({ ...input(locked, { activeTool: 'move', moveAutoSelect: 'off', guidesShown: true }), document: guided })).toBeNull();
    expect(toolPressBlock({ ...input(locked, { activeTool: 'move', moveAutoSelect: 'off', guidesShown: false }), document: guided })?.kind).toBe('move-locked');
  });

  it('names a locked or non-pixel layer for Transform', () => {
    expect(toolPressBlock(input(raster({ locked: true }), { activeTool: 'transform' }))?.kind).toBe('transform-locked');
    const group = createGroupLayer({ id: 'g', name: 'G', width: 32, height: 32 });
    expect(toolPressBlock({ ...input(raster(), { activeTool: 'transform' }), document: docWith(group) })?.kind).toBe('transform-set-empty');
    const inside = (more: Parameters<typeof raster>[0]) => ({ ...docWith(group), layers: [{ ...raster(more), parentId: 'g' }, group] });
    expect(toolPressBlock({ ...input(raster(), { activeTool: 'transform' }), document: inside({}) })).toBeNull();
    expect(toolPressBlock({ ...input(raster(), { activeTool: 'transform' }), document: inside({ locked: true }) })?.kind).toBe('transform-set-fixed');
    expect(toolPressBlock(input(raster(), { activeTool: 'transform' }))).toBeNull();
  });

  it('names a missing Clone source, and steps aside for the press that sets one', () => {
    const block = toolPressBlock(input(raster(), { activeTool: 'clone', cloneSourceSet: false }));
    expect(block?.kind).toBe('clone-source');
    expect(block?.reason).toMatch(/^Set a source first: .+-click or Set source$/);
    expect(toolPressBlock(input(raster(), { activeTool: 'clone', cloneSourceSet: false, settingSource: true }))).toBeNull();
    expect(toolPressBlock(input(raster(), { activeTool: 'clone', cloneSourceSet: true }))).toBeNull();
    // Unknown source state never blocks.
    expect(toolPressBlock(input(raster(), { activeTool: 'clone' }))).toBeNull();
    // Healing samples automatically by default; it is not blocked here.
    expect(toolPressBlock(input(raster(), { activeTool: 'heal', cloneSourceSet: false }))).toBeNull();
    // Sampled healing needs one, except when the press marks Ask's spot or sets the source.
    const sampled = { activeTool: 'heal', healSampled: true, cloneSourceSet: false } as const;
    expect(toolPressBlock(input(raster(), sampled))?.kind).toBe('clone-source');
    expect(toolPressBlock(input(raster(), { ...sampled, spotPointArmed: true }))).toBeNull();
    expect(toolPressBlock(input(raster(), { ...sampled, settingSource: true }))).toBeNull();
    expect(toolPressBlock(input(raster(), { ...sampled, cloneSourceSet: true }))).toBeNull();
  });

  it('says nothing without a document or an active layer', () => {
    expect(toolPressBlock({ ...input(raster()), document: null })).toBeNull();
    expect(toolPressBlock({ ...input(raster()), document: createDocument({ name: 'e', width: 4, height: 4 }) })).toBeNull();
  });
});

describe('a locked group protects every layer inside it', () => {
  const lockedGroup = createGroupLayer({ id: 'g', name: 'G', width: 32, height: 32, locked: true });
  const outer = createGroupLayer({ id: 'outer', name: 'Outer', width: 32, height: 32, locked: true });
  const inner = createGroupLayer({ id: 'g', name: 'G', width: 32, height: 32, parentId: 'outer' });
  const child = raster({ parentId: 'g' });

  it('refuses paint, fill and erase on a child, as on a locked layer', () => {
    for (const activeTool of ['brush', 'eraser', 'bucket', 'gradient', 'clone', 'heal', 'smudge', 'dodgeBurn'] as const) {
      expect(toolPressBlock(input(child, { activeTool }, [lockedGroup]))?.kind, activeTool).toBe('locked');
    }
    // A group locked two levels up protects as well.
    expect(toolPressBlock(input(child, {}, [outer, inner]))?.kind).toBe('locked');
  });

  it('still lets Alt+click set a Clone or Healing source on a child', () => {
    for (const activeTool of ['clone', 'heal'] as const) {
      expect(toolPressBlock(input(child, { activeTool, settingSource: true }, [lockedGroup])), activeTool).toBeNull();
    }
  });

  it('shows the Move refusal on a child of a locked group and on a group holding a locked layer', () => {
    expect(toolPressBlock(input(child, { activeTool: 'move', moveAutoSelect: 'off' }, [lockedGroup]))?.kind).toBe('move-locked');
    const group = createGroupLayer({ id: 'g', name: 'G', width: 32, height: 32 });
    const lockedChild = raster({ id: 'kid', parentId: 'g', locked: true });
    const document = createDocument({ name: 'press', width: 32, height: 32, layers: [group, lockedChild], activeLayerId: 'g' });
    expect(toolPressBlock({ ...input(group, { activeTool: 'move', moveAutoSelect: 'off' }), document })?.kind).toBe('move-locked');
    // An unlocked group of unlocked layers moves.
    const free = createDocument({ name: 'press', width: 32, height: 32, layers: [group, raster({ parentId: 'g' })], activeLayerId: 'g' });
    expect(toolPressBlock({ ...input(group, { activeTool: 'move', moveAutoSelect: 'off' }), document: free })).toBeNull();
  });

  it('gives the brushes no drawable on a child of a locked group', () => {
    const drawable = (document: ReturnType<typeof docWith>) =>
      renderHook(() => useDrawableTarget({ document, activeEditTarget: null })).result.current();
    expect(drawable(docWith(child, [lockedGroup]))).toBeNull();
    expect(drawable(docWith(child, [outer, inner]))).toBeNull();
    expect(drawable(docWith(child, [createGroupLayer({ id: 'g', name: 'G', width: 32, height: 32 })]))?.layer.id).toBe('paint');
  });
});

describe('one lock rule for Transform, canvas commands and Move refusals', () => {
  const lockedGroup = createGroupLayer({ id: 'g', name: 'G', width: 32, height: 32, locked: true });
  const freeGroup = createGroupLayer({ id: 'g', name: 'G', width: 32, height: 32 });
  const child = raster({ parentId: 'g' });

  it('gives Transform, Cut and Fill no target on a child of a locked group', () => {
    expect(activeUnlockedRasterLayer(docWith(child, [lockedGroup]))).toBeNull();
    expect(activeUnlockedRasterLayer(docWith(raster({ locked: true })))).toBeNull();
    expect(activeUnlockedRasterLayer(docWith(child, [freeGroup]))?.id).toBe('paint');
    expect(activeUnlockedRasterLayer(docWith(freeGroup))).toBeNull();
    expect(activeUnlockedRasterLayer(null)).toBeNull();
  });

  it('shows the Transform refusal on a child of a locked group', () => {
    expect(toolPressBlock(input(child, { activeTool: 'transform' }, [lockedGroup]))?.kind).toBe('transform-locked');
    expect(toolPressBlock(input(child, { activeTool: 'transform' }, [freeGroup]))).toBeNull();
  });

  it('refuses a move exactly when the gesture would carry nothing because of a lock', () => {
    const lockedKid = raster({ id: 'kid', parentId: 'g', locked: true });
    const holding = createDocument({ name: 'm', width: 32, height: 32, layers: [freeGroup, lockedKid], activeLayerId: 'g' });
    const cases: Array<[ReturnType<typeof docWith>, Layer, string | undefined, readonly string[] | undefined]> = [
      [docWith(child, [lockedGroup]), child, undefined, undefined],
      [docWith(child, [freeGroup]), child, undefined, undefined],
      [holding, freeGroup, undefined, undefined],
      // An unlinked mask moves alone, so a locked layer inside the group does not stop it.
      [{ ...holding, layers: [{ ...freeGroup, hasMask: true, maskLinked: false }, lockedKid] }, { ...freeGroup, hasMask: true, maskLinked: false }, 'g', undefined],
    ];
    for (const [document, target, maskId, selection] of cases) {
      const carriesNothing = Object.keys(moveTargetOffsets(document, target, maskId, selection)).length === 0;
      expect(moveRefusedByLock(document, target, maskId, selection), target.id + String(maskId)).toBe(carriesNothing);
    }
  });

  it('checks every selected layer, not just the active one', () => {
    const other = raster({ id: 'other', locked: true });
    const document = createDocument({ name: 'm', width: 32, height: 32, layers: [other, raster()], activeLayerId: 'paint' });
    const selected = ['paint', 'other'];
    expect(moveRefusedByLock(document, raster(), undefined, selected)).toBe(true);
    expect(moveRefusedByLock(document, raster(), undefined, ['paint'])).toBe(false);
    const press = (selectedLayerIds: readonly string[]) => toolPressBlock({
      activeTool: 'move', document, activeEditTarget: null, quickMaskActive: false, settingSource: false, moveAutoSelect: 'off', selectedLayerIds,
    });
    expect(press(selected)?.kind).toBe('move-locked');
    expect(press(['paint'])).toBeNull();
  });
});
