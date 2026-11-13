import { readFile } from 'node:fs/promises';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { CURRENT_SIX_GOLDEN } from '@/lib/automation/agent/run/persistedAgentRunReceipt.testFixtures';
import {
  CURRENT_SIX_HISTORY_ENTRY_JSON,
} from './agent-colocation-history-fixture';

interface Status {
  readonly activeLayer: { readonly id: string; readonly name: string; readonly opacity: number; readonly visible: boolean } | null;
  readonly document: { readonly height: number; readonly id: string; readonly name: string; readonly revision: number; readonly width: number } | null;
  readonly experienceMode: 'essentials' | 'pro';
  readonly history: { readonly redoCount: number; readonly undoCount: number };
  readonly structure: { readonly layerCount: number; readonly maskCount: number };
}

interface LibraryProject {
  readonly id: string;
  readonly name: string;
  readonly documents: readonly { readonly id: string; readonly title: string }[];
}

interface AutomationApi {
  readonly createBlankDocument: (payload: { height: number; name: string; width: number }) => Promise<unknown>;
  readonly createProject: (name: string) => Promise<LibraryProject>;
  readonly getStatus: () => Status;
  readonly listProjects: () => Promise<LibraryProject[]>;
}

interface AutomationWindow {
  gimpshopAutomation?: AutomationApi;
}

interface ArtifactGuard {
  readonly assert: () => Promise<void>;
}

interface StoredReceipt {
  readonly budget: Record<string, unknown>;
  readonly counts: {
    readonly attemptsReverted: number;
    readonly mutationAuthorityConsumed: number;
    readonly mutationAuthorityRefunded: number;
    readonly provenMutations: number;
    readonly turns: number;
    readonly visualObservations: number;
  };
  readonly inspections: readonly { readonly documentRevision: number; readonly sampleCount: number; readonly scope: string }[];
  readonly journal: readonly {
    readonly errorCode: string | null;
    readonly kind: string;
    readonly outcome: string;
    readonly revisionAfter: number;
    readonly revisionBefore: number;
    readonly sideEffect: string;
    readonly summaryCode: string;
    readonly tool: string;
  }[];
  readonly model: string;
  readonly profile: string;
  readonly terminal: { readonly stage: string; readonly status: string };
  readonly version: string;
}

function errors(page: Page): () => void {
  const messages: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') messages.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => messages.push(`pageerror: ${error.message}`));
  return () => expect(messages, messages.join('\n')).toEqual([]);
}

async function installArtifactGuards(page: Page): Promise<ArtifactGuard> {
  const ownOrigin = new URL(test.info().project.use.baseURL as string).origin;
  const sourceRequests: string[] = [];
  const foreignRequests: string[] = [];
  const builtScripts: string[] = [];
  const companionRequests: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.origin === ownOrigin && /\.m?js(?:$|\?)/u.test(url.pathname)) builtScripts.push(url.pathname);
    if (url.origin !== ownOrigin) foreignRequests.push(request.url());
    if (url.pathname.startsWith('/src/')) sourceRequests.push(request.url());
  });
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== ownOrigin || url.pathname.startsWith('/src/')) {
      await route.abort('blockedbyclient');
      return;
    }
    if (url.pathname.startsWith('/__gimpshop/local-ai/')) {
      companionRequests.push(url.pathname);
      await route.abort('blockedbyclient');
      return;
    }
    await route.continue();
  });
  return {
    assert: async () => {
      expect(foreignRequests, `unexpected external request(s): ${foreignRequests.join('\n')}`).toEqual([]);
      expect(sourceRequests, `built artifact requested source module(s): ${sourceRequests.join('\n')}`).toEqual([]);
      expect(builtScripts.some((path) => path.startsWith('/assets/'))).toBe(true);
      expect(companionRequests, `unexpected companion request(s): ${companionRequests.join('\n')}`).toEqual([]);
      const globals = await page.evaluate(() => {
        const candidate = window as unknown as Record<string, unknown>;
        return {
          reviewedProcedureFault: '__gimpshopReviewedProcedureV3Fault' in candidate,
          seriesRunnerHold: '__gimpshopSeriesRunnerHold' in candidate,
        };
      });
      expect(globals).toEqual({ reviewedProcedureFault: false, seriesRunnerHold: false });
    },
  };
}

