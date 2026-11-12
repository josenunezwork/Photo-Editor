import { createHash } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageExperimentRequest, type GeneralImageModelRequest, type GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_METHOD_SCHEMA, type GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import { digestGeneralImageCohortVisualRequirements } from '@/lib/automation/generalImage/cohortProtocol';
import type { GeneralImageCohortAdmission, GeneralImageCohortItemAdmission } from '@/lib/automation/generalImage/cohortTypes';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { GENERAL_IMAGE_SETUP_COPY as SETUP } from '@/ui/automation/agentRun/generalImage/generalImageSetupCopy';
import { GENERAL_IMAGE_COPY as COPY } from '@/ui/automation/agentRun/generalImage/generalImageCopy';
import { GENERAL_IMAGE_METHODS_COPY as METHODS } from '@/ui/automation/agentRun/generalImage/generalImageMethodsCopy';
import { COHORT_COPY as SET } from '@/ui/automation/agentRun/generalImage/cohort/cohortCopy';

const worker = 'http://127.0.0.1:48732';
const pairing = `${worker}/#${'a'.repeat(64)}`;
const policy = { policyId: 'd'.repeat(64), plannerProvider: 'openai' as const, plannerAdapterRevision: 'openai-responses-v1' as const, routine: { model: 'fixture-routine', maxCostMicrosPerCall: 21_000 }, repair: { model: 'fixture-repair', maxCostMicrosPerCall: 210_000 }, critic: { model: 'fixture-critic', maxCostMicrosPerCall: 21_000 }, 'expert-critic': { model: 'fixture-expert', maxCostMicrosPerCall: 210_000 }, maxRepairCallsPerTask: 8, maxConcurrentModelCalls: 4, maxInputTokens: 64_000, maxOutputTokens: 8192 };
const status = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'browser-fixture', runtime: 'ready', provider: 'openai', model: policy.routine.model, modelRouting: policy, providerReady: true, imageService: null, cohortCapabilities: { version: 'general-image-cohort-v1', ready: true } };
const definition: GeneralImageMethodDefinition = {
  schema: GENERAL_IMAGE_METHOD_SCHEMA, name: 'Color treatment', purpose: 'Apply a controlled color treatment', appliesWhen: 'The treatment applies to the whole image', excludes: 'A protected region is required', guidance: 'Preserve source alpha.', parameters: [], referenceSlots: [],
  artifact: { kind: 'python', program: 'def edit(images, context):\n    return {"pixels": images["source"].copy(), "summary": "fixture", "measurements": {}}' },
};
const invocation = { parameters: [], referenceBindings: [] };
const goal = 'Apply a visible color treatment to each photo.';
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

function fixture(name: string, color: readonly number[]) {
  const png = new PNG({ width: 32, height: 24 });
  for (let i = 0; i < png.data.length; i += 4) png.data.set(color, i);
  return { name, mimeType: 'image/png', buffer: PNG.sync.write(png), rgba: Buffer.from(png.data) };
}
function changedPixels(source: GeneralImagePixels): GeneralImagePixels {
  const bytes = Buffer.from(source.rgbaBase64, 'base64');
  for (let i = 0; i < bytes.length; i += 4) { bytes[i] = 40; bytes[i + 1] = 180; bytes[i + 2] = 80; }
  return { width: source.width, height: source.height, rgbaBase64: bytes.toString('base64') };
}

