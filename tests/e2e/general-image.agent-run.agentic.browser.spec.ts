import { ENGINE_CONNECTION_COPY } from '@/ui/automation/agentRun/generalImage/generalImageConnectionCopy';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { LOCAL_IMAGE_REVIEW_COPY as REVIEW_COPY } from '@/ui/automation/agentRun/generalImage/localImageReviewCopy';
import { GENERAL_IMAGE_PROGRESS_COPY as PROGRESS_COPY, GENERAL_IMAGE_SETUP_COPY as SETUP_COPY } from '@/ui/automation/agentRun/generalImage/generalImageSetupCopy';
import { GENERAL_IMAGE_COMPARE_COPY as COMPARE_COPY } from '@/ui/automation/agentRun/generalImage/generalImageCompareCopy';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as CANVAS_RESULT_COPY, GENERAL_IMAGE_TRY_AGAIN_REASONS } from '@/ui/automation/agentRun/generalImage/generalImageCanvasResultCopy';
import { GENERAL_IMAGE_COPY as COPY, GENERAL_IMAGE_STATUS_COPY } from '@/ui/automation/agentRun/generalImage/generalImageCopy';
import { GENERAL_IMAGE_LEDGER_COPY as LEDGER_COPY } from '@/ui/automation/agentRun/generalImage/generalImageLedgerCopy';
import { GENERAL_IMAGE_ACTION_COPY as ACTION_COPY } from '@/ui/automation/agentRun/generalImage/generalImageActionCopy';
import { GENERAL_IMAGE_METHODS_COPY as METHODS_COPY } from '@/ui/automation/agentRun/generalImage/generalImageMethodsCopy';
import { GENERAL_IMAGE_INSPECTOR_COPY as INSPECTOR_COPY } from '@/ui/automation/agentRun/generalImage/generalImageInspectorCopy';
import { GENERAL_IMAGE_RECOVERY_COPY as RECOVERY_COPY } from '@/ui/automation/agentRun/generalImage/generalImageRecoveryCopy';
import { isRecord } from '@/lib/guards';
import { GENERAL_IMAGE_DELIVERY_GATE_SCHEMA } from '@/lib/automation/generalImage/deliveryGateTypes';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import type { GeneralImageExperimentRequest, GeneralImageModelRequest, GeneralImagePixels } from '@/lib/automation/generalImage/types';

const worker = 'http://127.0.0.1:48732';
const pairing = `${worker}/#${'a'.repeat(64)}`;
const routingPolicy = { policyId: 'd'.repeat(64), plannerProvider: 'openai' as const, plannerAdapterRevision: 'openai-responses-v1' as const, routine: { model: 'fixture-routine', maxCostMicrosPerCall: 21_000 }, repair: { model: 'fixture-repair', maxCostMicrosPerCall: 210_000 }, critic: { model: 'fixture-critic', maxCostMicrosPerCall: 21_000 }, 'expert-critic': { model: 'fixture-expert-critic', maxCostMicrosPerCall: 210_000 }, maxRepairCallsPerTask: 8, maxConcurrentModelCalls: 4, maxInputTokens: 64_000, maxOutputTokens: 8192 };
// Every status ask carries the capacity feature and the client refuses a worker that does not answer it ready
// (scripts/generalImageWorker/service.ts adds the same object). The fixture offers no optional feature, so the
// client walks its status ladder down to the base ask, which still requires this capability.
const status = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'browser-fixture', runtime: 'ready', provider: 'openai', model: routingPolicy.routine.model, modelRouting: routingPolicy, providerReady: true, imageService: null, modelCallCapacity: { version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: true } };
// Pairing also reads the identity-check status and fails closed on anything it cannot parse. This is what a current
// worker without SAM answers (scripts/generalImageWorker/deliveryGate.ts), so no task here runs a delivery gate.
const deliveryGateWithoutSegmentation = { version: GENERAL_IMAGE_DELIVERY_GATE_SCHEMA, ready: false, segmentation: null, gateVersion: 1 };

function withModelReceipt(request: GeneralImageModelRequest, response: unknown): unknown {
  const route = request.routing.route;
  const receipt = { taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: routingPolicy.policyId, route, model: routingPolicy[route].model, reservedMicros: routingPolicy[route].maxCostMicrosPerCall, usage: null };
  return isRecord(response) && response.code === 'model-turn-refused' ? { ...response, receipt } : { proposal: response, receipt };
}

/**
 * ASK6: before a first request Ask's engine line shows only with its More Options open. With no kept connection and no
 * offered link that line is a status sentence with **Enter Address**, which opens the panel with the address field
 * showing and focused; the request box is open because nothing came from Ask's own box.
 */
async function openTask(page: Page) {
  await page.locator('[data-agent-run-topbar-shortcut]').click();
  const host = page.locator('[data-creative-partner-host="true"]');
  await expect(host.locator('[data-ask-composer="true"]')).toBeVisible();
  await host.getByText(ASK_COPY.moreOptions, { exact: true }).click();
  await expect(host.locator('[data-engine-connection="absent"]')).toContainText(ENGINE_CONNECTION_COPY.absent);
  await host.getByRole('button', { name: SETUP_COPY.enterAddress, exact: true }).click();
  await expect(page.getByLabel(SETUP_COPY.pairingAddress, { exact: true })).toBeFocused();
  await expect(page.getByRole('textbox', { name: SETUP_COPY.goal, exact: true })).toBeVisible();
  return page.locator('[data-general-image-task="true"]');
}

async function prepare(page: Page, width = 32, height = 24) {
  // The specs read the task's full record, which the panel keeps behind its remembered Details disclosure.
  await page.addInitScript(() => { window.localStorage.clear(); window.sessionStorage.setItem('gimpshop.generalImage.detailsOpen', 'open'); });
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => window.gimpshopAutomation?.readiness.state)).toBe('ready');
  const png = new PNG({ width, height });
  for (let i = 0; i < png.data.length; i += 4) png.data.set([160, 80, 40, 255], i);
  await page.locator('input[type="file"][accept^=".gimpshoproj"][accept*="image/png"]').setInputFiles({ name: 'general-task-fixture.png', mimeType: 'image/png', buffer: PNG.sync.write(png) });
  await expect.poll(() => page.evaluate(() => window.gimpshopAutomation?.getStatus().structure.layerCount)).toBe(1);
  return openTask(page);
}

async function start(page: Page, previews = false, goal = 'Remove the left background and tint the remaining object green. Preserve partial transparency.') {
  const panel = page.locator('[data-general-image-task="true"]');
  const prompt = panel.getByRole('textbox', { name: SETUP_COPY.goal, exact: true });
  await expect(prompt).toBeEditable();
  await prompt.fill(goal);
  await panel.getByLabel(SETUP_COPY.pairingAddress, { exact: true }).fill(pairing);
  await panel.getByRole('button', { name: SETUP_COPY.checkWorker, exact: true }).click();
  await panel.getByRole('button', { name: SETUP_COPY.useCurrentPhoto, exact: true }).click();
  if (previews) await panel.getByRole('checkbox', { name: SETUP_COPY.previews, exact: false }).check();
  await expect(panel.getByRole('button', { name: COPY.start, exact: true })).toBeEnabled();
  await panel.getByRole('button', { name: COPY.start, exact: true }).click();
  return panel;
}

async function selectTaskPace(panel: Locator, pace: 'until-accepted' | 'until-complete' | 'each-candidate') {
  const selector = panel.getByRole('combobox', { name: PROGRESS_COPY.pace, exact: true });
  if (!await selector.isVisible()) {
    // ASK6: before Start the pace sits in the closed Limits row; once started, in the usage disclosure inside Details.
    const limits = panel.locator('details[data-general-image-limits="true"]');
    if (await limits.count() === 1) await limits.locator(':scope > summary').click();
    else await panel.getByText(PROGRESS_COPY.details, { exact: true }).click();
  }
  await expect(selector).toBeVisible();
  await selector.selectOption(pace);
}

async function selectComparisonMode(comparison: Locator, label: string) {
  const selector = comparison.getByRole('combobox', { name: COMPARE_COPY.mode, exact: true });
  await selector.click();
  await comparison.page().getByRole('option', { name: label, exact: true }).click();
}

function changedFixturePixels(source: GeneralImagePixels): GeneralImagePixels {
  const bytes = Buffer.from(source.rgbaBase64, 'base64');
  bytes.set([40, 180, 80, 255], 0);
  return { width: source.width, height: source.height, rgbaBase64: bytes.toString('base64') };
}

async function nativeStatus(page: Page) {
  return page.evaluate(() => {
    const current = window.gimpshopAutomation!.getStatus();
    return { layers: current.structure.layerCount, visible: current.structure.visibleLayerCount,
      hidden: current.structure.hiddenLayerCount, undo: current.history.undoCount, redo: current.history.redoCount };
  });
}

function phaseStatus(panel: Locator, phase: keyof typeof GENERAL_IMAGE_STATUS_COPY) {
  return panel.and(panel.page().locator(`[data-general-image-phase="${phase}"]`)).filter({ hasText: GENERAL_IMAGE_STATUS_COPY[phase] });
}

/**
 * UX10 B2: starting over asks first only when it would lose something (a passing result not yet kept, or a queued
 * direction). After a Keep there is nothing to lose, so New Request opens the setup at once, no confirmation, with the
 * request's words still in the box. The editable box is the signal that the setup is back before a capture.
 */
async function startNewRequestAfterKeep(page: Page, panel: Locator, goal: string) {
  if (!await panel.isVisible()) await page.getByRole('button', { name: COPY.engineOptions, exact: true }).click();
  await panel.getByRole('button', { name: COPY.newTask, exact: true }).click();
  const prompt = panel.getByRole('textbox', { name: SETUP_COPY.goal, exact: true });
  await expect(prompt).toBeEditable();
  await expect(prompt).toHaveValue(goal);
  await expect(page.getByRole('dialog', { name: COPY.newAssignmentTitle, exact: true })).toHaveCount(0);
}

async function captureNativePixels(page: Page, expected: Buffer, tolerance = 0): Promise<Buffer> {
  const panel = page.locator('[data-general-image-task="true"]');
  const capture = panel.getByRole('button', { name: SETUP_COPY.useCurrentPhoto, exact: true });
  if (!await capture.isVisible()) {
    const showSetup = panel.getByRole('button', { name: SETUP_COPY.showSetup, exact: true });
    if (await showSetup.isVisible()) await showSetup.click();
  }
  const before = await nativeStatus(page);
  await capture.click();
  await expect(capture).toBeEnabled();
  let observed: Buffer = Buffer.alloc(0);
  await expect.poll(async () => {
    const url = await panel.locator('img').first().getAttribute('src').catch(() => null);
    if (!url?.startsWith('data:image/png;base64,')) return 256;
    observed = PNG.sync.read(Buffer.from(url.slice('data:image/png;base64,'.length), 'base64')).data;
    return observed.length === expected.length ? Math.max(...observed.map((value, index) => Math.abs(value - expected[index]!))) : 256;
  }).toBeLessThanOrEqual(tolerance);
  expect(await nativeStatus(page)).toEqual(before);
  return observed;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(next => { resolve = next; });
  return { promise, resolve };
}

async function settleNaturally(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    // Hidden retained controls do not affect this view and can have a paused animation timeline.
    const finite = document.getAnimations().filter(animation => {
      const effect = animation.effect;
      const target = effect instanceof KeyframeEffect ? effect.target : null;
      return animation.playState === 'running' && effect?.getTiming().iterations !== Infinity
        && Number.isFinite(effect?.getComputedTiming().endTime)
        && (!(target instanceof Element) || target.getClientRects().length > 0);
    });
    await Promise.all(finite.map(animation => animation.finished.catch(() => undefined)));
  });
}

async function captureSettledTaskViews(page: Page, panel: Locator, outputPath: (name: string) => string, state: string) {
  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }, { width: 720, height: 400 }]) {
    await page.setViewportSize(viewport);
    if (state === 'all-requirements-ready') await expectReadyActionBarFullyUsable(page, panel);
    // The screenshot settles visible transitions without waiting on a retained hidden animation.
    await panel.screenshot({ path: outputPath(`${state}-${String(viewport.width)}x${String(viewport.height)}.png`), animations: 'disabled' });
  }
  await page.setViewportSize({ width: 1280, height: 800 });
}

async function expectReadyActionBarFullyUsable(page: Page, panel: Locator) {
  const viewport = page.viewportSize();
  expect(viewport).not.toBeNull();
  if (!viewport) return;
  // The media-query callback moves the result controls between the photo and panel after resize.
  const onPhoto = viewport.width >= 1024;
  await expect(page.locator('[data-general-image-canvas-result-bar]')).toHaveCount(onPhoto ? 1 : 0);
  const row = onPhoto ? page.locator('[data-general-image-canvas-result-bar]') : panel.locator('[data-general-image-action-bar]');
  await expect(async () => {
    for (const control of [
      row.getByRole('button', { name: COPY.keep, exact: true }),
      row.getByRole('button', { name: CANVAS_RESULT_COPY.discard, exact: true }),
    ]) {
      await expect(control).toBeVisible();
      const box = await control.boundingBox();
      expect(box, 'ready action control needs a measurable box').not.toBeNull();
      if (box) {
        const minimum = await control.evaluate(element => element.closest('[data-general-image-canvas-result-bar]') ? 32 : 44);
        expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(minimum);
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
        expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
        expect(await control.evaluate(element => {
          const bounds = element.getBoundingClientRect();
          const hit = document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2);
          return hit === element || element.contains(hit);
        })).toBe(true);
      }
    }
  }).toPass({ timeout: 15_000 });
  if (viewport.width === 720 && viewport.height === 400) {
    const body = panel.locator('[data-general-image-body="true"]');
    const bodyBox = await body.boundingBox();
    expect(bodyBox?.height).toBeGreaterThanOrEqual(160);
  }
}

async function expectCaptionOrder(panel: Locator, reviewDetails: Locator, candidates: Locator) {
  // ASK6: with the result layer over the photo the panel repeats neither the stage nor its compare view, and once
  // activity ends the one status line renders nothing. The Attempts strip precedes Details, where the outcome comes
  // before the review basis.
  await expect(panel.locator('section[data-general-image-stage]')).toHaveCount(0);
  await expect(panel.getByRole('region', { name: COMPARE_COPY.group, exact: true })).toHaveCount(0);
  await expect(panel.getByRole('region', { name: PROGRESS_COPY.progress, exact: true })).toHaveCount(0);
  const outcome = panel.locator('details[data-general-image-details="true"]').getByRole('region', { name: COPY.outcome, exact: true });
  const ordered = [candidates, outcome, reviewDetails];
  for (const [earlier, later] of ordered.slice(0, -1).map((item, index) => [item, ordered[index + 1]!] as const)) {
    const laterHandle = await later.elementHandle();
    expect(laterHandle, 'caption landmark needs a DOM element').not.toBeNull();
    if (laterHandle) {
      expect(await earlier.evaluate((element, next) => Boolean(element.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING), laterHandle)).toBe(true);
    }
  }
}

