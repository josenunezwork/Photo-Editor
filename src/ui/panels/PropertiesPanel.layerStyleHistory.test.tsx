// @vitest-environment jsdom
/**
 * A layer-style slider is a gesture, not a stream of decisions.
 *
 * The Inspector's layer-style rows wired their scrubby readout and their Radix slider straight
 * at `setLayerStyleParam`, which minted a full document command per pointer-move and per Radix
 * step: one Drop Shadow Distance drag left ~35 entries in History and Undo walked back through
 * the drag one step at a time instead of returning to the pre-drag look. Blend If and the vector
 * nudges already solved this with a coalesce key plus a retained pre-gesture document.
 *
 * These tests pin the two halves that can silently rot: one drag is one entry whose undo reaches
 * the pre-drag value, and two consecutive drags of the SAME parameter stay two entries — the
 * failure mode a mis-scoped key would produce.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_INSPECTOR_DISCLOSURE_PREFS,
  persistInspectorDisclosurePrefs,
} from '@/lib/shell/panelDock';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

import { PropertiesPanel } from './PropertiesPanel';


/**
 * jsdom ships no `PointerEvent`, so Testing Library falls back to bare `Event` and silently
 * drops `clientX`/`button` — a scrub fired without this reads as a click that never moved.
 * MouseEvent carries both, which is all the scrub math reads.
 */
class PointerEventPolyfill extends MouseEvent {
  readonly pointerId: number;
  readonly pointerType: string;

  constructor(type: string, init: MouseEventInit & { pointerId?: number; pointerType?: string } = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 0;
    this.pointerType = init.pointerType ?? 'mouse';
  }
}

vi.stubGlobal('PointerEvent', PointerEventPolyfill);

function styleParams(): Record<string, number | string | boolean> {
  const state = useEditorStore.getState();
  const layer = state.document?.layers.find((candidate) => candidate.id === state.document?.activeLayerId);
  const style = layer?.styles[0];

  if (!style) {
    throw new Error('Expected a layer style');
  }

  return style.params;
}

function distance(): number {
  const value = styleParams().distance;
  return typeof value === 'number' ? value : Number.NaN;
}

function styleHistoryLabels(): string[] {
  return useEditorStore.getState().history.undoStack.map((entry) => entry.label);
}

/**
 * The scrubby readout beside the slider.
 *
 * It used to publish `role="slider"` named `<Param> value`, which is the second slider
 * identity h4-3 removed: two adjacent focusable controls announced the same parameter.
 * It is now `aria-hidden` with the sibling Slider owning the keyboard and the name, so it
 * is reached by its pointer-affordance hook rather than by a role it must not have.
 */
function scrubReadout(param: string): HTMLElement {
  const node = globalThis.document.querySelector(`[data-scrub-readout="${param}"]`);
  if (!(node instanceof HTMLElement)) throw new Error(`No scrub readout for ${param}`);

  return node;
}

function stubPointerCapture(node: HTMLElement): void {
  let captured = false;
  Object.defineProperties(node, {
    setPointerCapture: { configurable: true, value: () => { captured = true; } },
    hasPointerCapture: { configurable: true, value: () => captured },
    releasePointerCapture: { configurable: true, value: () => { captured = false; } },
  });
}

/** One pointer gesture across `steps` moves, exactly as a user drags the readout. */
function scrub(node: HTMLElement, offsets: readonly number[]): void {
  fireEvent.pointerDown(node, { pointerId: 1, clientX: 0, button: 0 });
  for (const offset of offsets) {
    fireEvent.pointerMove(node, { pointerId: 1, clientX: offset });
  }
  fireEvent.pointerUp(node, { pointerId: 1, clientX: offsets[offsets.length - 1] ?? 0 });
}

function renderInspectorWithDropShadow(): void {
  useEditorStore.getState().newDocument(160, 90, 'transparent');
  useEditorStore.getState().addLayerStyle('drop-shadow');

  render(
    <CanvasActionsProvider>
      <TooltipProvider>
        <PropertiesPanel />
      </TooltipProvider>
    </CanvasActionsProvider>,
  );

  fireEvent.click(screen.getByRole('button', { name: 'Layer Styles 1 style' }));
  act(() => {
    useEditorStore.getState().clearHistory();
  });
}

beforeEach(() => {
  persistInspectorDisclosurePrefs(DEFAULT_INSPECTOR_DISCLOSURE_PREFS);
  useEditorStore.getState().setDocument(null);
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
});

describe('Inspector layer-style slider history', () => {
  it('names each style parameter with its style identity', () => {
    renderInspectorWithDropShadow();

    expect(screen.getByRole('region', { name: 'Drop Shadow layer style' })).toBeTruthy();
    expect(screen.getByLabelText('Drop Shadow Color')).toBeTruthy();
    expect(screen.getByRole('slider', { name: 'Drop Shadow Distance' })).toBeTruthy();
    expect(screen.getByRole('spinbutton', { name: 'Drop Shadow Distance' })).toBeTruthy();
  });

  it('distinguishes duplicate styles in their regions, actions, and parameters', () => {
    renderInspectorWithDropShadow();
    act(() => {
      useEditorStore.getState().addLayerStyle('drop-shadow');
    });

    expect(screen.getByRole('region', { name: 'Drop Shadow 1 layer style' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Drop Shadow 2 layer style' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Delete Drop Shadow 1' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Delete Drop Shadow 2' })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Drag Drop Shadow 1' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Drag Drop Shadow 2' })).toHaveLength(1);
    expect(screen.getAllByRole('spinbutton', { name: 'Drop Shadow 1 Distance' })).toHaveLength(1);
    expect(screen.getAllByRole('spinbutton', { name: 'Drop Shadow 2 Distance' })).toHaveLength(1);
  });

  it('collapses one Distance drag into a single undoable entry', () => {
    renderInspectorWithDropShadow();
    expect(distance()).toBe(8);

    const readout = scrubReadout('Distance');
    stubPointerCapture(readout);
    scrub(readout, [8, 16, 24, 32, 40, 48, 56, 64]);

    // Eight pointer-moves, eight distinct values, one history entry.
    expect(distance()).toBe(24);
    expect(styleHistoryLabels()).toEqual(['Change layer style']);

    // Undo reaches the pre-drag look, not the penultimate step.
    act(() => {
      useEditorStore.getState().undo();
    });
    expect(distance()).toBe(8);
  });

  it('keeps two consecutive drags of the same parameter as two entries', () => {
    renderInspectorWithDropShadow();

    const readout = scrubReadout('Distance');
    stubPointerCapture(readout);
    scrub(readout, [8, 16, 24]);
    const afterFirst = distance();
    expect(afterFirst).toBe(14);

    const second = scrubReadout('Distance');
    stubPointerCapture(second);
    scrub(second, [8, 16, 32]);

    expect(distance()).toBe(22);
    expect(styleHistoryLabels()).toEqual(['Change layer style', 'Change layer style']);

    // The second drag's undo returns to where the first drag left off.
    act(() => {
      useEditorStore.getState().undo();
    });
    expect(distance()).toBe(afterFirst);
  });

  it('gives a double-click reset its own entry rather than merging it into the previous drag', () => {
    renderInspectorWithDropShadow();

    const readout = scrubReadout('Distance');
    stubPointerCapture(readout);
    scrub(readout, [8, 16, 24]);
    expect(distance()).toBe(14);

    fireEvent.doubleClick(scrubReadout('Distance'));

    expect(distance()).toBe(8);
    expect(styleHistoryLabels()).toEqual(['Change layer style', 'Change layer style']);
  });
});
