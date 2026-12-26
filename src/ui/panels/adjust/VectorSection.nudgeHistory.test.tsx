// @vitest-environment jsdom
/**
 * A run of clicks on the Adjust panel's anchor nudge buttons is one History row, the same
 * as a run of canvas arrow keys. The run continues only while History's top still carries its
 * key, the layer and anchor are the same, and the document is the one the run last wrote, so
 * a stale pre-run document never becomes an undo target.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { createVectorFill, createVectorStroke } from '@/model/VectorContent';
import { registerPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { AdjustPanel } from '@/ui/panels/AdjustPanel';
import { TooltipProvider } from '@/ui/primitives';

vi.stubGlobal('Path2D', class {
  moveTo() {}
  lineTo() {}
  bezierCurveTo() {}
  closePath() {}
});

function stubCanvas2D(): () => void {
  const original = HTMLCanvasElement.prototype.getContext;
  const context = {
    canvas: { width: 1, height: 1 }, globalAlpha: 1, fillStyle: '#000000', strokeStyle: '#000000',
    lineWidth: 1, lineJoin: '', lineCap: '', miterLimit: 10, lineDashOffset: 0,
    globalCompositeOperation: 'source-over',
    clearRect: () => {}, save: () => {}, restore: () => {}, clip: () => {}, setLineDash: () => {},
    drawImage: () => {}, fill: () => {}, stroke: () => {},
    createLinearGradient: () => ({ addColorStop: () => {} }),
    createRadialGradient: () => ({ addColorStop: () => {} }),
    getImageData: (_x: number, _y: number, width: number, height: number) => ({
      data: new Uint8ClampedArray(Math.max(4, width * height * 4)),
    }),
  };
  HTMLCanvasElement.prototype.getContext = (() => context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
  return () => { HTMLCanvasElement.prototype.getContext = original; };
}

let restoreCanvas: (() => void) | null = null;

/** The controls of shapes load with the first shape and stand at once for every later one. */
beforeAll(async () => {
  const restore = stubCanvas2D();
  renderShapeWithAnchor();
  await screen.findByRole('button', { name: 'Nudge selected anchor right' });
  cleanup();
  restore();
});

beforeEach(() => {
  restoreCanvas = stubCanvas2D();
  useEditorStore.getState().setDocument(null);
  useEditorStore.getState().setVectorSelection(null);
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
  useEditorStore.getState().setVectorSelection(null);
  restoreCanvas?.();
  restoreCanvas = null;
});

function renderShapeWithAnchor(anchorIndex = 0): string {
  const state = useEditorStore.getState();
  state.newDocument(80, 60, 'transparent');
  state.setHubOpen(false);
  state.addShapeLayer('rect', { x: 10, y: 10, w: 20, h: 20 }, {
    fill: createVectorFill({ color: '#ff0000' }),
    stroke: createVectorStroke({ color: '#00ff00', width: 2, enabled: true }),
  });
  useEditorStore.getState().setVectorSelection({ shapeIndex: 0, subpathIndex: 0, anchorIndex });
  render(
    <CanvasActionsProvider>
      <TooltipProvider>
        <AdjustPanel />
      </TooltipProvider>
    </CanvasActionsProvider>,
  );
  return useEditorStore.getState().document!.activeLayerId!;
}

function anchor(index: number): { x: number; y: number } {
  const s = useEditorStore.getState();
  const found = s.document!.layers.find((l) => l.id === s.document!.activeLayerId)!.vector!.shapes[0]!.path.subpaths[0]!.anchors[index]!;
  return { x: found.x, y: found.y };
}

function labels(): string[] {
  return useEditorStore.getState().history.undoStack.map((entry) => entry.label);
}

function click(direction: 'left' | 'up' | 'down' | 'right'): void {
  act(() => { fireEvent.click(screen.getByRole('button', { name: `Nudge selected anchor ${direction}` })); });
}

describe('Anchor nudge button history', () => {
  it('three clicks make one entry and one Undo restores the original anchor', () => {
    renderShapeWithAnchor();
    const before = labels().length;
    const original = anchor(0);
    click('right');
    click('right');
    click('down');
    expect(anchor(0)).toEqual({ x: original.x + 2, y: original.y + 1 });
    expect(labels().length).toBe(before + 1);
    expect(labels().at(-1)).toBe('Nudge anchor');

    act(() => useEditorStore.getState().undo());
    expect(anchor(0)).toEqual(original);
    expect(labels().length).toBe(before);
  });

  it('an unrelated edit between clicks survives Undo', () => {
    const layerId = renderShapeWithAnchor();
    const before = labels().length;
    const original = anchor(0);
    click('right');
    act(() => useEditorStore.getState().setLayerOpacity(layerId, 0.25));
    click('right');
    expect(labels().length).toBe(before + 3);

    act(() => useEditorStore.getState().undo());
    expect(anchor(0)).toEqual({ x: original.x + 1, y: original.y });
    const s = useEditorStore.getState();
    expect(s.document!.layers.find((l) => l.id === layerId)!.opacity).toBe(0.25);
  });

  it('changing the selected anchor starts a new entry', () => {
    renderShapeWithAnchor();
    const before = labels().length;
    const first = anchor(0);
    const second = anchor(1);
    click('up');
    click('up');
    act(() => useEditorStore.getState().setVectorSelection({ shapeIndex: 0, subpathIndex: 0, anchorIndex: 1 }));
    click('left');
    expect(labels().length).toBe(before + 2);

    act(() => useEditorStore.getState().undo());
    expect(anchor(1)).toEqual(second);
    expect(anchor(0)).toEqual({ x: first.x, y: first.y - 2 });
    act(() => useEditorStore.getState().undo());
    expect(anchor(0)).toEqual(first);
  });

  it('a click after Undo starts a fresh entry', () => {
    renderShapeWithAnchor();
    const before = labels().length;
    const original = anchor(0);
    click('right');
    click('right');
    act(() => useEditorStore.getState().undo());
    click('down');
    expect(labels().length).toBe(before + 1);
    act(() => useEditorStore.getState().undo());
    expect(anchor(0)).toEqual(original);
  });
  // A pending raster commit settled by a click must be part of the run's undo target, not
  // silently reverted by it while its own History row stays on the stack.
  it('a pending raster commit settled by the first click survives Undo', () => {
    const layerId = renderShapeWithAnchor();
    const original = anchor(0);
    const unregister = registerPendingRasterCommit(() => {
      useEditorStore.getState().setLayerOpacity(layerId, 0.25);
    });
    try {
      click('right');
    } finally {
      unregister();
    }
    expect(anchor(0)).toEqual({ x: original.x + 1, y: original.y });

    act(() => useEditorStore.getState().undo());
    expect(anchor(0)).toEqual(original);
    const s = useEditorStore.getState();
    expect(s.document!.layers.find((l) => l.id === layerId)!.opacity).toBe(0.25);
  });

  it('a pending raster commit settled mid-run survives Undo and keeps the first click', () => {
    const layerId = renderShapeWithAnchor();
    const original = anchor(0);
    click('right');
    const unregister = registerPendingRasterCommit(() => {
      useEditorStore.getState().setLayerOpacity(layerId, 0.25);
    });
    try {
      click('right');
    } finally {
      unregister();
    }
    expect(anchor(0)).toEqual({ x: original.x + 2, y: original.y });

    act(() => useEditorStore.getState().undo());
    expect(anchor(0)).toEqual({ x: original.x + 1, y: original.y });
    const s = useEditorStore.getState();
    expect(s.document!.layers.find((l) => l.id === layerId)!.opacity).toBe(0.25);
  });
});
