import { expect, test, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { isRecord } from '@/lib/guards';
import { GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, GENERAL_IMAGE_PROTOCOL, type GeneralImageExperimentRequest, type GeneralImageModelRequest, type GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_DELIVERY_GATE_SCHEMA } from '@/lib/automation/generalImage/deliveryGateTypes';
import { GENERAL_IMAGE_METHOD_SCHEMA, type GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { GENERAL_IMAGE_SETUP_COPY as SETUP_COPY } from '@/ui/automation/agentRun/generalImage/generalImageSetupCopy';
import { GENERAL_IMAGE_COPY as COPY } from '@/ui/automation/agentRun/generalImage/generalImageCopy';
import { GENERAL_IMAGE_ACTION_COPY as ACTION_COPY } from '@/ui/automation/agentRun/generalImage/generalImageActionCopy';
import { GENERAL_IMAGE_METHODS_COPY as METHODS_COPY } from '@/ui/automation/agentRun/generalImage/generalImageMethodsCopy';

const worker = 'http://127.0.0.1:48732';
const pairing = `${worker}/#${'a'.repeat(64)}`;
const policy = { policyId: 'd'.repeat(64), plannerProvider: 'openai' as const, plannerAdapterRevision: 'openai-responses-v1' as const, routine: { model: 'fixture-routine', maxCostMicrosPerCall: 21_000 }, repair: { model: 'fixture-repair', maxCostMicrosPerCall: 210_000 }, critic: { model: 'fixture-critic', maxCostMicrosPerCall: 21_000 }, 'expert-critic': { model: 'fixture-expert', maxCostMicrosPerCall: 210_000 }, maxRepairCallsPerTask: 8, maxConcurrentModelCalls: 4, maxInputTokens: 64_000, maxOutputTokens: 8192 };
// Every status ask carries the model-call capacity feature and the client refuses a worker that does not answer it ready.
const status = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'browser-fixture', runtime: 'ready', provider: 'openai', model: policy.routine.model, modelRouting: policy, providerReady: true, imageService: null, modelCallCapacity: { version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: true } };
// Pairing also reads the identity-check status and fails closed on anything it cannot parse (the same repair 95b864840
// made to general-image.agent-run.agentic.browser.spec.ts): a current worker without SAM answers this.
const deliveryGateWithoutSegmentation = { version: GENERAL_IMAGE_DELIVERY_GATE_SCHEMA, ready: false, segmentation: null, gateVersion: 1 };
const definition: GeneralImageMethodDefinition = {
  schema: GENERAL_IMAGE_METHOD_SCHEMA, name: 'Color treatment', purpose: 'Apply a controlled color treatment', appliesWhen: 'The requested treatment applies to the entire image', excludes: 'A protected region is required', guidance: 'Preserve the source alpha.',
  parameters: [{ name: 'strength', type: 'number', min: 0, max: 1, default: 0.5 }], referenceSlots: [],
  artifact: { kind: 'python', program: 'def edit(images, context):\n    return {"pixels": images["source"].copy(), "summary": "fixture", "measurements": {}}' },
};
const invocation = { parameters: [{ name: 'strength', value: 0.5 }], referenceBindings: [] };

async function openTask(page: Page) {
  // The specs read the task's full record, which the panel keeps behind its remembered Details disclosure.
  await page.addInitScript(() => { window.localStorage.clear(); window.sessionStorage.setItem('gimpshop.generalImage.detailsOpen', 'open'); });
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => window.gimpshopAutomation?.readiness.state)).toBe('ready');
  const png = new PNG({ width: 32, height: 24 });
  for (let i = 0; i < png.data.length; i += 4) png.data.set([160, 80, 40, 255], i);
  await page.locator('input[type="file"][accept^=".gimpshoproj"][accept*="image/png"]').setInputFiles({ name: 'method-fixture.png', mimeType: 'image/png', buffer: PNG.sync.write(png) });
  await expect.poll(() => page.evaluate(() => window.gimpshopAutomation?.getStatus().structure.layerCount)).toBe(1);
  await page.locator('[data-agent-run-topbar-shortcut]').click();
  const host = page.locator('[data-creative-partner-host="true"]');
  // ASK6: the engine line shows with More Options open before a first request; with no kept connection or offered
  // link it offers Enter Address, which opens the panel with the address field showing.
  await expect(host.locator('[data-ask-composer="true"]')).toBeVisible();
  await host.getByText(ASK_COPY.moreOptions, { exact: true }).click();
  await host.getByRole('button', { name: SETUP_COPY.enterAddress, exact: true }).click();
  await expect(page.getByLabel(SETUP_COPY.pairingAddress, { exact: true })).toBeFocused();
  return page.locator('[data-general-image-task="true"]');
}

