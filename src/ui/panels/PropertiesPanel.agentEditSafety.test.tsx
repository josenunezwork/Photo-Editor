// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_INSPECTOR_DISCLOSURE_PREFS, persistInspectorDisclosurePrefs } from '@/lib/shell/panelDockView';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { PropertiesPanel } from './PropertiesPanel';
import { createDocument } from '@/model/Document';
import { createRasterLayer, createTextContent, type TextContent } from '@/model/Layer';
import type { LayerResourceBridge } from '@/state/editorStore';
import { SELECTED_TEXT_FORMAT_COPY } from './properties/selectedTextFormattingCopy';
import { TEXT_FORMAT_COPY } from './text-format-lazy/textFormatCopy';

vi.mock('@/lib/text/text', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/text/text')>(),
  // jsdom has no canvas text metrics. Ink reported inside the layer's source keeps the edit on the
  // same-size install path, which is the one this file's resource bridge implements.
  measureTextInkBounds: vi.fn((text: TextContent) => ({ left: text.x, top: text.y, right: text.x + 20, bottom: text.y + 8 })),
  renderTextToPixels: vi.fn((_text: TextContent, width: number, height: number) => new Uint8Array(width * height * 4)),
}));

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  persistInspectorDisclosurePrefs(DEFAULT_INSPECTOR_DISCLOSURE_PREFS);
  useEditorStore.getState().setDocument(null);
});
afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
  useEditorStore.getState().setResourceBridge(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function setup() {
  useEditorStore.getState().newDocument(40, 30, 'transparent');
  useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
  useEditorStore.getState().addEffectToActiveLayer('vibrance');
  const doc = useEditorStore.getState().document!;
  const layerId = doc.activeLayerId!;
  const [brightness, vibrance] = doc.layers.find(layer => layer.id === layerId)!.effects;
  useEditorStore.getState().clearHistory();
  render(<CanvasActionsProvider><TooltipProvider><PropertiesPanel /></TooltipProvider></CanvasActionsProvider>);
  const effect = (id: string) => useEditorStore.getState().document!.layers
    .find(layer => layer.id === layerId)!.effects.find(node => node.id === id)!;
  return { brightnessId: brightness!.id, vibranceId: vibrance!.id, effect };
}

const history = () => useEditorStore.getState().history.undoStack;

describe('PropertiesPanel effect edit safety', () => {
  it('commits one keyboard step as one history entry, and restores exact values on undo and redo', () => {
    const fixture = setup();
    const slider = screen.getByRole('slider', { name: 'Vibrance' });
    const original = fixture.effect(fixture.vibranceId).params.vibrance;
    slider.focus();
    expect(history()).toHaveLength(0);
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    const changed = fixture.effect(fixture.vibranceId).params.vibrance;
    expect(changed).not.toBe(original);
    expect(history()).toHaveLength(1);
    expect(history()[0]?.label).toBe('Vibrance: Vibrance');
    expect(fixture.effect(fixture.brightnessId).params.brightness).toBe(0);
    act(() => useEditorStore.getState().undo());
    expect(fixture.effect(fixture.vibranceId).params.vibrance).toBe(original);
    act(() => useEditorStore.getState().redo());
    expect(fixture.effect(fixture.vibranceId).params.vibrance).toBe(changed);
  });

  it('cancels a live drag preview with Escape without creating history', () => {
    class TestPointerEvent extends MouseEvent {
      pointerId: number;
      constructor(type: string, init: MouseEventInit & { pointerId?: number } = {}) { super(type, init); this.pointerId = init.pointerId ?? 0; }
    }
    vi.stubGlobal('PointerEvent', TestPointerEvent);
    Element.prototype.setPointerCapture = vi.fn();
    Element.prototype.releasePointerCapture = vi.fn();
    Element.prototype.hasPointerCapture = vi.fn(() => true);
    const fixture = setup();
    const slider = screen.getByRole('slider', { name: 'Vibrance' });
    const original = fixture.effect(fixture.vibranceId).params.vibrance;
    fireEvent.pointerDown(slider, { pointerId: 1, button: 0, clientX: 100 });
    fireEvent.pointerMove(slider, { pointerId: 1, clientX: 140 });
    expect(fixture.effect(fixture.vibranceId).params.vibrance).not.toBe(original);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(fixture.effect(fixture.vibranceId).params.vibrance).toBe(original);
    expect(history()).toHaveLength(0);
    vi.unstubAllGlobals();
  });

  it('discards an uncommitted numeric value on Escape without changing the document or history', () => {
    const fixture = setup();
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Vibrance' }), { key: 'Enter' });
    const input = screen.getByLabelText('Vibrance value') as HTMLInputElement;
    input.focus();
    fireEvent.change(input, { target: { value: '0.8' } });
    expect(fixture.effect(fixture.vibranceId).params.vibrance).toBe(0);
    fireEvent.keyDown(input, { key: 'Escape' });
    fireEvent.blur(input);
    expect(screen.queryByLabelText('Vibrance value')).toBeNull();
    expect(fixture.effect(fixture.vibranceId).params.vibrance).toBe(0);
    expect(history()).toHaveLength(0);
  });
  it('commits a typed effect value on Enter as one reversible change', () => {
    const fixture = setup();
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Vibrance' }), { key: 'Enter' });
    const input = screen.getByLabelText('Vibrance value') as HTMLInputElement;
    input.focus();
    fireEvent.change(input, { target: { value: '0.35' } });
    expect(fixture.effect(fixture.vibranceId).params.vibrance).toBe(0);
    expect(history()).toHaveLength(0);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(fixture.effect(fixture.vibranceId).params.vibrance).toBe(0.35);
    expect(history()).toHaveLength(1);
    act(() => useEditorStore.getState().undo());
    expect(fixture.effect(fixture.vibranceId).params.vibrance).toBe(0);
    act(() => useEditorStore.getState().redo());
    expect(fixture.effect(fixture.vibranceId).params.vibrance).toBe(0.35);
  });

  it('formats a selected text span in one undoable history command', async () => {
    const layer = createRasterLayer({ id: 'text', name: 'Text', width: 80, height: 40 });
    layer.text = { ...createTextContent(80, 40), content: 'Hello world', runs: [{ start: 0, end: 11, style: { color: '#ff0000' } }] };
    useEditorStore.getState().setDocument(createDocument({ name: 'Text', width: 80, height: 40, layers: [layer], activeLayerId: layer.id }));
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    useEditorStore.getState().setHubOpen(false);
    useEditorStore.getState().focusPanel('properties');
    const original = new Uint8Array(80 * 40 * 4).fill(117);
    const sources = new Map<string, Uint8Array>([[layer.id, original.slice()]]);
    const copy = vi.fn((sourceId: string, targetId: string) => {
      const source = sources.get(sourceId);
      if (!source) return false;
      sources.set(targetId, source.slice());
      return true;
    });
    const restore = vi.fn((sourceId: string, targetId: string) => {
      const source = sources.get(sourceId);
      if (!source) return false;
      sources.set(targetId, source.slice());
      return true;
    });
    const install = vi.fn<NonNullable<LayerResourceBridge['replaceLayerPixelsChecked']>>((target, _width, _height, pixels) => {
      sources.set(target.id, pixels.slice());
      return true;
    });
    useEditorStore.getState().setResourceBridge({
      copyLayerChecked: copy, restoreLayerChecked: restore, replaceLayerPixelsChecked: install,
      disposeBackup: (id: string) => { sources.delete(id); }, captureHistogram: () => null,
    } as unknown as LayerResourceBridge);
    useEditorStore.getState().clearHistory();
    render(<CanvasActionsProvider><TooltipProvider><PropertiesPanel /></TooltipProvider></CanvasActionsProvider>);
    const input = screen.getByRole('textbox', { name: 'Text layer content' }) as HTMLTextAreaElement;
    input.focus();
    input.setSelectionRange(0, 5);
    fireEvent.pointerDown(screen.getByRole('button', { name: SELECTED_TEXT_FORMAT_COPY.launch }));
    fireEvent.click(screen.getByRole('button', { name: SELECTED_TEXT_FORMAT_COPY.launch }));
    fireEvent.click(await screen.findByRole('button', { name: TEXT_FORMAT_COPY.bold }));
    fireEvent.click(screen.getByRole('button', { name: TEXT_FORMAT_COPY.apply }));
    const text = () => useEditorStore.getState().document!.layers[0]!.text!;
    expect(text().content).toBe('Hello world');
    expect(text().runs).toEqual([
      { start: 0, end: 5, style: { color: '#ff0000', fontWeight: 700 } },
      { start: 5, end: 11, style: { color: '#ff0000' } },
    ]);
    expect(history()).toHaveLength(1);
    expect(copy).toHaveBeenCalledOnce();
    const edited = sources.get(layer.id)!.slice();
    expect(edited).not.toEqual(original);
    act(() => useEditorStore.getState().undo());
    expect(text().runs).toEqual([{ start: 0, end: 11, style: { color: '#ff0000' } }]);
    expect(sources.get(layer.id)).toEqual(original);
    expect(history()).toHaveLength(0);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(1);
    act(() => useEditorStore.getState().redo());
    expect(text().runs?.[0]?.style.fontWeight).toBe(700);
    expect(sources.get(layer.id)).toEqual(edited);
    expect(history()).toHaveLength(1);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(0);
    expect(install).toHaveBeenCalledTimes(2);
    expect(restore).toHaveBeenCalledOnce();
  });
});
