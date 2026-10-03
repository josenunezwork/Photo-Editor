// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { defaultLevelsMap } from '@/engine/ops/registry';
import { DEFAULT_INSPECTOR_DISCLOSURE_PREFS, persistInspectorDisclosurePrefs } from '@/lib/shell/panelDock';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { PropertiesPanel } from './PropertiesPanel';

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  persistInspectorDisclosurePrefs(DEFAULT_INSPECTOR_DISCLOSURE_PREFS);
  useEditorStore.getState().setDocument(null);
});
afterEach(() => { cleanup(); useEditorStore.getState().setDocument(null); vi.unstubAllGlobals(); });

function renderStoredNode(value: unknown) {
  useEditorStore.getState().newDocument(40, 30, 'transparent');
  const document = useEditorStore.getState().document!;
  // Deliberately emulate legacy storage bypassing the native-archive admitter.
  const node = value as AdjustmentNode;
  useEditorStore.setState({ document: {
    ...document, layers: document.layers.map((layer) => layer.id === document.activeLayerId
      ? { ...layer, effects: [node] } : layer),
  }, selectedEffectId: node.id });
  render(<CanvasActionsProvider><TooltipProvider><PropertiesPanel /></TooltipProvider></CanvasActionsProvider>);
}

it('keeps a selected unknown stored operation visible and removable without opening an editor', () => {
  const type = 'future-operation';
  renderStoredNode({ id: 'unknown', type, params: {}, enabled: true });
  expect(globalThis.document.querySelector('[data-selected-effect-toolbar="unknown"]')?.textContent).toContain(type);
  expect(screen.getByRole('button', { name: 'Select ' + type + ' effect' })).toBeTruthy();
  expect(screen.queryByRole('slider', { name: 'Adjustment or filter opacity' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Delete ' + type + ' effect' }));
  expect(useEditorStore.getState().document!.layers[0]!.effects).toEqual([]);
});

it('uses the valid Levels fallback for malformed legacy stored channels', () => {
  renderStoredNode({ id: 'levels', type: 'levels', enabled: true,
    params: { levels: { ...defaultLevelsMap(), value: null } } });
  expect(screen.getByRole('slider', { name: 'Input black' }).getAttribute('aria-valuenow')).toBe('0');
  expect(screen.getByRole('slider', { name: 'Input white' }).getAttribute('aria-valuenow')).toBe('1');
});
