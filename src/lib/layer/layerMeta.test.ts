import { FIRST_RUN_EMPTY_COPY } from '@/lib/shell/firstRunEmptyCopy';
import { describe, expect, it } from 'vitest';

import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { createAdjustmentLayer, createGroupLayer, createLayerStyle, createRasterLayer, createSmartObjectContent, createTextContent } from '@/model/Layer';
import { createVectorFill, createVectorStroke, shapePathFromRect } from '@/model/VectorContent';
import {
  activeLayerStatusCopyText,
  layerColorFilterOptionMeta,
  layerColorLabelName,
  layerFilterCountMeta,
  layerGroupCompositingContextActionMeta,
  layerListEmptyState,
  layerMaskActionMeta,
  layerPanelFooterActionMeta,
  layerPanelClearFiltersMeta,
  layerPanelFilterDisclosureMeta,
  layerPanelHeaderControlMeta,
  layerPanelLockActionMeta,
  layerPanelSearchMeta,
  layerRowMetaText,
  layerRowMetaTooltip,
  layerTargetActionMeta,
  layerTypeLabel,
  layerVisibilityActionMeta,
  layerVisibilityAnnouncement,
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

describe('layerColorFilterOptionMeta', () => {
  it('describes the all-labels filter with a layer count', () => {
    expect(layerColorFilterOptionMeta('all', 7, true)).toEqual({
      ariaLabel: 'Showing all layer labels, 7 layers',
      tooltip: 'Showing all layer labels, 7 layers',
    });
    expect(layerColorFilterOptionMeta('all', 1, false)).toEqual({
      ariaLabel: 'Show all layer labels, 1 layer',
      tooltip: 'Show all layer labels, 1 layer',
    });
  });

  it('describes unlabeled-layer filters with safe counts', () => {
    expect(layerColorFilterOptionMeta('none', -2, false)).toEqual({
      ariaLabel: 'Filter unlabeled layers, 0 layers',
      tooltip: 'Filter unlabeled layers, 0 layers',
    });
  });

  it('describes named color filters and active states', () => {
    expect(layerColorFilterOptionMeta('purple', 1, false)).toEqual({
      ariaLabel: 'Filter purple labeled layers, 1 layer',
      tooltip: 'Filter purple labeled layers, 1 layer',
    });
    expect(layerColorFilterOptionMeta('blue', 2.8, true)).toEqual({
      ariaLabel: 'Showing blue labeled layers, 2 layers',
      tooltip: 'Showing blue labeled layers, 2 layers',
    });
  });
});

describe('layerFilterCountMeta', () => {
  it('summarizes matching layers against total layers', () => {
    expect(layerFilterCountMeta(2, 2, 7)).toEqual({
      label: '2/7',
      tooltip: 'Showing 2 layers matching out of 7 layers total.',
    });
  });

  it('calls out ancestor and descendant context when more rows are shown than directly match', () => {
    expect(layerFilterCountMeta(1, 5, 7)).toEqual({
      label: '1/7',
      tooltip: 'Showing 5 layers with context for 1 layer matching out of 7 layers total.',
    });
  });

  it('clamps invalid display counts to a coherent range', () => {
    expect(layerFilterCountMeta(Number.NaN, -1, Number.POSITIVE_INFINITY)).toEqual({
      label: '0/0',
      tooltip: 'Showing 0 layers matching out of 0 layers total.',
    });
  });
});

describe('layerListEmptyState', () => {
  it('explains that a missing document cannot show layers yet', () => {
    expect(layerListEmptyState({ hasDocument: false })).toEqual({
      body: FIRST_RUN_EMPTY_COPY.layersPhotoBody,
      kind: 'no-document',
      title: 'No photo open',
    });
  });

  it('offers creation actions for an empty document layer stack', () => {
    expect(layerListEmptyState({ hasDocument: true })).toEqual({
      body: FIRST_RUN_EMPTY_COPY.layersEmptyBody,
      kind: 'create-stack',
      title: 'No layers yet',
    });
  });

  it('names the failed layer search query in filter recovery', () => {
    expect(layerListEmptyState({ hasDocument: true, query: '  retouch  ' })).toEqual({
      body: 'No layers match “retouch”. Clear Search to show the full stack.',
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
      body: 'No layers match “glow” within Purple labeled layers. Clear Search or label filters to show the full stack.',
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
      tooltip: 'Search the layer stack by name, masks, effects, styles, labels, or state',
    });
  });
});

describe('layerPanelClearFiltersMeta', () => {
  it('explains why filter clearing is unavailable before a document exists', () => {
    expect(layerPanelClearFiltersMeta(false, true)).toEqual({
      ariaLabel: 'Open or create a document to clear layer filters',
      tooltip: 'Open or create a document to clear layer filters',
    });
  });

  it('describes the inactive clear-filters state', () => {
    expect(layerPanelClearFiltersMeta(true, false)).toEqual({
      ariaLabel: 'No active layer filters to clear',
      tooltip: 'No active layer filters to clear',
    });
  });

  it('describes the active clear-filters action', () => {
    expect(layerPanelClearFiltersMeta(true, true)).toEqual({
      ariaLabel: 'Clear layer search and label filters',
      tooltip: 'Clear layer search and label filters',
    });
  });
});

describe('layerPanelFilterDisclosureMeta', () => {
  it('explains the disabled label-filter disclosure before a document exists', () => {
    expect(layerPanelFilterDisclosureMeta(false, 3, false)).toEqual({
      ariaLabel: 'Open or create a document to filter layer labels',
      label: 'Filters',
      tooltip: 'Open or create a document to filter layer labels',
    });
  });

  it('reports active search and label filters while retaining the disclosure action', () => {
    expect(layerPanelFilterDisclosureMeta(true, 2, false)).toEqual({
      ariaLabel: 'Show layer label filters, 2 active filters',
      label: 'Filters · 2 active',
      tooltip: 'Show layer label filters, 2 active filters',
    });
    expect(layerPanelFilterDisclosureMeta(true, 1, true)).toEqual({
      ariaLabel: 'Hide layer label filters, 1 active filter',
      label: 'Filters · 1 active',
      tooltip: 'Hide layer label filters, 1 active filter',
    });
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
    const normalGroup = createGroupLayer({
      blendMode: 'normal',
      height: 10,
      name: 'Effects',
      opacity: 0.5,
      width: 10,
    });

    expect(layerRowMetaText(plainGroup)).toBe('Group');
    expect(layerRowMetaText(normalGroup)).toBe('Group · 50% · Normal');
  });

  it('can include direct child counts for group rows', () => {
    const plainGroup = createGroupLayer({ height: 10, name: 'Group', width: 10 });
    const normalGroup = createGroupLayer({
      blendMode: 'normal',
      height: 10,
      name: 'Effects',
      opacity: 0.5,
      width: 10,
    });

    expect(layerRowMetaText(plainGroup, 0)).toBe('Group · 0 children');
    expect(layerRowMetaText(plainGroup, 1)).toBe('Group · 1 child');
    expect(layerRowMetaText(normalGroup, 2)).toBe('Group · 2 children · 50% · Normal');
  });

  it('never prints a non-finite group child count', () => {
    const group = createGroupLayer({ height: 10, name: 'Group', width: 10 });

    expect(layerRowMetaText(group, Number.NaN)).toBe('Group · 0 children');
    expect(layerRowMetaTooltip(group, Number.NaN)).toMatch(/^Contains 0 direct children\. /);
  });

  it('calls out pass-through groups that are isolated by aggregate modifiers', () => {
    const opacityGroup = createGroupLayer({
      height: 10,
      name: 'Opacity group',
      opacity: 0.5,
      width: 10,
    });
    const maskedGroup = createGroupLayer({
      hasMask: true,
      height: 10,
      name: 'Masked group',
      width: 10,
    });
    const maskOffGroup = createGroupLayer({
      hasMask: true,
      height: 10,
      maskEnabled: false,
      name: 'Mask off group',
      width: 10,
    });
    const transformedGroup = createGroupLayer({
      height: 10,
      name: 'Moved group',
      width: 10,
    });
    transformedGroup.offset = { x: 12, y: 0 };

    expect(layerRowMetaText(opacityGroup)).toBe('Group · 50% · Isolated');
    expect(layerRowMetaText(maskedGroup)).toBe('Group · Isolated · Mask');
    expect(layerRowMetaText(maskOffGroup)).toBe('Group · Mask off');
    expect(layerRowMetaText(transformedGroup)).toBe('Group · Isolated');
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

  it('summarizes enabled and disabled layer style stacks', () => {
    const styledLayer = createRasterLayer({
      height: 10,
      name: 'Styled',
      width: 10,
    });
    styledLayer.styles = [createLayerStyle('drop-shadow'), createLayerStyle('outer-glow')];

    const disabledStyleLayer = createRasterLayer({
      height: 10,
      name: 'Paused styles',
      width: 10,
    });
    disabledStyleLayer.styles = [createLayerStyle('stroke')];
    disabledStyleLayer.styles[0].enabled = false;

    const styledGroup = createGroupLayer({
      height: 10,
      name: 'Styled group',
      width: 10,
    });
    styledGroup.styles = [createLayerStyle('drop-shadow')];

    expect(layerRowMetaText(styledLayer)).toBe('100% · Normal · 2 styles');
    expect(layerRowMetaText(disabledStyleLayer)).toBe('100% · Normal · styles off');
    expect(layerRowMetaText(styledGroup)).toBe('Group · Isolated · 1 style');
  });

  it('surfaces clipping membership and non-default adjustment scope', () => {
    const clipped = createRasterLayer({ clipToBelow: true, height: 10, name: 'Color', width: 10 });
    const scoped = createAdjustmentLayer({
      adjustmentScope: 'group',
      effects: [],
      height: 10,
      name: 'Grade',
      parentId: 'group',
      width: 10,
    });

    expect(layerRowMetaText(clipped)).toBe('100% · Normal · Clipped');
    expect(layerRowMetaText(scoped)).toBe('Adjustment · Parent group · 100% · Normal');
  });

  it('omits the default opacity and blend tokens only when asked', () => {
    const styled = createRasterLayer({ colorLabel: 'green', height: 10, name: 'Headline', width: 10 });
    styled.styles = [createLayerStyle('drop-shadow'), createLayerStyle('outer-glow')];

    expect(layerRowMetaText(styled)).toBe('100% · Normal · 2 styles · Green');
    expect(layerRowMetaText(styled, undefined, { omitDefaults: true })).toBe('2 styles · Green');
    expect(layerRowMetaText(styled, undefined, {})).toBe('100% · Normal · 2 styles · Green');
    expect(layerRowMetaText(styled, undefined, { omitDefaults: false })).toBe('100% · Normal · 2 styles · Green');
  });

  it('drops only the colour word when asked, and leaves the tooltip saying it', () => {
    const labelled = createRasterLayer({
      blendMode: 'multiply',
      colorLabel: 'red',
      height: 10,
      name: 'Hero Glow',
      opacity: 0.42,
      width: 10,
    });

    // The Layers row draws the colour twice: a 4px full-height stripe named
    // `Color label Red`, and the word at the end of the one 10px line that
    // truncates. Only the word goes; only for the caller that asks.
    expect(layerRowMetaText(labelled, undefined, { omitDefaults: true })).toBe('42% · Multiply · Red');
    expect(layerRowMetaText(labelled, undefined, { omitDefaults: true, omitLabeledColor: true })).toBe('42% · Multiply');
    expect(layerRowMetaText(labelled, undefined, { omitLabeledColor: true })).toBe('42% · Multiply');

    // The fact survives where nothing truncates. A tooltip routed through the
    // option would take the colour off the row's last remaining home for it.
    expect(layerRowMetaTooltip(labelled, undefined, { omitLabeledColor: true })).toContain('Red');
  });

  it('keeps a non-default opacity or blend mode when omitting defaults', () => {
    const fadedSoftLight = createRasterLayer({
      blendMode: 'soft-light',
      colorLabel: 'blue',
      height: 10,
      name: 'Overlay glow',
      opacity: 0.72,
      width: 10,
    });
    const fadedNormal = createRasterLayer({ height: 10, name: 'Faded', opacity: 0.5, width: 10 });
    const opaqueSoftLight = createRasterLayer({ blendMode: 'soft-light', height: 10, name: 'Glow', width: 10 });

    expect(layerRowMetaText(fadedSoftLight, undefined, { omitDefaults: true })).toBe('72% · Soft Light · Blue');
    expect(layerRowMetaText(fadedNormal, undefined, { omitDefaults: true })).toBe('50%');
    expect(layerRowMetaText(opaqueSoftLight, undefined, { omitDefaults: true })).toBe('Soft Light');
  });

  it('names the blend mode rather than drawing a blank line for an ordinary layer', () => {
    const plain = createRasterLayer({ height: 10, name: 'Background', width: 10 });

    expect(layerRowMetaText(plain, undefined, { omitDefaults: true })).toBe('Normal');
    expect(layerRowMetaText(plain, undefined, { allowEmpty: true, omitDefaults: true })).toBe('');
  });

  it('leaves adjustment scope, clipping, masks and group rows intact while omitting defaults', () => {
    const masked = createRasterLayer({ hasMask: true, height: 10, maskEnabled: false, name: 'Retouch', width: 10 });
    const scoped = createAdjustmentLayer({
      adjustmentScope: 'group',
      effects: [],
      height: 10,
      name: 'Grade',
      parentId: 'group',
      width: 10,
    });
    const normalGroup = createGroupLayer({ blendMode: 'normal', height: 10, name: 'Effects', opacity: 0.5, width: 10 });

    expect(layerRowMetaText(masked, undefined, { omitDefaults: true })).toBe('Mask off');
    expect(layerRowMetaText(scoped, undefined, { omitDefaults: true })).toBe('Adjustment · Parent group');
    expect(layerRowMetaText(normalGroup, 2, { omitDefaults: true })).toBe('2 children · 50% · Normal');
  });

  it('does not repeat the words the row\'s icons already say (Group, Clipped, Mask)', () => {
    const clipped = createRasterLayer({ clipToBelow: true, height: 10, name: 'Color', opacity: 0.5, width: 10 });
    const maskedOn = createRasterLayer({ hasMask: true, height: 10, maskEnabled: true, name: 'Retouch', opacity: 0.5, width: 10 });
    const group = createGroupLayer({ blendMode: 'normal', height: 10, name: 'Effects', width: 10 });

    expect(layerRowMetaText(clipped, undefined, { omitDefaults: true })).toBe('50%');
    expect(layerRowMetaText(maskedOn, undefined, { omitDefaults: true })).toBe('50%');
    expect(layerRowMetaText(group, 3, { omitDefaults: true })).toBe('3 children · Normal');
    // Without omitDefaults (the copied summary, dialogs) every word stays.
    expect(layerRowMetaText(clipped)).toBe('50% · Normal · Clipped');
    expect(layerRowMetaText(maskedOn)).toBe('50% · Normal · Mask');
    expect(layerRowMetaText(group, 3)).toBe('Group · 3 children · Normal');
    // A surface that draws no icons (the status bar) opts back in to the words.
    expect(layerRowMetaText(clipped, undefined, { omitDefaults: true, omitIconWords: false })).toBe('50% · Clipped');
    expect(layerRowMetaText(group, 3, { omitDefaults: true, omitIconWords: false })).toBe('Group · 3 children · Normal');
  });
});

describe('layer rows inside a group the compositor skips', () => {
  it('adds one short token ahead of everything the row would otherwise say', () => {
    const layer = createRasterLayer({ blendMode: 'multiply', height: 10, name: 'Retouch', opacity: 0.42, width: 10 });

    expect(layerRowMetaText(layer, undefined, { blockedByGroup: true, omitDefaults: true })).toBe('Group off · 42% · Multiply');
    expect(layerRowMetaTooltip(layer, undefined, { blockedByGroup: true })).toBe('Raster layer: Group off · 42% · Multiply.');
  });

  it('marks a nested group row without losing its own compositing sentence', () => {
    const nested = createGroupLayer({ height: 10, name: 'Retouch', width: 10 });

    expect(layerRowMetaText(nested, 2, { blockedByGroup: true, omitDefaults: true })).toBe('Group off · 2 children');
    expect(layerRowMetaTooltip(nested, 2, { blockedByGroup: true })).toBe(
      'Group off. Contains 2 direct children. Pass-through group: child blend modes see the layers below the group.',
    );
  });

  it('marks a blocked adjustment row and keeps its scope sentence', () => {
    const adjustment = createAdjustmentLayer({ effects: [], height: 10, name: 'Levels', width: 10 });

    expect(layerRowMetaTooltip(adjustment, undefined, { blockedByGroup: true })).toBe(
      'Adjustment layer: Group off · Adjustment · 100% · Normal. It affects the composited backdrop below it.',
    );
  });

  it('leaves an ordinary row byte-unchanged', () => {
    const layer = createRasterLayer({ height: 10, name: 'Retouch', width: 10 });

    expect(layerRowMetaText(layer, undefined, { blockedByGroup: false, omitDefaults: true }))
      .toBe(layerRowMetaText(layer, undefined, { omitDefaults: true }));
    expect(layerRowMetaTooltip(layer, undefined, { blockedByGroup: false })).toBe(layerRowMetaTooltip(layer));
    expect(layerRowMetaTooltip(layer, undefined, {})).toBe(layerRowMetaTooltip(layer));
  });
});

describe('adjustment row words', () => {
  function node(type: AdjustmentNode['type'], enabled = true): AdjustmentNode {
    return { enabled, id: type + String(enabled), params: {}, type };
  }

  it('names the adjustment instead of "Adjustment · 1 fx"', () => {
    const levels = createAdjustmentLayer({ effects: [node('levels')], height: 10, name: 'Look', width: 10 });

    expect(layerRowMetaText(levels, undefined, { omitDefaults: true })).toBe('Levels');
  });

  it('counts further enabled nodes and says when every node is off', () => {
    const stacked = createAdjustmentLayer({ effects: [node('levels'), node('curves'), node('vibrance', false)], height: 10, name: 'Look', width: 10 });
    const off = createAdjustmentLayer({ effects: [node('levels', false), node('curves', false)], height: 10, name: 'Look', width: 10 });
    const firstOff = createAdjustmentLayer({ effects: [node('levels', false), node('curves')], height: 10, name: 'Look', width: 10 });

    expect(layerRowMetaText(stacked, undefined, { omitDefaults: true })).toBe('Levels + 1');
    expect(layerRowMetaText(off, undefined, { omitDefaults: true })).toBe('Levels off');
    expect(layerRowMetaText(firstOff, undefined, { omitDefaults: true })).toBe('Curves');
  });

  it('keeps scope and opacity tokens after the name', () => {
    const scoped = createAdjustmentLayer({ effects: [node('levels')], height: 10, name: 'Look', opacity: 0.5, width: 10 });
    scoped.adjustmentScope = 'group';

    expect(layerRowMetaText(scoped, undefined, { omitDefaults: true })).toBe('Levels · Parent group · 50%');
  });

  it('falls back to Adjustment for an unknown op', () => {
    const unknown = createAdjustmentLayer({ effects: [{ enabled: true, id: 'x', params: {}, type: 'not-an-op' as AdjustmentNode['type'] }], height: 10, name: 'Look', width: 10 });

    expect(layerRowMetaText(unknown, undefined, { omitDefaults: true })).toBe('Adjustment · 1 fx');
  });

  it('leaves the tooltip and type label on the full wording', () => {
    const levels = createAdjustmentLayer({ effects: [node('levels')], height: 10, name: 'Look', width: 10 });

    expect(layerTypeLabel(levels)).toBe('Adjustment layer');
    expect(layerRowMetaText(levels)).toBe('Adjustment · 100% · Normal · 1 fx');
  });
});

describe('activeLayerStatusCopyText', () => {
  it('returns a compact no-layer handoff string', () => {
    expect(activeLayerStatusCopyText(null)).toBe('No active layer');
  });

  it('formats active layer state, geometry, blending, and stack details', () => {
    const layer = createRasterLayer({
      blendMode: 'screen',
      colorLabel: 'purple',
      hasMask: true,
      height: 600,
      locked: true,
      name: 'Headline',
      offset: { x: 12.4, y: 55.6 },
      opacity: 0.42,
      rotation: (7.2 * Math.PI) / 180,
      visible: false,
      width: 800,
    });
    layer.text = createTextContent(800, 600);
    layer.effects = [effect('fx-1')];
    layer.styles = [createLayerStyle('stroke')];

    expect(activeLayerStatusCopyText(layer)).toBe(
      [
        'Layer: Headline',
        'Type: Text layer',
        'State: Hidden, Locked',
        'Size: 800 × 600 px',
        'Position: x 12, y 56',
        'Rotation: 7°',
        'Opacity: 42%',
        'Blend: Screen',
        'Details: 42% · Screen · Mask · 1 fx · 1 style · Purple',
      ].join('\n'),
    );
  });
});

describe('smart object layer naming', () => {
  function smartObjectLayer(name = 'Placed art'): ReturnType<typeof createRasterLayer> {
    const layer = createRasterLayer({ height: 600, name, width: 800 });
    layer.smartObject = createSmartObjectContent('hero.psd');
    return layer;
  }

  it('names a Smart Object by its kind instead of calling it a raster layer', () => {
    expect(layerTypeLabel(smartObjectLayer())).toBe('Smart Object layer');
    expect(layerTypeLabel(createRasterLayer({ height: 10, name: 'Pixels', width: 10 }))).toBe('Raster layer');
  });

  it('keeps the text and vector ladders ahead of the Smart Object marker', () => {
    const text = smartObjectLayer('Headline');
    text.text = createTextContent(800, 600);
    expect(layerTypeLabel(text)).toBe('Text layer');
  });

  it('names a Smart Object in the row tooltip', () => {
    expect(layerRowMetaTooltip(smartObjectLayer())).toBe('Smart Object layer: Smart Object · 100% · Normal.');
  });

  it('spends the row line on the Smart Object token rather than a default blend mode', () => {
    expect(layerRowMetaText(smartObjectLayer(), undefined, { omitDefaults: true })).toBe('Smart Object');
    expect(layerRowMetaText(createRasterLayer({ height: 10, name: 'Pixels', width: 10 }), undefined, { omitDefaults: true })).toBe('Normal');
  });

  it('copies a turned layer rotation in degrees, not radians', () => {
    const layer = createRasterLayer({ height: 10, name: 'Turned', rotation: Math.PI / 4, width: 10 });
    expect(activeLayerStatusCopyText(layer)).toContain('Rotation: 45°');
    expect(activeLayerStatusCopyText({ ...layer, rotation: Math.PI / 2 })).toContain('Rotation: 90°');
    expect(activeLayerStatusCopyText({ ...layer, rotation: -0.0001 })).toContain('Rotation: 0°');
  });

  it('names the kind in the copyable active-layer status', () => {
    expect(activeLayerStatusCopyText(smartObjectLayer())).toBe(
      [
        'Layer: Placed art',
        'Type: Smart Object layer',
        'State: Visible, Unlocked',
        'Size: 800 × 600 px',
        'Position: x 0, y 0',
        'Rotation: 0°',
        'Opacity: 100%',
        'Blend: Normal',
        'Details: Smart Object · 100% · Normal',
      ].join('\n'),
    );
  });
});

describe('activeLayerStatusCopyText vector kinds', () => {
  it('names a closed-primitive vector layer a Shape layer', () => {
    const layer = createRasterLayer({ height: 40, name: 'Badge', width: 40 });
    layer.vector = {
      shapes: [{
        id: 'shape-1',
        path: shapePathFromRect('ellipse', { x: 0, y: 0, w: 40, h: 40 }),
        fill: createVectorFill(),
        stroke: createVectorStroke(),
      }],
    };

    expect(activeLayerStatusCopyText(layer)).toContain('Type: Shape layer');
  });

  it('names an all-open vector layer a Path layer', () => {
    const layer = createRasterLayer({ height: 40, name: 'Outline', width: 40 });
    layer.vector = {
      shapes: [{
        id: 'shape-1',
        path: shapePathFromRect('line', { x: 0, y: 0, w: 40, h: 40 }),
        fill: createVectorFill(),
        stroke: createVectorStroke({ enabled: true }),
      }],
    };

    expect(activeLayerStatusCopyText(layer)).toContain('Type: Path layer');
  });

  it('keeps text winning over vector when a layer somehow carries both', () => {
    const layer = createRasterLayer({ height: 40, name: 'Both', width: 40 });
    layer.text = createTextContent(40, 40);
    layer.vector = {
      shapes: [{
        id: 'shape-1',
        path: shapePathFromRect('rect', { x: 0, y: 0, w: 40, h: 40 }),
        fill: createVectorFill(),
        stroke: createVectorStroke(),
      }],
    };

    expect(activeLayerStatusCopyText(layer)).toContain('Type: Text layer');
  });
});

describe('layerRowMetaTooltip', () => {
  it('explains plain pass-through and isolated group modes', () => {
    expect(layerRowMetaTooltip(createGroupLayer({ height: 10, name: 'Plain group', width: 10 }))).toBe(
      'Pass-through group: child blend modes see the layers below the group.',
    );
    expect(layerRowMetaTooltip(createGroupLayer({
      blendMode: 'normal',
      height: 10,
      name: 'Normal group',
      width: 10,
    }))).toBe(
      'Group uses Normal mode, so children render as an isolated stack before compositing.',
    );
  });

  it('names the aggregate modifiers isolating pass-through groups', () => {
    const group = createGroupLayer({
      hasMask: true,
      height: 10,
      name: 'Modified group',
      opacity: 0.5,
      width: 10,
    });
    group.effects = [effect('fx-1')];

    expect(layerRowMetaTooltip(group)).toBe(
      'Pass-through group is isolated by opacity below 100%, an enabled mask, and enabled effects. Reset those modifiers to let child blend modes see the backdrop.',
    );
  });

  it('includes supplied direct-child counts for group rows', () => {
    expect(layerRowMetaTooltip(createGroupLayer({ height: 10, name: 'Plain group', width: 10 }), 1)).toBe(
      'Contains 1 direct child. Pass-through group: child blend modes see the layers below the group.',
    );
    expect(layerRowMetaTooltip(createGroupLayer({
      blendMode: 'normal',
      height: 10,
      name: 'Normal group',
      width: 10,
    }), 2.8)).toBe(
      'Contains 2 direct children. Group uses Normal mode, so children render as an isolated stack before compositing.',
    );
  });

  it('keeps the full opacity and blend detail the row line no longer spells out', () => {
    const plain = createRasterLayer({ height: 10, name: 'Background', width: 10 });

    expect(layerRowMetaText(plain, undefined, { omitDefaults: true })).toBe('Normal');
    expect(layerRowMetaTooltip(plain)).toBe('Raster layer: 100% · Normal.');
  });

  it('does not treat disabled masks as pass-through isolation', () => {
    expect(layerRowMetaTooltip(createGroupLayer({
      hasMask: true,
      height: 10,
      maskEnabled: false,
      name: 'Mask off group',
      width: 10,
    }))).toBe(
      'Pass-through group: child blend modes see the layers below the group.',
    );
  });

  it('summarizes non-group layer rows with their layer type', () => {
    expect(layerRowMetaTooltip(createRasterLayer({ height: 10, name: 'Pixels', width: 10 }))).toBe(
      'Raster layer: 100% · Normal.',
    );
  });

  it('names a live text layer a text layer rather than a raster one', () => {
    const layer = createRasterLayer({ height: 40, name: 'Headline', width: 40 });
    layer.text = createTextContent(40, 40);

    expect(layerRowMetaTooltip(layer)).toBe('Text layer: 100% · Normal.');
  });

  it('names a vector layer by the kind of geometry it carries', () => {
    const shape = createRasterLayer({ height: 40, name: 'Badge', width: 40 });
    shape.vector = {
      shapes: [{
        id: 'shape-1',
        path: shapePathFromRect('ellipse', { x: 0, y: 0, w: 40, h: 40 }),
        fill: createVectorFill(),
        stroke: createVectorStroke(),
      }],
    };
    const path = createRasterLayer({ clipToBelow: true, height: 40, name: 'Outline', width: 40 });
    path.vector = {
      shapes: [{
        id: 'shape-1',
        path: shapePathFromRect('line', { x: 0, y: 0, w: 40, h: 40 }),
        fill: createVectorFill(),
        stroke: createVectorStroke({ enabled: true }),
      }],
    };

    expect(layerRowMetaTooltip(shape)).toBe('Shape layer: 100% · Normal.');
    expect(layerRowMetaTooltip(path)).toBe(
      'Path layer: 100% · Normal · Clipped. Its pixels are clipped to the base sibling alpha.',
    );
  });

  it('agrees with the status bar and keeps text winning over vector', () => {
    const layer = createRasterLayer({ height: 40, name: 'Both', width: 40 });
    layer.text = createTextContent(40, 40);
    layer.vector = {
      shapes: [{
        id: 'shape-1',
        path: shapePathFromRect('rect', { x: 0, y: 0, w: 40, h: 40 }),
        fill: createVectorFill(),
        stroke: createVectorStroke(),
      }],
    };

    expect(layerRowMetaTooltip(layer)).toBe('Text layer: 100% · Normal.');
    expect(activeLayerStatusCopyText(layer)).toContain('Type: Text layer');
  });

  it('explains clipping and explicit adjustment scopes', () => {
    const clipped = createRasterLayer({ clipToBelow: true, height: 10, name: 'Color', width: 10 });
    const scoped = createAdjustmentLayer({
      adjustmentScope: 'group',
      effects: [],
      height: 10,
      name: 'Grade',
      parentId: 'group',
      width: 10,
    });

    expect(layerRowMetaTooltip(clipped)).toContain('clipped to the base sibling alpha');
    expect(layerRowMetaTooltip(scoped)).toContain('only content in its parent group');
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

  it('names the group that keeps a layer off the canvas in the eye control', () => {
    expect(layerVisibilityActionMeta({ name: 'Retouch', visible: true }, { blockedByGroupName: 'Portrait' })).toEqual({
      ariaLabel: 'Hide layer Retouch. Option-click to show only this layer. Group Portrait is off, so Retouch is not on the canvas.',
      tooltip: 'Hide Retouch (Option-click: show only this layer). Group Portrait is off, so Retouch is not on the canvas.',
    });
  });

  it('leaves the visibility strings byte-unchanged when nothing blocks the layer', () => {
    const plain = layerVisibilityActionMeta({ name: 'Retouch', visible: true });

    expect(layerVisibilityActionMeta({ name: 'Retouch', visible: true }, {})).toEqual(plain);
    expect(layerVisibilityActionMeta({ name: 'Retouch', visible: true }, { blockedByGroupName: null })).toEqual(plain);
    expect(layerVisibilityActionMeta({ name: 'Retouch', visible: true }, { blockedByGroupName: '' })).toEqual(plain);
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
      ariaLabel: 'Select layer mask for Portrait. Shift-click to disable mask, Option-click to view it alone, ⌘-click to load it as a selection.',
      tooltip: 'Edit mask for Portrait (Shift-click: disable mask · Option-click: view alone · ⌘-click: select)',
    });
    expect(layerMaskActionMeta({ maskEnabled: false, name: 'Portrait' }, true)).toEqual({
      ariaLabel: 'Layer mask selected for Portrait. Shift-click to enable mask, Option-click to view it alone, ⌘-click to load it as a selection.',
      tooltip: 'Editing mask for Portrait (Shift-click: enable mask · Option-click: view alone · ⌘-click: select)',
    });
  });
});

describe('row modifier words follow the platform', () => {
  it('spells the eye gesture Alt on Windows and Option on a Mac', () => {
    expect(layerVisibilityActionMeta({ name: 'Retouch', visible: true }, { platform: 'Win32' })).toEqual({
      ariaLabel: 'Hide layer Retouch. Alt-click to show only this layer.',
      tooltip: 'Hide Retouch (Alt-click: show only this layer)',
    });
    expect(layerVisibilityActionMeta({ name: 'Retouch', visible: true }, { platform: 'MacIntel' }).tooltip)
      .toBe('Hide Retouch (Option-click: show only this layer)');
  });

  it('names Alt-click and Ctrl-click on the mask thumbnail', () => {
    expect(layerMaskActionMeta({ maskEnabled: true, name: 'Portrait' }, false, 'Win32')).toEqual({
      ariaLabel: 'Select layer mask for Portrait. Shift-click to disable mask, Alt-click to view it alone, Ctrl-click to load it as a selection.',
      tooltip: 'Edit mask for Portrait (Shift-click: disable mask · Alt-click: view alone · Ctrl-click: select)',
    });
    expect(layerMaskActionMeta({ maskEnabled: false, name: 'Portrait' }, true, 'MacIntel').tooltip)
      .toBe('Editing mask for Portrait (Shift-click: enable mask · Option-click: view alone · ⌘-click: select)');
  });
});

describe('layerVisibilityAnnouncement', () => {
  // The polarity is the contract most likely to invert: the caller passes the
  // layer as it stood BEFORE the press, so `visible: true` means the press hid
  // it. Both directions are pinned so an inversion cannot pass.
  it('states the visibility the press produced, not the action it performed', () => {
    expect(layerVisibilityAnnouncement({ name: 'Annotation dots', visible: true })).toBe('Annotation dots hidden.');
    expect(layerVisibilityAnnouncement({ name: 'Annotation dots', visible: false })).toBe('Annotation dots shown.');
  });

  it('reuses the eye control blocked-by-group clause when the layer is shown but still off', () => {
    expect(
      layerVisibilityAnnouncement({ name: 'Annotation dots', visible: false }, { blockedByGroupName: 'Live design stack' }),
    ).toBe('Annotation dots shown. Group Live design stack is off, so Annotation dots is not on the canvas.');

    // The clause is the same string the eye's own accessible name carries.
    expect(layerVisibilityActionMeta({ name: 'Annotation dots', visible: true }, { blockedByGroupName: 'Live design stack' }).ariaLabel)
      .toContain('Group Live design stack is off, so Annotation dots is not on the canvas.');
  });

  it('leaves the group clause off a layer the press just hid', () => {
    // The layer is off for its own reason now; the ancestor group contradicts
    // nothing, so the clause would be noise on top of an answer already given.
    expect(
      layerVisibilityAnnouncement({ name: 'Annotation dots', visible: true }, { blockedByGroupName: 'Live design stack' }),
    ).toBe('Annotation dots hidden.');
  });

  it('names the whole selection when one press changes more than one layer', () => {
    expect(layerVisibilityAnnouncement({ name: 'Annotation dots', visible: true }, { selectedLayerCount: 3 }))
      .toBe('3 selected layers hidden.');
    expect(layerVisibilityAnnouncement({ name: 'Annotation dots', visible: false }, { selectedLayerCount: 3 }))
      .toBe('3 selected layers shown.');
  });

  it('falls back to the named layer at the singular boundary', () => {
    // `1 selected layers hidden.` is the defect this boundary exists to stop.
    expect(layerVisibilityAnnouncement({ name: 'Annotation dots', visible: true }, { selectedLayerCount: 1 }))
      .toBe('Annotation dots hidden.');
    expect(layerVisibilityAnnouncement({ name: 'Annotation dots', visible: true }, { selectedLayerCount: 0 }))
      .toBe('Annotation dots hidden.');
  });

  it('keeps the group clause out of the batch sentence, which names no single layer', () => {
    expect(
      layerVisibilityAnnouncement(
        { name: 'Annotation dots', visible: false },
        { blockedByGroupName: 'Live design stack', selectedLayerCount: 3 },
      ),
    ).toBe('3 selected layers shown.');
  });
});

describe('layerGroupCompositingContextActionMeta', () => {
  it('enables context-menu group compositing switches when the mode would change', () => {
    expect(layerGroupCompositingContextActionMeta('normal', createGroupLayer({ height: 10, name: 'Group', width: 10 }))).toEqual({
      disabled: false,
      label: 'Set group Normal',
    });
    expect(layerGroupCompositingContextActionMeta('pass-through', createGroupLayer({
      blendMode: 'normal',
      height: 10,
      name: 'Group',
      width: 10,
    }))).toEqual({
      disabled: false,
      label: 'Set group Pass-through',
    });
  });

  it('explains already-current and non-group disabled states', () => {
    expect(layerGroupCompositingContextActionMeta('pass-through', createGroupLayer({ height: 10, name: 'Group', width: 10 }))).toEqual({
      disabled: true,
      disabledReason: 'Group already uses Pass-through',
      label: 'Set group Pass-through',
    });
    expect(layerGroupCompositingContextActionMeta('normal', createRasterLayer({ height: 10, name: 'Pixels', width: 10 }))).toEqual({
      disabled: true,
      disabledReason: 'Select a group layer first',
      label: 'Set group Normal',
    });
  });
});

describe('layer panel footer action metadata', () => {
  it('describes document creation actions and no-document recovery', () => {
    expect(layerPanelFooterActionMeta('add-layer', { activeLayer: null, hasDocument: true })).toEqual({
      ariaLabel: 'New layer',
      tooltip: 'New layer',
    });
    expect(layerPanelFooterActionMeta('add-group', { activeLayer: null, hasDocument: true })).toEqual({
      ariaLabel: 'New group',
      tooltip: 'New group',
    });
    expect(layerPanelFooterActionMeta('add-group', { activeLayer: null, hasDocument: false })).toEqual({
      ariaLabel: 'Open or create a document to add a group',
      tooltip: 'Open or create a document to add a group',
    });
  });

  it('names the destination group a new layer will land inside', () => {
    expect(layerPanelFooterActionMeta('add-layer', {
      activeLayer: { hasMask: false, name: 'Dodge pass' },
      hasDocument: true,
      newLayerParent: { name: 'Retouch group', type: 'group' },
    })).toEqual({
      ariaLabel: 'New layer in Retouch group',
      tooltip: 'New layer in Retouch group',
    });
  });

  it('keeps the document-level sentence when a new layer lands at the root', () => {
    expect(layerPanelFooterActionMeta('add-layer', {
      activeLayer: { hasMask: false, name: 'Background' },
      hasDocument: true,
      newLayerParent: null,
    })).toEqual({
      ariaLabel: 'New layer',
      tooltip: 'New layer',
    });
    expect(layerPanelFooterActionMeta('add-layer', {
      activeLayer: null,
      hasDocument: false,
      newLayerParent: { name: 'Retouch group', type: 'group' },
    })).toEqual({
      ariaLabel: 'Open or create a document to add a layer',
      tooltip: 'Open or create a document to add a layer',
    });
  });

  it('explains mask creation states from document and active layer context', () => {
    expect(layerPanelFooterActionMeta('add-mask', { activeLayer: null, hasDocument: false })).toEqual({
      ariaLabel: 'Open or create a document to add a layer mask',
      tooltip: 'Open or create a document to add a layer mask',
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
      tooltip: 'Add layer mask to Portrait',
    });
  });

  it('names the active layer for duplicate, delete, and ordering actions', () => {
    const activeLayer = { hasMask: false, name: 'Retouch' };

    expect(layerPanelFooterActionMeta('duplicate', { activeLayer, hasDocument: true })).toEqual({
      ariaLabel: 'Duplicate layer Retouch',
      tooltip: 'Duplicate layer Retouch',
    });
    expect(layerPanelFooterActionMeta('delete', { activeLayer, hasDocument: true })).toEqual({
      ariaLabel: 'Delete layer Retouch',
      tooltip: 'Delete layer Retouch',
    });
    expect(layerPanelFooterActionMeta('move-up', { activeLayer, hasDocument: true })).toEqual({
      ariaLabel: 'Move layer Retouch up',
      tooltip: 'Move layer Retouch up',
    });
    expect(layerPanelFooterActionMeta('move-down', { activeLayer, hasDocument: true })).toEqual({
      ariaLabel: 'Move layer Retouch down',
      tooltip: 'Move layer Retouch down',
    });
  });

  it('explains that a layer must be selected for active-layer actions', () => {
    expect(layerPanelFooterActionMeta('duplicate', { activeLayer: null, hasDocument: true })).toEqual({
      ariaLabel: 'Select a layer to duplicate',
      tooltip: 'Select a layer to duplicate',
    });
    expect(layerPanelFooterActionMeta('move-down', { activeLayer: null, hasDocument: true })).toEqual({
      ariaLabel: 'Select a layer to move down',
      tooltip: 'Select a layer to move down',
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
    expect(layerPanelHeaderControlMeta('blend-mode', { name: 'Retouch', type: 'raster' })).toEqual({
      ariaLabel: 'Blend mode for layer Retouch',
      tooltip: 'Blend mode for Retouch. Hover a mode to preview it.',
    });
    expect(layerPanelHeaderControlMeta('opacity', { name: 'Retouch', type: 'raster' })).toEqual({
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

  it('explains that adjustment layers use opacity instead of a blend-mode control', () => {
    expect(layerPanelHeaderControlMeta('blend-mode', { name: 'Cinematic grade', type: 'adjustment' })).toEqual({
      ariaLabel: 'Blend mode unavailable for adjustment layer Cinematic grade',
      tooltip: 'Adjustment layers use Normal blending. Use layer or effect opacity to control intensity.',
    });
  });
});
