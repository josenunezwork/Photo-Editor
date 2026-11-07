import { initializeCanvas, writePsdUint8Array } from 'ag-psd';
import { expect, it } from 'vitest';

import { startModuleBrowser } from '@/test/moduleBrowser';

it('restores imported text pixels and native float sources through Undo and Redo while retaining the mask', async () => {
  const width = 80;
  const height = 64;
  const imageData = new Uint8Array(width * height * 4);
  const maskData = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    imageData.set([80 + i % 40, 110, 140, [0, 1, 2, 127, 255][i % 5]!], i * 4);
    maskData.set([i % 256, i % 256, i % 256, 255], i * 4);
  }
  initializeCanvas(
    () => { throw new Error('Unexpected canvas request in raw-image-data PSD test.'); },
    (w, h) => ({ colorSpace: 'srgb', data: new Uint8ClampedArray(w * h * 4), height: h, width: w } as ImageData),
  );
  const original = writePsdUint8Array({ width, height, children: [{
    id: 21, name: 'Title', imageData: { data: imageData, width, height },
    mask: { left: 0, top: 0, defaultColor: 255, imageData: { data: maskData, width, height } },
    text: { text: 'Hello PSD', transform: [1, 0, 0, 1, 10, 20],
      paragraphStyle: { justification: 'left' }, style: { font: { name: 'ArialMT' }, fontSize: 16 } },
  }] }, { noBackground: true });
  const { browser, url, close } = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
  try {
    const page = await browser.newPage();
    await page.goto(url);
    const result = await page.evaluate(async (input) => {
      const { parsePhotoshopBuffer } = await (0, eval)('import("/src/lib/project/photoshop.ts")') as typeof import('@/lib/project/photoshop');
      const { Compositor } = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('@/engine/Compositor');
      const { useEditorStore } = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('./editorStore');
      const { createRasterLayer } = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
      const width = 80;
      const height = 64;
      const parsed = parsePhotoshopBuffer(Uint8Array.from(input));
      const layer = parsed.document.layers.find(candidate => candidate.name === 'Title')!;
      if (!layer.text || !layer.hasMask || !parsed.layerAssets[layer.id] || !parsed.maskAssets[layer.id]) {
        throw new Error('The imported PSD fixture did not retain editable text and its mask.');
      }
      const other = createRasterLayer({ id: 'protected', name: 'Protected', width, height });
      const document = { ...parsed.document, layers: [other, layer], activeLayerId: layer.id };
      const canvas = globalThis.document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const renderer = new Compositor(canvas);
      const gl = canvas.getContext('webgl2')!;
      renderer.uploadPixelsToLayer(layer.id, width, height, parsed.layerAssets[layer.id]!.data);
      renderer.resources.uploadMaskData(layer.id, width, height, parsed.maskAssets[layer.id]!.data);
      renderer.uploadPixelsToLayer(other.id, width, height, new Uint8Array(width * height * 4).fill(101));
      const bridge = {
        disposeBackup: (id: string) => renderer.disposeBackupResource(id),
        copyLayerChecked: renderer.copyLayerTexture.bind(renderer),
        restoreLayerChecked: renderer.restoreLayerTexture.bind(renderer),
        replaceLayerPixelsChecked: renderer.replaceLayerPixelsChecked.bind(renderer),
        installLayerPixelsChecked: renderer.installLayerPixelsChecked.bind(renderer),
      } as unknown as import('./editorStore').LayerResourceBridge;
      useEditorStore.getState().setDocument(document);
      useEditorStore.getState().setResourceBridge(bridge);
      const hash = async (data: ArrayBufferView) => [...new Uint8Array(await crypto.subtle.digest('SHA-256',
        Uint8Array.from(new Uint8Array(data.buffer, data.byteOffset, data.byteLength))))].map(value => value.toString(16).padStart(2, '0')).join('');
      const capture = async () => {
        const current = useEditorStore.getState().document!;
        const source = renderer.captureCreativeNativeSnapshot(current, layer.id)!;
        const protectedSource = renderer.captureCreativeNativeSnapshot(current, other.id)!;
        const mask = renderer.captureDrawableTiles(layer.id, 'mask', layer.id, [{ x: 0, y: 0, width, height }])[0]!;
        return { source: await hash(source.data), protected: await hash(protectedSource.data), mask: await hash(mask.data), storage: source.storage };
      };
      const liveMask = renderer.resources.getMask(layer.id);
      try {
        const before = await capture();
        useEditorStore.getState().setTextContent(layer.id, { content: 'Revised' });
        const edited = await capture();
        const editedDocument = useEditorStore.getState().document;
        const maskAfterEdit = renderer.resources.getMask(layer.id) === liveMask;
        useEditorStore.getState().undo();
        const undone = await capture();
        const maskAfterUndo = renderer.resources.getMask(layer.id) === liveMask;
        useEditorStore.getState().redo();
        const redone = await capture();
        const maskAfterRedo = renderer.resources.getMask(layer.id) === liveMask;
        const redoModel = useEditorStore.getState().document === editedDocument;
        const retainedBytes = useEditorStore.getState().history.estimatedMemoryBytes;
        useEditorStore.getState().clearHistory();

        const texture = renderer.resources.getTexture(layer.id)!;
        const floats = new Float32Array(width * height * 4);
        for (let i = 0; i < width * height; i += 1) {
          floats.set([0.123456, 0.654321, 0.0000152587890625, i % 2 ? 0.000030517578125 : 0.3], i * 4);
        }
        texture.uploadPixels(floats, gl.RGBA, gl.FLOAT);
        const nativeBefore = await capture();
        useEditorStore.getState().setTextContent(layer.id, { content: 'Second revision' });
        const nativeEdited = await capture();
        useEditorStore.getState().undo();
        const nativeUndone = await capture();
        useEditorStore.getState().redo();
        const nativeRedone = await capture();
        useEditorStore.getState().clearHistory();
        const resourcesAfterClear = renderer.captureResourceSnapshot(10_000_000).resources.map(resource => resource.id).sort();
        return { before, edited, undone, redone, nativeBefore, nativeEdited, nativeUndone, nativeRedone,
          maskAfterEdit, maskAfterUndo, maskAfterRedo, maskAfterNative: renderer.resources.getMask(layer.id) === liveMask,
          redoModel, retainedBytes, resourcesAfterClear, layerId: layer.id };
      } finally {
        useEditorStore.getState().clearHistory();
        useEditorStore.getState().setResourceBridge(null);
        renderer.dispose();
      }
    }, Array.from(original));
    expect(result.before.storage).toBe('rgba16f-float32');
    expect(result.edited.source).not.toBe(result.before.source);
    expect(result.undone).toEqual(result.before);
    expect(result.redone).toEqual(result.edited);
    expect(result.edited.mask).toBe(result.before.mask);
    expect(result.edited.protected).toBe(result.before.protected);
    expect(result.maskAfterEdit && result.maskAfterUndo && result.maskAfterRedo && result.maskAfterNative).toBe(true);
    expect(result.redoModel).toBe(true);
    expect(result.retainedBytes).toBe(80 * 64 * 12);
    expect(result.nativeEdited.source).not.toBe(result.nativeBefore.source);
    expect(result.nativeUndone).toEqual(result.nativeBefore);
    expect(result.nativeRedone).toEqual(result.nativeEdited);
    expect(result.resourcesAfterClear).toEqual([result.layerId, 'protected'].sort());
  } finally {
    await close();
  }
}, 60_000);
