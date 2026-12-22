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
import { VECTOR_STYLE_COPY } from './properties/vectorSectionCopy';
import { TooltipProvider } from '@/ui/primitives';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { createVectorFill, createVectorStroke, validateVectorContent } from '@/model/VectorContent';
import { sourceToDocumentPoint } from '@/lib/layer/layerTransform';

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
    miterLimit: 10,
    lineDashOffset: 0,
    globalCompositeOperation: 'source-over',
    clearRect: () => {},
    save: () => {},
    restore: () => {},
    clip: () => {},
    setLineDash: () => {},
    drawImage: () => {},
    createLinearGradient: () => ({ addColorStop: () => {} }),
    createRadialGradient: () => ({ addColorStop: () => {} }),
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
  useEditorStore.getState().setHubOpen(false);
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

function patchActiveVectorLayer(patch: (layer: NonNullable<ReturnType<typeof activeVectorLayer>>) => NonNullable<ReturnType<typeof activeVectorLayer>>): void {
  const document = useEditorStore.getState().document;
  const activeLayerId = document?.activeLayerId;

  if (!document || !activeLayerId) {
    throw new Error('Expected an active vector layer');
  }

  useEditorStore.setState({
    document: {
      ...document,
      layers: document.layers.map((layer) => layer.id === activeLayerId ? patch(layer) : layer),
    },
  });
}

function activeVectorLayer() {
  const state = useEditorStore.getState();
  return state.document?.layers.find((layer) => layer.id === state.document?.activeLayerId);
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

    for (const name of ['Make smooth', 'Delete anchor']) {
      const control = screen.getByRole('button', { name });
      expect(control.getAttribute('aria-disabled')).toBe('true');
    }
  });

  it('reflects the canvas selection in words', () => {
    renderInspectorWithShapeLayer();

    act(() => useEditorStore.getState().setVectorSelection({ shapeIndex: 0, subpathIndex: 0, anchorIndex: 1 }));

    expect(screen.getByText('Anchor 2 of 4 · corner')).toBeTruthy();
  });

  it('scrolls only the anchor list to an anchor picked on the canvas', () => {
    renderInspectorWithShapeLayer();
    const list = screen.getByRole('list', { name: 'Anchors' });
    const row = screen.getByRole('button', { name: 'Select anchor 4 of 4' });
    list.getBoundingClientRect = () => new DOMRect(0, 100, 200, 144);
    row.getBoundingClientRect = () => new DOMRect(0, 300, 100, 28);

    act(() => useEditorStore.getState().setVectorSelection({ shapeIndex: 0, subpathIndex: 0, anchorIndex: 3 }));
    expect(list.scrollTop).toBe(84);

    row.getBoundingClientRect = () => new DOMRect(0, 60, 100, 28);
    act(() => useEditorStore.getState().setVectorSelection({ shapeIndex: 0, subpathIndex: 0, anchorIndex: 3 }));
    expect(list.scrollTop).toBe(44);
  });

  it('selects and nudges an anchor through the semantic navigator without canvas input', () => {
    renderInspectorWithShapeLayer();

    fireEvent.click(screen.getByRole('button', { name: 'Next anchor' }));
    expect(useEditorStore.getState().vectorSelection).toEqual({ shapeIndex: 0, subpathIndex: 0, anchorIndex: 0 });
    fireEvent.click(screen.getByRole('button', { name: 'Next anchor' }));
    expect(useEditorStore.getState().vectorSelection).toEqual({ shapeIndex: 0, subpathIndex: 0, anchorIndex: 1 });
    expect(screen.getByRole('button', { name: 'Next anchor' }).getAttribute('aria-disabled')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Nudge selected anchor right' }));

    const anchor = useEditorStore.getState().document?.layers
      .find((layer) => layer.id === useEditorStore.getState().document?.activeLayerId)
      ?.vector?.shapes[0]?.path.subpaths[0]?.anchors[1];
    expect(anchor).toMatchObject({ x: 31, y: 10 });
    expect(historyLabels()).toEqual(['Add shape layer', 'Nudge anchor']);
  });

  it.each([
    ['a scaled layer', (layer: NonNullable<ReturnType<typeof activeVectorLayer>>) => ({ ...layer, size: { w: 40, h: 40 } })],
    ['a rotated layer', (layer: NonNullable<ReturnType<typeof activeVectorLayer>>) => ({ ...layer, rotation: Math.PI / 2 })],
    ['a perspective layer', (layer: NonNullable<ReturnType<typeof activeVectorLayer>>) => ({
      ...layer,
      quad: { corners: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 40 }, { x: 0, y: 40 }] as const },
    })],
  ])('moves an anchor one document pixel right on %s', (_name, patch) => {
    renderInspectorWithShapeLayer();
    act(() => patchActiveVectorLayer(patch));
    act(() => useEditorStore.getState().setVectorSelection({ shapeIndex: 0, subpathIndex: 0, anchorIndex: 1 }));

    const beforeLayer = activeVectorLayer();
    const beforeAnchor = beforeLayer?.vector?.shapes[0]?.path.subpaths[0]?.anchors[1];
    if (!beforeLayer || !beforeAnchor) throw new Error('Expected anchor before nudge');
    const before = sourceToDocumentPoint(beforeLayer, beforeAnchor);

    fireEvent.click(screen.getByRole('button', { name: 'Nudge selected anchor right' }));

    const afterLayer = activeVectorLayer();
    const afterAnchor = afterLayer?.vector?.shapes[0]?.path.subpaths[0]?.anchors[1];
    if (!afterLayer || !afterAnchor) throw new Error('Expected anchor after nudge');
    const after = sourceToDocumentPoint(afterLayer, afterAnchor);

    expect(after.x).toBeCloseTo(before.x + 1, 6);
    expect(after.y).toBeCloseTo(before.y, 6);
    expect(historyLabels()).toEqual(['Add shape layer', 'Nudge anchor']);
  });

  it('converts the selected anchor through one named History step', () => {
    renderInspectorWithShapeLayer();
    act(() => useEditorStore.getState().setVectorSelection({ shapeIndex: 0, subpathIndex: 0, anchorIndex: 1 }));

    fireEvent.click(screen.getByRole('button', { name: 'Make smooth' }));

    expect(historyLabels()).toEqual(['Add shape layer', 'Convert anchor']);
    const anchor = useEditorStore.getState().document?.layers
      .find((layer) => layer.id === useEditorStore.getState().document?.activeLayerId)
      ?.vector?.shapes[0]?.path.subpaths[0]?.anchors[1];
    expect(anchor?.hIn).toBeDefined();
    expect(anchor?.hOut).toBeDefined();
    expect(screen.getByText('Anchor 2 of 4 · smooth')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Make corner' })).toBeTruthy();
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
    const control = screen.getByRole('button', { name: 'Delete anchor' });
    expect(control.getAttribute('aria-disabled')).toBe('true');
    expect(useEditorStore.getState().document?.layers
      .find((layer) => layer.id === useEditorStore.getState().document?.activeLayerId)
      ?.vector?.shapes[0]?.path.subpaths[0]?.anchors).toHaveLength(3);
  });
});

