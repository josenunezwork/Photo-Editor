import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { closeLayerUngroupReview, requestLayerUngroupReview, useLayerUngroupReviewStore } from './layerUngroupReviewStore';

function installGroup(overrides: Partial<Layer>) {
  const base = createRasterLayer({ id: 'base', name: 'Base', width: 10, height: 10 });
  const child = createRasterLayer({ id: 'child', name: 'Child', width: 10, height: 10, parentId: 'group' });
  const group: Layer = { ...createGroupLayer({ id: 'group', name: 'Treatment', width: 10, height: 10 }), ...overrides };
  useEditorStore.getState().setDocument(createDocument({
    name: 'Review',
    width: 10,
    height: 10,
    layers: [base, child, group],
    activeLayerId: group.id,
  }));
  requestLayerUngroupReview(group.id);
  return useLayerUngroupReviewStore.getState().review?.impact;
}

beforeEach(() => {
  closeLayerUngroupReview();
  useEditorStore.setState({ resourceBridge: null, automationIsolationQuarantine: null });
  useEditorStore.getState().setDocument(null);
});

afterEach(() => {
  closeLayerUngroupReview();
  useEditorStore.getState().setDocument(null);
});

describe('ungroup review numeric formatting', () => {
  it('formats opacity, degree rotation, and offsets without float noise', () => {
    const impact = installGroup({
      opacity: 0.57,
      rotation: Math.PI / 6,
      offset: { x: 10.333333333333334, y: 0 },
    });

    expect(impact?.settings).toContain('Opacity: 57%');
    const transform = impact?.settings.find((entry) => entry.startsWith('Transform:'));
    expect(transform).toBeDefined();
    expect(transform).toContain('rotation 30°');
    expect(transform).toContain('offset 10.3, 0 px');
    expect(impact?.settings.some((entry) => /\d\.\d{4,}/.test(entry))).toBe(false);
  });

  it('normalizes wrapped and negative rotations into (-180, 180] and rounds fractional sizes', () => {
    const wrapped = installGroup({
      rotation: 2 * Math.PI + Math.PI / 6,
      size: { w: 12.666666666666666, h: 10 },
    });
    expect(wrapped?.settings).toContain('Transform: offset 0, 0 px; size 12.7 × 10 px; rotation 30°');

    const negative = installGroup({ rotation: -Math.PI / 6 });
    expect(negative?.settings).toContain('Transform: offset 0, 0 px; size 10 × 10 px; rotation -30°');

    const halfTurn = installGroup({ rotation: -Math.PI });
    expect(halfTurn?.settings).toContain('Transform: offset 0, 0 px; size 10 × 10 px; rotation 180°');
  });
});
