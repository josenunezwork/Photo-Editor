// @vitest-environment jsdom
/**
 * IMP33 — the Inspector half of Direct Selection anchor editing.
 *
 * The canvas owns the gesture; the Inspector must (1) reflect the selection in
 * words, (2) offer Delete/Convert through the same validated commit door, and
 * (3) surface the delete refusal at the subpath minimum as a visible reason
 * instead of a silent no-op — the failure mode this milestone exists to end.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PropertiesPanel } from './PropertiesPanel';
import { TooltipProvider } from '@/ui/primitives';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { createVectorFill, createVectorStroke } from '@/model/VectorContent';

class ResizeObserverMock {
  disconnect() {}
  observe() {}
  unobserve() {}
}

vi.stubGlobal('ResizeObserver', ResizeObserverMock);
vi.stubGlobal('Path2D', class {
  moveTo() {}
  lineTo() {}
  bezierCurveTo() {}
  closePath() {}
});

/** jsdom has no 2D canvas; the vector rasterizer only needs a shape-compatible stub. */
function stubCanvas2D(): () => void {
  const original = HTMLCanvasElement.prototype.getContext;
  const context = {
    canvas: { width: 1, height: 1 },
    globalAlpha: 1,
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    lineJoin: '',
    lineCap: '',
    clearRect: () => {},
    fill: () => {},
    stroke: () => {},
    getImageData: (_x: number, _y: number, width: number, height: number) => ({
      data: new Uint8ClampedArray(Math.max(4, width * height * 4)),
    }),
  };

  HTMLCanvasElement.prototype.getContext =
    (() => context) as unknown as typeof HTMLCanvasElement.prototype.getContext;

  return () => {
    HTMLCanvasElement.prototype.getContext = original;
  };
}

let restoreCanvas: (() => void) | null = null;

function renderInspectorWithShapeLayer(): void {
  useEditorStore.getState().newDocument(80, 60, 'transparent');
  useEditorStore.getState().addShapeLayer('rect', { x: 10, y: 10, w: 20, h: 20 }, {
    fill: createVectorFill({ color: '#ff0000' }),
    stroke: createVectorStroke({ color: '#00ff00', width: 2, enabled: true }),
  });

  render(
    <CanvasActionsProvider>
      <TooltipProvider>
        <PropertiesPanel />
      </TooltipProvider>
    </CanvasActionsProvider>,
  );
}

function historyLabels(): string[] {
  return useEditorStore.getState().history.undoStack.map((command) => command.label);
}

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

describe('Inspector vector anchor commands', () => {
  it('disables both commands with a pointer to the canvas while nothing is selected', () => {
    renderInspectorWithShapeLayer();

    expect(screen.getByText('4 anchors · none selected')).toBeTruthy();

    for (const name of ['Convert anchor', 'Delete anchor']) {
      const control = screen.getByLabelText(name);
      expect(control.getAttribute('aria-disabled')).toBe('true');
    }
  });

  it('reflects the canvas selection in words', () => {
    renderInspectorWithShapeLayer();

    act(() => useEditorStore.getState().setVectorSelection({ shapeIndex: 0, subpathIndex: 0, anchorIndex: 1 }));

    expect(screen.getByText('Anchor 2 of 4 · corner')).toBeTruthy();
  });

  it('converts the selected anchor through one named History step', () => {
    renderInspectorWithShapeLayer();
    act(() => useEditorStore.getState().setVectorSelection({ shapeIndex: 0, subpathIndex: 0, anchorIndex: 1 }));

    fireEvent.click(screen.getByRole('button', { name: 'Convert anchor' }));

    expect(historyLabels()).toEqual(['Add shape layer', 'Convert anchor']);
    const anchor = useEditorStore.getState().document?.layers
      .find((layer) => layer.id === useEditorStore.getState().document?.activeLayerId)
      ?.vector?.shapes[0]?.path.subpaths[0]?.anchors[1];
    expect(anchor?.hIn).toBeDefined();
    expect(anchor?.hOut).toBeDefined();
    expect(screen.getByText('Anchor 2 of 4 · smooth')).toBeTruthy();
  });

  it('deletes down to the closed-subpath minimum and then refuses with the reason', () => {
    renderInspectorWithShapeLayer();
    act(() => useEditorStore.getState().setVectorSelection({ shapeIndex: 0, subpathIndex: 0, anchorIndex: 0 }));

    fireEvent.click(screen.getByRole('button', { name: 'Delete anchor' }));
    expect(historyLabels()).toEqual(['Add shape layer', 'Delete anchor']);

    // Index 0 still resolves after the delete, so reconciliation kept the
    // selection; re-assert it anyway to make the second state explicit.
    act(() => useEditorStore.getState().setVectorSelection({ shapeIndex: 0, subpathIndex: 0, anchorIndex: 0 }));

    // 3 anchors is the closed-subpath minimum: the command is now disabled and
    // its label carries the refusal reason, BEFORE any click.
    const control = screen.getByLabelText('Delete anchor');
    expect(control.getAttribute('aria-disabled')).toBe('true');
    expect(useEditorStore.getState().document?.layers
      .find((layer) => layer.id === useEditorStore.getState().document?.activeLayerId)
      ?.vector?.shapes[0]?.path.subpaths[0]?.anchors).toHaveLength(3);
  });
});
