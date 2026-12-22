import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { findLayerById } from '@/model/Layer';

import { useEditorStore } from './editorStore';

const store = () => useEditorStore.getState();
const layerId = () => store().activeLayerId!;
const layer = () => findLayerById(store().document?.layers, layerId())!;
/** [undo steps, redo steps] */
const cursor = () => [store().history.undoStack.length, store().history.redoStack.length];

function settleDrafts(): void {
  const { opacityDraft, effectDraft } = store();
  if (opacityDraft) store().cancelLayerOpacityChange(opacityDraft.token);
  if (effectDraft) store().cancelEffectParamChange(effectDraft.token);
}

/** Three renames with the cursor after the second: "Three" is in Redo. */
beforeEach(() => {
  store().setDocument(createBlankDocument(4, 4, 'Jump with a draft'));
  for (const name of ['One', 'Two', 'Three']) store().setLayerName(layerId(), name);
  store().undo();
});
afterEach(() => {
  settleDrafts();
  store().setDocument(null);
});

function opacityDraft(...values: number[]) {
  const begun = store().beginLayerOpacityChange(layerId());
  if (begun.status !== 'started') throw new Error('Expected an opacity draft.');
  for (const value of values) store().previewLayerOpacity(begun.token, value);
  return begun.token;
}

describe('History jumps and Redo', () => {
  it('holds a backward jump while an opacity draft would clear Redo, and changes nothing', () => {
    const token = opacityDraft(0.4);
    const before = store();
    expect(store().jumpToHistory(-1)).toBe('ran');
    expect(store().history).toBe(before.history);
    expect(store().document).toBe(before.document);
    expect(store().opacityDraft).toBe(before.opacityDraft);

    expect(store().cancelLayerOpacityChange(token).status).toBe('cancelled');
    store().jumpToHistory(-1);
    expect(cursor()).toEqual([0, 3]);
    store().jumpToHistory(2);
    expect(cursor()).toEqual([3, 0]);
    expect(layer().name).toBe('Three');
    expect(layer().opacity).toBe(1);
  });

  it('holds a backward jump while an adjustment draft would clear Redo, and changes nothing', () => {
    store().addEffectToActiveLayer('brightness-contrast');
    store().setLayerName(layerId(), 'Four');
    store().undo();
    const node = layer().effects[0]!;
    const begun = store().beginEffectParamChange(layerId(), node.id);
    if (begun.status !== 'started') throw new Error('Expected an adjustment draft.');
    expect(store().previewEffectParam(begun.token, 'brightness', 0.45).status).toBe('previewed');
    const before = store();
    store().jumpToHistory(-1);
    expect(store().history).toBe(before.history);
    expect(store().document).toBe(before.document);
    expect(store().effectDraft).toBe(before.effectDraft);
  });

  it.each([
    ['never moved', []],
    ['moved back to where it started', [0.4, 1]],
  ])('jumps and keeps Redo when the opacity draft %s', (_name, values) => {
    opacityDraft(...values);
    store().jumpToHistory(-1);
    expect(cursor()).toEqual([0, 3]);
    expect(store().opacityDraft).toBeNull();
  });

  it('still saves the draft as a step and jumps when there is no Redo to lose', () => {
    store().redo();
    opacityDraft(0.4);
    store().jumpToHistory(0);
    expect(cursor()).toEqual([1, 3]);
    store().jumpToHistory(3);
    expect(cursor()).toEqual([4, 0]);
    expect(layer().opacity).toBe(0.4);
  });

  it('still lets one Undo save an opacity draft as a new step, which clears Redo', () => {
    opacityDraft(0.4);
    store().undo();
    expect(cursor()).toEqual([2, 1]);
    expect(store().history.redoStack[0]!.label).toBe('Change layer opacity');
  });

  it('jumps back then forward with no draft, keeping every step', () => {
    const steps = [...store().history.undoStack, ...[...store().history.redoStack].reverse()];
    store().jumpToHistory(-1);
    expect(cursor()).toEqual([0, 3]);
    store().jumpToHistory(2);
    expect(cursor()).toEqual([3, 0]);
    expect(store().history.undoStack).toEqual(steps);
    expect(layer().name).toBe('Three');
  });

  it('still clears Redo for a new edit made after a jump', () => {
    store().jumpToHistory(0);
    expect(cursor()).toEqual([1, 2]);
    store().setLayerName(layerId(), 'Branch');
    expect(cursor()).toEqual([2, 0]);
  });
});