async function openEditor(page: Page): Promise<ArtifactGuard> {
  const guard = await installArtifactGuards(page);
  await page.addInitScript(() => window.localStorage.clear());
  await page.goto('/');
  await expect(page.locator('#canvas-workspace')).toBeVisible();
  await expect.poll(() => page.evaluate(() => Boolean((window as AutomationWindow).gimpshopAutomation))).toBe(true);
  await expect(page.locator('#project-hub')).toBeVisible();
  return guard;
}

async function status(page: Page): Promise<Status> {
  return page.evaluate(() => {
    const api = (window as AutomationWindow).gimpshopAutomation;
    if (!api) throw new Error('Automation bridge unavailable.');
    return api.getStatus();
  });
}

async function openSample(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Open the layered sample document' }).click();
  await expect.poll(async () => (await status(page)).structure.layerCount, { timeout: 30_000 }).toBe(7);
  await expect(page.locator('#project-hub')).toBeHidden();
  const toggle = page.locator('button[data-experience-mode="essentials"]');
  await expect(toggle).toBeVisible();
  await toggle.click();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
}

async function openLegacy(page: Page): Promise<Locator> {
  const shortcut = page.locator('[data-agent-run-topbar-shortcut]');
  await expect(shortcut).toBeVisible();
  await shortcut.click();
  const host = page.locator('[data-creative-partner-host="true"]');
  await expect(host.locator('[data-ask-composer="true"]')).toBeVisible();
  // ASK6: Advanced Details folded into Ask's one More Options disclosure, below the box.
  await host.getByText('More Options', { exact: true }).click();
  await host.getByRole('button', { name: 'End Ask & Open Agent Run', exact: true }).click();
  const workspace = page.getByRole('region', { exact: true, name: 'Interactive Agent Run' });
  await expect(workspace).toBeVisible();
  /*
    OAS M4 (ADR 0088, root's decision 16) — the one pace step. The one intake
    has one seat and its label follows the rung; the default pace is
    `dont-stop`, which reads "Make It". The cases in this file that prepare an
    exact preview and approve each mutation exercise ADR 0004/0024's reviewed
    tempo, which IS rung B, so the pace this opener wants is `review`.
  */
  const reviewPace = workspace.locator('[data-agent-run-pace="review"]');
  await expect(reviewPace).toBeVisible();
  await reviewPace.check();
  await expect(reviewPace).toBeChecked();
  await workspace.locator('#agent-run-goal').focus();
  return workspace;
}

/*
  OAS M4c (ADR 0088, ruling 5c) — the Procedure tab is gone; a step list is
  opened from the prompt. The intake's Steps affordance mounts the same
  admission shell the tab mounted, in place, so every assertion about the
  shell below is unchanged; only the door moved.
*/
async function openSteps(workspace: Locator): Promise<Locator> {
  await workspace.locator('[data-agent-intake-affordance="steps"]').click();
  const host = workspace.getByTestId('agent-run-steps-pause');
  await expect(host).toBeVisible();
  return host;
}

async function chooseLocalPlanner(workspace: Locator): Promise<void> {
  const sources = workspace.getByTestId('agent-run-source-disclosure');
  if ((await sources.getAttribute('open')) === null) await sources.locator('summary').click();
  await workspace.getByTestId('agent-run-source-local-planner').check();
}

async function openLedger(page: Page): Promise<Locator> {
  const toggle = page.getByRole('button', { exact: true, name: 'Ledger' });
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  const ledger = page.getByRole('region', { exact: true, name: 'Run ledger' });
  await expect(ledger).toHaveAttribute('data-agent-workspace-ledger', 'open');
  return ledger;
}

async function seedCurrentSixHistory(page: Page): Promise<void> {
  await page.evaluate(async (receiptJson) => {
    const entry = JSON.parse(receiptJson) as Record<string, unknown>;
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('gimpshop-agent-run-history', 1);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains('runs')) {
          const runs = database.createObjectStore('runs', { keyPath: 'id' });
          runs.createIndex('byEndedAt', 'endedAt');
        }
      };
      request.onerror = () => reject(request.error ?? new Error('History fixture database open failed.'));
      request.onsuccess = () => {
        const database = request.result;
        const transaction = database.transaction('runs', 'readwrite');
        const store = transaction.objectStore('runs');
        store.clear();
        store.add(entry);
        transaction.onerror = () => reject(transaction.error ?? new Error('History fixture write failed.'));
        transaction.oncomplete = () => { database.close(); resolve(); };
      };
    });
  }, CURRENT_SIX_HISTORY_ENTRY_JSON);
}

