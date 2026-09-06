import { expect, type Page } from '@playwright/test';

/** Explicit opt-in only: full-size layered resource/provenance witnesses stay separate. */
export type CompactAgentFixture = 'compact-raster' | 'compact-two-rasters' | 'compact-background';

/**
 * Import actual PNG bytes and read the mounted resource back before any Agent
 * consent. Binary alpha avoids canvas premultiplication ambiguity. Four pixels
 * of transparent border leave the fixed (8,8,32,24) inspection rect opaque.
 * 384x240 preserves the sample's 8:5 shape and a >160px rail at Actual Size.
 */
export async function openCompactAgentDocument(page: Page, name: string, fixture: CompactAgentFixture): Promise<void> {
  const transfer = await page.evaluateHandle(async ({ documentName, fixtureKind }) => {
    const { encodeRgba8Png } = await import('/src/lib/export/pngWriter.ts');
    const width = 384;
    const height = 240;
    const border = 4;
    const data = new Uint8Array(width * height * 4);
    for (let y = border; y < height - border; y += 1) {
      for (let x = border; x < width - border; x += 1) {
        const offset = (y * width + x) * 4;
        data[offset] = Math.round(36 + 184 * (x - border) / (width - border * 2 - 1));
        data[offset + 1] = Math.round(48 + 152 * (y - border) / (height - border * 2 - 1));
        data[offset + 2] = Math.round(222 - 126 * (x - border) / (width - border * 2 - 1));
        data[offset + 3] = 255;
        if (fixtureKind === 'compact-background' && x < 96) {
          // The R2 goal samples foreground black at threshold 24. Keep an
          // exact-black band plus dark tones and a clearly excluded gradient.
          const tone = x < 16 ? 0 : Math.round(18 * (x - 16) / 79);
          data[offset] = tone;
          data[offset + 1] = tone;
          data[offset + 2] = tone;
        }
      }
    }
    const result = new DataTransfer();
    if (fixtureKind === 'compact-two-rasters') {
      // Import a real archive: constructing its initial graph is not an edit,
      // so no clearing of History or revision rewriting hides fixture work.
      const { createDocument } = await import('/src/model/Document.ts');
      const { createRasterLayer } = await import('/src/model/Layer.ts');
      const { createGimpshopArchive } = await import('/src/lib/project/gimpshop.ts');
      const base = createRasterLayer({ name: 'Opaque numeric base', width, height });
      const active = createRasterLayer({ name: 'Active gradient', width, height });
      const baseData = data.slice();
      for (let offset = 0; offset < baseData.length; offset += 4) {
        baseData[offset] = 32 + Math.round(144 * ((offset / 4) % width) / (width - 1));
        baseData[offset + 1] = 72;
        baseData[offset + 2] = 128;
        baseData[offset + 3] = 255;
      }
      const bytes = await createGimpshopArchive({
        document: createDocument({ name: documentName, width, height, layers: [base, active], activeLayerId: active.id }),
        viewport: { zoom: 1, panX: 0, panY: 0 },
        readLayerPixels: (layer) => ({ width, height, data: layer.id === base.id ? baseData : data }),
        readMaskPixels: () => null,
        encodePixels: async (pixels) => encodeRgba8Png(pixels),
      });
      result.items.add(new File([new Uint8Array(bytes)], `${documentName}.gimpshop`, { type: 'application/octet-stream' }));
    } else {
      const bytes = encodeRgba8Png({ width, height, data });
      result.items.add(new File([new Uint8Array(bytes)], `${documentName}.png`, { type: 'image/png' }));
    }
    return result;
  }, { documentName: name, fixtureKind: fixture });
  try {
    const canvas = page.locator('#canvas-workspace');
    await canvas.dispatchEvent('dragover', { dataTransfer: transfer });
    await canvas.dispatchEvent('drop', { dataTransfer: transfer });
  } finally {
    await transfer.dispose();
  }
  await expect.poll(() => page.evaluate(async (fixtureKind) => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState();
    const document = state.document;
    const layer = document?.layers.find((entry) => entry.id === document.activeLayerId);
    const pixels = layer ? state.resourceBridge?.readLayerPixels?.(layer) : null;
    if (!document || !layer || !pixels) return null;
    const offset = (x: number, y: number) => (y * pixels.width + x) * 4;
    let opaque = 0;
    let transparent = 0;
    let partial = 0;
    for (let index = 3; index < pixels.data.length; index += 4) {
      if (pixels.data[index] === 255) opaque += 1;
      else if (pixels.data[index] === 0) transparent += 1;
      else partial += 1;
    }
    const base = document.layers.find((entry) => entry.id !== layer.id);
    const basePixels = base ? state.resourceBridge?.readLayerPixels?.(base) : null;
    const baseMeasured = base?.visible === true && !base.locked
      && base.parentId === null && base.opacity === 1 && base.blendMode === 'normal'
      && basePixels !== null && basePixels !== undefined
      && basePixels.data.every((value, index) => index % 4 !== 3 || value === 255)
      && basePixels.data[0] < basePixels.data[(basePixels.width - 1) * 4];
    let backgroundSelection = true;
    if (fixtureKind === 'compact-background') {
      const { selectByColor } = await import('/src/tools/select/fuzzy.ts');
      const selection = selectByColor(pixels, { r: 0, g: 0, b: 0, a: 255 }, {
        threshold: 24, criterion: 'composite', antialias: true,
      });
      const selected = selection.data.filter((value) => value > 0).length;
      backgroundSelection = selected > 0 && selected < 376 * 232
        && selection.data[120 * 384 + 8] > 0
        && selection.data[120 * 384 + 375] === 0;
    }
    return {
      baseMeasured: fixtureKind !== 'compact-two-rasters' || baseMeasured,
      backgroundSelection,
      dimensions: [document.width, document.height, pixels.width, pixels.height],
      layers: document.layers.length,
      revision: document.revision,
      undo: state.history.undoStack.length,
      redo: state.history.redoStack.length,
      selection: document.selection,
      root: layer.parentId === null,
      visible: layer.visible,
      opacity: layer.opacity,
      blendMode: layer.blendMode,
      locked: layer.locked,
      mask: layer.hasMask,
      effects: layer.effects.length,
      opaque, transparent, partial,
      rectOpaque: pixels.data[offset(8, 8) + 3] === 255 && pixels.data[offset(39, 31) + 3] === 255,
      gradient: pixels.data[offset(8, 120)] < pixels.data[offset(375, 120)],
    };
  }, fixture)).toEqual({
    baseMeasured: true, backgroundSelection: true,
    dimensions: [384, 240, 384, 240], layers: fixture === 'compact-two-rasters' ? 2 : 1, revision: 1,
    undo: 0, redo: 0, selection: null, root: true, visible: true, opacity: 1, blendMode: 'normal',
    locked: false, mask: false, effects: 0,
    opaque: 376 * 232, transparent: 384 * 240 - 376 * 232, partial: 0,
    rectOpaque: true, gradient: true,
  });
  await page.evaluate(async (fixtureKind) => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    useEditorStore.getState().setExperienceMode('pro');
    if (fixtureKind === 'compact-background') useEditorStore.getState().setForegroundColor('#000000');
  }, fixture);
}
