import { describe, expect, it } from 'vitest';

import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { createDocument } from '@/model/Document';
import { createLayerStyle, type Layer } from '@/model/Layer';
import { makeAdjustmentLayer, makeGroupLayer, makeRasterLayer } from '@/test/factories';

import { layerMergeDownActionMeta, layerMergeDownLockReason, layerMergeDownSummary, mergedNameFor } from './layerMerge';

describe('layerMergeDownActionMeta', () => {
  it('explains when a layer can or cannot merge down from contextual UI', () => {
    const base = makeRasterLayer({ id: 'base', name: 'Base' });
    const group = makeGroupLayer({ id: 'group', name: 'Group' });
    const child = makeRasterLayer({ id: 'child', name: 'Child', parentId: group.id });
    const upper = makeRasterLayer({ id: 'upper', name: 'Upper' });
    const doc = createDocument({ name: 'Test', width: 10, height: 10, layers: [base, group, child, upper] });

    expect(layerMergeDownActionMeta(null, upper)).toEqual({
      disabled: true,
      disabledReason: 'Open or create a document first',
      label: 'Merge Down',
    });
    expect(layerMergeDownActionMeta(null, null)).toEqual({
      disabled: true,
      disabledReason: 'Open or create a document first',
      label: 'Merge Down',
    });
    expect(layerMergeDownActionMeta(doc, null)).toEqual({
      disabled: true,
      disabledReason: 'Select a layer first',
      label: 'Merge Down',
    });
    expect(layerMergeDownActionMeta(doc, makeRasterLayer({ id: 'missing', name: 'Missing' }))).toEqual({
      disabled: true,
      disabledReason: 'Layer is not in the current document',
      label: 'Merge Down',
    });
    expect(layerMergeDownActionMeta(doc, base)).toEqual({
      disabled: true,
      disabledReason: 'No same-level layer below',
      label: 'Merge Down',
    });
    expect(layerMergeDownActionMeta(doc, group)).toEqual({
      disabled: true,
      disabledReason: 'Group layers cannot merge down directly',
      label: 'Merge Down',
    });
    expect(layerMergeDownActionMeta(doc, child)).toEqual({
      disabled: true,
      disabledReason: 'No same-level layer below',
      label: 'Merge Down',
    });
    expect(layerMergeDownActionMeta(doc, upper)).toEqual({
      disabled: true,
      disabledReason: 'Layer below is a group',
      label: 'Merge Down',
    });
    expect(layerMergeDownActionMeta(createDocument({ name: 'Pair', width: 10, height: 10, layers: [base, upper] }), upper)).toEqual({
      disabled: false,
      label: 'Merge Down',
    });
  });
});

