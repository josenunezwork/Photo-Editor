// @vitest-environment jsdom
/** The layer-style cards: which are open, the angle dial, and copying a stack to another layer. */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_INSPECTOR_DISCLOSURE_PREFS, persistInspectorDisclosurePrefs } from '@/lib/shell/panelDockView';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

import { LayersPanel } from './LayersPanel';
import { PropertiesPanel } from './PropertiesPanel';
import { dialAngle, layerStyleAngleTurn } from './properties/LayerStyleAngleDial';

class PointerEventPolyfill extends MouseEvent {
  readonly pointerId: number;
  constructor(type: string, init: MouseEventInit & { pointerId?: number } = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 0;
  }
}
vi.stubGlobal('PointerEvent', PointerEventPolyfill);

const store = () => useEditorStore.getState();
const activeStyles = () => store().document!.layers.find((layer) => layer.id === store().document!.activeLayerId)!.styles;
const labels = () => store().history.undoStack.map((entry) => entry.label);
const card = (name: string) => screen.getByRole('button', { name: name + ' settings' });
const scrolled = vi.fn();

function renderStyles(...types: Parameters<ReturnType<typeof store>['addLayerStyle']>[0][]): void {
  store().newDocument(160, 90, 'transparent');
  for (const type of types) store().addLayerStyle(type);
  render(<CanvasActionsProvider><TooltipProvider><PropertiesPanel /></TooltipProvider></CanvasActionsProvider>);
  fireEvent.click(screen.getByRole('button', { name: /^Layer styles \d/ }));
  act(() => store().clearHistory());
}

beforeEach(() => {
  scrolled.mockReset();
  Object.defineProperty(Element.prototype, 'scrollIntoView', {
    configurable: true, value(this: HTMLElement) { scrolled(this.dataset.layerStyleCard); },
  });
  persistInspectorDisclosurePrefs(DEFAULT_INSPECTOR_DISCLOSURE_PREFS);
  useEditorStore.setState({ layerStyleClipboard: null, panelDockFocusRequest: null });
  store().setDocument(null);
});
afterEach(() => {
  cleanup();
  store().setDocument(null);
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
});

