import { expect, it } from 'vitest';

import { startModuleBrowser } from '@/test/moduleBrowser';

/** The real renderer and store: a contact shadow shows on the floor and changes no pixel of a product with fine print. */
it('changes no product pixel, in the layer or in the finished picture', async () => {
  const { browser, url, close } = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
  try {
    const page = await browser.newPage();
    await page.goto(url);
    const result = await page.evaluate(async () => {
      const { Compositor } = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('@/engine/Compositor');
      const { useEditorStore } = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('./editorStore');
      const { createRasterLayer } = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
      const { createDocument } = await (0, eval)('import("/src/model/Document.ts")') as typeof import('@/model/Document');
      const { measureContactShadow } = await (0, eval)('import("/src/lib/layer/contactShadow.ts")') as typeof import('@/lib/layer/contactShadow');
      const width = 200, height = 160;
      const drawing = document.createElement('canvas');
      drawing.width = width; drawing.height = height;
      const context = drawing.getContext('2d')!;
      context.fillStyle = '#3f5b7a';
      context.fillRect(50, 20, 100, 110);
      context.fillStyle = '#f4f1e8';
      context.fillRect(56, 60, 88, 66);
      context.fillStyle = '#111111';
      context.font = '6px sans-serif';
      for (let line = 0; line < 8; line++) context.fillText('No. 4471 keep upright 25 kg', 58, 68 + line * 7);
      for (let x = 56; x < 144; x += 2) context.fillRect(x, 124, 1, 5);
      const drawn = new Uint8Array(context.getImageData(0, 0, width, height).data.buffer);

      const backdrop = createRasterLayer({ id: 'backdrop', name: 'White', width, height });
      const product = createRasterLayer({ id: 'product', name: 'Product', width, height });
      const canvas = document.createElement('canvas');
      canvas.width = width; canvas.height = height;
      const renderer = new Compositor(canvas);
      renderer.uploadPixelsToLayer(backdrop.id, width, height, new Uint8Array(width * height * 4).fill(255));
      renderer.uploadPixelsToLayer(product.id, width, height, drawn);
      const store = () => useEditorStore.getState();
      store().setDocument(createDocument({ name: 'Drawn product', width, height, layers: [backdrop, product], activeLayerId: product.id }));
      store().setResourceBridge({
        createLayer: (layer: typeof product) => renderer.createLayerTexture(layer),
        disposeLayer: (id: string) => renderer.disposeLayerResource(id),
        replaceLayerPixelsChecked: renderer.replaceLayerPixelsChecked.bind(renderer),
      } as unknown as import('./editorStore').LayerResourceBridge);
      const look = () => ({
        layer: [...renderer.readLayerPixelsSrgb(product)!.data],
        picture: [...renderer.captureCompositeSample(store().document!, width)!.data],
      });
      try {
        const source = store().document!, target = source.layers[1]!;
        const before = look();
        const shadow = measureContactShadow(target, renderer.captureLayerEffectInputSample(source, target, 384)!, null, source);
        const added = shadow !== null && store().addContactShadow(source, target, shadow);
        const shadowed = look();
        await store().undo();
        const undone = look();
        await store().redo();
        const redone = look();
        store().addEffectToActiveLayer('sharpen');
        const sharpened = look();
        // A pixel belongs to the product where the product's own layer is solid.
        const changed = (a: number[], b: number[], inside: boolean) => {
          let count = 0;
          for (let i = 0; i < width * height; i++) {
            if ((before.layer[i * 4 + 3] === 255) !== inside) continue;
            if ([0, 1, 2, 3].some(channel => a[i * 4 + channel] !== b[i * 4 + channel])) count++;
          }
          return count;
        };
        return {
          added, sameSize: before.layer.length === before.picture.length,
          // The print must be in the pixels compared, not only a flat box.
          printTones: new Set(before.picture.filter((_, i) => i % 4 === 0)).size,
          layerChanged: changed(before.layer, shadowed.layer, true) + changed(before.layer, shadowed.layer, false),
          productChanged: changed(before.picture, shadowed.picture, true),
          floorChanged: changed(before.picture, shadowed.picture, false),
          undone: changed(before.picture, undone.picture, true) + changed(before.picture, undone.picture, false),
          redone: changed(shadowed.picture, redone.picture, true) + changed(shadowed.picture, redone.picture, false),
          productSharpened: changed(shadowed.picture, sharpened.picture, true),
          layerAfterSharpen: changed(before.layer, sharpened.layer, true),
        };
      } finally {
        store().setDocument(null);
        store().setResourceBridge(null);
        renderer.dispose();
      }
    });
    expect(result).toMatchObject({
      added: true, sameSize: true, layerChanged: 0, productChanged: 0, undone: 0, redone: 0, layerAfterSharpen: 0,
    });
    expect(result.printTones).toBeGreaterThan(10);
    expect(result.floorChanged).toBeGreaterThan(50);
    expect(result.productSharpened).toBeGreaterThan(200);
  } finally {
    await close();
  }
}, 60_000);

