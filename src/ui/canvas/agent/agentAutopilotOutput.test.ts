import { describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

import {
  cloneAgentAutopilotOutputDocumentV1,
  installPreparedAgentAutopilotOutputV1,
  prepareAgentAutopilotOutputV1,
} from './agentAutopilotOutput';

function sourceDocument() {
  const base = createRasterLayer({ id: 'base', name: 'Base', width: 2, height: 1, hasMask: true });
  return createDocument({
    id: 'source', name: 'Source', width: 2, height: 1, layers: [base], activeLayerId: base.id,
    layoutFrames: [{ id: 'frame', name: 'Frame', x: 0, y: 0, width: 2, height: 1, columns: 1, gutter: 0, margin: { top: 0, right: 0, bottom: 0, left: 0 }, safeArea: { top: 0, right: 0, bottom: 0, left: 0 }, visible: true }],
  });
}

describe('agentAutopilotOutput', () => {
  it('creates an independent revision-one model with fresh document and layer identities', () => {
    const source = sourceDocument();
    source.layers[0]!.effects.push({ id: 'effect', type: 'brightness-contrast', enabled: true, params: { brightness: 3, contrast: 0 } });
    const { document } = cloneAgentAutopilotOutputDocumentV1(source);

    expect(document).not.toBe(source);
    expect(document.id).not.toBe(source.id);
    expect(document.revision).toBe(1);
    expect(document.layers[0]).not.toBe(source.layers[0]);
    expect(document.layers[0]!.id).not.toBe(source.layers[0]!.id);
    expect(document.layers[0]!.effects[0]!.id).not.toBe(source.layers[0]!.effects[0]!.id);
    expect(document.layoutFrames[0]!.id).not.toBe(source.layoutFrames[0]!.id);
    document.layers[0]!.effects[0]!.params.brightness = 99;
    expect(source.layers[0]!.effects[0]!.params.brightness).toBe(3);
  });

  it('rewrites captured native resource identities without a flattened pixel conversion', () => {
    const source = sourceDocument();
    const captureLayerResourceSnapshot = vi.fn(() => ({
      id: 'base',
      source: { version: 1, role: 'resource-color', origin: 'webgl-lower-left', width: 2, height: 1, storage: 'rgba16f-float32', data: new Float32Array(8) },
      mask: { version: 1, role: 'resource-mask', origin: 'webgl-lower-left', width: 2, height: 1, storage: 'rgba8', data: new Uint8Array(8) },
    }));
    const prepared = prepareAgentAutopilotOutputV1(source, { captureLayerResourceSnapshot } as never);

    expect(prepared?.resources).toHaveLength(1);
    expect(prepared?.resources[0]!.id).toBe(prepared?.document.layers[0]!.id);
    expect(prepared?.resources[0]!.id).not.toBe('base');
    expect(prepared?.resources[0]!.source.data).toBeInstanceOf(Float32Array);
    expect(prepared?.resources[0]!.mask?.data).toBeInstanceOf(Uint8Array);
  });

  it('uses the editor default output canvas when no source exists', () => {
    const prepared = prepareAgentAutopilotOutputV1(null, { captureLayerResourceSnapshot: vi.fn() } as never);

    expect(prepared?.sourceDocumentId).toBeNull();
    expect(prepared?.document.width).toBe(1600);
    expect(prepared?.document.height).toBe(1000);
    expect(prepared?.resources).toEqual([]);
  });

  it('refuses a source whose required raster or mask resource cannot be captured', () => {
    const source = sourceDocument();
    expect(prepareAgentAutopilotOutputV1(source, { captureLayerResourceSnapshot: vi.fn(() => null) } as never)).toBeNull();
    expect(prepareAgentAutopilotOutputV1(source, {
      captureLayerResourceSnapshot: vi.fn(() => ({
        id: 'base',
        source: { version: 1, role: 'resource-color', origin: 'webgl-lower-left', width: 2, height: 1, storage: 'rgba16f-float32', data: new Float32Array(8) },
        mask: null,
      })),
    } as never)).toBeNull();
  });

  it('disposes already-owned resources in reverse when a later native restore fails', () => {
    const disposeLayerResource = vi.fn();
    const restoreLayerResourceSnapshotChecked = vi.fn((resource: { id: string }) => {
      if (resource.id === 'second') throw new Error('allocation failed');
    });
    const prepared = {
      document: sourceDocument(), sourceDocumentId: 'source',
      resources: [{ id: 'first' }, { id: 'second' }],
    } as never;

    expect(installPreparedAgentAutopilotOutputV1(prepared, { restoreLayerResourceSnapshotChecked, disposeLayerResource } as never)).toBe(false);
    expect(disposeLayerResource).toHaveBeenCalledTimes(1);
    expect(disposeLayerResource).toHaveBeenCalledWith('first');
  });
});
