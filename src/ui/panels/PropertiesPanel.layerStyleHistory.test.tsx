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
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_INSPECTOR_DISCLOSURE_PREFS,
  persistInspectorDisclosurePrefs,
} from '@/lib/shell/panelDock';
import {
  documentMatchesHistoryCheckpoint,
  registerPendingRasterCommit,
  useEditorStore,
} from '@/state/editorStore';
import { CanvasActionsProvider, useCanvasActionsRegistry, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { textPlacementCopy } from '@/ui/canvas/textEditCopy';
import { TooltipProvider } from '@/ui/primitives';

import { PropertiesPanel } from './PropertiesPanel';
import { STYLE_PRESET_COPY } from './properties/stylePresetCopy';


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

/** The parameter's name: dragging it scrubs the value and double-clicking resets it, as on an adjustment row. */
function scrubReadout(param: string): HTMLElement {
  return screen.getByRole('button', { name: 'Reset Drop Shadow ' + param });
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
  fireEvent.pointerDown(node, { pointerId: 1, clientX: 0, button: 0, buttons: 1 });
  for (const offset of offsets) {
    fireEvent.pointerMove(node, { pointerId: 1, clientX: offset, buttons: 1 });
  }
  fireEvent.pointerUp(node, { pointerId: 1, clientX: offsets[offsets.length - 1] ?? 0 });
}

type DraftActions = Pick<CanvasActions, 'hasInlineTextDraft' | 'showToast'>;

function DraftActionsFixture({ actions }: { actions: DraftActions }) {
  const { setActions } = useCanvasActionsRegistry();
  useLayoutEffect(() => { setActions(actions as CanvasActions); }, [actions, setActions]);
  return null;
}

function renderInspectorWithDropShadow(actions?: DraftActions): void {
  useEditorStore.getState().newDocument(160, 90, 'transparent');
  useEditorStore.getState().addLayerStyle('drop-shadow');

  render(
    <CanvasActionsProvider>
      {actions && <DraftActionsFixture actions={actions} />}
      <TooltipProvider>
        <PropertiesPanel />
      </TooltipProvider>
    </CanvasActionsProvider>,
  );

  fireEvent.click(screen.getByRole('button', { name: 'Layer styles 1 style' }));
  act(() => {
    useEditorStore.getState().clearHistory();
  });
}

beforeEach(() => {
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  persistInspectorDisclosurePrefs(DEFAULT_INSPECTOR_DISCLOSURE_PREFS);
  useEditorStore.getState().setDocument(null);
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
});

function shadowColor(): string {
  const value = styleParams().color;
  return typeof value === 'string' ? value : '';
}

function colorInput(): HTMLElement {
  return screen.getByRole('button', { name: 'Drop Shadow Color' });
}

/** The in-app picker reports every tick of a drag; the hex field stands in for the drag. Opens the picker if needed. */
function pickTicks(swatch: HTMLElement, values: readonly string[]): void {
  if (swatch.getAttribute('aria-expanded') !== 'true') fireEvent.click(swatch);
  const hex = screen.getByRole<HTMLInputElement>('textbox', { name: 'Hex' });
  for (const value of values) {
    fireEvent.change(hex, { target: { value } });
    fireEvent.keyDown(hex, { key: 'Enter' });
  }
}

/** Closing the picker is what ends a pick (the old native `change` or blur). */
function closePicker(swatch: HTMLElement): void {
  if (swatch.getAttribute('aria-expanded') === 'true') fireEvent.click(swatch);
}

describe('Inspector layer-style colour history', () => {
  it('leaves no entry when Escape cancels the pick or it ends on the color it started from', () => {
    renderInspectorWithDropShadow();
    pickTicks(colorInput(), ['#110000', '#220000']);
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Hex' }), { key: 'Escape' });
    expect(colorInput().getAttribute('aria-expanded')).toBe('false');
    expect(shadowColor()).toBe('#000000');
    expect(styleHistoryLabels()).toEqual([]);

    pickTicks(colorInput(), ['#110000', '#000000']);
    closePicker(colorInput());
    expect(shadowColor()).toBe('#000000');
    expect(styleHistoryLabels()).toEqual([]);
  });

  it('collapses one colour picker drag into a single undoable entry', () => {
    renderInspectorWithDropShadow();
    expect(shadowColor()).toBe('#000000');

    const input = colorInput();
    pickTicks(input, ['#110000', '#220000', '#330000']);
    closePicker(input);

    expect(shadowColor()).toBe('#330000');
    expect(styleHistoryLabels()).toEqual(['Drop Shadow Color']);
    act(() => useEditorStore.getState().undo());
    expect(shadowColor()).toBe('#000000');
  });

  it('starts a new entry after the picker closes and reopens', () => {
    renderInspectorWithDropShadow();
    const input = colorInput();
    pickTicks(input, ['#110000', '#220000']);
    closePicker(input);
    pickTicks(colorInput(), ['#003300']);

    expect(styleHistoryLabels()).toEqual(['Drop Shadow Color', 'Drop Shadow Color']);
    act(() => useEditorStore.getState().undo());
    expect(shadowColor()).toBe('#220000');
    act(() => useEditorStore.getState().undo());
    expect(shadowColor()).toBe('#000000');
  });

  it('starts a new entry after the picker closes', () => {
    renderInspectorWithDropShadow();
    const input = colorInput();
    pickTicks(input, ['#110000', '#220000']);
    closePicker(input);
    pickTicks(colorInput(), ['#000044']);

    expect(styleHistoryLabels()).toEqual(['Drop Shadow Color', 'Drop Shadow Color']);
    act(() => useEditorStore.getState().undo());
    expect(shadowColor()).toBe('#220000');
  });

  it('a last tick before closing joins the same entry, then closing ends it', () => {
    renderInspectorWithDropShadow();
    const input = colorInput();
    pickTicks(input, ['#110000']);
    pickTicks(input, ['#550000']);
    closePicker(input);
    expect(shadowColor()).toBe('#550000');
    expect(styleHistoryLabels()).toEqual(['Drop Shadow Color']);

    pickTicks(colorInput(), ['#000066']);
    expect(styleHistoryLabels()).toEqual(['Drop Shadow Color', 'Drop Shadow Color']);
    act(() => useEditorStore.getState().undo());
    expect(shadowColor()).toBe('#550000');
    act(() => useEditorStore.getState().undo());
    expect(shadowColor()).toBe('#000000');
  });

  it('refuses colour ticks while a canvas text draft is open', () => {
    const hasInlineTextDraft = vi.fn(() => true);
    const showToast = vi.fn();
    renderInspectorWithDropShadow({ hasInlineTextDraft, showToast });
    const before = useEditorStore.getState();
    pickTicks(colorInput(), ['#110000', '#220000']);
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);

    hasInlineTextDraft.mockReturnValue(false);
    pickTicks(colorInput(), ['#330000', '#440000']);
    expect(styleHistoryLabels()).toEqual(['Drop Shadow Color']);
    act(() => useEditorStore.getState().undo());
    expect(useEditorStore.getState().document).toBe(before.document);
  });
});