describe('layerMergeDownSummary', () => {
  it('returns null without a valid mergeable active/lower layer pair', () => {
    const base = makeRasterLayer({ id: 'base', name: 'Base' });
    const group = makeGroupLayer({ id: 'group', name: 'Group' });
    const child = makeRasterLayer({ id: 'child', name: 'Child', parentId: group.id });
    const doc = createDocument({ name: 'Test', width: 10, height: 10, layers: [base, group, child] });

    expect(layerMergeDownSummary(null, base.id)).toBeNull();
    expect(layerMergeDownSummary(doc, null)).toBeNull();
    expect(layerMergeDownSummary(doc, 'missing')).toBeNull();
    expect(layerMergeDownSummary(doc, base.id)).toBeNull();
    expect(layerMergeDownSummary(doc, group.id)).toBeNull();
    expect(layerMergeDownSummary(doc, child.id)).toBeNull();
  });

  it('describes the active and lower layer names for a basic merge', () => {
    const base = makeRasterLayer({ id: 'base', name: 'Retouch Base' });
    const dodge = makeRasterLayer({ id: 'dodge', name: 'Dodge' });
    const doc = createDocument({ name: 'Test', width: 10, height: 10, layers: [base, dodge], activeLayerId: dodge.id });

    expect(layerMergeDownSummary(doc, dodge.id)).toEqual({
      activeLayerId: dodge.id,
      activeLayerName: dodge.name,
      body: 'Merge “Dodge” down into “Retouch Base”? The current visible composite of the two layers will be rasterized into “Retouch Base merged”. This can be undone from History.',
      confirmLabel: 'Merge Down',
      effectCount: 0,
      hiddenSourceCount: 0,
      lowerLayerId: base.id,
      lowerLayerName: base.name,
      maskCount: 0,
      mergedLayerName: 'Retouch Base merged',
      styleCount: 0,
      title: 'Merge Down',
      visibleSourceCount: 2,
    });
  });

  it('counts only visible source masks, effects, and styles while warning about hidden sources', () => {
    const effect = {
      id: 'effect-1',
      type: 'levels',
      params: {},
      enabled: true,
    } satisfies AdjustmentNode;
    const hiddenLower = makeRasterLayer({
      id: 'hidden',
      name: 'Hidden Notes',
      visible: false,
      hasMask: true,
    });
    const adjustment = {
      ...makeAdjustmentLayer({ id: 'adjustment', name: 'Color Grade', effects: [effect] }),
      styles: [createLayerStyle('outer-glow')],
    };
    const doc = createDocument({ name: 'Test', width: 10, height: 10, layers: [hiddenLower, adjustment], activeLayerId: adjustment.id });

    expect(layerMergeDownSummary(doc, adjustment.id)).toEqual({
      activeLayerId: adjustment.id,
      activeLayerName: adjustment.name,
      body: 'Merge “Color Grade” down into “Hidden Notes”? The current visible composite of the two layers will be rasterized into “Hidden Notes merged”. This bakes 1 live effect and 1 layer style into pixels. 1 hidden source layer will be discarded without contributing visible pixels. The merged layer will not look exactly the same: “Color Grade” will change only “Hidden Notes”, not the layers under it. This can be undone from History.',
      confirmLabel: 'Merge Down',
      effectCount: 1,
      hiddenSourceCount: 1,
      lowerLayerId: hiddenLower.id,
      lowerLayerName: hiddenLower.name,
      maskCount: 0,
      mergedLayerName: 'Hidden Notes merged',
      styleCount: 1,
      title: 'Merge Down',
      visibleSourceCount: 1,
    });
  });

  it('does not claim disabled masks, effects, or styles are baked; reports them as discarded', () => {
    const effect = { id: 'effect-off', type: 'levels', params: {}, enabled: false } satisfies AdjustmentNode;
    const lower = makeRasterLayer({ id: 'lower', name: 'Lower' });
    const upper = {
      ...makeAdjustmentLayer({ id: 'upper', name: 'Upper', effects: [effect] }),
      hasMask: true,
      maskEnabled: false,
    };
    const doc = createDocument({ name: 'Test', width: 10, height: 10, layers: [lower, upper], activeLayerId: upper.id });
    const summary = layerMergeDownSummary(doc, upper.id);

    expect(summary?.maskCount).toBe(0);
    expect(summary?.effectCount).toBe(0);
    expect(summary?.body).not.toContain('bakes');
    expect(summary?.body).toContain('1 disabled mask and 1 disabled live effect will be discarded');
  });
});