describe('layer-style cards', () => {
  it('opens on the newest style and folds the rest to a summary with Hide and Delete still at hand', () => {
    renderStyles('drop-shadow', 'stroke');

    expect(card('Drop Shadow').getAttribute('aria-expanded')).toBe('false');
    expect(card('Stroke').getAttribute('aria-expanded')).toBe('true');
    expect(card('Drop Shadow').textContent).toContain('8 px distance');
    expect(screen.queryByRole('slider', { name: 'Drop Shadow Distance' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Delete Drop Shadow' })).toBeTruthy();

    fireEvent.click(card('Drop Shadow'));
    expect(screen.getByRole('slider', { name: 'Drop Shadow Distance' })).toBeTruthy();
    expect(labels()).toEqual([]);
  });

  it('opens and scrolls to a style that arrives, and leaves the cards already open or folded alone', () => {
    renderStyles('drop-shadow', 'stroke');
    fireEvent.click(card('Drop Shadow'));
    fireEvent.click(card('Stroke'));

    act(() => store().addLayerStyle('outer-glow'));

    expect(['Drop Shadow', 'Stroke', 'Outer Glow'].map((name) => card(name).getAttribute('aria-expanded'))).toEqual(['true', 'false', 'true']);
    expect(scrolled).toHaveBeenLastCalledWith(activeStyles()[2]!.id);
  });

  it('puts the presets under the styles already on the layer', () => {
    renderStyles('stroke');
    const search = screen.getByRole('searchbox', { name: 'Search layer style presets' });
    expect(card('Stroke').compareDocumentPosition(search) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('copying styles from the section', () => {
  it('copies this layer’s styles and pastes them over another layer’s in one undoable step', () => {
    renderStyles('drop-shadow', 'stroke');
    expect(screen.queryByRole('button', { name: /^Paste/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Copy 2 layer styles' }));
    expect(labels()).toEqual([]);
    expect(screen.getByText('2 layer styles copied.')).toBeTruthy();

    act(() => { store().addLayer(); store().addLayerStyle('outer-glow'); store().clearHistory(); });
    fireEvent.click(screen.getByRole('button', { name: 'Paste 2 layer styles' }));

    expect(activeStyles().map((style) => style.type)).toEqual(['drop-shadow', 'stroke']);
    expect(labels()).toEqual(['Paste layer style']);
    act(() => store().undo());
    expect(activeStyles().map((style) => style.type)).toEqual(['outer-glow']);
  });
});

describe('angle dial', () => {
  const dial = () => {
    const node = document.querySelector<HTMLElement>('[data-layer-style-dial="angle"]');
    if (!node) throw new Error('No dial');
    node.getBoundingClientRect = () => ({ left: 0, top: 0, width: 36, height: 36 }) as DOMRect;
    return node;
  };
  const at = (clientX: number, clientY: number, extra = {}) => ({ pointerId: 1, button: 0, clientX, clientY, ...extra });

  it('points the way the renderer draws: shadows clockwise from the right, gradients counterclockwise', () => {
    const shadow = layerStyleAngleTurn('drop-shadow');
    const gradient = layerStyleAngleTurn('gradient-overlay');
    // Down and to the left on screen (y down).
    expect(dialAngle(-10, 10, shadow, false)).toBe(135);
    expect(dialAngle(-10, 10, gradient, false)).toBe(-135);
    expect(dialAngle(0, -10, gradient, false)).toBe(90);
    expect(dialAngle(10, 2, shadow, true)).toBe(15);
    expect(Object.is(dialAngle(10, -0.001, shadow, false), 0)).toBe(true);
  });

  it('turns one drag into one History entry that undoes to the angle before it', () => {
    renderStyles('drop-shadow');
    const node = dial();
    fireEvent.pointerDown(node, at(36, 18));
    fireEvent.pointerMove(node, at(36, 36));
    fireEvent.pointerMove(node, at(18, 36));
    fireEvent.pointerUp(node, at(18, 36));

    expect(activeStyles()[0]!.params.angle).toBe(90);
    expect(labels()).toEqual(['Drop Shadow Angle']);
    act(() => store().undo());
    expect(activeStyles()[0]!.params.angle).toBe(135);
  });

  it('Escape puts the angle back and leaves no entry', () => {
    renderStyles('drop-shadow');
    const node = dial();
    fireEvent.pointerDown(node, at(36, 18));
    expect(activeStyles()[0]!.params.angle).toBe(0);
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.pointerMove(node, at(18, 36));

    expect(activeStyles()[0]!.params.angle).toBe(135);
    expect(labels()).toEqual([]);
  });

  it('appears only for styles with an angle, and stays out of the accessibility tree', () => {
    renderStyles('stroke');
    expect(document.querySelector('[data-layer-style-dial]')).toBeNull();
    act(() => store().addLayerStyle('bevel-emboss'));
    expect(dial().getAttribute('aria-hidden')).toBe('true');
    expect(within(screen.getByRole('region', { name: 'Bevel & Emboss layer style' })).getAllByRole('slider', { name: 'Bevel & Emboss Angle' })).toHaveLength(1);
  });
});

it('Layers menu: Add Soft Shadow adds it in one step and opens Layer styles; Hide Layer Styles hides it', async () => {
  store().newDocument(160, 90, 'transparent');
  const layerId = store().document!.activeLayerId!;
  act(() => store().clearHistory());
  render(<CanvasActionsProvider><TooltipProvider><LayersPanel /></TooltipProvider></CanvasActionsProvider>);
  const choose = async (name: string) => {
    fireEvent.contextMenu(document.querySelector('[data-layer-id]')!, { clientX: 12, clientY: 12 });
    const trigger = await screen.findByRole('menuitem', { name: 'Layer Styles' });
    fireEvent.keyDown(trigger, { key: 'ArrowRight' });
    fireEvent.click(await screen.findByRole('menuitem', { name }));
  };

  await choose('Add Soft Shadow');
  expect(activeStyles()).toMatchObject([{ type: 'drop-shadow', enabled: true, params: { distance: 6, opacity: 0.45, size: 18 } }]);
  expect(labels()).toEqual(['Apply Soft Shadow']);
  expect(store().panelDockFocusRequest).toMatchObject({ panel: 'properties', target: { kind: 'disclosure', id: 'layer-effects', layerId } });

  await choose('Hide Layer Styles');
  expect(activeStyles().map((style) => style.enabled)).toEqual([false]);
});
