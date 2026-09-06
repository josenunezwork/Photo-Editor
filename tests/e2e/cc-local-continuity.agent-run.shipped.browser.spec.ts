import { createHash } from 'node:crypto';

import { expect, test, type Locator, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { CREATIVE_SESSION_COPY as COPY } from '@/ui/automation/agentRun/creative/creativeSessionCopy';

import { creativeRegionPixelFixtureV1 } from './creative-region-fixtures';

// The copy import runs in the test runner only. Browser instruments stay local:
// shipped UI, public read-only getStatus, DOM/screenshots and network observation.
// Do not import dev-suite helpers or load source modules into the shipped page.
interface ShippedStatus {
  document: { width: number; height: number; revision: number } | null;
  history: { undoCount: number; redoCount: number };
  structure: { layerCount: number; maskCount: number };
  viewport: { panX: number; panY: number; zoom: number };
}
interface ShippedWindow {
  gimpshopAutomation?: { getStatus(): ShippedStatus };
}
const status = (page: Page): Promise<ShippedStatus> => page.evaluate(() => {
  const api = (window as ShippedWindow).gimpshopAutomation;
  if (!api) throw new Error('The shipped automation bridge is not ready.');
  return api.getStatus();
});

async function actionable(control: Locator) {
  await control.scrollIntoViewIfNeeded();
  await expect(control).toBeVisible();
  await expect(control).toBeEnabled();
  await expect.poll(() => control.evaluate(element => {
    const box = element.getBoundingClientRect();
    const target = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return target !== null && (element === target || element.contains(target));
  })).toBe(true);
}

async function importOpaquePhoto(page: Page) {
  const source = creativeRegionPixelFixtureV1();
  const png = new PNG({ width: 384, height: 240 });
  for (let y = 0; y < png.height; y += 1) for (let x = 0; x < png.width; x += 1) {
    const offset = (Math.floor(y * source.height / png.height) * source.width + Math.floor(x * source.width / png.width)) * 4;
    png.data.set(source.opaqueRgba8.subarray(offset, offset + 4), (y * png.width + x) * 4);
  }
  const transfer = await page.evaluateHandle(bytes => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([Uint8Array.from(bytes)], 'CC shipped opaque photo.png', { type: 'image/png' }));
    return transfer;
  }, Array.from(PNG.sync.write(png)));
  try {
    await page.locator('#canvas-workspace').dispatchEvent('dragover', { dataTransfer: transfer });
    await page.locator('#canvas-workspace').dispatchEvent('drop', { dataTransfer: transfer });
  } finally { await transfer.dispose(); }
  await expect.poll(async () => {
    const current = await status(page);
    return { width: current.document?.width, height: current.document?.height,
      layers: current.structure.layerCount, masks: current.structure.maskCount, history: current.history };
  }).toEqual({ width: 384, height: 240, layers: 1, masks: 0, history: { undoCount: 0, redoCount: 0 } });
}

async function markAndAcceptRegion(page: Page, experience: Locator) {
  const mark = experience.getByRole('button', { name: COPY.requestRegion, exact: true });
  await actionable(mark); await mark.click();
  const box = await page.locator('#canvas-workspace').boundingBox();
  const current = await status(page);
  if (!box || !current.document) throw new Error('The shipped document canvas is missing.');
  const canvas = page.locator('#canvas-workspace > canvas[data-effect-comparison-active]');
  const points = Array.from({ length: 17 }, (_, index) => {
    const angle = index / 16 * Math.PI * 2;
    return { x: box.x + current.viewport.panX + current.document!.width * (0.38 + 0.19 * Math.cos(angle)) * current.viewport.zoom,
      y: box.y + current.viewport.panY + current.document!.height * (0.36 + 0.23 * Math.sin(angle)) * current.viewport.zoom };
  });
  for (const point of points) expect(await canvas.evaluate((element, position) =>
    document.elementFromPoint(position.x, position.y) === element, point)).toBe(true);
  await page.mouse.move(points[0]!.x, points[0]!.y); await page.mouse.down();
  for (const point of points.slice(1)) await page.mouse.move(point.x, point.y);
  await page.mouse.up();
  await expect(page.getByTestId('circle-it-candidate-host')).toHaveCount(0);
  const accept = experience.getByRole('button', { name: COPY.acceptRegion, exact: true });
  await actionable(accept); await accept.click();
  await expect(experience.getByText(COPY.regionAccepted, { exact: true })).toBeVisible();
}