/**
 * An open colour gesture must never reuse its pre-pick document once anything else has touched
 * History: the next tick would push an entry whose undo silently reverts (or resurrects) that edit.
 */
describe('Inspector layer-style colour gesture vs interleaved history', () => {
  function opacity(): number {
    const s = useEditorStore.getState();
    return s.document!.layers.find((l) => l.id === s.document!.activeLayerId)!.opacity;
  }
  function styleCount(): number {
    const s = useEditorStore.getState();
    return s.document!.layers.find((l) => l.id === s.document!.activeLayerId)!.styles.length;
  }
  function styleId(): string {
    const s = useEditorStore.getState();
    return s.document!.layers.find((l) => l.id === s.document!.activeLayerId)!.styles[0]!.id;
  }

  it('undo of a tick after an unrelated layer edit keeps that edit', () => {
    renderInspectorWithDropShadow();
    pickTicks(colorInput(), ['#110000', '#220000']);
    const layerId = useEditorStore.getState().document!.activeLayerId!;
    act(() => useEditorStore.getState().setLayerOpacity(layerId, 0.25));
    pickTicks(colorInput(), ['#330000']);
    act(() => useEditorStore.getState().undo());
    expect(shadowColor()).toBe('#220000');
    expect(opacity()).toBe(0.25);
  });

  it('undo mid-gesture then more ticks does not resurrect the undone edits', () => {
    renderInspectorWithDropShadow();
    const layerId = useEditorStore.getState().document!.activeLayerId!;
    act(() => useEditorStore.getState().setLayerOpacity(layerId, 0.25));
    pickTicks(colorInput(), ['#110000']);
    act(() => useEditorStore.getState().undo());
    act(() => useEditorStore.getState().undo());
    pickTicks(colorInput(), ['#440000']);
    act(() => useEditorStore.getState().undo());
    expect(shadowColor()).toBe('#000000');
    expect(opacity()).toBe(1);
  });

  it('undo of a tick after an interleaved Distance edit keeps the Distance', () => {
    renderInspectorWithDropShadow();
    pickTicks(colorInput(), ['#110000']);
    act(() => useEditorStore.getState().setLayerStyleParam(styleId(), 'distance', 42));
    pickTicks(colorInput(), ['#220000']);
    act(() => useEditorStore.getState().undo());
    expect(distance()).toBe(42);
    expect(shadowColor()).toBe('#110000');
  });

  it('undo of a tick after an interleaved addLayerStyle keeps the added style', () => {
    renderInspectorWithDropShadow();
    pickTicks(colorInput(), ['#110000']);
    act(() => useEditorStore.getState().addLayerStyle('stroke'));
    expect(styleCount()).toBe(2);
    pickTicks(colorInput(), ['#220000']);
    act(() => useEditorStore.getState().undo());
    expect(styleCount()).toBe(2);
    expect(shadowColor()).toBe('#110000');
  });

  it('a closing change after undo cannot leave the stale gesture open', () => {
    renderInspectorWithDropShadow();
    const input = colorInput();
    pickTicks(input, ['#110000']);
    act(() => useEditorStore.getState().undo());
    act(() => useEditorStore.getState().setLayerStyleParam(styleId(), 'distance', 24));
    closePicker(input);
    pickTicks(input, ['#220000']);
    act(() => useEditorStore.getState().undo());
    expect(distance()).toBe(24);
    expect(shadowColor()).toBe('#000000');
  });

  it('a tick after clearHistory or a same-document reload starts from the current document', () => {
    renderInspectorWithDropShadow();
    pickTicks(colorInput(), ['#110000']);
    act(() => useEditorStore.getState().clearHistory());
    pickTicks(colorInput(), ['#220000']);
    expect(styleHistoryLabels()).toEqual(['Drop Shadow Color']);
    act(() => useEditorStore.getState().undo());
    expect(shadowColor()).toBe('#110000');

    pickTicks(colorInput(), ['#330000']);
    const reloaded = structuredClone(useEditorStore.getState().document!);
    reloaded.layers.find((l) => l.id === reloaded.activeLayerId)!.opacity = 0.5;
    act(() => useEditorStore.getState().setDocument(reloaded));
    pickTicks(colorInput(), ['#440000']);
    act(() => useEditorStore.getState().undo());
    expect(opacity()).toBe(0.5);
    expect(shadowColor()).toBe('#330000');
  });
});

