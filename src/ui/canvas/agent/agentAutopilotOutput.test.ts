import { describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

import {
  cloneAgentAutopilotOutputDocumentV1,
  consumeAgentAutopilotOutputReceiptV1,
  createAgentAutopilotOutputReceiptV1,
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
  it('accepts its opaque publication receipt only once', () => {
    const receipt = createAgentAutopilotOutputReceiptV1();
    expect(consumeAgentAutopilotOutputReceiptV1(receipt)).toBe(true);
    expect(consumeAgentAutopilotOutputReceiptV1(receipt)).toBe(false);
    expect(consumeAgentAutopilotOutputReceiptV1({} as never)).toBe(false);
  });
  it('creates an independent revision-one model with fresh document and layer identities', () => {
    const source = sourceDocument();
    source.selection = { id: 'selection', width: 2, height: 1, data: new Float32Array([1, 0]), bounds: { x: 0, y: 0, w: 1, h: 1 }, feather: 0 };
    source.layers[0]!.effects.push({ id: 'effect', type: 'brightness-contrast', enabled: true, params: { brightness: 3, contrast: 0 } });
    const { document } = cloneAgentAutopilotOutputDocumentV1(source);

    expect(document).not.toBe(source);
    expect(document.id).not.toBe(source.id);
    expect(document.revision).toBe(1);
    expect(document.layers[0]).not.toBe(source.layers[0]);
    expect(document.layers[0]!.id).not.toBe(source.layers[0]!.id);
    expect(document.layers[0]!.effects[0]!.id).not.toBe(source.layers[0]!.effects[0]!.id);
    expect(document.layoutFrames[0]!.id).not.toBe(source.layoutFrames[0]!.id);
    expect(document.selection?.bounds).not.toBe(source.selection?.bounds);
    document.selection!.bounds!.x = 1;
    expect(source.selection?.bounds?.x).toBe(0);
    document.layers[0]!.effects[0]!.params.brightness = 99;
    expect(source.layers[0]!.effects[0]!.params.brightness).toBe(3);
  });

  it('keeps source and target layer identity pairs for native resource cloning', () => {
    const source = sourceDocument();
    const prepared = prepareAgentAutopilotOutputV1(source);

    expect(prepared?.sourceLayers).toHaveLength(1);
    expect(prepared?.document.layers[0]!.id).not.toBe(prepared?.sourceLayers[0]!.id);
  });

  it('uses the editor default output canvas when no source exists', () => {
    const prepared = prepareAgentAutopilotOutputV1(null);

    expect(prepared?.sourceDocumentId).toBeNull();
    expect(prepared?.document.width).toBe(1600);
    expect(prepared?.document.height).toBe(1000);
    expect(prepared?.sourceLayers).toEqual([]);
    expect(installPreparedAgentAutopilotOutputV1(prepared!, {
      duplicateLayerResourceChecked: vi.fn(), disposeLayerResource: vi.fn(), layerResourceAbsent: vi.fn(() => true),
    } as never)).toEqual([]);
  });

  it('disposes already-owned resources in reverse when a later native restore fails', () => {
    const disposeLayerResource = vi.fn();
    const duplicateLayerResourceChecked = vi.fn((source: { id: string }) => {
      if (source.id === 'second') throw new Error('allocation failed');
      return Object.freeze({}) as never;
    });
    const prepared = {
      document: createDocument({ id: 'output', name: 'Output', width: 1, height: 1, layers: [createRasterLayer({ id: 'target-first', name: 'First', width: 1, height: 1 }), createRasterLayer({ id: 'target-second', name: 'Second', width: 1, height: 1 })] }), sourceDocumentId: 'source',
      sourceLayers: [createRasterLayer({ id: 'first', name: 'First', width: 1, height: 1 }), createRasterLayer({ id: 'second', name: 'Second', width: 1, height: 1 })],
    } as never;

    expect(installPreparedAgentAutopilotOutputV1(prepared, { duplicateLayerResourceChecked, disposeLayerResource, layerResourceAbsent: vi.fn(() => true) } as never)).toBeNull();
    expect(disposeLayerResource).toHaveBeenCalledTimes(2);
    expect(disposeLayerResource).toHaveBeenNthCalledWith(1, 'target-second');
    expect(disposeLayerResource).toHaveBeenNthCalledWith(2, 'target-first');
  });
});