async function launch(page: Page) {
  // The specs read the task's full record, which the panel keeps behind its remembered Details disclosure.
  await page.addInitScript(() => { window.localStorage.clear(); window.localStorage.setItem('gimpshop.generalImage.detailsOpen', 'open'); });
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => window.gimpshopAutomation?.readiness.state)).toBe('ready');
  // The bridge creates only an empty project; method evidence is created and saved through the UI below.
  await page.evaluate(() => (window.gimpshopAutomation as unknown as { createProject(name: string): Promise<unknown> }).createProject('Cohort fixture'));
  await page.reload();
  await expect.poll(() => page.evaluate(() => window.gimpshopAutomation?.readiness.state)).toBe('ready');
  const source = fixture('original.png', [160, 80, 40, 255]);
  await page.locator('input[type="file"][accept^=".gimpshoproj"][accept*="image/png"]').setInputFiles(source);
  await expect.poll(() => page.evaluate(() => window.gimpshopAutomation?.getStatus().structure.layerCount)).toBe(1);
  await page.locator('[data-agent-run-topbar-shortcut]').click();
  const host = page.locator('[data-creative-partner-host="true"]');
  if (!await host.getByRole('button', { name: COPY.launch, exact: true }).isVisible()) await host.getByText(ASK_COPY.advanced, { exact: true }).click();
  await host.getByRole('button', { name: COPY.launch, exact: true }).click();
  return page.locator('[data-general-image-task="true"]');
}

