// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_INSPECTOR_DISCLOSURE_PREFS, persistInspectorDisclosurePrefs } from '@/lib/shell/panelDockView';
import { FAVORITE_LOOKS_STORAGE_KEY, resetFavoriteLooksForTests } from '@/lib/effect/favoriteLooks';
import type { LookPresetPreviewRequest } from '@/lib/shell/lookPresetPreview';
import { activeLayerOf } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider, useCanvasActionsRegistry, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

import { PropertiesPanel } from './PropertiesPanel';

let frames: FrameRequestCallback[] = [];
const requests: LookPresetPreviewRequest[] = [];
const actions = {
  previewEffectSolo: () => true,
  previewLookPreset: (request: LookPresetPreviewRequest) => { requests.push(request); return true; },
} as unknown as CanvasActions;

beforeEach(() => {
  frames = [];
  requests.length = 0;
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
  vi.stubGlobal('cancelAnimationFrame', () => {});
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  localStorage.clear();
  resetFavoriteLooksForTests();
  persistInspectorDisclosurePrefs(DEFAULT_INSPECTOR_DISCLOSURE_PREFS);
  useEditorStore.setState({ customPresets: [] });
  useEditorStore.getState().newDocument(40, 30, 'transparent');
});
afterEach(() => {
  cleanup();
  useEditorStore.setState({ customPresets: [] });
  useEditorStore.getState().setDocument(null);
  vi.unstubAllGlobals();
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
});

function Publisher() {
  const registry = useCanvasActionsRegistry();
  useLayoutEffect(() => registry.setActions(actions), [registry]);
  return null;
}
function renderPanel() {
  render(<CanvasActionsProvider><Publisher /><TooltipProvider><PropertiesPanel /></TooltipProvider></CanvasActionsProvider>);
}
function runFrames() {
  act(() => { const due = frames; frames = []; due.forEach(frame => frame(0)); });
}
function look(id: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(`[data-look-preset-id="${id}"]`);
  if (!element) throw new Error('Expected the look ' + id);
  return element;
}
const effects = () => activeLayerOf(useEditorStore.getState().document)!.effects;
const undoSteps = () => useEditorStore.getState().history.undoStack.length;

describe('Look strength', () => {
  it('shows the last look tried while it moves, applies it with Enter, and undoes in one step', () => {
    renderPanel();
    act(() => look('vivid').focus());
    const strength = screen.getByRole('slider', { name: 'Look strength' });
    act(() => strength.focus());
    expect(requests.at(-1)).toMatchObject({ kind: 'hide', presetId: 'vivid' });

    fireEvent.keyDown(strength, { key: 'ArrowLeft', shiftKey: true });
    runFrames();
    expect(requests.at(-1)).toMatchObject({ kind: 'show', preset: { id: 'vivid' }, strength: 0.9 });

    const before = undoSteps();
    fireEvent.keyDown(strength, { key: 'Enter' });
    expect(undoSteps()).toBe(before + 1);
    expect(effects().map(effect => effect.opacity)).toEqual([0.9, 0.9]);
    act(() => useEditorStore.getState().undo());
    expect(effects()).toEqual([]);
  });

  it('shows no second copy of a look that was just applied', () => {
    renderPanel();
    act(() => look('vivid').focus());
    fireEvent.click(look('vivid'));
    requests.length = 0;
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Look strength' }), { key: 'ArrowLeft' });
    runFrames();
    expect(requests.filter(request => request.kind === 'show')).toEqual([]);
  });
});

