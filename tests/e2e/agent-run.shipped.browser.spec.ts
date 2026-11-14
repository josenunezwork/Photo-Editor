import { readdir, readFile } from 'node:fs/promises';
import { join, sep } from 'node:path';

import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { inspectLibraryProjectBriefGoalBlockV1 } from '@/lib/automation/agent/brief/agentBriefProjectCompiler';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { RECOVERY_REVIEW_COPY } from '@/ui/canvas/recoverySessionCopy';
import { AGENT_INTAKE_MARK_COPY } from '@/ui/automation/agentRun/autopilot/autopilotCopy';
import { AGENT_PLAN_LOCAL_PREVIEW_CONSENT_COPY } from '@/ui/automation/agentRun/workspace/copy';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { CREATIVE_PARTNER_HOST_COPY } from '@/ui/automation/agentRun/creative/partner/host/creativePartnerHostCopy';
import { ASK_WORKSPACE_LOAD_COPY } from '@/ui/layout/askWorkspaceLoadCopy';
import { AUTOMATION_JOB_LATE_CANCEL_COPY } from '@/ui/automation/jobs/automationJobsViewModel';
import { studioExitCopy } from '@/ui/creativeStudio/creativeStudioCopy';

const R2_BACKGROUND_GOAL = 'Select the background, mask it, and add a vignette.';

/**
 * IMP24 integration: the flag split, the agent-lazy segment, and the precache
 * exclusion have all landed, so these probes assert the real shipped artifact.
 * Kept as a named no-op so each spec still reads as a shipped-artifact claim.
 */
function expectMergedArtifact(): void {
  // Intentionally empty: the merged production build is the subject now.
}

/* -------------------------------------------------------------------------- *
 * Shipped-artifact helpers
 *
 * This config serves `dist/` through `vite preview`. `/src/**` does not exist
 * there, so ANY `page.evaluate(() => import("/src/..."))` fails with
 * `Failed to fetch dynamically imported module`. That is not a flake — it is
 * the whole point of this suite: a shipped-artifact spec may only use what a
 * user's browser actually receives.
 *
 * The three legal instruments, and nothing else:
 *   1. real UI interaction (menus, buttons, keyboard);
 *   2. `window.gimpshopAutomation`, which ships unconditionally
 *      (`src/automationRuntime/AutomationBridge.tsx` assigns it with no flag gate);
 *   3. DOM assertions and `page.on("request")` observation.
 *
 * The helpers below are deliberately LOCAL rather than imported from
 * `tests/e2e/helpers.ts`. Those helpers belong to the dev-server suites, which
 * may legitimately grow a `/src/**` browser import at any time; this file must
 * be provably free of one, so it keeps its runtime helpers local. Its source
 * imports are test-runner copy contracts and are never evaluated by the
 * shipped page.
 * -------------------------------------------------------------------------- */

/** The slice of the shipped automation status this suite reads. */
interface ShippedStatus {
  document: { name: string; revision: number } | null;
  experienceMode: 'essentials' | 'pro';
  history: { redoCount: number; undoCount: number };
  structure: { layerCount: number; maskCount: number };
}

interface ShippedAutomationWindow {
  gimpshopAutomation?: { getStatus: () => ShippedStatus };
}

interface BrowserErrorCollector {
  assertClean: () => void;
}

function collectBrowserErrors(page: Page): BrowserErrorCollector {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push('console: ' + message.text());
  });
  page.on('pageerror', (error) => {
    errors.push('pageerror: ' + error.message);
  });
  return { assertClean: () => expect(errors, errors.join('\n')).toEqual([]) };
}

/**
 * The bridge arrives with a lazy chunk, and `getStatus` THROWS while the global
 * is absent — `expect.poll` does not retry a thrown error, so every read below
 * is gated on the global's mere existence first, on quiet ground.
 */
async function awaitAutomationBridge(page: Page): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => Boolean((window as ShippedAutomationWindow).gimpshopAutomation)), {
      message: 'The shipped automation bridge never appeared on window.',
      timeout: 30_000,
    })
    .toBe(true);
}

async function shippedStatus(page: Page): Promise<ShippedStatus> {
  return page.evaluate(() => {
    const api = (window as ShippedAutomationWindow).gimpshopAutomation;
    if (!api) throw new Error('The GIMPshop automation bridge is not ready.');
    return api.getStatus();
  });
}

function agentRunWorkspace(page: Page): Locator {
  return page.getByRole('region', { exact: true, name: 'Interactive Agent Run' });
}

/**
 * CP17 made Ask the public general entry. The top-bar control is the same seat,
 * but it now names and opens Ask, so the shipped artifact's entry proofs go
 * through Ask and reach the specialized legacy workspace only by Ask's own
 * explicit exit.
 */
function askShortcut(page: Page): Locator {
  return page.locator('[data-agent-run-topbar-shortcut]');
}

function askHost(page: Page): Locator {
  return page.locator('[data-creative-partner-host="true"]');
}

function askComposer(page: Page): Locator {
  return askHost(page).locator('[data-ask-composer="true"]');
}

async function openShippedAsk(page: Page): Promise<Locator> {
  const entry = askShortcut(page);
  await expect(entry).toHaveAccessibleName(ASK_ENTRY_COPY.open);
  await entry.click();
  await expect(askComposer(page)).toBeVisible();
  return askHost(page);
}

/**
 * The legacy exit lives inside Ask's one More Options disclosure (ASK6 folded
 * Advanced Details into it) once a session is live, and directly in the host's
 * own loading/failure state; a closed `<details>` keeps its contents out of
 * the accessibility tree entirely.
 */
async function openLegacyFromShippedAsk(page: Page): Promise<Locator> {
  const host = await openShippedAsk(page);
  const legacy = host.getByRole('button', { name: CREATIVE_PARTNER_HOST_COPY.legacy, exact: true });
  const advanced = host.getByText(ASK_COPY.moreOptions, { exact: true });
  await expect
    .poll(async () => (await advanced.count()) + (await legacy.count()))
    .toBeGreaterThan(0);
  if ((await advanced.count()) > 0) {
    await advanced.click();
  }
  await expect(legacy).toBeEnabled();
  await legacy.click();
  const workspace = agentRunWorkspace(page);
  await expect(workspace).toBeVisible();
  return workspace;
}

async function openShippedEditor(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.localStorage.clear();
  });
  await page.goto('/');
  await expect(page.locator('#canvas-workspace')).toBeVisible();
  // Gate BEFORE the document-open click, while the page is idle: after the
  // click the decode/compositor work saturates the main thread and every extra
  // evaluate round-trip is paid at its most expensive.
  await awaitAutomationBridge(page);
  await expect(page.locator('#project-hub')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'essentials');
}

async function openShippedLayeredSample(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Open the layered sample document' }).click();
  await expect
    .poll(async () => (await shippedStatus(page)).structure.layerCount, { timeout: 30_000 })
    .toBe(7);
  await expect.poll(async () => (await shippedStatus(page)).structure.maskCount).toBe(1);
  // Opening the sample leaves the hub for the editor; the top-bar Agent Run
  // shortcut only exists once the hub is closed.
  await expect(page.locator('#project-hub')).toBeHidden();
}

/**
 * The real top-bar workspace toggle, in place of the dev-only
 * `useEditorStore.getState().setExperienceMode("pro")`. Its accessible name is
 * parameterized by the current mode, so the stable contract is the
 * `data-experience-mode` attribute the button carries.
 */
async function enterProWorkspace(page: Page): Promise<void> {
  const toggle = page.locator('button[data-experience-mode="essentials"]');
  await expect(toggle).toBeVisible();
  await toggle.click();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
  await expect.poll(async () => (await shippedStatus(page)).experienceMode).toBe('pro');
}

async function prepareProLayeredDocument(page: Page): Promise<void> {
  await openShippedEditor(page);
  await openShippedLayeredSample(page);
  await enterProWorkspace(page);
  await expect(askShortcut(page)).toBeVisible();
}

async function openWorkspace(page: Page): Promise<Locator> {
  await prepareProLayeredDocument(page);
  const workspace = await openLegacyFromShippedAsk(page);
  await expect(workspace.getByLabel('Agent Run goal')).toBeVisible();
  /*
    OAS M4 (ADR 0088, root's decision 16) — the one pace step. The one intake
    has one seat and its label follows the rung; the default pace is
    `dont-stop`, which reads "Make It". Every case in this file exercises ADR
    0004/0024's reviewed tempo — Prepare Exact Preview, run consent, plan
    review, per-mutation approval — and that tempo IS rung B, so the pace this
    file wants is `review`. One step, in this file's own opener, with every
    assertion after it byte-identical.
  */
  const reviewPace = workspace.locator('[data-agent-run-pace="review"]');
  await expect(reviewPace).toBeVisible();
  await reviewPace.check();
  await expect(reviewPace).toBeChecked();
  // Hand focus back to the one prompt: checking a radio focuses it, and the
  // cases below assert what the surface does, not what this helper pressed.
  await workspace.locator('#agent-run-goal').focus();
  return workspace;
}

async function waitForQuietGround(workspace: Locator): Promise<void> {
  const primary = workspace.locator('[data-agent-run-primary-action]');
  await expect.poll(async () => (await primary.count()) === 1 && await primary.isEnabled()).toBe(true);
}

async function chooseLocalPlanner(workspace: Locator): Promise<void> {
  const source = workspace.getByTestId('agent-run-source-disclosure');
  await source.locator("summary[aria-label^='Run source — ']").click();
  const localPlanner = workspace.getByTestId('agent-run-source-local-planner');
  await expect(localPlanner).toBeEnabled();
  await localPlanner.check();
}

/**
 * Arms Plan Mode, states the composite background goal, and approves the
 * resulting five-step plan (one baseline read plus four working steps) with
 * standing preview consent.
 *
 * The composite recipe needs real pixels: on a blank document color-range
 * yields an empty selection and the mask step refuses, so every caller runs on
 * the layered sample.
 */
