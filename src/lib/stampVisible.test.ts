import { describe, expect, it } from 'vitest';

import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { createDocument } from '@/model/Document';
import { createLayerStyle } from '@/model/Layer';
import { makeGroupLayer, makeRasterLayer, makeSingleLayerDocument } from '@/test/factories';

import {
  stampVisibleActionMeta,
  stampVisibleInsertIndex,
  stampVisibleLayerName,
  stampVisibleSummary,
} from './stampVisible';

describe('stampVisibleActionMeta', () => {
  it('explains when stamping the visible composite is unavailable', () => {
    const doc = makeSingleLayerDocument({ id: 'hidden', name: 'Hidden', visible: false }, { name: 'Hidden only' });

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
    const doc = makeSingleLayerDocument({ id: 'visible', name: 'Visible' }, { name: 'Visible' });

    expect(stampVisibleActionMeta(doc)).toEqual({
      disabled: false,
      label: 'Stamp Visible',
    });
  });
});

describe('stampVisibleSummary', () => {
  it('returns null without a visible source layer', () => {
    const doc = makeSingleLayerDocument({ id: 'hidden', name: 'Hidden', visible: false }, { name: 'Hidden only' });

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
      ...makeRasterLayer({ id: 'base', name: 'Base', hasMask: true }),
      effects: [effect],
    };
    const hidden = makeRasterLayer({ id: 'hidden', name: 'Hidden', visible: false });
    const top = {
      ...makeRasterLayer({ id: 'top', name: 'Top' }),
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
    const first = makeRasterLayer({ id: 'stamp-1', name: 'Stamped visible' });
    const second = makeRasterLayer({ id: 'stamp-2', name: 'Stamped visible 2' });
    const doc = createDocument({ name: 'Names', width: 10, height: 10, layers: [first, second] });

    expect(stampVisibleLayerName(doc)).toBe('Stamped visible 3');
  });
});

describe('stampVisibleInsertIndex', () => {
  it('places the stamped root layer above the active top-level layer subtree', () => {
    const base = makeRasterLayer({ id: 'base', name: 'Base' });
    const group = makeGroupLayer({ id: 'group', name: 'Group' });
    const child = makeRasterLayer({ id: 'child', name: 'Child', parentId: group.id });
    const top = makeRasterLayer({ id: 'top', name: 'Top' });
    const doc = createDocument({ name: 'Nested', width: 10, height: 10, layers: [base, group, child, top], activeLayerId: child.id });

    expect(stampVisibleInsertIndex(doc)).toBe(3);
  });
});
