import { startModuleBrowser } from '@/test/moduleBrowser';
import type { Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Native qualification for the Autopilot editable-output boundary.
 *
 * This deliberately exercises the real WebGL2 ResourceManager rather than a
 * PNG or 8-bit recovery path.  The output must retain the source texture's
 * actual negotiated storage, including straight-alpha values below one 8-bit
 * code, and must carry a separate mask allocation.  The model assertions cover
 * the non-raster parts of the copy (groups, clipping, effects, text, vectors,
 * and the CPU selection buffer); the allocation-failure branch proves that a
 * partially installed native copy releases only its owned resources.
 */
describe('Autopilot native editable output on real WebGL2', () => {
  let browser: Awaited<ReturnType<typeof startModuleBrowser>>['browser'];
  let closeBrowser: (() => Promise<void>) | null = null;
  let origin = '';

  beforeAll(async () => {
    const host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
    browser = host.browser;
    origin = host.url;
    closeBrowser = host.close;
  });

  afterAll(async () => {
    await closeBrowser?.();
  });

  async function withPage<T>(run: (page: Page) => Promise<T>): Promise<T> {
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      await page.goto(origin);
      return await run(page);
    } finally {
      await context.close();
    }
  }

  it('preserves native float/mask data and independent editable structure', async () => {
    const result = await withPage(async (page) => page.evaluate(async () => {
      const [{ Compositor }, docs, layers, selections, manager, output] = await Promise.all([
        (0, eval)('import("/src/engine/Compositor.ts")'),
        (0, eval)('import("/src/model/Document.ts")'),
        (0, eval)('import("/src/model/Layer.ts")'),
        (0, eval)('import("/src/model/Selection.ts")'),
        (0, eval)('import("/src/engine/ResourceManager.ts")'),
        (0, eval)('import("/src/ui/canvas/agent/agentAutopilotOutput.ts")'),
      ]) as [
        typeof import('@/engine/Compositor'),
        typeof import('@/model/Document'),
        typeof import('@/model/Layer'),
        typeof import('@/model/Selection'),
        typeof import('@/engine/ResourceManager'),
        typeof import('@/ui/canvas/agent/agentAutopilotOutput'),
      ];

      const width = 4;
      const height = 3;
      const canvas = document.createElement('canvas');
      canvas.width = 8;
      canvas.height = 8;
      document.body.appendChild(canvas);
      const gl = canvas.getContext('webgl2', {
        alpha: true,
        antialias: false,
        depth: false,
        preserveDrawingBuffer: false,
        premultipliedAlpha: false,
        stencil: false,
      });
      if (!gl) throw new Error('WebGL2 unavailable');

      const renderer = new Compositor(canvas);
      const group = layers.createGroupLayer({ id: 'source-group', name: 'Group', width, height, collapsed: false });
      const base = layers.createRasterLayer({ id: 'source-base', name: 'Base', width, height, parentId: group.id, hasMask: true });
      base.effects = [{ id: 'source-effect', type: 'brightness-contrast', enabled: true, params: { brightness: 0.125, contrast: 0.75 } }];
      base.styles = [layers.createLayerStyle('color-overlay')];
      const clipped = layers.createRasterLayer({ id: 'source-clipped', name: 'Clipped', width, height, parentId: group.id, clipToBelow: true, hasMask: true });
      clipped.text = layers.createTextContent(width, height);
      clipped.text.content = 'Autopilot';
      clipped.vector = { shapes: [] };
      const source = docs.createDocument({ id: 'source-document', name: 'Native Source', width, height, layers: [group, base, clipped], activeLayerId: clipped.id });
      source.selection = selections.createSelectionFromMask(width, height, Float32Array.from([
        0.001, 0.125, 0.5, 1,
        0.25, 0.75, 0.333, 0.9,
        1, 0.01, 0.66, 0.2,
      ]), 0.5);

      const rasterLayers = source.layers.filter((layer) => layer.type === 'raster');
      const sourcePixels = Float32Array.from([
        0.0005, 0.0015, 0.0035, 0.00075,
        0.25, 0.5, 1.25, 0.125,
        -0.125, 0.75, 1.75, 0.875,
        0.003, 0.007, 0.011, 0.25,
        0.333, 0.667, 1.333, 0.5,
        0.875, 0.125, 0.625, 0.0625,
        0.00075, 0.0025, 0.0045, 0.00125,
        0.42, 0.24, 0.84, 0.1875,
        0.015, 0.025, 0.035, 0.0075,
        0.91, 0.81, 0.71, 0.375,
        0.0625, 0.125, 0.1875, 0.03125,
        0.55, 0.45, 0.35, 0.21875,
      ]);
      const sourceMask = Uint8Array.from([
        1, 17, 33, 255, 65, 81, 97, 255, 129, 145, 161, 255, 193, 209, 225, 255,
        15, 31, 47, 255, 79, 95, 111, 255, 143, 159, 175, 255, 207, 223, 239, 255,
        3, 19, 35, 255, 67, 83, 99, 255, 131, 147, 163, 255, 195, 211, 227, 255,
      ]);
      for (const [index, layer] of rasterLayers.entries()) {
        renderer.createLayerTexture(layer);
        const texture = renderer.resources.getTexture(layer.id);
        if (!texture) throw new Error('Source texture was not created.');
        if (renderer.formats.type === gl.HALF_FLOAT) {
          texture.uploadPixels(manager.float32ToHalf(sourcePixels), gl.RGBA, gl.HALF_FLOAT);
        } else {
          // This branch keeps the fixture valid on a browser without float
          // color renderability; the test below records the actual fallback
          // storage rather than treating it as float proof.
          renderer.uploadPixelsToLayer(layer.id, width, height, Uint8Array.from(sourcePixels, value => Math.max(0, Math.min(255, Math.round(value * 255)))));
        }
        const mask = renderer.resources.createMaskTexture(layer.id, width, height);
        mask.uploadPixels(sourceMask, gl.RGBA, gl.UNSIGNED_BYTE);
        // Distinguish the two resource allocations while keeping the same
        // nonzero, low-alpha carrier in every raster layer.
        if (index > 0) texture.uploadPixels(
          renderer.formats.type === gl.HALF_FLOAT ? manager.float32ToHalf(Float32Array.from(sourcePixels, value => value * (1 - index * 0.1))) :
            Uint8Array.from(sourcePixels, value => Math.max(0, Math.min(255, Math.round(value * (1 - index * 0.1) * 255)))),
          gl.RGBA,
          renderer.formats.type === gl.HALF_FLOAT ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE,
        );
      }
      // The compositor owns one selection texture per live document context;
      // the model's cloned Float32Array is the per-output selection buffer.
      renderer.resources.updateSelectionTexture(width, height, source.selection.data);

      const maxBytes = 16 * 1024 * 1024;
      const before = renderer.captureResourceSnapshot(maxBytes);
      const prepared = output.prepareAgentAutopilotOutputV1(source);
      if (!prepared) throw new Error('Autopilot output preparation was refused.');
      const outputLayerIds = new Map(source.layers.map((layer, index) => [layer.id, prepared.document.layers[index]?.id ?? '']));
      const sourceById = new Map(before.resources.map(resource => [resource.id, resource]));
      const installed = output.installPreparedAgentAutopilotOutputV1(prepared, renderer);
      if (!installed) throw new Error('Autopilot native resources did not install.');

      const equalSnapshot = (left: import('@/engine/gl/rawTextureSnapshot').RawTextureSnapshot, right: import('@/engine/gl/rawTextureSnapshot').RawTextureSnapshot): boolean => (
        left.width === right.width && left.height === right.height && left.storage === right.storage
        && left.role === right.role && left.origin === right.origin && left.data.length === right.data.length
        && left.data.every((value, index) => value === right.data[index])
      );
      const resourceChecks = rasterLayers.map((layer) => {
        const original = sourceById.get(layer.id);
        const outputId = outputLayerIds.get(layer.id);
        const copied = outputId ? renderer.captureLayerResourceSnapshot(outputId, maxBytes) : null;
        return {
          idDistinct: outputId !== undefined && outputId !== layer.id,
          sourceExact: Boolean(original && copied && equalSnapshot(original.source, copied.source)),
          maskExact: Boolean(original && copied && original.mask && copied.mask && equalSnapshot(original.mask, copied.mask)),
          lowAlphaPreserved: Boolean(copied && copied.source.storage === 'rgba16f-float32' && copied.source.data.some((value, index) => index % 4 === 3 && value > 0 && value < 1 / 255)),
        };
      });
      const sourceModelJson = JSON.stringify(source);
      const sourceSelection = source.selection;
      const outputSelection = prepared.document.selection;
      const outputEffect = prepared.document.layers.find(layer => layer.id === outputLayerIds.get(base.id))?.effects[0];
      const outputText = prepared.document.layers.find(layer => layer.id === outputLayerIds.get(clipped.id))?.text;
      const outputVector = prepared.document.layers.find(layer => layer.id === outputLayerIds.get(clipped.id))?.vector;
      if (!outputSelection || !outputEffect || !outputText || !outputVector) throw new Error('Copied structured metadata is incomplete.');
      const modelBefore = {
        documentDistinct: prepared.document !== source && prepared.document.id !== source.id && prepared.document.revision === 1,
        sourceBinding: prepared.sourceDocumentId === source.id,
        noFileBinding: !('fileHandle' in prepared.document) && !('history' in prepared.document),
        groupRetained: prepared.document.layers.some(layer => layer.type === 'group' && layer.name === group.name),
        clippingRetained: prepared.document.layers.some(layer => layer.clipToBelow && layer.parentId !== null),
        effectsRetained: prepared.document.layers.some(layer => layer.effects.length === 1),
        textRetained: outputText.content === 'Autopilot',
        vectorRetained: outputVector.shapes.length === 0,
        styleRetained: prepared.document.layers.some(layer => layer.styles.length === 1),
      };

      // Mutate the copy's CPU and GPU state. The source must retain its exact
      // selection, effect parameters, and native source/mask bytes.
      outputSelection.data[0] = 0.99;
      outputEffect.params.brightness = 9;
      outputText.content = 'Changed output';
      outputVector.shapes.push({ id: 'output-shape', path: { subpaths: [] }, fill: { color: '#ffffff', alpha: 1, enabled: true }, stroke: { color: '#000000', alpha: 1, width: 1, enabled: false } });
      const outputBaseId = outputLayerIds.get(base.id);
      if (!outputBaseId) throw new Error('Output base id missing.');
      const outputTexture = renderer.resources.getTexture(outputBaseId);
      if (!outputTexture) throw new Error('Output texture missing.');
      if (renderer.formats.type === gl.HALF_FLOAT) outputTexture.uploadPixels(manager.float32ToHalf(Float32Array.from(sourcePixels, value => value * 0.25)), gl.RGBA, gl.HALF_FLOAT);
      const outputMask = renderer.resources.getMask(outputBaseId);
      if (!outputMask) throw new Error('Output mask missing.');
      outputMask.uploadPixels(Uint8Array.from(sourceMask, value => 255 - value), gl.RGBA, gl.UNSIGNED_BYTE);
      const sourceAfter = renderer.captureLayerResourceSnapshot(base.id, maxBytes);

      const beforeFailureStats = renderer.resources.allocationStats();
      const preparedFailure = output.prepareAgentAutopilotOutputV1(source);
      if (!preparedFailure) throw new Error('Second output preparation was refused.');
      let duplicateCalls = 0;
      const failureInstall = output.installPreparedAgentAutopilotOutputV1(preparedFailure, {
        duplicateLayerResourceChecked: (sourceLayer, targetLayer) => {
          duplicateCalls += 1;
          if (duplicateCalls === 2) return false;
          return renderer.duplicateLayerResourceChecked(sourceLayer, targetLayer);
        },
        disposeLayerResource: layerId => renderer.disposeLayerResource(layerId),
        layerResourceAbsent: layerId => renderer.layerResourceAbsent(layerId),
      });
      const afterFailureStats = renderer.resources.allocationStats();
      const sourceAfterExact = Boolean(sourceAfter && sourceById.get(base.id) && equalSnapshot(sourceById.get(base.id)!.source, sourceAfter.source)
        && sourceById.get(base.id)!.mask && sourceAfter.mask && equalSnapshot(sourceById.get(base.id)!.mask!, sourceAfter.mask)
        && JSON.stringify(source) === sourceModelJson && sourceSelection !== outputSelection && sourceSelection.data !== outputSelection.data
        && sourceSelection.data[0] !== outputSelection.data[0]);
      renderer.dispose();
      canvas.remove();
      return {
        caps: { colorBufferFloat: renderer.formats.internalFormat === gl.RGBA16F, extension: gl.getExtension('EXT_color_buffer_float') !== null },
        witnessCount: installed.length,
        resourceChecks,
        sourceAfterExact,
        model: {
          ...modelBefore,
        },
        allocationFailure: { returnedNull: failureInstall === null, duplicateCalls, statsUnchanged: beforeFailureStats.estimatedTextureBytes === afterFailureStats.estimatedTextureBytes && beforeFailureStats.textures === afterFailureStats.textures },
        glError: gl.getError(),
      };
    }));

    expect(result.caps.colorBufferFloat).toBe(true);
    expect(result.caps.extension).toBe(true);
    expect(result.witnessCount).toBe(2);
    expect(result.resourceChecks).toHaveLength(2);
    expect(result.resourceChecks.every(check => check.idDistinct && check.sourceExact && check.maskExact && check.lowAlphaPreserved)).toBe(true);
    expect(result.sourceAfterExact).toBe(true);
    expect(result.model).toEqual({ documentDistinct: true, sourceBinding: true, noFileBinding: true, groupRetained: true, clippingRetained: true, effectsRetained: true, textRetained: true, vectorRetained: true, styleRetained: true });
    expect(result.allocationFailure).toEqual({ returnedNull: true, duplicateCalls: 2, statsUnchanged: true });
    expect(result.glError).toBe(0);
  }, 60_000);
});