/** A shape's layer ends near the shape, and its blur goes on past that: a mask from a selection must hide it there too. */
it('hides the whole soft edge with a mask, of the shadow and of any blurred shape', async () => {
  const { browser, url, close } = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
  try {
    const page = await browser.newPage();
    await page.goto(url);
    const result = await page.evaluate(async () => {
      const { Compositor } = await (0, eval)('import("/src/engine/Compositor.ts")') as typeof import('@/engine/Compositor');
      const { useEditorStore } = await (0, eval)('import("/src/state/editorStore.ts")') as typeof import('./editorStore');
      const { createRasterLayer } = await (0, eval)('import("/src/model/Layer.ts")') as typeof import('@/model/Layer');
      const { createDocument } = await (0, eval)('import("/src/model/Document.ts")') as typeof import('@/model/Document');
      const { createVectorFill, createVectorStroke } = await (0, eval)('import("/src/model/VectorContent.ts")') as typeof import('@/model/VectorContent');
      const { createSelectionFromMask } = await (0, eval)('import("/src/model/Selection.ts")') as typeof import('@/model/Selection');
      const width = 900, height = 700, foot = 392;
      const product = createRasterLayer({ id: 'product', name: 'Product', width, height });
      const canvas = document.createElement('canvas');
      canvas.width = width; canvas.height = height;
      const renderer = new Compositor(canvas);
      renderer.uploadPixelsToLayer(product.id, width, height, new Uint8Array(width * height * 4));
      const store = () => useEditorStore.getState();
      const picture = () => renderer.readCompositePixelsSrgb(store().document!).data;
      const alike = (a: ArrayLike<number>, b: ArrayLike<number>, from: number, to: number) => {
        for (let i = from * width * 4; i < to * width * 4; i++) if (a[i] !== b[i]) return false;
        return true;
      };
      const show = async (add: () => void) => {
        store().setDocument(createDocument({ name: 'Floor', width, height, layers: [product], activeLayerId: product.id }));
        store().setResourceBridge({
          createLayer: (layer: typeof product) => renderer.createLayerTexture(layer),
          disposeLayer: (id: string) => renderer.disposeLayerResource(id),
          replaceLayerPixelsChecked: renderer.replaceLayerPixelsChecked.bind(renderer),
          installLayerPixelsChecked: renderer.installLayerPixelsChecked.bind(renderer),
          captureDrawableTiles: renderer.captureDrawableTiles.bind(renderer),
          restoreDrawableTilesChecked: renderer.restoreDrawableTilesChecked.bind(renderer),
          readLayerPixelBounds: renderer.readLayerPixelBounds.bind(renderer),
          regridLayer: renderer.regridLayer.bind(renderer),
          effectReach: renderer.effectReach,
          createMask: renderer.createMask.bind(renderer),
          deleteMask: renderer.deleteMaskResource.bind(renderer),
          uploadMaskTopDown: renderer.uploadMaskDataTopDown.bind(renderer),
        } as unknown as import('./editorStore').LayerResourceBridge);
        const bare = picture();
        add();
        const shadow = store().document!.layers.find((layer) => layer !== product && layer.vector)!;
        store().setActiveLayer(shadow.id);
        const whole = picture(), box = shadow.size;
        store().applySelection(createSelectionFromMask(width, height, Float32Array.from({ length: width * height }, (_, i) => i < foot * width ? 1 : 0)));
        store().addLayerMask('selection');
        const masked = picture();
        await store().undo();
        const undone = picture(), after = store().document!.layers.find((layer) => layer.id === shadow.id)!.size;
        await store().redo();
        // A blur dragged wider gives the mask room too, in the same step.
        const area = () => { const { size } = store().document!.layers.find((layer) => layer.id === shadow.id)!; return size.w * size.h; };
        const room = area(), drag = store().beginEffectParamChange(shadow.id, shadow.effects[0]!.id);
        if (drag.status !== 'started') throw new Error('The blur cannot be dragged.');
        store().previewEffectParam(drag.token, 'stdDevX', 70);
        const dragged = picture(), waiting = area();
        store().commitEffectParamChange(drag.token);
        const wide = picture(), wideRoom = area();
        await store().undo();
        const wider = wideRoom > room && waiting === room && alike(dragged, wide, 0, height) && area() === room && alike(masked, picture(), 0, height);
        await store().redo();
        const again = area() === wideRoom && alike(wide, picture(), 0, height);
        await store().undo();
        return {
          wider, again, softBelow: !alike(bare, whole, foot, height), keptAbove: alike(whole, masked, 0, foot), hiddenBelow: alike(bare, masked, foot, height),
          undone: alike(whole, undone, 0, height) && after.w === box.w && after.h === box.h, redone: alike(masked, picture(), 0, height),
          small: box.w * box.h < width * height / 2,
        };
      };
      try {
        const rect = { x: 280, y: 340, w: 200, h: 40 };
        return [
          await show(() => { store().addContactShadow(store().document!, store().document!.layers[0]!, { rect, blur: 14 }); }),
          await show(() => {
            store().addShapeLayer('rect', rect, { fill: createVectorFill(), stroke: createVectorStroke() });
            store().addEffectToActiveLayer('gaussian-blur');
            const shape = store().document!.layers.at(-1)!;
            for (const side of ['stdDevX', 'stdDevY']) store().setEffectParam(shape.id, shape.effects[0]!.id, side, 14);
          }),
        ];
      } finally {
        store().setDocument(null);
        store().setResourceBridge(null);
        renderer.dispose();
      }
    });
    const right = { wider: true, again: true, softBelow: true, keptAbove: true, hiddenBelow: true, undone: true, redone: true, small: true };
    expect(result).toEqual([right, right]);
  } finally {
    await close();
  }
}, 60_000);
