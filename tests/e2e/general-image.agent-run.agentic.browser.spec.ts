import { expect, test, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { LOCAL_IMAGE_REVIEW_COPY as REVIEW_COPY } from '@/ui/automation/agentRun/generalImage/localImageReviewCopy';
import { GENERAL_IMAGE_COPY as COPY } from '@/ui/automation/agentRun/generalImage/generalImageCopy';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import type { GeneralImageExperimentRequest, GeneralImageModelRequest, GeneralImagePixels } from '@/lib/automation/generalImage/types';

const worker = 'http://127.0.0.1:48732';
const pairing = `${worker}/#${'a'.repeat(64)}`;
const status = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'browser-fixture', runtime: 'ready', provider: 'deterministic fixture', model: 'fixture', providerReady: true, imageService: null };

async function openTask(page: Page) {
  await page.locator('[data-agent-run-topbar-shortcut]').click();
  const host = page.locator('[data-creative-partner-host="true"]');
  const launch = host.getByRole('button', { name: COPY.launch, exact: true });
  if (!await launch.isVisible()) await host.getByText(ASK_COPY.advanced, { exact: true }).click();
  await launch.click();
  await expect(page.getByRole('textbox', { name: COPY.prompt, exact: true })).toBeFocused();
  return page.locator('[data-general-image-task="true"]');
}

async function prepare(page: Page, width = 32) {
  await page.addInitScript(() => window.localStorage.clear());
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => window.gimpshopAutomation?.readiness.state)).toBe('ready');
  const png = new PNG({ width, height: 24 });
  for (let i = 0; i < png.data.length; i += 4) png.data.set([160, 80, 40, 255], i);
  await page.locator('input[type="file"][accept^=".gimpshoproj"][accept*="image/png"]').setInputFiles({ name: 'general-task-fixture.png', mimeType: 'image/png', buffer: PNG.sync.write(png) });
  await expect.poll(() => page.evaluate(() => window.gimpshopAutomation?.getStatus().structure.layerCount)).toBe(1);
  return openTask(page);
}

async function start(page: Page, previews = false) {
  const panel = page.locator('[data-general-image-task="true"]');
  const prompt = panel.getByRole('textbox', { name: COPY.prompt, exact: true });
  await expect(prompt).toBeEditable();
  await prompt.fill('Remove the left background and tint the remaining object green. Preserve partial transparency.');
  await panel.getByLabel(COPY.pairing, { exact: true }).fill(pairing);
  await panel.getByRole('button', { name: COPY.pair, exact: true }).click();
  await panel.getByRole('button', { name: COPY.useCurrentPhoto, exact: true }).click();
  if (previews) await panel.getByRole('checkbox', { name: COPY.previews, exact: false }).check();
  await expect(panel.getByRole('button', { name: COPY.start, exact: true })).toBeEnabled();
  await panel.getByRole('button', { name: COPY.start, exact: true }).click();
  return panel;
}