async function expectCapturedPixels(page: Page, expected: Buffer) {
  const panel = page.locator('[data-general-image-task="true"]');
  const capture = panel.getByRole('button', { name: SETUP_COPY.useCurrentPhoto, exact: true });
  if (!await capture.isVisible()) {
    const showSetup = panel.getByRole('button', { name: SETUP_COPY.showSetup, exact: true });
    if (await showSetup.isVisible()) await showSetup.click();
  }
  await capture.click();
  await expect(capture).toBeEnabled();
  await expect.poll(async () => {
    const url = await panel.locator('img').first().getAttribute('src').catch(() => null);
    if (!url?.startsWith('data:image/png;base64,')) return 256;
    const actual = PNG.sync.read(Buffer.from(url.slice('data:image/png;base64,'.length), 'base64')).data;
    return actual.length === expected.length ? Math.max(...actual.map((value, index) => Math.abs(value - expected[index]!))) : 256;
  }).toBeLessThanOrEqual(1);
}

function changedPixels(source: GeneralImagePixels, color: readonly number[]): GeneralImagePixels {
  const bytes = Buffer.from(source.rgbaBase64, 'base64');
  for (let index = 0; index < bytes.length; index += 4) bytes.set(color, index);
  return { width: source.width, height: source.height, rgbaBase64: bytes.toString('base64') };
}

