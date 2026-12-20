import { describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createLayerStyle, createRasterLayer, type Layer } from '@/model/Layer';

import { layerContextMenuItems, layerStyleMenuTargets } from './LayersPanel';

type MenuItem = ReturnType<typeof layerContextMenuItems>[number];

const styled: Layer = { ...createRasterLayer({ id: 'styled', name: 'Styled', width: 20, height: 20 }), styles: [createLayerStyle('drop-shadow')] };
const plain = createRasterLayer({ id: 'plain', name: 'Plain', width: 20, height: 20 });
const adjustment = createAdjustmentLayer({ id: 'tone', name: 'Tone', width: 20, height: 20, effects: [] });
const document = createDocument({ name: 'Menu', width: 20, height: 20, layers: [styled, plain, adjustment], activeLayerId: styled.id });

function styleMenu(layer: Layer, hasStyleClipboard: boolean, selectedLayerCount = 1, selectedLayerIds?: ReadonlySet<string>): MenuItem[] | undefined {
  return layerContextMenuItems(document, layer, false, true, selectedLayerCount, false, hasStyleClipboard, selectedLayerIds)
    .find((item) => item.label === 'Layer Styles')?.children;
}
const summary = (items: MenuItem[] | undefined) => items?.map((item) => [item.label, item.disabled ? item.disabledReason : 'enabled']);

describe('Layers context menu: Layer Styles', () => {
  it('offers Copy and Clear on a styled layer, and Paste once a style is copied', () => {
    expect(summary(styleMenu(styled, false))).toEqual([
      ['Copy Layer Style', 'enabled'],
      ['Paste Layer Style', 'Copy a layer style first'],
      ['Clear Layer Styles', 'enabled'],
    ]);
    expect(summary(styleMenu(plain, true))).toEqual([
      ['Copy Layer Style', 'This layer has no layer styles'],
      ['Paste Layer Style', 'enabled'],
      ['Clear Layer Styles', 'This layer has no layer styles'],
    ]);
  });

  it('names the selection Paste will reach', () => {
    expect(styleMenu(plain, true, 3)?.[1]?.label).toBe('Paste Layer Style to 3 Selected Layers');
  });

  it('is absent on layers that cannot show styles', () => {
    expect(styleMenu(adjustment, true)).toBeUndefined();
  });

  it('clears the whole selection when the row is part of it, and says how many', () => {
    const both = new Set([styled.id, plain.id]);
    const clear = styleMenu(plain, false, 2, both)?.[2];
    expect(clear).toMatchObject({ label: 'Clear Layer Styles from 2 Selected Layers', disabled: false });
    const none = styleMenu(plain, false, 2, new Set([plain.id, 'other']))?.[2];
    expect([none?.label, none?.disabledReason]).toEqual(['Clear Layer Styles from 2 Selected Layers', 'No selected layer has layer styles']);
  });

  it('acts on the selection only when the clicked row belongs to it', () => {
    expect(layerStyleMenuTargets(plain.id, [styled.id, plain.id])).toEqual([styled.id, plain.id]);
    expect(layerStyleMenuTargets(plain.id, [styled.id, adjustment.id])).toEqual([plain.id]);
    expect(layerStyleMenuTargets(plain.id, [plain.id])).toEqual([plain.id]);
  });
});
