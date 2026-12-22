// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_INSPECTOR_DISCLOSURE_PREFS, persistInspectorDisclosurePrefs } from '@/lib/shell/panelDock';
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