async function createProject(page: Page, name: string): Promise<LibraryProject> {
  return page.evaluate(async (projectName) => {
    const api = (window as AutomationWindow).gimpshopAutomation;
    if (!api) throw new Error('Automation bridge unavailable.');
    return api.createProject(projectName);
  }, name);
}

async function dropPng(page: Page, target: Locator): Promise<void> {
  const transfer = await page.evaluateHandle(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 16;
    canvas.height = 16;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas fixture unavailable.');
    context.fillStyle = '#5e83cc';
    context.fillRect(0, 0, 16, 16);
    const transfer = new DataTransfer();
    return new Promise<DataTransfer>((resolve) => canvas.toBlob((blob) => {
      if (!blob) throw new Error('PNG fixture encoding failed.');
      transfer.items.add(new File([blob], 'context-member.png', { type: 'image/png' }));
      resolve(transfer);
    }, 'image/png'));
  });
  await target.dispatchEvent('dragover', { dataTransfer: transfer });
  await target.dispatchEvent('drop', { dataTransfer: transfer });
  await transfer.dispose();
}

test('built artifact opens a fresh Agent Run and resolves the former Replay consumer', async ({ page }) => {
  const clean = errors(page);
  const guard = await openEditor(page);
  await openSample(page);
  const workspace = await openLegacy(page);
  await expect(workspace.getByRole('textbox', { name: 'Agent Run goal' })).toBeVisible();
  await chooseLocalPlanner(workspace);
  await expect(workspace.getByTestId('agent-run-source-local-planner')).toBeChecked();
  const goal = workspace.getByRole('textbox', { name: 'Agent Run goal' });
  await goal.fill('Give this a warm vintage look.');
  const storyboard = workspace.getByTestId('agent-ghost-storyboard');
  await expect(storyboard).toBeVisible();
  await expect(storyboard.getByTestId('agent-ghost-steps').locator(':scope > li')).toHaveCount(3);
  await storyboard.getByRole('button', { name: 'Ghost preview' }).click();
  await expect(storyboard.getByRole('img', {
    name: 'Uncommitted ghost preview of the complete local plan',
  })).toBeVisible();

  await goal.fill('Set the active layer opacity to 50%.');
  const beforeStrength = await status(page);
  await workspace.getByRole('button', { name: 'Prepare Exact Preview' }).click();
  const consent = workspace.getByTestId('agent-run-interactive-s-consent');
  await expect(consent).toBeVisible({ timeout: 30_000 });
  await consent.check();
  await workspace.getByRole('button', { name: 'Ask Local Planner For A Proposal', exact: true }).click();
  const strength = page.locator('[data-agent-proposal-strength-rail="true"]');
  await expect(strength).toHaveCount(1);
  const slider = strength.getByRole('slider', { name: 'Proposal strength' });
  await expect(slider).toBeVisible();
  await expect(slider).toHaveAttribute('aria-valuenow', '1');
  await slider.press('ArrowDown');
  await expect(slider).toHaveAttribute('aria-valuenow', '0.99');
  await expect(slider).toHaveAttribute('aria-valuetext', /^99% strength\./u);
  await slider.press('Shift+ArrowUp');
  await expect(slider).toHaveAttribute('aria-valuenow', '1.09');
  await expect(slider).toHaveAttribute('aria-valuetext', /^109% strength\./u);
  await slider.press('Escape');
  await expect(strength).toHaveCount(0);
  expect(await status(page)).toEqual(beforeStrength);
  await guard.assert();
  clean();
});