async function expectReachableCostControl(page: Page, panel: Locator, cost: Locator, description: RegExp) {
  for (const viewport of [{ width: 390, height: 844 }, { width: 720, height: 400 }]) {
    await page.setViewportSize(viewport);
    const descriptionId = await cost.getAttribute('aria-describedby');
    expect(descriptionId, 'cost field needs a stable description target').toBeTruthy();
    const explanation = panel.locator(`[id="${descriptionId ?? ''}"]`);
    await cost.locator('xpath=..').scrollIntoViewIfNeeded();
    await explanation.scrollIntoViewIfNeeded();
    await expect(cost).toBeVisible();
    await expect(cost).toHaveAccessibleDescription(description);
    await expect(explanation).toBeVisible();
    const [bodyBox, costBox, explanationBox] = await Promise.all([
      panel.locator('[data-general-image-body="true"]').boundingBox(), cost.boundingBox(), explanation.boundingBox(),
    ]);
    expect(bodyBox, 'task body needs a measurable viewport').not.toBeNull();
    expect(costBox, 'cost field needs a measurable box').not.toBeNull();
    expect(explanationBox, 'cost explanation needs a measurable box').not.toBeNull();
    if (bodyBox && costBox && explanationBox) {
      for (const box of [costBox, explanationBox]) {
        expect(box.x).toBeGreaterThanOrEqual(bodyBox.x);
        expect(box.x + box.width).toBeLessThanOrEqual(bodyBox.x + bodyBox.width);
        expect(box.y).toBeGreaterThanOrEqual(bodyBox.y);
        expect(box.y + box.height).toBeLessThanOrEqual(bodyBox.y + bodyBox.height);
      }
    }
  }
}

async function expectHeldActionBarFullyUsable(page: Page, panel: Locator, actionBar: Locator, resumeLabel: string = COPY.resumeWithDirection) {
  const viewport = page.viewportSize();
  expect(viewport).not.toBeNull();
  if (!viewport) return;
  const essentials = [
    actionBar,
    actionBar.getByRole('textbox'),
    actionBar.getByRole('button', { name: resumeLabel, exact: true }),
    actionBar.getByRole('button', { name: COPY.withdraw, exact: true }),
    actionBar.getByRole('button', { name: COPY.stop, exact: true }),
  ];
  await expect(async () => {
    for (const control of essentials) {
      await expect(control).toBeVisible();
      const box = await control.boundingBox();
      expect(box, 'held action controls need a measurable box').not.toBeNull();
      if (box) {
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
        expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
        expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
      }
    }
  }).toPass({ timeout: 5_000 });
  const input = actionBar.getByRole('textbox');
  await input.focus();
  await expect(input).toBeFocused();
  expect(await input.evaluate(element => {
    const box = element.getBoundingClientRect();
    const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return top === element || element.contains(top);
  })).toBe(true);
  if (viewport.width === 390) {
    const box = await input.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(120);
  }
  if (viewport.width === 720 && viewport.height === 400) {
    const header = panel.locator(':scope > header');
    const body = panel.locator('[data-general-image-body="true"]');
    const [headerBox, bodyBox, actionBox] = await Promise.all([header.boundingBox(), body.boundingBox(), actionBar.boundingBox()]);
    expect(headerBox).not.toBeNull();
    expect(bodyBox).not.toBeNull();
    expect(actionBox).not.toBeNull();
    if (headerBox && bodyBox && actionBox) {
      expect(bodyBox.height).toBeGreaterThanOrEqual(160);
      expect(headerBox.y + headerBox.height).toBeLessThanOrEqual(bodyBox.y + 1);
      expect(bodyBox.y + bodyBox.height).toBeLessThanOrEqual(actionBox.y + 1);
    }
  }
}

async function expectQuestionActionBarFullyUsable(page: Page, panel: Locator, actionBar: Locator) {
  const viewport = page.viewportSize();
  expect(viewport).not.toBeNull();
  if (!viewport) return;
  for (const control of [
    actionBar.getByRole('textbox', { name: COPY.answer, exact: true }),
    actionBar.getByRole('button', { name: COPY.answer, exact: true }),
    actionBar.getByRole('button', { name: COPY.stop, exact: true }),
  ]) {
    await expect(control).toBeVisible();
    const box = await control.boundingBox();
    expect(box, 'clarification controls need a measurable box').not.toBeNull();
    if (box) {
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
      expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    }
  }
  if (viewport.width === 720 && viewport.height === 400) {
    const body = panel.locator('[data-general-image-body="true"]');
    const bodyBox = await body.boundingBox();
    expect(bodyBox?.height).toBeGreaterThanOrEqual(160);
  }
}

test('general task repairs a candidate and publishes exact transparent output with native Undo and Redo', async ({ page }, testInfo) => {
  const turns: GeneralImageModelRequest[] = [];
  const captures: GeneralImagePixels[] = [];
  let candidate: GeneralImagePixels | null = null;
  let checking = false;
  let critics = 0;
  let candidateAttempts = 0;
  await page.route(`${worker}/v1/**`, async route => {
    const path = new URL(route.request().url()).pathname;
    let response: unknown = { ok: true };
    if (path === '/v1/status') response = status;
    if (path === '/v1/delivery-gate/status') response = deliveryGateWithoutSegmentation;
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
      candidateAttempts += 1;
      if (!checking && candidateAttempts === 1) pixels.set([180, 80, 40, 255], 0);
      if (!checking && candidateAttempts > 1) for (let i = 0; i < pixels.length; i += 4) pixels.set((i / 4) % source.width < source.width / 2 ? [0, 0, 0, 0] : [40, 180, 80, 128], i);
      const output = { width: source.width, height: source.height, rgbaBase64: pixels.toString('base64') };
      if (!checking && candidateAttempts > 1) candidate = output;
      response = { kind: 'candidate', pixels: output, report: { summary: 'Detached image candidate.', measurements: {} } };
    }
    if (path.endsWith('/turn')) response = withModelReceipt(route.request().postDataJSON() as GeneralImageModelRequest, response);
    await route.fulfill({ json: response, headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  await prepare(page);
  const initialPanel = page.locator('[data-general-image-task="true"]');
  // ASK6: Use Current Photo, Add Reference and Add Mask are one open attach row, and the setup's More Options is gone,
  // so the keyboard walk starts at Use Current Photo.
  await expect(initialPanel.locator('[data-general-image-more-setup="true"]')).toHaveCount(0);
  const attachRow = initialPanel.locator('[data-general-image-attach="true"]');
  await attachRow.getByRole('button', { name: SETUP_COPY.useCurrentPhoto, exact: true }).focus();
  await page.keyboard.press('Tab');
  const referenceInput = initialPanel.getByLabel(SETUP_COPY.addReference, { exact: true });
  await expect(referenceInput).toBeFocused();
  expect(await referenceInput.evaluate(element => getComputedStyle(element.parentElement!).boxShadow)).not.toBe('none');
  await page.keyboard.press('Tab');
  await expect(initialPanel.getByLabel(SETUP_COPY.addMask, { exact: true })).toBeFocused();
  const panel = await start(page, true);
  await expect(page.getByRole('button', { name: COPY.keep, exact: true })).toBeEnabled();
  await expect(panel.getByRole('region', { name: COPY.candidates, exact: true }).getByRole('button', { pressed: true })).toHaveCount(1);
  await expect(phaseStatus(panel, 'ready')).toBeVisible();
  expect(turns.map(turn => turn.role)).toEqual(['planner', 'critic', 'planner', 'critic']);
  // An ordinary task opens on routine planning (59325b276); only the revision after the critic's revise goes to repair.
  expect(turns.map(turn => turn.routing.route)).toEqual(['routine', 'critic', 'repair', 'critic']);
  expect(turns.map(turn => turn.routing.reason)).toEqual(['routine', 'critic', 'candidate-revision', 'critic']);
  // The setup form's default model allowance is $1.50.
  expect(turns.every(turn => turn.routingPolicyId === routingPolicy.policyId && turn.maxModelCostMicros === 1_500_000)).toBe(true);
  await panel.getByText(PROGRESS_COPY.details, { exact: true }).click();
  await panel.getByText(PROGRESS_COPY.modelReceipts, { exact: true }).click();
  await expect(panel.getByText(routingPolicy.repair.model, { exact: false }).last()).toBeVisible();
  await panel.getByText(PROGRESS_COPY.details, { exact: true }).click();
  expect(turns.every(turn => turn.previews.length > 0)).toBe(true);
  expect(turns.filter(turn => turn.role === 'critic').every(turn => turn.journal.length === 0 && turn.observations.length === 0)).toBe(true);
  expect(turns[2]?.previousProgram).toContain('def edit(images, context):');
  expect(await page.evaluate(() => window.gimpshopAutomation?.getStatus().history.undoCount)).toBe(0);
  await page.getByRole('button', { name: COPY.keep, exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.gimpshopAutomation?.getStatus().history.undoCount)).toBe(1);
  checking = true;
  async function capture(expected: Buffer, tolerance = 0) {
    await startNewRequestAfterKeep(page, panel, 'Remove the left background and tint the remaining object green. Preserve partial transparency.');
    return captureNativePixels(page, expected, tolerance);
  }
  const expected = Buffer.from(candidate!.rgbaBase64, 'base64');
  const kept = await capture(expected, 1);
  expect(Math.max(...kept.map((value, index) => Math.abs(value - expected[index]!)))).toBeLessThanOrEqual(1);
  await panel.getByRole('heading', { name: COPY.title, exact: true }).click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => page.evaluate(() => window.gimpshopAutomation?.getStatus().history.undoCount)).toBe(0);
  expect(await captureNativePixels(page, Buffer.from(captures[0]!.rgbaBase64, 'base64'))).toEqual(Buffer.from(captures[0]!.rgbaBase64, 'base64'));
  await panel.getByRole('heading', { name: COPY.title, exact: true }).click();
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(() => page.evaluate(() => window.gimpshopAutomation?.getStatus().history.undoCount)).toBe(1);
  expect(await captureNativePixels(page, kept)).toEqual(kept);
  await panel.screenshot({ path: testInfo.outputPath('general-image-task.png') });
  await testInfo.attach('transparent-history-proof', { body: JSON.stringify({ turns: turns.length, critics, captures: captures.length, maxPixelError: 1, undoRedo: true }), contentType: 'application/json' });
});

test('retained result survives Stop and Keep adds one undoable History step', async ({ page }) => {
  const critic = deferred<void>();
  let reviewing = false;
  let source: GeneralImagePixels | null = null;
  await page.route(`${worker}/v1/**`, async route => {
    const path = new URL(route.request().url()).pathname;
    let response: unknown = { ok: true };
    if (path === '/v1/status') response = status;
    if (path === '/v1/delivery-gate/status') response = deliveryGateWithoutSegmentation;
    if (path.endsWith('/turn')) {
      const request = route.request().postDataJSON() as GeneralImageModelRequest;
      if (request.role !== 'planner') { reviewing = true; await critic.promise; }
      response = withModelReceipt(request, request.role === 'planner'
        ? { kind: 'experiment', program: 'edit', explanation: 'Tint the photo.' }
        : { kind: 'critique', verdict: 'accept', summary: 'Checked.', issues: [] });
    }
    if (path.endsWith('/experiment')) {
      source = (route.request().postDataJSON() as GeneralImageExperimentRequest).assets[0]!;
      response = { kind: 'candidate', pixels: changedFixturePixels(source), report: { summary: 'Tinted.', measurements: {} } };
    }
    await route.fulfill({ json: response }).catch(() => undefined);
  });
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await prepare(page);
    const panel = await start(page, true, 'Tint the photo green.');
    await expect.poll(() => reviewing).toBe(true);
    const keep = page.getByRole('button', { name: COPY.keep, exact: true });
    await expect(keep).toBeEnabled();
    const before = await nativeStatus(page);
    await panel.getByRole('button', { name: COPY.stop, exact: true }).click();
    await expect(phaseStatus(panel, 'stopped')).toBeVisible();
    await expect(keep).toBeEnabled();
    await expect(page.locator('[data-general-image-canvas-result]')).toHaveCount(1);
    expect(await nativeStatus(page)).toEqual(before);
    critic.resolve();
    await keep.click();
    await expect.poll(async () => (await nativeStatus(page)).undo).toBe(before.undo + 1);
    await startNewRequestAfterKeep(page, panel, 'Tint the photo green.');
    await panel.getByRole('heading', { name: COPY.title, exact: true }).click();
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => nativeStatus(page)).toEqual({ ...before, redo: before.redo + 1 });
    expect(source).not.toBeNull();
    expect(await captureNativePixels(page, Buffer.from(source!.rgbaBase64, 'base64'))).toEqual(Buffer.from(source!.rgbaBase64, 'base64'));
  } finally { critic.resolve(); }
});

test('Stop rejects a late computation without changing native history', async ({ page }) => {
  let finish!: () => void;
  let computing = false;
  let cancelled = false;
  let lateResponseSettled = false;
  await page.route(`${worker}/v1/**`, async route => {
    const path = new URL(route.request().url()).pathname;
    let response: unknown = { ok: true };
    if (path === '/v1/status') response = status;
    if (path === '/v1/delivery-gate/status') response = deliveryGateWithoutSegmentation;
    if (path.endsWith('/turn')) response = { kind: 'experiment', program: 'def edit(images, context):\n    return {"pixels": images["source"].copy()}', explanation: 'Test a local method.' };
    if (path.endsWith('/experiment')) {
      computing = true;
      await new Promise<void>(resolve => { finish = resolve; });
      const input = route.request().postDataJSON() as GeneralImageExperimentRequest;
      const { width, height, rgbaBase64 } = input.assets[0]!;
      response = { kind: 'candidate', pixels: { width, height, rgbaBase64 }, report: { summary: 'Late result.', measurements: {} } };
    }
    if (path.endsWith('/cancel')) cancelled = true;
    if (path.endsWith('/turn')) response = withModelReceipt(route.request().postDataJSON() as GeneralImageModelRequest, response);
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
  await expect(phaseStatus(panel, 'stopped')).toBeVisible();
  // ASK6: once a request ends the one status line renders nothing (no step, no clock); usage and pace stay reachable
  // inside the panel's Details.
  await expect(panel.getByRole('region', { name: PROGRESS_COPY.progress, exact: true })).toHaveCount(0);
  await expect(panel.locator('details[data-general-image-details="true"]').getByText(PROGRESS_COPY.details, { exact: true })).toBeVisible();
  await expect(panel.locator('[data-general-image-now]')).toHaveCount(0);
  await expect(panel.getByLabel(PROGRESS_COPY.timeLeft, { exact: true })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: COPY.newTask, exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: COPY.keep, exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: COPY.keep, exact: true })).toHaveCount(0);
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
    if (path === '/v1/status') response = status;
    if (path === '/v1/delivery-gate/status') response = deliveryGateWithoutSegmentation;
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
        : { kind: 'candidate', pixels: changedFixturePixels(source), report: { summary: 'author-only-candidate-report', measurements: { confidence: 1 } } };
    }
    if (path.endsWith('/turn')) response = withModelReceipt(route.request().postDataJSON() as GeneralImageModelRequest, response);
    await route.fulfill({ status: code, json: response });
  });
  await prepare(page);
  const panel = await start(page, true);
  await expect(page.getByRole('button', { name: COPY.keep, exact: true })).toBeEnabled();
  expect(experiments).toBe(2);
  await expect.poll(() => turns.map(turn => turn.role)).toEqual(['planner', 'planner', 'planner', 'critic', 'critic', 'critic']);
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
  // Fresh critic turns stay overview-first (no unrequested auto-crops): this 32 x 24 candidate arrives at native size,
  // and the critic's explicit 3 x 4 focus close-up is attached once before remainingInspections drops to 0.
  expect(turns[3]!.previews.some(preview => preview.role === 'candidate' && preview.width === 32 && preview.height === 24 && preview.crop === undefined)).toBe(true);
  expect(turns[3]!.previews.every(preview => preview.crop === undefined)).toBe(true);
  expect(turns[4]!.previews.some(preview => preview.role === 'candidate' && preview.crop?.x === 2 && preview.crop.y === 1 && preview.crop.width === 3 && preview.crop.height === 4)).toBe(true);
  expect(turns[4]!.remainingInspections).toBe(0);
  expect(turns[5]!.previews).toEqual(turns[4]!.previews);
  await expect(panel.getByText(COPY.localFindings, { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.gimpshopAutomation?.getStatus().history.undoCount)).toBe(0);
});