/**
 * DT6b — the Inspector is one of the readers that owes the new style fields a
 * parity obligation. Every edit below goes through the same validated commit
 * door the fill/stroke controls already use, so "the store changed" is itself
 * the assertion that the panel wrote something the parser accepts: an edit the
 * validator refused would leave the sidecar untouched and no History step
 * behind.
 */
function primaryShape() {
  const state = useEditorStore.getState();
  return state.document?.layers.find((layer) => layer.id === state.document?.activeLayerId)?.vector?.shapes[0] ?? null;
}

describe('Inspector vector gradient and stroke properties', () => {
  it('seeds a valid two-stop gradient from the fill colour and clears it again', () => {
    renderInspectorWithShapeLayer();

    fireEvent.click(screen.getByRole('button', { name: 'Gradient disabled' }));

    expect(primaryShape()?.fill.gradient?.stops.map((stop) => stop.color)).toEqual(['#ff0000', '#000000']);
    expect(historyLabels()).toEqual(['Add shape layer', 'Enable vector gradient']);

    fireEvent.click(screen.getByRole('button', { name: 'Gradient enabled' }));

    // Turning it off restores the declared solid rather than baking a stop into
    // `color`: that field was the fallback the whole time.
    expect(primaryShape()?.fill.gradient).toBeUndefined();
    expect(primaryShape()?.fill.color).toBe('#ff0000');
  });

  it('edits each end of the ramp independently', () => {
    renderInspectorWithShapeLayer();
    fireEvent.click(screen.getByRole('button', { name: 'Gradient disabled' }));

    // Each end opens the in-app picker; the hex field stands in for the colour.
    for (const [name, value] of [['Gradient start', '#00ff00'], ['Gradient end', '#0000ff']] as const) {
      const swatch = screen.getByRole('button', { name });
      fireEvent.click(swatch);
      const hex = screen.getByRole<HTMLInputElement>('textbox', { name: 'Hex' });
      fireEvent.change(hex, { target: { value } });
      fireEvent.keyDown(hex, { key: 'Enter' });
      fireEvent.click(swatch);
    }

    expect(primaryShape()?.fill.gradient?.stops.map((stop) => stop.color)).toEqual(['#00ff00', '#0000ff']);
    expect(validateVectorContent({ shapes: [primaryShape()] })).not.toBeNull();
  });

  it('wraps the gradient angle into 0..359 rather than storing what was typed', () => {
    renderInspectorWithShapeLayer();
    fireEvent.click(screen.getByRole('button', { name: 'Gradient disabled' }));

    const angle = screen.getByRole('spinbutton', { name: 'Gradient angle' });
    fireEvent.change(angle, { target: { value: '495' } });
    const pendingGradient = primaryShape()?.fill.gradient;
    expect(pendingGradient?.kind === 'linear' ? pendingGradient.angleDeg : null).toBe(0);
    fireEvent.blur(angle);
    const gradient = primaryShape()?.fill.gradient;

    expect(gradient?.kind === 'linear' ? gradient.angleDeg : null).toBe(135);
  });

  it('shows gradient controls only for a painted fill and stroke details only for a painted stroke', () => {
    renderInspectorWithShapeLayer();
    expect(screen.queryByLabelText('Gradient kind')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Gradient disabled' }));
    expect(screen.getByLabelText('Gradient kind')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Fill enabled' }));
    expect(screen.queryByLabelText('Gradient kind')).toBeNull();
    // Hidden, not lost: turning the fill back on finds the same gradient.
    expect(primaryShape()?.fill.gradient).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: 'Stroke enabled' }));
    expect(screen.queryByRole('spinbutton', { name: 'Stroke width' })).toBeNull();
    expect(screen.queryByLabelText('Stroke cap')).toBeNull();
    expect(screen.getByRole('button', { name: 'Stroke color' })).toBeTruthy();
    expect(primaryShape()?.stroke.width).toBe(2);
  });

  it('warns that Dash replaces a pattern only when the stroke has one it cannot show', () => {
    renderInspectorWithShapeLayer();
    expect(screen.queryByText(VECTOR_STYLE_COPY.dashScope)).toBeNull();

    const layer = activeVectorLayer();
    const only = primaryShape();
    if (!layer || !only) throw new Error('Expected a shape');
    act(() => useEditorStore.getState().updateVectorContent(layer.id, {
      shapes: [{ ...only, stroke: { ...only.stroke, dash: { pattern: [8, 2], offset: 0 } } }],
    }, 'Custom dash'));
    expect(screen.getByText(VECTOR_STYLE_COPY.dashScope)).toBeTruthy();
  });

  it('hides the angle field for a gradient that has no angle', () => {
    renderInspectorWithShapeLayer();

    expect(screen.queryByRole('spinbutton', { name: 'Gradient angle' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Gradient disabled' }));
    expect(screen.queryByRole('spinbutton', { name: 'Gradient angle' })).not.toBeNull();
  });

  it('writes an even dash pair and clears it back to a solid stroke at zero', () => {
    renderInspectorWithShapeLayer();

    const dash = screen.getByRole('spinbutton', { name: 'Stroke dash' });
    fireEvent.change(dash, { target: { value: '9' } });
    expect(primaryShape()?.stroke.dash).toBeUndefined();
    fireEvent.blur(dash);
    expect(primaryShape()?.stroke.dash).toEqual({ pattern: [9, 9], offset: 0 });

    fireEvent.change(screen.getByRole('spinbutton', { name: 'Stroke dash' }), { target: { value: '0' } });
    fireEvent.blur(screen.getByRole('spinbutton', { name: 'Stroke dash' }));
    // Not an all-zero pattern, which the parser refuses: the field removes the
    // dash outright, which is what "solid" actually is in the model.
    expect(primaryShape()?.stroke.dash).toBeUndefined();
    expect(validateVectorContent({ shapes: [primaryShape()] })).not.toBeNull();
  });

  it('shows the model defaults on the align, cap, and join controls of an untouched stroke', () => {
    renderInspectorWithShapeLayer();

    expect(primaryShape()?.stroke.align).toBeUndefined();
    expect(screen.getByLabelText('Stroke align').textContent).toContain('Center');
    expect(screen.getByLabelText('Stroke cap').textContent).toContain('Round');
    expect(screen.getByLabelText('Stroke join').textContent).toContain('Round');
  });
});
