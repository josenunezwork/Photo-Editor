import { createHash } from 'node:crypto';

import { expect, type Locator, type Page } from '@playwright/test';
import { PNG } from 'pngjs';

import { creativeRegionPixelFixtureV1 } from './creative-region-fixtures';
import { getStatus, mainCanvas } from './helpers';

export type CcFixtureSize = 'interaction' | 'full';

/** Replicate CC2's source pixels; this wrapper owns no independent color pattern. */
export function ccSourceFixture(size: CcFixtureSize = 'interaction', opaque = true) {
  const source = creativeRegionPixelFixtureV1();
  const width = size === 'full' ? 1600 : 384;
  const height = size === 'full' ? 1000 : 240;
  const sourcePixels = opaque ? source.opaqueRgba8 : source.nonOpaqueRgba8;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const sourceY = Math.floor(y * source.height / height);
    for (let x = 0; x < width; x += 1) {
      const sourceX = Math.floor(x * source.width / width);
      const sourceOffset = (sourceY * source.width + sourceX) * 4;
      data.set(sourcePixels.subarray(sourceOffset, sourceOffset + 4), (y * width + x) * 4);
    }
  }
  const image = new PNG({ width, height });
  image.data.set(data);
  const png = PNG.sync.write(image);
  return { width, height, data, png, opaque };
}

/** Fixture import uses the mounted editor's real PNG pipeline, never a store write. */
export async function importCcFixture(
  page: Page,
  name: string,
  options: { size?: CcFixtureSize; opaque?: boolean } = {},
) {
  const fixture = ccSourceFixture(options.size, options.opaque ?? true);
  const transfer = await page.evaluateHandle(({ bytes, filename }) => {
    const data = new DataTransfer();
    data.items.add(new File([Uint8Array.from(bytes)], filename, { type: 'image/png' }));
    return data;
  }, { bytes: Array.from(fixture.png), filename: `${name}.png` });
  try {
    const workspace = page.locator('#canvas-workspace');
    await workspace.dispatchEvent('dragover', { dataTransfer: transfer });
    await workspace.dispatchEvent('drop', { dataTransfer: transfer });
  } finally {
    await transfer.dispose();
  }
  await expect.poll(async () => {
    const state = await readCcDocument(page);
    if (!state || state.layers.length !== 1) return null;
    const layer = state.layers[0]!;
    return {
      width: state.width, height: state.height, undo: state.undo, redo: state.redo,
      selection: state.selection, type: layer.type, opaque: layer.opaque,
      sourceWidth: layer.sourceWidth, sourceHeight: layer.sourceHeight,
      parent: layer.parentId, visible: layer.visible, locked: layer.locked,
      opacity: layer.opacity, blend: layer.blendMode, effects: layer.effects.length,
      hasMask: layer.hasMask,
    };
  }).toEqual({
    width: fixture.width, height: fixture.height, undo: 0, redo: 0,
    selection: false, type: 'raster', opaque: fixture.opaque,
    sourceWidth: fixture.width, sourceHeight: fixture.height,
    parent: null, visible: true, locked: false, opacity: 1, blend: 'normal', effects: 0,
    hasMask: false,
  });
  const state = await readCcDocument(page);
  expect(state).not.toBeNull();
  if (fixture.opaque) {
    // The positive input must survive the actual decoder/upload/readback path.
    // Negative transparent inputs can legitimately quantize RGB under alpha.
    expect(state!.layers[0]!.sourceHash).toBe(ccBytesHash(fixture.data));
  }
  return state!;
}

