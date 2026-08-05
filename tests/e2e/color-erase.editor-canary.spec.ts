import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { PNG } from 'pngjs';

import {
  canvasArtifact,
  collectBrowserErrors,
  getStatus,
  mainCanvas,
  openFreshEditor,
  settleRender,
} from './helpers';

type Rgba8 = readonly [number, number, number, number];

interface ColorEraseSamples {
  matchingRed: Rgba8;
  otherHue: Rgba8;
  transparent: Rgba8;
  unmaskedRed: Rgba8;
}

async function installColorEraseFixture(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const [editor, selectionModule] = await Promise.all([
      import('/src/state/editorStore.ts'),
      import('/src/model/Selection.ts'),
    ]);
    const api = (window as Window & {
      gimpshopAutomation?: {
        createBlankDocument: (payload: { height: number; name: string; width: number }) => Promise<unknown>;
      };
    }).gimpshopAutomation;

    if (!api) throw new Error('The automation bridge is not ready for the Color Erase fixture.');
    await api.createBlankDocument({ height: 4, name: 'Color Erase browser proof', width: 8 });

    let state = editor.useEditorStore.getState();
    const backdrop = state.document?.layers[0];
    const bridge = state.resourceBridge;

    if (!backdrop || !bridge) throw new Error('The Color Erase backdrop resource is unavailable.');

    const backdropPixels = new Uint8Array(8 * 4 * 4);
    const eraserPixels = new Uint8Array(8 * 4 * 4);

    for (let y = 0; y < 4; y += 1) {
      for (let x = 0; x < 8; x += 1) {
        const offset = (y * 8 + x) * 4;
        const backdropColor = x < 2
          ? [255, 0, 0, 255]
          : x < 4
            ? [0, 255, 0, 255]
            : x < 6
              ? [255, 0, 0, 255]
              : [0, 0, 0, 0];
        backdropPixels.set(backdropColor, offset);
        eraserPixels.set([255, 0, 0, 255], offset);
      }
    }

    bridge.applyImage(backdrop.id, 'layer', 8, 4, backdropPixels, 1);
    state.addLayer({ fill: 'transparent', name: 'Color erase layer' });
    state = editor.useEditorStore.getState();
    const eraser = state.document?.layers.find((layer) => layer.name === 'Color erase layer');

    if (!eraser || !state.resourceBridge) throw new Error('The Color Erase layer resource is unavailable.');
    state.resourceBridge.applyImage(eraser.id, 'layer', 8, 4, eraserPixels, 1);

    // A live selection becomes the layer mask. Columns 4–5 stay unmasked controls; columns 6–7
    // deliberately apply Color Erase over a transparent backdrop to prove CLIP_TO_BACKDROP.
    const selectionData = new Float32Array(8 * 4);
    for (let y = 0; y < 4; y += 1) {
      for (let x = 0; x < 8; x += 1) {
        selectionData[y * 8 + x] = x < 4 || x >= 6 ? 1 : 0;
      }
    }
    state.setSelectionDirect(selectionModule.createSelectionFromMask(8, 4, selectionData), 'Color Erase proof selection');
    editor.useEditorStore.getState().setActiveLayer(eraser.id);
    editor.useEditorStore.getState().addLayerMask('selection');
    editor.useEditorStore.getState().setActiveEditTarget({ kind: 'layer', layerId: eraser.id });
    editor.useEditorStore.getState().setExperienceMode('pro');
    editor.useEditorStore.getState().setHubOpen(false);
  });

  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
  await expect(page.locator('.app-chrome')).toHaveAttribute('data-hub-open', 'false');
  await expect.poll(() => page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    const layer = state.document?.layers.find((candidate) => candidate.name === 'Color erase layer');
    return {
      hasMask: layer?.hasMask ?? false,
      maskEnabled: layer?.maskEnabled ?? false,
      selection: Boolean(state.document?.selection?.bounds),
    };
  })).toEqual({ hasMask: true, maskEnabled: true, selection: true });
  await settleRender(page);
}

