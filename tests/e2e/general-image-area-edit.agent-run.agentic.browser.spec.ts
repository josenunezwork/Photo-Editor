import { expectCompactEngineResult } from './engine-result-layout-fixtures';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { isRecord } from '@/lib/guards';
import { GENERAL_IMAGE_DELIVERY_GATE_SCHEMA } from '@/lib/automation/generalImage/deliveryGateTypes';
import {
  GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA,
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageModelRequest,
  type GeneralImagePixels,
  type GeneralImageServiceRequest,
} from '@/lib/automation/generalImage/types';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { ASK_AREA_COPY } from '@/ui/automation/agentRun/creative/partner/area/askAreaCopy';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as CANVAS_RESULT_COPY } from '@/ui/automation/agentRun/generalImage/generalImageCanvasResultCopy';
import { GENERAL_IMAGE_COPY as COPY } from '@/ui/automation/agentRun/generalImage/generalImageCopy';
import { GENERAL_IMAGE_SETUP_COPY as SETUP_COPY } from '@/ui/automation/agentRun/generalImage/generalImageSetupCopy';

const worker = 'http://127.0.0.1:48732';
const pairing = `${worker}/#${'a'.repeat(64)}`;
const routingPolicy = {
  policyId: 'd'.repeat(64),
  plannerProvider: 'openai' as const,
  plannerAdapterRevision: 'openai-responses-v1' as const,
  routine: { model: 'fixture-routine', maxCostMicrosPerCall: 21_000 },
  repair: { model: 'fixture-repair', maxCostMicrosPerCall: 210_000 },
  critic: { model: 'fixture-critic', maxCostMicrosPerCall: 21_000 },
  'expert-critic': { model: 'fixture-expert-critic', maxCostMicrosPerCall: 210_000 },
  maxRepairCallsPerTask: 8,
  maxConcurrentModelCalls: 4,
  maxInputTokens: 64_000,
  maxOutputTokens: 8192,
};

const statusWithImageService = {
  version: GENERAL_IMAGE_PROTOCOL,
  workerId: 'browser-area-fixture',
  runtime: 'ready',
  provider: 'openai',
  model: routingPolicy.routine.model,
  modelRouting: routingPolicy,
  providerReady: true,
  imageService: {
    executionRevision: 'openai-image-png-v1',
    provider: 'openai',
    model: 'gpt-image-1',
    maxCostMicrosPerCall: 200_000,
  },
  modelCallCapacity: { version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: true },
};

const deliveryGateWithoutSegmentation = {
  version: GENERAL_IMAGE_DELIVERY_GATE_SCHEMA,
  ready: false,
  segmentation: null,
  gateVersion: 1,
};

function withModelReceipt(request: GeneralImageModelRequest, response: unknown): unknown {
  const route = request.routing.route;
  const receipt = {
    taskId: request.taskId,
    intentEpoch: request.intentEpoch,
    policyId: routingPolicy.policyId,
    route,
    model: routingPolicy[route].model,
    reservedMicros: routingPolicy[route].maxCostMicrosPerCall,
    usage: null,
  };
  return isRecord(response) && response.code === 'model-turn-refused'
    ? { ...response, receipt }
    : { proposal: response, receipt };
}

function createSyntheticPhotoPng(width: number, height: number): { pngBuffer: Buffer; rawRgba: Buffer } {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4;
      const inSubject = x >= 110 && x < 210 && y >= 60 && y < 180;
      if (inSubject) {
        png.data[idx] = 186;
        png.data[idx + 1] = 76;
        png.data[idx + 2] = 54;
        png.data[idx + 3] = 255;
      } else {
        // Deterministic studio texture across the entire outer frame so any 1-LSB leak is caught.
        png.data[idx] = 216 + ((x * 7 + y * 3) % 24);
        png.data[idx + 1] = 210 + ((x * 5 + y * 11) % 20);
        png.data[idx + 2] = 198 + ((x * 3 + y * 13) % 22);
        png.data[idx + 3] = 255;
      }
    }
  }
  return {
    pngBuffer: PNG.sync.write(png),
    rawRgba: Buffer.from(png.data),
  };
}