test('created method is independently reviewed and reused with a fresh trial and native history', async ({ page }, testInfo) => {
  const turns: GeneralImageModelRequest[] = [];
  const experiments: GeneralImageExperimentRequest[] = [];
  const results: GeneralImagePixels[] = [];
  await page.route(`${worker}/v1/**`, async route => {
    const path = new URL(route.request().url()).pathname;
    let response: unknown = { ok: true };
    if (path === '/v1/status') response = status;
    if (path === '/v1/delivery-gate/status') response = deliveryGateWithoutSegmentation;
    if (path.endsWith('/turn')) {
      const request = route.request().postDataJSON() as GeneralImageModelRequest;
      turns.push(request);
      if (request.role === 'critic') {
        response = request.step === 1 && request.routing.route === 'critic'
          ? { kind: 'critique', verdict: 'uncertain', uncertainReason: 'ambiguous-result', summary: 'The candidate needs another independent look.', issues: [], metRequirementIds: [], unmetRequirementIds: ['req-1'] }
          : { kind: 'critique', verdict: 'accept', summary: 'The candidate meets the requested treatment.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [] };
      } else if (request.planAllowed) {
        response = { kind: 'plan', requirements: ['Apply a visible color treatment while preserving image dimensions and alpha.'], methodRequirements: [{ kind: 'method-tested', visualRequirementIndexes: [0] }, { kind: 'method-reused', visualRequirementIndexes: [0] }], summary: 'Check the image independently and record method execution locally.' };
      } else if (request.step === 1) {
        response = { kind: 'method-create', definition, invocation, parentDigest: null, requirementIds: ['req-1'] };
      } else {
        const method = request.methods?.[0];
        expect(method).toBeDefined();
        response = { kind: 'method-use', methodId: method!.methodId, contentDigest: method!.contentDigest, invocation: { ...invocation, parameters: [{ name: 'strength', value: 0.8 }] }, requirementIds: ['req-1'] };
      }
      response = { proposal: response, receipt: { taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: policy.policyId, route: request.routing.route, model: policy[request.routing.route].model, reservedMicros: policy[request.routing.route].maxCostMicrosPerCall, usage: null } };
    }
    if (path.endsWith('/experiment')) {
      const request = route.request().postDataJSON() as GeneralImageExperimentRequest;
      experiments.push(request);
      const source = request.assets.find(asset => asset.role === 'source')!;
      const pixels = changedPixels(source, experiments.length === 1 ? [40, 180, 80, 255] : [80, 100, 220, 255]);
      results.push(pixels);
      response = { kind: 'candidate', pixels, report: { summary: 'Fixture candidate.', measurements: {} } };
    }
    await route.fulfill({ json: response, headers: { 'Access-Control-Allow-Origin': '*' } });
  });

  const panel = await openTask(page);
  await panel.getByRole('textbox', { name: SETUP_COPY.goal, exact: true }).fill('Apply a color treatment to this image.');
  await panel.getByLabel(SETUP_COPY.pairingAddress, { exact: true }).fill(pairing);
  await panel.getByRole('button', { name: SETUP_COPY.checkWorker, exact: true }).click();
  await panel.getByRole('button', { name: SETUP_COPY.useCurrentPhoto, exact: true }).click();
  await panel.getByRole('checkbox', { name: SETUP_COPY.previews, exact: false }).check();
  await panel.getByRole('button', { name: COPY.start, exact: true }).click();
  const keep = page.getByRole('button', { name: COPY.keep, exact: true });
  await expect(keep).toBeEnabled();
  await panel.getByRole('button', { name: METHODS_COPY.open, exact: true }).click();
  await expect(panel.getByText(METHODS_COPY.status['tested-here'], { exact: false })).toBeVisible();
  // An ordinary task opens on routine planning (59325b276, which changed the methods controller's unit test the same
  // way); method development then escalates to repair, and qualification goes to the expert critic.
  expect(turns.slice(0, 3).map(turn => turn.routing.route)).toEqual(['routine', 'repair', 'expert-critic']);
  expect(turns.filter(turn => turn.role === 'critic')).toHaveLength(1);
  expect(turns.find(turn => turn.role === 'critic')?.routing.reason).toBe('method-qualification');
  expect(experiments).toHaveLength(1);
  expect(experiments[0]?.method?.contentDigest).toMatch(/^[a-f0-9]{64}$/);
  for (const critic of turns.filter(turn => turn.role === 'critic')) {
    expect(critic.previousProgram).toBeNull();
    expect(critic.requirements.every(requirement => !requirement.id.startsWith('method-req-') && !Object.hasOwn(requirement, 'proof'))).toBe(true);
    expect(critic.journal).toEqual([]);
    expect(critic.observations).toEqual([]);
    expect(isRecord(critic) && Object.hasOwn(critic, 'methods')).toBe(false);
    expect(isRecord(critic) && Object.hasOwn(critic, 'loadedMethod')).toBe(false);
  }
  await keep.click();
  await expect.poll(() => page.evaluate(() => window.gimpshopAutomation?.getStatus().history.undoCount)).toBe(1);
  if (!await panel.isVisible()) await page.getByRole('button', { name: COPY.engineOptions, exact: true }).click();
  // After a Keep the panel has one text box, named for steering this request; Continue Request reads its words.
  await panel.getByRole('textbox', { name: ACTION_COPY.direction, exact: true }).fill('Apply a stronger version of the treatment.');
  await panel.getByRole('button', { name: COPY.continueAssignment, exact: true }).click();
  await expect(keep).toBeEnabled();
  expect(experiments).toHaveLength(2);
  expect(turns.filter(turn => turn.role === 'critic').at(-1)?.routing).toEqual({ route: 'expert-critic', reason: 'method-qualification' });
  expect(experiments[1]?.taskId).not.toBe(experiments[0]?.taskId);
  expect(experiments[1]?.method?.contentDigest).toBe(experiments[0]?.method?.contentDigest);
  expect(experiments[1]?.method?.invocationDigest).not.toBe(experiments[0]?.method?.invocationDigest);
  const firstOutput = Buffer.from(results[0]!.rgbaBase64, 'base64');
  const freshSource = Buffer.from(experiments[1]!.assets.find(asset => asset.role === 'source')!.rgbaBase64, 'base64');
  expect(Math.max(...freshSource.map((value, index) => Math.abs(value - firstOutput[index]!)))).toBeLessThanOrEqual(1);
  await panel.locator('details[data-general-image-details] > summary').click();
  await expect(panel.getByText(METHODS_COPY.trials(2), { exact: false })).toBeVisible();
  await keep.click();
  await expect.poll(() => page.evaluate(() => window.gimpshopAutomation?.getStatus().history.undoCount)).toBe(2);
  // UX10 B2: after a Keep there is nothing to lose, so New Request opens the setup with no confirmation and keeps the words.
  if (!await panel.isVisible()) await page.getByRole('button', { name: COPY.engineOptions, exact: true }).click();
  await panel.getByRole('button', { name: COPY.newTask, exact: true }).click();
  const prompt = panel.getByRole('textbox', { name: SETUP_COPY.goal, exact: true });
  await expect(prompt).toBeEditable();
  await expect(prompt).toHaveValue('Apply a color treatment to this image.');
  await expect(page.getByRole('dialog', { name: COPY.newAssignmentTitle, exact: true })).toHaveCount(0);
  await expectCapturedPixels(page, Buffer.from(results[1]!.rgbaBase64, 'base64'));
  await panel.getByRole('heading', { name: COPY.title, exact: true }).click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => page.evaluate(() => window.gimpshopAutomation?.getStatus().history.undoCount)).toBe(1);
  await expect.poll(() => page.evaluate(() => window.gimpshopAutomation?.getStatus().history.redoCount)).toBe(1);
  await expectCapturedPixels(page, Buffer.from(results[0]!.rgbaBase64, 'base64'));
  await panel.getByRole('heading', { name: COPY.title, exact: true }).click();
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(() => page.evaluate(() => window.gimpshopAutomation?.getStatus().history.undoCount)).toBe(2);
  await expect.poll(() => page.evaluate(() => window.gimpshopAutomation?.getStatus().history.redoCount)).toBe(0);
  await expectCapturedPixels(page, Buffer.from(results[1]!.rgbaBase64, 'base64'));
  await testInfo.attach('method-lifecycle-fixture', { body: JSON.stringify({ routes: turns.map(turn => turn.routing.route), taskIds: experiments.map(experiment => experiment.taskId), contentDigests: experiments.map(experiment => experiment.method?.contentDigest), invocationDigests: experiments.map(experiment => experiment.method?.invocationDigest), nativeUndoRedo: true, provider: 'mock loopback worker' }), contentType: 'application/json' });
});
