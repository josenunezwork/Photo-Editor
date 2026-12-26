import { describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import type { Command } from '@/state/history';

import {
  beforeAfterSourcesSatisfy,
  type CapturedBeforeAfterSources,
} from './beforeAfterSources';
import { keepsLayerPixels } from './historyStates';
import { buildLayerStageDocuments } from './movingPictureSources';

describe('buildLayerStageDocuments', () => {
  it('builds bottom-to-top cumulative layer stages only when at least two visible layers exist', () => {
    const oneLayer = createDocument({
      name: 'single',
      width: 400,
      height: 300,
      layers: [createRasterLayer({ name: 'Photo', width: 400, height: 300 })],
    });
    expect(buildLayerStageDocuments(oneLayer)).toHaveLength(0);

    const threeLayers = createDocument({
      name: 'layered',
      width: 400,
      height: 300,
      layers: [
        createRasterLayer({ name: 'Bottom', width: 400, height: 300 }),
        createRasterLayer({ name: 'Hidden', width: 400, height: 300, visible: false }),
        createRasterLayer({ name: 'Middle', width: 400, height: 300 }),
        createRasterLayer({ name: 'Top', width: 400, height: 300 }),
      ],
    });
    const stages = buildLayerStageDocuments(threeLayers);
    expect(stages).toHaveLength(3);
    expect(stages[0]!.layers.filter((l) => l.visible).map((l) => l.name)).toEqual(['Bottom']);
    expect(stages[1]!.layers.filter((l) => l.visible).map((l) => l.name)).toEqual(['Bottom', 'Middle']);
    expect(stages[2]!.layers.filter((l) => l.visible).map((l) => l.name)).toEqual(['Bottom', 'Middle', 'Top']);
  });

  it('ignores visible children inside hidden or zero-opacity subgroups', () => {
    const outer = createGroupLayer({ name: 'Outer', width: 200, height: 200, visible: true });
    const visibleChild = createRasterLayer({ name: 'VisibleChild', width: 200, height: 200, parentId: outer.id });
    const hiddenInner = createGroupLayer({ name: 'Inner', width: 200, height: 200, visible: false, parentId: outer.id });
    const childInHidden = createRasterLayer({ name: 'ChildInHidden', width: 200, height: 200, visible: true, parentId: hiddenInner.id });
    const zeroOpacityInner = createGroupLayer({ name: 'ZeroOpacity', width: 200, height: 200, visible: true, opacity: 0, parentId: outer.id });
    const childInZero = createRasterLayer({ name: 'ChildInZero', width: 200, height: 200, visible: true, parentId: zeroOpacityInner.id });

    const doc = createDocument({
      name: 'nested',
      width: 200,
      height: 200,
      layers: [outer, visibleChild, hiddenInner, childInHidden, zeroOpacityInner, childInZero],
    });
    expect(buildLayerStageDocuments(doc)).toHaveLength(0);
  });
});

describe('beforeAfterSources guards', () => {
  it('rejects a step-less high-res Still cache when switching back to Film', () => {
    const frame = { width: 2560, height: 1440, data: new Uint8ClampedArray(4) };
    const stillCache: CapturedBeforeAfterSources = {
      before: frame,
      after: frame,
      steps: [frame, frame],
      stepDeltas: [0.2],
      hasBeforeAfter: true,
      hasSteps: false,
      stepSource: 'none',
      noStepsReason: null,
      stepCount: 1,
      joinedStepCount: 0,
      stepPlan: { source: 'history', commandIndices: [0, 1], deltas: [0.1, 0.2, 0.1], joinedCount: 0 },
      autoFocus: { x: 0.5, y: 0.5 },
      sourceLongEdge: 2560,
    };

    expect(beforeAfterSourcesSatisfy(stillCache, 1920, false)).toBe(true);
    expect(beforeAfterSourcesSatisfy(stillCache, 1920, true)).toBe(false);

    const filmCache: CapturedBeforeAfterSources = {
      ...stillCache,
      hasSteps: true,
      stepSource: 'history',
    };
    expect(beforeAfterSourcesSatisfy(filmCache, 1920, true)).toBe(true);
  });

  it('walks past a mask, but not past a merge or a flattened effect, whose old pixels are gone', () => {
    const photo = createRasterLayer({ name: 'Photo', width: 1000, height: 800 });
    const top = createRasterLayer({ name: 'Top', width: 1000, height: 800 });
    const withLayers = (layers: typeof photo[]) => ({ ...createDocument({ name: 'steps', width: 1000, height: 800, layers }), id: 'steps' });
    const step: Command = { label: 'Step', do: () => undefined, undo: () => undefined };

    expect(keepsLayerPixels(step, withLayers([photo]), withLayers([{ ...photo, hasMask: true }, top]))).toBe(true);
    expect(keepsLayerPixels(step, withLayers([{ ...photo, hasMask: true }]), withLayers([photo]))).toBe(false);
    expect(keepsLayerPixels(step, withLayers([photo, top]), withLayers([photo]))).toBe(false);
    const effect = { id: 'e', type: 'exposure', enabled: true, opacity: 1, params: {} } as never;
    expect(keepsLayerPixels({ ...step, rasterizedAdjustments: [effect] }, withLayers([photo]), withLayers([photo]))).toBe(false);
  });
});