export function ccBytesHash(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Read-only observations of actual source and mask resources, not fake witness state. */
export async function readCcDocument(page: Page) {
  const snapshot = await page.evaluate(async () => {
    const { useEditorStore } = await import('/src/state/editorStore.ts');
    const state = useEditorStore.getState();
    const document = state.document;
    if (!document) return null;
    return {
      id: document.id, revision: document.revision, width: document.width, height: document.height,
      selection: document.selection !== null,
      undo: state.history.undoStack.length, redo: state.history.redoStack.length,
      layers: document.layers.map((layer) => {
        const pixels = layer.type === 'raster' ? state.resourceBridge?.readLayerPixels?.(layer) : null;
        const mask = layer.hasMask ? state.resourceBridge?.readMaskPixels?.(layer) : null;
        return {
          id: layer.id, type: layer.type, parentId: layer.parentId,
          visible: layer.visible, locked: layer.locked, opacity: layer.opacity,
          blendMode: layer.blendMode, hasMask: layer.hasMask,
          effects: layer.effects.map((effect) => ({ id: effect.id, type: effect.type, params: effect.params })),
          sourceWidth: pixels?.width ?? null, sourceHeight: pixels?.height ?? null,
          source: pixels ? Array.from(pixels.data) : null,
          opaque: pixels ? pixels.data.every((value, index) => index % 4 !== 3 || value === 255) : null,
          mask: mask ? { width: mask.width, height: mask.height, data: Array.from(mask.data) } : null,
        };
      }),
    };
  });
  if (!snapshot) return null;
  return {
    ...snapshot,
    layers: snapshot.layers.map(({ source, ...layer }) => ({
      ...layer,
      sourceHash: source ? ccBytesHash(Uint8Array.from(source)) : null,
    })),
  };
}

export type CcDocumentEvidence = NonNullable<Awaited<ReturnType<typeof readCcDocument>>>;

/** Positive actionability proof for controls near canvas pointer-capture/phone overlays. */
export async function expectCcHitTarget(locator: Locator) {
  await locator.scrollIntoViewIfNeeded();
  await expect(locator).toBeVisible();
  await expect(locator).toBeEnabled();
  await expect.poll(() => locator.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const target = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return target !== null && (target === element || element.contains(target));
  })).toBe(true);
}

export async function ccNativeUndo(page: Page, expectedUndo: number) {
  // A real click on a nonediting heading leaves the textarea without touching pixels.
  await page.getByTestId('creative-session-experience').getByRole('heading').first().click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await getStatus(page)).history.undoCount).toBe(expectedUndo);
}

export async function openCcLocalWorkspace(page: Page) {
  // Existing public shell names have no copy-module exports at this baseline.
  await page.getByRole('button', { name: 'Open Agent Run', exact: true }).click();
  const workspace = page.getByRole('region', { name: 'Interactive Agent Run', exact: true });
  await expect(workspace).toBeVisible();
  const disclosure = workspace.getByTestId('agent-run-source-disclosure');
  await disclosure.locator('summary').click();
  const local = workspace.getByTestId('agent-run-source-local-planner');
  await expect(local).toBeEnabled();
  await local.check();
  await expect(local).toBeChecked();
  await disclosure.locator('summary').click();
  return workspace;
}

/** Normal GoalComposer submission is the host's real entry; no direct session dispatch. */
export async function requestCcAudition(page: Page, text = 'Make this feel like a summer evening') {
  const goal = page.getByRole('textbox', { name: 'Agent Run goal', exact: true });
  await goal.fill(text);
  await goal.press('ControlOrMeta+Enter');
  const experience = page.getByTestId('creative-session-experience');
  await expect(experience).toBeVisible();
  await expect(experience).toHaveAttribute('data-phase', 'preview-ready');
  return experience;
}

/** Draw through the existing canvas tool; callers must first press Mark a Region. */
export async function drawCcRegion(page: Page, input: 'mouse' | 'touch' = 'mouse') {
  const canvas = mainCanvas(page);
  if (input === 'mouse') await canvas.hover();
  const box = await page.locator('#canvas-workspace').boundingBox();
  const status = await getStatus(page);
  if (!box || !status.document) throw new Error('CC region drawing requires the mounted document canvas.');
  const { width, height } = status.document;
  const points = Array.from({ length: 17 }, (_, index) => {
    const angle = index / 16 * Math.PI * 2;
    // Off-center and unequal radii make vertical reversal or a whole-frame mask visible.
    const x = width * (0.38 + 0.19 * Math.cos(angle));
    const y = height * (0.36 + 0.23 * Math.sin(angle));
    return {
      x: box.x + status.viewport.panX + x * status.viewport.zoom,
      y: box.y + status.viewport.panY + y * status.viewport.zoom,
    };
  });
  for (const point of points) {
    expect(await canvas.evaluate((element, p) => {
      const target = document.elementFromPoint(p.x, p.y);
      return target === element;
    }, point), 'a reviewed-region input point is covered by another surface').toBe(true);
  }
  if (input === 'touch') {
    const client = await page.context().newCDPSession(page);
    try {
      await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [points[0]!] });
      for (const point of points.slice(1)) {
        await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point] });
      }
      await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } finally {
      await client.detach();
    }
  } else {
    await page.mouse.move(points[0]!.x, points[0]!.y);
    await page.mouse.down();
    for (const point of points.slice(1)) await page.mouse.move(point.x, point.y);
    await page.mouse.up();
  }
}
