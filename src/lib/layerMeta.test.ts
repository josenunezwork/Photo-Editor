import { describe, expect, it } from 'vitest';

import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import {
  duplicateLayerSetupSummary,
  layerColorLabelName,
  layerListEmptyState,
  layerMaskActionMeta,
  layerPanelFooterActionMeta,
  layerPanelHeaderControlMeta,
  layerPanelLockActionMeta,
  layerPanelSearchMeta,
  layerRowMetaText,
  layerTargetActionMeta,
  layerVisibilityActionMeta,
  newGroupSetupSummary,
  newLayerSetupSummary,
  renameLayerSetupSummary,
} from './layerMeta';

function effect(id: string, enabled = true): AdjustmentNode {
  return {
    enabled,
    id,
    params: {},
    type: 'brightness-contrast',
  };
}

describe('layerColorLabelName', () => {
  it('returns the display label for color labels', () => {
    expect(layerColorLabelName('purple')).toBe('Purple');
  });
});

describe('layerListEmptyState', () => {
  it('explains that a missing document cannot show layers yet', () => {
    expect(layerListEmptyState({ hasDocument: false })).toEqual({
      body: 'Create or open a document to build a layer stack.',
      kind: 'no-document',
      title: 'No document',
    });
  });

  it('offers creation actions for an empty document layer stack', () => {
    expect(layerListEmptyState({ hasDocument: true })).toEqual({
      body: 'Add a raster layer or group to start building the stack.',
      kind: 'create-stack',
      title: 'No layers yet',
    });
  });

  it('names the failed layer search query in filter recovery', () => {
    expect(layerListEmptyState({ hasDocument: true, query: '  retouch  ' })).toEqual({
      body: 'No layers match "retouch". Clear search to show the full stack.',
      kind: 'clear-filters',
      title: 'No matching layers',
    });
  });

  it('names the active color label filter in recovery copy', () => {
    expect(layerListEmptyState({ colorLabel: 'blue', hasDocument: true })).toEqual({
      body: 'No Blue labeled layers found. Clear label filters to show the full stack.',
      kind: 'clear-filters',
      title: 'No matching layers',
    });
    expect(layerListEmptyState({ colorLabel: 'none', hasDocument: true })).toEqual({
      body: 'No unlabeled layers found. Clear label filters to show the full stack.',
      kind: 'clear-filters',
      title: 'No matching layers',
    });
  });

  it('combines search and label context when both filters are active', () => {
    expect(layerListEmptyState({ colorLabel: 'purple', hasDocument: true, query: 'glow' })).toEqual({
      body: 'No layers match "glow" within Purple labeled layers. Clear search or label filters to show the full stack.',
      kind: 'clear-filters',
      title: 'No matching layers',
    });
  });
});

describe('layerPanelSearchMeta', () => {
  it('explains why layer search is unavailable before a document exists', () => {
    expect(layerPanelSearchMeta(false)).toEqual({
      ariaLabel: 'Open or create a document to search layers',
      tooltip: 'Open or create a document to search layers',
    });
  });

  it('describes the enabled layer search field', () => {
    expect(layerPanelSearchMeta(true)).toEqual({
      ariaLabel: 'Search layers',
      tooltip: 'Search the layer stack by name',
    });
  });
});

describe('newLayerSetupSummary', () => {
  it('summarizes a named transparent raster layer at document size', () => {
    expect(newLayerSetupSummary('Retouch', 'transparent', 1600, 1000)).toBe(
      'Retouch · Raster layer · 1600 x 1000 px · Transparent pixels',
    );
  });

  it('uses an automatic-name label when the entered name is blank', () => {
    expect(newLayerSetupSummary('   ', 'white', 12.6, 0.4)).toBe(
      'Automatic name · Raster layer · 13 x 1 px · White pixels',
    );
  });

  it('labels foreground and background fill choices clearly', () => {
    expect(newLayerSetupSummary('Paint', 'foreground', 320, 240)).toBe(
      'Paint · Raster layer · 320 x 240 px · Foreground color',
    );
    expect(newLayerSetupSummary('Plate', 'background', null, null)).toBe(
      'Plate · Raster layer · Document size · Background color',
    );
  });
});

describe('newGroupSetupSummary', () => {
  it('summarizes the group layer that will be created', () => {
    expect(newGroupSetupSummary('Retouch group', 1600, 1000)).toBe(
      'Retouch group · Group layer · Empty stack container · 1600 x 1000 px',
    );
  });

  it('shows a required-name state for blank group names', () => {
    expect(newGroupSetupSummary('   ', null, null)).toBe(
      'Name required · Group layer · Empty stack container · Document size',
    );
  });
});

describe('duplicateLayerSetupSummary', () => {
  it('summarizes the source layer and requested duplicate name', () => {
    const layer = createRasterLayer({
      blendMode: 'multiply',
      colorLabel: 'green',
      height: 100,
      name: 'Paint',
      opacity: 0.65,
      width: 100,
    });

    expect(duplicateLayerSetupSummary(layer, 'Paint copy')).toBe(
      'Paint copy · Duplicate layer · From Paint · 65% · Multiply · Green',
    );
  });

  it('summarizes group-layer duplication and blank-name recovery', () => {
    const group = createGroupLayer({
      blendMode: 'pass-through',
      height: 100,
      name: 'Effects',
      opacity: 0.5,
      width: 100,
    });

    expect(duplicateLayerSetupSummary(group, '   ')).toBe(
      'Name required · Duplicate layer · From Effects · Group · 50% · Pass-through',
    );
  });
});