async function startStandingConsentPlan(workspace: Locator): Promise<void> {
  await chooseLocalPlanner(workspace);
  // OAS M6 — Plan Mode is the pace's "Review the plan, then run" position.
  const planPace = workspace.locator('[data-agent-run-pace="plan"]');
  await expect(planPace).toBeEnabled();
  await planPace.check();
  await expect(planPace).toBeChecked();
  await workspace.getByLabel('Agent Run goal').fill(R2_BACKGROUND_GOAL);
  await workspace.getByRole('button', { name: 'Prepare Exact Preview' }).click();
  // The run consent checkbox carries the same testid for both run sources, so
  // the keyless claim rides its WORDING, not its presence: on the local planner
  // it must promise the preview never leaves the browser, and Interactive S's
  // provider disclosure must not be on screen at all.
  const runConsent = workspace.getByTestId('agent-run-interactive-s-consent');
  await expect(runConsent).toBeVisible({ timeout: 30_000 });
  await expect(runConsent).toHaveAccessibleName(/Nothing leaves the browser/u);
  await expect(workspace.getByText(/Interactive S sends Google Gemini/u)).toHaveCount(0);
  await runConsent.check();
  await waitForQuietGround(workspace);
  const primary = workspace.locator('[data-agent-run-primary-action]');
  await expect(primary).toHaveAccessibleName('Ask Local Planner For A Proposal');
  await primary.click();
  const card = workspace.getByTestId('agent-run-plan-review');
  await expect(card).toBeVisible();
  await expect(
    workspace
      .locator('[data-agent-run-region="decision"]')
      .getByTestId('agent-run-plan-review'),
  ).toHaveCount(1);
  const planHeading = card.getByRole('heading', { name: 'Review This Plan' });
  await expect(planHeading).toBeFocused();
  await expect(primary).toHaveAccessibleName('Go to Plan Review ↓');
  await expect(primary).toBeEnabled();
  await primary.click();
  await expect(planHeading).toBeFocused();
  const steps = card.locator('[data-agent-plan-step-tool]');
  await expect(steps).toHaveCount(5);
  await expect(steps.first()).toHaveAttribute(
    'data-agent-plan-step-tool',
    'gimpshop.inspect_image',
  );
  await expect(steps.first()).toHaveAttribute(
    'data-agent-plan-step-prediction',
    'read-only',
  );
  await expect(steps.first()).toContainText('read only · no document change');
  const predictions = card.getByTestId('agent-run-plan-step-prediction');
  await expect(predictions).toHaveCount(4);
  await expect(predictions.last()).toHaveText(
    'Agent predicts: median brightness decreases',
  );
  await card
    .getByRole('checkbox', {
      name: AGENT_PLAN_LOCAL_PREVIEW_CONSENT_COPY,
    })
    .check();
  await expect(
    card.getByRole('checkbox', {
      name: AGENT_PLAN_LOCAL_PREVIEW_CONSENT_COPY,
    }),
  ).toBeFocused();
  await card.getByRole('button', { name: 'Approve Plan' }).click();
  await expect(workspace.getByTestId('agent-run-plan-preview-consent-chip')).toBeVisible();
  // Reads never inherit plan deferral. Approve the one baseline inspection
  // explicitly, then the four listed reversible mutations may continue under
  // the reviewed plan. This is a separate human gesture from plan approval.
  const conversation = workspace.getByRole('region', {
    exact: true,
    name: 'Agent Run Conversation',
  });
  const approveRead = conversation.getByRole('button', { name: 'Approve' });
  await expect(approveRead).toBeVisible();
  await approveRead.click();
  await expect(approveRead).toHaveCount(0);
}

async function awaitFinishedRun(workspace: Locator): Promise<void> {
  await expect
    .poll(() => workspace.locator("[data-agent-run-stage='finished']").count(), { timeout: 90_000 })
    .toBe(1);
}

async function distFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map(async (entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? distFiles(path) : [path];
  }));
  return nested.flat();
}

async function expectServiceWorkerControlled(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
}