/**
 * A raster commit still pending (async PBO readback) when a colour tick lands is flushed onto
 * History inside the tick's command. The tick's undo must stop at the post-flush document, never
 * at the pre-flush one, or a single Undo silently deletes the flushed stroke (agy-neon round 2).
 */
describe('Inspector layer-style colour gesture vs pending raster commits', () => {
  function activeLayerName(): string {
    const s = useEditorStore.getState();
    return s.document!.layers.find((l) => l.id === s.document!.activeLayerId)!.name;
  }

  it('undo of the first tick keeps a raster commit flushed by that tick', () => {
    renderInspectorWithDropShadow();
    const layerId = useEditorStore.getState().document!.activeLayerId!;
    let flushedDoc = null as ReturnType<typeof useEditorStore.getState>['document'];
    const unregister = registerPendingRasterCommit(() => {
      useEditorStore.getState().setLayerName(layerId, 'Stroke');
      flushedDoc = useEditorStore.getState().document;
    });
    try {
      pickTicks(colorInput(), ['#110000']);
    } finally {
      unregister();
    }

    expect(flushedDoc).not.toBeNull();
    expect(activeLayerName()).toBe('Stroke');
    expect(shadowColor()).toBe('#110000');
    expect(styleHistoryLabels()).toEqual(['Rename layer', 'Drop Shadow Color']);

    act(() => useEditorStore.getState().undo());
    expect(shadowColor()).toBe('#000000');
    expect(activeLayerName()).toBe('Stroke');
    expect(useEditorStore.getState().document).toBe(flushedDoc);
  });

  it('undo of the first tick keeps a flushed brush-stroke checkpoint', () => {
    renderInspectorWithDropShadow();
    let postStrokeDoc = null as ReturnType<typeof useEditorStore.getState>['document'];
    const unregister = registerPendingRasterCommit(() => {
      useEditorStore.getState().commitCompletedResourceCommand('Brush stroke', () => {}, () => {});
      postStrokeDoc = useEditorStore.getState().document;
    });
    try {
      pickTicks(colorInput(), ['#110000']);
    } finally {
      unregister();
    }

    expect(postStrokeDoc).not.toBeNull();
    expect(styleHistoryLabels()).toEqual(['Brush stroke', 'Drop Shadow Color']);

    act(() => useEditorStore.getState().undo());
    expect(shadowColor()).toBe('#000000');
    expect(documentMatchesHistoryCheckpoint(useEditorStore.getState().document, postStrokeDoc)).toBe(true);
    expect(useEditorStore.getState().document).toBe(postStrokeDoc);
  });

  it('a raster commit queued mid-gesture ends the gesture: one undo reverts only the second tick', () => {
    renderInspectorWithDropShadow();
    const layerId = useEditorStore.getState().document!.activeLayerId!;
    const input = colorInput();
    pickTicks(input, ['#110000']);
    expect(shadowColor()).toBe('#110000');

    let flushedDoc = null as ReturnType<typeof useEditorStore.getState>['document'];
    const unregister = registerPendingRasterCommit(() => {
      useEditorStore.getState().setLayerName(layerId, 'Stroke');
      flushedDoc = useEditorStore.getState().document;
    });
    try {
      pickTicks(input, ['#220000']);
    } finally {
      unregister();
    }

    expect(flushedDoc).not.toBeNull();
    expect(styleHistoryLabels()).toEqual(['Drop Shadow Color', 'Rename layer', 'Drop Shadow Color']);

    act(() => useEditorStore.getState().undo());
    expect(activeLayerName()).toBe('Stroke');
    expect(shadowColor()).toBe('#110000');
    expect(useEditorStore.getState().document).toBe(flushedDoc);
  });
});

