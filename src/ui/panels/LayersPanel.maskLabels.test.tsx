// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer, type Layer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { MASK_COMMAND_COPY } from '@/ui/dialogs/maskCommandCopy';
import { TooltipProvider } from '@/ui/primitives';

import { layerContextMenuItems, LayersPanel } from './LayersPanel';

type MenuItem = ReturnType<typeof layerContextMenuItems>[number];

function flatten(items: MenuItem[]): MenuItem[] {
  return items.flatMap((item) => [item, ...(item.children ? flatten(item.children) : [])]);
}

const plate = createRasterLayer({ id: 'ml-plate', name: 'Plate', width: 20, height: 20 });
const lockedGroup = { ...createGroupLayer({ id: 'ml-group', name: 'Kept', width: 20, height: 20 }), locked: true } satisfies Layer;

function itemsFor(layer: Layer, hasSelection: boolean, extra: Layer[] = []): Map<string, MenuItem> {
  const document = createDocument({
    activeLayerId: layer.id, id: 'ml-doc-' + layer.id, layers: [plate, ...extra, layer], name: 'Masks', width: 20, height: 20,
  });
  const items = flatten(layerContextMenuItems(document, layer, hasSelection, true, 1, false));
  return new Map(items.filter((item) => item.action).map((item) => [item.action!, item]));
}

const EDIT_ACTIONS = ['mask-toggle', 'mask-invert', 'mask-link', 'mask-feather', 'mask-density', 'mask-apply', 'mask-delete'];
const VIEW_ACTIONS = ['mask-alone', 'mask-overlay', 'mask-copy', 'mask-select-replace'];

describe('Layers panel mask rows on a locked layer', () => {
  it.each([
    ['a locked layer', { ...createRasterLayer({ id: 'ml-locked', name: 'Locked', width: 20, height: 20, hasMask: true }), locked: true } as Layer, [], 'Unlock the layer first'],
    ['a layer in a locked group', { ...createRasterLayer({ id: 'ml-child', name: 'Child', width: 20, height: 20, hasMask: true }), parentId: lockedGroup.id } as Layer, [lockedGroup], 'Unlock the group first'],
  ])('refuses every mask edit on %s with the lock reason', (_name, layer, extra, reason) => {
    const items = itemsFor(layer, true, extra);
    for (const action of EDIT_ACTIONS) {
      expect({ action, disabled: items.get(action)?.disabled, reason: items.get(action)?.disabledReason })
        .toEqual({ action, disabled: true, reason });
    }
    // Paste names the destination, as Layer > Mask does; a group lock names the group.
    expect(items.get('mask-paste')).toMatchObject({ disabled: true, disabledReason: layer.locked ? MASK_COMMAND_COPY.locked : reason });
    for (const action of VIEW_ACTIONS) {
      expect({ action, disabled: items.get(action)?.disabled }).toEqual({ action, disabled: false });
    }
  });

  it('refuses the four create rows inside a locked group with the group reason', () => {
    const child = { ...createRasterLayer({ id: 'ml-bare', name: 'Bare', width: 20, height: 20 }), parentId: lockedGroup.id } as Layer;
    const items = itemsFor(child, true, [lockedGroup]);
    for (const action of ['mask-white', 'mask-black', 'mask-selection', 'mask-selection-inverted']) {
      expect({ action, disabled: items.get(action)?.disabled, reason: items.get(action)?.disabledReason })
        .toEqual({ action, disabled: true, reason: 'Unlock the group first' });
    }
  });
});

describe('Layers panel footer mask controls', () => {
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

  function install(layers: Layer[], activeId: string) {
    act(() => {
      useEditorStore.getState().setDocument(createDocument({ id: 'ml-footer', name: 'Footer', width: 2, height: 1, layers, activeLayerId: activeId }));
      useEditorStore.getState().setLayerSelection([activeId], activeId);
    });
  }

  function renderPanel() {
    return render(<CanvasActionsProvider><TooltipProvider><LayersPanel /></TooltipProvider></CanvasActionsProvider>);
  }

  it('turns the add-mask button and Mask from Selection off inside a locked group', () => {
    const child = { ...createRasterLayer({ id: 'ml-in-group', name: 'Inside', width: 2, height: 1 }), parentId: lockedGroup.id } as Layer;
    install([lockedGroup, child], child.id);
    act(() => useEditorStore.getState().setSelectionDirect(createSelectionFromMask(2, 1, new Float32Array([1, 0]))));
    renderPanel();

    const add = screen.getAllByRole('button', { name: 'Add layer mask to Inside, unavailable: Unlock the group first' });
    expect(add.length).toBeGreaterThan(0);
    expect(add.every((button) => button.hasAttribute('disabled') || button.getAttribute('aria-disabled') === 'true')).toBe(true);
    expect(screen.queryByRole('button', { name: 'Mask from Selection' })).toBeNull();
  });

  it('keeps the reason Reveal Selection and Hide Selection are off in the add-mask menu', async () => {
    const bare = createRasterLayer({ id: 'ml-free', name: 'Free', width: 2, height: 1 });
    install([bare], bare.id);
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    renderPanel();

    await user.click(screen.getByRole('button', { name: 'Add layer mask to Free' }));
    for (const label of ['Reveal Selection', 'Hide Selection']) {
      const item = await screen.findByRole('menuitem', { name: label + ', unavailable: Make a selection first' });
      expect(item.getAttribute('aria-disabled')).toBe('true');
      await user.hover(item);
      const tip = await vi.waitFor(() => { const el = document.querySelector('[role="tooltip"]'); if (!el) throw new Error('no tooltip'); return el; }, { timeout: 2000 });
      expect(tip.textContent).toContain('Make a selection first');
      await user.unhover(item);
    }
  });
});
