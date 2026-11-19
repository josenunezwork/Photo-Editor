import { expect, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { GENERAL_IMAGE_PROTOCOL, GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, type GeneralImageExperimentRequest, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_DELIVERY_GATE_SCHEMA } from '@/lib/automation/generalImage/deliveryGateTypes';
import { GENERAL_IMAGE_TEST_POLICY as routing } from '@/test/generalImageModelFixture';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { GENERAL_IMAGE_SETUP_COPY as SETUP } from '@/ui/automation/agentRun/generalImage/generalImageSetupCopy';
import { GENERAL_IMAGE_COPY as COPY } from '@/ui/automation/agentRun/generalImage/generalImageCopy';

const origin = 'http://127.0.0.1:48732';

export async function prepare(page: Page, photograph?: string) {
  let requests = 0;
  const attempts: GeneralImageExperimentRequest[] = [];
  await page.route(`${origin}/v1/**`, async route => {
    const path = new URL(route.request().url()).pathname;
    // Exclude background connection/ledger polls so the local-strength assertion counts task work only.
    if (path !== '/v1/status' && path !== '/v1/discover' && path !== '/v1/spend/ledger') requests += 1;
    let response: unknown = { ok: true };
    if (path === '/v1/status') response = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'followup-fixture', runtime: 'ready', provider: 'openai', model: routing.routine.model, modelRouting: routing, providerReady: true, imageService: null, modelCallCapacity: { version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: true } };
    if (path === '/v1/delivery-gate/status') response = { version: GENERAL_IMAGE_DELIVERY_GATE_SCHEMA, ready: false, segmentation: null, gateVersion: 1 };
    if (path === '/v1/spend/ledger') response = { version: GENERAL_IMAGE_PROTOCOL, ledgerState: 'ready', assignment: null, unconfirmed: [] };
    if (path.endsWith('/turn')) {
      const request = route.request().postDataJSON() as GeneralImageModelRequest;
      response = { proposal: request.role === 'critic' ? { kind: 'critique', verdict: 'accept', summary: 'Ready.', issues: [] } : { kind: 'experiment', program: 'def edit(images, context): return images["source"]', explanation: 'Refine the photo.' }, receipt: { taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: routing.policyId, route: request.routing.route, model: routing[request.routing.route].model, reservedMicros: routing[request.routing.route].maxCostMicrosPerCall, usage: null } };
    }
    if (path.endsWith('/experiment')) {
      const request = route.request().postDataJSON() as GeneralImageExperimentRequest; attempts.push(request);
      const source = request.assets.find(asset => asset.role === 'source')!;
      const bytes = Buffer.from(source.rgbaBase64, 'base64');
      for (let offset = 0; offset < (photograph ? bytes.length : 1); offset += 4) bytes[offset] = Math.min(255, bytes[offset]! + 40);
      response = { kind: 'candidate', pixels: { width: source.width, height: source.height, rgbaBase64: bytes.toString('base64') }, report: { summary: 'Refined.', measurements: {} } };
    }
    await route.fulfill({ json: response, headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  await page.addInitScript(() => { localStorage.clear(); sessionStorage.clear(); });
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => window.gimpshopAutomation?.readiness.state)).toBe('ready');
  const png = new PNG({ width: 32, height: 24 });
  for (let offset = 0; offset < png.data.length; offset += 4) png.data.set([80, 60, 40, 255], offset);
  await page.locator('input[type="file"][accept^=".gimpshoproj"][accept*="image/png"]').setInputFiles(photograph ?? { name: 'followup.png', mimeType: 'image/png', buffer: PNG.sync.write(png) });
  await expect.poll(() => page.evaluate(() => window.gimpshopAutomation?.getStatus().structure.layerCount)).toBe(1);
  await page.locator('[data-agent-run-topbar-shortcut]').click();
  const host = page.locator('[data-creative-partner-host="true"]');
  await host.getByText(ASK_COPY.moreOptions, { exact: true }).click();
  await host.getByRole('button', { name: SETUP.enterAddress, exact: true }).click();
  const panel = page.locator('[data-general-image-task="true"]');
  await panel.getByRole('textbox', { name: SETUP.goal, exact: true }).fill('Add a balloon');
  await panel.getByLabel(SETUP.pairingAddress, { exact: true }).fill(`${origin}/#${'a'.repeat(64)}`);
  await panel.getByRole('button', { name: SETUP.checkWorker, exact: true }).click();
  await panel.getByRole('button', { name: SETUP.useCurrentPhoto, exact: true }).click();
  await panel.getByRole('button', { name: COPY.start, exact: true }).click();
  const followups = panel.locator('[data-general-image-followups]');
  await expect(followups).toBeVisible();
  return { panel, followups, attempts, requests: () => requests };
}

export async function status(page: Page) {
  return page.evaluate(() => { const state = window.gimpshopAutomation!.getStatus(); return { layers: state.structure.layerCount, undo: state.history.undoCount, redo: state.history.redoCount }; });
}