test('built artifact opens a canonical stored run in Replay and scrubs its position', async ({ page }) => {
  const clean = errors(page);
  const guard = await openEditor(page);
  await openSample(page);
  await openLegacy(page);
  const ledger = await openLedger(page);
  const historyDisclosure = ledger.getByTestId('agent-run-history');
  if ((await historyDisclosure.getAttribute('open')) === null) await historyDisclosure.locator('summary').click();
  await expect(historyDisclosure).toHaveAttribute('open', '');
  const history = ledger.getByRole('region', { name: 'Agent Run History' });
  const storedRuns = history.getByRole('list', { name: 'Stored Agent Runs' });
  await expect(history.getByRole('button', { name: 'Refresh' })).toBeEnabled({ timeout: 15_000 });
  await seedCurrentSixHistory(page);
  await history.getByRole('button', { name: 'Refresh' }).click();
  await expect(storedRuns.getByRole('listitem')).toHaveCount(1, { timeout: 15_000 });
  await storedRuns.getByRole('button').first().click();
  await expect(history.getByRole('button', { name: 'Download Run Receipt' })).toBeVisible();
  const downloadPromise = page.waitForEvent('download');
  await history.getByRole('button', { name: 'Download Run Receipt' }).click();
  const download = await downloadPromise;
  const downloadPath = await download.path();
  expect(downloadPath).toBeTruthy();
  const receipt = JSON.parse(await readFile(downloadPath!, 'utf8')) as StoredReceipt;
  expect(JSON.stringify(receipt)).toBe(CURRENT_SIX_GOLDEN);
  expect(receipt.version).toBe('agent-run-receipt-v1');
  expect(Object.keys(receipt.counts).sort()).toEqual([
    'attemptsReverted',
    'mutationAuthorityConsumed',
    'mutationAuthorityRefunded',
    'provenMutations',
    'turns',
    'visualObservations',
  ]);
  expect(receipt.terminal).toEqual({ stage: 'finished', status: 'agent-completed' });
  expect(receipt.inspections.length).toBeGreaterThan(0);
  const inspection = receipt.journal.find((entry) => entry.tool === 'gimpshop.inspect_image');
  expect(inspection).toMatchObject({
    errorCode: null,
    kind: 'execution',
    outcome: 'ok',
    revisionAfter: inspection?.revisionBefore,
    sideEffect: 'none',
    summaryCode: 'executed',
  });
  const inspectionEvidence = receipt.inspections.find(
    (entry) => entry.documentRevision === inspection?.revisionAfter,
  );
  expect(inspectionEvidence).toMatchObject({ scope: 'document' });
  expect(inspectionEvidence?.sampleCount).toBeGreaterThan(0);
  expect(receipt.journal.length).toBeGreaterThan(0);
  const replay = ledger.getByRole('button', { name: 'Replay Stored Run' });
  await expect(replay).toBeVisible();
  await replay.click();
  const dialog = page.getByRole('dialog', { name: 'Replay Stored Run' });
  await expect(dialog).toBeVisible();
  const slider = dialog.getByRole('slider', { name: 'Replay position' });
  await expect(slider).toBeVisible();
  await expect(slider).toHaveAttribute('aria-valuemin', '0');
  await expect(slider).toHaveAttribute('aria-valuemax', '1');
  await expect(slider).toHaveAttribute('aria-valuenow', '0');
  await expect(dialog).toContainText('Numeric inspection');
  await slider.press('End');
  await expect(slider).toHaveAttribute('aria-valuenow', '1');
  await slider.press('Home');
  await expect(slider).toHaveAttribute('aria-valuenow', '0');
  await guard.assert();
  clean();
});

test('built artifact executes a Reviewed Procedure with exact mutation and final-review boundaries', async ({ page }) => {
  const clean = errors(page);
  const guard = await openEditor(page);
  const name = 'Colocation procedure target';
  await page.evaluate(async (documentName) => {
    const api = (window as AutomationWindow).gimpshopAutomation;
    if (!api) throw new Error('Automation bridge unavailable.');
    await api.createBlankDocument({ height: 96, name: documentName, width: 128 });
  }, name);
  await page.getByText(name, { exact: true }).click();
  const toggle = page.locator('button[data-experience-mode="essentials"]');
  await toggle.click();
  const workspace = await openLegacy(page);
  await openSteps(workspace);
  const procedure = workspace.getByRole('region', { name: 'Reviewed Procedure' });
  await procedure.getByRole('textbox', { name: 'Reviewed procedure JSON' }).fill(JSON.stringify({
    version: 'agent-procedure-v3', title: 'Built colocation procedure',
    policy: { review: 'after-every-mutation', assertionFailure: 'stop-for-review' },
    roles: [{ key: 'subject', label: 'Subject art', accepts: ['raster'] }], targetSets: [],
    body: [{ kind: 'call', id: 'hide-subject', title: 'Hide subject', tool: 'gimpshop.set_layer_properties', target: { kind: 'role', role: 'subject' }, args: { visible: false } }],
  }));
  await procedure.getByRole('button', { name: 'Review Imported Procedure' }).click();
  await expect(procedure).toHaveAttribute('data-agent-procedure-v3-status', 'binding');
  await procedure.getByRole('combobox', { name: 'Bind Subject art' }).selectOption({ index: 1 });
  await procedure.getByRole('button', { name: 'Bind Roles' }).click();
  await procedure.getByRole('button', { name: 'Prepare Exact Preview' }).click();
  const before = await status(page);
  expect(before.document?.id).toBeTruthy();
  expect(before.activeLayer?.id).toBeTruthy();
  await expect(procedure).toHaveAttribute('data-agent-procedure-v3-status', 'preview-ready');
  await procedure.getByRole('button', { name: 'Run Until Next Review' }).click();
  await expect(procedure).toHaveAttribute('data-agent-procedure-v3-status', 'review-required');
  const afterMutation = await status(page);
  expect(afterMutation.document).toMatchObject({ id: before.document?.id, revision: (before.document?.revision ?? 0) + 1 });
  expect(afterMutation.activeLayer).toMatchObject({ id: before.activeLayer?.id, name: before.activeLayer?.name, visible: false });
  expect(afterMutation.history.undoCount).toBe(before.history.undoCount + 1);
  expect(afterMutation.history.redoCount).toBe(before.history.redoCount);
  await expect(procedure).toHaveAttribute('data-agent-procedure-v3-final-review', 'required');
  await expect(procedure.getByRole('button', { name: 'Accept Final Result' })).toBeEnabled({ timeout: 15_000 });
  await procedure.getByRole('button', { name: 'Accept Final Result' }).click();
  await expect(procedure).toHaveAttribute('data-agent-procedure-v3-status', 'complete');
  expect(await status(page)).toEqual(afterMutation);
  await guard.assert();
  clean();
});

