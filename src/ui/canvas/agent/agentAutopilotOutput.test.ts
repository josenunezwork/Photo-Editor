import { describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';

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

  it('remaps the complete editable model without retaining source-owned data', () => {
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 4, height: 3 });
    const child = createRasterLayer({ id: 'child', name: 'Child', width: 4, height: 3, parentId: group.id });
    child.effects.push({
      id: 'lut-effect',
      type: '3d-lut',
      enabled: true,
      params: { assetId: 'lut-source', digest: `sha256:${'a'.repeat(64)}`, amount: 1 },
    });
    child.text = {
      content: 'Nested text', fontFamily: 'Inter', fontSize: 12, color: '#ffffff', align: 'left', bold: false,
      italic: false, letterSpacing: 0, lineHeight: 1.2, x: 1, y: 1,
      runs: [{ start: 0, end: 6, style: { color: '#ff0000' } }],
      paragraphs: [{ index: 0, style: { spaceAfter: 4 } }],
    };
    child.vector = {
      shapes: [{
        id: 'shape',
        path: { subpaths: [{ closed: true, anchors: [{ x: 0, y: 0, hOut: { x: 1, y: 0 } }, { x: 2, y: 2 }] }] },
        fill: { color: '#ffffff', alpha: 1, enabled: true, gradient: { kind: 'linear', angleDeg: 0, stops: [{ offset: 0, color: '#ffffff', alpha: 1 }, { offset: 1, color: '#000000', alpha: 1 }] } },
        stroke: { color: '#000000', alpha: 1, width: 1, enabled: true, dash: { pattern: [2, 1], offset: 0 } },
      }],
    };
    const source = createDocument({
      id: 'source', name: 'Source', width: 4, height: 3, layers: [group, child], activeLayerId: child.id,
      embeddedColorProfile: new Uint8Array([1, 2, 3]),
      guides: [{ id: 'guide', orientation: 'vertical', position: 2 }],
      annotations: [{ id: 'annotation', x: 1, y: 2, text: 'Note', createdAt: 1 }],
      layoutFrames: [{ id: 'frame', name: 'Frame', x: 0, y: 0, width: 4, height: 3, columns: 1, gutter: 0, margin: { top: 0, right: 0, bottom: 0, left: 0 }, safeArea: { top: 0, right: 0, bottom: 0, left: 0 }, visible: true }],
      lutAssets: {
        'lut-source': {
          id: 'lut-source', digest: `sha256:${'a'.repeat(64)}`, title: 'Cube', size: 2,
          domainMin: [0, 0, 0], domainMax: [1, 1, 1], data: new Float32Array(24).fill(0.5),
        },
      },
    });
    source.selection = { id: 'selection', width: 4, height: 3, data: new Float32Array([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), bounds: { x: 0, y: 0, w: 1, h: 1 }, feather: 2 };

    const { document, layerIds } = cloneAgentAutopilotOutputDocumentV1(source);
    const outputChild = document.layers.find((layer) => layer.name === 'Child')!;
    const outputLut = Object.values(document.lutAssets)[0]!;

    expect(outputChild.parentId).toBe(layerIds.get(group.id));
    expect(document.activeLayerId).toBe(layerIds.get(child.id));
    expect(outputChild.effects[0]!.params.assetId).toBe(outputLut.id);
    expect(outputLut.id).not.toBe('lut-source');
    expect(outputLut.digest).toBe(source.lutAssets['lut-source']!.digest);
    expect(outputLut.domainMin).toEqual([0, 0, 0]);
    expect(outputLut.domainMax).toEqual([1, 1, 1]);
    expect(document.guides[0]!.id).not.toBe(source.guides[0]!.id);
    expect(document.annotations[0]!.id).not.toBe(source.annotations[0]!.id);
    expect(document.layoutFrames[0]!.id).not.toBe(source.layoutFrames[0]!.id);
    expect(outputChild.vector!.shapes[0]!.id).not.toBe(child.vector!.shapes[0]!.id);

    expect(outputChild.text!.runs![0]!.style).not.toBe(child.text!.runs![0]!.style);
    outputChild.vector!.shapes[0]!.path.subpaths[0]!.anchors[0]!.hOut!.x = 99;
    outputChild.vector!.shapes[0]!.stroke.dash!.pattern[0] = 99;
    document.selection!.data[0] = 0;
    document.embeddedColorProfile![0] = 9;
    const outputLutBytes = outputLut.data;
    outputLutBytes[0] = 9;

    expect(child.text!.runs![0]!.style.color).toBe('#ff0000');
    expect(child.vector!.shapes[0]!.path.subpaths[0]!.anchors[0]!.hOut!.x).toBe(1);
    expect(child.vector!.shapes[0]!.stroke.dash!.pattern[0]).toBe(2);
    expect(source.selection!.data[0]).toBe(1);
    expect(source.embeddedColorProfile![0]).toBe(1);
    expect(outputLut.data[0]).toBe(0.5);
    expect(source.lutAssets['lut-source']!.data[0]).toBe(0.5);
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