describe('Looks grid', () => {
  const shown = () => requests.at(-1);
  const order = () => [...document.querySelectorAll<HTMLElement>('[data-look-preset-id]')].map(element => element.dataset.lookPresetId);

  it('tries looks with the arrow keys, applies with Enter, and is one Tab stop', () => {
    renderPanel();
    const [first, second, third, fourth] = order();
    expect(document.querySelectorAll('[data-look-preset-id][tabindex="0"]')).toHaveLength(1);
    act(() => look(first!).focus());
    fireEvent.keyDown(look(first!), { key: 'ArrowRight' });
    expect(document.activeElement).toBe(look(second!));
    expect(shown()).toMatchObject({ kind: 'show', preset: { id: second } });
    fireEvent.keyDown(look(second!), { key: 'ArrowDown' });
    expect(shown()).toMatchObject({ kind: 'show', preset: { id: fourth } });
    fireEvent.keyDown(look(fourth!), { key: 'ArrowLeft' });
    expect(shown()).toMatchObject({ kind: 'show', preset: { id: third } });
    expect(look(third!).tabIndex).toBe(0);
    expect(document.querySelectorAll('[data-look-preset-id][tabindex="0"]')).toHaveLength(1);
    expect(effects()).toEqual([]);
    fireEvent.click(look(third!));
    expect(undoSteps()).toBe(1);
  });

  it('goes from search to the first match and back without applying anything', () => {
    renderPanel();
    const search = screen.getByRole('searchbox', { name: 'Search look presets' });
    fireEvent.change(search, { target: { value: 'sepia' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(document.activeElement).toBe(look('sepia'));
    expect(shown()).toMatchObject({ kind: 'show', preset: { id: 'sepia' } });
    expect(effects()).toEqual([]);
    fireEvent.keyDown(look('sepia'), { key: 'ArrowUp' });
    expect(document.activeElement).toBe(search);
    expect(shown()).toMatchObject({ kind: 'hide', presetId: 'sepia' });
  });

  it('puts a starred look first, remembers it, keeps focus on the star, and previews nothing', () => {
    renderPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Add “Sepia” to Favorites' }));
    expect(order()[0]).toBe('sepia');
    expect(order().filter(id => id === 'sepia')).toHaveLength(1);
    expect(JSON.parse(localStorage.getItem(FAVORITE_LOOKS_STORAGE_KEY)!)).toEqual(['sepia']);
    const star = screen.getByRole('button', { name: 'Remove “Sepia” from Favorites' });
    expect(document.activeElement).toBe(star);
    expect(requests.filter(request => request.kind === 'show')).toEqual([]);
    fireEvent.click(star);
    expect(document.querySelector('[data-look-group="favorites"]')).toBeNull();
  });
});

describe('Saved looks', () => {
  const save = (id: string, label: string) =>
    act(() => { useEditorStore.getState().saveLookPreset({ id, label, nodes: [{ type: 'vibrance', params: { vibrance: 0.2 } }] }); });
  const labels = () => useEditorStore.getState().customPresets.map(preset => preset.label);
  const choose = async (label: string, item: string) => {
    fireEvent.keyDown(screen.getByRole('button', { name: `More for “${label}”` }), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitem', { name: item }));
  };

  it('renames in place: Enter saves and returns to the look, Esc keeps the old name', async () => {
    renderPanel();
    save('mine', 'Warm');
    await choose('Warm', 'Rename…');
    const field = await screen.findByRole<HTMLInputElement>('textbox', { name: 'New name for “Warm”' });
    expect(document.activeElement).toBe(field);
    fireEvent.change(field, { target: { value: 'Vivid' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    // A built-in look already has this name.
    expect(labels()).toEqual(['Vivid 2']);
    expect(document.activeElement).toBe(look('mine'));
    expect(requests.filter(request => request.kind === 'show')).toEqual([]);

    await choose('Vivid 2', 'Rename…');
    const again = await screen.findByRole('textbox', { name: 'New name for “Vivid 2”' });
    fireEvent.change(again, { target: { value: 'Other' } });
    fireEvent.keyDown(again, { key: 'Escape' });
    expect(labels()).toEqual(['Vivid 2']);
    expect(document.activeElement).toBe(look('mine'));
  });

  it('duplicates with the name open, and says why a refused rename kept the old one', async () => {
    renderPanel();
    save('mine', 'Warm');
    await choose('Warm', 'Duplicate');
    const field = await screen.findByRole('textbox', { name: 'New name for “Warm Copy”' });
    expect(labels()).toEqual(['Warm', 'Warm Copy']);
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('full'); });
    fireEvent.change(field, { target: { value: 'Cool' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(screen.getByRole('alert').textContent).toContain('The name was not changed.');
    expect(labels()).toEqual(['Warm', 'Warm Copy']);
    write.mockRestore();
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(labels()).toEqual(['Warm', 'Cool']);
  });

  it('asks before deleting, says why a refused delete stayed, and lands on search after', async () => {
    renderPanel();
    save('mine', 'Warm');
    await choose('Warm', 'Delete…');
    const confirm = await screen.findByRole('button', { name: 'Delete Effect Preset' });
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('full'); });
    fireEvent.click(confirm);
    expect((await screen.findByRole('alert')).textContent).toContain('The browser would not save it.');
    expect(labels()).toEqual(['Warm']);
    write.mockRestore();
    fireEvent.click(confirm);
    await waitFor(() => { expect(labels()).toEqual([]); });
    await waitFor(() => { runFrames(); expect(document.activeElement).toBe(screen.getByRole('searchbox', { name: 'Search look presets' })); });
  });
});

describe('Save Effect Preset', () => {
  const openSave = () => {
    act(() => useEditorStore.getState().addEffectToActiveLayer('vibrance'));
    renderPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Save 1 effect as an effect preset' }));
    return screen.getByRole<HTMLInputElement>('textbox', { name: 'Name' });
  };

  it('opens with the name ready to type over, then closes onto the saved look without trying it', async () => {
    const name = openSave();
    await waitFor(() => { expect(name.selectionEnd).toBe(name.value.length); });
    expect(name.selectionStart).toBe(0);
    expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull();
    fireEvent.change(name, { target: { value: 'Shop Warm' } });
    fireEvent.submit(name.form!);
    expect(screen.queryByRole('dialog')).toBeNull();
    const saved = useEditorStore.getState().customPresets[0]!;
    expect(saved.label).toBe('Shop Warm');
    expect(document.querySelector('[data-look-group="saved"]')?.contains(look(saved.id))).toBe(true);
    expect(requests.filter(request => request.kind === 'show')).toEqual([]);
  });

  it('stays open with Retry Save when the browser refuses the save', () => {
    const name = openSave();
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('full'); });
    fireEvent.submit(name.form!);
    expect(screen.getByRole('button', { name: 'Retry Save' })).not.toBeNull();
    expect(screen.getByText('The browser would not save it.')).not.toBeNull();
    write.mockRestore();
    fireEvent.submit(name.form!);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(useEditorStore.getState().customPresets).toHaveLength(1);
  });
});

describe('Look hover', () => {
  function hoverVividAt(clientY: number) {
    vi.useFakeTimers();
    try {
      renderPanel();
      const chip = look('vivid');
      // Chips sit on half pixels; the browser hit-tests whole ones, so the first position can be just above the box.
      vi.spyOn(chip, 'getBoundingClientRect').mockReturnValue(new DOMRect(1298.25, 726.5, 130, 28));
      fireEvent(chip, Object.assign(new MouseEvent('pointerover', { bubbles: true, clientX: 1321.77, clientY }), { pointerType: 'mouse' }));
      runFrames();
      act(() => { vi.advanceTimersByTime(200); });
      return chip.getAttribute('data-look-previewing');
    } finally {
      vi.useRealTimers();
    }
  }

  it('shows the preview when the pointer enters on the edge pixel, a fraction outside the box', () => {
    expect(hoverVividAt(726.45)).toBe('true');
  });

  it('ends the hover when the chip is no longer under the pointer', () => {
    expect(hoverVividAt(700)).not.toBe('true');
  });
});
