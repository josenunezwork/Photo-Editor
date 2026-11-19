import { expect, it, vi } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import { createDocument } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { createGeneralImageCanvasPort } from './generalImageCanvasHost';

it('quarantines native History on a changed resource host before touching either host', async () => {
  const document = createDocument({ name: 'Bridge ownership', width: 1, height: 1,
    layers: [createRasterLayer({ name: 'Source', width: 1, height: 1 })] });
  useEditorStore.getState().setDocument(document);
  const resources = new Set<string>(), pixels = new Uint8Array([10, 20, 30, 255]);
  const bridge = {
    createMask: (layer: Layer) => { resources.add(layer.id); }, uploadMask: () => undefined,
    disposeLayer: vi.fn((id: string) => { resources.delete(id); }),
    captureDrawableTiles: () => [{ role: 'resource-mask', storage: 'rgba8', x: 0, y: 0, width: 1, height: 1, glY: 0, data: new Uint8Array([255, 255, 255, 255]) }],
  } as unknown as LayerResourceBridge;
  useEditorStore.setState({ resourceBridge: bridge });
  const compositor = {
    readCompositePixelsSrgb: () => ({ width: 1, height: 1, data: pixels.slice() }),
    captureDocumentResourceWitness: () => ({}), documentResourceWitnessMatches: () => true,
    layerResourceAbsent: (id: string) => !resources.has(id),
    captureLayerResourceWitness: (id: string) => resources.has(id) ? { id } : null,
    layerResourceWitnessMatches: (witness: { id: string }) => resources.has(witness.id),
  } as unknown as Compositor;
  const port = createGeneralImageCanvasPort({ compositor: () => compositor, generation: () => 1 });
  const signal = new AbortController().signal, capture = await port.capture(signal);
  if (!capture) throw new Error('Missing capture');
  const region = { id: 'region', taskId: 'task', intentEpoch: 0, sourceAssetId: capture.asset.id, sourceSha256: await sha256Bytes(pixels),
    maskSha256: await sha256Bytes(new Uint8Array([255])), width: 1, height: 1, provenance: 'model' as const,
    modelId: 'sam', checkpointSha256: 'a'.repeat(64), version: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 1, score: 0.9,
    scoreKind: 'predicted-iou' as const, parentIds: [], overlayPreviewId: null, alpha8Base64: btoa(String.fromCharCode(255)) };
  const staged = await port.stageNativeAdjustmentStep!({ binding: capture.binding, source: capture.asset, protectionMask: null, base: null,
    wholePhotoScope: { taskId: 'task', turnId: 0, grantedBy: 'user-click' },
    signal, regions: [region], step: { base: 'ORIGINAL', operations: [{ kind: 'masked-adjustment', regionId: region.id,
      adjustment: 'brightness-contrast', values: { brightness: 0.1, contrast: 0 }, name: 'Tone' }] } });
  expect(staged).not.toBeNull();
  expect(await port.publishComposition!({ stagedId: staged!.stagedId, signal })).toMatchObject({ status: 'published' });
  const published = useEditorStore.getState().document, history = useEditorStore.getState().history;
  useEditorStore.setState({ resourceBridge: { ...bridge } });
  expect(() => useEditorStore.getState().undo()).toThrow('recovery is required');
  expect(bridge.disposeLayer).not.toHaveBeenCalled(); expect(useEditorStore.getState().document).toBe(published);
  expect(useEditorStore.getState().history).toBe(history);
  expect(() => useEditorStore.getState().previewDocument({ ...document, name: 'Unrelated edit' })).toThrow('recovery is required');
});
