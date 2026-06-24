import { describe, expect, it } from 'vitest';

import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { createDocument, setDocumentSelection } from '@/model/Document';
import { createLayerStyle, createRasterLayer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';

import { flattenImageSummary } from './flattenImage';

describe('flattenImageSummary', () => {
  it('returns null without a document', () => {
    expect(flattenImageSummary(null)).toBeNull();
  });

  it('describes flattening an empty document into a transparent background', () => {
    const doc = createDocument({ name: 'Empty', width: 10, height: 10 });

    expect(flattenImageSummary(doc)).toEqual({
      body: 'Flatten the empty document into one Background layer? This captures the current transparent composite as pixels. This can be undone from History.',
      confirmLabel: 'Flatten Image',
      effectCount: 0,
      hasSelection: false,
      hiddenLayerCount: 0,
      maskCount: 0,
      styleCount: 0,
      title: 'Flatten Image',
      totalLayerCount: 0,
      visibleLayerCount: 0,
    });
  });

  it('counts visible layers, flattened resources, hidden layers, and active selection', () => {
    const effect = {
      id: 'effect-1',
      type: 'brightness-contrast',
      params: {},
      enabled: false,
    } satisfies AdjustmentNode;
    const base = {
      ...createRasterLayer({ id: 'base', name: 'Retouch Base', width: 10, height: 10, hasMask: true }),
      effects: [effect],
      styles: [createLayerStyle('stroke')],
    };
    const hidden = createRasterLayer({ id: 'notes', name: 'Hidden Notes', width: 10, height: 10, visible: false, hasMask: true });
    const top = createRasterLayer({ id: 'top', name: 'Top Light', width: 10, height: 10 });
    const doc = setDocumentSelection(
      createDocument({ name: 'Portrait', width: 10, height: 10, layers: [base, hidden, top] }),
      createSelectionFromMask(2, 2, new Float32Array([0, 1, 0, 0])),
    );

    expect(flattenImageSummary(doc)).toEqual({
      body: 'Flatten 3 layers into one Background layer? This captures the current composite from 2 visible layers, including 1 mask, 1 live effect, and 1 layer style, as pixels. 1 hidden layer will be discarded. The active selection will be cleared. This can be undone from History.',
      confirmLabel: 'Flatten Image',
      effectCount: 1,
      hasSelection: true,
      hiddenLayerCount: 1,
      maskCount: 1,
      styleCount: 1,
      title: 'Flatten Image',
      totalLayerCount: 3,
      visibleLayerCount: 2,
    });
  });
});