test('general task repairs a candidate and publishes exact transparent output with native Undo and Redo', async ({ page }, testInfo) => {
  const turns: GeneralImageModelRequest[] = [];
  const captures: GeneralImagePixels[] = [];
  let candidate: GeneralImagePixels | null = null;
  let checking = false;
  let critics = 0;
  await page.route(`${worker}/v1/**`, async route => {
    const path = new URL(route.request().url()).pathname;
    let response: unknown = { ok: true };
    if (path.endsWith('/status')) response = status;
    if (path.endsWith('/turn')) {
      const request = route.request().postDataJSON() as GeneralImageModelRequest;
      turns.push(request);
      response = request.role === 'critic'
        ? { kind: 'critique', verdict: !checking && ++critics === 1 ? 'revise' : 'accept', summary: 'Checked the transparent result.', issues: [] }
        : { kind: 'experiment', program: 'def edit(images, context):\n    return {"pixels": images["source"].copy(), "summary": "fixture", "measurements": {}}', explanation: 'Test a local method.' };
    }
    if (path.endsWith('/experiment')) {
      const request = route.request().postDataJSON() as GeneralImageExperimentRequest;
      const source = request.assets.find(asset => asset.role === 'source')!;
      captures.push(source);
      const pixels = Buffer.from(source.rgbaBase64, 'base64');
      if (!checking) for (let i = 0; i < pixels.length; i += 4) pixels.set((i / 4) % source.width < source.width / 2 ? [0, 0, 0, 0] : [40, 180, 80, 128], i);
      const output = { width: source.width, height: source.height, rgbaBase64: pixels.toString('base64') };
      if (!checking) candidate = output;
      response = { kind: 'candidate', pixels: output, report: { summary: 'Detached image candidate.', measurements: {} } };
    }
    await route.fulfill({ json: response, headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  await prepare(page);
  const initialPanel = page.locator('[data-general-image-task="true"]');
  await initialPanel.getByRole('button', { name: COPY.useCurrentPhoto, exact: true }).focus();
  await page.keyboard.press('Tab');
  const referenceInput = initialPanel.getByLabel(COPY.addReference, { exact: true });
  await expect(referenceInput).toBeFocused();
  expect(await referenceInput.evaluate(element => getComputedStyle(element.parentElement!).boxShadow)).not.toBe('none');
  await page.keyboard.press('Tab');
  await expect(initialPanel.getByLabel(COPY.addMask, { exact: true })).toBeFocused();
  const panel = await start(page, true);
  await expect(panel.getByRole('button', { name: COPY.keep, exact: true })).toBeEnabled();
  await expect(panel.getByRole('button', { pressed: true })).toHaveCount(1);
  await expect(panel.getByRole('status').filter({ hasText: `${COPY.phase}: ready` })).toBeVisible();
  expect(turns.map(turn => turn.role)).toEqual(['planner', 'critic', 'planner', 'critic']);
  expect(turns.every(turn => turn.previews.length > 0)).toBe(true);
  expect(turns.filter(turn => turn.role === 'critic').every(turn => turn.journal.length === 0 && turn.observations.length === 0)).toBe(true);
  expect(turns[2]?.previousProgram).toContain('def edit(images, context):');
  expect(await page.evaluate(() => window.gimpshopAutomation?.getStatus().history.undoCount)).toBe(0);
  await panel.getByRole('button', { name: COPY.keep, exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.gimpshopAutomation?.getStatus().history.undoCount)).toBe(1);
  checking = true;
  async function capture() {
    const count = captures.length;
    await panel.getByRole('button', { name: COPY.newTask, exact: true }).click();
    await start(page);
    await expect(panel.getByRole('button', { name: COPY.keepAfterReview, exact: true })).toBeEnabled();
    await expect(panel.getByText(COPY.notReviewed, { exact: false })).toBeVisible();
    expect(captures).toHaveLength(count + 1);
    return Buffer.from(captures.at(-1)!.rgbaBase64, 'base64');
  }
  const kept = await capture();
  const expected = Buffer.from(candidate!.rgbaBase64, 'base64');
  expect(Math.max(...kept.map((value, index) => Math.abs(value - expected[index]!)))).toBeLessThanOrEqual(1);
  await panel.getByRole('heading', { name: COPY.title, exact: true }).click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => page.evaluate(() => window.gimpshopAutomation?.getStatus().history.undoCount)).toBe(0);
  expect(await capture()).toEqual(Buffer.from(captures[0]!.rgbaBase64, 'base64'));
  await panel.getByRole('heading', { name: COPY.title, exact: true }).click();
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(() => page.evaluate(() => window.gimpshopAutomation?.getStatus().history.undoCount)).toBe(1);
  expect(await capture()).toEqual(kept);
  await panel.screenshot({ path: testInfo.outputPath('general-image-task.png') });
  await testInfo.attach('transparent-history-proof', { body: JSON.stringify({ turns: turns.length, critics, captures: captures.length, maxPixelError: 1, undoRedo: true }), contentType: 'application/json' });
});

test('Stop rejects a late computation without changing native history', async ({ page }) => {
  let finish!: () => void;
  let computing = false;
  let cancelled = false;
  let lateResponseSettled = false;
  await page.route(`${worker}/v1/**`, async route => {
    const path = new URL(route.request().url()).pathname;
    let response: unknown = { ok: true };
    if (path.endsWith('/status')) response = status;
    if (path.endsWith('/turn')) response = { kind: 'experiment', program: 'def edit(images, context):\n    return {"pixels": images["source"].copy()}', explanation: 'Test a local method.' };
    if (path.endsWith('/experiment')) {
      computing = true;
      await new Promise<void>(resolve => { finish = resolve; });
      const input = route.request().postDataJSON() as GeneralImageExperimentRequest;
      const { width, height, rgbaBase64 } = input.assets[0]!;
      response = { kind: 'candidate', pixels: { width, height, rgbaBase64 }, report: { summary: 'Late result.', measurements: {} } };
    }
    if (path.endsWith('/cancel')) cancelled = true;
    await route.fulfill({ json: response }).catch(() => undefined);
    if (path.endsWith('/experiment')) lateResponseSettled = true;
  });
  await prepare(page);
  const panel = await start(page);
  await expect.poll(() => computing).toBe(true);
  await panel.getByRole('button', { name: COPY.stop, exact: true }).click();
  await expect.poll(() => cancelled).toBe(true);
  finish();
  await expect.poll(() => lateResponseSettled).toBe(true);
  await expect(panel.getByText(`${COPY.phase}: stopped`, { exact: true })).toBeVisible();
  await expect(panel.getByRole('button', { name: COPY.newTask, exact: true })).toBeVisible();
  await expect(panel.getByRole('button', { name: COPY.keep, exact: true })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: COPY.keepAfterReview, exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => window.gimpshopAutomation?.getStatus().history.undoCount)).toBe(0);
});

test('investigation shares admitted findings and exact close-ups while keeping the critic independent', async ({ page }) => {
  const turns: GeneralImageModelRequest[] = [];
  let planners = 0;
  let critics = 0;
  let experiments = 0;
  await page.route(`${worker}/v1/**`, async route => {
    const path = new URL(route.request().url()).pathname;
    let response: unknown = { ok: true };
    let code = 200;
    if (path.endsWith('/status')) response = status;
    if (path.endsWith('/turn')) {
      const request = route.request().postDataJSON() as GeneralImageModelRequest;
      turns.push(request);
      if (request.role === 'planner') {
        const step = planners++;
        response = step === 1
          ? { kind: 'inspect', views: [{ assetId: request.assets.find(asset => asset.role === 'source')!.id, rect: { x: 3, y: 2, width: 4, height: 5 } }] }
          : { kind: 'experiment', program: 'def edit(images, context):\n    return {"kind": "observation", "summary": "author-only-local-report", "measurements": {"target x": 3}}', explanation: 'Investigate the marked target.' };
      } else {
        const step = critics++;
        if (step === 0) response = { kind: 'inspect', views: [{ assetId: request.previews.find(preview => preview.role === 'candidate')!.assetId, rect: { x: 2, y: 1, width: 3, height: 4 } }] };
        else if (step === 1) { code = 422; response = { code: 'model-turn-refused', reason: 'output-incomplete' }; }
        else response = { kind: 'critique', verdict: 'accept', summary: 'The close-up satisfies the request.', issues: [] };
      }
    }
    if (path.endsWith('/experiment')) {
      const request = route.request().postDataJSON() as GeneralImageExperimentRequest;
      const source = request.assets.find(asset => asset.role === 'source')!;
      response = experiments++ === 0
        ? { kind: 'observation', report: { summary: 'author-only-local-report', measurements: { 'target x': 3 } } }
        : { kind: 'candidate', pixels: { width: source.width, height: source.height, rgbaBase64: source.rgbaBase64 }, report: { summary: 'author-only-candidate-report', measurements: { confidence: 1 } } };
    }
    await route.fulfill({ status: code, json: response });
  });
  await prepare(page);
  const panel = await start(page, true);
  await expect(panel.getByRole('button', { name: COPY.keep, exact: true })).toBeEnabled();
  expect(experiments).toBe(2);
  expect(turns.map(turn => turn.role)).toEqual(['planner', 'planner', 'planner', 'critic', 'critic', 'critic']);
  expect(turns[1]!.observations.some(observation => 'report' in observation && observation.report?.summary === 'author-only-local-report')).toBe(true);
  const crop = turns[2]!.previews.find(preview => preview.crop !== undefined)!;
  expect(crop.crop).toEqual({ x: 3, y: 2, width: 4, height: 5, sourceWidth: 32, sourceHeight: 24 });
  const pixels = PNG.sync.read(Buffer.from(crop.dataUrl.slice('data:image/png;base64,'.length), 'base64'));
  expect([pixels.width, pixels.height]).toEqual([4, 5]);
  for (let offset = 0; offset < pixels.data.length; offset += 4) expect(Array.from(pixels.data.subarray(offset, offset + 4))).toEqual([160, 80, 40, 255]);
  for (const turn of turns.filter(turn => turn.role === 'critic')) {
    expect(turn.previousProgram).toBeNull();
    expect(turn.journal).toEqual([]);
    expect(turn.observations).toEqual([]);
    expect(JSON.stringify(turn)).not.toContain('author-only');
  }
  expect(turns[4]!.previews.some(preview => preview.role === 'candidate' && preview.crop?.width === 3)).toBe(true);
  expect(turns[5]!.previews).toEqual(turns[4]!.previews);
  await expect(panel.getByText(COPY.localFindings, { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.gimpshopAutomation?.getStatus().history.undoCount)).toBe(0);
});

test('withheld visual evidence requires explicit human review before native publication', async ({ page }, testInfo) => {
  const turns: GeneralImageModelRequest[] = [];
  await page.route(`${worker}/v1/**`, async route => {
    const path = new URL(route.request().url()).pathname;
    let response: unknown = { ok: true };
    if (path.endsWith('/status')) response = status;
    if (path.endsWith('/turn')) {
      turns.push(route.request().postDataJSON() as GeneralImageModelRequest);
      response = { kind: 'experiment', program: 'def edit(images, context):\n    return {"pixels": images["source"].copy()}', explanation: 'Make a detached candidate.' };
    }
    if (path.endsWith('/experiment')) {
      const request = route.request().postDataJSON() as GeneralImageExperimentRequest;
      const source = request.assets.find(asset => asset.role === 'source')!;
      response = { kind: 'candidate', pixels: { width: source.width, height: source.height, rgbaBase64: source.rgbaBase64 }, report: { summary: 'Local program finding remains on device.', measurements: { tested: 1 } } };
    }
    await route.fulfill({ json: response });
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await prepare(page, 1024);
  const panel = await start(page);
  await expect(panel.getByText(COPY.notReviewed, { exact: false })).toBeVisible();
  await expect(panel.getByRole('button', { name: COPY.keep, exact: true })).toHaveCount(0);
  await panel.getByRole('button', { name: REVIEW_COPY.open, exact: true }).click();
  const inspection = page.getByRole('dialog', { name: REVIEW_COPY.title, exact: true });
  await expect(inspection).toBeVisible();
  const nativeImage = inspection.getByRole('img', { name: REVIEW_COPY.candidate, exact: true });
  await expect.poll(() => nativeImage.evaluate(image => ({ width: (image as HTMLImageElement).naturalWidth, shown: image.getBoundingClientRect().width }))).toEqual({ width: 1024, shown: 1024 });
  await inspection.screenshot({ path: testInfo.outputPath('native-review-desktop.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(inspection.getByRole('button', { name: REVIEW_COPY.close, exact: true })).toBeInViewport();
  await inspection.screenshot({ path: testInfo.outputPath('native-review-narrow.png') });
  await page.setViewportSize({ width: 1280, height: 800 });
  await inspection.getByRole('button', { name: REVIEW_COPY.close, exact: true }).click();
  const keep = panel.getByRole('button', { name: COPY.keepAfterReview, exact: true });
  await expect(keep).toBeEnabled();
  expect(turns.map(turn => turn.role)).toEqual(['planner']);
  expect(turns[0]!.previews).toEqual([]);
  expect(turns[0]!.observations).toEqual([]);
  expect(await page.evaluate(() => window.gimpshopAutomation?.getStatus().history.undoCount)).toBe(0);
  await keep.click();
  await expect.poll(() => page.evaluate(() => window.gimpshopAutomation?.getStatus().history.undoCount)).toBe(1);
  await panel.getByRole('button', { name: COPY.close, exact: true }).click();
  await expect(page.getByRole('button', { name: COPY.launch, exact: true })).toBeFocused();
});
