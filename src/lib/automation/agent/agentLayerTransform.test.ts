import { describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';

import {
  agentLayerTransformAfterDocumentV1,
  buildAgentLayerTransformMutationPlanV1,
  parseAgentLayerTransformV1,
} from './agentLayerTransform';
import { buildAgentDocumentGraphV1 } from './agentDocumentGraph';

function fixture() {
  const layer = createRasterLayer({ id: 'private-layer-id', name: 'Private layer', width: 20, height: 10, offset: { x: 7, y: 9 } });
  const document = createDocument({ id: 'private-document-id', name: 'Private document', width: 100, height: 50, layers: [layer], activeLayerId: layer.id });
  document.revision = 7;
  return document;
}
function binding(document = fixture()) { return { documentId: document.id, revision: document.revision, handle: 'layer-1' }; }

describe('agent layer transform DTO', () => {
  it('accepts only exact bounded own-data DTOs', () => {
    expect(parseAgentLayerTransformV1({ layer: 'layer-1', operation: 'set-position', x: -9, y: 42 })).toEqual({ layer: 'layer-1', operation: 'set-position', x: -9, y: 42 });
    expect(parseAgentLayerTransformV1({ layer: 'layer-1', operation: 'rotate', milliDegrees: 90_000 })).toEqual({ layer: 'layer-1', operation: 'rotate', milliDegrees: 90_000 });
    expect(parseAgentLayerTransformV1({ layer: 'layer-1', operation: 'align', edge: 'left', target: 'selection' })).toEqual({ layer: 'layer-1', operation: 'align', edge: 'left', target: 'selection' });
    expect(parseAgentLayerTransformV1({ layer: 'layer-1', operation: 'flip', axis: 'horizontal' })).toBeNull();
    expect(parseAgentLayerTransformV1({ layer: 'layer-1', operation: 'set-position', x: 1.1, y: 2 })).toBeNull();
    expect(parseAgentLayerTransformV1({ layer: 'layer-1', operation: 'center', target: 'canvas', extra: true })).toBeNull();
    expect(parseAgentLayerTransformV1(Object.create({ layer: 'layer-1', operation: 'center', target: 'canvas' }))).toBeNull();
  });

  it('requires the exact active opaque handle and a real selection target', () => {
    const document = fixture();
    expect(buildAgentLayerTransformMutationPlanV1(document, binding(document), { layer: 'layer-1', operation: 'center', target: 'selection' })).toEqual({ ok: false, reason: 'handle-invalid' });
    expect(buildAgentLayerTransformMutationPlanV1(document, { ...binding(document), handle: 'layer-2' }, { layer: 'layer-1', operation: 'center', target: 'canvas' })).toEqual({ ok: false, reason: 'handle-invalid' });
    document.activeLayerId = null;
    expect(buildAgentLayerTransformMutationPlanV1(document, binding(document), { layer: 'layer-1', operation: 'center', target: 'canvas' })).toEqual({ ok: false, reason: 'handle-invalid' });
  });

  it('builds non-destructive geometry changes without a revision bump', () => {
    const document = fixture();
    const mask = new Float32Array(5000);
    for (let y = 10; y < 30; y += 1) {
      for (let x = 20; x < 60; x += 1) mask[y * 100 + x] = 1;
    }
    document.selection = createSelectionFromMask(100, 50, mask);
    const plan = buildAgentLayerTransformMutationPlanV1(document, binding(document), { layer: 'layer-1', operation: 'fit', target: 'selection' });
    if (!plan || 'ok' in plan) throw new Error('Expected mutation plan.');
    const after = agentLayerTransformAfterDocumentV1(document, plan);
    expect(after?.revision).toBe(7);
    expect(after?.layers[0]).toMatchObject({ offset: { x: 20, y: 10 }, size: { w: 40, h: 20 }, sourceSize: { w: 20, h: 10 } });
    expect(after?.layers[0]?.id).toBe('private-layer-id');
  });

  it('rejects fit/fill/align results outside provider graph bounds and preserves valid graph visibility', async () => {
    const extremeLayer = createRasterLayer({ id: 'private-layer-id', name: 'Private layer', width: 10_000, height: 1, offset: { x: 0, y: 0 } });
    const extreme = createDocument({ id: 'private-document-id', name: 'Private document', width: 1, height: 1_000, layers: [extremeLayer], activeLayerId: extremeLayer.id });
    extreme.revision = 7;
    const fitPlan = buildAgentLayerTransformMutationPlanV1(extreme, binding(extreme), { layer: 'layer-1', operation: 'fit', target: 'canvas' });
    if (!fitPlan || 'ok' in fitPlan) throw new Error('Expected extreme fit plan.');
    const fitAfter = agentLayerTransformAfterDocumentV1(extreme, fitPlan);
    expect(fitAfter).not.toBeNull();
    expect(await buildAgentDocumentGraphV1(fitAfter)).not.toBeNull();
    const fillPlan = buildAgentLayerTransformMutationPlanV1(extreme, binding(extreme), { layer: 'layer-1', operation: 'fill', target: 'canvas' });
    if (!fillPlan || 'ok' in fillPlan) throw new Error('Expected extreme fill plan.');
    expect(agentLayerTransformAfterDocumentV1(extreme, fillPlan)).toBeNull();

    const aligned = fixture();
    aligned.layers[0] = { ...aligned.layers[0]!, offset: { x: 1_000_000, y: 9 } };
    const alignPlan = buildAgentLayerTransformMutationPlanV1(aligned, binding(aligned), { layer: 'layer-1', operation: 'align', edge: 'right', target: 'canvas' });
    if (!alignPlan || 'ok' in alignPlan) throw new Error('Expected align plan.');
    expect(agentLayerTransformAfterDocumentV1(aligned, alignPlan)).not.toBeNull();

    const valid = fixture();
    const validPlan = buildAgentLayerTransformMutationPlanV1(valid, binding(valid), { layer: 'layer-1', operation: 'fill', target: 'canvas' });
    if (!validPlan || 'ok' in validPlan) throw new Error('Expected valid fill plan.');
    const after = agentLayerTransformAfterDocumentV1(valid, validPlan);
    expect(after).not.toBeNull();
    expect(await buildAgentDocumentGraphV1(after)).not.toBeNull();
  });

  it('keeps bounded rotation/position results graph-observable and rejects an invalid inherited transform', async () => {
    const document = fixture();
    const rotatePlan = buildAgentLayerTransformMutationPlanV1(document, binding(document), { layer: 'layer-1', operation: 'rotate', milliDegrees: 360_000_000 });
    if (!rotatePlan || 'ok' in rotatePlan) throw new Error('Expected rotate plan.');
    const rotated = agentLayerTransformAfterDocumentV1(document, rotatePlan);
    expect(rotated).not.toBeNull();
    expect(await buildAgentDocumentGraphV1(rotated)).not.toBeNull();

    const ninetyDegrees = fixture();
    const ninetyPlan = buildAgentLayerTransformMutationPlanV1(ninetyDegrees, binding(ninetyDegrees), { layer: 'layer-1', operation: 'rotate', milliDegrees: 90_000 });
    if (!ninetyPlan || 'ok' in ninetyPlan) throw new Error('Expected 90-degree rotate plan.');
    const ninetyAfter = agentLayerTransformAfterDocumentV1(ninetyDegrees, ninetyPlan);
    expect((await buildAgentDocumentGraphV1(ninetyAfter))?.layers[0]?.transform.rotationMilliDegrees).toBe(90_000);

    const positioned = fixture();
    const positionPlan = buildAgentLayerTransformMutationPlanV1(positioned, binding(positioned), { layer: 'layer-1', operation: 'set-position', x: 1_000_000, y: -1_000_000 });
    if (!positionPlan || 'ok' in positionPlan) throw new Error('Expected position plan.');
    expect(agentLayerTransformAfterDocumentV1(positioned, positionPlan)).not.toBeNull();

    const inheritedInvalid = fixture();
    inheritedInvalid.layers[0] = { ...inheritedInvalid.layers[0]!, rotation: 360_001 };
    const inheritedPlan = buildAgentLayerTransformMutationPlanV1(inheritedInvalid, binding(inheritedInvalid), { layer: 'layer-1', operation: 'set-position', x: 8, y: 9 });
    if (!inheritedPlan || 'ok' in inheritedPlan) throw new Error('Expected inherited transform plan.');
    expect(agentLayerTransformAfterDocumentV1(inheritedInvalid, inheritedPlan)).toBeNull();
  });
});