test('ships Ask through the top-bar, Window menu, and keyboard-activated shortcut, and keeps the legacy exit', async ({ page }) => {
  expectMergedArtifact();
  const errors = collectBrowserErrors(page);

  // 1. The top-bar shortcut — and, from that same host, the explicit exit the
  //    specialized legacy workflows depend on.
  await prepareProLayeredDocument(page);
  await openLegacyFromShippedAsk(page);
  await expect(askHost(page)).toBeHidden();

  // 2. Window ▸ Panels ▸ Ask… — a fresh boot, so the surface it opens cannot be
  //    the one the top bar already opened.
  await prepareProLayeredDocument(page);
  await expect(askHost(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Window' }).click();
  await page.getByText('Panels', { exact: true }).hover();
  const menuItem = page.getByText(ASK_ENTRY_COPY.menu, { exact: true });
  await expect(menuItem).toBeVisible();
  await menuItem.click();
  await expect(askComposer(page)).toBeVisible();

  // 3. Keyboard activation of the focused top-bar shortcut.
  await prepareProLayeredDocument(page);
  await expect(askHost(page)).toHaveCount(0);
  await askShortcut(page).focus();
  await expect(askShortcut(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(askComposer(page)).toBeVisible();
  errors.assertClean();
});

test('keeps the keyless starter disclosure controlled and focusable during a spatial handoff', async ({
  page,
}) => {
  expectMergedArtifact();
  const errors = collectBrowserErrors(page);
  const workspace = await openWorkspace(page);
  const initialUndoCount = (await shippedStatus(page)).history.undoCount;
  const explorer = workspace.getByRole('button', {
    name: /Explore Local Planner/u,
  });

  await expect(explorer).not.toHaveAttribute('aria-haspopup');
  await expect(explorer).toHaveAttribute(
    'aria-controls',
    'agent-run-goal-help-disclosure',
  );
  const target = workspace.locator('#agent-run-goal-help-disclosure');
  await expect(target).toHaveCount(1);
  const originalTarget = await target.elementHandle();
  expect(originalTarget).not.toBeNull();
  const summary = target.locator(
    "summary[aria-label='Goal starters and recent goals']",
  );
  if ((await target.getAttribute('open')) !== null) {
    await summary.click();
    await expect(target).not.toHaveAttribute('open');
  }

  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Remove the background.');
  // OAS M4c (ruling 5b): a spatial goal has no separate "Continue in Local
  // Region Review" affordance; its route is the intake's Mark into M2's pause.
  await expect(
    workspace.getByRole('heading', { name: 'Continue in Local Region Review' }),
  ).toHaveCount(0);
  await expect(
    workspace.getByRole('button', { name: AGENT_INTAKE_MARK_COPY, exact: true }),
  ).toBeVisible();
  expect(
    await originalTarget!.evaluate(
      (node, id) => node.isConnected && node === document.getElementById(id),
      'agent-run-goal-help-disclosure',
    ),
  ).toBe(true);

  await explorer.click();
  await expect(target).toHaveAttribute('open', '');
  await expect(summary).toBeFocused();
  await expect(
    workspace.getByTestId('agent-run-interactive-s-consent'),
  ).toHaveCount(0);
  expect((await shippedStatus(page)).history.undoCount).toBe(initialUndoCount);
  errors.assertClean();
});

test('runs the composite local plan keylessly in the shipped artifact and native Undo reverses it', async ({ page }) => {
  expectMergedArtifact();
  const errors = collectBrowserErrors(page);
  const workspace = await openWorkspace(page);
  // Document/history evidence comes from the shipped automation bridge, the
  // only store window a production build exposes.
  const before = await shippedStatus(page);
  expect(before.document).not.toBeNull();
  await startStandingConsentPlan(workspace);
  await awaitFinishedRun(workspace);
  const after = await shippedStatus(page);
  expect(after.history.undoCount).toBeGreaterThan(before.history.undoCount);
  expect(after.document?.revision ?? 0).toBeGreaterThan(before.document?.revision ?? 0);
  await page.locator('#canvas-workspace').focus();
  await expect(page.locator('#canvas-workspace')).toBeFocused();
  await page.keyboard.press('Control+z');
  await expect
    .poll(async () => (await shippedStatus(page)).history.undoCount)
    .toBeLessThan(after.history.undoCount);
  await expect.poll(async () => (await shippedStatus(page)).history.redoCount).toBeGreaterThan(0);
  errors.assertClean();
});

test('makes no cross-origin network request while a keyless plan runs', async ({ page }) => {
  expectMergedArtifact();
  const foreignRequests: string[] = [];
  const origin = new URL(test.info().project.use.baseURL as string).origin;
  page.on('request', (request) => {
    if (new URL(request.url()).origin !== origin) foreignRequests.push(request.url());
  });
  const workspace = await openWorkspace(page);
  await startStandingConsentPlan(workspace);
  await awaitFinishedRun(workspace);
  expect(foreignRequests).toEqual([]);
});

test('contains neither provider nor companion strings in the emitted artifact', async () => {
  expectMergedArtifact();
  const files = await distFiles(join(process.cwd(), 'dist'));
  const jsAndHtml = files.filter((file) => /\.(?:js|html|json)$/u.test(file));
  const shippedText = (await Promise.all(jsAndHtml.map((file) => readFile(file, 'utf8')))).join('\n');
  // The companion route and the provider endpoint must appear nowhere: no
  // shipped code may reach either.
  expect(shippedText).not.toContain('/__gimpshop/local-ai/');
  expect(shippedText).not.toContain('generativelanguage.googleapis.com');

  // The model identity is scoped to Agent Run's own artifact, deliberately.
  // It also exists — and predates ADR 0024 — as plan-provenance DATA in the
  // project-planning contract (ADR 0003: planningReceipt.ts records a
  // `modelLabel` on a receipt). That is not a reachable provider path, so
  // asserting its global absence would fail on unrelated, pre-existing code.
  // What ADR 0024 actually promises is that the shipped Agent Run carries no
  // model identity, so scan the on-demand segment specifically.
  const agentText = (await Promise.all(
    jsAndHtml
      .filter((file) => file.split(sep).join('/').includes('/agent-lazy/'))
      .map((file) => readFile(file, 'utf8')),
  )).join('\n');
  expect(agentText.length).toBeGreaterThan(0);
  expect(agentText).not.toContain(['gemini', '3.6', 'flash'].join('-'));
});

test('keeps agent-lazy chunks out of install precache and fetches them only when Agent Run opens', async ({ page }) => {
  // Regression guard for a defect the shipped-artifact suite found at IMP24
  // integration: LocalAgentRunShortcut (a ~1 kB top-bar button rendered
  // whenever the Project Hub is closed) had been assigned to the `agent-run`
  // manual chunk, so the first DOCUMENT open pulled the whole ~202 kB
  // on-demand segment. Both halves of the title are asserted below; the
  // "only when Agent Run opens" half is the one that regressed.
  expectMergedArtifact();
  const manifest = JSON.parse(await readFile(join(process.cwd(), 'dist', 'precache-manifest.json'), 'utf8')) as string[];
  expect(manifest.some((path) => path.includes('agent-lazy/'))).toBe(false);
  const lazyRequests: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.includes('/agent-lazy/')) lazyRequests.push(request.url());
  });
  await prepareProLayeredDocument(page);
  expect(
    lazyRequests,
    'The on-demand segment was fetched before Ask was ever opened.',
  ).toEqual([]);
  await openShippedAsk(page);
  expect(lazyRequests.length).toBeGreaterThan(0);
});

test('works offline after first Agent Run open and reports the honest first-open offline degradation', async ({ browser }) => {
  // Regression guard: the worker's cache lookup must ignore Vary. Precache
  // entries are stored from SW-issued requests (no Origin); page module-script
  // requests carry one, so strict vary-matching rejected every entry and
  // offline degraded to a blank page on any host sending `Vary: Origin`.
  expectMergedArtifact();

  const coldContext: BrowserContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const coldPage = await coldContext.newPage();
  await prepareProLayeredDocument(coldPage);
  await expectServiceWorkerControlled(coldPage);
  const before = await shippedStatus(coldPage);
  const documentToken = await coldPage.evaluate(() => performance.timeOrigin);
  await coldContext.setOffline(true);
  await askShortcut(coldPage).click();
  const recovery = coldPage.getByRole('region', { name: ASK_WORKSPACE_LOAD_COPY.title });
  await expect(recovery).toBeVisible();
  await expect(recovery).toContainText(ASK_WORKSPACE_LOAD_COPY.offline);
  const retry = recovery.getByRole('button', { name: ASK_WORKSPACE_LOAD_COPY.retry, exact: true });
  await expect(retry).toBeFocused();
  await expect(askComposer(coldPage)).toHaveCount(0);
  await expect(coldPage.locator('[data-lazy-boundary="preload-failed"]')).toHaveCount(0);
  await expect(coldPage.locator('#canvas-workspace')).toBeVisible();
  expect(await shippedStatus(coldPage)).toMatchObject({ document: before.document, history: before.history, structure: before.structure });
  // A manual offline retry remains recoverable; reconnect then retries the same document.
  await retry.click();
  await expect(recovery).toContainText(ASK_WORKSPACE_LOAD_COPY.offline);
  await coldContext.setOffline(false);
  await expect(askComposer(coldPage)).toBeVisible();
  await expect(recovery).toHaveCount(0);
  expect(await coldPage.evaluate(() => performance.timeOrigin)).toBe(documentToken);
  expect(await shippedStatus(coldPage)).toMatchObject({ document: before.document, history: before.history, structure: before.structure });
  await coldContext.close();

  const warmContext = await browser.newContext();
  const warmPage = await warmContext.newPage();
  // Make the first-use cache claim deterministic: the service worker must own
  // the page before Agent Run's deliberately non-precached modules are first
  // requested. An immediate first open may honestly degrade offline, but once
  // a controlled page opens the workspace those exact modules must survive a
  // reload without making the boot shell depend on them.
  await prepareProLayeredDocument(warmPage);
  await expectServiceWorkerControlled(warmPage);
  await openShippedAsk(warmPage);
  await warmContext.setOffline(true);
  await warmPage.reload();
  // The shell itself booting offline is the Vary regression guard: before the
  // worker ignored Vary this reload rendered an empty body.
  await expect(warmPage.locator('#project-hub')).toBeVisible();
  // A reload returns to the Project Hub (the PM-first shell), and the top-bar
  // shortcut only renders once the hub is closed — so reopen a document the
  // way a person would before reaching for Agent Run.
  await openShippedLayeredSample(warmPage);
  await expect(askShortcut(warmPage)).toBeVisible();
  await openShippedAsk(warmPage);
  await warmContext.close();

  const networkContext = await browser.newContext({ serviceWorkers: 'block' });
  const networkPage = await networkContext.newPage();
  await prepareProLayeredDocument(networkPage);
  const networkBefore = await shippedStatus(networkPage);
  let refuseAsk = true;
  let failedRequests = 0;
  await networkPage.route('**/agent-lazy/*.js', (route) => {
    // A failed preflight fetch never reaches the browser's module map. Fail the native request.
    if (!refuseAsk || route.request().resourceType() !== 'script') return route.continue();
    failedRequests += 1;
    return route.abort('failed');
  });
  await askShortcut(networkPage).click();
  const networkRecovery = networkPage.getByRole('region', { name: ASK_WORKSPACE_LOAD_COPY.title });
  await expect(networkRecovery).toContainText(ASK_WORKSPACE_LOAD_COPY.message);
  expect(failedRequests).toBeGreaterThan(0);
  refuseAsk = false;
  await networkRecovery.getByRole('button', { name: ASK_WORKSPACE_LOAD_COPY.retry }).click();
  await expect(askComposer(networkPage)).toBeVisible();
  expect(await shippedStatus(networkPage)).toMatchObject({ document: networkBefore.document, history: networkBefore.history, structure: networkBefore.structure });
  await networkContext.close();
});

/* ========================================================================== *
 * R57 — the CP3 §12 rows that had NO shipped-artifact case at all
 *
 * The route × artifact matrix recorded six rows with a "—" in the shipped
 * column: Search Commands, Creative Studio, AI/Batch Treatment, Project
 * Mission, Standing Brief and the Jobs launcher/inbox. CP3 §12 requires "a
 * concrete public-UI journey on every affected artifact" before any of them
 * could be retired, so these cases add that journey here. They retire nothing:
 * every one of them proves a FALLBACK route still works in the artifact a
 * static-host user receives.
 *
 * Two of these surfaces are deliberately DIFFERENT in a built artifact than on
 * the dev server, and the cases pin the built behaviour by name rather than
 * asserting the dev screen:
 *   - AI Treatment renders "Run an Imported Treatment Plan" — the static build
 *     carries no companion endpoint, provider key, or remote-planning form
 *     (`aiTreatmentUsesLocalCompanion(import.meta.env.DEV)`);
 *   - Full Project Request renders "Review an Existing Project Intent Plan"
 *     for the same reason.
 * Asserting the dev-only composer here would be asserting a screen this
 * artifact must never contain.
 *
 * Same instrument rules as the rest of this file: real UI interaction, the
 * unconditional `window.gimpshopAutomation` bridge, DOM assertions and request
 * observation. No `/src/**` import is evaluated by the page.
 * ========================================================================== */

/** The document-agnostic Library slice these cases drive through the bridge. */
interface ShippedLibraryProject {
  id: string;
  name: string;
  documents: { id: string; title: string }[];
}

interface ShippedLibraryWindow {
  gimpshopAutomation?: {
    createProject: (name: string) => Promise<ShippedLibraryProject>;
    listProjects: () => Promise<ShippedLibraryProject[]>;
  };
}

async function createShippedProject(page: Page, name: string): Promise<ShippedLibraryProject> {
  return page.evaluate((projectName) => {
    const api = (window as ShippedLibraryWindow).gimpshopAutomation;
    if (!api) throw new Error('The GIMPshop automation bridge is not ready.');
    return api.createProject(projectName);
  }, name);
}

async function listShippedProjects(page: Page): Promise<ShippedLibraryProject[]> {
  return page.evaluate(() => {
    const api = (window as ShippedLibraryWindow).gimpshopAutomation;
    if (!api) throw new Error('The GIMPshop automation bridge is not ready.');
    return api.listProjects();
  });
}

/**
 * Records every request that leaves this artifact's own origin, plus any
 * request to the development companion route. Both lists must stay empty for
 * every legacy Hub workflow below: the standalone artifact has no provider
 * transport and no companion, and these surfaces must not pretend otherwise.
 */
function watchForeignTraffic(page: Page): { foreign: () => readonly string[]; companion: () => readonly string[] } {
  const origin = new URL(test.info().project.use.baseURL as string).origin;
  const foreign: string[] = [];
  const companion: string[] = [];
  page.on('request', (request) => {
    const url = request.url();
    if (url.includes('/__gimpshop/local-ai/')) companion.push(url);
    if (new URL(url).origin !== origin) foreign.push(url);
  });
  return { companion: () => companion, foreign: () => foreign };
}

/**
 * Drops `names.length` real PNG files onto `target`. The DataTransfer is built
 * inside the page from a throwaway 2D canvas — decode-side IO only — because a
 * drag payload cannot be delivered to the page any other way from a test.
 */
async function dropShippedPngs(page: Page, target: Locator, names: readonly string[], edge = 16): Promise<void> {
  const dataTransfer = await page.evaluateHandle(async ({ fileNames, size }: { fileNames: string[]; size: number }) => {
    const transfer = new DataTransfer();
    for (let index = 0; index < fileNames.length; index += 1) {
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const context = canvas.getContext('2d');
      if (context) {
        context.fillStyle = `hsl(${((index * 71) % 360).toString()}, 70%, 50%)`;
        context.fillRect(0, 0, size, size);
      }
      const blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob((result) => resolve(result), 'image/png');
      });
      if (blob) transfer.items.add(new File([blob], fileNames[index], { type: 'image/png' }));
    }
    return transfer;
  }, { fileNames: names as string[], size: edge });
  await target.dispatchEvent('dragover', { dataTransfer });
  await target.dispatchEvent('drop', { dataTransfer });
  await dataTransfer.dispose();
}

