// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_INSPECTOR_DISCLOSURE_PREFS,
  persistInspectorDisclosurePrefs,
} from '@/lib/shell/panelDock';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

import { PropertiesPanel } from './PropertiesPanel';
import {
  ADJUSTMENT_PICKER_ACTIVE_OPTION_ID,
  LAYER_STYLE_PICKER_ACTIVE_OPTION_ID,
  LUT_IMPORT_ACTION_LABEL,
  LUT_IMPORT_UNAVAILABLE_TOOLTIP,
} from './properties/addPickerCopy';

function renderInspector(): void {
  render(
    <CanvasActionsProvider>
      <TooltipProvider>
        <PropertiesPanel />
      </TooltipProvider>
    </CanvasActionsProvider>,
  );
}

function activeLayer() {
  const layer = useEditorStore.getState().document?.layers.find((candidate) => candidate.id === useEditorStore.getState().activeLayerId);
  if (!layer) throw new Error('Expected an active layer.');
  return layer;
}

beforeEach(() => {
  persistInspectorDisclosurePrefs(DEFAULT_INSPECTOR_DISCLOSURE_PREFS);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  });
  Object.defineProperty(Element.prototype, 'scrollIntoView', {
    configurable: true,
    value: () => undefined,
  });
  useEditorStore.getState().setDocument(null);
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Inspector Add pickers', () => {
  it('announces its keyboard-active adjustment while the search field retains focus and Enter adds that exact effect', () => {
    useEditorStore.getState().newDocument(160, 90, 'transparent');
    renderInspector();

    const effects = globalThis.document.querySelector('[data-inspector-primary="effects"]');
    if (!(effects instanceof HTMLElement)) throw new Error('Expected the effects card.');

    fireEvent.click(within(effects).getByRole('button', { name: 'Add' }));
    expect(screen.getByRole('dialog', { name: 'Add adjustment' })).toBeTruthy();
    const search = screen.getByRole('searchbox', { name: 'Search adjustments' });

    expect(search.getAttribute('aria-describedby')).toBe(ADJUSTMENT_PICKER_ACTIVE_OPTION_ID);
    search.focus();
    expect(globalThis.document.activeElement).toBe(search);
    const initialAnnouncement = globalThis.document.getElementById(ADJUSTMENT_PICKER_ACTIVE_OPTION_ID);
    expect(initialAnnouncement?.textContent).toMatch(/1 of \d+\./u);

    fireEvent.change(search, { target: { value: 'Vibrance' } });
    fireEvent.keyDown(search, { key: 'ArrowDown' });

    expect(globalThis.document.activeElement).toBe(search);
    const announced = globalThis.document.getElementById(ADJUSTMENT_PICKER_ACTIVE_OPTION_ID)?.textContent ?? '';
    expect(announced).toMatch(/^Vibrance, 2 of 2\./u);

    fireEvent.keyDown(search, { key: 'Enter' });

    expect(activeLayer().effects.at(-1)?.type).toBe('vibrance');
    // The effect toolbar reports the change; Edit › Undo (no toolbar Undo button) takes it back.
    expect(screen.queryByRole('button', { name: 'Undo Vibrance' })).toBeNull();
    act(() => useEditorStore.getState().undo());
    expect(activeLayer().effects).toHaveLength(0);
    expect(screen.queryByRole('searchbox', { name: 'Search adjustments' })).toBeNull();
  });

  it('hands focus to the adjustment it added instead of the Add button', async () => {
    useEditorStore.getState().newDocument(160, 90, 'transparent');
    renderInspector();
    const add = within(globalThis.document.querySelector<HTMLElement>('[data-inspector-primary="effects"]')!).getByRole('button', { name: 'Add' });
    fireEvent.click(add);
    const search = screen.getByRole('searchbox', { name: 'Search adjustments' });
    fireEvent.change(search, { target: { value: 'Vibrance' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    const layer = activeLayer();
    expect(useEditorStore.getState().panelDockFocusRequest?.target).toEqual({
      kind: 'effect', documentId: useEditorStore.getState().document!.id, layerId: layer.id, nodeId: layer.effects.at(-1)!.id, firstControl: true,
    });
    await act(() => new Promise((resolve) => { setTimeout(resolve, 20); }));
    expect(globalThis.document.activeElement).not.toBe(add);

    // Closing without adding still gives focus back to the button.
    fireEvent.click(add);
    fireEvent.keyDown(screen.getByRole('searchbox', { name: 'Search adjustments' }), { key: 'Escape' });
    fireEvent.keyDown(globalThis.document.activeElement ?? globalThis.document.body, { key: 'Escape' });
    await waitFor(() => expect(globalThis.document.activeElement).toBe(add));
  });

  it('counts the looks once: on the row at rest, in the field while searching', () => {
    useEditorStore.getState().newDocument(160, 90, 'transparent');
    persistInspectorDisclosurePrefs({ ...DEFAULT_INSPECTOR_DISCLOSURE_PREFS, looks: true });
    renderInspector();
    const looks = globalThis.document.querySelector<HTMLElement>('[data-inspector-section="looks"]')!;
    expect(within(looks).getByText(/^\d+ looks$/u)).toBeTruthy();
    expect(within(looks).queryByText(/^\d+\/\d+$/u)).toBeNull();
    fireEvent.change(within(looks).getByRole('searchbox', { name: 'Search look presets' }), { target: { value: 'Vivid' } });
    expect(within(looks).getByText(/^\d+\/\d+$/u)).toBeTruthy();
  });

  it('names the picker for adjustments, keeps the three header controls at 28 px, and puts Import 3D LUT below the results', () => {
    useEditorStore.getState().newDocument(160, 90, 'transparent');
    // The eye and Solo join Add once there is an adjustment to act on.
    useEditorStore.getState().addEffectToActiveLayer('exposure');
    renderInspector();
    const effects = globalThis.document.querySelector('[data-inspector-primary="effects"]');
    if (!(effects instanceof HTMLElement)) throw new Error('Expected the effects card.');

    const add = within(effects).getByRole('button', { name: 'Add' });
    expect(add.className).toContain('h-7');
    expect(add.className).not.toContain('min-h-8');
    expect(effects.querySelector('[data-effect-solo-control]')!.className).toContain('h-7');
    expect(effects.querySelector('[data-effect-solo-control]')!.parentElement!.firstElementChild!.className).toContain('h-7');

    fireEvent.click(add);
    const search = screen.getByRole('searchbox', { name: 'Search adjustments' });
    expect(search.getAttribute('placeholder')).toBe('Search adjustments…');
    fireEvent.change(search, { target: { value: 'Vib' } });
    expect(within(search.parentElement!).getByRole('button', { name: 'Clear Search' })).toBeTruthy();
    const results = globalThis.document.querySelector('[data-add-picker-results="adjustments"]')!;
    const importButton = screen.getByRole('button', { name: LUT_IMPORT_ACTION_LABEL });
    expect(search.compareDocumentPosition(importButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(results.compareDocumentPosition(importButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('uses the same announced keyboard pattern for layer styles', () => {
    useEditorStore.getState().newDocument(160, 90, 'transparent');
    renderInspector();

    fireEvent.click(screen.getByRole('button', { name: 'Layer styles 0 styles' }));
    const styles = globalThis.document.querySelector('[data-inspector-section="layer-effects"]');
    if (!(styles instanceof HTMLElement)) throw new Error('Expected the layer styles section.');

    fireEvent.click(within(styles).getByRole('button', { name: 'Add' }));
    expect(screen.getByRole('dialog', { name: 'Add layer style' })).toBeTruthy();
    const search = screen.getByRole('textbox', { name: 'Search layer styles' });
    search.focus();
    fireEvent.change(search, { target: { value: 'Stroke' } });
    fireEvent.keyDown(search, { key: 'ArrowDown' });

    expect(search.getAttribute('aria-describedby')).toBe(LAYER_STYLE_PICKER_ACTIVE_OPTION_ID);
    expect(globalThis.document.activeElement).toBe(search);
    expect(globalThis.document.getElementById(LAYER_STYLE_PICKER_ACTIVE_OPTION_ID)?.textContent).toMatch(/^Stroke, 1 of 1\./u);

    fireEvent.keyDown(search, { key: 'Enter' });

    expect(activeLayer().styles?.[0]?.type).toBe('stroke');
  });

  it('keeps the LUT import reason focusable on groups and never opens their file picker', async () => {
    useEditorStore.getState().newDocument(160, 90, 'transparent');
    useEditorStore.getState().addGroup({ name: 'Retouch group' });
    const inputClick = vi.spyOn(HTMLInputElement.prototype, 'click');
    renderInspector();

    const effects = globalThis.document.querySelector('[data-inspector-primary="effects"]');
    if (!(effects instanceof HTMLElement)) throw new Error('Expected the effects card.');

    fireEvent.click(within(effects).getByRole('button', { name: 'Add' }));
    const importButton = screen.getByRole('button', { name: LUT_IMPORT_ACTION_LABEL });

    expect(importButton.getAttribute('aria-disabled')).toBe('true');
    importButton.focus();
    expect(globalThis.document.activeElement).toBe(importButton);
    fireEvent.pointerMove(importButton, { pointerType: 'mouse' });
    await waitFor(() => expect(screen.getByRole('tooltip').textContent).toBe(LUT_IMPORT_UNAVAILABLE_TOOLTIP));
    fireEvent.click(importButton);
    expect(inputClick).not.toHaveBeenCalled();
  });

  it('opens the LUT picker for an eligible adjustment layer', () => {
    useEditorStore.getState().newDocument(160, 90, 'transparent');
    useEditorStore.getState().addAdjustmentLayer('curves');
    const inputClick = vi.spyOn(HTMLInputElement.prototype, 'click');
    renderInspector();

    const effects = globalThis.document.querySelector('[data-inspector-primary="effects"]');
    if (!(effects instanceof HTMLElement)) throw new Error('Expected the effects card.');

    fireEvent.click(within(effects).getByRole('button', { name: 'Add' }));
    fireEvent.click(screen.getByRole('button', { name: 'Import 3D LUT…' }));

    expect(inputClick).toHaveBeenCalledOnce();
  });
});