describe('Merge Down locks and look changes', () => {
  function pairDocument(lower: Layer, upper: Layer, extra: Layer[] = [], above: Layer[] = []) {
    return createDocument({ name: 'Pair', width: 10, height: 10, layers: [...extra, lower, upper, ...above], activeLayerId: upper.id });
  }

  it('disables Merge Down and offers no confirmation while the lower layer is locked', () => {
    const lower = { ...makeRasterLayer({ id: 'lower', name: 'Lower' }), locked: true };
    const upper = makeRasterLayer({ id: 'upper', name: 'Upper' });

    expect(layerMergeDownActionMeta(pairDocument(lower, upper), upper)).toEqual({ disabled: true, disabledReason: 'Unlock “Lower” first', label: 'Merge Down' });
    expect(layerMergeDownSummary(pairDocument(lower, upper), upper.id)).toBeNull();
    const lockedUpper = { ...upper, locked: true };
    const unlockedLower = { ...lower, locked: false };
    expect(layerMergeDownActionMeta(pairDocument(unlockedLower, lockedUpper), lockedUpper)).toEqual({ disabled: false, label: 'Merge Down' });
    expect(layerMergeDownLockReason(pairDocument(unlockedLower, lockedUpper), unlockedLower)).toBeNull();
  });

  it('disables Merge Down inside a locked group and names the group', () => {
    const group = { ...makeGroupLayer({ id: 'g', name: 'Shelf' }), locked: true };
    const lower = makeRasterLayer({ id: 'lower', name: 'Lower', parentId: 'g' });
    const upper = makeRasterLayer({ id: 'upper', name: 'Upper', parentId: 'g' });
    const document = pairDocument(lower, upper, [group]);

    expect(layerMergeDownActionMeta(document, upper)).toEqual({ disabled: true, disabledReason: 'Unlock “Shelf” first', label: 'Merge Down' });
    expect(layerMergeDownSummary(document, upper.id)).toBeNull();
    expect(layerMergeDownLockReason(pairDocument(lower, upper, [{ ...group, locked: false }]), lower)).toBeNull();
  });

  it('promises nothing extra when the merge keeps the look', () => {
    const base = makeRasterLayer({ id: 'base', name: 'Base', blendMode: 'multiply' });
    const clipped = makeRasterLayer({ id: 'clipped', name: 'Clipped', clipToBelow: true, blendMode: 'screen' });
    const body = layerMergeDownSummary(pairDocument(base, clipped), clipped.id)?.body;

    expect(body).not.toContain('will not look exactly the same');
  });

  it('says how the merged layer will differ from what is on screen', () => {
    const under = makeRasterLayer({ id: 'under', name: 'Under' });
    const lower = makeRasterLayer({ id: 'lower', name: 'Lower' });
    const shadow = makeRasterLayer({ id: 'shadow', name: 'Shadow', blendMode: 'multiply' });
    expect(layerMergeDownSummary(pairDocument(lower, shadow, [under]), shadow.id)?.body).toContain(
      ' The merged layer will not look exactly the same: “Shadow” will blend with “Lower” only, not the layers under it. This can be undone',
    );

    const grade = makeAdjustmentLayer({ id: 'grade', name: 'Grade' });
    expect(layerMergeDownSummary(pairDocument(lower, grade), grade.id)?.body).toContain('“Grade” will change only “Lower”, not the layers under it.');

    const multiplyLower = makeRasterLayer({ id: 'lower', name: 'Lower', blendMode: 'multiply' });
    expect(layerMergeDownSummary(pairDocument(multiplyLower, makeRasterLayer({ id: 'top', name: 'Top' })), 'top')?.body)
      .toContain('The blend mode or Blend If of “Lower” cannot be kept.');

    const clippedLower = makeRasterLayer({ id: 'lower', name: 'Lower', clipToBelow: true });
    const text = makeRasterLayer({ id: 'text', name: 'Text' });
    expect(layerMergeDownSummary(pairDocument(clippedLower, text, [under]), text.id)?.body)
      .toContain('“Lower” is clipped and “Text” is not, so parts of “Text” outside the clipping base will be hidden.');

    const clippedAbove = makeRasterLayer({ id: 'above', name: 'Above', clipToBelow: true });
    expect(layerMergeDownSummary(pairDocument(lower, text, [], [clippedAbove]), text.id)?.body)
      .toContain('Layers clipped to “Text” will clip to the whole merged layer instead.');

    const adjustmentLower = makeAdjustmentLayer({ id: 'lower', name: 'Curves' });
    expect(layerMergeDownSummary(pairDocument(adjustmentLower, text, [under]), text.id)?.body)
      .toContain('“Curves” is an adjustment layer, so its change to the layers under it will be lost.');
  });
});

describe('mergedNameFor', () => {
  it('names a merge once, however many layers go into it', () => {
    expect(mergedNameFor('Sky')).toBe('Sky merged');
    expect(mergedNameFor(mergedNameFor('Sky'))).toBe('Sky merged');
  });
});