async function openShippedProjectDetail(page: Page, projectId: string): Promise<Locator> {
  const detail = page.locator(`[data-project-detail="${projectId}"]`);
  if ((await detail.count()) === 0 || !(await detail.isVisible())) {
    // Returning from the editor re-enters the hub on the detail it left, so the
    // card grid is not on screen at all. Leave any other project's detail
    // first, then take the card route.
    const back = page.locator('[data-project-detail-back="true"]');
    if (await back.isVisible()) {
      await back.click();
    }
    await page.getByRole('button', { exact: true, name: 'Projects' }).click();
    const section = page.locator('[data-hub-section="projects"]');
    await expect(section).toBeVisible();
    const card = section.locator(`[data-project-card="${projectId}"]`);
    await expect(card).toBeVisible();
    await card.click();
  }
  await expect(detail).toBeVisible();
  return detail;
}

/** A project with two real dropped photos, ready for the automation launcher. */
async function prepareShippedProject(page: Page, name: string, photos: readonly string[]): Promise<{ detail: Locator; project: ShippedLibraryProject }> {
  await openShippedEditor(page);
  const project = await createShippedProject(page, name);
  const detail = await openShippedProjectDetail(page, project.id);
  await dropShippedPngs(page, detail, photos);
  await expect(detail.locator('[data-project-doc-tile]')).toHaveCount(photos.length);
  return { detail, project };
}

async function openAutomateProject(page: Page, detail: Locator): Promise<Locator> {
  const trigger = detail.locator('[data-project-automation-open="true"]');
  await expect(trigger).toBeVisible();
  await trigger.click();
  const planner = page.getByRole('dialog', { name: 'Automate Project' });
  await expect(planner).toBeVisible();
  return planner;
}

/** The visible one of the two same-named palette launchers at this viewport. */
function searchCommandsLauncher(page: Page): Locator {
  return page
    .getByRole('button', { name: new RegExp('^Open ' + ASK_ENTRY_COPY.searchTitle + ',') })
    .filter({ visible: true });
}

function searchCommandsDialog(page: Page): Locator {
  return page.getByRole('dialog', { exact: true, name: ASK_ENTRY_COPY.searchTitle });
}

test('ships Search Commands with honest labels, real execution, and the explicit Ask handoff', async ({ page }) => {
  // CP3 §12 row "Essentials command center → Search Commands plus explicit Ask
  // handoff": search, shortcuts, execution and honest labels. Before R57 this
  // row was proven on the dev server only.
  expectMergedArtifact();
  const errors = collectBrowserErrors(page);
  await prepareProLayeredDocument(page);
  const before = await shippedStatus(page);

  // 1. Search — through the displayed launcher, which names its own shortcut.
  const launcher = searchCommandsLauncher(page);
  await expect(launcher).toHaveCount(1);
  await expect(launcher).toHaveAccessibleName(new RegExp(', shortcut '));
  await launcher.click();
  const dialog = searchCommandsDialog(page);
  await expect(dialog).toBeVisible();
  const search = dialog.getByRole('combobox');
  await expect(search).toHaveAttribute('placeholder', ASK_ENTRY_COPY.searchPlaceholder);

  // 2. Honest labels — a command this document cannot run is shown disabled,
  //    WITH its reason, and activating it changes nothing.
  //
  //    Activation is by Enter rather than by clicking the row: this row is
  //    `aria-disabled`, and Playwright reports such an option "not enabled"
  //    forever after the palette's 150 ms entrance settles (R73, diagnosed by
  //    lane artifact-defects — not a product defect). Real pointer clicks on
  //    enabled rows are proven on this artifact by
  //    `cp-palette.agent-run.shipped.browser.spec.ts`. The keyboard path is a
  //    real public gesture and reaches the same `runCommand`.
  await search.fill('duplicate selected layers');
  const blocked = dialog.getByRole('option').filter({ hasText: 'Duplicate Selected Layers' }).first();
  await expect(blocked).toHaveAttribute('aria-disabled', 'true');
  await expect(blocked).toHaveAttribute('data-active', 'true');
  await expect(blocked).toContainText('Select multiple layers');
  await search.press('Enter');
  await expect(dialog).toBeVisible();
  expect(await shippedStatus(page)).toEqual(before);

  // 3. Escape closes only the palette, runs nothing, and returns focus.
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(await shippedStatus(page)).toEqual(before);
  await expect(launcher).toBeFocused();

  // 4. Shortcut — the same surface from the keyboard, then real execution.
  await page.keyboard.press('Control+k');
  await expect(searchCommandsDialog(page)).toBeVisible();
  const reopened = searchCommandsDialog(page).getByRole('combobox');
  await reopened.fill('stamp visible');
  const stamp = searchCommandsDialog(page).getByRole('option').filter({ hasText: 'Stamp Visible' }).first();
  await expect(stamp).toHaveAttribute('aria-disabled', 'false');
  await expect(stamp).toHaveAttribute('data-active', 'true');
  await reopened.press('Enter');
  await expect(searchCommandsDialog(page)).toHaveCount(0);
  await expect.poll(async () => (await shippedStatus(page)).structure.layerCount).toBe(before.structure.layerCount + 1);
  expect((await shippedStatus(page)).history.undoCount).toBe(before.history.undoCount + 1);

  // Recovery: the executed command is an ordinary reversible native command.
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await shippedStatus(page)).structure.layerCount).toBe(before.structure.layerCount);

  // 5. The explicit Ask handoff: an outcome sentence is offered to Ask as a
  //    DRAFT, and taking it opens Ask with those exact words and starts nothing.
  const goal = 'make the whole photo warmer';
  await searchCommandsLauncher(page).click();
  await searchCommandsDialog(page).getByRole('combobox').fill(goal);
  const offer = searchCommandsDialog(page).locator('[data-command-palette-agent-offer="true"]');
  await expect(offer).toBeVisible();
  await expect(offer).toContainText(ASK_ENTRY_COPY.offer);
  await expect(offer).toContainText(goal);
  await expect(offer).toContainText(ASK_ENTRY_COPY.draftOnly);
  const undoBeforeHandoff = (await shippedStatus(page)).history.undoCount;
  // The offer is the LAST row, which is exactly what the palette's own
  // Ctrl+End jump reaches; Enter then takes it.
  await searchCommandsDialog(page).getByRole('combobox').press('Control+End');
  await expect(offer).toHaveAttribute('data-active', 'true');
  await searchCommandsDialog(page).getByRole('combobox').press('Enter');
  await expect(searchCommandsDialog(page)).toHaveCount(0);
  await expect(askComposer(page)).toBeVisible();
  await expect(askComposer(page)).toHaveValue(goal);
  expect((await shippedStatus(page)).history.undoCount).toBe(undoBeforeHandoff);
  errors.assertClean();
});

test('ships the whole staged Creative Studio, and cancelling it leaves the source document and the tab strip alone', async ({ page }) => {
  // CP3 §12 row "Creative Studio → Context/directions plus Create Editable
  // Document decision": the entire staged workflow, references, creation,
  // cancellation and recovery. Studio is independent of the Agent flag, so it
  // must keep working in the artifact — this is the first case that proves it
  // outside the dev server. It walks the References stage but does not admit a
  // reference file; local reference admission stays dev-only evidence.
  test.setTimeout(180_000);
  expectMergedArtifact();
  const errors = collectBrowserErrors(page);
  await prepareProLayeredDocument(page);
  const before = await shippedStatus(page);
  const openStudio = async (): Promise<Locator> => {
    await page.getByRole('button', { exact: true, name: 'Window' }).click();
    await page.getByRole('menuitem', { exact: true, name: 'Creative Studio…' }).click();
    const studio = page.getByRole('region', { name: 'Creative Studio' });
    await expect(studio).toBeVisible();
    return studio;
  };

  const studio = await openStudio();
  await expect(page.getByRole('heading', { name: 'Brief' })).toBeFocused();
  await expect(page.locator('.app-chrome')).toHaveAttribute('inert', '');

  await page.getByPlaceholder('Describe the audience, feeling, and non-negotiables').fill('A precise local campaign with clear hierarchy');
  await page.getByPlaceholder('Who should this reach?').fill('Returning customers');
  await page.getByPlaceholder('What should be created?').fill('Launch poster');
  await page.getByPlaceholder('Exact supporting copy for the design').fill('Now shipping');
  await studio.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'References' })).toBeFocused();
  await studio.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Directions' })).toBeFocused();

  // Creation: three real local previews, rendered on this device by the
  // shipped artifact. Nothing is fetched to make them.
  await studio.getByRole('button', { name: 'Generate Three Local Previews' }).click();
  const previews = studio.getByRole('img', { name: /^Local candidate preview:/ });
  await expect(previews).toHaveCount(3, { timeout: 120_000 });
  await expect
    .poll(async () => previews.evaluateAll((images) => images.every((image) => {
      const preview = image as HTMLImageElement;
      return preview.complete && preview.naturalWidth > 0;
    })), { timeout: 30_000 })
    .toBe(true);
  await studio.getByRole('radio', { name: /^Editorial Signal/ }).click();
  await studio.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Review & Approve' })).toBeFocused();
  // Studio refuses to let an unseen verification record be approved, so the
  // approval control stays disabled until the details are actually displayed.
  const approve = studio.getByRole('button', { name: 'Approve Exact Direction' });
  await expect(approve).toBeDisabled();
  await studio.getByRole('button', { name: 'Show Verification Details' }).click();
  await expect(studio.getByRole('region', { name: 'Verification Details' })).toBeVisible();
  await expect(approve).toBeEnabled();
  await approve.click();
  await expect(studio.getByRole('button', { name: 'Exact Direction Approved' })).toBeVisible();

  // Approval alone changes nothing in the editor: creation is a separate,
  // explicit decision this case deliberately declines.
  expect(await shippedStatus(page)).toEqual(before);

  // Cancellation: leaving Studio creates no document and no tab.
  await studio.getByRole('button', { name: 'Close Creative Studio' }).filter({ visible: true }).click();
  const exit = page.getByRole('dialog', { name: studioExitCopy.title });
  await expect(exit).toBeVisible();
  await expect(exit.getByRole('button', { name: studioExitCopy.keepReviewing, exact: true })).toBeFocused();
  await exit.getByRole('button', { name: studioExitCopy.keepReviewing, exact: true }).click();
  await expect(exit).toBeHidden();
  await expect(studio.getByRole('button', { name: 'Exact Direction Approved' })).toBeVisible();
  await studio.getByRole('button', { name: 'Close Creative Studio' }).filter({ visible: true }).click();
  await expect(exit).toBeVisible();
  await exit.getByRole('button', { name: studioExitCopy.discardApproval, exact: true }).click();
  await expect(studio).toBeHidden();
  await expect(page.locator('.app-chrome')).not.toHaveAttribute('inert', '');
  await expect(page.getByRole('button', { name: 'Window', exact: true })).toBeFocused();
  expect(await shippedStatus(page)).toEqual(before);
  await expect(page.getByRole('tab', { name: /Creative Studio Composition/ })).toHaveCount(0);

  // Recovery, as the product actually behaves: reopening returns to the stage
  // it was left on and the written brief survives, but the exact approval does
  // NOT — leaving retires the review, so nothing half-approved can be created
  // later. Both halves are asserted rather than assumed.
  const reopened = await openStudio();
  await expect(reopened.getByRole('heading', { level: 1, name: 'Review & Approve' })).toBeVisible();
  await expect(reopened.getByRole('button', { name: 'Exact Direction Approved' })).toHaveCount(0);
  await expect(reopened.getByRole('button', { name: 'Approve Exact Direction' })).toHaveCount(0);
  await reopened.getByRole('button', { exact: true, name: 'Brief' }).filter({ visible: true }).click();
  await expect(reopened.getByPlaceholder('Who should this reach?')).toHaveValue('Returning customers');
  errors.assertClean();
});

