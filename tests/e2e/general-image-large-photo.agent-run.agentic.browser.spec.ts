import fs from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import {
  candidateFixtureResult,
  candidateFixtureStatus,
} from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { digestGeneralImageImageServiceContext } from '@/lib/automation/generalImage/imageServiceContext';
import {
  type GeneralImageImageVariantOutcome,
  type GeneralImageImageVariantsRequest,
} from '@/lib/automation/generalImage/imageVariantTypes';
import { digestGeneralImagePixels } from '@/lib/automation/generalImage/pixelDigest';
import {
  decodeGeneralImagePixels,
  encodeGeneralImagePixels,
} from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_DELIVERY_GATE_SCHEMA } from '@/lib/automation/generalImage/deliveryGateTypes';
import {
  GENERAL_IMAGE_LIMITS,
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageExperimentRequest,
  type GeneralImageModelRequest,
} from '@/lib/automation/generalImage/types';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { digestGeneralImageWorkingScope } from '@/lib/automation/generalImage/workingInputProtocol';
import { GENERAL_IMAGE_FOLLOWUP_COPY as FOLLOWUP_COPY } from '@/automationRuntime/generalImage/generalImageFollowupCopy';
import { ASK_AREA_COPY } from '@/ui/automation/agentRun/creative/partner/area/askAreaCopy';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { GENERAL_IMAGE_CANDIDATE_COPY as CANDIDATE_COPY } from '@/ui/automation/agentRun/generalImage/generalImageCandidateCopy';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as RESULT_COPY } from '@/ui/automation/agentRun/generalImage/generalImageCanvasResultCopy';
import { GENERAL_IMAGE_COPY as COPY } from '@/ui/automation/agentRun/generalImage/generalImageCopy';
import { GENERAL_IMAGE_SETUP_COPY as SETUP_COPY } from '@/ui/automation/agentRun/generalImage/generalImageSetupCopy';

const WORKER_ORIGIN = 'http://127.0.0.1:48732';
const PAIRING_ADDRESS = `${WORKER_ORIGIN}/#${'a'.repeat(64)}`;

/**
 * Generates a deterministic 12 MP (4000x3000) procedural photograph with 1-pixel fine micro-detail
 * so untouched regions verify exact native-resolution preservation after Keep and Undo.
 */
function create12MpProceduralPng(): { width: number; height: number; pngBuffer: Buffer; rawRgba: Buffer } {
  const width = 4000;
  const height = 3000;
  const png = new PNG({ width, height, filterType: 0 });
  for (let y = 0; y < height; y += 1) {
    const rowBase = y * width * 4;
    for (let x = 0; x < width; x += 1) {
      const idx = rowBase + x * 4;
      const checker = ((x + y) & 1) === 0 ? 18 : -18;
      png.data[idx] = Math.min(255, Math.max(0, 96 + ((x * 3 + y * 5) & 63) + checker));
      png.data[idx + 1] = Math.min(255, Math.max(0, 112 + ((x * 7 + y * 2) & 63) - checker));
      png.data[idx + 2] = Math.min(255, Math.max(0, 136 + ((x * 5 + y * 3) & 63) + checker));
      png.data[idx + 3] = 255;
    }
  }
  return { width, height, pngBuffer: PNG.sync.write(png), rawRgba: Buffer.from(png.data) };
}

async function quickExportFullPng(page: Page): Promise<PNG> {
  const showPanels = page.getByRole('button', { name: ASK_COPY.showEditorPanels, exact: true });
  if (await showPanels.isVisible().catch(() => false)) {
    await showPanels.click();
  }
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('navigation', { name: 'Application menus' }).getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Quick Export PNG' }).click();
  const download = await downloadPromise;
  const filePath = await download.path();
  expect(filePath).not.toBeNull();
  return PNG.sync.read(fs.readFileSync(filePath!));
}