async function nativeStatus(page: Page) {
  return page.evaluate(() => {
    const current = window.gimpshopAutomation!.getStatus();
    return {
      layers: current.structure.layerCount,
      visible: current.structure.visibleLayerCount,
      hidden: current.structure.hiddenLayerCount,
      undo: current.history.undoCount,
      redo: current.history.redoCount,
    };
  });
}

async function readCurrentFullComposite(page: Page, panel: Locator, width: number, height: number): Promise<Buffer> {
  const capture = panel.getByRole('button', { name: SETUP_COPY.useCurrentPhoto, exact: true });
  if (!(await capture.isVisible())) {
    const showSetup = panel.getByRole('button', { name: SETUP_COPY.showSetup, exact: true });
    if (await showSetup.isVisible()) await showSetup.click();
  }
  await capture.click();
  await expect(capture).toBeEnabled();
  let decoded: Buffer | null = null;
  await expect
    .poll(async () => {
      const url = await panel.locator('img').first().getAttribute('src').catch(() => null);
      if (!url?.startsWith('data:image/png;base64,')) return false;
      const png = PNG.sync.read(Buffer.from(url.slice('data:image/png;base64,'.length), 'base64'));
      if (png.width !== width || png.height !== height) return false;
      decoded = Buffer.from(png.data);
      return true;
    })
    .toBe(true);
  return decoded!;
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
test(`marks an area from Ask, sends a padded crop + mask to the engine, guarantees zero delta outside the feather after Keep, and restores exact Undo at ${viewport.width}`, async ({ page }, testInfo) => {
  const docW = 320;
  const docH = 240;
  const photo = createSyntheticPhotoPng(docW, docH);
  const serviceRequests: GeneralImageServiceRequest[] = [];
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

  await page.route(`${worker}/v1/**`, async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    let response: unknown = { ok: true };
    if (path === '/v1/status') response = statusWithImageService;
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
      activeAssignmentId = body.assignmentId;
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
    if (path.endsWith('/turn')) {
      const request = route.request().postDataJSON() as GeneralImageModelRequest;
      const proposal =
        request.role === 'critic'
          ? {
              kind: 'critique',
              verdict: 'accept',
              summary: 'Only the marked area changed cleanly.',
              issues: [],
            }
          : {
              kind: 'image-edit',
              prompt: 'Replace the marked area with emerald linen.',
              sourceAssetId: 'source',
              maskAssetId: 'selection',
              explanation: 'Concentrate the edit inside the marked area mask.',
            };
      response = withModelReceipt(request, proposal);
    }
    if (path.endsWith('/image-edit')) {
      const request = route.request().postDataJSON() as GeneralImageServiceRequest;
      serviceRequests.push(request);
      // Return an aligned edit inside the mask while deliberately introducing subtle drift across every
      // protected exterior pixel so the browser proves its tab-side pixel-lock and feathered composite guarantee
      // without tripping ADR 0163's misalignment or boundary-spill refusal.
      const sourceBytes = Buffer.from(request.source.rgbaBase64, 'base64');
      const maskBytes = request.mask ? Buffer.from(request.mask.rgbaBase64, 'base64') : null;
      const candidateBytes = Buffer.from(sourceBytes);
      for (let i = 0; i < candidateBytes.length; i += 4) {
        if (!maskBytes || maskBytes[i + 3]! > 0) {
          candidateBytes[i] = 28;
          candidateBytes[i + 1] = 162;
          candidateBytes[i + 2] = 108;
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
      const unmaskedPixels: GeneralImagePixels = {
        width: request.source.width,
        height: request.source.height,
        rgbaBase64: candidateBytes.toString('base64'),
      };
      response = {
        pixels: unmaskedPixels,
        summary: 'Replaced area with emerald linen.',
        measurements: {},
        chargedMicros: 50_000,
        costStatus: 'reported',
      };
    }
    await route.fulfill({ json: response, headers: { 'Access-Control-Allow-Origin': '*' } });
  });

  await page.addInitScript(() => {
    window.localStorage.clear();
  });
  await page.setViewportSize(viewport);
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => window.gimpshopAutomation?.readiness.state)).toBe('ready');

  await page
    .locator('input[type="file"][accept^=".gimpshoproj"][accept*="image/png"]')
    .setInputFiles({ name: 'area-edit-fixture.png', mimeType: 'image/png', buffer: photo.pngBuffer });
  await expect.poll(() => page.evaluate(() => window.gimpshopAutomation?.getStatus().structure.layerCount)).toBe(1);

  await page.locator('[data-agent-run-topbar-shortcut]').click();
  const host = page.locator('[data-creative-partner-host="true"]');
  await expect(host.locator('[data-ask-composer="true"]')).toBeVisible();

  // Both fast gestures are immediately reachable in Ask's composer footer row.
  const pointButton = host.getByRole('button', { name: ASK_AREA_COPY.pointTool, exact: true });
  const brushButton = host.getByRole('button', { name: ASK_AREA_COPY.brushTool, exact: true });
  await expect(pointButton).toBeVisible();
  await expect(brushButton).toBeVisible();

  // Brush a compact area inside the centre of the photo (around document x: 145..175, y: 105..135).
  await brushButton.click();
  const brushSurface = page.locator('[data-ask-area-surface="brush"]');
  await expect(brushSurface).toBeVisible();
  const surfaceBox = await brushSurface.boundingBox();
  expect(surfaceBox).not.toBeNull();
  const cx = surfaceBox!.x + surfaceBox!.width * 0.5;
  const cy = surfaceBox!.y + surfaceBox!.height * 0.5;
  await page.mouse.move(cx - 18, cy - 10);
  await page.mouse.down();
  await page.mouse.move(cx + 18, cy + 10, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.press('Escape');

  // Soft --ask wash appears on the photo and the "This area" chip names it in the composer, with zero History written.
  await expect(host.locator('[data-ask-area-chip="true"]')).toContainText(ASK_AREA_COPY.thisArea);
  await expect(page.locator('[data-ask-area-wash="true"]')).toBeVisible();
  expect(await nativeStatus(page)).toEqual({ layers: 1, visible: 1, hidden: 0, undo: 0, redo: 0 });

  // Open the engine panel and dispatch the masked area request.
  const goal = 'Replace this area with emerald linen.';
  await host.getByText(ASK_COPY.moreOptions, { exact: true }).click();
  await host.getByRole('button', { name: SETUP_COPY.enterAddress, exact: true }).click();
  const panel = page.locator('[data-general-image-task="true"]');
  await panel.getByLabel(SETUP_COPY.pairingAddress, { exact: true }).fill(pairing);
  await panel.getByRole('button', { name: SETUP_COPY.checkWorker, exact: true }).click();
  await panel.getByRole('textbox', { name: SETUP_COPY.goal, exact: true }).fill(goal);
  await panel.getByRole('button', { name: SETUP_COPY.useCurrentPhoto, exact: true }).click();
  await panel.getByRole('checkbox', { name: SETUP_COPY.imageServiceConsent, exact: true }).check();
  await panel.getByRole('button', { name: COPY.start, exact: true }).click();

  // Result arrives on the photo with Keep enabled and working hold-Before; the zero-outside sentence waits until Keep verifies document pixels (ADR 0163).
  const keepButton = page.getByRole('button', { name: COPY.keep, exact: true });
  await expect(keepButton).toBeEnabled();
  await expect(page.locator('[data-general-image-area-preserved="true"]')).toHaveCount(0);

  await expectCompactEngineResult(page);
  await page.screenshot({ path: testInfo.outputPath(`area-result-${viewport.width}.png`) });

  // Verify the worker received a padded crop smaller than the 320x240 photo AND a selection mask with protected corners.
  expect(serviceRequests).toHaveLength(1);
  const sent = serviceRequests[0]!;
  expect(sent.mask).not.toBeNull();
  expect(sent.mask!.id).toBe('selection');
  expect(sent.mask!.role).toBe('mask');
  expect(sent.source.width * sent.source.height).toBeLessThan(docW * docH);
  const sentMaskBytes = Buffer.from(sent.mask!.rgbaBase64, 'base64');
  expect(sentMaskBytes[3]).toBe(0);
  const maskCenterIdx =
    (Math.floor(sent.mask!.height / 2) * sent.mask!.width + Math.floor(sent.mask!.width / 2)) * 4 + 3;
  expect(sentMaskBytes[maskCenterIdx]!).toBeGreaterThan(0);

  // Hold-to-see Before clips the result overlay to 100% without mutating History.
  const holdBefore = page.getByRole('button', { name: CANVAS_RESULT_COPY.before, exact: true });
  const resultImg = page.getByRole('img', { name: CANVAS_RESULT_COPY.resultAlt, exact: true });
  await expect(holdBefore).toBeVisible();
  await expect(holdBefore).toHaveAttribute('aria-pressed', 'false');
  const holdBox = await holdBefore.boundingBox();
  expect(holdBox).not.toBeNull();
  await page.mouse.move(holdBox!.x + holdBox!.width / 2, holdBox!.y + holdBox!.height / 2);
  await page.mouse.down();
  await expect(holdBefore).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => resultImg.evaluate((el) => (el as HTMLElement).style.clipPath)).toMatch(/^inset\(0(?:px)? 0(?:px)? 0(?:px)? 100%\)$/);
  await page.mouse.up();
  await expect(holdBefore).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(() => resultImg.evaluate((el) => (el as HTMLElement).style.clipPath)).toMatch(/^inset\(0(?:px)? 0(?:px)? 0(?:px)? 0%\)$/);
  expect(await nativeStatus(page)).toEqual({ layers: 1, visible: 1, hidden: 0, undo: 0, redo: 0 });

  // Focusing the offscreen divider must not scroll the clipped preview or its bottom controls.
  for (let step = 0; step < 8; step += 1) await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  const resultBar = page.locator('[data-general-image-canvas-result-bar]');
  const bottomPosition = await resultBar.boundingBox();
  await resultBar.getByRole('button', { name: CANVAS_RESULT_COPY.compare, exact: true }).click();
  const divider = page.getByRole('slider', { name: CANVAS_RESULT_COPY.slider, exact: true });
  await divider.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await expect(divider).toHaveValue('1');
  expect((await resultBar.boundingBox())!.y).toBe(bottomPosition!.y);
  await resultBar.getByRole('button', { name: CANVAS_RESULT_COPY.compare, exact: true }).click();

  // Keep commits one History command and composites through the feathered mask at full resolution.
  await keepButton.click();
  await expect.poll(() => nativeStatus(page)).toEqual({ layers: 2, visible: 2, hidden: 0, undo: 1, redo: 0 });

  if (!(await panel.isVisible())) {
    await page.getByRole('button', { name: COPY.engineOptions, exact: true }).click();
  }
  await expect(panel.locator('[data-general-image-area-preserved="true"]')).toHaveText(
    PIXEL_LOCK_COPY.zeroOutsideSentence,
  );
  await panel.getByRole('button', { name: COPY.newTask, exact: true }).click();
  const keptComposite = await readCurrentFullComposite(page, panel, docW, docH);

  // Inside the brushed centre, the emerald edit is visibly applied.
  const centreOffset = (120 * docW + 160) * 4;
  expect(keptComposite[centreOffset + 1]!).toBeGreaterThan(130);
  expect(keptComposite[centreOffset]!).toBeLessThan(80);

  // Every pixel outside the padded/feathered band across all four borders and outer quadrants is bit-identical (delta === 0).
  let maxOutsideDelta = 0;
  let checkedOutsidePixels = 0;
  for (let y = 0; y < docH; y += 1) {
    for (let x = 0; x < docW; x += 1) {
      const wellOutsideBrush = x < 70 || x >= 250 || y < 35 || y >= 205;
      if (!wellOutsideBrush) continue;
      checkedOutsidePixels += 1;
      const idx = (y * docW + x) * 4;
      for (let c = 0; c < 4; c += 1) {
        const delta = Math.abs(keptComposite[idx + c]! - photo.rawRgba[idx + c]!);
        if (delta > maxOutsideDelta) maxOutsideDelta = delta;
      }
    }
  }
  expect(checkedOutsidePixels).toBeGreaterThan(30_000);
  expect(maxOutsideDelta).toBe(0);

  // One Undo restores exact byte-for-byte identity across the entire 320x240 photo.
  await page.locator('[data-agent-run-topbar-shortcut]').focus();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => nativeStatus(page)).toEqual({ layers: 1, visible: 1, hidden: 0, undo: 0, redo: 1 });
  const afterUndo = await readCurrentFullComposite(page, panel, docW, docH);
  expect(afterUndo.equals(photo.rawRgba)).toBe(true);
});

}
