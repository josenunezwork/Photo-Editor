// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { LayersPanel } from './LayersPanel';

const a = createRasterLayer({ id: 'lm-a', name: 'Alpha', width: 20, height: 20, locked: true });
const b = createRasterLayer({ id: 'lm-b', name: 'Beta', width: 20, height: 20 });
const c = createRasterLayer({ id: 'lm-c', name: 'Gamma', width: 20, height: 20 });

function select(activeId: string) {
  act(() => {
    useEditorStore.getState().setDocument(createDocument({
      id: 'lm-doc', name: 'Lock mixed', width: 20, height: 20, layers: [a, b, c], activeLayerId: activeId,
    }));
    useEditorStore.getState().setLayerSelection([a.id, b.id, c.id], activeId);
  });
}

function lockButton(container: HTMLElement): HTMLButtonElement {
  const group = container.querySelector('[data-selected-layer-controls="true"]');
  const button = group?.querySelector('button[aria-pressed]');
  if (!(button instanceof HTMLButtonElement)) throw new Error('lock button not found');
  return button;
}

function renderPanel() {
  return render(<CanvasActionsProvider><TooltipProvider><LayersPanel /></TooltipProvider></CanvasActionsProvider>);
}

beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { callback(0); return 1; });
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: () => undefined });
  useEditorStore.setState({ hubOpen: false, zenMode: false, showPanels: true, experienceMode: 'pro' });
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Layers panel lock button with a mixed selection', () => {
  it.each([
    ['lm-a', 'Unlock all 3', false],
    ['lm-b', 'Lock all 3', true],
  ])('names the action the same way in label and tooltip (active %s)', async (activeId, prefix, locked) => {
    select(activeId);
    const user = userEvent.setup();
    const { container } = renderPanel();
    const button = lockButton(container);
    const name = button.getAttribute('aria-label') ?? '';
    expect(name.startsWith(prefix)).toBe(true);

    await user.hover(button);
    const tip = await vi.waitFor(() => {
      const el = document.querySelector('[role="tooltip"]');
      if (!el) throw new Error('no tooltip');
      return el;
    });
    expect(tip.textContent).toContain(name);

    const before = useEditorStore.getState().history.undoStack.length;
    await user.click(button);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(before + 1);
    expect(useEditorStore.getState().document!.layers.map((layer) => layer.locked)).toEqual([locked, locked, locked]);
  });
});
