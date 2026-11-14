// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { DEFAULT_INSPECTOR_DISCLOSURE_PREFS, persistInspectorDisclosurePrefs } from '@/lib/shell/panelDock';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider, useCanvasActionsRegistry, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

import { PropertiesPanel } from './PropertiesPanel';

/**
 * MAGIC2 N2 — the canvas's look slot is shared with the contextual Next strip.
 * The canvas authority republishes its identity whenever tab or render state
 * changes (a preview can cause that), and the Inspector's lifecycle effects
 * used to answer every republish — and its own unmount — by clearing the slot
 * outright, so a hidden Inspector wiped the strip's audition the moment it
 * appeared. With no audition of its own, the Inspector now leaves the slot alone.
 */
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  persistInspectorDisclosurePrefs(DEFAULT_INSPECTOR_DISCLOSURE_PREFS);
  useEditorStore.getState().newDocument(40, 30, 'transparent');
});
afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
  vi.unstubAllGlobals();
});

let publish: ((actions: CanvasActions) => void) | null = null;

function Publisher({ initial }: { initial: CanvasActions }) {
  const registry = useCanvasActionsRegistry();
  publish = registry.setActions;
  useLayoutEffect(() => {
    registry.setActions(initial);
  }, [initial, registry]);
  return null;
}

function fakeActions(previewLookPreset: CanvasActions['previewLookPreset']): CanvasActions {
  return { previewEffectSolo: vi.fn(() => true), previewLookPreset } as unknown as CanvasActions;
}

it('does not clear a look audition it did not start when the canvas authority republishes, nor on unmount', () => {
  const first = vi.fn(() => true);
  const second = vi.fn(() => true);
  const { unmount } = render(
    <CanvasActionsProvider>
      <Publisher initial={fakeActions(first)} />
      <TooltipProvider><PropertiesPanel active={false} /></TooltipProvider>
    </CanvasActionsProvider>,
  );

  act(() => publish?.(fakeActions(second)));
  unmount();

  expect(first).not.toHaveBeenCalledWith({ kind: 'clear' });
  expect(second).not.toHaveBeenCalledWith({ kind: 'clear' });
});