describe('Inspector layer-style slider history', () => {
  it('guards the Add picker and parameter gestures while a canvas text draft is open', () => {
    const hasInlineTextDraft = vi.fn(() => true);
    const showToast = vi.fn();
    renderInspectorWithDropShadow({ hasInlineTextDraft, showToast });
    const before = useEditorStore.getState();
    const styles = globalThis.document.querySelector<HTMLElement>('[data-inspector-section="layer-effects"]')!;
    const addStyle = () => {
      fireEvent.click(within(styles).getByRole('button', { name: 'Add' }));
      const search = screen.getByRole('textbox', { name: 'Search layer styles' });
      fireEvent.change(search, { target: { value: 'Stroke' } });
      fireEvent.keyDown(search, { key: 'Enter' });
    };

    addStyle();
    const readout = scrubReadout('Distance');
    stubPointerCapture(readout);
    scrub(readout, [8, 16]);
    expect(hasInlineTextDraft.mock.calls).toEqual(Array.from({ length: 2 }, () => [before.document?.id]));
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);
    expect(showToast.mock.calls.map(call => call.slice(0, 2))).toEqual(Array.from({ length: 2 }, () => [textPlacementCopy.finishCanvasDraft, 'info']));

    hasInlineTextDraft.mockReturnValue(false);
    scrub(readout, [8, 16]);
    addStyle();
    expect(distance()).toBe(12);
    expect(styleHistoryLabels()).toEqual(['Drop Shadow Distance', 'Add Stroke']);
    act(() => useEditorStore.getState().undo());
    act(() => useEditorStore.getState().undo());
    expect(useEditorStore.getState().document).toBe(before.document);
  });

  it('keeps Save Layer Styles disabled after styles disappear and refuses a changed owner at submit', () => {
    renderInspectorWithDropShadow();
    fireEvent.click(screen.getByRole('button', { name: 'Save 1 layer style as a style preset' }));
    let dialog = screen.getByRole('dialog', { name: 'Save Layer Styles Preset' });
    const styleId = useEditorStore.getState().document?.layers
      .find((layer) => layer.id === useEditorStore.getState().activeLayerId)?.styles[0]?.id;
    if (!styleId) throw new Error('Expected a layer style');
    act(() => useEditorStore.getState().deleteLayerStyle(styleId));
    expect(dialog.querySelector<HTMLButtonElement>('button[type="submit"]')?.getAttribute('aria-disabled')).toBe('true');
    expect(dialog.textContent).toContain(STYLE_PRESET_COPY.stale);
    expect(screen.getByRole('dialog', { name: 'Save Layer Styles Preset' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    act(() => useEditorStore.getState().addLayerStyle('drop-shadow'));
    fireEvent.click(screen.getByRole('button', { name: 'Save 1 layer style as a style preset' }));
    dialog = screen.getByRole('dialog', { name: 'Save Layer Styles Preset' });
    const originalCount = useEditorStore.getState().customLayerStylePresets.length;
    fireEvent.click(dialog.querySelector<HTMLButtonElement>('button[type="submit"]') as HTMLButtonElement);
    const saved = useEditorStore.getState().customLayerStylePresets;
    expect(saved).toHaveLength(originalCount + 1);
    expect(saved[saved.length - 1]?.styles).toHaveLength(1);
    expect(screen.getByRole('dialog', { name: STYLE_PRESET_COPY.fxTitle })).toBe(dialog);
    fireEvent.click(screen.getByRole('button', { name: STYLE_PRESET_COPY.done }));

    fireEvent.click(screen.getByRole('button', { name: 'Save 1 layer style as a style preset' }));
    dialog = screen.getByRole('dialog', { name: 'Save Layer Styles Preset' });
    const beforeCount = useEditorStore.getState().customLayerStylePresets.length;
    const submit = dialog.querySelector<HTMLButtonElement>('button[type="submit"]');
    expect(submit).not.toBeNull();
    submit?.addEventListener('click', () => useEditorStore.getState().newDocument(160, 90, 'transparent'), { once: true });
    fireEvent.click(submit as HTMLButtonElement);
    expect(useEditorStore.getState().customLayerStylePresets).toHaveLength(beforeCount);
    expect(screen.queryByRole('dialog', { name: 'Save Layer Styles Preset' })).toBeNull();
  });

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
    expect(styleHistoryLabels()).toEqual(['Drop Shadow Distance']);

    // Undo reaches the pre-drag look, not the penultimate step.
    act(() => {
      useEditorStore.getState().undo();
    });
    expect(distance()).toBe(8);
  });

  it('collapses a held arrow key on the Distance slider into a single undoable entry', () => {
    renderInspectorWithDropShadow();
    const start = distance();
    const slider = screen.getByRole('slider', { name: /Distance/ });
    slider.focus();
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    fireEvent.keyDown(slider, { key: 'ArrowRight', repeat: true });
    fireEvent.keyDown(slider, { key: 'ArrowRight', repeat: true });
    fireEvent.keyUp(slider, { key: 'ArrowRight' });

    expect(distance()).toBe(start + 3);
    expect(styleHistoryLabels()).toHaveLength(1);
    act(() => useEditorStore.getState().undo());
    expect(distance()).toBe(start);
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
    expect(styleHistoryLabels()).toEqual(['Drop Shadow Distance', 'Drop Shadow Distance']);

    // The second drag's undo returns to where the first drag left off.
    act(() => {
      useEditorStore.getState().undo();
    });
    expect(distance()).toBe(afterFirst);
  });

  it('keeps a drag after its numeric control remount as a separate undo entry', () => {
    renderInspectorWithDropShadow();

    let readout = scrubReadout('Distance');
    stubPointerCapture(readout);
    scrub(readout, [8, 16, 24]);
    const afterFirst = distance();

    fireEvent.click(screen.getByRole('button', { name: 'Layer styles 1 style' }));
    fireEvent.click(screen.getByRole('button', { name: 'Layer styles 1 style' }));
    readout = scrubReadout('Distance');
    stubPointerCapture(readout);
    scrub(readout, [8, 16, 32]);

    expect(styleHistoryLabels()).toEqual(['Drop Shadow Distance', 'Drop Shadow Distance']);
    act(() => useEditorStore.getState().undo());
    expect(distance()).toBe(afterFirst);
    act(() => useEditorStore.getState().undo());
    expect(distance()).toBe(8);
  });

  it('settles exact typed numbers once on blur or Enter and cancels Escape without history', () => {
    renderInspectorWithDropShadow();
    const opacity = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Drop Shadow Opacity' });
    const angle = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Drop Shadow Angle' });

    fireEvent.focus(opacity);
    fireEvent.change(opacity, { target: { value: '37' } });
    expect(styleParams().opacity).not.toBe(0.37);
    expect(styleHistoryLabels()).toEqual([]);
    fireEvent.blur(opacity);
    expect(styleParams().opacity).toBe(0.37);
    expect(styleHistoryLabels()).toEqual(['Drop Shadow Opacity']);

    angle.focus();
    fireEvent.change(angle, { target: { value: '-45' } });
    expect(styleParams().angle).not.toBe(-45);
    fireEvent.keyDown(angle, { key: 'Enter' });
    expect(styleParams().angle).toBe(-45);
    expect(styleHistoryLabels()).toEqual(['Drop Shadow Opacity', 'Drop Shadow Angle']);

    opacity.focus();
    fireEvent.change(opacity, { target: { value: '72' } });
    fireEvent.keyDown(opacity, { key: 'Escape' });
    expect(styleParams().opacity).toBe(0.37);
    expect(styleHistoryLabels()).toHaveLength(2);
    fireEvent.focus(opacity);
    fireEvent.change(opacity, { target: { value: '37' } });
    fireEvent.blur(opacity);
    expect(styleHistoryLabels()).toHaveLength(2);
  });

  it('gives a double-click reset its own entry rather than merging it into the previous drag', () => {
    renderInspectorWithDropShadow();

    const readout = scrubReadout('Distance');
    stubPointerCapture(readout);
    scrub(readout, [8, 16, 24]);
    expect(distance()).toBe(14);

    fireEvent.doubleClick(scrubReadout('Distance'));

    expect(distance()).toBe(8);
    expect(styleHistoryLabels()).toEqual(['Drop Shadow Distance', 'Drop Shadow Distance']);
  });

  it('shows each number once, and brightens the name only while it is off its default', () => {
    renderInspectorWithDropShadow();
    expect(globalThis.document.querySelector('[data-scrub-readout="Distance"]')).toBeNull();
    const name = scrubReadout('Distance');
    expect(name.hasAttribute('data-edited')).toBe(false);
    stubPointerCapture(name);
    scrub(name, [8, 16]);
    expect(name.hasAttribute('data-edited')).toBe(true);
    fireEvent.doubleClick(name);
    expect(name.hasAttribute('data-edited')).toBe(false);
  });

  it('Escape during a drag restores the start value and leaves no entry; ending where it began leaves none either', () => {
    renderInspectorWithDropShadow();
    const name = scrubReadout('Distance');
    stubPointerCapture(name);
    fireEvent.pointerDown(name, { pointerId: 1, clientX: 0, button: 0, buttons: 1 });
    fireEvent.pointerMove(name, { pointerId: 1, clientX: 40, buttons: 1 });
    expect(distance()).toBe(18);
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.pointerUp(name, { pointerId: 1, clientX: 40 });
    expect(distance()).toBe(8);
    expect(styleHistoryLabels()).toEqual([]);

    scrub(name, [40, 0]);
    expect(distance()).toBe(8);
    expect(styleHistoryLabels()).toEqual([]);
  });

  it('an edit that lands mid-drag survives Undo of the rest of the drag', () => {
    renderInspectorWithDropShadow();
    const name = scrubReadout('Distance');
    stubPointerCapture(name);
    fireEvent.pointerDown(name, { pointerId: 1, clientX: 0, button: 0, buttons: 1 });
    fireEvent.pointerMove(name, { pointerId: 1, clientX: 8, buttons: 1 });
    const layerId = useEditorStore.getState().document!.activeLayerId!;
    act(() => useEditorStore.getState().setLayerOpacity(layerId, 0.25));
    fireEvent.pointerMove(name, { pointerId: 1, clientX: 40, buttons: 1 });
    fireEvent.pointerUp(name, { pointerId: 1, clientX: 40 });
    act(() => useEditorStore.getState().undo());
    expect(distance()).toBe(10);
    expect(useEditorStore.getState().document!.layers.find((layer) => layer.id === layerId)!.opacity).toBe(0.25);
  });

  it('resets a color by its name in one entry', () => {
    renderInspectorWithDropShadow();
    pickTicks(colorInput(), ['#110000']);
    closePicker(colorInput());
    fireEvent.doubleClick(scrubReadout('Color'));
    expect(shadowColor()).toBe('#000000');
    expect(styleHistoryLabels()).toHaveLength(2);
    fireEvent.doubleClick(scrubReadout('Color'));
    expect(styleHistoryLabels()).toHaveLength(2);
  });

  it('hides and shows in the words the Adjust rows use', () => {
    renderInspectorWithDropShadow();
    fireEvent.click(screen.getByRole('button', { name: 'Hide Drop Shadow' }));
    expect(screen.getByRole('region', { name: 'Drop Shadow layer style' }).textContent).toContain('Hidden');
    fireEvent.click(screen.getByRole('button', { name: /^Show 1 layer style on / }));
    expect(styleHistoryLabels()).toEqual(['Hide Drop Shadow', 'Show layer styles']);
    expect(screen.getByRole('button', { name: /^Hide 1 layer style on / })).toBeTruthy();
  });
});
