// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  askAreaClearedBySize,
  beginAskAreaPendingRequest,
  getAskAreaRawState,
  rebindAskMarkedAreaAfterKeep,
  rebindAskMarkedAreaAfterUndo,
  resetAskAreaState,
  resolveActiveAskArea,
  setAskAreaToolMode,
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

  it('changes of height alone count as a size change', () => {
    mark();
    rebindAskMarkedAreaAfterKeep(photo(4), photo(5, 16, 6));
    expect(askAreaClearedBySize(photo(5, 16, 6))).toBe(true);
    expect(resolveActiveAskArea(photo(5, 16, 6)).hasArea).toBe(false);
  });

  it('resets the armed tool, pending stroke and finding', () => {
    mark();
    beginAskAreaPendingRequest({ key: 'k', text: 'darker here', prompt: 'Drag', mode: 'brush' });
    expect(getAskAreaRawState().toolMode).toBe('brush');
    rebindAskMarkedAreaAfterKeep(photo(4), photo(5, 12, 8));
    expect(getAskAreaRawState()).toMatchObject({ toolMode: 'idle', finding: false, pendingRequest: null });
  });

  it('rebinds a same-size Keep as before, with no notice', () => {
    const mask = mark();
    rebindAskMarkedAreaAfterKeep(photo(4), photo(5));
    expect(resolveActiveAskArea(photo(5)).featheredMask).toBe(mask);
    expect(askAreaClearedBySize(photo(5))).toBe(false);
  });

  it.each([
    ['another document', photo(4, 16, 8, 'other'), photo(5, 12, 8, 'other')],
    ['a stale revision', photo(3), photo(5, 12, 8)],
    ['a kept photo that is another document', photo(4), photo(5, 12, 8, 'other')],
    ['a null kept document', photo(4), null],
    ['a null before document', null, photo(5, 12, 8)],
  ])('clears with no notice for %s', (_name, before, kept) => {
    mark();
    rebindAskMarkedAreaAfterKeep(before, kept);
    expect(getAskAreaRawState().entry).toBeNull();
    expect(askAreaClearedBySize(photo(5, 12, 8))).toBe(false);
    expect(resolveActiveAskArea(photo(5, 12, 8)).hasArea).toBe(false);
  });

  it('clears with no notice when nothing was marked', () => {
    rebindAskMarkedAreaAfterKeep(photo(4), photo(5, 12, 8));
    expect(getAskAreaRawState().entry).toBeNull();
    expect(askAreaClearedBySize(photo(5, 12, 8))).toBe(false);
  });

  it('ends the notice when a new area is marked on the new size', () => {
    mark();
    rebindAskMarkedAreaAfterKeep(photo(4), photo(5, 12, 8));
    const fresh = new Float32Array(12 * 8);
    fresh.fill(1, 0, 30);
    setAskMarkedArea({ documentId: 'photo', revision: 5, width: 12, height: 8 }, fresh);
    expect(askAreaClearedBySize(photo(5, 12, 8))).toBe(false);
    expect(resolveActiveAskArea(photo(5, 12, 8)).featheredMask).toBe(fresh);
  });

  it('ends the notice on another document and on clearing', () => {
    mark();
    rebindAskMarkedAreaAfterKeep(photo(4), photo(5, 12, 8));
    expect(askAreaClearedBySize(photo(1, 12, 8, 'other'))).toBe(false);
    resetAskAreaState();
    expect(askAreaClearedBySize(photo(5, 12, 8))).toBe(false);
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

  it('keeps tools idle after setAskAreaToolMode is untouched', () => {
    mark();
    rebindAskMarkedAreaAfterKeep(photo(4), photo(5, 12, 8));
    setAskAreaToolMode('brush');
    expect(resolveActiveAskArea(photo(5, 12, 8)).hasArea).toBe(false);
  });
});
