import { describe, expect, it } from 'vitest';

import { createAdjustmentNode } from '@/engine/ops/registry';
import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createRasterLayer } from '@/model/Layer';

import {
  createInteractiveEffectPreviewTracker,
  stepInteractiveEffectPreview,
} from './interactiveEffectViewportPreview';

describe('interactiveEffectViewportPreview', () => {
  it('renders the initial document at full quality, previews effect edits at viewport resolution, and settles after quiet', () => {
    const tracker = createInteractiveEffectPreviewTracker();
    const revisions = new Map<string, number>([['photo', 1]]);
    const getRev = (id: string) => revisions.get(id) ?? 0;

    const baseLayer = createRasterLayer({ id: 'photo', name: 'Photo', width: 6000, height: 4000 });
    const blur30 = { ...createAdjustmentNode('gaussian-blur'), id: 'b1', params: { stdDevX: 30, stdDevY: 30 } };
    const doc0 = createDocument({
      id: 'doc-24mp',
      name: '24MP',
      width: 6000,
      height: 4000,
      layers: [{ ...baseLayer, effects: [blur30] }],
    });

    // Cold document open renders full resolution directly.
    expect(stepInteractiveEffectPreview(tracker, doc0, true, getRev)).toBe('full-render');

    // Editing Size X 30 -> 35 -> 40 previews at screen resolution.
    const blur35 = { ...blur30, params: { stdDevX: 35, stdDevY: 30 } };
    const doc1 = { ...doc0, revision: -1, layers: [{ ...baseLayer, effects: [blur35] }] };
    expect(stepInteractiveEffectPreview(tracker, doc1, true, getRev)).toBe('draft-preview');

    const blur40 = { ...blur30, params: { stdDevX: 40, stdDevY: 30 } };
    const doc2 = { ...doc0, revision: -2, layers: [{ ...baseLayer, effects: [blur40] }] };
    expect(stepInteractiveEffectPreview(tracker, doc2, true, getRev)).toBe('draft-preview');

    // Commit tick before the settle timer fires stays non-blocking on draft preview.
    const docCommitted = { ...doc2, revision: 2 };
    expect(stepInteractiveEffectPreview(tracker, docCommitted, true, getRev)).toBe('draft-preview');

    // When the coalescing settle timer marks settleDue, the next frame settles at full resolution.
    tracker.settleDue = true;
    expect(stepInteractiveEffectPreview(tracker, docCommitted, true, getRev)).toBe('full-render');
    expect(tracker.unsettled).toBe(false);
    expect(tracker.settleDue).toBe(false);

    // Subsequent edits after settle resume screen-resolution preview immediately.
    const blur50 = { ...blur30, params: { stdDevX: 50, stdDevY: 30 } };
    const doc3 = { ...docCommitted, revision: 3, layers: [{ ...baseLayer, effects: [blur50] }] };
    expect(stepInteractiveEffectPreview(tracker, doc3, true, getRev)).toBe('draft-preview');
  });

  it('bails immediately to full-render on raster mutations, geometry edits, or small unwindowed viewports', () => {
    const tracker = createInteractiveEffectPreviewTracker();
    const revisions = new Map<string, number>([['photo', 1]]);
    const getRev = (id: string) => revisions.get(id) ?? 0;

    const baseLayer = createRasterLayer({ id: 'photo', name: 'Photo', width: 6000, height: 4000 });
    const blur10 = { ...createAdjustmentNode('gaussian-blur'), id: 'b1', params: { stdDevX: 10, stdDevY: 10 } };
    const doc0 = createDocument({
      id: 'doc-24mp',
      name: '24MP',
      width: 6000,
      height: 4000,
      layers: [{ ...baseLayer, effects: [blur10] }],
    });

    expect(stepInteractiveEffectPreview(tracker, doc0, true, getRev)).toBe('full-render');

    // Adding an adjustment layer previews interactively.
    const adj = createAdjustmentLayer({
      id: 'adj-1',
      name: 'Clarity',
      width: 6000,
      height: 4000,
      effects: [createAdjustmentNode('clarity')],
    });
    const docWithAdj = { ...doc0, revision: 2, layers: [...doc0.layers, adj] };
    expect(stepInteractiveEffectPreview(tracker, docWithAdj, true, getRev)).toBe('draft-preview');

    // A raster brush/filter mutation bumps sourceRevision -> full-render immediately.
    revisions.set('photo', 2);
    const docPainted = { ...docWithAdj, revision: 3 };
    expect(stepInteractiveEffectPreview(tracker, docPainted, true, getRev)).toBe('full-render');

    // When canPreviewAtViewport is false (e.g. small image at 100% zoom), edits render full-size directly.
    const blur20 = { ...blur10, params: { stdDevX: 20, stdDevY: 20 } };
    const docSmall = { ...docPainted, revision: 4, layers: [{ ...baseLayer, effects: [blur20] }, adj] };
    expect(stepInteractiveEffectPreview(tracker, docSmall, false, getRev)).toBe('full-render');
  });
});