test('repair feedback stays bounded through inspection and measurement while an accepted working frame remains exact', async ({ page }) => {
  const goal = 'Repair the marked color without changing protected pixels.';
  const remaining = 'Keep the transparent edge unchanged.';
  const issue = 'repair-issue-sentinel';
  const turns: GeneralImageModelRequest[] = [];
  const experiments: GeneralImageExperimentRequest[] = [];
  const candidateBytes: Buffer[] = [];
  let planners = 0;
  let critics = 0;
  await page.route(`${worker}/v1/**`, async route => {
    const path = new URL(route.request().url()).pathname;
    let response: unknown = { ok: true };
    if (path === '/v1/status') response = status;
    if (path === '/v1/delivery-gate/status') response = deliveryGateWithoutSegmentation;
    if (path.endsWith('/turn')) {
      const request = route.request().postDataJSON() as GeneralImageModelRequest;
      turns.push(request);
      if (request.role === 'planner') {
        const step = planners++;
        response = step === 0
          ? { kind: 'plan', requirements: [goal, remaining], summary: 'Keep the working color while checking the transparent edge.' }
          : step === 3 || step === 4
          ? { kind: 'inspect', views: [{ assetId: 'source', rect: { x: step, y: 1, width: 3, height: 3 } }] }
          : { kind: 'experiment', program: `def edit(images, context):\n    return {"pixels": images["source"].copy()}\n# browser-proof-${String(step)}`, explanation: step === 5 ? 'Measure the uncertain color before a new candidate.' : 'Return a bounded candidate.', requirementIds: [step === 1 ? 'req-1' : 'req-2'] };
      } else {
        const step = critics++;
        response = step === 0
          ? { kind: 'critique', verdict: 'accept', summary: 'The first frame is an accepted working result.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: ['req-2'] }
          : step === 1
            ? { kind: 'critique', verdict: 'revise', summary: 'Revise only the boundary.', issues: [issue], metRequirementIds: ['req-1'], unmetRequirementIds: ['req-2'] }
            : { kind: 'critique', verdict: 'accept', summary: 'The measured replacement is accepted.', issues: [], metRequirementIds: ['req-1', 'req-2'], unmetRequirementIds: [] };
      }
    }
    if (path.endsWith('/experiment')) {
      const request = route.request().postDataJSON() as GeneralImageExperimentRequest;
      experiments.push(request);
      const source = request.assets.find(asset => asset.role === 'source')!;
      const bytes = Buffer.from(source.rgbaBase64, 'base64');
      if (experiments.length === 1) bytes.set([40, 180, 80, 255], 0);
      else if (experiments.length === 2) bytes.set([80, 100, 200, 255], 4);
      else if (experiments.length === 4) bytes.set([120, 160, 60, 255], 8);
      if (experiments.length === 3) response = { kind: 'observation', report: { summary: 'Measured the boundary locally.', measurements: { boundary: 3 } } };
      else {
        candidateBytes.push(Buffer.from(bytes));
        response = { kind: 'candidate', pixels: { width: source.width, height: source.height, rgbaBase64: bytes.toString('base64') }, report: { summary: 'Route-controlled candidate.', measurements: { changed: 1 } } };
      }
    }
    if (path.endsWith('/turn')) response = withModelReceipt(route.request().postDataJSON() as GeneralImageModelRequest, response);
    await route.fulfill({ json: response });
  });
  await prepare(page);
  const panel = await start(page, true, goal);
  await expect(panel.getByRole('button', { name: ACTION_COPY.keepGoing, exact: true })).toBeEnabled();
  await panel.getByRole('button', { name: ACTION_COPY.keepGoing, exact: true }).click();
  await expect(phaseStatus(panel, 'ready')).toBeVisible();
  expect(planners).toBe(7);
  expect(critics).toBe(3);
  expect(experiments).toHaveLength(4);
  const plannerTurns = turns.filter(turn => turn.role === 'planner');
  expect(new Set(plannerTurns.map(turn => turn.taskId)).size).toBe(1);
  const repairTurns = plannerTurns.slice(3);
  expect(repairTurns).toHaveLength(4);
  for (const request of repairTurns) {
    expect(request.feedback).toContain('Revise only the boundary.');
    expect(request.feedback).toContain(issue);
    expect(request.feedback).toContain(`req-2: ${remaining}`);
    expect(request.feedback.match(new RegExp(issue, 'g'))).toHaveLength(1);
    expect(request.feedback).toContain('“previous-candidate” is the accepted working result (candidate-1).');
    expect(request.feedback).toContain('Method differs from previousProgram.');
  }
  expect(repairTurns.slice(0, 3).map(turn => turn.remainingExperiments)).toEqual(Array(3).fill(GENERAL_IMAGE_LIMITS.maxExperiments - 2));
  expect(repairTurns[3]!.remainingExperiments).toBe(GENERAL_IMAGE_LIMITS.maxExperiments - 3);
  expect(repairTurns[1]!.previews.some(preview => preview.crop !== undefined)).toBe(true);
  expect(repairTurns[2]!.previews.some(preview => preview.crop !== undefined)).toBe(true);
  const working = candidateBytes[0]!;
  for (const request of experiments.slice(1)) {
    const reference = request.assets.find(asset => asset.id === 'previous-candidate')!;
    expect(Buffer.from(reference.rgbaBase64, 'base64')).toEqual(working);
  }
  for (const critic of turns.filter(turn => turn.role === 'critic')) {
    expect(critic.journal).toEqual([]);
    expect(critic.observations).toEqual([]);
    expect(JSON.stringify(critic)).not.toContain(issue);
  }
  expect(JSON.stringify(experiments)).not.toContain(issue);
  expect(await nativeStatus(page)).toEqual({ layers: 1, visible: 1, hidden: 0, undo: 0, redo: 0 });
});

test('withheld visual evidence requires explicit human review before native publication', async ({ page }, testInfo) => {
  const turns: GeneralImageModelRequest[] = [];
  await page.route(`${worker}/v1/**`, async route => {
    const path = new URL(route.request().url()).pathname;
    let response: unknown = { ok: true };
    if (path === '/v1/status') response = status;
    if (path === '/v1/delivery-gate/status') response = deliveryGateWithoutSegmentation;
    if (path.endsWith('/turn')) {
      turns.push(route.request().postDataJSON() as GeneralImageModelRequest);
      response = { kind: 'experiment', program: 'def edit(images, context):\n    return {"pixels": images["source"].copy()}', explanation: 'Make a detached candidate.' };
    }
    if (path.endsWith('/experiment')) {
      const request = route.request().postDataJSON() as GeneralImageExperimentRequest;
      const source = request.assets.find(asset => asset.role === 'source')!;
      response = { kind: 'candidate', pixels: changedFixturePixels(source), report: { summary: 'Local program finding remains on device.', measurements: { tested: 1 } } };
    }
    if (path.endsWith('/turn')) response = withModelReceipt(route.request().postDataJSON() as GeneralImageModelRequest, response);
    await route.fulfill({ json: response });
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await prepare(page, 1024);
  const panel = await start(page);
  await panel.getByText(COPY.reviewBasis, { exact: true }).click();
  await expect(panel.getByText(COPY.notReviewed, { exact: false })).toBeVisible();
  await expect(page.getByRole('button', { name: COPY.keep, exact: true })).toBeEnabled();
  await panel.getByRole('button', { name: REVIEW_COPY.open, exact: true }).click();
  const inspection = page.getByRole('dialog', { name: REVIEW_COPY.title, exact: true });
  await expect(inspection).toBeVisible();
  const comparison = inspection.getByRole('region', { name: COMPARE_COPY.group, exact: true });
  await expect(comparison.getByRole('combobox', { name: COMPARE_COPY.mode, exact: true })).toHaveText(COPY.compareSwipe);
  await settleNaturally(page);
  const swipe = inspection.getByRole('slider', { name: COMPARE_COPY.swipe, exact: true });
  const swipeFrame = inspection.getByTestId('comparison-frame');
  const sourceImage = swipeFrame.getByRole('img', { name: COMPARE_COPY.source, exact: true });
  const candidateImage = swipeFrame.locator('[data-comparison-clip="candidate"]').getByRole('img', { name: COMPARE_COPY.candidate, exact: true });
  const frameBox = await swipeFrame.boundingBox();
  expect(frameBox).not.toBeNull();
  expect(await sourceImage.boundingBox()).toEqual(frameBox);
  expect(await candidateImage.boundingBox()).toEqual(frameBox);
  const clip = swipeFrame.locator('[data-comparison-clip="candidate"]');
  const beforeClip = await clip.evaluate(element => getComputedStyle(element).clipPath);
  await swipe.focus();
  await page.keyboard.press('ArrowRight');
  await expect(swipe).toHaveAttribute('aria-valuetext', `51% ${COMPARE_COPY.candidateSide}`);
  await expect.poll(() => clip.evaluate(element => getComputedStyle(element).clipPath)).not.toBe(beforeClip);
  await selectComparisonMode(comparison, COPY.compareToggle);
  await inspection.getByRole('button', { name: COMPARE_COPY.showingCandidate, exact: true }).click();
  await expect(inspection.getByRole('button', { name: COMPARE_COPY.showingSource, exact: true })).toBeVisible();
  await selectComparisonMode(comparison, COPY.compareChanges);
  const changeFrame = inspection.getByTestId('comparison-frame');
  const changes = changeFrame.getByRole('img', { name: COMPARE_COPY.changes, exact: true });
  const changeCandidate = changeFrame.getByRole('img', { name: COMPARE_COPY.candidate, exact: true });
  await expect(changes).toBeVisible();
  expect(await changes.boundingBox()).toEqual(await changeCandidate.boundingBox());
  const nativeImage = inspection.getByRole('img', { name: COMPARE_COPY.candidate, exact: true });
  await expect.poll(() => nativeImage.evaluate(image => ({ width: (image as HTMLImageElement).naturalWidth, shown: image.getBoundingClientRect().width }))).toEqual({ width: 1024, shown: 1024 });
  await inspection.screenshot({ path: testInfo.outputPath('native-review-desktop.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(inspection.getByRole('button', { name: REVIEW_COPY.close, exact: true })).toBeInViewport();
  await inspection.screenshot({ path: testInfo.outputPath('native-review-narrow.png') });
  await page.setViewportSize({ width: 1280, height: 800 });
  await inspection.getByRole('button', { name: REVIEW_COPY.close, exact: true }).click();
  const keep = page.getByRole('button', { name: COPY.keep, exact: true });
  await expect(keep).toBeEnabled();
  expect(turns.map(turn => turn.role)).toEqual(['planner']);
  expect(turns[0]!.previews).toEqual([]);
  expect(turns[0]!.observations).toEqual([]);
  expect(await page.evaluate(() => window.gimpshopAutomation?.getStatus().history.undoCount)).toBe(0);
  await keep.click();
  await expect.poll(() => page.evaluate(() => window.gimpshopAutomation?.getStatus().history.undoCount)).toBe(1);
  const receipt = page.locator('[data-general-image-completion="kept"]');
  await expect(receipt).toBeVisible();
  await expect(panel).toBeHidden();
  await expect(page.locator('[data-ask-composer]')).toBeFocused();
  await receipt.getByRole('button', { name: COPY.refineKept, exact: true }).click();
  await expect(panel.locator('[data-general-image-kept]')).toBeVisible();
  await expect(panel.locator('[data-general-image-followups]')).toBeVisible();
});

test('compound assignment keeps overlay and transparency steps with current-source capture and two native Undo/Redo entries', async ({ page }, testInfo) => {
  const goal = 'Tint the left half green and make the upper-right quarter transparent.';
  const requirements = ['Tint the left half green.', 'Make the upper-right quarter transparent.'];
  const program = 'def edit(images, context):\n    return {"pixels": images["source"].copy()}';
  const turns: GeneralImageModelRequest[] = [];
  const sources: GeneralImagePixels[] = [];
  const candidates: GeneralImagePixels[] = [];
  const plannerCounts = new Map<string, number>();
  const taskIds: string[] = [];
  await page.route(`${worker}/v1/**`, async route => {
    const path = new URL(route.request().url()).pathname;
    let response: unknown = { ok: true };
    if (path === '/v1/status') response = status;
    if (path === '/v1/delivery-gate/status') response = deliveryGateWithoutSegmentation;
    if (path.endsWith('/turn')) {
      const request = route.request().postDataJSON() as GeneralImageModelRequest;
      turns.push(request);
      if (!taskIds.includes(request.taskId)) taskIds.push(request.taskId);
      if (request.role === 'planner') {
        const count = plannerCounts.get(request.taskId) ?? 0;
        plannerCounts.set(request.taskId, count + 1);
        response = request.step === 1 && count === 0
          ? { kind: 'plan', requirements, summary: 'Keep the color and transparency changes as separate reviewed steps.' }
          : { kind: 'experiment', program, explanation: 'Apply the next requirement.', requirementIds: [request.step === 1 ? 'req-1' : 'req-2'] };
      } else response = { kind: 'critique', verdict: 'accept', summary: 'Useful checked progress.', issues: [], metRequirementIds: request.step === 1 ? ['req-1'] : ['req-1', 'req-2'], unmetRequirementIds: request.step === 1 ? ['req-2'] : [] };
    }
    if (path.endsWith('/experiment')) {
      const request = route.request().postDataJSON() as GeneralImageExperimentRequest;
      const source = request.assets.find(asset => asset.role === 'source')!;
      const step = taskIds.indexOf(request.taskId) + 1;
      sources.push(source);
      const bytes = Buffer.from(source.rgbaBase64, 'base64');
      for (let offset = 0; offset < bytes.length; offset += 4) {
        const x = (offset / 4) % source.width;
        const y = Math.floor(offset / 4 / source.width);
        if (step === 1 && x < source.width / 2) bytes.set([40, 180, 80, 255], offset);
        if (step === 2 && x >= source.width / 2 && y < source.height / 2) bytes.set([0, 0, 0, 0], offset);
      }
      const candidate = { width: source.width, height: source.height, rgbaBase64: bytes.toString('base64') };
      candidates.push(candidate);
      response = { kind: 'candidate', pixels: candidate, report: { summary: 'Compound fixture candidate.', measurements: {} } };
    }
    if (path.endsWith('/turn')) response = withModelReceipt(route.request().postDataJSON() as GeneralImageModelRequest, response);
    await route.fulfill({ json: response });
  });
  await prepare(page);
  const panel = await start(page, true, goal);
  const ledger = panel.getByRole('region', { name: LEDGER_COPY.requirements, exact: true });
  const keptSteps = panel.getByRole('region', { name: LEDGER_COPY.keptSteps, exact: true });
  await expect(page.getByRole('button', { name: COPY.keep, exact: true })).toBeEnabled();
  expect(await nativeStatus(page)).toEqual({ layers: 1, visible: 1, hidden: 0, undo: 0, redo: 0 });
  await expect(ledger.getByText(requirements[0]!, { exact: true })).toBeVisible();
  await expect(ledger.getByText(requirements[1]!, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: COPY.keep, exact: true }).click();
  await expect.poll(() => nativeStatus(page)).toEqual({ layers: 2, visible: 2, hidden: 0, undo: 1, redo: 0 });
  if (!await panel.isVisible()) await page.getByRole('button', { name: COPY.engineOptions, exact: true }).click();
  await panel.locator('details[data-general-image-details] > summary').click();
  await expect(keptSteps.getByRole('listitem')).toHaveCount(1);
  await panel.getByRole('button', { name: COPY.continueRemaining, exact: true }).click();
  await expect(page.getByRole('button', { name: COPY.keep, exact: true })).toBeEnabled();
  expect(sources).toHaveLength(2);
  expect(taskIds).toHaveLength(2);
  const secondPlanner = turns.find(turn => turn.role === 'planner' && turn.step === 2)!;
  expect(secondPlanner.previousProgram).toBe(program);
  expect(secondPlanner.requirements).toEqual([{ id: 'req-1', text: requirements[0], status: 'kept', proof: { kind: 'visual' } }, { id: 'req-2', text: requirements[1], status: 'open', proof: { kind: 'visual' } }]);
  const nativeA = Buffer.from(sources[1]!.rgbaBase64, 'base64');
  const candidateA = Buffer.from(candidates[0]!.rgbaBase64, 'base64');
  expect(Math.max(...nativeA.map((value, index) => Math.abs(value - candidateA[index]!)))).toBeLessThanOrEqual(1);
  for (const critic of turns.filter(turn => turn.role === 'critic')) {
    expect(critic.goal).toBe(goal);
    expect(critic.requirements).toEqual(requirements.map((text, index) => ({ id: `req-${index + 1}`, text })));
    expect(critic.previousProgram).toBeNull();
    expect(critic.journal).toEqual([]);
    expect(critic.observations).toEqual([]);
    expect(Object.hasOwn(critic, 'sourceKey')).toBe(false);
    expect(Object.hasOwn(critic, 'steps')).toBe(false);
  }
  await page.getByRole('button', { name: COPY.keep, exact: true }).click();
  await expect.poll(() => nativeStatus(page)).toEqual({ layers: 3, visible: 1, hidden: 2, undo: 2, redo: 0 });
  if (!await panel.isVisible()) await page.getByRole('button', { name: COPY.engineOptions, exact: true }).click();
  await panel.locator('details[data-general-image-details] > summary').click();
  await expect(keptSteps.getByRole('listitem')).toHaveCount(2);
  await keptSteps.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('compound-assignment.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await keptSteps.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('compound-assignment-narrow.png') });
  await page.setViewportSize({ width: 1280, height: 800 });
  await startNewRequestAfterKeep(page, panel, goal);
  const nativeB = await captureNativePixels(page, Buffer.from(candidates[1]!.rgbaBase64, 'base64'), 1);
  const nativeS = Buffer.from(sources[0]!.rgbaBase64, 'base64');
  for (const [key, expectedStatus, pixels] of [
    ['ControlOrMeta+z', { layers: 2, visible: 2, hidden: 0, undo: 1, redo: 1 }, nativeA],
    ['ControlOrMeta+z', { layers: 1, visible: 1, hidden: 0, undo: 0, redo: 2 }, nativeS],
    ['ControlOrMeta+Shift+z', { layers: 2, visible: 2, hidden: 0, undo: 1, redo: 1 }, nativeA],
    ['ControlOrMeta+Shift+z', { layers: 3, visible: 1, hidden: 2, undo: 2, redo: 0 }, nativeB],
  ] as const) {
    await panel.getByRole('heading', { name: COPY.title, exact: true }).click();
    await page.keyboard.press(key);
    await expect.poll(() => nativeStatus(page)).toEqual(expectedStatus);
    expect(await captureNativePixels(page, pixels)).toEqual(pixels);
  }
  await testInfo.attach('compound-native-history-proof', { body: JSON.stringify({ taskIds, requirements, forms: ['overlay', 'replacement'], publications: 2, maxPixelError: 1, undoRedo: 2 }), contentType: 'application/json' });
});

test('all requirements completes one task from an incumbent reference and keeps one explicitly reviewed whole candidate', async ({ page }, testInfo) => {
  const goal = 'Tint the left half green and make the upper-right quarter transparent.';
  const requirements = ['Tint the left half green.', 'Make the upper-right quarter transparent.'];
  const program = 'def edit(images, context):\n    return {"pixels": images["source"].copy()}';
  const turns: GeneralImageModelRequest[] = [];
  const experiments: GeneralImageExperimentRequest[] = [];
  const candidateBytes: Buffer[] = [];
  const secondPlanner = deferred<void>();
  let planners = 0;
  let critics = 0;
  await page.route(`${worker}/v1/**`, async route => {
    const path = new URL(route.request().url()).pathname;
    let response: unknown = { ok: true };
    if (path === '/v1/status') response = status;
    if (path === '/v1/delivery-gate/status') response = deliveryGateWithoutSegmentation;
    if (path.endsWith('/turn')) {
      const request = route.request().postDataJSON() as GeneralImageModelRequest;
      turns.push(request);
      if (request.role === 'planner') {
        const current = planners++;
        if (current === 0) response = { kind: 'plan', requirements, summary: 'Check each requirement against one whole candidate.' };
        else if (current === 1) response = { kind: 'experiment', program, explanation: 'Tint the left half.', requirementIds: ['req-1'] };
        else { await secondPlanner.promise; response = { kind: 'experiment', program, explanation: 'Return one candidate that preserves the tint and adds transparency.', requirementIds: ['req-1', 'req-2'] }; }
      } else {
        critics += 1;
        response = critics === 1
          ? { kind: 'critique', verdict: 'accept', summary: 'The candidate only proves the tint.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: ['req-2'] }
          : { kind: 'critique', verdict: 'accept', summary: 'This whole candidate proves both requirements.', issues: [], metRequirementIds: ['req-1', 'req-2'], unmetRequirementIds: [] };
      }
    }
    if (path.endsWith('/experiment')) {
      const request = route.request().postDataJSON() as GeneralImageExperimentRequest;
      experiments.push(request);
      const source = request.assets.find(asset => asset.role === 'source')!;
      const bytes = Buffer.from(source.rgbaBase64, 'base64');
      for (let offset = 0; offset < bytes.length; offset += 4) {
        const x = (offset / 4) % source.width;
        const y = Math.floor(offset / 4 / source.width);
        if (x < source.width / 2) bytes.set([40, 180, 80, 255], offset);
        if (experiments.length === 2 && x >= source.width / 2 && y < source.height / 2) bytes.set([0, 0, 0, 0], offset);
      }
      candidateBytes.push(Buffer.from(bytes));
      response = { kind: 'candidate', pixels: { width: source.width, height: source.height, rgbaBase64: bytes.toString('base64') }, report: { summary: 'Whole candidate fixture.', measurements: {} } };
    }
    if (path.endsWith('/turn')) response = withModelReceipt(route.request().postDataJSON() as GeneralImageModelRequest, response);
    await route.fulfill({ json: response });
  });
  await prepare(page);
  const panel = page.locator('[data-general-image-task="true"]');
  const prompt = panel.getByRole('textbox', { name: SETUP_COPY.goal, exact: true });
  await prompt.fill(goal);
  await panel.getByLabel(SETUP_COPY.pairingAddress, { exact: true }).fill(pairing);
  await panel.getByRole('button', { name: SETUP_COPY.checkWorker, exact: true }).click();
  await panel.getByRole('button', { name: SETUP_COPY.useCurrentPhoto, exact: true }).click();
  await panel.getByRole('checkbox', { name: SETUP_COPY.previews, exact: false }).check();
  await selectTaskPace(panel, 'until-complete');
  await panel.getByRole('button', { name: COPY.start, exact: true }).click();
  await expect.poll(() => planners).toBe(3);
  expect(critics).toBe(1);
  expect(experiments).toHaveLength(1);
  expect(await nativeStatus(page)).toEqual({ layers: 1, visible: 1, hidden: 0, undo: 0, redo: 0 });
  expect(turns.filter(turn => turn.role === 'planner').map(turn => turn.taskId)).toHaveLength(3);
  expect([...new Set(turns.filter(turn => turn.role === 'planner').map(turn => turn.taskId))]).toHaveLength(1);
  const originalSource = Buffer.from(experiments[0]!.assets.find(asset => asset.role === 'source')!.rgbaBase64, 'base64');
  const continuation = turns.filter(turn => turn.role === 'planner')[2]!;
  expect(continuation.requirements).toEqual([{ id: 'req-1', text: requirements[0], status: 'met', proof: { kind: 'visual' } }, { id: 'req-2', text: requirements[1], status: 'open', proof: { kind: 'visual' } }]);
  expect(continuation.previews.some(preview => preview.assetId === 'previous-candidate')).toBe(true);
  expect(Buffer.from(continuation.previews.find(preview => preview.assetId === 'previous-candidate')!.dataUrl.split(',')[1]!, 'base64').length).toBeGreaterThan(0);
  for (const critic of turns.filter(turn => turn.role === 'critic')) {
    expect(critic.requirements).toEqual(requirements.map((text, index) => ({ id: `req-${index + 1}`, text })));
    expect(critic.journal).toEqual([]);
    expect(critic.observations).toEqual([]);
    expect(critic.previousProgram).toBeNull();
    expect(JSON.stringify(critic)).not.toContain('attempt');
  }
  const reviewBasis = panel.getByText(COPY.reviewBasis, { exact: true });
  await reviewBasis.click();
  await reviewBasis.scrollIntoViewIfNeeded();
  await captureSettledTaskViews(page, panel, testInfo.outputPath.bind(testInfo), 'all-requirements-active-incumbent');
  secondPlanner.resolve();
  await expect(page.getByRole('button', { name: COPY.keep, exact: true })).toBeEnabled();
  await expect(phaseStatus(panel, 'ready')).toBeVisible();
  expect(experiments).toHaveLength(2);
  expect(critics).toBe(2);
  expect(Buffer.from(experiments[1]!.assets.find(asset => asset.role === 'source')!.rgbaBase64, 'base64')).toEqual(originalSource);
  expect(Buffer.from(experiments[1]!.assets.find(asset => asset.id === 'previous-candidate')!.rgbaBase64, 'base64')).toEqual(candidateBytes[0]);
  for (const critic of turns.filter(turn => turn.role === 'critic')) {
    expect(critic.requirements).toEqual(requirements.map((text, index) => ({ id: `req-${index + 1}`, text })));
    expect(critic.journal).toEqual([]);
    expect(critic.observations).toEqual([]);
    expect(critic.previousProgram).toBeNull();
    expect(JSON.stringify(critic)).not.toContain('attempt');
  }
  const candidates = panel.getByRole('region', { name: COPY.candidates, exact: true });
  const firstCandidate = candidates.locator('[data-general-image-candidate="candidate-1"]');
  const secondCandidate = candidates.locator('[data-general-image-candidate="candidate-2"]');
  await expect(firstCandidate).toContainText(`${COPY.candidate} 1`);
  await expect(secondCandidate).toContainText(`${COPY.candidate} 2`);
  await expect(secondCandidate).toContainText(LEDGER_COPY.workingResult);
  const reviewDetails = reviewBasis.locator('..');
  const reviewSummary = reviewDetails.locator('summary').filter({ hasText: COPY.reviewBasis });
  const taskUsageSummary = panel.locator('summary').filter({ hasText: PROGRESS_COPY.details });
  const taskDetails = panel.locator('details[data-general-image-details="true"]');
  const taskDetailsSummary = taskDetails.locator(':scope > summary');
  await expect(taskDetails).toHaveAttribute('open', '');
  await expect(taskDetailsSummary).toHaveText(COPY.details);
  // ASK6: the ready result is drawn over the photo, which is why the panel drops its own compare view.
  await expect(page.locator('#canvas-workspace [data-general-image-canvas-result]')).toHaveCount(1);
  await expectCaptionOrder(panel, reviewDetails, candidates);
  await expect(candidates.locator('details')).toHaveCount(0);
  await expect(reviewDetails.getByRole('button', { name: REVIEW_COPY.open, exact: true })).toHaveCount(1);
  await reviewSummary.click();
  await expect(reviewDetails).not.toHaveAttribute('open', '');
  // Reading order: the Attempts strip (two attempts), then the Details disclosure (open here) holding Inspect Result…,
  // the task status, task usage, Methods Used and the review basis.
  await firstCandidate.focus();
  await page.keyboard.press('Tab');
  await expect(secondCandidate).toBeFocused();
  await page.keyboard.press('Tab');
  const inspector = taskDetails.getByRole('button', { name: INSPECTOR_COPY.open, exact: true });
  await expect(inspector).toBeFocused();
  await page.keyboard.press('Enter');
  const inspectorDialog = page.getByRole('dialog', { name: INSPECTOR_COPY.title, exact: true });
  await expect(inspectorDialog).toBeVisible();
  await expect(inspectorDialog.getByRole('checkbox', { name: INSPECTOR_COPY.fit, exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(inspectorDialog).toHaveCount(0);
  await expect(inspector).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(panel.getByRole('button', { name: RECOVERY_COPY.viewWorking, exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(taskUsageSummary).toBeFocused();
  await page.keyboard.press('Tab');
  const methods = panel.getByRole('button', { name: METHODS_COPY.open, exact: true });
  await expect(methods).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(reviewSummary).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(methods).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(reviewSummary).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(reviewDetails).toHaveAttribute('open', '');
  const nativeReview = reviewDetails.getByRole('button', { name: REVIEW_COPY.open, exact: true });
  await page.keyboard.press('Tab');
  await expect(nativeReview).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: REVIEW_COPY.title, exact: true })).toBeVisible();
  await page.getByRole('dialog', { name: REVIEW_COPY.title, exact: true }).getByRole('button', { name: REVIEW_COPY.close, exact: true }).click();
  await captureSettledTaskViews(page, panel, testInfo.outputPath.bind(testInfo), 'all-requirements-ready');
  await firstCandidate.click();
  await expect(firstCandidate).toHaveAttribute('aria-pressed', 'true');
  await expect(secondCandidate).toHaveAttribute('aria-pressed', 'false');
  await expect(firstCandidate).toContainText(LEDGER_COPY.selectedAlternate);
  await expect(secondCandidate).toContainText(LEDGER_COPY.workingResult);
  await expect(panel).toHaveAttribute('data-general-image-incumbent', 'candidate-2');
  expect(await nativeStatus(page)).toEqual({ layers: 1, visible: 1, hidden: 0, undo: 0, redo: 0 });
  await page.getByRole('button', { name: COPY.keep, exact: true }).click();
  await expect.poll(() => nativeStatus(page)).toEqual({ layers: 2, visible: 2, hidden: 0, undo: 1, redo: 0 });
  if (!await panel.isVisible()) await page.getByRole('button', { name: COPY.engineOptions, exact: true }).click();
  await expect(panel.locator('[data-general-image-kept]')).toBeVisible();
  await expect(phaseStatus(panel, 'published')).toBeVisible();
  await captureSettledTaskViews(page, panel, testInfo.outputPath.bind(testInfo), 'all-requirements-published');
  await startNewRequestAfterKeep(page, panel, goal);
  expect(await captureNativePixels(page, candidateBytes[0]!)).toEqual(candidateBytes[0]);
  await page.locator('[data-agent-run-topbar-shortcut]').focus();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => nativeStatus(page)).toEqual({ layers: 1, visible: 1, hidden: 0, undo: 0, redo: 1 });
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(() => nativeStatus(page)).toEqual({ layers: 2, visible: 2, hidden: 0, undo: 1, redo: 0 });
});

test('the cost field keeps its exact name and allowance description before and after Start', async ({ page }) => {
  const workerWithImageService = {
    ...status,
    imageService: { executionRevision: 'fixture-image-v1', provider: 'fixture image service', model: 'fixture painter', maxCostMicrosPerCall: 2_000_000 },
  };
  await page.route(`${worker}/v1/**`, async route => {
    const path = new URL(route.request().url()).pathname;
    let response: unknown = { ok: true };
    if (path === '/v1/status') response = workerWithImageService;
    if (path === '/v1/delivery-gate/status') response = deliveryGateWithoutSegmentation;
    if (path.endsWith('/turn')) {
      const request = route.request().postDataJSON() as GeneralImageModelRequest;
      response = request.role === 'critic'
        ? { kind: 'critique', verdict: 'accept', summary: 'Fixture review accepted.', issues: [] }
        : { kind: 'experiment', program: 'def edit(images, context):\n    return {"pixels": images["source"].copy()}', explanation: 'Use a local fixture.' };
    }
    if (path.endsWith('/experiment')) {
      const request = route.request().postDataJSON() as GeneralImageExperimentRequest;
      response = { kind: 'candidate', pixels: changedFixturePixels(request.assets.find(asset => asset.role === 'source')!), report: { summary: 'Fixture candidate.', measurements: {} } };
    }
    if (path.endsWith('/turn')) response = withModelReceipt(route.request().postDataJSON() as GeneralImageModelRequest, response);
    await route.fulfill({ json: response });
  });
  await prepare(page);
  const panel = page.locator('[data-general-image-task="true"]');
  await panel.getByRole('textbox', { name: SETUP_COPY.goal, exact: true }).fill('Tint the selected object green.');
  await panel.getByLabel(SETUP_COPY.pairingAddress, { exact: true }).fill(pairing);
  await panel.getByRole('button', { name: SETUP_COPY.checkWorker, exact: true }).click();
  await panel.getByRole('button', { name: SETUP_COPY.useCurrentPhoto, exact: true }).click();
  await panel.getByRole('checkbox', { name: SETUP_COPY.imageServiceConsent, exact: true }).check();
  const cost = panel.getByRole('spinbutton', { name: SETUP_COPY.maximumCost, exact: true });
  await expectReachableCostControl(page, panel, cost, /total image-service allowance\./);
  await panel.getByRole('button', { name: COPY.start, exact: true }).click();
  await expect(panel.getByRole('button', { name: SETUP_COPY.showSetup, exact: true })).toBeVisible();
  await panel.getByRole('button', { name: SETUP_COPY.showSetup, exact: true }).click();
  const lockedCost = panel.getByRole('spinbutton', { name: SETUP_COPY.maximumCost, exact: true });
  await expect(lockedCost).toBeDisabled();
  // UX10 B5: the readable "assignment" wording became "request"; the fact (one limit shared with follow-ups) is unchanged.
  await expectReachableCostControl(page, panel, lockedCost, /image-service limit this request and its follow-ups share/);
});

test('an overdue ready task refuses a direction before its deadline timer runs and retains the draft', async ({ page }, testInfo) => {
  await page.clock.setFixedTime(new Date());
  const turns: GeneralImageModelRequest[] = [];
  await page.route(`${worker}/v1/**`, async route => {
    const path = new URL(route.request().url()).pathname;
    let response: unknown = { ok: true };
    if (path === '/v1/status') response = status;
    if (path === '/v1/delivery-gate/status') response = deliveryGateWithoutSegmentation;
    if (path.endsWith('/turn')) {
      const request = route.request().postDataJSON() as GeneralImageModelRequest;
      turns.push(request);
      response = withModelReceipt(request, request.role === 'critic'
        ? { kind: 'critique', verdict: 'accept', summary: 'The ready candidate is bounded.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [] }
        : { kind: 'experiment', program: 'def edit(images, context):\n    return {"pixels": images["source"].copy()}', explanation: 'Return one bounded candidate.' });
    }
    if (path.endsWith('/experiment')) {
      const request = route.request().postDataJSON() as GeneralImageExperimentRequest;
      response = { kind: 'candidate', pixels: changedFixturePixels(request.assets.find(asset => asset.role === 'source')!), report: { summary: 'Ready candidate.', measurements: {} } };
    }
    await route.fulfill({ json: response });
  });
  await prepare(page);
  const panel = await start(page, true, 'Tint the selected object green.');
  await expect(phaseStatus(panel, 'ready')).toBeVisible();
  expect(turns).toHaveLength(2);
  const initialTaskId = turns[0]!.taskId;
  const actionBar = panel.locator('[data-general-image-action-bar]');
  const direction = actionBar.getByRole('textbox', { name: ACTION_COPY.direction, exact: true });
  await page.clock.setFixedTime(new Date(await page.evaluate(() => Date.now()) + GENERAL_IMAGE_LIMITS.taskTimeoutMs + 1));
  await direction.fill('Make the green less saturated.');
  await actionBar.getByRole('button', { name: COPY.sendDirection, exact: true }).click();
  await expect(phaseStatus(panel, 'expired')).toBeVisible();
  await expect(panel.getByText(COPY.directionExpired, { exact: true })).toHaveCount(1);
  await expect(actionBar.getByRole('textbox', { name: COPY.continuationDirection, exact: true })).toHaveValue('Make the green less saturated.');
  await expect(actionBar.getByRole('button', { name: COPY.continueAssignment, exact: true })).toBeVisible();
  expect(turns).toHaveLength(2);
  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }, { width: 720, height: 400 }]) {
    await page.setViewportSize(viewport);
    await settleNaturally(page);
    for (const control of [actionBar.getByRole('textbox', { name: COPY.continuationDirection, exact: true }), actionBar.getByRole('button', { name: COPY.continueAssignment, exact: true })]) {
      await expect(control).toBeVisible();
      const box = await control.boundingBox();
      expect(box, 'expired continuation control needs a measurable box').not.toBeNull();
      if (box) {
        expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
        expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
        expect(await control.evaluate(element => {
          const bounds = element.getBoundingClientRect();
          const hit = document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2);
          return hit === element || element.contains(hit);
        })).toBe(true);
      }
    }
    expect(await actionBar.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    await panel.screenshot({ path: testInfo.outputPath(`expired-direction-draft-${String(viewport.width)}x${String(viewport.height)}.png`) });
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await actionBar.getByRole('button', { name: COPY.continueAssignment, exact: true }).click();
  await expect(phaseStatus(panel, 'ready')).toBeVisible();
  await expect(panel.getByText(COPY.directionExpired, { exact: true })).toHaveCount(0);
  await expect.poll(() => turns.length).toBe(4);
  const continuedTurns = turns.filter(turn => turn.taskId !== initialTaskId);
  expect(continuedTurns).toHaveLength(2);
  const continuedPlanner = continuedTurns.find(turn => turn.role === 'planner')!;
  expect(continuedPlanner.step).toBe(2);
  expect(continuedPlanner.userDirections).toContain('Make the green less saturated.');
});

test('Keep Going continues from an accepted result without resetting the bounded task', async ({ page }) => {
  const turns: GeneralImageModelRequest[] = [];
  const experiments: GeneralImageExperimentRequest[] = [];
  let planners = 0;
  await page.route(`${worker}/v1/**`, async route => {
    const path = new URL(route.request().url()).pathname;
    let response: unknown = { ok: true };
    if (path === '/v1/status') response = status;
    if (path === '/v1/delivery-gate/status') response = deliveryGateWithoutSegmentation;
    if (path.endsWith('/turn')) {
      const request = route.request().postDataJSON() as GeneralImageModelRequest;
      turns.push(request);
      if (request.role === 'planner') {
        planners += 1;
        response = planners === 1
          ? { kind: 'plan', requirements: ['Tint the left half green.', 'Make the upper-right quarter transparent.'], summary: 'Keep one working result while finishing the task.' }
          : planners === 2
            ? { kind: 'experiment', program: 'def edit(images, context):\n    return {"pixels": images["source"].copy()}', explanation: 'Tint the left half.', requirementIds: ['req-1'] }
            : { kind: 'finish', outcome: 'partial', summary: 'Stop after proving the same-task continuation.', unmet: ['transparency'] };
      } else response = { kind: 'critique', verdict: 'accept', summary: 'The tint is useful progress.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: ['req-2'] };
    }
    if (path.endsWith('/experiment')) {
      const request = route.request().postDataJSON() as GeneralImageExperimentRequest;
      experiments.push(request);
      const bytes = Buffer.from(request.assets.find(asset => asset.role === 'source')!.rgbaBase64, 'base64');
      for (let offset = 0; offset < bytes.length; offset += 4) if ((offset / 4) % request.assets.find(asset => asset.role === 'source')!.width < request.assets.find(asset => asset.role === 'source')!.width / 2) bytes.set([40, 180, 80, 255], offset);
      response = { kind: 'candidate', pixels: { width: request.assets[0]!.width, height: request.assets[0]!.height, rgbaBase64: bytes.toString('base64') }, report: { summary: 'Retained candidate.', measurements: {} } };
    }
    if (path.endsWith('/turn')) response = withModelReceipt(route.request().postDataJSON() as GeneralImageModelRequest, response);
    await route.fulfill({ json: response });
  });
  await prepare(page);
  const panel = await start(page, true, 'Tint the left half green and make the upper-right quarter transparent.');
  await expect(panel.getByRole('button', { name: ACTION_COPY.keepGoing, exact: true })).toBeEnabled();
  const before = turns.filter(turn => turn.role === 'planner');
  expect(before).toHaveLength(2);
  await panel.getByRole('button', { name: ACTION_COPY.keepGoing, exact: true }).click();
  await expect(phaseStatus(panel, 'partial')).toBeVisible();
  const after = turns.filter(turn => turn.role === 'planner');
  expect(after).toHaveLength(3);
  expect(after[2]!.taskId).toBe(before[1]!.taskId);
  expect(after[2]!.step).toBe(before[1]!.step);
  expect(after[2]!.previews.some(preview => preview.assetId === 'previous-candidate')).toBe(true);
  expect(experiments).toHaveLength(1);
  expect(await nativeStatus(page)).toEqual({ layers: 1, visible: 1, hidden: 0, undo: 0, redo: 0 });
});

test('zero-change and repeated rejected candidates skip critic calls while the planner receives bounded retry feedback', async ({ page }) => {
  const turns: GeneralImageModelRequest[] = [];
  let planners = 0;
  let critics = 0;
  await page.route(`${worker}/v1/**`, async route => {
    const path = new URL(route.request().url()).pathname;
    let response: unknown = { ok: true };
    if (path === '/v1/status') response = status;
    if (path === '/v1/delivery-gate/status') response = deliveryGateWithoutSegmentation;
    if (path.endsWith('/turn')) {
      const request = route.request().postDataJSON() as GeneralImageModelRequest;
      turns.push(request);
      if (request.role === 'planner') {
        planners += 1;
        response = planners <= 3
          ? { kind: 'experiment', program: 'def edit(images, context):\n    return {"pixels": images["source"].copy()}', explanation: 'Try a bounded result.', requirementIds: ['req-1'] }
          : { kind: 'finish', outcome: 'partial', summary: 'The bounded retry proof is complete.', unmet: ['new edit'] };
      } else { critics += 1; response = { kind: 'critique', verdict: 'revise', summary: 'Revise the changed candidate.', issues: ['Try another edit.'], metRequirementIds: [], unmetRequirementIds: ['req-1'] }; }
    }
    if (path.endsWith('/experiment')) {
      const request = route.request().postDataJSON() as GeneralImageExperimentRequest;
      const source = request.assets.find(asset => asset.role === 'source')!;
      const bytes = Buffer.from(source.rgbaBase64, 'base64');
      if (planners > 1) bytes.set([40, 180, 80, 255], 0);
      response = { kind: 'candidate', pixels: { width: source.width, height: source.height, rgbaBase64: bytes.toString('base64') }, report: { summary: 'Private worker report.', measurements: { changed: planners > 1 ? 1 : 0 } } };
    }
    if (path.endsWith('/turn')) response = withModelReceipt(route.request().postDataJSON() as GeneralImageModelRequest, response);
    await route.fulfill({ json: response });
  });
  await prepare(page);
  const panel = await start(page, true, 'Make a bounded color adjustment.');
  await expect(phaseStatus(panel, 'partial')).toBeVisible();
  expect(planners).toBe(4);
  expect(critics).toBe(1);
  const plannerTurns = turns.filter(turn => turn.role === 'planner');
  expect(plannerTurns[1]!.feedback).toContain('made no pixel changes');
  expect(plannerTurns[1]!.feedback).toMatch(/#1 candidate-1 .*experiment .*changed=0px .*crit=rejected/);
  expect(plannerTurns[1]!.feedback).not.toContain('Private worker report');
  expect(plannerTurns[1]!.observations).toEqual([{ sequence: 1, candidateId: 'candidate-1', report: { summary: 'Private worker report.', measurements: { changed: 0 } } }]);
  expect(plannerTurns[2]!.feedback).toMatch(/#2 candidate-2 .*experiment .*crit=revise — Revise the changed candidate\./);
  expect(plannerTurns[3]!.feedback).toContain('exactly repeats an earlier rejected result');
  expect(plannerTurns[3]!.feedback).toMatch(/#3 candidate-3 .*experiment .*crit=revise — The candidate exactly repeats an earlier rejected result\./);
  expect(turns.filter(turn => turn.role === 'critic')).toHaveLength(1);
  expect(await nativeStatus(page)).toEqual({ layers: 1, visible: 1, hidden: 0, undo: 0, redo: 0 });
  await expect(page.getByRole('button', { name: COPY.keep, exact: true })).toBeEnabled();
});

test('a clarification keeps the question current, sends exact option and freeform directions, and preserves native history', async ({ page }, testInfo) => {
  const turns: GeneralImageModelRequest[] = [];
  const framingQuestion = 'Which framing should guide the repair?';
  const retainedFraming = 'Keep the original framing.';
  const tighterFraming = 'Crop tighter around the object.';
  const finishQuestion = 'What finish should the repaired object use?';
  const freeformAnswer = 'Use a matte finish with a subtle warm highlight.';
  const remainingRequirement = 'Confirm the requested finish.';
  let planners = 0;
  await page.route(`${worker}/v1/**`, async route => {
    const path = new URL(route.request().url()).pathname;
    let response: unknown = { ok: true };
    if (path === '/v1/status') response = status;
    if (path === '/v1/delivery-gate/status') response = deliveryGateWithoutSegmentation;
    if (path.endsWith('/turn')) {
      const request = route.request().postDataJSON() as GeneralImageModelRequest;
      turns.push(request);
      if (request.role === 'critic') {
        response = { kind: 'critique', verdict: 'accept', summary: 'The candidate is a useful working result.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: ['req-2'] };
      } else {
        planners += 1;
        response = planners === 1
          ? { kind: 'plan', requirements: ['Repair the object while preserving its established framing.', remainingRequirement], summary: 'Keep the accepted repair while confirming its finish.' }
          : planners === 2
            ? { kind: 'experiment', program: 'def edit(images, context):\n    return {"pixels": images["source"].copy()}', explanation: 'Return one bounded candidate.', requirementIds: ['req-1'] }
            : planners === 3
              ? { kind: 'question', question: framingQuestion, options: [retainedFraming, tighterFraming] }
              : planners === 4
                ? { kind: 'question', question: finishQuestion, options: [] }
                : { kind: 'finish', outcome: 'partial', summary: 'The clarification proof is complete.', unmet: ['publication is still a human decision'] };
      }
    }
    if (path.endsWith('/experiment')) {
      const request = route.request().postDataJSON() as GeneralImageExperimentRequest;
      response = { kind: 'candidate', pixels: changedFixturePixels(request.assets.find(asset => asset.role === 'source')!), report: { summary: 'Clarification candidate.', measurements: {} } };
    }
    if (path.endsWith('/turn')) response = withModelReceipt(route.request().postDataJSON() as GeneralImageModelRequest, response);
    await route.fulfill({ json: response });
  });

  await prepare(page);
  const panel = await start(page, true, 'Repair the object while preserving its established framing.');
  // A clarification reaches the person only while someone is there to answer: under All requirements pace the host answers the
  // first question itself and a second one ends the task (55c100535). So the default pace stops at the accepted working result
  // and Keep Going, which keeps the pace, carries the same task on to the planner's questions.
  await expect(panel.getByRole('button', { name: ACTION_COPY.keepGoing, exact: true })).toBeEnabled();
  await panel.getByRole('button', { name: ACTION_COPY.keepGoing, exact: true }).click();
  const actionBar = panel.locator('[data-general-image-action-bar]');
  const question = panel.getByRole('region', { name: COPY.question, exact: true });
  const answer = actionBar.getByRole('textbox', { name: COPY.answer, exact: true });
  await expect(phaseStatus(panel, 'needs-input')).toBeVisible();
  await expect(question.getByText(framingQuestion, { exact: true })).toBeVisible();
  await expect(question).toBeFocused();
  await expect(question.getByRole('button', { name: retainedFraming, exact: true })).toBeVisible();
  await expect(question.getByRole('button', { name: tighterFraming, exact: true })).toBeVisible();
  await expect.poll(() => nativeStatus(page)).toEqual({ layers: 1, visible: 1, hidden: 0, undo: 0, redo: 0 });
  await expect(panel.locator('[role="status"][aria-live="polite"]')).toHaveCount(1);
  await panel.getByText(PROGRESS_COPY.details, { exact: true }).click();
  await expect(panel.getByLabel(PROGRESS_COPY.timeLeft, { exact: true })).toHaveAttribute('aria-live', 'off');
  expect(await answer.evaluate((element, text) => (element.getAttribute('aria-describedby') ?? '').split(/\s+/).some(id => document.getElementById(id)?.textContent === text), framingQuestion)).toBe(true);
  const [outcomeBox, questionBox, comparisonBox] = await Promise.all([
    panel.getByRole('region', { name: COPY.outcome, exact: true }).boundingBox(),
    question.boundingBox(),
    panel.getByRole('region', { name: COMPARE_COPY.group, exact: true }).boundingBox(),
  ]);
  expect(outcomeBox).not.toBeNull();
  expect(questionBox).not.toBeNull();
  expect(comparisonBox).not.toBeNull();
  if (outcomeBox && questionBox && comparisonBox) {
    expect(questionBox.y + questionBox.height).toBeLessThanOrEqual(comparisonBox.y + 1);
    expect(comparisonBox.y + comparisonBox.height).toBeLessThanOrEqual(outcomeBox.y + 1);
  }
  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }, { width: 720, height: 400 }]) {
    await page.setViewportSize(viewport);
    await expectQuestionActionBarFullyUsable(page, panel, actionBar);
    const frame = await panel.locator('[data-comparison-frame]').boundingBox();
    const slider = await panel.getByRole('slider', { name: COMPARE_COPY.swipe }).boundingBox();
    expect(frame).not.toBeNull();
    expect(slider).not.toBeNull();
    if (frame && slider) {
      expect(Math.abs(frame.width - slider.width)).toBeLessThanOrEqual(1);
      expect(Math.abs(frame.x - slider.x)).toBeLessThanOrEqual(1);
      expect(frame.width / frame.height).toBeCloseTo(32 / 24, 2);
    }
    await settleNaturally(page);
    await panel.screenshot({ path: testInfo.outputPath(`clarification-${String(viewport.width)}x${String(viewport.height)}.png`) });
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await question.getByRole('button', { name: retainedFraming, exact: true }).click();
  await expect(question.getByText(finishQuestion, { exact: true })).toBeVisible();
  const optionPlanner = turns.filter(turn => turn.role === 'planner')[3]!;
  expect(optionPlanner.userDirections).toEqual([`Regarding “${framingQuestion}”, the user answered “${retainedFraming}”.`]);
  expect(await nativeStatus(page)).toEqual({ layers: 1, visible: 1, hidden: 0, undo: 0, redo: 0 });
  await expect(question).toBeFocused();
  await answer.focus();
  await expect(answer).toBeFocused();
  await answer.fill(freeformAnswer);
  await expect(answer).toHaveValue(freeformAnswer);
  await expect(answer).toBeFocused();
  await actionBar.getByRole('button', { name: COPY.answer, exact: true }).click();
  await expect(phaseStatus(panel, 'partial')).toBeVisible();
  const freeformPlanner = turns.filter(turn => turn.role === 'planner')[4]!;
  expect(freeformPlanner.userDirections).toEqual([
    `Regarding “${framingQuestion}”, the user answered “${retainedFraming}”.`,
    `Regarding “${finishQuestion}”, the user answered “${freeformAnswer}”.`,
  ]);
  expect(await nativeStatus(page)).toEqual({ layers: 1, visible: 1, hidden: 0, undo: 0, redo: 0 });
});

test('a deferred planner keeps the captured source staged until a real selected candidate arrives', async ({ page }, testInfo) => {
  const planner = deferred<void>();
  const experiments: GeneralImageExperimentRequest[] = [];
  let plannerEntered = false;
  await page.route(`${worker}/v1/**`, async route => {
    const path = new URL(route.request().url()).pathname;
    let response: unknown = { ok: true };
    if (path === '/v1/status') response = status;
    if (path === '/v1/delivery-gate/status') response = deliveryGateWithoutSegmentation;
    if (path.endsWith('/turn')) {
      const request = route.request().postDataJSON() as GeneralImageModelRequest;
      if (request.role === 'planner') {
        plannerEntered = true;
        await planner.promise;
        response = { kind: 'experiment', program: 'def edit(images, context):\n    return {"pixels": images["source"].copy()}', explanation: 'Return one changed candidate.', requirementIds: ['req-1'] };
      } else response = { kind: 'critique', verdict: 'accept', summary: 'The candidate is ready for explicit review.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [] };
    }
    if (path.endsWith('/experiment')) {
      const request = route.request().postDataJSON() as GeneralImageExperimentRequest;
      experiments.push(request);
      response = { kind: 'candidate', pixels: changedFixturePixels(request.assets.find(asset => asset.role === 'source')!), report: { summary: 'A deliberately changed candidate.', measurements: {} } };
    }
    if (path.endsWith('/turn')) response = withModelReceipt(route.request().postDataJSON() as GeneralImageModelRequest, response);
    await route.fulfill({ json: response });
  });

  await prepare(page, 64);
  const panel = await start(page, true, 'Refine the captured checker-grid photo without changing its geometry.');
  // ASK6: while a request runs, the captured source is staged on the photo itself (the progress layer over the canvas),
  // so the panel shows only its status line and no copy of the photo.
  const sourcePreview = panel.locator('[data-general-image-body] section[data-general-image-stage="source"] img');
  const progressLayer = page.locator('#canvas-workspace [data-general-image-canvas-progress="planning"]');
  const actionBar = panel.locator('[data-general-image-action-bar]');
  const direction = actionBar.getByRole('textbox', { name: ACTION_COPY.direction, exact: true });
  await expect.poll(() => plannerEntered).toBe(true);
  await expect(phaseStatus(panel, 'planning')).toBeVisible();
  await expect(panel).toHaveAttribute('data-general-image-stage', 'source');
  await expect(progressLayer).toHaveCount(1);
  await expect(sourcePreview).toHaveCount(0);
  await expect(panel.getByRole('region', { name: PROGRESS_COPY.progress, exact: true }).locator('[data-general-image-now]')).toBeVisible();
  await expect(panel.getByRole('region', { name: COMPARE_COPY.group, exact: true })).toHaveCount(0);
  await direction.fill('Keep the checker-grid rhythm.');
  await direction.evaluate(element => {
    const input = element as HTMLTextAreaElement;
    input.focus(); input.setSelectionRange(0, 0);
    element.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: 'K' }));
  });
  await expect(direction).toBeFocused();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(phaseStatus(panel, 'planning')).toBeVisible();
  const header = panel.locator(':scope > header');
  await expect(header).toBeVisible();
  expect(await header.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.setViewportSize({ width: 720, height: 400 });
  await expect(panel).toHaveAttribute('data-general-image-stage', 'source');
  await expect(progressLayer).toHaveCount(1);
  await expect(sourcePreview).toHaveCount(0);
  await settleNaturally(page);
  await page.screenshot({ path: testInfo.outputPath('fluid-source-stage-720x400.png') });
  await page.setViewportSize({ width: 1280, height: 800 });
  planner.resolve();
  await expect(panel).toHaveAttribute('data-general-image-stage', 'candidate');
  // ASK6: the ready result is drawn over the photo and the panel does not repeat the before/after compare.
  const resultLayer = page.locator('#canvas-workspace [data-general-image-canvas-result]');
  await expect(resultLayer).toHaveCount(1);
  await expect(panel.getByRole('region', { name: COMPARE_COPY.group, exact: true })).toHaveCount(0);
  const resultUrl = await resultLayer.getByRole('img', { name: CANVAS_RESULT_COPY.resultAlt, exact: true }).getAttribute('src');
  expect(resultUrl).toMatch(/^blob:|^data:image\//u);
  await expect(resultLayer.getByRole('slider', { name: CANVAS_RESULT_COPY.slider, exact: true })).toHaveCount(0);
  await expect(resultLayer.getByRole('img')).toHaveCSS('clip-path', 'inset(0px 0px 0px 0%)');
  expect(experiments).toHaveLength(1);
  expect(experiments[0]!.assets.find(asset => asset.role === 'source')!.rgbaBase64).not.toBe(changedFixturePixels(experiments[0]!.assets.find(asset => asset.role === 'source')!).rgbaBase64);
  await expect(direction).toHaveValue('Keep the checker-grid rhythm.');
  await expect(direction).toBeFocused();
  expect(await direction.evaluate(element => { const input = element as HTMLTextAreaElement; return { start: input.selectionStart, end: input.selectionEnd }; })).toEqual({ start: 0, end: 0 });
  await expect(resultLayer.getByRole('button', { name: CANVAS_RESULT_COPY.discard, exact: true })).toBeVisible();
  // The selected attempt's identity stays in the panel for assistive technology and still describes Keep.
  const selectedIdentity = panel.locator('[id$="-selected-candidate"]');
  await expect(selectedIdentity).toHaveCount(1);
  await expect(selectedIdentity).toContainText(`${COPY.candidate} 1`);
  const keep = page.getByRole('button', { name: COPY.keep, exact: true });
  await expect(keep).toBeEnabled();
  const identityId = await selectedIdentity.getAttribute('id');
  expect(identityId).toBeTruthy();
  expect((await keep.getAttribute('aria-describedby') ?? '').split(/\s+/)).toContain(identityId);
});

test('a stopped continuation retains its kept step and rejects a late planner before a fresh third task', async ({ page }) => {
  const turns: GeneralImageModelRequest[] = [];
  const experiments: GeneralImageExperimentRequest[] = [];
  const cancellations: string[] = [];
  let finish!: () => void;
  let waiting = false;
  let lateResponseSettled = false;
  await page.route(`${worker}/v1/**`, async route => {
    const path = new URL(route.request().url()).pathname;
    let response: unknown = { ok: true };
    let delayed = false;
    if (path === '/v1/status') response = status;
    if (path === '/v1/delivery-gate/status') response = deliveryGateWithoutSegmentation;
    if (path.endsWith('/turn')) {
      const request = route.request().postDataJSON() as GeneralImageModelRequest;
      turns.push(request);
      if (request.role === 'planner' && request.step === 2) {
        delayed = true; waiting = true;
        await new Promise<void>(resolve => { finish = resolve; });
      }
      response = request.role === 'critic'
        ? { kind: 'critique', verdict: 'accept', summary: 'Checked color progress.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [] }
        : { kind: 'experiment', program: 'def edit(images, context):\n    return {"pixels": images["source"].copy()}', explanation: 'Test the next color.', requirementIds: ['req-1'] };
    }
    if (path.endsWith('/experiment')) {
      const request = route.request().postDataJSON() as GeneralImageExperimentRequest;
      experiments.push(request);
      const source = request.assets.find(asset => asset.role === 'source')!;
      const bytes = Buffer.from(source.rgbaBase64, 'base64');
      bytes.set(experiments.length === 1 ? [40, 180, 80, 255] : [80, 100, 200, 255], 0);
      response = { kind: 'candidate', pixels: { width: source.width, height: source.height, rgbaBase64: bytes.toString('base64') }, report: { summary: 'Checked color candidate.', measurements: {} } };
    }
    if (path.endsWith('/cancel')) cancellations.push((route.request().postDataJSON() as { taskId: string }).taskId);
    if (path.endsWith('/turn')) response = withModelReceipt(route.request().postDataJSON() as GeneralImageModelRequest, response);
    await route.fulfill({ json: response }).catch(() => undefined);
    if (delayed) lateResponseSettled = true;
  });
  await prepare(page);
  const panel = await start(page, true, 'Improve the color in several reviewed steps.');
  await expect(page.getByRole('button', { name: COPY.keep, exact: true })).toBeEnabled();
  await page.getByRole('button', { name: COPY.keep, exact: true }).click();
  await expect.poll(() => nativeStatus(page)).toEqual({ layers: 2, visible: 2, hidden: 0, undo: 1, redo: 0 });
  if (!await panel.isVisible()) await page.getByRole('button', { name: COPY.engineOptions, exact: true }).click();
  await panel.getByRole('button', { name: COPY.continueAssignment, exact: true }).click();
  await expect.poll(() => waiting).toBe(true);
  const stoppedId = turns.find(turn => turn.step === 2)!.taskId;
  await panel.getByRole('button', { name: COPY.stop, exact: true }).click();
  await expect.poll(() => cancellations.includes(stoppedId)).toBe(true);
  finish();
  await expect.poll(() => lateResponseSettled).toBe(true);
  await expect(phaseStatus(panel, 'stopped')).toBeVisible();
  expect(experiments).toHaveLength(1);
  await panel.locator('details[data-general-image-details] > summary').click();
  await expect(panel.getByRole('region', { name: LEDGER_COPY.keptSteps, exact: true }).getByRole('listitem')).toHaveCount(1);
  await expect(page.getByRole('button', { name: COPY.keep, exact: true })).toHaveCount(0);
  await panel.getByRole('button', { name: COPY.continueAssignment, exact: true }).click();
  await expect(page.getByRole('button', { name: COPY.keep, exact: true })).toBeEnabled();
  const planners = turns.filter(turn => turn.role === 'planner');
  expect(planners.map(turn => turn.step)).toEqual([1, 2, 3]);
  expect(new Set(planners.map(turn => turn.taskId)).size).toBe(3);
  expect(planners[2]!.requirements[0]!.status).toBe('kept');
  expect(experiments).toHaveLength(2);
  expect(Array.from(Buffer.from(experiments[1]!.assets.find(asset => asset.role === 'source')!.rgbaBase64, 'base64').subarray(0, 4))).toEqual([40, 180, 80, 255]);
  expect(await nativeStatus(page)).toEqual({ layers: 2, visible: 2, hidden: 0, undo: 1, redo: 0 });
});

test('a held candidate queues only the latest direction and delivers it when review resumes', async ({ page }, testInfo) => {
  const turns: GeneralImageModelRequest[] = [];
  const experiments: GeneralImageExperimentRequest[] = [];
  const experiment = deferred<void>();
  let experimentEntered = false;
  let criticCalls = 0;
  await page.route(`${worker}/v1/**`, async route => {
    const path = new URL(route.request().url()).pathname;
    let response: unknown = { ok: true };
    if (path === '/v1/status') response = status;
    if (path === '/v1/delivery-gate/status') response = deliveryGateWithoutSegmentation;
    if (path.endsWith('/turn')) {
      const request = route.request().postDataJSON() as GeneralImageModelRequest;
      turns.push(request);
      response = request.role === 'critic'
        ? { kind: 'critique', verdict: 'accept', summary: 'The revised direction is reviewed.', issues: [], metRequirementIds: [], unmetRequirementIds: [] }
        : { kind: 'experiment', program: 'def edit(images, context):\n    return {"pixels": images["source"].copy()}', explanation: 'Return a bounded candidate.' };
      if (request.role === 'critic') criticCalls += 1;
    }
    if (path.endsWith('/experiment')) {
      experimentEntered = true;
      await experiment.promise;
      const request = route.request().postDataJSON() as GeneralImageExperimentRequest;
      experiments.push(request);
      const source = request.assets.find(asset => asset.role === 'source')!;
      response = { kind: 'candidate', pixels: changedFixturePixels(source), report: { summary: 'Deferred candidate.', measurements: {} } };
    }
    if (path.endsWith('/turn')) response = withModelReceipt(route.request().postDataJSON() as GeneralImageModelRequest, response);
    await route.fulfill({ json: response }).catch(() => undefined);
  });
  await prepare(page);
  const panel = await start(page, true);
  const actionBar = panel.locator('[data-general-image-action-bar]');
  await expect.poll(() => experimentEntered).toBe(true);
  await actionBar.getByRole('button', { name: COPY.holdAtNextStep, exact: true }).click();
  const direction = actionBar.getByRole('textbox');
  await direction.fill('Keep the color subtle.');
  await actionBar.getByRole('button', { name: COPY.sendDirection, exact: true }).click();
  await expect(panel).toHaveAttribute('data-general-image-direction', 'queued');
  await expect(actionBar.getByRole('button', { name: ACTION_COPY.replaceQueuedDirection, exact: true })).toBeVisible();
  await direction.fill('Make the color warmer, not stronger.');
  await direction.press('Enter');
  await expect(panel).toHaveAttribute('data-general-image-direction', 'queued');
  await captureSettledTaskViews(page, panel, testInfo.outputPath.bind(testInfo), 'held-direction-queued');
  experiment.resolve();
  await expect(panel).toHaveAttribute('data-general-image-phase', 'held');
  await expect(panel).toHaveAttribute('data-general-image-hold', 'held');
  await expect(direction).toHaveValue('');
  await expect(actionBar.getByRole('button', { name: COPY.resume, exact: true })).toBeVisible();
  expect(criticCalls).toBe(0);
  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }, { width: 720, height: 400 }]) {
    await page.setViewportSize(viewport);
    await expectHeldActionBarFullyUsable(page, panel, actionBar, COPY.resume);
    await page.screenshot({ path: testInfo.outputPath(`held-action-bar-${String(viewport.width)}x${String(viewport.height)}.png`) });
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await actionBar.getByRole('button', { name: COPY.resume, exact: true }).click();
  await expect(phaseStatus(panel, 'ready')).toBeVisible();
  const reviewBasis = panel.locator('summary').filter({ hasText: COPY.reviewBasis });
  await reviewBasis.click();
  const outcome = panel.getByRole('region', { name: COPY.outcome, exact: true });
  const taskStatus = panel.getByRole('region', { name: RECOVERY_COPY.taskStatus, exact: true });
  const reviewNarrative = 'The revised direction is reviewed.';
  await expect(panel).toHaveAttribute('data-general-image-direction', 'none');
  await expect(outcome).toContainText(COPY.modelAccepted);
  await expect(outcome).not.toContainText(COPY.reviewOutdated);
  await expect(taskStatus.getByText(RECOVERY_COPY.candidateCritique, { exact: true })).toBeVisible();
  await expect(taskStatus.getByText(reviewNarrative, { exact: true })).toHaveCount(1);
  await expect(taskStatus.getByText(reviewNarrative, { exact: true })).toBeVisible();
  expect((await taskStatus.innerText()).split(reviewNarrative)).toHaveLength(2);
  await expect(taskStatus).not.toContainText(RECOVERY_COPY.earlierDirectionReview);
  await expect(taskStatus).not.toContainText(COPY.reviewOutdated);
  await expect(outcome).not.toContainText(reviewNarrative);
  await expect(reviewBasis.locator('..')).not.toContainText(reviewNarrative);
  await expect(panel.getByText(COPY.hardChecksPassed, { exact: true })).toBeVisible();
  await captureSettledTaskViews(page, panel, testInfo.outputPath.bind(testInfo), 'held-direction-ready');
  expect(criticCalls).toBe(1);
  const critic = turns.find(turn => turn.role === 'critic')!;
  expect(critic.userDirections).toEqual(['Make the color warmer, not stronger.']);
  expect(JSON.stringify(experiments)).not.toContain('Make the color warmer');
});

test('each-candidate pace permits human Keep from held and preserves native Undo and Redo', async ({ page }) => {
  const planner = deferred<void>();
  let critics = 0;
  await page.route(`${worker}/v1/**`, async route => {
    const path = new URL(route.request().url()).pathname;
    let response: unknown = { ok: true };
    if (path === '/v1/status') response = status;
    if (path === '/v1/delivery-gate/status') response = deliveryGateWithoutSegmentation;
    if (path.endsWith('/turn')) {
      const request = route.request().postDataJSON() as GeneralImageModelRequest;
      if (request.role === 'planner') { await planner.promise; response = { kind: 'experiment', program: 'def edit(images, context):\n    return {"pixels": images["source"].copy()}', explanation: 'Return a reviewed candidate.' }; }
      else { critics += 1; response = { kind: 'critique', verdict: 'accept', summary: 'This critic must not run before human Keep.', issues: [], metRequirementIds: [], unmetRequirementIds: [] }; }
    }
    if (path.endsWith('/experiment')) {
      const request = route.request().postDataJSON() as GeneralImageExperimentRequest;
      response = { kind: 'candidate', pixels: changedFixturePixels(request.assets.find(asset => asset.role === 'source')!), report: { summary: 'Paced candidate.', measurements: {} } };
    }
    if (path.endsWith('/turn')) response = withModelReceipt(route.request().postDataJSON() as GeneralImageModelRequest, response);
    await route.fulfill({ json: response }).catch(() => undefined);
  });
  await prepare(page);
  const panel = await start(page, true);
  await selectTaskPace(panel, 'each-candidate');
  planner.resolve();
  await expect(panel).toHaveAttribute('data-general-image-phase', 'held');
  await expect(panel).toHaveAttribute('data-general-image-hold', 'held');
  expect(critics).toBe(0);
  await page.getByRole('button', { name: COPY.keep, exact: true }).click();
  await expect.poll(() => nativeStatus(page)).toEqual({ layers: 2, visible: 2, hidden: 0, undo: 1, redo: 0 });
  await page.locator('[data-agent-run-topbar-shortcut]').focus();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => nativeStatus(page)).toEqual({ layers: 1, visible: 1, hidden: 0, undo: 0, redo: 1 });
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(() => nativeStatus(page)).toEqual({ layers: 2, visible: 2, hidden: 0, undo: 1, redo: 0 });
});

test('the task takes over Ask with one task surface and restores parent navigation and focus when closed', async ({ page }) => {
  const panel = await prepare(page);
  const host = page.locator('[data-creative-partner-host="true"]');
  await expect(panel).toHaveCount(1);
  await expect(host.locator('[data-ask-composer-band="true"]')).toHaveCount(0);
  await expect(host.getByRole('navigation', { name: ASK_COPY.bodyNavigation, exact: true })).toHaveCount(0);
  await expect(host.getByRole('button', { name: SETUP_COPY.enterAddress, exact: true })).toHaveCount(0);
  await panel.getByRole('button', { name: COPY.close, exact: true }).click();
  // ASK6: with no kept connection the engine line's button is Enter Address, and focus returns to it.
  const launch = host.getByRole('button', { name: SETUP_COPY.enterAddress, exact: true });
  await expect(launch).toBeVisible();
  await expect(launch).toBeFocused();
  await expect(host.locator('[data-ask-composer-band="true"]')).toHaveCount(1);
  // ASK1/ASK6: before a first request the switcher is restored inside Ask's one More Options disclosure below the box.
  await expect(host.locator('[data-ask-header-options="true"] nav')).toHaveCount(1);
});


test('engine result wording, draft review and same-request corrections at desktop sizes', async ({ page }, testInfo) => {
  const review = deferred<void>();
  const corrected = deferred<void>();
  const turns: GeneralImageModelRequest[] = [];
  let criticEntered = false;
  const verdict = 'The candidate visibly adds a red balloon beside her, while preserving the portrait and background.';
  await page.route(`${worker}/v1/**`, async route => {
    const path = new URL(route.request().url()).pathname;
    let response: unknown = { ok: true };
    if (path === '/v1/status') response = status;
    if (path === '/v1/delivery-gate/status') response = deliveryGateWithoutSegmentation;
    if (path.endsWith('/turn')) {
      const request = route.request().postDataJSON() as GeneralImageModelRequest;
      turns.push(request);
      if (request.role === 'critic') { criticEntered = true; await review.promise; response = { kind: 'critique', verdict: 'accept', summary: verdict, issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [] }; }
      else {
        if (turns.length > 2) await corrected.promise;
        response = { kind: 'experiment', program: 'def edit(images, context): return {}', explanation: 'Add the balloon.', requirementIds: ['req-1'] };
      }
      response = withModelReceipt(request, response);
    }
    if (path.endsWith('/experiment')) {
      const request = route.request().postDataJSON() as GeneralImageExperimentRequest;
      response = { kind: 'candidate', pixels: changedFixturePixels(request.assets.find(asset => asset.role === 'source')!), report: { summary: 'Added a red balloon beside her.', measurements: {} } };
    }
    await route.fulfill({ json: response });
  });
  await prepare(page, 640, 420);
  const panel = await start(page, true, 'Add a red balloon beside her.');
  await expect.poll(() => criticEntered).toBe(true);
  const before = await nativeStatus(page);
  for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
    await page.setViewportSize(viewport);
    await expect(panel.locator('[data-general-image-review-advice]')).toHaveText(CANVAS_RESULT_COPY.checkingDraft);
    await expect(page.getByRole('button', { name: COPY.keep, exact: true })).toBeEnabled();
    await page.screenshot({ path: testInfo.outputPath(`working-${viewport.width}x${viewport.height}.png`), animations: 'disabled' });
  }
  review.resolve();
  const headline = panel.locator('[data-general-image-result-headline]');
  await expect(headline).toHaveText('Added a red balloon beside her, while preserving the portrait and background.');
  for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
    await page.setViewportSize(viewport);
    await page.screenshot({ path: testInfo.outputPath(`result-${viewport.width}x${viewport.height}.png`), animations: 'disabled' });
  }
  const details = panel.locator('[data-general-image-details]');
  await expect(details).toContainText(verdict);
  await expect(panel.locator('[data-general-image-stage-timing]')).toContainText('Planning + editing');
  await details.locator(':scope > summary').click();
  await page.getByRole('button', { name: CANVAS_RESULT_COPY.tryAgain, exact: true }).click();
  const reasons = panel.getByRole('group', { name: CANVAS_RESULT_COPY.reasons });
  await expect(reasons.getByRole('button', { name: GENERAL_IMAGE_TRY_AGAIN_REASONS[0]!.label })).toBeFocused();
  for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
    await page.setViewportSize(viewport);
    await expect(reasons.getByRole('textbox', { name: CANVAS_RESULT_COPY.correction })).toBeVisible();
    expect(await headline.evaluate(element => element.nextElementSibling?.getAttribute('role'))).toBe('group');
    await page.screenshot({ path: testInfo.outputPath(`retry-${viewport.width}x${viewport.height}.png`), animations: 'disabled' });
  }
  await reasons.getByRole('button', { name: GENERAL_IMAGE_TRY_AGAIN_REASONS[0]!.label }).press('Enter');
  await expect.poll(() => turns.length).toBe(3);
  expect(turns[2]!.taskId).toBe(turns[0]!.taskId);
  expect(turns[2]!.maxModelCostMicros).toBe(turns[0]!.maxModelCostMicros);
  expect(JSON.stringify(turns[2])).toContain(GENERAL_IMAGE_TRY_AGAIN_REASONS[0]!.text);
  expect(await nativeStatus(page)).toEqual(before);
  await page.getByRole('button', { name: CANVAS_RESULT_COPY.stop, exact: true }).click();
  corrected.resolve();
});

for (const reviewTiming of ['keep-first', 'accept-first', 'concern-first'] as const) {
  test(`engine Keep on arrival: ${reviewTiming}`, async ({ page }, testInfo) => {
    const review = deferred<void>();
    let criticEntered = false;
    let cancelled = 0;
    const turns: GeneralImageModelRequest[] = [];
    const concern = 'The edge near the hair looks rough.';
    const advice = reviewTiming === 'concern-first' ? concern : 'Looks right.';
    await page.route(`${worker}/v1/**`, async route => {
      const path = new URL(route.request().url()).pathname;
      let response: unknown = { ok: true };
      if (path === '/v1/status') response = status;
      if (path === '/v1/delivery-gate/status') response = deliveryGateWithoutSegmentation;
      if (path === '/v1/cancel') cancelled += 1;
      if (path.endsWith('/turn')) {
        const request = route.request().postDataJSON() as GeneralImageModelRequest;
        turns.push(request);
        if (request.role === 'critic') {
          criticEntered = true;
          await review.promise;
          response = { kind: 'critique', verdict: reviewTiming === 'concern-first' ? 'uncertain' : 'accept', ...(reviewTiming === 'concern-first' ? { uncertainReason: 'insufficient-evidence' } : {}), summary: advice, issues: [], metRequirementIds: reviewTiming === 'concern-first' ? [] : ['req-1'], unmetRequirementIds: [] };
        } else response = { kind: 'experiment', program: 'def edit(images, context): return {}', explanation: 'Make the edit.', requirementIds: ['req-1'] };
        response = withModelReceipt(request, response);
      }
      if (path.endsWith('/experiment')) {
        const request = route.request().postDataJSON() as GeneralImageExperimentRequest;
        response = { kind: 'candidate', pixels: changedFixturePixels(request.assets.find(asset => asset.role === 'source')!), report: { summary: 'Made the edit.', measurements: {} } };
      }
      await route.fulfill({ json: response }).catch(() => undefined);
    });
    try {
      await page.setViewportSize({ width: 1440, height: 900 });
      await prepare(page, 640, 420);
      const panel = await start(page, true);
      await expect.poll(() => criticEntered).toBe(true);
      const before = await nativeStatus(page);
      const bar = page.locator('[data-general-image-canvas-result-bar]');
      const keep = bar.getByRole('button', { name: COPY.keep, exact: true });
      await expect(keep).toBeEnabled();
      await expect(panel.locator('[data-general-image-review-advice]')).toHaveText(CANVAS_RESULT_COPY.checkingDraft);
      expect(before.undo).toBe(0);
      await page.screenshot({ path: testInfo.outputPath(`${reviewTiming}-checking-1440x900.png`), animations: 'disabled' });
      if (reviewTiming !== 'keep-first') {
        review.resolve();
        if (reviewTiming === 'accept-first') {
          // An accepted review appears in the result headline itself rather than duplicating as a "Checked: …" advice line.
          await expect(panel.locator('[data-general-image-result-headline]')).toHaveText(advice);
          await expect(panel.locator('[data-general-image-review-advice]')).toHaveCount(0);
        } else {
          await expect(panel.locator('[data-general-image-review-advice]')).toHaveText(CANVAS_RESULT_COPY.checked(advice));
        }
        await expect(keep).toBeEnabled();
        await expect(page.locator('[data-contextual-action-bar="true"]')).toHaveCount(0);
        expect(await nativeStatus(page)).toEqual(before);
        await page.screenshot({ path: testInfo.outputPath(`${reviewTiming}-advice-1440x900.png`), animations: 'disabled' });
      }
      await keep.click();
      await expect.poll(() => nativeStatus(page)).toEqual({ layers: before.layers + 1, visible: before.visible + 1, hidden: 0, undo: before.undo + 1, redo: 0 });
      if (reviewTiming === 'keep-first') await expect.poll(() => cancelled).toBe(1);
      await page.screenshot({ path: testInfo.outputPath(`${reviewTiming}-kept-1440x900.png`), animations: 'disabled' });
      await page.locator('[data-agent-run-topbar-shortcut]').focus();
      await page.keyboard.press('ControlOrMeta+z');
      await expect.poll(() => nativeStatus(page)).toEqual({ ...before, redo: 1 });
      expect(turns).toHaveLength(2);
      expect(turns[1]!.maxModelCostMicros).toBe(turns[0]!.maxModelCostMicros);
      expect(turns[1]!.maxImageCostMicros).toBe(turns[0]!.maxImageCostMicros);
      await expect(panel).toHaveAttribute('data-general-image-phase', 'published');
    } finally { review.resolve(); }
  });
}

test('on-photo engine wait pill, emerging NDJSON partial previews, left-to-right reveal wipe, and Keep', async ({ page }, testInfo) => {
  const plannerHold = deferred<void>();
  const criticHold = deferred<void>();
  let plannerEntered = false;
  const assignments = new Map<string, { allowanceMicros: number; settledMicros: number }>();
  const wholePhotoGrants = new Set<string>();
  const ledgerSnapshot = (assignmentId: string) => {
    const record = assignments.get(assignmentId);
    if (!record) return null;
    return {
      assignmentId,
      allowanceMicros: record.allowanceMicros,
      settledMicros: record.settledMicros,
      heldMicros: 0,
      unconfirmedMicros: 0,
      remainingMicros: Math.max(0, record.allowanceMicros - record.settledMicros),
      calls: [],
    };
  };
  const workerWithPainter = {
    ...status,
    imageService: { executionRevision: 'openai-image-png-v4', provider: 'openai', model: 'gpt-image-2.5-sunburst', maxCostMicrosPerCall: 250_000 },
    generativeReview: { version: 'general-image-generative-review-v1', executionRevision: 'direct-expert-generative-review-v1', ready: true },
  };
  await page.addInitScript(() => {
    const originalFetch = window.fetch.bind(window);
    const state = {
      accept: null as string | null,
      source: null as { width: number; height: number; rgbaBase64: string } | null,
      requestKey: null as string | null,
      controller: null as ReadableStreamDefaultController<Uint8Array> | null,
      enqueue(line: unknown) {
        this.controller?.enqueue(new TextEncoder().encode(`${JSON.stringify(line)}\n`));
      },
      close() {
        this.controller?.close();
      },
    };
    Object.assign(window, { __engineLivePartialStream: state });
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const parsedUrl = new URL(url, window.location.origin);
      if (parsedUrl.origin === 'http://127.0.0.1:48732' && parsedUrl.pathname === '/v1/image-edit') {
        const headers = new Headers(init?.headers);
        state.accept = headers.get('Accept');
        const body = typeof init?.body === 'string' ? JSON.parse(init.body) as { taskId?: string; intentEpoch?: number; source: { width: number; height: number; rgbaBase64: string } } : null;
        state.source = body?.source ?? null;
        state.requestKey = body?.taskId !== undefined && body?.intentEpoch !== undefined ? `${body.taskId}:${String(body.intentEpoch)}` : null;
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            state.controller = controller;
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8' },
        });
      }
      return originalFetch(input, init);
    };
  });
  await page.route(`${worker}/v1/**`, async route => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    let response: unknown = { ok: true };
    if (path === '/v1/status') response = workerWithPainter;
    if (path === '/v1/delivery-gate/status') response = deliveryGateWithoutSegmentation;
    if (path === '/v1/spend/ledger') {
      const assignmentId = url.searchParams.get('assignmentId');
      response = {
        version: GENERAL_IMAGE_PROTOCOL,
        ledgerState: 'ready',
        assignment: assignmentId ? ledgerSnapshot(assignmentId) : null,
        unconfirmed: [],
      };
    }
    if (path === '/v1/spend/allowance') {
      const body = route.request().postDataJSON() as { assignmentId: string; allowanceMicros: number };
      const existing = assignments.get(body.assignmentId);
      assignments.set(body.assignmentId, {
        allowanceMicros: body.allowanceMicros,
        settledMicros: existing?.settledMicros ?? 0,
      });
      response = {
        version: GENERAL_IMAGE_PROTOCOL,
        assignment: ledgerSnapshot(body.assignmentId),
        unconfirmed: [],
      };
    }
    if (path === '/v1/edit-scope/whole-photo') {
      const body = route.request().postDataJSON() as { taskId: string; turnId: number };
      wholePhotoGrants.add(`${body.taskId}:${String(body.turnId)}`);
      response = {
        version: GENERAL_IMAGE_PROTOCOL,
        taskId: body.taskId,
        turnId: body.turnId,
        grantedBy: 'user-click',
        expiresAt: Date.now() + 60_000,
      };
    }
    if (path.endsWith('/turn')) {
      const request = route.request().postDataJSON() as GeneralImageModelRequest;
      if (request.role === 'planner') {
        plannerEntered = true;
        await plannerHold.promise;
        response = {
          kind: 'image-edit',
          prompt: 'Add a red balloon floating beside her.',
          sourceAssetId: 'source',
          maskAssetId: null,
          explanation: 'Paint the red balloon.',
          requirementIds: ['req-1'],
        };
      } else {
        await criticHold.promise;
        response = { kind: 'critique', verdict: 'accept', summary: 'Added a red balloon.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [] };
      }
      response = withModelReceipt(request, response);
    }
    await route.fulfill({ json: response }).catch(() => undefined);
  });

  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await prepare(page, 120, 90);
    const panel = page.locator('[data-general-image-task="true"]');
    await panel.getByRole('textbox', { name: SETUP_COPY.goal, exact: true }).fill('Add a red balloon floating beside her.');
    await panel.getByLabel(SETUP_COPY.pairingAddress, { exact: true }).fill(pairing);
    await panel.getByRole('button', { name: SETUP_COPY.checkWorker, exact: true }).click();
    await panel.getByRole('button', { name: SETUP_COPY.useCurrentPhoto, exact: true }).click();
    await panel.getByRole('checkbox', { name: SETUP_COPY.previews, exact: false }).check();
    await panel.getByRole('checkbox', { name: SETUP_COPY.imageServiceConsent, exact: true }).check();
    await panel.getByRole('button', { name: COPY.start, exact: true }).click();

    await expect(panel.locator('[data-general-image-action-bar] input')).toBeVisible();
    const before = await nativeStatus(page);
    const pill = page.locator('[data-general-image-photo-pill]');
    // The held planner request is stable; capture and status checks can finish between separate pill assertions.
    await expect.poll(() => plannerEntered).toBe(true);
    await expect(pill).toHaveAttribute('data-general-image-photo-pill', 'planning');
    await expect(pill).toContainText(CANVAS_RESULT_COPY.photoStep.planning);
    await expect(pill).toContainText(CANVAS_RESULT_COPY.expectedFirstRun);
    await expect(page.locator('[data-general-image-photo-sheen="full"]')).toBeVisible();

    plannerHold.resolve();
    // Whole-photo image-model edits require the person's explicit click for this turn before any image call runs (ADR 0163).
    const authorizeWholePhoto = panel.getByRole('button', { name: PIXEL_LOCK_COPY.showAreaWholePhotoOption, exact: true });
    await expect(authorizeWholePhoto).toBeVisible();
    expect(wholePhotoGrants.size).toBe(0);
    expect(await page.evaluate(() => Boolean((window as unknown as { __engineLivePartialStream: { controller: unknown } }).__engineLivePartialStream.controller))).toBe(false);
    await authorizeWholePhoto.click();

    await expect(pill).toHaveAttribute('data-general-image-photo-pill', 'painting');
    await expect(pill).toContainText(CANVAS_RESULT_COPY.photoStep.painting);
    await expect.poll(() => page.evaluate(() => (window as unknown as { __engineLivePartialStream: { controller: unknown; accept: string | null } }).__engineLivePartialStream.accept)).toBe('application/x-ndjson, application/json');
    await expect.poll(() => page.evaluate(() => Boolean((window as unknown as { __engineLivePartialStream: { controller: unknown } }).__engineLivePartialStream.controller))).toBe(true);
    const requestKey = await page.evaluate(() => (window as unknown as { __engineLivePartialStream: { requestKey: string | null } }).__engineLivePartialStream.requestKey);
    expect(requestKey).not.toBeNull();
    expect(wholePhotoGrants.has(requestKey!)).toBe(true);

    // Emit partial 0 and verify changed pixels shimmer on the sharp photo without any Keep button or document mutation.
    await page.evaluate(() => {
      const stream = (window as unknown as { __engineLivePartialStream: { source: { width: number; height: number; rgbaBase64: string }; enqueue: (line: unknown) => void } }).__engineLivePartialStream;
      const raw = Uint8Array.from(atob(stream.source.rgbaBase64), ch => ch.charCodeAt(0));
      for (let i = 0; i < raw.length / 2; i += 4) { raw[i] = 210; raw[i + 1] = 60; raw[i + 2] = 60; }
      let binary = '';
      for (let i = 0; i < raw.length; i += 1) binary += String.fromCharCode(raw[i]!);
      stream.enqueue({ kind: 'partial', index: 0, total: 2, pixels: { width: stream.source.width, height: stream.source.height, rgbaBase64: btoa(binary) } });
    });
    const partialLayer = page.locator('[data-general-image-partial-preview="0"]');
    await expect(partialLayer).toBeVisible();
    await expect(partialLayer.locator('img')).toHaveCSS('filter', 'none');
    await expect(partialLayer.locator('[data-general-image-partial-support="changed"]')).toBeVisible();
    await expect(page.locator('[data-general-image-photo-sheen="full"]')).toHaveCount(0);
    await expect(page.locator('[data-general-image-photo-sheen="changed"]')).toBeVisible();
    // The mask is an object URL. This build's policy lets images load one but refuses fetch() of one, so the mask is
    // read the way the page uses it: decoded as an image. A revoked URL would fail the decode.
    const support = await partialLayer.locator('[data-general-image-partial-support="changed"]').evaluate(async element => {
      const maskImage = (element as HTMLElement).style.maskImage;
      const image = new Image();
      image.src = maskImage.slice(maskImage.indexOf('"') + 1, maskImage.lastIndexOf('"'));
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      return { width: canvas.width, height: canvas.height, data: Array.from(context.getImageData(0, 0, canvas.width, canvas.height).data) };
    });
    expect([support.width, support.height]).toEqual([120, 90]);
    expect(support.data[3]).toBe(255);
    expect(support.data[support.data.length - 1]).toBe(0);

    await expect(page.locator('[data-general-image-canvas-result-bar]')).toHaveCount(0);
    await expect(page.getByRole('button', { name: COPY.keep, exact: true })).toHaveCount(0);
    expect(await nativeStatus(page)).toEqual(before);

    // Emit partial 1 and verify its changed-pixel treatment stays in place.
    await page.evaluate(() => {
      const stream = (window as unknown as { __engineLivePartialStream: { source: { width: number; height: number; rgbaBase64: string }; enqueue: (line: unknown) => void } }).__engineLivePartialStream;
      const raw = Uint8Array.from(atob(stream.source.rgbaBase64), ch => ch.charCodeAt(0));
      for (let i = 0; i < raw.length / 2; i += 4) { raw[i] = 235; raw[i + 1] = 45; raw[i + 2] = 45; }
      let binary = '';
      for (let i = 0; i < raw.length; i += 1) binary += String.fromCharCode(raw[i]!);
      stream.enqueue({ kind: 'partial', index: 1, total: 2, pixels: { width: stream.source.width, height: stream.source.height, rgbaBase64: btoa(binary) } });
    });
    await expect(page.locator('[data-general-image-partial-preview="1"] img')).toHaveCSS('filter', 'none');

    // Complete the stream and verify the result wipes in, suppresses the wait overlay, and Keeps cleanly on arrival.
    await page.evaluate(() => {
      const stream = (window as unknown as { __engineLivePartialStream: { source: { width: number; height: number; rgbaBase64: string }; enqueue: (line: unknown) => void; close: () => void } }).__engineLivePartialStream;
      const raw = Uint8Array.from(atob(stream.source.rgbaBase64), ch => ch.charCodeAt(0));
      for (let i = 0; i < raw.length; i += 4) { raw[i] = 245; raw[i + 1] = 35; raw[i + 2] = 35; }
      let binary = '';
      for (let i = 0; i < raw.length; i += 1) binary += String.fromCharCode(raw[i]!);
      stream.enqueue({
        kind: 'result',
        result: {
          pixels: { width: stream.source.width, height: stream.source.height, rgbaBase64: btoa(binary) },
          summary: 'Added a red balloon.',
          measurements: {},
          chargedMicros: 250_000,
          costStatus: 'upper-bound',
        },
      });
      stream.close();
    });

    const reveal = page.locator('[data-general-image-reveal]');
    await expect(reveal).toBeVisible();
    await expect(page.locator('[data-general-image-partial-preview]')).toHaveCount(0);
    await expect(page.locator('[data-general-image-photo-pill]')).toHaveCount(0);
    await expect.poll(() => reveal.getAttribute('data-general-image-reveal')).toBe('settled');

    const bar = page.locator('[data-general-image-canvas-result-bar]');
    const keep = bar.getByRole('button', { name: COPY.keep, exact: true });
    await expect(keep).toBeEnabled();
    await page.screenshot({ path: testInfo.outputPath('engine-live-arrived-1440x900.png'), animations: 'disabled' });

    await keep.click();
    await expect.poll(() => nativeStatus(page)).toEqual({
      layers: before.layers + 1,
      visible: before.visible + 1,
      hidden: 0,
      undo: before.undo + 1,
      redo: 0,
    });
    await expect(panel).toHaveAttribute('data-general-image-phase', 'published');
  } finally {
    plannerHold.resolve();
    criticHold.resolve();
  }
});