describe('renameLayerSetupSummary', () => {
  it('previews an actual layer rename', () => {
    const layer = createRasterLayer({ height: 100, name: 'Retouch', width: 100 });

    expect(renameLayerSetupSummary(layer, 'Cleanup')).toBe(
      'Retouch -> Cleanup · Raster layer · Rename only',
    );
  });

  it('labels blank and unchanged rename states', () => {
    const group = createGroupLayer({ height: 100, name: 'Masks', width: 100 });

    expect(renameLayerSetupSummary(group, '   ')).toBe('Name required · Group layer · Rename only');
    expect(renameLayerSetupSummary(group, 'Masks')).toBe('Name unchanged · Group layer · Rename only');
  });
});

describe('layerRowMetaText', () => {
  it('formats raster opacity with a human blend mode label', () => {
    const layer = createRasterLayer({
      blendMode: 'soft-light',
      colorLabel: 'blue',
      height: 10,
      name: 'Overlay glow',
      opacity: 0.72,
      width: 10,
    });

    expect(layerRowMetaText(layer)).toBe('72% · Soft Light · Blue');
  });

  it('uses legacy blend labels and disabled mask state', () => {
    const layer = createRasterLayer({
      blendMode: 'legacy-color-dodge',
      hasMask: true,
      height: 10,
      maskEnabled: false,
      name: 'Retouch',
      width: 10,
    });

    expect(layerRowMetaText(layer)).toBe('100% · Legacy Dodge · Mask off');
  });

  it('keeps ordinary groups compact but shows non-default group compositing', () => {
    const plainGroup = createGroupLayer({ height: 10, name: 'Group', width: 10 });
    const passThroughGroup = createGroupLayer({
      blendMode: 'pass-through',
      height: 10,
      name: 'Effects',
      opacity: 0.5,
      width: 10,
    });

    expect(layerRowMetaText(plainGroup)).toBe('Group');
    expect(layerRowMetaText(passThroughGroup)).toBe('Group · 50% · Pass-through');
  });

  it('summarizes enabled and disabled effect stacks', () => {
    const activeFxLayer = createRasterLayer({
      height: 10,
      name: 'Filtered',
      width: 10,
    });
    activeFxLayer.effects = [effect('fx-1'), effect('fx-2'), effect('fx-3', false)];

    const disabledFxLayer = createRasterLayer({
      height: 10,
      name: 'Paused filters',
      width: 10,
    });
    disabledFxLayer.effects = [effect('fx-1', false)];

    expect(layerRowMetaText(activeFxLayer)).toBe('100% · Normal · 2 fx');
    expect(layerRowMetaText(disabledFxLayer)).toBe('100% · Normal · fx off');
  });
});

describe('layer row action metadata', () => {
  it('includes layer names and Option-click isolation in visibility actions', () => {
    expect(layerVisibilityActionMeta({ name: 'Retouch', visible: true })).toEqual({
      ariaLabel: 'Hide layer Retouch. Option-click to show only this layer.',
      tooltip: 'Hide Retouch (Option-click: show only this layer)',
    });
    expect(layerVisibilityActionMeta({ name: 'Background', visible: false })).toEqual({
      ariaLabel: 'Show layer Background. Option-click to show only this layer.',
      tooltip: 'Show Background (Option-click: show only this layer)',
    });
  });

  it('describes the current thumbnail target by layer type and active state', () => {
    expect(layerTargetActionMeta({ name: 'Paint', type: 'raster' }, false)).toEqual({
      ariaLabel: 'Select pixels for layer Paint',
      tooltip: 'Select pixels for layer Paint',
    });
    expect(layerTargetActionMeta({ name: 'Paint', type: 'raster' }, true)).toEqual({
      ariaLabel: 'Layer pixels selected: Paint',
      tooltip: 'Layer pixels selected: Paint',
    });
    expect(layerTargetActionMeta({ name: 'Look', type: 'adjustment' }, false)).toEqual({
      ariaLabel: 'Select adjustment layer Look',
      tooltip: 'Select adjustment layer Look',
    });
    expect(layerTargetActionMeta({ name: 'Stack', type: 'group' }, true)).toEqual({
      ariaLabel: 'Group selected: Stack',
      tooltip: 'Group selected: Stack',
    });
  });

  it('describes mask selection and Shift-click mask toggling', () => {
    expect(layerMaskActionMeta({ maskEnabled: true, name: 'Portrait' }, false)).toEqual({
      ariaLabel: 'Select layer mask for Portrait. Shift-click to disable mask.',
      tooltip: 'Edit mask for Portrait (Shift-click: disable mask)',
    });
    expect(layerMaskActionMeta({ maskEnabled: false, name: 'Portrait' }, true)).toEqual({
      ariaLabel: 'Layer mask selected for Portrait. Shift-click to enable mask.',
      tooltip: 'Editing mask for Portrait (Shift-click: enable mask)',
    });
  });
});