test('ships AI & Batch Treatment as an import-only surface and queues a real Batch Treatment into Jobs', async ({ page }) => {
  // CP3 §12 row "AI/Batch Treatment → Project Ask and reviewed canary/manifest":
  // exact scope/plans/approval, submissions and complete outcomes. In the
  // artifact the planning half is import-only by construction, so the case
  // pins that truthfully and then drives the half that does exist end to end.
  test.setTimeout(180_000);
  expectMergedArtifact();
  const errors = collectBrowserErrors(page);
  const traffic = watchForeignTraffic(page);
  const { detail } = await prepareShippedProject(page, 'Shipped Batch Treatment', ['target-one.png', 'target-two.png']);
  const planner = await openAutomateProject(page, detail);

  // The built artifact's own first screen. Not the dev composer.
  await expect(planner.getByRole('heading', { name: 'Run an Imported Treatment Plan' })).toBeVisible();
  await expect(planner.getByRole('button', { name: /Check Connection/ })).toHaveCount(0);
  await expect(planner.getByRole('status', { name: 'Local Gemini companion status' })).toHaveCount(0);

  // Recovery: a plan file this project cannot use is refused with a named
  // review surface, and the offered recovery returns focus to the picker.
  const planImport = planner.locator('input[type="file"][accept*="json"]').first();
  await planImport.setInputFiles({
    buffer: Buffer.from('not a plan'),
    mimeType: 'application/json',
    name: 'invalid-shipped-plan.json',
  });
  const recovery = planner.getByRole('alert').filter({ hasText: 'Plan Import Needs Your Review' });
  await expect(recovery).toBeVisible();
  await recovery.getByRole('button', { name: 'Choose Another Plan' }).click();
  await expect(planImport).toBeFocused();

  // Submission: the reusable-recipe route is the shipped Batch Treatment, and
  // it produces a durable local receipt rather than a claim of finished work.
  await planner.getByRole('button', { name: 'Use a Recipe Instead' }).click();
  await expect(planner.locator('#project-automation-recipe')).toHaveValue('social-pack-starter');
  const queue = planner.getByRole('button', { name: 'Queue Automation' });
  await expect(queue).toBeEnabled();
  await queue.click();
  await expect(planner.getByRole('heading', { name: 'Batch Treatment Submitted' })).toBeVisible({ timeout: 60_000 });
  await expect(planner).toContainText('Job ID');
  await expect(planner.getByRole('heading', { name: 'Current Batch Treatment' })).toBeVisible();

  // The deep link into the review inbox.
  await planner.getByRole('button', { name: 'View Jobs' }).click();
  const jobs = page.getByRole('dialog', { name: 'Automation Jobs' });
  await expect(jobs).toBeVisible();
  const job = jobs.getByRole('article').filter({ hasText: 'Social Pack Starter' });
  await expect(job).toBeVisible({ timeout: 60_000 });
  await expect(job).toContainText('Project: Shipped Batch Treatment');
  await expect(job).toContainText(/Queued|Running|Succeeded|Failed|Cancelled|Interrupted|Paused/);
  // Return: Escape dismisses the inbox and hands the planner back. The header
  // Close control is asserted present here; its click while the batch runner
  // churns tabs was a real defect (R74: the input fence refused an SVG icon
  // target), fixed and proven by `cp-jobs-inbox.agent-run.browser.spec.ts`.
  await expect(jobs.getByRole('button', { name: 'Close automation jobs' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(jobs).toHaveCount(0);
  await expect(planner.getByRole('heading', { name: 'Batch Treatment Submitted' })).toBeVisible();

  expect(traffic.companion(), 'the shipped artifact has no companion route').toEqual([]);
  expect(traffic.foreign(), 'no Hub automation surface may leave this origin').toEqual([]);
  errors.assertClean();
});

test('ships Full Project Request as a review-only surface that creates no plan and recovers from a bad import', async ({ page }) => {
  // CP3 §12 row "Project Mission/Full Project Request → Intent clauses and
  // planning cards": unsupported/excluded items and a bounded handoff. The
  // artifact keeps the review half and removes the creation half; asserting the
  // dev screen here would assert something this build must not contain.
  expectMergedArtifact();
  const errors = collectBrowserErrors(page);
  const traffic = watchForeignTraffic(page);
  const { detail, project } = await prepareShippedProject(page, 'Shipped Project Mission', ['mission-one.png']);
  const planner = await openAutomateProject(page, detail);

  await planner.getByRole('button', { name: 'Full Project Request' }).click();
  const review = planner.locator('[data-full-project-request="true"]');
  await expect(review.getByRole('heading', { name: 'Review an Existing Project Intent Plan' })).toBeVisible();
  // No creation, no execution, and no consent control exists to click.
  await expect(review.getByRole('button', { name: 'Create Planning-Only Plan' })).toHaveCount(0);
  await expect(review.getByRole('button', { name: /^(?:Run|Approve|Queue)/ })).toHaveCount(0);
  await expect(review.getByRole('checkbox')).toHaveCount(0);

  const planImport = review.locator('input[type="file"][accept*="json"]').first();
  await planImport.setInputFiles({
    buffer: Buffer.from('{"not":"a project intent plan"}'),
    mimeType: 'application/json',
    name: 'invalid-project-intent.json',
  });
  const failure = review.getByRole('alert');
  await expect(failure).toBeVisible();
  await expect(failure).toBeFocused();

  // Recovery: Back returns to the treatment screen, and closing the planner
  // returns to the project it was opened from, with the library untouched.
  await review.getByRole('button', { exact: true, name: 'Back' }).click();
  await expect(planner.getByRole('heading', { name: 'Run an Imported Treatment Plan' })).toBeVisible();
  await planner.getByRole('button', { name: 'Close project automation' }).click();
  await expect(planner).toHaveCount(0);
  await expect(page.locator(`[data-project-detail="${project.id}"]`)).toBeVisible();
  const projects = await listShippedProjects(page);
  expect(projects.find((candidate) => candidate.id === project.id)?.documents).toHaveLength(1);

  expect(traffic.companion()).toEqual([]);
  expect(traffic.foreign()).toEqual([]);
  errors.assertClean();
});

test('ships the global Jobs launcher, its empty inbox, and a keyboard-safe close that returns focus', async ({ page }) => {
  // CP3 §12 row "Jobs launcher/review inbox → Activity attention and review":
  // deep links, recovery, pause/stop/return and the unavailable state. The deep
  // link and a real queued job are covered by the Batch Treatment case above;
  // this case owns the launcher, the empty inbox and the return path.
  expectMergedArtifact();
  const errors = collectBrowserErrors(page);
  const traffic = watchForeignTraffic(page);
  await openShippedEditor(page);

  const launcher = page.locator('[data-automation-jobs-launcher="true"]');
  await expect(launcher).toBeVisible({ timeout: 30_000 });
  await expect(launcher).toHaveAccessibleName('Open automation jobs');

  // Keyboard: the launcher takes Space itself. It sits over the canvas, whose
  // own Space binding is the pan gesture, so this is the boundary that matters.
  await launcher.focus();
  await expect(launcher).toBeFocused();
  await page.keyboard.press('Space');
  const jobs = page.getByRole('dialog', { name: 'Automation Jobs' });
  await expect(jobs).toBeVisible();

  // The honest empty state, which is what a fresh artifact actually has.
  await expect(jobs.locator('#automation-jobs-empty-heading')).toBeVisible();
  await expect(jobs.getByRole('article')).toHaveCount(0);

  // Escape closes it and hands focus back to the control that opened it.
  await page.keyboard.press('Escape');
  await expect(jobs).toHaveCount(0);
  await expect(launcher).toBeFocused();

  // Return path: the empty inbox offers the projects surface, and taking it
  // lands on the Hub rather than leaving the person in an empty dialog.
  await launcher.click();
  await expect(jobs).toBeVisible();
  await jobs.getByRole('button', { exact: true, name: 'Open Projects' }).click();
  await expect(jobs).toHaveCount(0);
  await expect(page.locator('[data-hub-section="projects"]')).toBeVisible();

  expect(traffic.companion()).toEqual([]);
  expect(traffic.foreign()).toEqual([]);
  errors.assertClean();
});

/* ========================================================================== *
 * R75 — Standing Brief and a real job's pause/resume/stop/return, on the
 * artifact a static-host user receives
 *
 * The R57 matrix left two CP3 §12 rows still unproven here even after its own
 * six cases landed:
 *
 *  - **Standing Brief.** R57 added no case for it on either artifact; the dev
 *    server got its first one in `standing-brief.agent-run.browser.spec.ts`.
 *    The row's required parity is persistence, deletion, disclosure and
 *    membership, and all four are driven below through displayed UI.
 *  - **Jobs pause / stop / return.** R57's Jobs cases own the launcher, the
 *    empty inbox and the deep link; the row's *control* half — pause, resume,
 *    stop, and returning to the workspace with the job's state truthfully
 *    shown — was dev-only, and dev proves it on SEEDED records injected
 *    through `/src/**`. No built artifact can be seeded that way, so the case
 *    below drives a REAL queued batch with real dropped photos and takes the
 *    controls the product actually offers for the state that job is really in.
 *
 * Same instrument rules as the rest of this file: real UI interaction, the
 * unconditional `window.gimpshopAutomation` bridge, DOM assertions and request
 * observation; no `/src/**` module is ever evaluated by the shipped page. The
 * one source import this section adds is the product's own goal-block
 * compiler, evaluated in the Playwright RUNNER so the expected brief block is
 * compiled rather than re-typed — a change to the block format then fails as a
 * compiler change, never as a stale sentence in a test.
 * ========================================================================== */

const SHIPPED_BRIEF_PROJECT = 'Shipped Standing Brief';
const SHIPPED_BRIEF_OBJECTIVE = 'Warm evening light across the whole set';
const SHIPPED_BRIEF_KEEP = ['Skin tones stay natural', 'Sky detail stays visible'];
const SHIPPED_BRIEF_CONSTRAINTS = ['Highlights stay recoverable'];
const SHIPPED_BRIEF_SUCCESS = ['Every photo reads as one evening set'];

type ShippedBriefField = 'objective' | 'keep' | 'avoid' | 'successChecks';

/** The exact goal block the shipped product will compile from the four fields. */
function shippedBriefGoalBlock(): string {
  const inspection = inspectLibraryProjectBriefGoalBlockV1(
    SHIPPED_BRIEF_PROJECT,
    {
      avoid: SHIPPED_BRIEF_CONSTRAINTS,
      keep: SHIPPED_BRIEF_KEEP,
      objective: SHIPPED_BRIEF_OBJECTIVE,
      successChecks: SHIPPED_BRIEF_SUCCESS,
      updatedAt: 0,
    },
    [],
  );
  if (!inspection.ok) {
    throw new Error(
      `The fixture brief is not publishable by the product compiler: ${inspection.code}`,
    );
  }
  return inspection.text;
}

/**
 * A reload can land on the recovery prompt when the previous tab was dirty.
 * It is an ordinary Radix dialog, so everything behind it goes `aria-hidden`
 * and the hub's own controls resolve to empty accessible names. Answer it only
 * when it is actually there.
 */
async function dismissShippedRecoveryPrompt(page: Page): Promise<void> {
  // Not Now keeps the checkpoints and closes the review without restoring a tab over the hub.
  const review = page.getByRole('dialog', { name: RECOVERY_REVIEW_COPY.label });
  if (await review.isVisible()) {
    await review.getByRole('button', { name: RECOVERY_REVIEW_COPY.notNow, exact: true }).click();
    await expect(review).toHaveCount(0);
  }
}

/** Idempotent: the standing-brief disclosure is a toggle, never click it blindly. */
async function openShippedBriefEditor(detail: Locator): Promise<Locator> {
  const toggle = detail.locator('[data-project-brief-toggle="true"]');
  await expect(toggle).toBeVisible();
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') {
    await toggle.click();
  }
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  // The editor arrives with its own lazy chunk in a built artifact.
  const editor = detail.locator('[data-project-brief-editor="true"]');
  await expect(editor).toBeVisible({ timeout: 30_000 });
  return editor;
}

function shippedBriefField(editor: Locator, key: ShippedBriefField): Locator {
  return editor.locator(`[data-project-brief-field="${key}"]`);
}

async function fillShippedBrief(editor: Locator): Promise<void> {
  await shippedBriefField(editor, 'objective').fill(SHIPPED_BRIEF_OBJECTIVE);
  await shippedBriefField(editor, 'keep').fill(SHIPPED_BRIEF_KEEP.join('\n'));
  await shippedBriefField(editor, 'avoid').fill(SHIPPED_BRIEF_CONSTRAINTS.join('\n'));
  await shippedBriefField(editor, 'successChecks').fill(SHIPPED_BRIEF_SUCCESS.join('\n'));
  // Blur the last field so the editor's own `onBlur` flush runs: the debounced
  // save is a timer, and the reload assertion below must not race it.
  await editor.locator('[data-project-brief-publish="true"]').focus();
}

test('ships the Standing Brief handoff: a member document reveals the compiled goal in the legacy workspace, and the brief persists then clears', async ({
  page,
}) => {
  // CP3 §12 row "Standing Brief": persistence, deletion, disclosure and
  // membership, on the standalone artifact for the first time.
  test.setTimeout(180_000);
  expectMergedArtifact();
  const errors = collectBrowserErrors(page);
  const traffic = watchForeignTraffic(page);

  await openShippedEditor(page);
  const project = await createShippedProject(page, SHIPPED_BRIEF_PROJECT);
  const detail = await openShippedProjectDetail(page, project.id);
  await dropShippedPngs(page, detail, ['brief-source.png']);
  await expect(detail.locator('[data-project-doc-tile]')).toHaveCount(1);

  // Membership is established the way a person establishes it: by opening one
  // of THIS project's documents, which is what registers the hub open link the
  // handoff reads. Scope to the tile — the detail header's own "Open AI and
  // automation for this project" control also starts with "Open ".
  await detail
    .locator('[data-project-doc-tile]')
    .first()
    .getByRole('button', { name: /^Open / })
    .click();
  await expect(page.locator('.app-chrome')).toHaveAttribute('data-hub-open', 'false');
  await expect
    .poll(async () => (await shippedStatus(page)).document !== null, { timeout: 30_000 })
    .toBe(true);
  const beforeHandoff = await shippedStatus(page);

  await page.getByRole('button', { name: 'Back to the Project Hub' }).click();
  const hubDetail = await openShippedProjectDetail(page, project.id);
  const editor = await openShippedBriefEditor(hubDetail);

  // Disclosure: the consent sentence is displayed, and the publish control is
  // described by that exact element rather than by an unlabelled tooltip.
  const consent = editor.locator('#project-brief-consent-copy');
  await expect(consent).toBeVisible();
  expect((await consent.innerText()).trim().length).toBeGreaterThan(0);
  const publish = editor.locator('[data-project-brief-publish="true"]');
  await expect(publish).toHaveAttribute('aria-describedby', 'project-brief-consent-copy');

  await fillShippedBrief(editor);
  await expect(publish).toHaveAttribute('aria-disabled', 'false');
  await publish.click();

  // The handoff opened the LEGACY workspace with the compiled brief drafted,
  // and started nothing: no history entry, no document revision.
  await expect(page.locator('.app-chrome')).toHaveAttribute('data-hub-open', 'false');
  const workspace = agentRunWorkspace(page);
  await expect(workspace).toBeVisible();
  await expect(workspace.getByLabel('Agent Run goal')).toHaveValue(shippedBriefGoalBlock());
  // Membership from the other side: the compiled block names its own project.
  expect(shippedBriefGoalBlock()).toContain(SHIPPED_BRIEF_PROJECT);
  const afterHandoff = await shippedStatus(page);
  expect(afterHandoff.history).toEqual(beforeHandoff.history);
  expect(afterHandoff.document?.revision).toBe(beforeHandoff.document?.revision);

  // Persistence: a full reload of the built artifact, then back through the
  // public hub route.
  await page.reload();
  await dismissShippedRecoveryPrompt(page);
  await expect(page.locator('#project-hub')).toBeVisible({ timeout: 30_000 });
  const reloadedDetail = await openShippedProjectDetail(page, project.id);
  await expect(
    reloadedDetail.locator('[data-project-brief-toggle="true"]'),
  ).toContainText('Brief set');
  const reloadedEditor = await openShippedBriefEditor(reloadedDetail);
  await expect(shippedBriefField(reloadedEditor, 'objective')).toHaveValue(SHIPPED_BRIEF_OBJECTIVE);
  await expect(shippedBriefField(reloadedEditor, 'keep')).toHaveValue(SHIPPED_BRIEF_KEEP.join('\n'));
  await expect(shippedBriefField(reloadedEditor, 'avoid')).toHaveValue(SHIPPED_BRIEF_CONSTRAINTS.join('\n'));
  await expect(shippedBriefField(reloadedEditor, 'successChecks')).toHaveValue(SHIPPED_BRIEF_SUCCESS.join('\n'));

  // Deletion: Clear Brief empties the visible fields and the durable record.
  await reloadedEditor.locator('[data-project-brief-clear="true"]').click();
  await expect(reloadedEditor.locator('[data-project-brief-notice]')).toBeVisible();
  for (const key of ['objective', 'keep', 'avoid', 'successChecks'] as const) {
    await expect(shippedBriefField(reloadedEditor, key)).toHaveValue('');
  }

  await page.reload();
  await dismissShippedRecoveryPrompt(page);
  await expect(page.locator('#project-hub')).toBeVisible({ timeout: 30_000 });
  const clearedDetail = await openShippedProjectDetail(page, project.id);
  await expect(
    clearedDetail.locator('[data-project-brief-toggle="true"]'),
  ).toContainText('Not set');
  const clearedEditor = await openShippedBriefEditor(clearedDetail);
  await expect(shippedBriefField(clearedEditor, 'objective')).toHaveValue('');

  expect(traffic.companion(), 'the shipped artifact has no companion route').toEqual([]);
  errors.assertClean();
});

test('states the honest inbox position instead of revealing a standing brief to a non-member document', async ({
  page,
}) => {
  // Membership, negatively: with a live document on screen the handoff COULD
  // take the surface, so a handoff that ignored project membership would
  // visibly reveal the goal here.
  test.setTimeout(180_000);
  expectMergedArtifact();
  const errors = collectBrowserErrors(page);

  await openShippedEditor(page);
  const bystander = await createShippedProject(page, 'Shipped Standing Brief Bystander');
  const bystanderDetail = await openShippedProjectDetail(page, bystander.id);
  await dropShippedPngs(page, bystanderDetail, ['bystander-source.png']);
  await expect(bystanderDetail.locator('[data-project-doc-tile]')).toHaveCount(1);
  await bystanderDetail
    .locator('[data-project-doc-tile]')
    .first()
    .getByRole('button', { name: /^Open / })
    .click();
  await expect(page.locator('.app-chrome')).toHaveAttribute('data-hub-open', 'false');
  await expect
    .poll(async () => (await shippedStatus(page)).document !== null, { timeout: 30_000 })
    .toBe(true);
  await page.getByRole('button', { name: 'Back to the Project Hub' }).click();

  const project = await createShippedProject(page, SHIPPED_BRIEF_PROJECT);
  const detail = await openShippedProjectDetail(page, project.id);
  const editor = await openShippedBriefEditor(detail);
  await fillShippedBrief(editor);

  const publish = editor.locator('[data-project-brief-publish="true"]');
  await publish.click();

  // The open document is not a member of this project, so the goal is NOT
  // revealed: the hub keeps the surface and the legacy workspace never takes it.
  await expect(editor.locator('[data-project-brief-notice="success"]')).toBeVisible();
  await expect(page.locator('.app-chrome')).toHaveAttribute('data-hub-open', 'true');
  await expect(agentRunWorkspace(page)).toHaveCount(0);

  // A second copy cannot overwrite the waiting one. The honest answer is a
  // queue position, and it still starts nothing.
  await publish.click();
  const queued = editor.locator('[data-project-brief-notice="neutral"]');
  await expect(queued).toBeVisible();
  await expect(queued).toContainText('1');
  await expect(page.locator('.app-chrome')).toHaveAttribute('data-hub-open', 'true');
  await expect(agentRunWorkspace(page)).toHaveCount(0);
  errors.assertClean();
});

/** The status words a Jobs row displays; used to record what this case observed. */
const SHIPPED_JOB_STATUS_WORDS =
  /(Queued|Running|Paused|Succeeded|Failed|Cancelled|Interrupted)/u;

async function shippedJobStatus(row: Locator): Promise<string> {
  // A row that is between two sections for one frame is not an error; returning
  // a word keeps `expect.poll` retrying, where a thrown `innerText` would not.
  if ((await row.count()) !== 1) return 'absent';
  return SHIPPED_JOB_STATUS_WORDS.exec(await row.innerText())?.[1] ?? 'unknown';
}

/**
 * Records every status the row displays while `ready` is still false, so a red
 * run reports the state the job actually reached instead of a bare timeout,
 * and so the case can prove afterwards that it acted on a LIVE job.
 */
async function pollShippedJobRow(
  row: Locator,
  observed: string[],
  ready: () => Promise<boolean>,
  message: string,
  timeout = 90_000,
): Promise<void> {
  await expect
    .poll(
      async () => {
        const status = await shippedJobStatus(row);
        if (observed.at(-1) !== status) observed.push(status);
        return ready();
      },
      { intervals: [150, 250, 500], message, timeout },
    )
    .toBe(true);
}

/**
 * Pauses the batch and waits for the paused boundary the product promises.
 *
 * The row's own "Pause request recorded." acknowledgement is deliberately NOT
 * asserted: it is a transient sentence held in the row's component state, and
 * a queued job settles into Paused in the same mutation and remounts under
 * Saved, which takes the sentence with it. A retrying matcher cannot sample a
 * transient sentence (e2e-discipline §Canvas Reply trap 3), so this waits on
 * the durable outcome instead.
 */
async function pauseShippedBatch(row: Locator, observed: string[]): Promise<Locator> {
  const pause = row.getByRole('button', { name: /^Pause( After Current Target)?$/u });
  await pollShippedJobRow(
    row,
    observed,
    async () => (await pause.count()) === 1 && (await pause.isEnabled()),
    'The live batch never offered a pause control.',
  );
  await pause.click();
  const resume = row.getByRole('button', { exact: true, name: 'Resume' });
  await pollShippedJobRow(
    row,
    observed,
    async () => (await resume.count()) === 1 && (await resume.isVisible()),
    'The paused batch never offered Resume.',
  );
  return resume;
}

/**
 * Foreign-origin traffic, scheme-aware. `watchForeignTraffic` above counts any
 * request whose origin differs from the artifact's, and a batch export creates
 * `blob:` download requests of its own — those have no origin and are not
 * egress. This variant is used by the batch-control case for that reason and
 * keeps the companion check identical.
 */
function watchShippedRemoteTraffic(page: Page): { foreign: () => readonly string[]; companion: () => readonly string[] } {
  const origin = new URL(test.info().project.use.baseURL as string).origin;
  const foreign: string[] = [];
  const companion: string[] = [];
  page.on('request', (request) => {
    const url = request.url();
    if (url.includes('/__gimpshop/local-ai/')) companion.push(url);
    if (!/^https?:/u.test(url)) return;
    if (new URL(url).origin !== origin) foreign.push(url);
  });
  return { companion: () => companion, foreign: () => foreign };
}

test('ships pause, resume and stop for a real Batch Treatment, and returns to the workspace with the job state truthfully shown', async ({
  page,
}) => {
  // CP3 §12 row "Jobs launcher / review inbox", control half. The dev cases for
  // this journey drive SEEDED job records injected through `/src/**`, which a
  // built artifact cannot do, so this case queues a REAL batch over real
  // dropped photos and takes the controls the product offers for the state
  // that job is genuinely in. Enough targets are queued that the batch is
  // still live throughout; the recorded status timeline is the evidence.
  test.setTimeout(300_000);
  expectMergedArtifact();
  const errors = collectBrowserErrors(page);
  const traffic = watchShippedRemoteTraffic(page);

  await openShippedEditor(page);
  const project = await createShippedProject(page, 'Shipped Batch Controls');
  const detail = await openShippedProjectDetail(page, project.id);
  const photos = Array.from({ length: 20 }, (_, index) => `control-${(index + 1).toString()}.png`);
  // Twenty 512 px sources rather than the 16 px stamps the other cases use. The
  // batch has to still be live while a person works the controls, and the
  // runway is bought with TARGET COUNT rather than target size on purpose: each
  // target's work blocks the page's main thread, and a 1024 px source froze the
  // inbox past the config's 15 s expect budget between clicks (measured). More,
  // smaller targets keep the same runway with responsive controls. Nothing
  // else about the ingest path differs.
  await dropShippedPngs(page, detail, photos, 512);
  await expect(detail.locator('[data-project-doc-tile]')).toHaveCount(photos.length);

  const planner = await openAutomateProject(page, detail);
  await planner.getByRole('button', { name: 'Use a Recipe Instead' }).click();
  await planner.locator('#project-automation-recipe').selectOption('product-cleanup-white-bg');
  const queue = planner.getByRole('button', { name: 'Queue Automation' });
  await expect(queue).toBeEnabled();
  await queue.click();
  await expect(planner.getByRole('heading', { name: 'Batch Treatment Submitted' })).toBeVisible({ timeout: 60_000 });

  await planner.getByRole('button', { name: 'View Jobs' }).click();
  const jobs = page.getByRole('dialog', { name: 'Automation Jobs' });
  await expect(jobs).toBeVisible();
  const row = jobs.locator('[data-automation-job]').filter({ hasText: 'Product Cleanup White BG' });
  await expect(row).toBeVisible({ timeout: 60_000 });
  await expect(row).toContainText('Project: Shipped Batch Controls');
  await expect(row.getByRole('progressbar')).toHaveAccessibleName(
    new RegExp(`^\\d+ of ${photos.length.toString()} targets settled: \\d+ processed targets? · \\d+ skipped targets?$`, 'u'),
  );

  const observed: string[] = [];
  const cancel = row.getByRole('button', { exact: true, name: 'Cancel' });
  const confirm = page.getByRole('alertdialog');
  // A target's work runs on the page's main thread, so a control taken while
  // the batch is live is answered a target-boundary later, not a frame later.
  // These budgets are for that wait alone; every assertion below is still an
  // assertion about what the product does, not a relaxed one.
  const live = { timeout: 60_000 };

  // ── Running ─────────────────────────────────────────────────────────────
  // The controls this case takes are the ones a person sees on a job that is
  // genuinely running, so the row is first held to that state by name.
  await pollShippedJobRow(
    row,
    observed,
    async () => (await shippedJobStatus(row)) === 'Running',
    'The queued batch never started running.',
  );
  await expect(
    row.getByRole('button', { exact: true, name: 'Pause After Current Target' }),
  ).toBeEnabled(live);
  await expect(cancel).toBeEnabled(live);

  // ── Pause ───────────────────────────────────────────────────────────────
  const resume = await pauseShippedBatch(row, observed);
  expect(observed, `observed job statuses: ${observed.join(' → ')}`).toContain('Running');
  expect(observed, `observed job statuses: ${observed.join(' → ')}`).toContain('Paused');
  expect(
    observed,
    `this case must act on a live job; observed: ${observed.join(' → ')}`,
  ).not.toContain('Succeeded');
  // The pause settles at a completed target boundary, which is what makes a
  // resume defensible; the row says so in the product's own words.
  await expect(row).toContainText('Resume continues only the remaining targets.', live);

  // ── Stop, refused ───────────────────────────────────────────────────────
  // Taken at the paused boundary, where the runner is idle and the product's
  // own "terminally cancelled" contract applies. A cancel requested mid-target
  // is only a REQUEST honoured at the next boundary, and it queues behind the
  // runner's own IndexedDB transactions — measured at 14.1 s on an eight-target
  // 1024 px batch, by which time the runner had passed its own last boundary
  // and settled Succeeded — so a short batch can outrun its own cancel. That
  // latency is reported as a finding rather than asserted here.
  await cancel.click();
  await expect(confirm).toBeVisible(live);
  await expect(confirm).toHaveAccessibleName('Cancel Paused Batch?');
  await expect(confirm).toContainText(
    'The remaining targets will not start. This saved batch will be terminally cancelled.'
    + ' Prior browser download requests cannot be retracted. Confirm any requested files were saved.',
  );
  // The keep control holds focus, so a stray Enter keeps the batch.
  const keepPaused = confirm.getByRole('button', { exact: true, name: 'Keep Paused' });
  await expect(keepPaused).toBeFocused();
  await keepPaused.click();
  await expect(confirm).toHaveCount(0, live);
  await expect(row).not.toContainText('Cancelled');
  await expect(resume).toBeVisible();

  // ── Resume ──────────────────────────────────────────────────────────────
  await resume.click();
  await pollShippedJobRow(
    row,
    observed,
    async () => (await resume.count()) === 0,
    'Resume did not return the batch to the live sections.',
  );
  await expect(row).toContainText(/Queued|Running/u, live);

  // ── Stop ────────────────────────────────────────────────────────────────
  await pauseShippedBatch(row, observed);
  await cancel.click();
  await expect(confirm).toBeVisible(live);
  await expect(confirm).toHaveAccessibleName('Cancel Paused Batch?');
  await expect(confirm.getByRole('button', { exact: true, name: 'Keep Paused' })).toBeFocused();
  await confirm.getByRole('button', { exact: true, name: 'Cancel Batch' }).click();
  await expect(confirm).toHaveCount(0, live);
  await pollShippedJobRow(
    row,
    observed,
    async () => (await shippedJobStatus(row)) === 'Cancelled',
    'The stopped batch never settled as Cancelled.',
    60_000,
  );

  // ── Return ──────────────────────────────────────────────────────────────
  // Escape hands the planner back; the planner's own close returns to the
  // project it was opened from; and the global launcher shows the same job in
  // the same terminal state it really has. (The inbox header's own Close
  // control is a known defect on this deep link — R74 — so the return is taken
  // with Escape, exactly as the R57 cases above do.)
  await page.keyboard.press('Escape');
  await expect(jobs).toHaveCount(0);
  await expect(planner.getByRole('heading', { name: 'Batch Treatment Submitted' })).toBeVisible();
  await planner.getByRole('button', { name: 'Close project automation' }).click();
  await expect(planner).toHaveCount(0);
  await expect(page.locator(`[data-project-detail="${project.id}"]`)).toBeVisible();

  const launcher = page.locator('[data-automation-jobs-launcher="true"]');
  await expect(launcher).toBeVisible({ timeout: 30_000 });
  await launcher.click();
  await expect(jobs).toBeVisible();
  const returned = jobs.locator('[data-automation-job]').filter({ hasText: 'Product Cleanup White BG' });
  await expect(returned).toBeVisible();
  await expect(returned).toContainText('Cancelled');
  await expect(returned.getByRole('button', { exact: true, name: 'Resume' })).toHaveCount(0);

  expect(traffic.companion(), 'the shipped artifact has no companion route').toEqual([]);
  expect(traffic.foreign(), 'a local batch may not leave this origin').toEqual([]);
  errors.assertClean();
});

test('ships an honest outcome for a Stop taken while a real Batch Treatment is running', async ({
  page,
}) => {
  // R107. The case above takes its terminal Stop at the PAUSED boundary, where
  // the runner is idle. This one takes it mid-batch, where the durable cancel
  // record queues behind the runner's own IndexedDB transactions — measured at
  // 14.1 s, by which time the runner had passed its own last boundary and the
  // job settled Succeeded with the cancel silently dropped.
  //
  // The race itself is not removable from a single-threaded runner, so the
  // product's promise is that both of its landings are truthful, and this case
  // asserts exactly those two and nothing else:
  //   1. the request landed in time  → the batch settles Cancelled;
  //   2. the runner outran it        → the batch settles Succeeded AND the row
  //      says it finished before the cancel applied.
  // A Succeeded row WITHOUT that sentence is the defect, and fails here.
  test.setTimeout(300_000);
  expectMergedArtifact();
  const errors = collectBrowserErrors(page);
  const traffic = watchShippedRemoteTraffic(page);

  await openShippedEditor(page);
  const project = await createShippedProject(page, 'Shipped Batch Stop Race');
  const detail = await openShippedProjectDetail(page, project.id);
  // Six 512 px sources: long enough that the Stop is genuinely taken on a
  // running batch, short enough that the runner can still outrun the request.
  // Both landings are reachable from this count by design; which one a given
  // run takes is the race, and either is a pass.
  const photos = Array.from({ length: 6 }, (_, index) => `stop-race-${(index + 1).toString()}.png`);
  await dropShippedPngs(page, detail, photos, 512);
  await expect(detail.locator('[data-project-doc-tile]')).toHaveCount(photos.length);

  const planner = await openAutomateProject(page, detail);
  await planner.getByRole('button', { name: 'Use a Recipe Instead' }).click();
  await planner.locator('#project-automation-recipe').selectOption('product-cleanup-white-bg');
  const queue = planner.getByRole('button', { name: 'Queue Automation' });
  await expect(queue).toBeEnabled();
  await queue.click();
  await expect(planner.getByRole('heading', { name: 'Batch Treatment Submitted' })).toBeVisible({ timeout: 60_000 });

  await planner.getByRole('button', { name: 'View Jobs' }).click();
  const jobs = page.getByRole('dialog', { name: 'Automation Jobs' });
  await expect(jobs).toBeVisible();
  const row = jobs.locator('[data-automation-job]').filter({ hasText: 'Product Cleanup White BG' });
  await expect(row).toBeVisible({ timeout: 60_000 });

  const observed: string[] = [];
  const live = { timeout: 60_000 };
  const cancel = row.getByRole('button', { exact: true, name: 'Cancel' });
  await pollShippedJobRow(
    row,
    observed,
    async () => (await shippedJobStatus(row)) === 'Running' && (await cancel.isEnabled()),
    'The queued batch never offered Cancel while running.',
  );

  await cancel.click();
  const confirm = page.getByRole('alertdialog');
  await expect(confirm).toBeVisible(live);
  await expect(confirm).toHaveAccessibleName('Cancel Running Batch?');
  const keepRunning = confirm.getByRole('button', { exact: true, name: 'Keep Running' });
  await expect(keepRunning).toBeFocused();

  // The confirmation is answered from the keyboard. A pointer press is hit-tested at
  // the coordinates Playwright recorded, and this confirmation opens while a target is
  // being processed: its own open animation stalls, Playwright reports the surface
  // stable mid-animation, and the dispatched press lands beside the button (two
  // measured runs lost it exactly that way — R117). A key needs no hit test: it lands
  // on the focused control once the main thread gets to it. Until R116 the isolation
  // guard cancelled that key, because the confirmation portals to `document.body`, a
  // SIBLING of the Jobs dialog's boundary; a measured run showed `Enter` moving focus
  // and the confirmation staying open. With the guard sharing the dialog boundary this
  // single press is the proof: revert the guard and the confirmation never closes.
  const confirmButton = confirm.getByRole('button', { exact: true, name: 'Cancel Batch' });
  const pressedAt = Date.now();
  const presses = 1;
  await confirmButton.focus();
  await expect(confirmButton).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(confirm).toHaveCount(0, live);
  const confirmationClosedMs = Date.now() - pressedAt;

  await pollShippedJobRow(
    row,
    observed,
    async () => {
      const status = await shippedJobStatus(row);
      return status === 'Cancelled' || status === 'Succeeded';
    },
    'The batch a Stop was taken on never settled as Cancelled or Succeeded.',
    180_000,
  );
  const settledMs = Date.now() - pressedAt;
  const settled = await shippedJobStatus(row);
  expect(
    observed,
    `this case must act on a live job; observed: ${observed.join(' → ')}`,
  ).toContain('Running');

  // The durable ledger, read with a plain browser API (never a `/src/**`
  // import): a red run has to say what the record actually holds, not only what
  // the row failed to show.
  const durable = await page.evaluate(async () => {
    const open = indexedDB.open('gimpshop-automation-jobs', 5);
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error ?? new Error('open failed'));
    });
    const rows = await new Promise<unknown[]>((resolve, reject) => {
      const request = db.transaction('jobs').objectStore('jobs').getAll();
      request.onsuccess = () => resolve(request.result as unknown[]);
      request.onerror = () => reject(request.error ?? new Error('read failed'));
    });
    db.close();
    return rows.map((row) => {
      const record = row as { id?: unknown; status?: unknown; control?: unknown };
      return { id: String(record.id), status: String(record.status), control: JSON.stringify(record.control) };
    });
  });
  // The finding is about elapsed time; every run reports its own.
  console.log(
    `[R107] confirmation closed in ${confirmationClosedMs.toString()} ms; `
    + `${presses.toString()} press(es); settled ${settled} ${settledMs.toString()} ms after the press; `
    + `observed: ${observed.join(' → ')}; durable: ${JSON.stringify(durable)}`,
  );

  if (settled === 'Succeeded') {
    // The runner outran the request. The row must say so; without it the press
    // is a silent no-op, which is the finding.
    await expect(row).toContainText(AUTOMATION_JOB_LATE_CANCEL_COPY.batchFinished, live);
  } else {
    expect(settled).toBe('Cancelled');
    await expect(row).not.toContainText(AUTOMATION_JOB_LATE_CANCEL_COPY.batchFinished);
    await expect(row.getByRole('button', { exact: true, name: 'Resume' })).toHaveCount(0);
  }
  await page.keyboard.press('Escape');
  await expect(jobs).toHaveCount(0);

  expect(traffic.companion(), 'the shipped artifact has no companion route').toEqual([]);
  expect(traffic.foreign(), 'a local batch may not leave this origin').toEqual([]);
  errors.assertClean();
});