test('built artifact saves a completed local run as a Procedure Skill and reopens it in Reviewed Procedure', async ({ page }) => {
  const clean = errors(page);
  const guard = await openEditor(page);
  const documentName = 'Built skill target';
  await page.evaluate(async (name) => {
    const api = (window as AutomationWindow).gimpshopAutomation;
    if (!api) throw new Error('Automation bridge unavailable.');
    await api.createBlankDocument({ height: 96, name, width: 128 });
  }, documentName);
  await page.getByText(documentName, { exact: true }).click();
  await page.locator('button[data-experience-mode="essentials"]').click();
  const workspace = await openLegacy(page);
  const before = await status(page);
  await chooseLocalPlanner(workspace);
  await workspace.getByRole('textbox', { name: 'Agent Run goal' }).fill('Set the active layer opacity to 50%.');
  await workspace.getByRole('button', { name: 'Prepare Exact Preview' }).click();
  const consent = workspace.getByTestId('agent-run-interactive-s-consent');
  await expect(consent).toBeVisible({ timeout: 30_000 });
  await consent.check();
  await workspace.locator('[data-agent-run-primary-action]').click();
  await expect(workspace.getByTestId('agent-run-local-planner-intent')).toBeVisible();
  const conversation = workspace.getByRole('region', { exact: true, name: 'Agent Run Conversation' });
  await conversation.getByRole('button', { name: 'Approve' }).click();
  const afterMutation = await status(page);
  expect(afterMutation.document).toMatchObject({ id: before.document?.id, revision: (before.document?.revision ?? 0) + 1 });
  expect(afterMutation.activeLayer).toMatchObject({ id: before.activeLayer?.id, opacity: 0.5 });
  expect(afterMutation.history.undoCount).toBe(before.history.undoCount + 1);
  expect(afterMutation.history.redoCount).toBe(before.history.redoCount);
  await expect(workspace.getByRole('heading', { name: 'Applied — Review Result' })).toBeVisible();
  if ((await consent.count()) === 0) await workspace.getByRole('button', { name: /Prepare Exact Preview|Refresh Exact Preview/u }).click();
  const freshConsent = workspace.getByTestId('agent-run-interactive-s-consent');
  await expect(freshConsent).toBeVisible();
  if (!(await freshConsent.isChecked())) await freshConsent.check();
  const continueRun = workspace.locator('[data-agent-run-primary-action]');
  await expect(continueRun).toHaveAccessibleName('Review & Continue');
  await continueRun.click();
  await conversation.getByRole('button', { name: 'Approve' }).click();
  const reuse = workspace.getByRole('region', { name: 'Reuse This Run' });
  await expect(reuse).toBeVisible();
  const name = reuse.getByLabel('Local skill name');
  await name.fill('built-colocation-skill');
  await reuse.getByRole('button', { name: 'Save to Skill Library' }).click();
  await expect(reuse).toContainText('Saved “built-colocation-skill” version 1 locally.');
  await reuse.getByRole('button', { name: 'Review Saved Skill' }).click();
  // OAS M4c (ruling 5c): the saved skill lands in the intake's Steps host,
  // which takes focus, instead of a Procedure tab.
  const stepsHost = workspace.getByTestId('agent-run-steps-pause');
  await expect(stepsHost).toBeVisible();
  await expect(stepsHost).toBeFocused();
  await expect(workspace.getByRole('heading', { name: 'Reviewed Procedure V3' })).toBeVisible();
  await expect(workspace.getByLabel('Bind Target layer 1')).toHaveValue('');
  await expect(workspace.locator('[data-agent-procedure-v3-primary-action]')).toBeDisabled();
  expect(await status(page)).toEqual(afterMutation);
  await guard.assert();
  clean();
});