async function localizedVariantOutcomes(
  request: GeneralImageImageVariantsRequest,
  planner: GeneralImageModelRequest,
): Promise<GeneralImageImageVariantOutcome[]> {
  const sourceSha256 = await digestGeneralImagePixels(request.source);
  const protectionMaskSha256 = request.mask ? await digestGeneralImagePixels(request.mask) : null;
  const serviceContextDigest = await digestGeneralImageImageServiceContext(request.imageService);
  const scopeDigest = await digestGeneralImageWorkingScope({
    taskId: request.taskId,
    intentEpoch: request.intentEpoch,
    width: request.source.width,
    height: request.source.height,
    sourceSha256,
    protectionMaskSha256,
    serviceContextDigest,
    goal: planner.goal,
    userDirections: planner.userDirections,
    requirements: planner.requirements.map(({ id, text, proof }) => ({
      id,
      text,
      ...(proof ? { proof } : {}),
    })),
  });

  const src = decodeGeneralImagePixels(request.source)!;
  const w = request.source.width;
  const h = request.source.height;
  const patchX0 = Math.floor(w * 0.25);
  const patchX1 = Math.floor(w * 0.55);
  const patchY0 = Math.floor(h * 0.25);
  const patchY1 = Math.floor(h * 0.55);

  return Promise.all(
    request.variants.map(async (_, ordinal): Promise<GeneralImageImageVariantOutcome> => {
      const rgba = new Uint8Array(src);
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          const idx = (y * w + x) * 4;
          if (x >= patchX0 && x < patchX1 && y >= patchY0 && y < patchY1) {
            rgba[idx] = 220 - ordinal * 30;
            rgba[idx + 1] = 150 + ordinal * 25;
            rgba[idx + 2] = 64 + ordinal * 35;
            rgba[idx + 3] = 255;
          } else {
            // Subtle +-1 LSB carrier jitter across untouched regions.
            const jitter = ((x + y) & 1) === 0 ? 1 : -1;
            rgba[idx] = Math.min(255, Math.max(0, rgba[idx]! + jitter));
          }
        }
      }
      const pixels = encodeGeneralImagePixels(w, h, rgba)!;
      const candidatePixelDigest = await digestGeneralImagePixels(pixels);
      return {
        kind: 'candidate',
        receipt: {
          taskId: request.taskId,
          intentEpoch: request.intentEpoch,
          batchId: 'batch-large',
          variantId: `variant-${String(ordinal)}`,
          ordinal,
          reservedMicros: request.maxCostMicrosPerCall,
          retainedMicros: request.maxCostMicrosPerCall,
          dispatch: 'sent',
          dispatchedAt: 0,
          settledAt: 1,
        },
        result: {
          pixels,
          summary: `Edited large photo option ${String(ordinal + 1)}.`,
          measurements: {},
          chargedMicros: request.maxCostMicrosPerCall,
          costStatus: 'upper-bound',
          workingOutput: {
            version: 'general-image-working-input-v1',
            taskId: request.taskId,
            intentEpoch: request.intentEpoch,
            outputId: `output-${String(ordinal)}`,
            kind: 'image-service',
            sourceSha256,
            protectionMaskSha256,
            scopeDigest,
            serviceContextDigest,
            width: pixels.width,
            height: pixels.height,
            candidatePixelDigest,
            candidatePngDigest: 'b'.repeat(64),
            effectiveMaskSha256: protectionMaskSha256,
          },
        },
      };
    }),
  );
}

async function editorStatus(page: Page) {
  return page.evaluate(() => {
    const s = window.gimpshopAutomation!.getStatus();
    return {
      docWidth: s.document?.width ?? 0,
      docHeight: s.document?.height ?? 0,
      layers: s.structure.layerCount,
      undo: s.history.undoCount,
      redo: s.history.redoCount,
    };
  });
}

