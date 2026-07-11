import { describe, expect, it } from 'vitest';

import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { createDocument } from '@/model/Document';
import { createGroupLayer, createLayerStyle, createRasterLayer } from '@/model/Layer';

import {
  stampVisibleActionMeta,
  stampVisibleInsertIndex,
  stampVisibleLayerName,
  stampVisibleSummary,
} from './stampVisible';

describe('stampVisibleActionMeta', () => {
  it('explains when stamping the visible composite is unavailable', () => {
    const hidden = createRasterLayer({ id: 'hidden', name: 'Hidden', visible: false, width: 10, height: 10 });
    const doc = createDocument({ name: 'Hidden only', width: 10, height: 10, layers: [hidden] });

    expect(stampVisibleActionMeta(null)).toEqual({
      disabled: true,
      disabledReason: 'Open or create a document first',
      label: 'Stamp Visible',
    });
    expect(stampVisibleActionMeta(doc)).toEqual({
      disabled: true,
      disabledReason: 'Show at least one layer first',
      label: 'Stamp Visible',
    });
  });

  it('enables stamping when at least one layer is visible', () => {
    const visible = createRasterLayer({ id: 'visible', name: 'Visible', width: 10, height: 10 });
    const doc = createDocument({ name: 'Visible', width: 10, height: 10, layers: [visible] });

    expect(stampVisibleActionMeta(doc)).toEqual({
      disabled: false,
      label: 'Stamp Visible',
    });
  });
});

describe('stampVisibleSummary', () => {
  it('returns null without a visible source layer', () => {
    const hidden = createRasterLayer({ id: 'hidden', name: 'Hidden', visible: false, width: 10, height: 10 });
    const doc = createDocument({ name: 'Hidden only', width: 10, height: 10, layers: [hidden] });

    expect(stampVisibleSummary(null)).toBeNull();
    expect(stampVisibleSummary(doc)).toBeNull();
  });

  it('counts visible masks, effects, styles, hidden layers, and insertion metadata', () => {
    const effect = {
      id: 'effect-1',
      type: 'levels',
      params: {},
      enabled: true,
    } satisfies AdjustmentNode;
    const base = {
      ...createRasterLayer({ id: 'base', name: 'Base', width: 10, height: 10, hasMask: true }),
      effects: [effect],
    };
    const hidden = createRasterLayer({ id: 'hidden', name: 'Hidden', visible: false, width: 10, height: 10 });
    const top = {
      ...createRasterLayer({ id: 'top', name: 'Top', width: 10, height: 10 }),
      styles: [createLayerStyle('stroke'), createLayerStyle('outer-glow')],
    };
    const doc = createDocument({ name: 'Layered', width: 10, height: 10, layers: [base, hidden, top], activeLayerId: base.id });

    expect(stampVisibleSummary(doc)).toEqual({
      effectCount: 1,
      hiddenLayerCount: 1,
      insertIndex: 1,
      layerName: 'Stamped visible',
      maskCount: 1,
      styleCount: 2,
      visibleLayerCount: 2,
    });
  });
});

describe('stampVisibleLayerName', () => {
  it('uses a readable collision-free layer name', () => {
    const first = createRasterLayer({ id: 'stamp-1', name: 'Stamped visible', width: 10, height: 10 });
    const second = createRasterLayer({ id: 'stamp-2', name: 'Stamped visible 2', width: 10, height: 10 });
    const doc = createDocument({ name: 'Names', width: 10, height: 10, layers: [first, second] });

    expect(stampVisibleLayerName(doc)).toBe('Stamped visible 3');
  });
});

describe('stampVisibleInsertIndex', () => {
  it('places the stamped root layer above the active top-level layer subtree', () => {
    const base = createRasterLayer({ id: 'base', name: 'Base', width: 10, height: 10 });
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 10, height: 10 });
    const child = createRasterLayer({ id: 'child', name: 'Child', width: 10, height: 10, parentId: group.id });
    const top = createRasterLayer({ id: 'top', name: 'Top', width: 10, height: 10 });
    const doc = createDocument({ name: 'Nested', width: 10, height: 10, layers: [base, group, child, top], activeLayerId: child.id });

    expect(stampVisibleInsertIndex(doc)).toBe(3);
  });
});
