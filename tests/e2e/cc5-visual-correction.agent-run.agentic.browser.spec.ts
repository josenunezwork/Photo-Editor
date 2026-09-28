import { createHash } from 'node:crypto';
import { PNG } from 'pngjs';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { CREATIVE_SESSION_COPY as SESSION } from '@/ui/automation/agentRun/creative/creativeSessionCopy';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { CREATIVE_PARTNER_HOST_COPY } from '@/ui/automation/agentRun/creative/partner/host/creativePartnerHostCopy';
import { CREATIVE_PLANNER_UI_COPY as COPY, CREATIVE_PLANNER_FAILURE_COPY, creativePlannerPreviewLabel } from '@/ui/automation/agentRun/creative/planner/creativePlannerUiCopy';
import { CREATIVE_PLANNER_WORKSPACE_COPY as WORKSPACE } from '@/ui/automation/agentRun/creative/planner/creativePlannerWorkspaceCopy';

// Canonical playwright.agentic.config.ts builds dist-agentic and serves4295.
// Only public UI, DOM captures and the shipped automation status API are used;
// no source-module imports, production mock switches, stored real keys or live calls.
const GOAL = 'Make this feel like the end of a summer evening';
const DIRECTIONS = [{ templateId: 'temperature-v1' as const, temperaturePermille: 650 },
  { templateId: 'exposure-temperature-v1' as const, exposureMilliEv: 450, temperaturePermille: 250 }];
