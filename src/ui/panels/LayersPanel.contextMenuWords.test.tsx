// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { SHORTCUTS, shortcutGlyphLabel } from '@/lib/shell/shortcutLabels';
import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer, createTextContent, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

import { layerContextMenuItems, LayersPanel } from './LayersPanel';
import { LAYER_CLIPPING_WORKFLOW_COPY } from './layerClippingWorkflowCopy';

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
});

type MenuItem = ReturnType<typeof layerContextMenuItems>[number];

function walk(items: MenuItem[], visit: (item: MenuItem, depth: number) => void, depth = 0): void {
  for (const item of items) {
    visit(item, depth);
    if (item.children) walk(item.children, visit, depth + 1);
  }
}

function flatten(items: MenuItem[]): MenuItem[] {
  const out: MenuItem[] = [];
  walk(items, (item) => out.push(item));
  return out;
}

const plate = createRasterLayer({ id: 'words-plate', name: 'Plate', width: 100, height: 80 });
const pixels = createRasterLayer({ id: 'words-pixels', name: 'Pixels', width: 100, height: 80 });
const maskedPixels = createRasterLayer({ id: 'words-masked', name: 'Masked', width: 100, height: 80, hasMask: true });
const text: Layer = {
  ...createRasterLayer({ id: 'words-text', name: 'Caption', width: 100, height: 40 }),
  text: createTextContent(100, 40),
};
const lockedText = { ...text, id: 'words-text-locked', name: 'Locked Caption', locked: true } satisfies Layer;
const adjustment = createAdjustmentLayer({ name: 'Tone', width: 100, height: 80, effects: [] });

function menuFor(layer: Layer, hasSelection = false): MenuItem[] {
  const document = createDocument({
    activeLayerId: layer.id,
    id: 'words-document-' + layer.id,
    layers: [plate, layer],
    name: 'Words',
    width: 100,
    height: 80,
  });
  return layerContextMenuItems(document, layer, hasSelection, true, 1, false);
}

const cases: Array<[string, Layer]> = [
  ['pixel layer', pixels],
  ['text layer', text],
  ['locked text layer', lockedText],
  ['adjustment layer', adjustment],
];