describe('layer panel footer action metadata', () => {
  it('describes document creation actions and no-document recovery', () => {
    expect(layerPanelFooterActionMeta('add-layer', { activeLayer: null, hasDocument: true })).toEqual({
      ariaLabel: 'Add raster layer',
      tooltip: 'Add a new raster layer to the document',
    });
    expect(layerPanelFooterActionMeta('add-group', { activeLayer: null, hasDocument: false })).toEqual({
      ariaLabel: 'Create or open a document to add a group',
      tooltip: 'Create or open a document to add a group',
    });
  });

  it('explains mask creation states from document and active layer context', () => {
    expect(layerPanelFooterActionMeta('add-mask', { activeLayer: null, hasDocument: false })).toEqual({
      ariaLabel: 'Create or open a document to add a layer mask',
      tooltip: 'Create or open a document to add a layer mask',
    });
    expect(layerPanelFooterActionMeta('add-mask', { activeLayer: null, hasDocument: true })).toEqual({
      ariaLabel: 'Select a layer to add a mask',
      tooltip: 'Select a layer to add a mask',
    });
    expect(layerPanelFooterActionMeta('add-mask', { activeLayer: { hasMask: true, name: 'Portrait' }, hasDocument: true })).toEqual({
      ariaLabel: 'Layer Portrait already has a mask',
      tooltip: 'Portrait already has a mask',
    });
    expect(layerPanelFooterActionMeta('add-mask', { activeLayer: { hasMask: false, name: 'Portrait' }, hasDocument: true })).toEqual({
      ariaLabel: 'Add layer mask to Portrait',
      tooltip: 'Add a white, black, or selection mask to Portrait',
    });
  });

  it('names the active layer for duplicate, delete, and ordering actions', () => {
    const activeLayer = { hasMask: false, name: 'Retouch' };

    expect(layerPanelFooterActionMeta('duplicate', { activeLayer, hasDocument: true })).toEqual({
      ariaLabel: 'Duplicate layer Retouch',
      tooltip: 'Duplicate Retouch',
    });
    expect(layerPanelFooterActionMeta('delete', { activeLayer, hasDocument: true })).toEqual({
      ariaLabel: 'Delete layer Retouch',
      tooltip: 'Delete Retouch',
    });
    expect(layerPanelFooterActionMeta('move-top', { activeLayer, hasDocument: true })).toEqual({
      ariaLabel: 'Move layer Retouch to top',
      tooltip: 'Move Retouch to the top of its stack',
    });
    expect(layerPanelFooterActionMeta('move-down', { activeLayer, hasDocument: true })).toEqual({
      ariaLabel: 'Move layer Retouch down',
      tooltip: 'Move Retouch one step down',
    });
  });

  it('explains that a layer must be selected for active-layer actions', () => {
    expect(layerPanelFooterActionMeta('duplicate', { activeLayer: null, hasDocument: true })).toEqual({
      ariaLabel: 'Select a layer to duplicate',
      tooltip: 'Select a layer to duplicate',
    });
    expect(layerPanelFooterActionMeta('move-bottom', { activeLayer: null, hasDocument: true })).toEqual({
      ariaLabel: 'Select a layer to move to bottom',
      tooltip: 'Select a layer to move to bottom',
    });
  });
});

describe('layer panel header control metadata', () => {
  it('explains disabled layer controls when no layer is selected', () => {
    expect(layerPanelHeaderControlMeta('blend-mode', null)).toEqual({
      ariaLabel: 'Select a layer to edit blend mode',
      tooltip: 'Select a layer to edit blend mode',
    });
    expect(layerPanelHeaderControlMeta('opacity', null)).toEqual({
      ariaLabel: 'Select a layer to edit opacity',
      tooltip: 'Select a layer to edit opacity',
    });
    expect(layerPanelLockActionMeta(null)).toEqual({
      ariaLabel: 'Select a layer to lock or unlock',
      tooltip: 'Select a layer to lock or unlock',
    });
  });

  it('names the active layer for blend, opacity, and lock controls', () => {
    expect(layerPanelHeaderControlMeta('blend-mode', { name: 'Retouch' })).toEqual({
      ariaLabel: 'Blend mode for layer Retouch',
      tooltip: 'Set blend mode for Retouch',
    });
    expect(layerPanelHeaderControlMeta('opacity', { name: 'Retouch' })).toEqual({
      ariaLabel: 'Opacity for layer Retouch',
      tooltip: 'Adjust opacity for Retouch',
    });
    expect(layerPanelLockActionMeta({ locked: false, name: 'Retouch' })).toEqual({
      ariaLabel: 'Lock layer Retouch',
      tooltip: 'Lock Retouch',
    });
    expect(layerPanelLockActionMeta({ locked: true, name: 'Retouch' })).toEqual({
      ariaLabel: 'Unlock layer Retouch',
      tooltip: 'Unlock Retouch',
    });
  });
});