interface Status {
  document: { width: number; height: number; revision: number } | null;
  history: { undoCount: number; redoCount: number };
  structure: { layerCount: number };
  viewport: { panX: number; panY: number; zoom: number };
}
const status = (page: Page): Promise<Status> => page.evaluate(() => {
  const api = (window as unknown as { gimpshopAutomation: { getStatus(): Status } }).gimpshopAutomation;
  return api.getStatus();
});
async function disclosure(container: Locator, testId: string) {
  const detail = container.getByTestId(testId);
  if (await detail.getAttribute('open') === null) await detail.locator('summary').click();
  return detail;
}
async function open(page: Page) {
  await page.addInitScript(() => localStorage.clear());
  await page.goto('/');
  await expect(page.locator('#canvas-workspace')).toBeVisible();
  await expect.poll(() => page.evaluate(() => Boolean((window as unknown as { gimpshopAutomation?: object }).gimpshopAutomation))).toBe(true);
  const png = new PNG({ width: 384, height: 240 });
  for (let y = 0; y < png.height; y++) for (let x = 0; x < png.width; x++) {
    const offset = (y * png.width + x) * 4;
    png.data.set([55 + (x % 145), 45 + (y % 125), 35 + ((x + y) % 95), 255], offset);
  }
  const transfer = await page.evaluateHandle(bytes => {
    const transfer = new DataTransfer(); transfer.items.add(new File([Uint8Array.from(bytes)], 'CC5 controlled fixture.png', { type: 'image/png' })); return transfer;
  }, Array.from(PNG.sync.write(png)));
  try {
    await page.locator('#canvas-workspace').dispatchEvent('dragover', { dataTransfer: transfer });
    await page.locator('#canvas-workspace').dispatchEvent('drop', { dataTransfer: transfer });
  } finally { await transfer.dispose(); }
  await expect.poll(async () => (await status(page)).document?.width).toBe(384);
  const toggle = page.locator('button[data-experience-mode="essentials"]');
  if (await toggle.isVisible()) await toggle.click();
  // CP17 route on the built agentic artifact: Ask is the top bar's Agent entry
  // and the specialized legacy workspace sits behind Ask's own explicit
  // `Advanced Details` -> `End Ask & Open Agent Run` exit. Spelled out here
  // because this file imports copy modules only, never a dev-suite helper.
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
  const localSource = await disclosure(workspace, 'agent-run-source-disclosure');
  await localSource.getByTestId('agent-run-source-local-planner').check();
  await localSource.locator('summary').click();
  const reviewPace = workspace.locator('[data-agent-run-pace="review"]');
  await expect(reviewPace).toBeVisible();
  await reviewPace.check();
  await expect(reviewPace).toBeChecked();
  const goal = workspace.getByRole('textbox', { name: 'Agent Run goal', exact: true });
  await goal.fill(GOAL); await goal.press('ControlOrMeta+Enter');
  const experience = page.getByTestId('creative-session-experience');
  await expect(experience).toHaveAttribute('data-phase', 'preview-ready');
  const planner = page.getByTestId('creative-planner-workspace');
  await expect(planner).toBeVisible();
  const keys = await disclosure(planner, 'agent-browser-provider-disclosure');
  await keys.getByTestId('agent-browser-provider-key-openai-browser').fill('q'.repeat(48));
  await keys.getByTestId('agent-browser-provider-save-openai-browser').click();
  await expect(keys.getByTestId('agent-browser-provider-state-openai-browser')).toHaveText('Key stored');
  const source = await disclosure(planner, 'agent-run-source-disclosure');
  await source.getByTestId('agent-run-source-openai-browser').check();
  await source.locator('summary').click();
  return { experience, planner };
}
async function arm(planner: Locator) {
  const keys = await disclosure(planner, 'agent-browser-provider-disclosure');
  await keys.getByTestId('agent-browser-provider-arm-input').check();
  await expect(keys.getByTestId('agent-browser-provider-arm-input')).toBeChecked();
  await keys.locator('summary').click();
}
async function sharing(planner: Locator, critique = false) {
  await arm(planner);
  await planner.getByRole('button', { name: critique ? COPY.prepareCritique : COPY.prepareDirections, exact: true }).click();
  const review = planner.getByRole('region', { name: COPY.sharingTitle, exact: true });
  await expect(review).toBeVisible();
  const images = await review.getByRole('img').evaluateAll(nodes => nodes.map(node => ({ src: (node as HTMLImageElement).src, alt: (node as HTMLImageElement).alt })));
  await expect(review.getByRole('button', { name: critique ? COPY.reviewResult : COPY.requestDirections, exact: true })).toBeEnabled();
  return { review, images };
}
async function frameHash(page: Page) {
  const canvas = page.locator('#canvas-workspace > canvas[data-effect-comparison-active]'), box = await canvas.boundingBox();
  if (!box) throw new Error('Canvas missing');
  const clip = { x: Math.round(box.x + box.width * .25), y: Math.round(box.y + box.height * .3), width: Math.floor(box.width * .35), height: Math.floor(box.height * .35) };
  const bytes = await page.screenshot({ clip, animations: 'disabled', style: '#canvas-workspace > canvas.pointer-events-none {visibility:hidden}' });
  return createHash('sha256').update(bytes).digest('hex');
}
async function region(page: Page, experience: Locator) {
  await experience.getByRole('button', { name: SESSION.requestRegion, exact: true }).click();
  const box = await page.locator('#canvas-workspace').boundingBox(), current = await status(page);
  if (!box || !current.document) throw new Error('Canvas source missing');
  const points = Array.from({ length: 17 }, (_, index) => {
    const angle = index / 16 * Math.PI * 2;
    return { x: box.x + current.viewport.panX + current.document!.width * (.38 + .19 * Math.cos(angle)) * current.viewport.zoom,
      y: box.y + current.viewport.panY + current.document!.height * (.36 + .23 * Math.sin(angle)) * current.viewport.zoom };
  });
  await page.mouse.move(points[0]!.x, points[0]!.y); await page.mouse.down();
  for (const point of points.slice(1)) await page.mouse.move(point.x, point.y);
  await page.mouse.up();
  await experience.getByRole('button', { name: SESSION.acceptRegion, exact: true }).click();
  await expect(experience.getByText(SESSION.regionAccepted, { exact: true })).toBeVisible();
}
interface Wire {
  input: { content: { type: string; image_url?: string; text?: string }[] }[];
  tools: { name: string; parameters: { properties: { requestId: { enum: string[] } } } }[];
}
function intercept(page: Page, malformed = false) {
  const calls: Wire[] = [];
  return page.route(/^https:\/\/(api\.openai\.com|generativelanguage\.googleapis\.com)\//, async route => {
    const body = route.request().postDataJSON() as Wire; calls.push(body);
    const tool = body.tools[0]!, requestId = tool.parameters.properties.requestId.enum[0];
    const critique = tool.name === 'creative_critique_reply';
    const content = body.input[0]!.content.find(part => part.type === 'input_text')?.text ?? '';
    const correction = content.includes('"mode":"correction"');
    const reply = malformed ? { invalid: true } : critique
      ? { version: 'creative-critique-v1', requestId, judgments: [{ clauseId: 'requested-goal', verdict: 'tradeoff', observation: 'The regional warmth is restrained; the background retains the warmer interpretation.' }] }
      : { version: 'creative-candidates-v1', requestId, candidates: correction ? [{ templateId: 'temperature-v1', temperaturePermille: 50 }] : DIRECTIONS };
    await route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ output: [{ type: 'function_call', call_id: 'cc5-fixture', name: tool.name, arguments: JSON.stringify(reply) }] }) });
  }).then(() => calls);
}