describe('Layers row context menu words', () => {
  it.each(cases)('has no submenu with exactly one child for a %s', (_name, layer) => {
    for (const hasSelection of [false, true]) {
      const single: string[] = [];
      walk(menuFor(layer, hasSelection), (item) => {
        if (item.children && item.children.length === 1) single.push(item.label);
      });
      expect(single).toEqual([]);
    }
  });

  it('offers Copy Pixels after Duplicate for one layer, and says why an adjustment layer cannot', () => {
    expect(menuFor(pixels).slice(0, 3).map((item) => item.label)).toEqual(['Rename', 'Duplicate', 'Copy Pixels']);
    expect(menuFor(pixels)[2]).toMatchObject({ action: 'copy-pixels', disabled: false });
    expect(menuFor(adjustment)[2]).toMatchObject({ disabled: true, disabledReason: 'Adjustment layers have no pixels' });
    const document = createDocument({ activeLayerId: pixels.id, id: 'd', layers: [plate, pixels], name: 'W', width: 100, height: 80 });
    expect(flatten(layerContextMenuItems(document, pixels, false, true, 2, false)).some((item) => item.action === 'copy-pixels')).toBe(false);
  });

  it.each(cases)('uses plain direction words and no jargon for a %s', (_name, layer) => {
    const labels = flatten(menuFor(layer)).map((item) => item.label);
    expect(labels.length).toBeGreaterThan(20);
    expect(labels.filter((label) => /Handoff|\bCCW\b|\bCW\b/u.test(label))).toEqual([]);
    expect(labels).toContain('Copy as Code');
  });

  it('names rotation by direction and the clipping toggle in title case, like the menus', () => {
    const labels = flatten(menuFor(pixels)).map((item) => item.label);
    expect(labels).toEqual(expect.arrayContaining(['Rotate Layer 90° Left', 'Rotate Layer 90° Right', 'Create Clipping Mask']));
    expect(labels).not.toContain('Create clipping mask');
  });

  // One capitalisation style across the menu: "Fit layer in view" sat beside "Reveal All", "Disable mask" beside
  // "Feather Mask…". Every word is capitalised except short joining words after the first.
  const SMALL_WORDS = new Set(['a', 'an', 'and', 'as', 'at', 'by', 'for', 'from', 'in', 'into', 'of', 'on', 'or', 'the', 'to', 'with']);
  it.each(cases)('writes every row in title case for a %s', (_name, layer) => {
    for (const hasSelection of [false, true]) {
      const lower = flatten(menuFor(layer, hasSelection))
        .map((item) => item.label)
        .filter((label) => label !== '-')
        .filter((label) => label.split(/\s+/u).some((word, index) => /^\p{Ll}/u.test(word) && !(index > 0 && SMALL_WORDS.has(word))));
      expect(lower).toEqual([]);
    }
  });

  it.each([
    ['text layer', text],
    ['locked text layer', lockedText],
    ['adjustment layer', adjustment],
  ] as Array<[string, Layer]>)('never tells a %s to select a pixel layer', (_name, layer) => {
    for (const hasSelection of [false, true]) {
      const items = flatten(menuFor(layer, hasSelection));
      const disabled = items.filter((item) => item.disabled);
      expect(disabled.length).toBeGreaterThan(0);
      for (const item of disabled) {
        expect(item.disabledReason, item.label).toBeTruthy();
        expect(item.disabledReason, item.label).not.toMatch(/pixel layer/iu);
        if (layer.type === 'adjustment') expect(item.disabledReason, item.label).not.toMatch(/raster or text/iu);
      }
    }
  });

  it('names the layer kind in fill and crop reasons', () => {
    const textItems = flatten(menuFor(text, true));
    const reason = (items: MenuItem[], action: string) => items.find((item) => item.action === action)?.disabledReason;
    expect(reason(textItems, 'fill-layer-canvas')).toBe("Text layers can't be filled; rasterize first");
    expect(reason(textItems, 'crop-layer-selection')).toBe("Text layers can't be cropped; rasterize first");
    const adjustmentItems = flatten(menuFor(adjustment, true));
    expect(reason(adjustmentItems, 'fill-layer-canvas')).toMatch(/^Adjustment layers/u);
    expect(reason(adjustmentItems, 'rotate-layer-90-cw')).toMatch(/^Adjustment layers/u);
    // A pixel layer stays enabled: only the words changed, not what is allowed.
    const pixelItems = flatten(menuFor(pixels, true));
    for (const action of ['fill-layer-canvas', 'crop-layer-selection', 'rotate-layer-90-cw', 'fit-layer-canvas']) {
      expect(pixelItems.find((item) => item.action === action)?.disabled, action).toBe(false);
    }
  });

  it('keeps Align & Snap to two centers and two snap submenus, each with one stated refusal', () => {
    const align = (layer: Layer, hasSelection: boolean) => menuFor(layer, hasSelection).find((item) => item.label === 'Align & Snap')?.children ?? [];
    expect(align(pixels, true).map((item) => item.label)).toEqual([
      'Center Layer in Canvas', 'Center Layer in Selection', '-', 'Snap to Canvas', 'Snap to Selection',
    ]);
    const [, , , canvas, selection] = align(pixels, false);
    expect(canvas).toMatchObject({ disabled: false });
    expect(canvas?.children?.map((item) => item.label)).toEqual([
      'Top Left', 'Top Center', 'Top Right', 'Center Left', 'Center', 'Center Right', 'Bottom Left', 'Bottom Center', 'Bottom Right',
    ]);
    expect(canvas?.children?.[0]?.action).toBe('snap-layer-canvas:top-left');
    expect(selection).toMatchObject({ disabled: true, disabledReason: 'Make a selection first' });
  });

  it('says why a layer cannot be cropped instead of offering a crop that does nothing', () => {
    const crop = (overrides: Partial<Layer>, hasSelection = false) => flatten(menuFor({ ...pixels, ...overrides }, hasSelection))
      .filter((item) => item.action === 'crop-layer-canvas' || item.action === 'crop-layer-selection')
      .map((item) => [item.disabled, item.disabledReason]);
    const rotated = "Rotated layers can't be cropped; reset the rotation first";
    expect(crop({ rotation: 0.5 })).toEqual([[true, rotated], [true, rotated]]);
    expect(crop({ offset: { x: 500, y: 0 } })[0]).toEqual([true, 'The layer is outside the canvas']);
    expect(crop({})[0]).toEqual([true, 'The layer is already inside the canvas']);
    expect(crop({ offset: { x: -10, y: 0 } }, true)).toEqual([[false, undefined], [false, undefined]]);
  });

  it('declares keyboard shortcuts on bound context menu commands', () => {
    const pixelItems = flatten(menuFor(pixels));
    const shortcutOf = (items: MenuItem[], action: string) => items.find((item) => item.action === action)?.shortcut;
    expect(shortcutOf(pixelItems, 'rename')).toBe('F2');
    // Cmd+J is Layer via Copy; Duplicate copies the whole layer, so it may not claim that key.
    expect(shortcutOf(pixelItems, 'duplicate')).toBeUndefined();
    expect(shortcutOf(pixelItems, 'merge-down')).toBe(SHORTCUTS.mergeDown);
    expect(shortcutOf(pixelItems, 'delete')).toBe('Delete');
    expect(shortcutOf(pixelItems, 'clipping-toggle')).toBe(SHORTCUTS.toggleClippingMask);
    expect(shortcutOf(pixelItems, 'group')).toBe(SHORTCUTS.groupLayer);
    expect(shortcutOf(flatten(menuFor(maskedPixels)), 'mask-overlay')).toBe(SHORTCUTS.peekBeforeEffects);

    const group = createGroupLayer({ id: 'words-group', name: 'Group', width: 100, height: 80 });
    const groupItems = flatten(menuFor(group));
    expect(shortcutOf(groupItems, 'ungroup')).toBe(SHORTCUTS.ungroupLayer);
  });

  it('offers both Group N Selected Layers and Ungroup when right-clicking a group in a multi-selection', () => {
    const group = createGroupLayer({ id: 'words-group-multi', name: 'Group', width: 100, height: 80 });
    const document = createDocument({
      activeLayerId: group.id,
      id: 'words-group-multi-doc',
      layers: [plate, group],
      name: 'Words',
      width: 100,
      height: 80,
    });
    const items = flatten(layerContextMenuItems(document, group, false, true, 2, false));
    expect(items.find((item) => item.action === 'group')?.label).toBe('Group 2 Selected Layers');
    expect(items.find((item) => item.action === 'ungroup')?.label).toBe('Ungroup Layer');
    expect(items.filter((item) => item.action === 'group')).toHaveLength(1);
  });

  it('renders platform-formatted shortcut hints in the Layers context menu without altering accessible names', async () => {
    const document = createDocument({
      activeLayerId: pixels.id,
      id: 'words-rendered-doc',
      layers: [plate, pixels],
      name: 'Words',
      width: 100,
      height: 80,
    });
    useEditorStore.getState().setDocument(document);

    render(
      <CanvasActionsProvider>
        <TooltipProvider>
          <LayersPanel />
        </TooltipProvider>
      </CanvasActionsProvider>,
    );

    const targetRow = screen.getByRole('button', { name: 'Pixels' }).closest('[data-layer-id]');
    if (!(targetRow instanceof HTMLElement)) throw new Error('Expected layer row for Pixels');
    fireEvent.contextMenu(targetRow, { clientX: 12, clientY: 12 });
    await screen.findByRole('menu');

    const expectShortcut = (name: string, shortcut: string) => {
      const item = screen.getByRole('menuitem', { name });
      const hint = item.querySelector('[data-menu-keys]');
      expect(hint?.textContent, name).toBe(shortcutGlyphLabel(shortcut));
      expect(hint?.getAttribute('aria-hidden'), name).toBe('true');
    };

    expectShortcut('Rename', 'F2');
    expect(screen.getByRole('menuitem', { name: 'Duplicate' }).querySelector('[data-layer-menu-shortcut]')).toBeNull();
    expectShortcut('Merge Down', SHORTCUTS.mergeDown);
    expectShortcut('Delete', 'Delete');
    expectShortcut('Create Clipping Mask', SHORTCUTS.toggleClippingMask);

    const groupsTrigger = screen.getByRole('menuitem', { name: 'Groups' });
    groupsTrigger.focus();
    fireEvent.keyDown(groupsTrigger, { key: 'ArrowRight' });
    await waitFor(() => expect(screen.getAllByRole('menu')).toHaveLength(2));
    expectShortcut('Group Layer', SHORTCUTS.groupLayer);
  });

  it('gives a command the same words as its row in the Layer menu', () => {
    const labels = flatten(menuFor(maskedPixels)).map((item) => item.label);
    expect(labels).toEqual(expect.arrayContaining(['Disable Layer Mask', 'Apply Layer Mask', 'Delete Layer Mask']));
    expect(flatten(menuFor(text)).map((item) => item.label)).toContain('Rasterize Text Layer');
    expect(menuFor(pixels).find((item) => item.label === 'Labels')?.children?.map((item) => item.label))
      .toEqual(['None', 'Red', 'Orange', 'Yellow', 'Green', 'Blue', 'Purple', 'Gray']);
    expect(menuFor(adjustment).find((item) => item.label === 'Adjustment Scope')?.children?.map((item) => item.label))
      .toEqual(['Backdrop', 'Parent Group', 'Clipping Base']);
  });

  describe('Masks submenu follows the mask state', () => {
    const masksOf = (layer: Layer, hasSelection = false) => menuFor(layer, hasSelection).find((item) => item.label === 'Masks')?.children ?? [];

    it('lists only what can start a mask when the layer has none', () => {
      expect(masksOf(pixels, true).map((item) => item.label)).toEqual([
        'Reveal All', 'Hide All', 'Reveal Selection', 'Hide Selection', '-', 'Paste Mask', 'Feather Selection…',
      ]);
      expect(masksOf(pixels).map((item) => item.action)).toEqual([
        'mask-white', 'mask-black', 'mask-selection', 'mask-selection-inverted', undefined, 'mask-paste', 'mask-refine',
      ]);
    });

    it('drops the four create items and groups the rest in five blocks when the layer has a mask', () => {
      const children = masksOf(maskedPixels, true);
      const blocks: string[][] = [[]];
      for (const item of children) {
        if (item.label === '-') blocks.push([]);
        else blocks[blocks.length - 1]!.push(item.action ?? item.label);
      }
      expect(blocks).toEqual([
        ['mask-toggle', 'mask-link', 'mask-invert'],
        ['mask-select-replace', 'mask-select-add', 'mask-select-subtract', 'mask-select-intersect'],
        ['mask-copy', 'mask-paste', 'mask-copy-to'],
        ['mask-feather', 'mask-density', 'mask-refine', 'mask-alone', 'mask-overlay'],
        ['mask-apply', 'mask-delete'],
      ]);
    });
  });

  it('says clipping the way the Layer menu does: Create / Release Clipping Mask, an Adjustment Scope submenu and Review Clipping…', () => {
    const clipped = { ...pixels, id: 'words-clipped', clipToBelow: true } satisfies Layer;
    const labelOf = (layer: Layer) => flatten(menuFor(layer)).find((item) => item.action === 'clipping-toggle')?.label;
    expect(labelOf(pixels)).toBe('Create Clipping Mask');
    expect(labelOf(clipped)).toBe('Release Clipping Mask');
    const topLevel = menuFor(adjustment).map((item) => item.label);
    expect(topLevel).toContain('Adjustment Scope');
    expect(topLevel).not.toContain('Clipping & Scope');
    expect(LAYER_CLIPPING_WORKFLOW_COPY.launcher).toBe('Review Clipping…');
  });
});
