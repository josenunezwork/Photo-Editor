// @vitest-environment jsdom
import { act, cleanup, render, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';

const feather = vi.hoisted(() => ({ calls: [] as Array<{ width: number; height: number }> }));
vi.mock('@/lib/automation/generalImage/areaEdit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/automation/generalImage/areaEdit')>();
  return {
    ...actual,
    ensureFeatheredAreaMask: (...args: Parameters<typeof actual.ensureFeatheredAreaMask>) => {
      feather.calls.push({ width: args[1], height: args[2] });
      return actual.ensureFeatheredAreaMask(...args);
    },
  };
});

const { ensureFeatheredAreaMask } = await import('@/lib/automation/generalImage/areaEdit');
const { AskAreaCanvasOverlay } = await import('./AskAreaCanvasOverlay');
const { resetAskAreaState, resolveActiveAskArea, selectionWashMask, useActiveAskArea } = await import('./askAreaState');

// Larger than the overlay's display-size wash, so a photo-size feather is distinguishable from the wash's.
const W = 2000;
const H = 1500;

function documentWithRectangle() {
  const mask = new Float32Array(W * H);
  for (let y = 600; y < 1100; y += 1) for (let x = 750; x < 1500; x += 1) mask[y * W + x] = 1;
  const doc = createBlankDocument(W, H, 'Product');
  return { ...doc, selection: createSelectionFromMask(W, H, mask) };
}

const fullSizeFeathers = () => feather.calls.filter(call => call.width === W && call.height === H).length;

beforeEach(() => {
  feather.calls.length = 0;
  resetAskAreaState();
});

afterEach(() => {
  cleanup();
  resetAskAreaState();
  act(() => useEditorStore.getState().setDocument(null));
});

describe('Ask area from an editor selection', () => {
  it('reports the area without feathering the full-size mask until something reads it', () => {
    const doc = documentWithRectangle();
    const area = resolveActiveAskArea(doc);
    expect(area).toMatchObject({ hasArea: true, source: 'selection', ignoredDocumentSelection: false });
    expect(fullSizeFeathers()).toBe(0);

    // A request's capture reads the mask: it is the same feathered weights as before, computed once.
    const mask = area.featheredMask;
    const expected = ensureFeatheredAreaMask(doc.selection!.data, W, H, { alreadyFeathered: false });
    expect(mask?.length).toBe(expected.length);
    expect(mask!.every((value, index) => value === expected[index])).toBe(true);
    expect(resolveActiveAskArea(doc).featheredMask).toBe(mask);
    expect(fullSizeFeathers()).toBe(2);
  });

  it('keeps the mask unread when Ask panels render on a selection change', () => {
    const doc = documentWithRectangle();
    const { result } = renderHook(() => useActiveAskArea(doc));
    expect(result.current.hasArea).toBe(true);
    expect(result.current.toolMode).toBe('idle');
    expect(fullSizeFeathers()).toBe(0);
  });

  it('ignores a whole-photo or empty selection, as before', () => {
    const doc = createBlankDocument(W, H, 'Product');
    expect(resolveActiveAskArea({ ...doc, selection: createSelectionFromMask(W, H, new Float32Array(W * H).fill(1)) }).hasArea).toBe(false);
    expect(resolveActiveAskArea({ ...doc, selection: createSelectionFromMask(W, H, new Float32Array(W * H)) }).hasArea).toBe(false);
  });

  it('finds a selection whose only marked pixels lie before its stated bounds', () => {
    const mask = new Float32Array(W * H);
    mask[5] = 1;
    const selection = { ...createSelectionFromMask(W, H, mask), bounds: { x: 1000, y: 1000, w: 10, h: 10 } };
    expect(resolveActiveAskArea({ ...createBlankDocument(W, H, 'Product'), selection }).hasArea).toBe(true);
  });

  it('builds the canvas wash at display size, never at photo size', () => {
    const doc = documentWithRectangle();
    const wash = selectionWashMask(doc.selection!, W, H, 100)!;
    expect([wash.width, wash.height]).toEqual([100, 75]);
    expect(wash.data[42 * 100 + 56]).toBeCloseTo(1);
    expect(wash.data[0]).toBe(0);
    expect(fullSizeFeathers()).toBe(0);
  });

  it('draws the selection wash on the canvas without feathering the full-size mask', () => {
    const workspace = document.createElement('div');
    workspace.id = 'canvas-workspace';
    document.body.append(workspace);
    try {
      act(() => useEditorStore.getState().setDocument(documentWithRectangle()));
      render(<AskAreaCanvasOverlay active />);
      expect(document.querySelector('canvas')).not.toBeNull();
      expect(feather.calls.length).toBeGreaterThan(0);
      expect(fullSizeFeathers()).toBe(0);
    } finally {
      workspace.remove();
    }
  });
});