test('built artifact carries a Library member through the Project Context handoff into Agent Run', async ({ page }) => {
  const clean = errors(page);
  const guard = await openEditor(page);
  const project = await createProject(page, 'Built Context Handoff');
  expect(project).toMatchObject({ id: expect.any(String), name: 'Built Context Handoff', documents: [] });
  await page.getByRole('button', { exact: true, name: 'Projects' }).click();
  const section = page.locator('[data-hub-section="projects"]');
  const card = section.locator(`[data-project-card="${project.id}"]`);
  await expect(card).toBeVisible();
  await card.click();
  const detail = page.locator(`[data-project-detail="${project.id}"]`);
  await dropPng(page, detail);
  const tile = detail.locator('[data-project-doc-tile]').first();
  await expect(tile).toBeVisible();
  const importedDocumentId = await tile.getAttribute('data-project-doc-tile');
  expect(importedDocumentId).toBeTruthy();
  const afterImport = await page.evaluate(async () => {
    const api = (window as AutomationWindow).gimpshopAutomation;
    if (!api) throw new Error('Automation bridge unavailable.');
    return api.listProjects();
  });
  const importedProject = afterImport.find((entry) => entry.id === project.id);
  expect(importedProject).toMatchObject({ id: project.id, name: project.name, documents: [{ id: importedDocumentId, title: 'context-member' }] });
  await tile.getByRole('button', { name: /^Open / }).click();
  await expect(page.locator('.app-chrome')).toHaveAttribute('data-hub-open', 'false');
  const opened = await status(page);
  expect(opened.document).toMatchObject({
    height: 16,
    name: 'context-member',
    width: 16,
  });
  expect(opened.document?.id).toEqual(expect.any(String));
  expect(opened.document?.id).not.toBe(importedDocumentId);
  await page.getByRole('button', { name: 'Back to the Project Hub' }).click();
  if (await detail.isVisible()) await detail.getByRole('button', { name: 'Back to all projects', exact: true }).click();
  await page.getByRole('button', { exact: true, name: 'Projects' }).click();
  await card.click();
  const briefToggle = detail.locator('[data-project-brief-toggle="true"]');
  if ((await briefToggle.getAttribute('aria-expanded')) !== 'true') await briefToggle.click();
  const editor = detail.locator('[data-project-brief-editor="true"]');
  await expect(editor).toBeVisible();
  await editor.locator('[data-project-brief-field="objective"]').fill('Keep the member photo warm');
  await editor.locator('[data-project-brief-field="keep"]').fill('Skin tones stay natural');
  await editor.locator('[data-project-brief-field="avoid"]').fill('Clipped highlights');
  await editor.locator('[data-project-brief-field="successChecks"]').fill('The photo reads as a warm evening set');
  await editor.locator('[data-project-brief-publish="true"]').focus();
  await editor.locator('[data-project-brief-publish="true"]').click();
  const workspace = page.getByRole('region', { exact: true, name: 'Interactive Agent Run' });
  await expect(workspace).toBeVisible();
  await expect(workspace.getByRole('textbox', { name: 'Agent Run goal' })).toHaveValue(/Keep the member photo warm/u);
  const projects = await page.evaluate(async () => {
    const api = (window as AutomationWindow).gimpshopAutomation;
    if (!api) throw new Error('Automation bridge unavailable.');
    return api.listProjects();
  });
  expect(projects.find((entry) => entry.id === project.id)).toMatchObject({
    id: project.id,
    name: project.name,
    documents: [{ id: importedDocumentId, title: 'context-member' }],
  });
  await guard.assert();
  clean();
});
