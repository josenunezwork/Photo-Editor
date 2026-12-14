// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { AskAreaComposerBar } from './AskAreaComposerBar';
import { ASK_AREA_COPY } from './askAreaCopy';
import { checkAskAreaPointMask, setAskAreaPickWarning } from './askAreaSegmentation';
import { clearAskMarkedArea, resetAskAreaState, resetMarkedAskAreaMemory, setAskMarkedArea } from './askAreaState';

beforeEach(() => {
  resetAskAreaState();
  resetMarkedAskAreaMemory();
  setAskAreaPickWarning(null);
  act(() => useEditorStore.getState().setDocument(null));
});
afterEach(() => {
  cleanup();
  resetAskAreaState();
  setAskAreaPickWarning(null);
  act(() => useEditorStore.getState().setDocument(null));
});

describe('Point pick warnings on the composer, before Send', () => {
  it('says the pick took the background while that mark is the area, and goes quiet once it is cleared', () => {
    const doc = createBlankDocument(16, 8, 'Product');
    act(() => useEditorStore.getState().setDocument(doc));
    const mask = new Float32Array(16 * 8).fill(1, 0, 64);
    act(() => setAskMarkedArea({ documentId: doc.id, revision: doc.revision, width: 16, height: 8 }, mask));
    act(() => setAskAreaPickWarning('background', mask));
    render(<AskAreaComposerBar />);
    expect(screen.getByText(ASK_AREA_COPY.pickBackground).getAttribute('role')).toBe('status');
    expect(ASK_AREA_COPY.pickBackground).toBe('That picked up the background. Click the object again or use Brush.');
    act(() => clearAskMarkedArea(doc));
    expect(screen.queryByText(ASK_AREA_COPY.pickBackground)).toBeNull();
  });

  it('says no clear subject was found when nothing was marked', () => {
    const doc = createBlankDocument(16, 8, 'Product');
    act(() => useEditorStore.getState().setDocument(doc));
    act(() => setAskAreaPickWarning('unclear'));
    render(<AskAreaComposerBar />);
    expect(screen.getByText(ASK_AREA_COPY.pickUnclear)).toBeTruthy();
    expect(ASK_AREA_COPY.pickUnclear).toBe('I couldn’t find a clear subject. Click it again or use Brush.');
    expect(document.querySelector('[data-ask-area-chip]')).toBeNull();
    act(() => setAskAreaPickWarning(null));
    expect(screen.queryByText(ASK_AREA_COPY.pickUnclear)).toBeNull();
  });
});

describe('checkAskAreaPointMask', () => {
  it('returns no mark for a mask that is a piece of a textured background', async () => {
    const w = 120, h = 90;
    let s = 11;
    const data = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      s = (s * 1664525 + 1013904223) >>> 0;
      const t = (s / 2 ** 32) * 28 - 14;
      data[i * 4] = 30 + t; data[i * 4 + 1] = 62 + t; data[i * 4 + 2] = 72 + t; data[i * 4 + 3] = 255;
    }
    // The document is twice the pixels' size; the mask is a disc of linen around the click.
    const docW = 240, docH = 180;
    const mask = new Float32Array(docW * docH);
    for (let y = 0; y < docH; y++) for (let x = 0; x < docW; x++) if ((x - 120) ** 2 + (y - 90) ** 2 <= 40 ** 2) mask[y * docW + x] = 1;
    const out = await checkAskAreaPointMask(mask, docW, docH, { width: w, height: h, data }, { x: 120, y: 90 });
    expect(out.mask).toBeNull();
  });
});
