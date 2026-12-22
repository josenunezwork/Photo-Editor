// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { vectorSectionDisabledReason } from '@/lib/shell/propertiesPanelState';
import { createVectorFill, createVectorStroke } from '@/model/VectorContent';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { PropertiesPanel } from '@/ui/panels/PropertiesPanel';
import { TooltipProvider } from '@/ui/primitives';
import { VECTOR_STYLE_COPY, vectorStyleToggleLabel } from './vectorSectionCopy';

vi.stubGlobal('Path2D', class {
  moveTo() {}
  lineTo() {}
  bezierCurveTo() {}
  closePath() {}
});

/** jsdom has no 2D canvas; rendering the vector inspector only needs this shape. */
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

/*
 * Round 6, rule 12. `VectorStyleToggle` takes a parameter literally named
 * `disabledReason` and handed it to a Radix tooltip over a `disabled` native
 * button — which dispatches no pointer events and takes no focus, so the
 * tooltip could never open by mouse, keyboard or touch. The sentence is
 * computed once in `vectorSectionDisabledReason` and now rides the name too.
 */
describe('VectorSection names why a locked layer refuses its style toggles', () => {
  it('makes locked toggles keyboard reachable, refuses activation, and drops the refusal once unlocked', async () => {
    useEditorStore.getState().newDocument(80, 60, 'transparent');
    useEditorStore.getState().setHubOpen(false);
    useEditorStore.getState().addShapeLayer('rect', { x: 10, y: 10, w: 20, h: 20 }, {
      fill: createVectorFill({ color: '#ff0000' }),
      stroke: createVectorStroke({ color: '#00ff00', width: 2, enabled: true }),
    });

    const layerId = useEditorStore.getState().document?.layers.at(-1)?.id ?? '';
    useEditorStore.getState().setLayerLocked(layerId, true);

    render(
      <CanvasActionsProvider>
        <TooltipProvider>
          <PropertiesPanel />
        </TooltipProvider>
      </CanvasActionsProvider>,
    );

    const before = useEditorStore.getState();
    const layer = before.document?.layers.find(candidate => candidate.id === layerId);
    if (!layer) throw new Error('Missing vector fixture');
    const reason = vectorSectionDisabledReason(layer);
    const user = userEvent.setup();
    for (const [label, checked] of [[VECTOR_STYLE_COPY.fill, true], [VECTOR_STYLE_COPY.stroke, true], [VECTOR_STYLE_COPY.gradient, false]] as const) {
      const toggle = screen.getByRole('button', { name: vectorStyleToggleLabel(label, checked, reason) });
      expect(toggle.getAttribute('aria-disabled')).toBe('true');
      expect(toggle.hasAttribute('disabled')).toBe(false);
      act(() => toggle.focus());
      expect(document.activeElement).toBe(toggle);
      expect((await screen.findByRole('tooltip')).textContent).toBe(reason);
      await user.keyboard('{Enter} ');
      fireEvent.click(toggle);
      expect(useEditorStore.getState().document).toBe(before.document);
      expect(useEditorStore.getState().history).toBe(before.history);
      expect(toggle.getAttribute('aria-pressed')).toBe(String(checked));
      act(() => toggle.blur());
    }

    cleanup();
    useEditorStore.getState().setLayerLocked(layerId, false);

    render(
      <CanvasActionsProvider>
        <TooltipProvider>
          <PropertiesPanel />
        </TooltipProvider>
      </CanvasActionsProvider>,
    );

    // No refusal, no sentence: the name is the state alone.
    expect(screen.getByRole('button', { name: 'Fill enabled' }).getAttribute('aria-label'))
      .toBe('Fill enabled');
  });
});
