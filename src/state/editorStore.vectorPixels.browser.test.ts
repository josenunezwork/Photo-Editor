import { expect, it } from 'vitest';
import { startModuleBrowser } from '@/test/moduleBrowser';

it('installs straight-sRGB vector edits atomically and replays exact native sources with masks and transforms', async () => {
  const { browser, url, close } = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
  try {
    const page = await browser.newPage();
    await page.goto(url);
    const result = await page.evaluate(async () => {
      const { Compositor } = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('@/engine/Compositor');
      const { useEditorStore } = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('./editorStore');
      const { createRasterLayer } = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
      const { createBlankDocument } = await (0, eval)('import("/src/model/Document.ts")') as typeof import('@/model/Document');
      const vector = await (0, eval)('import("/src/model/VectorContent.ts")') as typeof import('@/model/VectorContent');
      const { renderVectorToPixels } = await (0, eval)('import("/src/lib/vector/vector.ts")') as typeof import('@/lib/vector/vector');
      const width = 80;
      const height = 64;
      const layer = createRasterLayer({ id: 'authored-vector', name: 'Authored vector', width, height });
      layer.vector = { shapes: [
        ['#262626', 1], ['#232b29', 1], ['#808080', 1],
        ['#8a1538', 0.4], ['#14397a', 2 / 255], ['#ae521b', 0.004],
      ].map(([color, alpha], i) => ({
        id: 'patch-' + i,
        path: vector.shapePathFromRect('rect', { x: 3 + (i % 3) * 24, y: 3 + Math.floor(i / 3) * 30, w: 20, h: 22 }),
        fill: vector.createVectorFill({ color: String(color), alpha: Number(alpha) }),
        stroke: vector.createVectorStroke(),
      })) };
      layer.offset = { x: -9, y: 11 };
      layer.rotation = 0.23;
      layer.size = { w: 64, h: 48 };
      layer.hasMask = true;
      layer.maskEnabled = true;
      const other = createRasterLayer({ id: 'protected-photo', name: 'Protected photo', width, height });
      const sourceDocument = { ...createBlankDocument(width, height, 'Vector fidelity'), layers: [other, layer], activeLayerId: layer.id };
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const renderer = new Compositor(canvas);
      const gl = canvas.getContext('webgl2')!;
      const hash = async (data: ArrayBufferView) => [...new Uint8Array(await crypto.subtle.digest('SHA-256',
        Uint8Array.from(new Uint8Array(data.buffer, data.byteOffset, data.byteLength))))].map(v => v.toString(16).padStart(2, '0')).join('');
      const pixels = renderVectorToPixels(layer.vector, width, height);
      const bytes = new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength);
      // A pre-existing source may contain authored bytes its sidecar cannot
      // reconstruct, including hidden RGB and older antialiasing coverage.
      bytes.set([91, 34, 121, 0]);
      renderer.uploadPixelsToLayer(layer.id, width, height, bytes);
      renderer.uploadPixelsToLayer(other.id, width, height, new Uint8Array(width * height * 4).fill(127));
      renderer.resources.uploadMaskData(layer.id, width, height, Float32Array.from({ length: width * height }, (_, i) => i % width < 40 ? 0 : 0.35));
      let paintCalls = 0;
      let clearCalls = 0;
      const bridge = {
        createLayer: (value: typeof layer) => renderer.createLayerTexture(value),
        disposeLayer: (id: string) => renderer.disposeLayerResource(id),
        disposeBackup: (id: string) => renderer.disposeBackupResource(id),
        copyLayerChecked: renderer.copyLayerTexture.bind(renderer),
        restoreLayerChecked: renderer.restoreLayerTexture.bind(renderer),
        replaceLayerPixelsChecked: renderer.replaceLayerPixelsChecked.bind(renderer),
        installLayerPixelsChecked: renderer.installLayerPixelsChecked.bind(renderer),
        clearLayer: (id: string) => { clearCalls++; renderer.clearLayer(id, [0, 0, 0, 0]); },
        applyImage: (...args: Parameters<typeof renderer.applyImageToDrawable>) => { paintCalls++; renderer.applyImageToDrawable(...args); },
      } as unknown as import('./editorStore').LayerResourceBridge;
      useEditorStore.getState().setDocument(sourceDocument);
      useEditorStore.getState().setResourceBridge(bridge);
      const capture = async () => {
        const doc = useEditorStore.getState().document!;
        const raw = renderer.captureCreativeNativeSnapshot(doc, layer.id)!;
        const photo = renderer.captureCreativeNativeSnapshot(doc, other.id)!;
        const mask = renderer.captureDrawableTiles(layer.id, 'mask', layer.id, [{ x: 0, y: 0, width, height }])[0]!;
        return { source: await hash(raw.data), rgba: await hash(renderer.readLayerPixelsSrgb(layer)!.data),
          mask: await hash(mask.data), photo: await hash(photo.data), storage: raw.storage };
      };
      try {
        const before = await capture();
        const expectedBefore = await hash(bytes);
        const next = structuredClone(layer.vector);
        next.shapes[0]!.path.subpaths[0]!.anchors[0]!.x += 5;
        next.shapes[2]!.fill.color = '#424c81';
        useEditorStore.getState().updateVectorContent(layer.id, next, 'Edit vector');
        const edited = await capture();
        const editedDocument = useEditorStore.getState().document;
        const retainedBytes = useEditorStore.getState().history.estimatedMemoryBytes;
        const retainedIds = renderer.captureResourceSnapshot(10_000_000).resources.map(resource => resource.id);
        const expectedAfter = await hash(renderVectorToPixels(next, width, height));
        useEditorStore.getState().undo();
        const undone = await capture();
        const undoModel = useEditorStore.getState().document!.layers[1];
        useEditorStore.getState().redo();
        const redone = await capture();
        const redoModel = useEditorStore.getState().document === editedDocument;
        const failures = [];
        const bridgeInstall = bridge.installLayerPixelsChecked;
        const replace = bridge.replaceLayerPixelsChecked;
        const restore = bridge.restoreLayerChecked;
        const copy = bridge.copyLayerChecked;
        const realReadPixels = gl.readPixels.bind(gl);
        const realTexImage = gl.texImage2D.bind(gl);
        for (const [failure, phase] of [
          ['upload', 'edit'], ['upload', 'redo'], ['copy', 'edit'],
          ['restore-refused', 'edit'], ['restore-refused', 'undo'], ['restore-refused', 'redo'],
          ['restore-threw', 'edit'], ['restore-threw', 'undo'], ['restore-threw', 'redo'],
          ['native-readback', 'edit'], ['native-readback', 'undo'],
          ['native-upload', 'edit'], ['native-upload', 'redo'],
        ] as const) {
          if (phase === 'redo') useEditorStore.getState().undo();
          const state = useEditorStore.getState();
          const resident = renderer.resources.getTexture(layer.id);
          const mask = renderer.resources.getMask(layer.id);
          const current = await capture();
          bridge.replaceLayerPixelsChecked = undefined;
          if (failure === 'upload') bridge.installLayerPixelsChecked = () => false;
          else if (failure === 'copy') bridge.copyLayerChecked = () => false;
          else if (failure === 'native-upload') {
            gl.texImage2D = new Proxy(realTexImage, {
              apply(target, _receiver, args: unknown[]) {
                if (ArrayBuffer.isView(args[8])) throw new Error('simulated pixel upload failure');
                return Reflect.apply(target, gl, args);
              },
            });
          } else if (failure === 'native-readback') {
            // Fail inside the actual checked copy after its destination draw;
            // the engine must roll it back before the store publishes anything.
            gl.readPixels = () => { throw new Error('simulated native readback failure'); };
          } else bridge.restoreLayerChecked = () => {
            if (failure === 'restore-threw') throw new Error('simulated restore failure');
            return false;
          };
          let threw = false;
          try {
            if (phase === 'edit') useEditorStore.getState().updateVectorContent(layer.id, layer.vector!, 'Refused edit');
            else useEditorStore.getState()[phase]();
          } catch { threw = true; }
          gl.readPixels = realReadPixels;
          gl.texImage2D = realTexImage;
          failures.push(threw && useEditorStore.getState().document === state.document
            && useEditorStore.getState().history === state.history
            && renderer.resources.getTexture(layer.id) === resident && renderer.resources.getMask(layer.id) === mask
            && JSON.stringify(await capture()) === JSON.stringify(current));
          bridge.installLayerPixelsChecked = bridgeInstall;
          bridge.replaceLayerPixelsChecked = replace;
          bridge.restoreLayerChecked = restore;
          bridge.copyLayerChecked = copy;
          if (phase === 'redo') useEditorStore.getState().redo();
        }
        // Exercise successful coalescing and replay with an older install-only bridge.
        bridge.replaceLayerPixelsChecked = undefined;
        const preRun = useEditorStore.getState().document!;
        const nudgeOptions = { coalesceKey: 'native-vector-nudge', undoDocument: preRun };
        for (const delta of [7, 11, 13]) {
          const nudged = structuredClone(next);
          nudged.shapes[0]!.path.subpaths[0]!.anchors[0]!.x += delta;
          useEditorStore.getState().updateVectorContent(layer.id, nudged, 'Nudge anchor', nudgeOptions);
        }
        const nudged = await capture();
        const nudgeCount = useEditorStore.getState().history.undoStack.length;
        useEditorStore.getState().undo();
        const nudgeUndo = await capture();
        useEditorStore.getState().redo();
        const nudgeRedo = await capture();
        useEditorStore.getState().clearHistory();
        const retainedAfterClear = renderer.captureResourceSnapshot(10_000_000).resources.map(resource => resource.id);
        bridge.replaceLayerPixelsChecked = replace;
        useEditorStore.getState().addShapeLayer('rect', { x: 1, y: 1, w: 18, h: 18 }, {
          fill: vector.createVectorFill({ color: '#262626' }), stroke: vector.createVectorStroke(),
        });
        const added = useEditorStore.getState().document!.layers.at(-1)!;
        const addPixels = renderer.readLayerPixelsSrgb(added)!;
        const addHash = await hash(addPixels.data);
        const addExpected = await hash(renderVectorToPixels(added.vector!, width, height));
        useEditorStore.getState().undo();
        const addRemoved = renderer.resources.getTexture(added.id) === null;
        useEditorStore.getState().redo();
        const addRedo = await hash(renderer.readLayerPixelsSrgb(added)!.data);
        return { before, edited, undone, redone, expectedBefore, expectedAfter,
          undoModelEqual: JSON.stringify(undoModel) === JSON.stringify(layer), redoModel,
          protectedMetadata: editedDocument!.layers[0] === other,
          lowAlphas: [...new Set(pixels.filter((_, i) => i % 4 === 3))].sort((a, b) => a - b),
          failures, retainedBytes, retainedIds, nudgeCount, nudgeUndo, nudgeRedo, nudged, retainedAfterClear, paintCalls, clearCalls, addHash, addExpected, addRemoved, addRedo };
      } finally {
        useEditorStore.getState().clearHistory();
        useEditorStore.getState().setResourceBridge(null);
        renderer.dispose();
      }
    });
    expect(result.before.storage).toBe('rgba16f-float32');
    expect(result.before.rgba).toBe(result.expectedBefore);
    expect(result.edited.rgba).toBe(result.expectedAfter);
    expect(result.edited.source).not.toBe(result.before.source);
    expect(result.undone).toEqual(result.before);
    expect(result.redone).toEqual(result.edited);
    expect(result.edited.mask).toBe(result.before.mask);
    expect(result.edited.photo).toBe(result.before.photo);
    expect(result.undoModelEqual).toBe(true);
    expect(result.redoModel).toBe(true);
    expect(result.protectedMetadata).toBe(true);
    expect(result.lowAlphas).toEqual(expect.arrayContaining([0, 1, 2, 102, 255]));
    expect(result.failures).toEqual(Array(13).fill(true));
    expect(result.retainedBytes).toBe(80 * 64 * 12);
    expect(result.retainedIds.filter(id => id.startsWith('vector-before-'))).toHaveLength(1);
    expect(result.retainedIds.filter(id => id.startsWith('vector-after-') || id.startsWith('vector-stage-'))).toHaveLength(0);
    expect(result.nudgeCount).toBe(2);
    expect(result.nudgeUndo).toEqual(result.edited);
    expect(result.nudgeRedo).toEqual(result.nudged);
    expect(result.retainedAfterClear.sort()).toEqual(['authored-vector', 'protected-photo']);
    expect(result.paintCalls).toBe(0);
    expect(result.clearCalls).toBe(0);
    expect(result.addHash).toBe(result.addExpected);
    expect(result.addRemoved).toBe(true);
    expect(result.addRedo).toBe(result.addHash);
  } finally {
    await close();
  }
}, 60_000);
