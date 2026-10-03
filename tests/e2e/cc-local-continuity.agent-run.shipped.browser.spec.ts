import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

import { expect, test, type Locator, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { CREATIVE_SESSION_COPY as COPY } from '@/ui/automation/agentRun/creative/creativeSessionCopy';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { CREATIVE_PARTNER_HOST_COPY } from '@/ui/automation/agentRun/creative/partner/host/creativePartnerHostCopy';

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
  const persist = async (name: string, body: string | Uint8Array, contentType: string) => {
    const path = testInfo.outputPath(name);
    await writeFile(path, body);
    await testInfo.attach(name, { path, contentType });
  };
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
  // CP17 route, proven on the SHIPPED artifact: the top bar's Agent entry is
  // Ask, and the specialized legacy workspace is behind Ask's own explicit
  // `Advanced Details` -> `End Ask & Open Agent Run` exit. Written out here
  // rather than imported from `helpers.ts`: this file deliberately loads no
  // dev-suite helper, only runner-side copy modules.
  const entry = page.locator('[data-agent-run-topbar-shortcut]');
  await expect(entry).toHaveAccessibleName(ASK_ENTRY_COPY.open);
  await entry.click();
  const host = page.locator('[data-creative-partner-host="true"]');
  await expect(host.locator('[data-ask-composer="true"]')).toBeVisible();
  await host.getByText(ASK_COPY.advanced, { exact: true }).click();
  await host.getByRole('button', { name: CREATIVE_PARTNER_HOST_COPY.legacy, exact: true }).click();
  await expect(host).toBeHidden();
  const workspace = page.getByRole('region', { name: 'Interactive Agent Run', exact: true });
  await expect(workspace).toBeVisible();
  const reviewPace = workspace.locator('[data-agent-run-pace="review"]');
  await reviewPace.check();
  await expect(reviewPace).toBeChecked();
  await expect(workspace.locator('[data-agent-one-intake="true"]')).toHaveAttribute('data-agent-intake-entry', 'reviewed-run');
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

  // Intersect photo coordinates with the visible canvas, rather than assuming
  // the imported image fits after Agent Run opens. A larger clip includes the
  // independently scrolling Agent panel and cannot establish image equality.
  const workspaceBox = await page.locator('#canvas-workspace').boundingBox();
  const canvas = page.locator('#canvas-workspace > canvas[data-effect-comparison-active]');
  const canvasBox = await canvas.boundingBox();
  const panelBox = await workspace.boundingBox();
  const shown = await status(page);
  if (!workspaceBox || !canvasBox || !panelBox || !shown.document) throw new Error('The proven photo viewport is missing.');
  const photo = { x: workspaceBox.x + shown.viewport.panX, y: workspaceBox.y + shown.viewport.panY,
    width: shown.document.width * shown.viewport.zoom, height: shown.document.height * shown.viewport.zoom };
  const left = Math.ceil(Math.max(photo.x + photo.width * .1, canvasBox.x + 2));
  const top = Math.ceil(Math.max(photo.y + photo.height * .1, canvasBox.y + 2));
  const right = Math.floor(Math.min(photo.x + photo.width * .9, canvasBox.x + canvasBox.width - 2, panelBox.x - 2));
  const bottom = Math.floor(Math.min(photo.y + photo.height * .9, canvasBox.y + canvasBox.height - 2));
  const clip = { x: left, y: top, width: right - left, height: bottom - top };
  expect(clip.width).toBeGreaterThan(100); expect(clip.height).toBeGreaterThan(100);
  const capture = async () => {
    // Revalidate fixed clip geometry at every capture; a moved panel/viewport
    // must fail rather than silently compare UI or a different part of the photo.
    for (const x of [clip.x + 1, clip.x + clip.width / 2, clip.x + clip.width - 1]) {
      for (const y of [clip.y + 1, clip.y + clip.height / 2, clip.y + clip.height - 1]) {
        expect(await canvas.evaluate((element, point) => document.elementFromPoint(point.x, point.y) === element, { x, y })).toBe(true);
      }
    }
    return page.screenshot({ clip, animations: 'disabled', style: '#canvas-workspace > canvas.pointer-events-none { visibility: hidden }' });
  };
  const hash = async () => createHash('sha256').update(await capture()).digest('hex');
  const preview = await capture();
  const previewHash = createHash('sha256').update(preview).digest('hex');
  await persist('cc-shipped-proven-photo.png', preview, 'image/png');
  const keep = experience.getByRole('button', { name: COPY.keep, exact: true });
  await actionable(keep); await keep.dblclick();
  await expect(experience).toHaveAttribute('data-phase', 'kept');
  await expect.poll(async () => (await status(page)).history).toEqual({ undoCount: 1, redoCount: 0 });
  expect((await status(page)).structure).toMatchObject({ layerCount: 2, maskCount: 1 });
  await persist('cc-shipped-kept-photo.png', await capture(), 'image/png');
  await expect.poll(hash).toBe(previewHash);
  const kept = await status(page);
  await page.locator('#canvas-workspace').focus();
  await expect(page.locator('#canvas-workspace')).toBeFocused();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await status(page)).history).toEqual({ undoCount: 0, redoCount: 1 });
  expect((await status(page)).structure).toMatchObject({ layerCount: 1, maskCount: 0 });
  await expect.poll(hash).not.toBe(previewHash);
  const undoneHash = await hash();
  await expect(keep).toBeDisabled();
  await page.locator('#canvas-workspace').focus();
  await expect(page.locator('#canvas-workspace')).toBeFocused();
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(async () => (await status(page)).history).toEqual({ undoCount: 1, redoCount: 0 });
  expect((await status(page)).structure).toMatchObject({ layerCount: 2, maskCount: 1 });
  await expect.poll(hash).toBe(previewHash);
  await persist('cc-shipped-redone-photo.png', await capture(), 'image/png');
  const origin = new URL(page.url()).origin;
  const external = network.filter(url => /^https?:/.test(url) && new URL(url).origin !== origin);
  const sourceRequests = network.filter(url => /^https?:/.test(url) && new URL(url).pathname.startsWith('/src/'));
  expect(external, 'The on-device shipped journey must not send provider or other external requests.').toEqual([]);
  expect(sourceRequests, 'The shipped journey must not import development source modules.').toEqual([]);
  expect(errors).toEqual([]);
  await persist('cc-shipped-continuity-observation.json', JSON.stringify({
    previewHash, undoneHash, redoneHash: await hash(), kept, redone: await status(page), clip,
    externalRequests: external, sourceRequests, observedRequestCount: network.length,
    instrument: 'Shipped UI, public read-only status, DOM screenshots and network observation only',
    precisionOracleClaimed: false, liveProviderUsed: false,
  }, null, 2), 'application/json');
});
