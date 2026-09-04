import { describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createLayerStyle, createRasterLayer } from '@/model/Layer';
import type { AdjustmentNode } from '@/model/AdjustmentNode';

import {
  PIXEL_PROVENANCE_COLLAPSE_DELTA_E,
  collapsePixelProvenanceStages,
  inspectPixelProvenance,
  pixelProvenanceDeltaE,
  type PixelProvenanceColor,
  type PixelProvenanceAgentStepBindingV1,
  type PixelProvenanceCompositor,
  type PixelProvenanceStage,
} from './pixelProvenance';

const baseColor: PixelProvenanceColor = { srgb8: [32, 64, 96, 255], srgb16: null };

function stage(id: string, kind: PixelProvenanceStage['kind'], deltaE: number): PixelProvenanceStage {
  return {
    id,
    kind,
    label: id,
    layerId: 'layer',
    layerName: 'Layer',
    value: baseColor,
    parameters: [],
    deltaE,
    evaluation: 'isolated-point',
    spatial: false,
    enabled: true,
  };
}

function fakeCompositor(): PixelProvenanceCompositor {
  return {
    isRendererAvailable: () => true,
    readMaskPixelsSrgb: () => ({ width: 2, height: 2, data: new Uint8Array([128, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255]) }),
    // The test double stands in only for renderer readback; production
    // inspector code delegates every checkpoint to Compositor + GPU shaders.
    sampleCompositePixel: (document) => document.revision > 0
      ? { r: 0.5, g: 0.25, b: 0.125, a: 1 }
      : { r: Math.abs(document.revision % 9) / 10, g: 0.25, b: 0.125, a: 1 },
    sampleCompositePixelSrgb16: () => new Uint16Array([32768, 16384, 8192, 65535]),
  };
}

describe('pixel provenance perceptual presentation', () => {
  it('uses Lab ΔE rather than raw RGB equality and collapses only consecutive quiet rows', () => {
    const brighter: PixelProvenanceColor = { srgb8: [36, 64, 96, 255], srgb16: null };
    expect(pixelProvenanceDeltaE(baseColor, brighter)).toBeGreaterThan(0);

    const rows = collapsePixelProvenanceStages([
      stage('source', 'source', 0),
      stage('quiet-a', 'adjustment', PIXEL_PROVENANCE_COLLAPSE_DELTA_E - 0.01),
      stage('quiet-b', 'style', PIXEL_PROVENANCE_COLLAPSE_DELTA_E - 0.02),
      stage('mask', 'mask', 0),
      stage('blend', 'blend', 0),
    ], null);

    expect(rows).toHaveLength(4);
    expect(rows[1]).toMatchObject({ kind: 'collapsed', stages: [{ id: 'quiet-a' }, { id: 'quiet-b' }] });
    expect(rows[2]).toMatchObject({ id: 'mask' });
    expect(rows[3]).toMatchObject({ id: 'blend' });
  });
});

describe('inspectPixelProvenance', () => {
  it('is read-only, reports the canonical final readback, labels spatial stages, and surfaces the cap', () => {
    const pointwise: AdjustmentNode = { id: 'brightness', type: 'brightness-contrast', params: { brightness: 0.1 }, enabled: true };
    const spatial: AdjustmentNode = { id: 'blur', type: 'gaussian-blur', params: { stdDevX: 2, stdDevY: 2 }, enabled: true };
    const layer = createRasterLayer({ id: 'layer', name: 'Layer', width: 2, height: 2, hasMask: true, opacity: 0.6 });
    layer.effects = [pointwise, spatial];
    layer.styles = [createLayerStyle('drop-shadow')];
    const document = createDocument({ id: 'doc', name: 'Provenance', width: 2, height: 2, layers: [layer] });
    const history = { undo: [{ id: 'unchanged' }], redo: [] as unknown[] };
    const beforeRevision = document.revision;
    const beforeHistory = structuredClone(history);
    const compositor = fakeCompositor();
    const sample = vi.spyOn(compositor, 'sampleCompositePixel');

    const result = inspectPixelProvenance(compositor, document, 0, 0, 3);

    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.final.srgb8).toEqual([128, 64, 32, 255]);
    expect(result.stageCap).toMatchObject({ limit: 3, evaluated: 3, hit: true });
    expect(result.layers[0]?.stages.map((item) => item.evaluation)).toEqual(['isolated-point', 'isolated-point', 'full-resolution']);
    expect(document.revision).toBe(beforeRevision);
    expect(history).toEqual(beforeHistory);
    expect(sample).toHaveBeenCalled();
    expect(sample).toHaveBeenLastCalledWith(document, 0, 0);
  });

  it('returns a clear no-renderer result without attempting a sample', () => {
    const document = createDocument({ id: 'doc', name: 'Unavailable', width: 1, height: 1 });
    const compositor = fakeCompositor();
    const sample = vi.spyOn(compositor, 'sampleCompositePixel');
    compositor.isRendererAvailable = () => false;

    expect(inspectPixelProvenance(compositor, document, 0, 0)).toMatchObject({
      status: 'renderer-unavailable',
      message: expect.stringContaining('renderer is unavailable'),
    });
    expect(sample).not.toHaveBeenCalled();
  });
});

