import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createFullSelection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { noteOnePictureKept } from '@/ui/automation/agentRun/creative/partner/host/onePictureOffer';
import {
  askAreaClearedBySize,
  rebindAskMarkedAreaAfterKeep,
  rebindAskMarkedAreaAfterUndo,
  resetAskAreaState,
  resolveActiveAskArea,
  setAskMarkedArea,
} from './askAreaState';

const photo = (revision: number, width = 16, height = 8, id = 'photo') => ({ id, revision, width, height, selection: null });
const marked = () => {
  const mask = new Float32Array(16 * 8);
  mask.fill(1, 0, 40);
  return mask;
};
const mark = (mask = marked()) => {
  setAskMarkedArea({ documentId: 'photo', revision: 4, width: 16, height: 8 }, mask);
  return mask;
};

beforeEach(() => resetAskAreaState());
afterEach(() => resetAskAreaState());

describe('Keep that changes the photo size (rebindAskMarkedAreaAfterKeep)', () => {
  it('keeps the record so the cleared-by-size notice can show, and draws or sends nothing from it', () => {
    mark();
    rebindAskMarkedAreaAfterKeep(photo(4), photo(5, 12, 8));
    expect(askAreaClearedBySize(photo(5, 12, 8))).toBe(true);
    const area = resolveActiveAskArea(photo(5, 12, 8));
    expect(area.hasArea).toBe(false);
    expect(area.featheredMask).toBeNull();
    expect(area.source).toBeNull();
  });

  it('never resurrects when a later edit returns the photo to the old size', () => {
    mark();
    rebindAskMarkedAreaAfterKeep(photo(4), photo(5, 12, 8));
    const back = resolveActiveAskArea(photo(6));
    expect(back.hasArea).toBe(false);
    expect(back.featheredMask).toBeNull();
    expect(askAreaClearedBySize(photo(6))).toBe(false);
  });

  it('comes back on Undo of the Keep only while it is the very mask the Keep used', () => {
    const mask = mark();
    rebindAskMarkedAreaAfterKeep(photo(4), photo(5, 12, 8));
    expect(rebindAskMarkedAreaAfterUndo(marked(), photo(4))).toBe(false);
    expect(rebindAskMarkedAreaAfterUndo(mask, photo(4))).toBe(true);
    expect(resolveActiveAskArea(photo(4)).featheredMask).toBe(mask);
    expect(askAreaClearedBySize(photo(4))).toBe(false);
  });
});

describe('a mark that a kept picture used up (takeAskMarkedArea)', () => {
  it.each(['ask', 'selection'] as const)('comes back with the Undo of that Keep and goes again with its Redo, for a mark from %s', source => {
    const editor = useEditorStore.getState(), mask = marked();
    const drawn = createDocument({ id: 'photo', name: 'Photo', width: 16, height: 8, layers: [createRasterLayer({ id: 'base', name: 'Background', width: 16, height: 8 })], activeLayerId: 'base' });
    editor.setDocument(source === 'ask' ? drawn : { ...drawn, selection: { id: 'marked', width: 16, height: 8, data: mask, feather: 0, bounds: { x: 0, y: 0, w: 16, h: 3 } } });
    if (source === 'ask') mark(mask);
    const area = () => resolveActiveAskArea(useEditorStore.getState().document);
    const before = area().featheredMask;
    expect([area().source, before === null]).toEqual([source, false]);

    editor.addAdjustmentLayer('levels');
    noteOnePictureKept('photo', { words: 'take this away', pointed: true }, useEditorStore.getState().document!.activeLayerId!);
    expect(area().hasArea).toBe(false);
    editor.undo();
    expect([area().source, area().featheredMask === before]).toEqual([source, true]);
    editor.redo();
    expect(area().hasArea).toBe(false);

    const since = mark();
    editor.undo();
    expect(area().featheredMask).toBe(since);
  });

  it('treats createFullSelection as covering the whole photo (not a partial mark), including mismatched sizes', () => {
    expect(resolveActiveAskArea({ ...photo(1, 16, 8), selection: createFullSelection(16, 8) }).hasArea).toBe(false);
    expect(resolveActiveAskArea({ ...photo(1, 16, 8), selection: createFullSelection(12, 8) }).hasArea).toBe(false);
  });
});