test('CC shipped: local photo correction reaches proven Keep and exact visible Undo/Redo without provider traffic', async ({ page }, testInfo) => {
  const errors: string[] = [];
  const network: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('request', request => network.push(request.url()));
  await page.addInitScript(() => localStorage.clear());
  await page.goto('/');
  await expect(page.locator('#canvas-workspace')).toBeVisible();
  await expect.poll(() => page.evaluate(() => Boolean((window as ShippedWindow).gimpshopAutomation))).toBe(true);
  await importOpaquePhoto(page);
  const toggle = page.locator('button[data-experience-mode="essentials"]');
  if (await toggle.isVisible()) await toggle.click();
  await page.getByRole('button', { name: 'Open Agent Run', exact: true }).click();
  const workspace = page.getByRole('region', { name: 'Interactive Agent Run', exact: true });
  const disclosure = workspace.getByTestId('agent-run-source-disclosure');
  await disclosure.locator('summary').click();
  const local = disclosure.getByTestId('agent-run-source-local-planner');
  await expect(local).toBeEnabled(); await local.check(); await expect(local).toBeChecked();
  await disclosure.locator('summary').click();
  const goal = workspace.getByRole('textbox', { name: 'Agent Run goal', exact: true });
  await goal.fill('Make this feel like the end of a summer evening');
  await goal.press('ControlOrMeta+Enter');
  const experience = page.getByTestId('creative-session-experience');
  await expect(experience).toHaveAttribute('data-phase', 'preview-ready');
  await expect(experience.locator('[data-creative-proof-kind="whole-photo-exact"][data-creative-proof-status="proven"]')).toBeVisible();
  await markAndAcceptRegion(page, experience);
  expect((await status(page)).history).toEqual({ undoCount: 0, redoCount: 0 });
  const input = experience.getByRole('textbox', { name: COPY.correctionLabel, exact: true });
  await input.fill(COPY.correctionPlaceholder); await input.press('ControlOrMeta+Enter');
  await expect(experience).toHaveAttribute('data-phase', 'preview-ready');
  await expect(experience.locator('[data-creative-proof-kind="preserve-complement"][data-creative-proof-status="proven"]')).toBeVisible();
  expect((await status(page)).history).toEqual({ undoCount: 0, redoCount: 0 });
  expect((await status(page)).structure).toMatchObject({ layerCount: 1, maskCount: 0 });

  // Screenshot only the visible photo interior, using one fixed clip throughout.
  // Hide incidental pointer overlay canvases; never replace the rendered image.
  const box = await page.locator('#canvas-workspace').boundingBox();
  const shown = await status(page);
  if (!box || !shown.document) throw new Error('The proven photo viewport is missing.');
  const clip = { x: Math.ceil(box.x + shown.viewport.panX + shown.document.width * .1 * shown.viewport.zoom),
    y: Math.ceil(box.y + shown.viewport.panY + shown.document.height * .1 * shown.viewport.zoom),
    width: Math.floor(shown.document.width * .8 * shown.viewport.zoom),
    height: Math.floor(shown.document.height * .8 * shown.viewport.zoom) };
  const capture = () => page.screenshot({ clip, animations: 'disabled', style: '#canvas-workspace > canvas.pointer-events-none { visibility: hidden }' });
  const hash = async () => createHash('sha256').update(await capture()).digest('hex');
  const preview = await capture();
  const previewHash = createHash('sha256').update(preview).digest('hex');
  await testInfo.attach('cc-shipped-proven-photo.png', { body: preview, contentType: 'image/png' });
  const keep = experience.getByRole('button', { name: COPY.keep, exact: true });
  await actionable(keep); await keep.dblclick();
  await expect(experience).toHaveAttribute('data-phase', 'kept');
  await expect.poll(async () => (await status(page)).history).toEqual({ undoCount: 1, redoCount: 0 });
  expect((await status(page)).structure).toMatchObject({ layerCount: 2, maskCount: 1 });
  await expect.poll(hash).toBe(previewHash);
  const kept = await status(page);
  await experience.getByRole('heading').first().click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await status(page)).history).toEqual({ undoCount: 0, redoCount: 1 });
  expect((await status(page)).structure).toMatchObject({ layerCount: 1, maskCount: 0 });
  await expect.poll(hash).not.toBe(previewHash);
  const undoneHash = await hash();
  await expect(keep).toBeDisabled();
  await experience.getByRole('heading').first().click();
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(async () => (await status(page)).history).toEqual({ undoCount: 1, redoCount: 0 });
  expect((await status(page)).structure).toMatchObject({ layerCount: 2, maskCount: 1 });
  await expect.poll(hash).toBe(previewHash);
  await testInfo.attach('cc-shipped-redone-photo.png', { body: await capture(), contentType: 'image/png' });
  const origin = new URL(page.url()).origin;
  const external = network.filter(url => /^https?:/.test(url) && new URL(url).origin !== origin);
  const sourceRequests = network.filter(url => /^https?:/.test(url) && new URL(url).pathname.startsWith('/src/'));
  expect(external, 'The on-device shipped journey must not send provider or other external requests.').toEqual([]);
  expect(sourceRequests, 'The shipped journey must not import development source modules.').toEqual([]);
  expect(errors).toEqual([]);
  await testInfo.attach('cc-shipped-continuity-observation.json', { contentType: 'application/json', body: JSON.stringify({
    previewHash, undoneHash, redoneHash: await hash(), kept, redone: await status(page), clip,
    externalRequests: external, sourceRequests, observedRequestCount: network.length,
    instrument: 'Shipped UI, public read-only status, DOM screenshots and network observation only',
    precisionOracleClaimed: false, liveProviderUsed: false,
  }, null, 2) });
});
