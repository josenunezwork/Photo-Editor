import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import {
  agentLayerResourceSnapshotsEqual,
  transformAgentLayerResourceSnapshot,
  type AgentLayerResourceSnapshot,
} from '@/engine/agentResourceSnapshot';
import { RAW_TEXTURE_SNAPSHOT_ORIGIN, RAW_TEXTURE_SNAPSHOT_VERSION } from '@/engine/gl/rawTextureSnapshot';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createFullSelection } from '@/model/Selection';
import {
  agentRasterTransformLiveRuntime,
  agentRasterTransformSnapshotMatchesLayer,
  assessAgentRasterTransformTarget,
  type AgentRasterTransformLocalPlan,
} from './CanvasView';

const source = readFileSync(resolve(import.meta.dirname, 'CanvasView.tsx'), 'utf8');

function snapshot(): AgentLayerResourceSnapshot {
  return {
    id: 'local-only-layer-id',
    source: {
      version: RAW_TEXTURE_SNAPSHOT_VERSION,
      role: 'resource-color',
      width: 2,
      height: 1,
      origin: RAW_TEXTURE_SNAPSHOT_ORIGIN,
      storage: 'rgba16f-float32',
      data: new Float32Array([1, 2, 3, 4, 5, 6, 7, 8]),
    },
    mask: {
      version: RAW_TEXTURE_SNAPSHOT_VERSION,
      role: 'resource-mask',
      width: 2,
      height: 1,
      origin: RAW_TEXTURE_SNAPSHOT_ORIGIN,
      storage: 'rgba8',
      data: new Uint8Array([9, 10, 11, 12, 13, 14, 15, 16]),
    },
  };
}

describe('Canvas Agent raster transform gateway', () => {
  it('defines the provider-facing Canvas action with an opaque binding and inert exact-command result', () => {
    const context = readFileSync(resolve(import.meta.dirname, 'CanvasActionsContext.tsx'), 'utf8');
    expect(context).toContain('executeAgentRasterTransform: (');
    expect(context).toContain('binding: AgentLayerBindingV1;');
    expect(context).toContain('Promise<ExactAgentResourceCommandResult>');
    expect(context).not.toContain('layerId: string;');
  });

  it('maps only the closed flip DTO to the checked compositor adapter and exact source-plus-mask postcondition', () => {
    const before = snapshot();
    const expected = transformAgentLayerResourceSnapshot(before, 'flip-horizontal', 1024);
    const actual = snapshot();
    actual.source.data.set([5, 6, 7, 8, 1, 2, 3, 4]);
    actual.mask!.data.set([13, 14, 15, 16, 9, 10, 11, 12]);
    expect(agentLayerResourceSnapshotsEqual(expected, actual, 1024)).toBe(true);

    expect(source).toContain('const request = parseAgentRasterTransformV1(candidate);');
    expect(source).toContain('resolveAgentLayerHandleV1(observed, options.binding)');
    expect(source).toContain('compositor.flipLayerResources(localPlan.layerId, localPlan.horizontal, localPlan.vertical);');
    expect(source).toContain('transformAgentLayerResourceSnapshot(before, localPlan.transform, maxSnapshotBytes)');
    expect(source).toContain('agentLayerResourceSnapshotsEqual(expected, after, maxSnapshotBytes)');
  });

  it('fails closed for wrong handles, selection, locked/non-raster targets, live edits, and renderer replacement', () => {
    expect(source).toContain('options.binding.handle !== request.layer');
    expect(source).toContain("selectionPolicy: 'empty'");
    expect(source).toContain('editSessionIsIdle: () => !sourceDocumentEditIsActive()');
    expect(source).toContain('assessTarget: (currentDocument, currentPlan) => assessAgentRasterTransformTarget(');
    expect(source).toContain('current === runtime && !current.gl.isContextLost()');
    expect(source).toContain('currentRuntimeIdentity: () => liveRuntime()');
    expect(source).toContain("return captureChecked(liveRuntime(), 'postcondition');");
  });

  it('uses a replacement healthy runtime for post-publication rehome while rejecting a lost runtime', () => {
    const original = { gl: { isContextLost: () => false } } as unknown as Compositor;
    const replacement = { gl: { isContextLost: () => false } } as unknown as Compositor;
    const lost = { gl: { isContextLost: () => true } } as unknown as Compositor;
    expect(agentRasterTransformLiveRuntime(original)).toBe(original);
    expect(agentRasterTransformLiveRuntime(replacement)).toBe(replacement);
    expect(agentRasterTransformLiveRuntime(lost)).toBeNull();
  });

  it('rejects model/resource source-size and mask-presence drift before a write', () => {
    const layer = createRasterLayer({ id: 'local-only-layer-id', name: 'Raster', width: 2, height: 1, hasMask: true });
    expect(agentRasterTransformSnapshotMatchesLayer(snapshot(), layer)).toBe(true);
    expect(agentRasterTransformSnapshotMatchesLayer({ ...snapshot(), source: { ...snapshot().source, width: 1 } }, layer)).toBe(false);
    expect(agentRasterTransformSnapshotMatchesLayer({ ...snapshot(), mask: null }, layer)).toBe(false);
    expect(agentRasterTransformSnapshotMatchesLayer(snapshot(), { ...layer, hasMask: false })).toBe(false);
  });

  it('assesses same-object active, lock, type, selection, and resource-model drift at each live fence', () => {
    const layer = createRasterLayer({ id: 'local-only-layer-id', name: 'Raster', width: 2, height: 1, hasMask: true });
    const document = createDocument({ id: 'local-only-document-id', name: 'Raster document', width: 2, height: 1, layers: [layer], activeLayerId: layer.id });
    const binding = { documentId: document.id, revision: document.revision, handle: 'layer-1' };
    const liveLayer = document.layers[0]!;
    const plan: AgentRasterTransformLocalPlan = {
      layerId: layer.id, horizontal: true, vertical: false, transform: 'flip-horizontal', sourceWidth: 2, sourceHeight: 1, hasMask: true,
    };
    expect(assessAgentRasterTransformTarget(document, document, binding, plan)).toBe('ok');
    document.activeLayerId = null;
    expect(assessAgentRasterTransformTarget(document, document, binding, plan)).toBe('locked');
    document.activeLayerId = layer.id;
    liveLayer.locked = true;
    expect(assessAgentRasterTransformTarget(document, document, binding, plan)).toBe('locked');
    liveLayer.locked = false;
    document.selection = createFullSelection(2, 1);
    expect(assessAgentRasterTransformTarget(document, document, binding, plan)).toBe('selection');
    document.selection = null;
    liveLayer.type = 'group';
    expect(assessAgentRasterTransformTarget(document, document, binding, plan)).toBe('incompatible');
    liveLayer.type = 'raster';
    liveLayer.sourceSize = { w: 3, h: 1 };
    expect(assessAgentRasterTransformTarget(document, document, binding, plan)).toBe('incompatible');
    liveLayer.sourceSize = { w: 2, h: 1 };
    liveLayer.hasMask = false;
    expect(assessAgentRasterTransformTarget(document, document, binding, plan)).toBe('incompatible');
  });

  it('retains captured snapshots for history and resolves the live compositor for undo and redo', () => {
    expect(source).toContain('executeExactAgentResourceCommand({');
    expect(source).toContain('restoreLayerResourceSnapshotChecked(snapshot, maxSnapshotBytes)');
    expect(source).toContain('const compositor = compositorRef.current;');
  });
});