test('saved method runs a reviewed canary and fresh per-photo reviews; an exception stays separate (mock worker)', async ({ page }, testInfo) => {
  const turns: GeneralImageModelRequest[] = [];
  const experiments: GeneralImageExperimentRequest[] = [];
  const methodBindings: Readonly<{ taskId: string; requirementIds: readonly string[] }>[] = [];
  const items: GeneralImageCohortItemAdmission[] = [];
  let admission: GeneralImageCohortAdmission | null = null;
  let continues = 0;
  await page.route(`${worker}/v1/**`, async route => {
    const path = new URL(route.request().url()).pathname;
    let response: unknown = { ok: true };
    if (path.endsWith('/status')) response = status;
    if (path.endsWith('/cohort/admit')) {
      admission = route.request().postDataJSON() as GeneralImageCohortAdmission;
      response = { cohortId: admission.manifest.cohortId, manifestDigest: admission.manifestDigest, admissionId: 'fixture-admission' };
    }
    if (path.endsWith('/cohort/item')) {
      const request = route.request().postDataJSON() as GeneralImageCohortItemAdmission;
      items.push(request);
      if (!admission) throw new Error('No admitted cohort');
      const item = admission.manifest.items.find(value => value.itemId === request.itemId)!;
      response = { cohortId: request.cohortId, manifestDigest: request.manifestDigest, admissionId: request.admissionId, itemId: request.itemId, taskId: request.taskId, sourcePixelDigest: item.sourcePixelDigest, methodContentDigest: admission.manifest.method.contentDigest, invocationDigest: item.invocationDigest, visualRequirementsDigest: await digestGeneralImageCohortVisualRequirements(admission.manifest.visualRequirements), budgets: admission.manifest.budgets };
    }
    if (path.endsWith('/cohort/continue')) continues += 1;
    if (path.endsWith('/experiment')) {
      const request = route.request().postDataJSON() as GeneralImageExperimentRequest;
      experiments.push(request);
      response = { kind: 'candidate', pixels: changedPixels(request.assets.find(asset => asset.role === 'source')!), report: { summary: 'Mock candidate.', measurements: {} } };
    }
    if (path.endsWith('/turn')) {
      const request = route.request().postDataJSON() as GeneralImageModelRequest;
      turns.push(request);
      const exception = request.cohortBinding && admission?.manifest.items[2]?.itemId === request.cohortBinding.itemId;
      if (request.role !== 'critic' && !request.planAllowed) methodBindings.push({ taskId: request.taskId, requirementIds: request.requirements.map(value => value.id) });
      const proposal = request.role === 'critic'
        ? { kind: 'critique', verdict: exception ? 'reject' : 'accept', summary: exception ? 'This photo needs repair.' : 'The treatment is acceptable.', issues: [], metRequirementIds: exception ? [] : request.requirements.map(value => value.id), unmetRequirementIds: exception ? request.requirements.map(value => value.id) : [] }
        : request.planAllowed
          ? { kind: 'plan', requirements: ['Apply a visible color treatment.'], methodRequirements: [{ kind: 'method-tested', visualRequirementIndexes: [0] }], summary: 'Create and independently review the treatment.' }
          : request.methods?.length
            ? { kind: 'experiment', program: definition.artifact.kind === 'python' ? definition.artifact.program : '', explanation: 'Try a fresh individual treatment.', requirementIds: request.requirements.map(value => value.id) }
            : { kind: 'method-create', definition, invocation, parentDigest: null, requirementIds: request.requirements.map(value => value.id) };
      response = { proposal, receipt: { taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: policy.policyId, route: request.routing.route, model: policy[request.routing.route].model, reservedMicros: policy[request.routing.route].maxCostMicrosPerCall, usage: null } };
    }
    await route.fulfill({ json: response, headers: { 'Access-Control-Allow-Origin': '*' } });
  });

  const panel = await launch(page);
  await panel.getByRole('textbox', { name: SETUP.goal, exact: true }).fill(goal);
  await panel.getByLabel(SETUP.pairingAddress, { exact: true }).fill(pairing);
  await panel.getByRole('button', { name: SETUP.checkWorker, exact: true }).click();
  await panel.getByRole('button', { name: SETUP.useCurrentPhoto, exact: true }).click();
  await panel.getByRole('checkbox', { name: SETUP.previews, exact: false }).check();
  await panel.getByRole('button', { name: METHODS.open, exact: true }).click();
  await panel.getByRole('combobox', { name: METHODS.chooseProject, exact: true }).selectOption({ label: 'Cohort fixture' });
  await panel.getByRole('button', { name: COPY.start, exact: true }).click();
  await expect(panel.getByRole('button', { name: COPY.keep, exact: true })).toBeEnabled();
  await panel.getByRole('button', { name: METHODS.save, exact: true }).click();
  await expect(panel.getByRole('status').filter({ hasText: METHODS.saved })).toBeVisible();
  await panel.getByRole('button', { name: COPY.keep, exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.gimpshopAutomation?.getStatus().history.undoCount)).toBe(1);
  const original = await page.evaluate(() => window.gimpshopAutomation!.getStatus().document!);
  const originalTab = await page.locator('[data-document-tab-active="true"]').getAttribute('data-document-tab');
  expect(originalTab).toBeTruthy();
  await panel.getByRole('button', { name: COPY.newTask, exact: true }).click();
  await page.getByRole('dialog', { name: COPY.newAssignmentTitle, exact: true }).getByRole('button', { name: COPY.newAssignmentConfirm, exact: true }).click();
  await panel.getByRole('button', { name: SET.entry, exact: true }).click();
  const set = page.getByRole('region', { name: SET.title, exact: true });
  const methodOption = set.getByRole('combobox', { name: SET.method, exact: true }).locator('option').filter({ hasText: 'Color treatment' });
  await expect(methodOption).toHaveCount(1);
  await set.getByRole('combobox', { name: SET.method, exact: true }).selectOption((await methodOption.getAttribute('value'))!);
  const files = [fixture('first.png', [70, 40, 20, 255]), fixture('partial.png', [120, 60, 30, 3]), fixture('exception.png', [90, 50, 25, 255])];
  await set.getByLabel(SET.files, { exact: true }).setInputFiles(files);
  await set.getByRole('textbox', { name: SET.goal, exact: true }).fill(goal);
  await set.getByRole('button', { name: SET.checkWorker, exact: true }).click();
  await set.getByRole('checkbox', { name: SET.visualSharing, exact: true }).check();
  await set.getByRole('button', { name: SET.test, exact: true }).click();
  await expect(set.getByRole('button', { name: SET.continue, exact: true })).toBeEnabled();
  expect(items).toHaveLength(1);
  expect(continues).toBe(0);
  expect(experiments).toHaveLength(2);
  await set.getByRole('button', { name: SET.continue, exact: true }).click();
  await expect(set.getByText(SET.phase.complete, { exact: true })).toBeVisible();
  expect(continues).toBe(1);
  expect(items).toHaveLength(3);
  const admitted = admission as GeneralImageCohortAdmission | null;
  expect(admitted).not.toBeNull();
  for (const [index, file] of files.entries()) {
    const item = admitted!.manifest.items[index]!;
    expect(item.sourcePixelDigest).toBe(hash(file.rgba));
    const request = items.find(value => value.itemId === item.itemId)!;
    expect(hash(Buffer.from(request.source.rgbaBase64, 'base64'))).toBe(item.sourcePixelDigest);
  }
  const reviews = turns.filter(turn => turn.cohortBinding);
  expect(reviews).toHaveLength(3);
  expect(reviews[0]?.routing).toEqual({ route: 'expert-critic', reason: 'cohort-canary' });
  expect(reviews.slice(1).every(review => review.routing.route === 'critic' && review.routing.reason === 'critic')).toBe(true);
  expect(new Set(reviews.map(turn => turn.taskId)).size).toBe(3);
  for (const review of reviews) {
    expect(review.role).toBe('critic'); expect(review.planAllowed).toBe(false);
    expect(review.previousProgram).toBeNull(); expect(review.journal).toEqual([]); expect(review.observations).toEqual([]);
    expect(review.previews.map(preview => preview.role).sort()).toEqual(['candidate', 'source']);
  }
  await expect(set.getByRole('button', { name: SET.open('exception.png'), exact: true })).toHaveCount(0);
  await expect(set.getByText(SET.states['needs-repair'], { exact: true })).toBeVisible();
  const tabsBefore = await page.locator('[data-document-tab]').count();
  await set.getByRole('button', { name: SET.open('partial.png'), exact: true }).click();
  await expect.poll(() => page.locator('[data-document-tab]').count()).toBe(tabsBefore + 1);
  const opened = await page.evaluate(() => window.gimpshopAutomation!.getStatus().document!);
  expect(opened.id).not.toBe(original.id);
  expect(opened.width).toBe(32); expect(opened.height).toBe(24);
  await set.getByRole('button', { name: SET.back, exact: true }).click();
  const capture = panel.getByRole('button', { name: SETUP.useCurrentPhoto, exact: true });
  if (!await capture.isVisible()) await panel.getByRole('button', { name: SETUP.showSetup, exact: true }).click();
  await capture.click();
  await expect.poll(async () => {
    const url = await panel.locator('img').first().getAttribute('src');
    if (!url?.startsWith('data:image/png;base64,')) return false;
    const pixels = PNG.sync.read(Buffer.from(url.slice('data:image/png;base64,'.length), 'base64')).data;
    return pixels[3] === 3 && Math.abs(pixels[0]! - 40) <= 1 && Math.abs(pixels[1]! - 180) <= 1 && Math.abs(pixels[2]! - 80) <= 1;
  }).toBe(true);
  // Return to the settled set and repair the exception as a new individual task.
  await panel.getByLabel(SETUP.pairingAddress, { exact: true }).fill(pairing);
  await panel.getByRole('button', { name: SETUP.checkWorker, exact: true }).click();
  await expect(panel.getByRole('button', { name: SET.entry, exact: true })).toBeEnabled();
  await panel.getByRole('button', { name: SET.entry, exact: true }).click();
  const recoveredSet = page.getByRole('region', { name: SET.title, exact: true });
  await recoveredSet.getByRole('combobox', { name: SET.project, exact: true }).selectOption({ label: 'Cohort fixture' });
  await recoveredSet.getByRole('button', { name: SET.previousSet(goal), exact: true }).click();
  const readCohorts = () => page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('gimpshop-library');
      request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
    });
    try {
      const rows = await new Promise<unknown[]>((resolve, reject) => {
        const request = db.transaction('imageCohorts').objectStore('imageCohorts').getAll();
        request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
      });
      return JSON.stringify(rows);
    } finally { db.close(); }
  });
  const beforeRepair = await readCohorts();
  const beforeTurns = turns.length; const beforeExperiments = experiments.length;
  const tabsBeforeRepair = await page.locator('[data-document-tab]').count();
  await recoveredSet.getByRole('button', { name: SET.repair('exception.png'), exact: true }).click();
  await expect(panel.getByText(SET.repairReady, { exact: true })).toBeVisible();
  await expect(panel.getByRole('textbox', { name: SETUP.goal, exact: true })).toBeFocused();
  await expect(panel.getByRole('textbox', { name: SETUP.goal, exact: true })).toHaveValue(goal);
  await expect(panel.getByLabel(SETUP.pairingAddress, { exact: true })).toHaveValue(pairing);
  await expect(panel.getByRole('button', { name: COPY.start, exact: true })).toBeDisabled();
  await expect.poll(() => page.locator('[data-document-tab]').count()).toBe(tabsBeforeRepair + 1);
  const repairedDocument = await page.evaluate(() => window.gimpshopAutomation!.getStatus().document!);
  expect(repairedDocument.id).not.toBe(opened.id);
  expect(repairedDocument.id).not.toBe(original.id);
  await expect.poll(async () => {
    const url = await panel.locator('img').first().getAttribute('src');
    if (!url?.startsWith('data:image/png;base64,')) return false;
    const pixels = PNG.sync.read(Buffer.from(url.slice('data:image/png;base64,'.length), 'base64')).data;
    return hash(pixels) === hash(files[2]!.rgba);
  }).toBe(true);
  expect(turns).toHaveLength(beforeTurns); expect(experiments).toHaveLength(beforeExperiments);
  expect(await readCohorts()).toBe(beforeRepair);
  expect(await page.evaluate(() => window.gimpshopAutomation!.getStatus().history.undoCount)).toBe(0);
  await panel.getByRole('button', { name: SETUP.checkWorker, exact: true }).click();
  await panel.getByRole('checkbox', { name: SETUP.previews, exact: false }).check();
  await expect(panel.getByRole('button', { name: COPY.start, exact: true })).toBeEnabled();
  await panel.getByRole('button', { name: COPY.start, exact: true }).click();
  await expect(panel.getByRole('button', { name: COPY.keep, exact: true })).toBeEnabled();
  const repairTurns = turns.slice(beforeTurns);
  const repairCritic = repairTurns.find(turn => turn.role === 'critic');
  expect(repairCritic).toBeDefined();
  expect(repairCritic!.requirements.map(({ id, text }) => ({ id, text }))).toEqual(admitted!.manifest.visualRequirements);
  const repairBindings = methodBindings.filter(binding => binding.taskId === repairCritic!.taskId);
  expect(repairBindings.length).toBeGreaterThan(0);
  expect(repairBindings.every(binding => JSON.stringify(binding.requirementIds) === JSON.stringify(admitted!.manifest.visualRequirements.map(value => value.id)))).toBe(true);
  expect(repairTurns.every(turn => !turn.cohortBinding && !items.some(item => item.taskId === turn.taskId))).toBe(true);
  expect(new Set(repairTurns.map(turn => turn.taskId)).size).toBe(1);
  expect(experiments.length).toBeGreaterThan(beforeExperiments);
  await panel.getByRole('button', { name: COPY.keep, exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.gimpshopAutomation?.getStatus().history.undoCount)).toBe(1);
  expect(await page.evaluate(() => window.gimpshopAutomation!.getStatus().document!.id)).toBe(repairedDocument.id);
  expect(await readCohorts()).toBe(beforeRepair);
  await page.locator(`[data-document-tab="${originalTab}"] [role="tab"]`).click();
  await expect.poll(() => page.evaluate(() => window.gimpshopAutomation?.getStatus().document?.id)).toBe(original.id);
  expect(await page.evaluate(() => window.gimpshopAutomation!.getStatus().document)).toEqual(original);
  expect(await page.evaluate(() => window.gimpshopAutomation!.getStatus().history.undoCount)).toBe(1);
  await testInfo.attach('cohort-browser-mock-worker', { body: JSON.stringify({ worker: 'mock loopback responses; no real model or Python execution', sourceDigests: admitted!.manifest.items.map(item => item.sourcePixelDigest), itemTasks: items.map(item => item.taskId), criticTasks: reviews.map(review => review.taskId), exception: 'exception.png', newDocument: opened.id, originalDocument: original.id }), contentType: 'application/json' });
});