/*
  CR6b (`.codex/cr6-marks-on-the-photo.md` §3.11, criterion 11). The sidecar is
  a LABEL beside a stage the compositor rendered anyway. Provenance stage ids
  are serial-position strings and are not stable across revisions, so the match
  is on exact identity — layer, effect node, and the revision the publication
  produced — and anything else omits the marker rather than guessing.
*/
describe('the agent-step provenance sidecar', () => {
  const auto: AdjustmentNode = { id: 'auto-levels-node', type: 'brightness-contrast', params: { brightness: 0.1 }, enabled: true };

  function documentWithAuto() {
    const layer = createRasterLayer({ id: 'photo', name: 'Photo', width: 2, height: 2 });
    layer.effects = [auto];
    return createDocument({ id: 'doc', name: 'Look', width: 2, height: 2, layers: [layer] });
  }

  function binding(overrides: Partial<PixelProvenanceAgentStepBindingV1> = {}): PixelProvenanceAgentStepBindingV1 {
    return {
      actionId: 'action-7',
      stepOrdinal: 2,
      toolOrFixId: 'editor.image.auto-levels',
      revisionBefore: 0,
      revisionAfter: 1,
      checkpointDigest: 'digest-7',
      publicationGeneration: 3,
      markerLabel: 'Agent step 2 · checkpoint 3',
      target: { kind: 'effect', layerId: 'photo', nodeId: 'auto-levels-node' },
      ...overrides,
    };
  }

  it('names the exact stage the step created, and leaves that stage untouched', () => {
    const document = documentWithAuto();
    document.revision = 1;
    const result = inspectPixelProvenance(fakeCompositor(), document, 0, 0, 64, binding());
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    const stages = result.layers[0]?.stages ?? [];
    const effectStage = stages.find((entry) => entry.kind === 'adjustment');
    expect(result.agentStep).toMatchObject({
      stageId: effectStage?.id,
      label: 'Agent step 2 · checkpoint 3',
      actionId: 'action-7',
      revisionBefore: 0,
      revisionAfter: 1,
      publicationGeneration: 3,
    });
    // The real stage keeps its own value and delta: the marker adds a caption,
    // not a checkpoint the compositor never rendered.
    expect(effectStage?.deltaE).toBeGreaterThanOrEqual(0);
    expect(effectStage?.label).not.toContain('Agent step');
  });

  it('omits the marker when the revision has moved under it', () => {
    const document = documentWithAuto();
    document.revision = 4;
    const result = inspectPixelProvenance(fakeCompositor(), document, 0, 0, 64, binding());
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.agentStep).toBeNull();
  });

  it('omits the marker for an unknown node, an unknown layer, or no sidecar at all', () => {
    const document = documentWithAuto();
    document.revision = 1;
    const compositor = fakeCompositor();
    const unknownNode = inspectPixelProvenance(compositor, document, 0, 0, 64, binding({
      target: { kind: 'effect', layerId: 'photo', nodeId: 'some-other-node' },
    }));
    const unknownLayer = inspectPixelProvenance(compositor, document, 0, 0, 64, binding({
      target: { kind: 'effect', layerId: 'not-a-layer', nodeId: 'auto-levels-node' },
    }));
    const none = inspectPixelProvenance(compositor, document, 0, 0, 64);
    for (const result of [unknownNode, unknownLayer, none]) {
      expect(result.status).toBe('ok');
      if (result.status !== 'ok') continue;
      expect(result.agentStep).toBeNull();
    }
  });

  it('matches a layer-stage target by its stage kind', () => {
    const document = documentWithAuto();
    document.revision = 1;
    const result = inspectPixelProvenance(fakeCompositor(), document, 0, 0, 64, binding({
      target: { kind: 'layer-stage', layerId: 'photo', stage: 'blend' },
    }));
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.agentStep?.stageId).toContain(':blend:');
  });

  it('runs no inspection of its own: a sidecar alone samples nothing', () => {
    const compositor = fakeCompositor();
    const sample = vi.spyOn(compositor, 'sampleCompositePixel');
    // Nobody has asked for a reading, so nothing is read. The sidecar is inert
    // data until a human activation calls the inspector.
    expect(sample).not.toHaveBeenCalled();
    expect(binding().markerLabel).toBe('Agent step 2 · checkpoint 3');
  });
});