async function captureColorEraseSamples(
  page: Page,
  testInfo: TestInfo,
  name: string,
): Promise<ColorEraseSamples> {
  // canvasArtifact waits for consecutive identical page-composited frames and attaches the
  // reviewer-facing crop. The following exact canvas capture is then safe for document-point samples.
  await canvasArtifact(page, testInfo, name);
  const box = await mainCanvas(page).boundingBox();
  if (!box) throw new Error('The Color Erase canvas has no visible bounds.');
  const clip = {
    x: Math.round(box.x),
    y: Math.round(box.y),
    width: Math.max(1, Math.floor(box.width)),
    height: Math.max(1, Math.floor(box.height)),
  };
  const bytes = await page.screenshot({
    animations: 'disabled',
    clip,
    style: '#canvas-workspace > canvas.pointer-events-none { visibility: hidden !important; }',
  });
  await testInfo.attach(name + '-canvas.png', { body: bytes, contentType: 'image/png' });
  const decoded = PNG.sync.read(bytes);
  const status = await getStatus(page);

  const sample = (documentX: number, documentY: number): Rgba8 => {
    const x = Math.floor(status.viewport.panX + (documentX + 0.5) * status.viewport.zoom);
    const y = Math.floor(status.viewport.panY + (documentY + 0.5) * status.viewport.zoom);
    if (x < 0 || y < 0 || x >= decoded.width || y >= decoded.height) {
      throw new Error(`Document sample ${documentX.toString()},${documentY.toString()} fell outside the canvas capture.`);
    }
    const offset = (y * decoded.width + x) * 4;
    return [
      decoded.data[offset] ?? 0,
      decoded.data[offset + 1] ?? 0,
      decoded.data[offset + 2] ?? 0,
      decoded.data[offset + 3] ?? 0,
    ];
  };

  return {
    matchingRed: sample(0, 1),
    otherHue: sample(2, 1),
    unmaskedRed: sample(4, 1),
    transparent: sample(6, 1),
  };
}

function expectCheckerboard(pixel: Rgba8): void {
  expect(Math.max(pixel[0], pixel[1], pixel[2]) - Math.min(pixel[0], pixel[1], pixel[2])).toBeLessThanOrEqual(3);
  expect(pixel[0]).toBeGreaterThanOrEqual(30);
  expect(pixel[0]).toBeLessThanOrEqual(80);
  expect(pixel[3]).toBe(255);
}

test('Color Erase links in WebGL and honors color, transparency, selection-derived mask, and opacity', async ({ page }, testInfo) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  await installColorEraseFixture(page);

  const blendMode = page.getByRole('combobox', { name: 'Blend mode for layer Color erase layer' });
  await expect(blendMode).toBeVisible();
  await blendMode.click();
  await page.getByRole('option', { name: 'Color Erase', exact: true }).click();
  await expect(blendMode).toContainText('Color Erase');
  await expect.poll(() => page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    return editor.useEditorStore.getState().document?.layers.find((layer) => layer.name === 'Color erase layer')?.blendMode;
  })).toBe('color-erase');
  await settleRender(page);

  const full = await captureColorEraseSamples(page, testInfo, 'color-erase-full-opacity');
  expectCheckerboard(full.matchingRed);
  expect(full.otherHue[1]).toBeGreaterThan(220);
  expect(full.otherHue[0]).toBeLessThan(40);
  expect(full.otherHue[2]).toBeLessThan(40);
  expect(full.unmaskedRed[0]).toBeGreaterThan(220);
  expect(full.unmaskedRed[1]).toBeLessThan(40);
  expect(full.unmaskedRed[2]).toBeLessThan(40);
  expectCheckerboard(full.transparent);

  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    const layer = state.document?.layers.find((candidate) => candidate.name === 'Color erase layer');
    if (!layer) throw new Error('The Color Erase layer disappeared before partial-opacity verification.');
    state.setLayerOpacity(layer.id, 0.5);
  });
  await expect.poll(() => page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    return editor.useEditorStore.getState().document?.layers.find((layer) => layer.name === 'Color erase layer')?.opacity;
  })).toBe(0.5);
  await settleRender(page);

  const partial = await captureColorEraseSamples(page, testInfo, 'color-erase-half-opacity');
  expect(partial.matchingRed[0]).toBeGreaterThan(120);
  expect(partial.matchingRed[0]).toBeLessThan(210);
  expect(partial.matchingRed[1]).toBeLessThan(80);
  expect(partial.matchingRed[2]).toBeLessThan(80);
  expect(partial.otherHue[1]).toBeGreaterThan(220);
  expect(partial.otherHue[0]).toBeLessThan(40);
  expect(partial.unmaskedRed[0]).toBeGreaterThan(partial.matchingRed[0] + 40);
  expect(partial.unmaskedRed[1]).toBeLessThan(40);
  expectCheckerboard(partial.transparent);

  await testInfo.attach('color-erase-pixel-evidence.json', {
    body: Buffer.from(JSON.stringify({ full, partial }, null, 2)),
    contentType: 'application/json',
  });
  browserErrors.assertClean();
});