test('CC5: exact one-turn sharing, real A/B previews, regional correction, separate critique and Keep', async ({ page }, testInfo) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  const calls = await intercept(page), { experience, planner } = await open(page);
  const original = await status(page); expect(calls).toHaveLength(0);
  const initial = await sharing(planner);
  expect(initial.images).toHaveLength(1); expect(initial.images[0]!.alt).toContain(COPY.current); expect(calls).toHaveLength(0);
  await initial.review.getByRole('button', { name: COPY.requestDirections, exact: true }).click();
  const first = planner.getByRole('button', { name: creativePlannerPreviewLabel(DIRECTIONS[0]!, 0), exact: true });
  await expect(first).toBeVisible(); expect(calls).toHaveLength(1);
  expect(calls[0]!.input[0]!.content.filter(part => part.type === 'input_image').map(part => part.image_url)).toEqual(initial.images.map(image => image.src));
  await first.click(); await expect(first).toHaveAttribute('aria-pressed', 'true'); const a = await frameHash(page);
  const second = planner.getByRole('button', { name: creativePlannerPreviewLabel(DIRECTIONS[1]!, 1), exact: true });
  await second.click(); await expect(second).toHaveAttribute('aria-pressed', 'true'); const b = await frameHash(page);
  expect(b).not.toBe(a); expect((await status(page)).history).toEqual(original.history); expect(calls).toHaveLength(1);
  await region(page, experience);
  const correction = await sharing(planner);
  expect(correction.images).toHaveLength(1); expect(correction.images[0]!.alt).toContain(COPY.candidate);
  await correction.review.getByRole('button', { name: COPY.requestDirections, exact: true }).click();
  const corrected = planner.getByRole('button', { name: creativePlannerPreviewLabel({ templateId: 'temperature-v1', temperaturePermille: 50 }, 0), exact: true });
  await corrected.click(); await expect(corrected).toHaveAttribute('aria-pressed', 'true');
  await expect(experience.locator('[data-preservation="proven"]')).toBeVisible();
  expect(await frameHash(page)).not.toBe(b); expect(calls).toHaveLength(2); expect((await status(page)).history).toEqual(original.history);
  const critique = await sharing(planner, true);
  expect(critique.images.map(image => image.alt.split(' · ')[0])).toEqual([COPY.reference, COPY.candidate]); expect(calls).toHaveLength(2);
  await critique.review.getByRole('button', { name: COPY.reviewResult, exact: true }).click();
  await expect(planner.getByRole('region', { name: COPY.judgmentsTitle, exact: true })).toBeVisible(); expect(calls).toHaveLength(3);
  expect(calls[2]!.input[0]!.content.filter(part => part.type === 'input_image').map(part => part.image_url)).toEqual(critique.images.map(image => image.src));
  await expect(planner.getByText(WORKSPACE.measurementsUnavailable)).toBeVisible();
  await testInfo.attach('cc5-controlled-provider-observations', { contentType: 'application/json', body: JSON.stringify({ dispatchCount: calls.length, frameA: a, frameB: b, historyBeforeKeep: (await status(page)).history, initialImageRoles: initial.images.map(image => image.alt), critiqueImageRoles: critique.images.map(image => image.alt), liveModelQualityVerified: false }) });
  await page.screenshot({ path: testInfo.outputPath('cc5-correction-before-keep.png') });
  await experience.getByRole('button', { name: SESSION.keep, exact: true }).click();
  await expect(experience).toHaveAttribute('data-phase', 'kept');
  expect((await status(page)).history.undoCount).toBe(original.history.undoCount + 1); expect(calls).toHaveLength(3);
  await page.screenshot({ path: testInfo.outputPath('cc5-correction-kept.png') });
  expect(errors).toEqual([]);
});

test('CC5: malformed provider response settles after one request without retry or edit', async ({ page }) => {
  const calls = await intercept(page, true), { planner } = await open(page), original = await status(page);
  const review = await sharing(planner); await review.review.getByRole('button', { name: COPY.requestDirections, exact: true }).click();
  // The admitted runner closes provider parse failures without returning vendor prose.
  await expect(planner.getByText(CREATIVE_PLANNER_FAILURE_COPY['provider-unavailable'])).toBeVisible();
  expect(calls).toHaveLength(1); expect((await status(page)).history).toEqual(original.history);
  await expect(planner.getByRole('region', { name: COPY.candidatesTitle, exact: true })).toHaveCount(0);
  await expect(planner.getByRole('button', { name: COPY.prepareDirections, exact: true })).toBeDisabled();
});