test('runs a 3-candidate whole-photo engine request with follow-up and strength on a 12 MP photo, discloses resolution, Keeps at full size, and Undoes', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const photo = create12MpProceduralPng();
  let latestPlanner: GeneralImageModelRequest | null = null;
  const sentSources: Array<{ width: number; height: number; kind: string }> = [];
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

  await page.route(`${WORKER_ORIGIN}/v1/**`, async (route) => {
    const url = new URL(route.request().url());
    const pathname = url.pathname;
    const reply = (body: unknown) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'Access-Control-Allow-Origin': '*' },
        body: JSON.stringify(body),
      });

    if (pathname === '/v1/status') {
      await reply(candidateFixtureStatus);
      return;
    }
    if (pathname === '/v1/delivery-gate/status') {
      await reply({
        version: GENERAL_IMAGE_DELIVERY_GATE_SCHEMA,
        ready: false,
        segmentation: null,
        gateVersion: 1,
      });
      return;
    }
    if (pathname === '/v1/spend/ledger') {
      const assignmentId = url.searchParams.get('assignmentId');
      await reply({
        version: GENERAL_IMAGE_PROTOCOL,
        ledgerState: 'ready',
        assignment: assignmentId ? ledgerSnapshot(assignmentId) : null,
        unconfirmed: [],
      });
      return;
    }
    if (pathname === '/v1/spend/allowance') {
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
    if (pathname === '/v1/edit-scope/whole-photo') {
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
    if (pathname.endsWith('/turn')) {
      const req = route.request().postDataJSON() as GeneralImageModelRequest;
      latestPlanner = req;
      if (req.role === 'critic') {
        await reply(
          generalImageTestTurn(req, {
            kind: 'critique',
            verdict: 'accept',
            summary: 'Refinement looks balanced.',
            issues: [],
            ...(req.qualityEvidence
              ? {
                  qualityEvidence: {
                    version: req.qualityEvidence.version,
                    viewSetDigest: req.qualityEvidence.viewSetDigest,
                    findings: [],
                  },
                }
              : {}),
          }),
        );
        return;
      }
      const isFollowup = req.goal !== 'Add a warm golden emblem';
      await reply(
        generalImageTestTurn(
          req,
          isFollowup
            ? {
                kind: 'experiment',
                program: 'def edit(images, context): return images["source"]',
                explanation: 'Nudge the kept candidate.',
              }
            : {
                kind: 'image-edit',
                sourceAssetId: 'source',
                maskAssetId: null,
                prompt: 'Add a warm golden emblem near the upper left.',
                explanation: 'Paint warm emblem.',
              },
        ),
      );
      return;
    }
    if (pathname === '/v1/image-variants') {
      const req = route.request().postDataJSON() as GeneralImageImageVariantsRequest;
      expect(wholePhotoGrants.has(`${req.taskId}:${String(req.intentEpoch)}`)).toBe(true);
      sentSources.push({ width: req.source.width, height: req.source.height, kind: 'image-variants' });
      const outcomes = await localizedVariantOutcomes(req, latestPlanner!);
      if (activeAssignmentId) {
        const record = assignments.get(activeAssignmentId);
        if (record) record.settledMicros += outcomes.length * req.maxCostMicrosPerCall;
      }
      const lines = outcomes.map((outcome) => JSON.stringify({ outcome }));
      lines.push(JSON.stringify({ result: candidateFixtureResult(req, outcomes) }));
      await route.fulfill({
        status: 200,
        contentType: 'application/x-ndjson',
        headers: { 'Access-Control-Allow-Origin': '*' },
        body: `${lines.join('\n')}\n`,
      });
      return;
    }
    if (pathname.endsWith('/experiment')) {
      const req = route.request().postDataJSON() as GeneralImageExperimentRequest;
      const srcAsset = req.assets.find((asset) => asset.role === 'source')!;
      sentSources.push({ width: srcAsset.width, height: srcAsset.height, kind: 'experiment' });
      const bytes = Buffer.from(srcAsset.rgbaBase64, 'base64');
      const cx = Math.floor(srcAsset.width * 0.4);
      const cy = Math.floor(srcAsset.height * 0.4);
      const centerIdx = (cy * srcAsset.width + cx) * 4;
      bytes[centerIdx] = Math.min(255, bytes[centerIdx]! + 15);
      await reply({
        kind: 'candidate',
        pixels: {
          width: srcAsset.width,
          height: srcAsset.height,
          rgbaBase64: bytes.toString('base64'),
        },
        report: { summary: 'Refined emblem warmth.', measurements: {} },
      });
      return;
    }
    if (pathname === '/v1/image-variants/finish') {
      await reply({ ...route.request().postDataJSON(), finished: true });
      return;
    }
    if (pathname === '/v1/cancel') {
      await reply({ cancelled: true });
      return;
    }
    await reply({ retired: true });
  });

  await page.addInitScript(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => window.gimpshopAutomation?.readiness.state)).toBe('ready');

  await page
    .locator('input[type="file"][accept^=".gimpshoproj"][accept*="image/png"]')
    .setInputFiles({ name: 'studio-12mp.png', mimeType: 'image/png', buffer: photo.pngBuffer });
  await expect.poll(() => editorStatus(page)).toEqual({
    docWidth: 4000,
    docHeight: 3000,
    layers: 1,
    undo: 0,
    redo: 0,
  });

  // Open Ask, select 3 candidate options, and pair with the engine.
  await page.locator('[data-agent-run-topbar-shortcut]').click();
  const ask = page.locator('[data-creative-partner-host="true"]');
  await expect(ask.locator('[data-ask-composer="true"]')).toBeVisible();
  // The option count lives inside More Options, so open it before choosing three options.
  await ask.getByText(ASK_COPY.moreOptions, { exact: true }).click();
  await ask.getByRole('group', { name: CANDIDATE_COPY.optionsLabel }).getByRole('button', { name: '3', exact: true }).click();

  await ask.getByRole('button', { name: SETUP_COPY.enterAddress, exact: true }).click();

  const panel = page.locator('[data-general-image-task="true"]');
  await panel.getByRole('textbox', { name: SETUP_COPY.goal, exact: true }).fill('Add a warm golden emblem');
  await panel.getByLabel(SETUP_COPY.pairingAddress, { exact: true }).fill(PAIRING_ADDRESS);
  await panel.getByRole('button', { name: SETUP_COPY.checkWorker, exact: true }).click();
  await expect(panel.locator('[data-general-image-engine-status]')).toHaveAttribute(
    'data-general-image-engine-status',
    'connected',
  );

  // Capture the 12 MP photo — must NOT refuse, and must bound outbound pixels within 3-variant limits.
  await panel.getByRole('button', { name: SETUP_COPY.useCurrentPhoto, exact: true }).click();
  await panel.getByRole('checkbox', { name: SETUP_COPY.previews, exact: false }).check();
  await panel.getByRole('checkbox', { name: SETUP_COPY.imageServiceConsent, exact: true }).check();
  await panel.getByLabel(SETUP_COPY.maximumCost, { exact: true }).fill('0.80');
  await panel.getByRole('button', { name: COPY.start, exact: true }).click();

  // Whole-photo image-model edits require the person's explicit click for this turn before any image call runs (ADR 0163).
  const authorizeWholePhoto = panel.getByRole('button', { name: PIXEL_LOCK_COPY.showAreaWholePhotoOption, exact: true });
  await expect(authorizeWholePhoto).toBeVisible();
  expect(sentSources).toHaveLength(0);
  await authorizeWholePhoto.click();

  const result = page.locator('[data-general-image-canvas-result]');
  await expect(result).toBeVisible();

  // Outbound working copy strictly obeys protocol limits (never more pixels than today's <= 4 MP request sends).
  expect(sentSources.length).toBeGreaterThanOrEqual(1);
  const firstSent = sentSources[0]!;
  expect(firstSent.width * firstSent.height).toBeLessThanOrEqual(GENERAL_IMAGE_LIMITS.maxPixels);
  expect(firstSent.width * firstSent.height * 4).toBeLessThanOrEqual(GENERAL_IMAGE_LIMITS.maxTotalPixels);

  // Honest lower-resolution disclosure appears once in the engine panel.
  await expect(page.locator('[data-general-image-lower-resolution="true"]')).toHaveText(
    RESULT_COPY.lowerResolutionChangedAreas,
  );

  // Switch between the 3 candidates on the filmstrip and exercise Hold-to-see Before.
  const strip = result.getByRole('group', { name: CANDIDATE_COPY.filmstrip });
  await expect(strip.getByRole('button', { name: CANDIDATE_COPY.option(3), exact: true })).toBeVisible();
  await strip.getByRole('button', { name: CANDIDATE_COPY.option(2), exact: true }).click();
  await expect(strip.getByRole('button', { name: CANDIDATE_COPY.option(2), exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  const beforeBtn = result.getByRole('button', { name: RESULT_COPY.before, exact: true });
  await beforeBtn.focus();
  await page.keyboard.down('Space');
  await expect(result.locator('img').first()).toHaveCSS('clip-path', 'inset(0px 0px 0px 100%)');
  await page.keyboard.up('Space');

  // Exercise follow-up refinement and Result strength slider without writing History.
  const followups = panel.locator('[data-general-image-followups]');
  await expect(followups).toBeVisible();
  await followups.getByRole('button', { name: new RegExp(`^${FOLLOWUP_COPY.detail}`) }).click();
  await expect(followups.getByRole('button', { name: FOLLOWUP_COPY.step(2), exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const strengthSlider = followups.getByRole('slider', { name: FOLLOWUP_COPY.strength });
  await strengthSlider.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(strengthSlider).toHaveValue('99');
  expect((await editorStatus(page)).undo).toBe(0);

  // Keep commits one History entry at full 4000x3000 document size.
  await result.getByRole('button', { name: COPY.keep, exact: true }).click();
  await expect.poll(() => editorStatus(page)).toEqual({
    docWidth: 4000,
    docHeight: 3000,
    layers: 2,
    undo: 1,
    redo: 0,
  });

  // Export the full 4000x3000 composite and verify both the edited emblem and zero-delta untouched 12 MP detail.
  const keptPng = await quickExportFullPng(page);
  expect(keptPng.width).toBe(4000);
  expect(keptPng.height).toBe(3000);
  const editedCenterIdx = (1200 * 4000 + 1600) * 4;
  expect(Math.abs(keptPng.data[editedCenterIdx]! - photo.rawRgba[editedCenterIdx]!)).toBeGreaterThan(25);

  let maxUntouchedDelta = 0;
  let checkedUntouchedPixels = 0;
  for (let y = 0; y < 3000; y += 4) {
    for (let x = 0; x < 4000; x += 4) {
      if (x < 2450 && y < 1850) continue;
      checkedUntouchedPixels += 1;
      const idx = (y * 4000 + x) * 4;
      for (let c = 0; c < 4; c += 1) {
        const d = Math.abs(keptPng.data[idx + c]! - photo.rawRgba[idx + c]!);
        if (d > maxUntouchedDelta) maxUntouchedDelta = d;
      }
    }
  }
  expect(checkedUntouchedPixels).toBeGreaterThan(300_000);
  expect(maxUntouchedDelta).toBe(0);

  // One Undo restores exact byte-for-byte pixels across the entire 4000x3000 (48 MB RGBA) document.
  await page.locator('[data-agent-run-topbar-shortcut]').focus();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => editorStatus(page)).toEqual({
    docWidth: 4000,
    docHeight: 3000,
    layers: 1,
    undo: 0,
    redo: 1,
  });
  const undonePng = await quickExportFullPng(page);
  expect(undonePng.data.equals(photo.rawRgba)).toBe(true);
});

test('keeps area edits working on a 12 MP photo alongside whole-photo scaling', async ({ page }) => {
  test.setTimeout(90_000);
  const photo = create12MpProceduralPng();
  let sentAreaRequest: { width: number; height: number; hasMask: boolean } | null = null;
  let activeAssignmentId: string | null = null;
  const assignments = new Map<string, { allowanceMicros: number; settledMicros: number }>();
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

  await page.route(`${WORKER_ORIGIN}/v1/**`, async (route) => {
    const url = new URL(route.request().url());
    const pathname = url.pathname;
    const reply = (body: unknown) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'Access-Control-Allow-Origin': '*' },
        body: JSON.stringify(body),
      });

    if (pathname === '/v1/status') {
      await reply({ ...candidateFixtureStatus, imageVariants: undefined });
      return;
    }
    if (pathname === '/v1/delivery-gate/status') {
      await reply({
        version: GENERAL_IMAGE_DELIVERY_GATE_SCHEMA,
        ready: false,
        segmentation: null,
        gateVersion: 1,
      });
      return;
    }
    if (pathname === '/v1/spend/ledger') {
      const assignmentId = url.searchParams.get('assignmentId');
      await reply({
        version: GENERAL_IMAGE_PROTOCOL,
        ledgerState: 'ready',
        assignment: assignmentId ? ledgerSnapshot(assignmentId) : null,
        unconfirmed: [],
      });
      return;
    }
    if (pathname === '/v1/spend/allowance') {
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
    if (pathname.endsWith('/turn')) {
      const req = route.request().postDataJSON() as GeneralImageModelRequest;
      await reply(
        generalImageTestTurn(
          req,
          req.role === 'critic'
            ? { kind: 'critique', verdict: 'accept', summary: 'Area edit looks clean.', issues: [] }
            : {
                kind: 'image-edit',
                sourceAssetId: 'source',
                maskAssetId: 'selection',
                prompt: 'Replace the marked spot with emerald cloth.',
                explanation: 'Edit marked area only.',
              },
        ),
      );
      return;
    }
    if (pathname.endsWith('/image-edit')) {
      const req = route.request().postDataJSON();
      sentAreaRequest = {
        width: req.source.width,
        height: req.source.height,
        hasMask: req.mask !== null,
      };
      const sourceBytes = Buffer.from(req.source.rgbaBase64, 'base64');
      const maskBytes = req.mask ? Buffer.from(req.mask.rgbaBase64, 'base64') : null;
      const candidateBytes = Buffer.from(sourceBytes);
      for (let i = 0; i < candidateBytes.length; i += 4) {
        if (!maskBytes || maskBytes[i + 3]! > 0) {
          candidateBytes[i] = 32;
          candidateBytes[i + 1] = 168;
          candidateBytes[i + 2] = 112;
          candidateBytes[i + 3] = 255;
        } else {
          candidateBytes[i] = Math.min(255, sourceBytes[i]! + 4);
          candidateBytes[i + 2] = Math.max(0, sourceBytes[i + 2]! - 3);
        }
      }
      if (activeAssignmentId) {
        const record = assignments.get(activeAssignmentId);
        if (record) record.settledMicros += 50_000;
      }
      await reply({
        pixels: {
          width: req.source.width,
          height: req.source.height,
          rgbaBase64: candidateBytes.toString('base64'),
        },
        summary: 'Replaced marked spot.',
        measurements: {},
        chargedMicros: 50_000,
        costStatus: 'reported',
      });
      return;
    }
    await reply({ ok: true });
  });

  await page.addInitScript(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => window.gimpshopAutomation?.readiness.state)).toBe('ready');

  await page
    .locator('input[type="file"][accept^=".gimpshoproj"][accept*="image/png"]')
    .setInputFiles({ name: 'area-12mp.png', mimeType: 'image/png', buffer: photo.pngBuffer });
  await expect.poll(() => (editorStatus(page))).toEqual({
    docWidth: 4000,
    docHeight: 3000,
    layers: 1,
    undo: 0,
    redo: 0,
  });

  await page.locator('[data-agent-run-topbar-shortcut]').click();
  const ask = page.locator('[data-creative-partner-host="true"]');
  await ask.getByRole('button', { name: ASK_AREA_COPY.brushTool, exact: true }).click();
  const brushSurface = page.locator('[data-ask-area-surface="brush"]');
  const box = await brushSurface.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(box!.x + box!.width * 0.5 - 15, box!.y + box!.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(box!.x + box!.width * 0.5 + 15, box!.y + box!.height * 0.5, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.press('Escape');
  await expect(ask.locator('[data-ask-area-chip="true"]')).toContainText(ASK_AREA_COPY.thisArea);

  await ask.getByText(ASK_COPY.moreOptions, { exact: true }).click();
  await ask.getByRole('button', { name: SETUP_COPY.enterAddress, exact: true }).click();
  const panel = page.locator('[data-general-image-task="true"]');
  await panel.getByLabel(SETUP_COPY.pairingAddress, { exact: true }).fill(PAIRING_ADDRESS);
  await panel.getByRole('button', { name: SETUP_COPY.checkWorker, exact: true }).click();
  await panel.getByRole('textbox', { name: SETUP_COPY.goal, exact: true }).fill('Replace with emerald cloth');
  await panel.getByRole('button', { name: SETUP_COPY.useCurrentPhoto, exact: true }).click();
  await panel.getByRole('checkbox', { name: SETUP_COPY.imageServiceConsent, exact: true }).check();
  await panel.getByRole('button', { name: COPY.start, exact: true }).click();

  const keepBtn = page.getByRole('button', { name: COPY.keep, exact: true });
  await expect(keepBtn).toBeEnabled();
  await expect(page.locator('[data-general-image-area-preserved="true"]')).toHaveCount(0);
  expect(sentAreaRequest).not.toBeNull();
  expect(sentAreaRequest!.hasMask).toBe(true);
  expect(sentAreaRequest!.width * sentAreaRequest!.height).toBeLessThan(photo.width * photo.height);

  await keepBtn.click();
  await expect.poll(() => editorStatus(page)).toEqual({
    docWidth: 4000,
    docHeight: 3000,
    layers: 2,
    undo: 1,
    redo: 0,
  });
  if (!(await panel.isVisible())) {
    await page.getByRole('button', { name: COPY.engineOptions, exact: true }).click();
  }
  await expect(panel.locator('[data-general-image-area-preserved="true"]')).toHaveText(
    PIXEL_LOCK_COPY.zeroOutsideSentence,
  );
});
