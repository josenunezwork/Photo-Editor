import { expectCompactEngineResult } from './engine-result-layout-fixtures';
import { expect, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { candidateFixtureOutcomes, candidateFixtureResult, candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { GENERAL_IMAGE_SETUP_COPY as SETUP } from '@/ui/automation/agentRun/generalImage/generalImageSetupCopy';
import { GENERAL_IMAGE_COPY as COPY } from '@/ui/automation/agentRun/generalImage/generalImageCopy';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as RESULT } from '@/ui/automation/agentRun/generalImage/generalImageCanvasResultCopy';
import { GENERAL_IMAGE_CANDIDATE_COPY as OPTIONS } from '@/ui/automation/agentRun/generalImage/generalImageCandidateCopy';
import { GENERAL_IMAGE_DELIVERY_GATE_SCHEMA } from '@/lib/automation/generalImage/deliveryGateTypes';

export async function exerciseEngineCandidates(page: Page, options: Readonly<{ photo?: string; screenshot?: string; expectCaptureRefusal?: boolean }> = {}) {
  let planner: GeneralImageModelRequest;
  let imageCalls = 0;
  let activeAssignmentId: string | null = null;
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
  await page.route('http://127.0.0.1:48732/v1/**', async route => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const reply = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (path === '/v1/status') { await reply(candidateFixtureStatus); return; }
    if (path === '/v1/delivery-gate/status') { await reply({ version: GENERAL_IMAGE_DELIVERY_GATE_SCHEMA, ready: false, segmentation: null, gateVersion: 1 }); return; }
    if (path === '/v1/spend/ledger') {
      const assignmentId = url.searchParams.get('assignmentId');
      await reply({
        version: GENERAL_IMAGE_PROTOCOL,
        ledgerState: 'ready',
        assignment: assignmentId ? ledgerSnapshot(assignmentId) : null,
        unconfirmed: [],
      });
      return;
    }
    if (path === '/v1/spend/allowance') {
      const body = route.request().postDataJSON() as { assignmentId: string; allowanceMicros: number };
      activeAssignmentId = body.assignmentId;
      const existing = assignments.get(body.assignmentId);
      assignments.set(body.assignmentId, {
        allowanceMicros: body.allowanceMicros,
        settledMicros: existing?.settledMicros ?? 0,
      });
      await reply({
        version: GENERAL_IMAGE_PROTOCOL,
        assignment: ledgerSnapshot(body.assignmentId),
        unconfirmed: [],
      });
      return;
    }
    if (path === '/v1/edit-scope/whole-photo') {
      const body = route.request().postDataJSON() as { taskId: string; turnId: number };
      wholePhotoGrants.add(`${body.taskId}:${String(body.turnId)}`);
      await reply({
        version: GENERAL_IMAGE_PROTOCOL,
        taskId: body.taskId,
        turnId: body.turnId,
        grantedBy: 'user-click',
        expiresAt: Date.now() + 60_000,
      });
      return;
    }
    if (path === '/v1/turn') {
      planner = route.request().postDataJSON();
      await reply(generalImageTestTurn(planner, { kind: 'image-edit', sourceAssetId: 'source', maskAssetId: null, prompt: 'Make the photo warmer', explanation: 'Warm the photo' })); return;
    }
    if (path === '/v1/image-variants') {
      const request = route.request().postDataJSON();
      expect(wholePhotoGrants.has(`${request.taskId}:${String(request.intentEpoch)}`)).toBe(true);
      expect(request.humanSelection).toBe(true); expect(request.variants).toHaveLength(3);
      imageCalls++;
      const outcomes = await candidateFixtureOutcomes(request, planner!);
      if (activeAssignmentId) {
        const record = assignments.get(activeAssignmentId);
        if (record) record.settledMicros += outcomes.length * request.maxCostMicrosPerCall;
      }
      const lines = outcomes.map(outcome => JSON.stringify({ outcome }));
      lines.push(JSON.stringify({ result: candidateFixtureResult(request, outcomes) }));
      await route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: lines.join('\n') + '\n' }); return;
    }
    if (path === '/v1/image-variants/finish') { await reply({ ...route.request().postDataJSON(), finished: true }); return; }
    if (path === '/v1/cancel') { await reply({ cancelled: true }); return; }
    await reply({ retired: true });
  });
  await page.addInitScript(() => { localStorage.clear(); sessionStorage.clear(); });
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => window.gimpshopAutomation?.readiness.state)).toBe('ready');
  const png = new PNG({ width: 80, height: 60 });
  for (let i = 0; i < png.data.length; i += 4) png.data.set([90, 110, 130, 255], i);
  const fileInput = page.locator('input[type="file"][accept^=".gimpshoproj"][accept*="image/png"]');
  await fileInput.setInputFiles(options.photo ?? { name: 'Photo.png', mimeType: 'image/png', buffer: PNG.sync.write(png) });
  await expect.poll(() => page.evaluate(() => window.gimpshopAutomation!.getStatus().structure.layerCount)).toBe(1);
  await page.locator('[data-agent-run-topbar-shortcut]').click();
  const ask = page.locator('[data-creative-partner-host="true"]');
  await expect(ask.locator('[data-ask-composer]')).toBeVisible();
  // The option count lives inside More Options, so open it before choosing three options.
  await ask.getByText(ASK_COPY.moreOptions, { exact: true }).click();
  const choose = ask.getByRole('group', { name: OPTIONS.optionsLabel });
  await expect(choose.getByRole('button', { name: '1', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await choose.getByRole('button', { name: '3', exact: true }).click();
  await expect(ask.getByText(OPTIONS.unknownCost, { exact: true })).toBeVisible();
  await ask.getByRole('button', { name: SETUP.enterAddress, exact: true }).click();
  const panel = page.locator('[data-general-image-task="true"]');
  await panel.getByRole('textbox', { name: SETUP.goal, exact: true }).fill('Make the photo warmer');
  await panel.getByLabel(SETUP.pairingAddress, { exact: true }).fill(`http://127.0.0.1:48732/#${'a'.repeat(64)}`);
  await panel.getByRole('button', { name: SETUP.checkWorker, exact: true }).click();
  await expect(panel.locator('[data-general-image-engine-status]')).toHaveAttribute('data-general-image-engine-status', 'connected');
  await panel.getByRole('button', { name: SETUP.useCurrentPhoto, exact: true }).click();
  if (options.expectCaptureRefusal) {
    await expect(panel.getByRole('button', { name: COPY.start, exact: true })).toBeDisabled();
    if (options.screenshot) await page.screenshot({ path: options.screenshot });
    expect(imageCalls).toBe(0); return;
  }
  await panel.getByRole('checkbox', { name: SETUP.previews, exact: false }).check();
  await panel.getByRole('checkbox', { name: SETUP.imageServiceConsent, exact: true }).check();
  await panel.getByLabel(SETUP.maximumCost, { exact: true }).fill('0.29');
  await expect(panel.getByRole('button', { name: COPY.start, exact: true })).toBeDisabled();
  expect(imageCalls).toBe(0);
  await panel.getByLabel(SETUP.maximumCost, { exact: true }).fill('0.80');
  const before = await page.evaluate(() => window.gimpshopAutomation!.getStatus());
  await panel.getByRole('button', { name: COPY.start, exact: true }).click();
  // Whole-photo image-model edits require the person's explicit click for this turn before any image call runs (ADR 0163).
  const authorizeWholePhoto = panel.getByRole('button', { name: PIXEL_LOCK_COPY.showAreaWholePhotoOption, exact: true });
  await expect(authorizeWholePhoto).toBeVisible();
  expect(imageCalls).toBe(0);
  await authorizeWholePhoto.click();
  const result = page.locator('[data-general-image-canvas-result]');
  await expect(result).toBeVisible();
  const strip = result.getByRole('group', { name: OPTIONS.filmstrip });
  await expect(strip.getByRole('button', { name: OPTIONS.option(3), exact: true })).toBeVisible();
  await expectCompactEngineResult(page);
  expect(imageCalls).toBe(1);
  expect((await page.evaluate(() => window.gimpshopAutomation!.getStatus())).history.undoCount).toBe(before.history.undoCount);
  await strip.getByRole('button', { name: OPTIONS.option(1), exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(strip.getByRole('button', { name: OPTIONS.option(2), exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('3');
  await expect(strip.getByRole('button', { name: OPTIONS.option(3), exact: true })).toHaveAttribute('aria-pressed', 'true');
  const shown = await result.locator('img').first().getAttribute('src');
  await strip.getByRole('button', { name: OPTIONS.option(1), exact: true }).hover();
  await expect.poll(() => result.locator('img').first().getAttribute('src')).not.toBe(shown);
  const beforeButton = result.getByRole('button', { name: RESULT.before, exact: true });
  await beforeButton.focus(); await page.keyboard.down('Space');
  await expect(result.locator('img').first()).toHaveCSS('clip-path', 'inset(0px 0px 0px 100%)');
  await page.keyboard.up('Space');
  await result.getByRole('button', { name: OPTIONS.tryMore, exact: true }).click();
  await expect.poll(() => imageCalls).toBe(2);
  await expect(result.getByRole('button', { name: OPTIONS.option(3), exact: true })).toBeVisible();
  await expect(result.getByRole('button', { name: OPTIONS.tryMore, exact: true })).toBeDisabled();
  await result.getByRole('button', { name: OPTIONS.option(2), exact: true }).click();
  await expect(result.getByRole('button', { name: OPTIONS.option(2), exact: true })).toHaveAttribute('aria-pressed', 'true');
  if (options.screenshot) await page.screenshot({ path: options.screenshot });
  await result.getByRole('button', { name: COPY.keep, exact: true }).click();
  await expect(result).toHaveCount(0);
  const kept = await page.evaluate(() => window.gimpshopAutomation!.getStatus());
  expect(kept.history.undoCount).toBe(before.history.undoCount + 1);
  expect(kept.structure.layerCount).toBe(before.structure.layerCount + 1);
  await page.locator('[data-agent-run-topbar-shortcut]').focus();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => page.evaluate(() => window.gimpshopAutomation!.getStatus().history.undoCount)).toBe(before.history.undoCount);
  const undone = await page.evaluate(() => window.gimpshopAutomation!.getStatus());
  expect(undone.structure.layerCount).toBe(before.structure.layerCount);
}
