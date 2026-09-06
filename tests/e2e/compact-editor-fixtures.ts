import { expect, type Page } from '@playwright/test';

/**
 * Real archive for layer-panel interaction proofs, explicitly opted into by the
 * caller. Keep the demo's seven-layer graph, effects, styles, text, mixed opacity
 * and nontrivial mask while reducing the source pixels unrelated to those proofs.
 * Full-size rendering, provenance and context-loss witnesses use openLayeredSample.
 */
export async function openCompactLayerPanelDocument(page: Page): Promise<void> {
  const transfer = await page.evaluateHandle(async () => {
    const { createSampleDocumentModel, createSampleMask } = await import('/src/lib/image/sample.ts');
    const { createDocument } = await import('/src/model/Document.ts');
    const { createGimpshopArchive } = await import('/src/lib/project/gimpshop.ts');
    const { encodeRgba8Png } = await import('/src/lib/export/pngWriter.ts');
    const { renderTextToPixels } = await import('/src/lib/text/text.ts');
    const sample = createSampleDocumentModel();
    const scale = 0.24;
    const scaled = (value: number) => Math.max(1, Math.round(value * scale));
    const layers = sample.document.layers.map((layer) => ({
      ...layer,
      sourceSize: { w: scaled(layer.sourceSize.w), h: scaled(layer.sourceSize.h) },
      size: { w: scaled(layer.size.w), h: scaled(layer.size.h) },
      offset: { x: Math.round(layer.offset.x * scale), y: Math.round(layer.offset.y * scale) },
      ...(layer.text ? { text: {
        ...layer.text,
        fontSize: layer.text.fontSize * scale,
        x: layer.text.x * scale,
        y: layer.text.y * scale,
        letterSpacing: layer.text.letterSpacing * scale,
      } } : {}),
    }));
    const document = createDocument({
      name: 'Compact layer interaction project', width: 384, height: 240,
      layers, activeLayerId: sample.document.activeLayerId,
    });
    await window.document.fonts.ready;
    const bytes = await createGimpshopArchive({
      document, viewport: { zoom: 1, panX: 0, panY: 0 },
      readLayerPixels: (layer) => {
        const { w: width, h: height } = layer.sourceSize;
        if (layer.text) return { width, height, data: renderTextToPixels(layer.text, width, height) };
        const data = new Uint8Array(width * height * 4);
        const opaqueBase = layer.name === 'Base gradient plate';
        for (let y = 0; y < height; y += 1) {
          for (let x = 0; x < width; x += 1) {
            const offset = (y * width + x) * 4;
            data[offset] = Math.round(32 + 192 * x / (width - 1));
            data[offset + 1] = Math.round(48 + 144 * y / (height - 1));
            data[offset + 2] = 160;
            data[offset + 3] = opaqueBase || (x >= 4 && y >= 4 && x < width - 4 && y < height - 4) ? 255 : 0;
          }
        }
        return { width, height, data };
      },
      readMaskPixels: (layer) => {
        const { w: width, h: height } = layer.sourceSize;
        const coverage = createSampleMask('bloom-spotlight', width, height);
        const data = new Uint8Array(width * height * 4);
        for (let index = 0; index < coverage.length; index += 1) {
          const value = Math.round(coverage[index] * 255);
          data[index * 4] = value;
          data[index * 4 + 1] = value;
          data[index * 4 + 2] = value;
          data[index * 4 + 3] = 255;
        }
        return { width, height, data };
      },
      encodePixels: async (pixels) => encodeRgba8Png(pixels),
    });
    const result = new DataTransfer();
    result.items.add(new File([new Uint8Array(bytes)], 'compact-layer-interaction.gimpshop', { type: 'application/octet-stream' }));
    return result;
  });
  try {
    const canvas = page.locator('#canvas-workspace');
    await canvas.dispatchEvent('dragover', { dataTransfer: transfer });
    await canvas.dispatchEvent('drop', { dataTransfer: transfer });
  } finally {
    await transfer.dispose();
  }
  await expect.poll(() => page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const { createSampleDocumentModel } = await import('/src/lib/image/sample.ts');
    const state = useEditorStore.getState();
    const document = state.document;
    if (!document || document.name !== 'Compact layer interaction project') return null;
    const expected = createSampleDocumentModel().document;
    const metadata = (layer: typeof document.layers[number], all: typeof document.layers) => ({
      name: layer.name, type: layer.type, parent: all.find((item) => item.id === layer.parentId)?.name ?? null,
      opacity: layer.opacity, blendMode: layer.blendMode, visible: layer.visible, locked: layer.locked,
      colorLabel: layer.colorLabel, collapsed: layer.collapsed, hasMask: layer.hasMask,
      maskEnabled: layer.maskEnabled, maskLinked: layer.maskLinked,
      effects: layer.effects.map(({ type, params, enabled, opacity }) => ({ type, params, enabled, opacity })),
      styles: layer.styles.map(({ type, params, enabled }) => ({ type, params, enabled })),
      text: layer.text?.content ?? null,
    });
    const rasters = document.layers.filter((layer) => layer.type === 'raster');
    const pixels = rasters.map((layer) => state.resourceBridge?.readLayerPixels?.(layer));
    const maskLayer = document.layers.find((layer) => layer.hasMask);
    const mask = maskLayer ? state.resourceBridge?.readMaskPixels?.(maskLayer) : null;
    return {
      dimensions: [document.width, document.height], revision: document.revision,
      history: [state.history.undoStack.length, state.history.redoStack.length],
      selected: document.layers.find((layer) => layer.id === document.activeLayerId)?.name,
      topology: JSON.stringify(document.layers.map((layer) => metadata(layer, document.layers)))
        === JSON.stringify(expected.layers.map((layer) => metadata(layer, expected.layers))),
      rasterResources: pixels.length === 5 && pixels.every((value, index) => value
        && value.width === rasters[index].sourceSize.w && value.height === rasters[index].sourceSize.h
        && value.data.some((channel, offset) => offset % 4 === 3 && channel > 0)),
      mask: Boolean(mask && mask.data.some((value, index) => index % 4 === 0 && value === 0)
        && mask.data.some((value, index) => index % 4 === 0 && value > 0 && value < 255)),
    };
  })).toEqual({
    dimensions: [384, 240], revision: 1, history: [0, 0], selected: 'Editable headline text',
    topology: true, rasterResources: true, mask: true,
  });
}
