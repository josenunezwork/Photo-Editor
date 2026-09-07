import { readdir, readFile } from 'node:fs/promises';
import { join, sep } from 'node:path';

import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { AGENT_PLAN_LOCAL_PREVIEW_CONSENT_COPY } from '@/ui/automation/agentRun/workspace/copy';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { CREATIVE_PARTNER_HOST_COPY } from '@/ui/automation/agentRun/creative/partner/host/creativePartnerHostCopy';
import { ASK_WORKSPACE_LOAD_COPY } from '@/ui/layout/askWorkspaceLoadCopy';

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
 * The legacy exit lives inside Advanced Details once a session is live, and
 * directly in the host's own loading/failure state; a closed `<details>` keeps
 * its contents out of the accessibility tree entirely.
 */
async function openLegacyFromShippedAsk(page: Page): Promise<Locator> {
  const host = await openShippedAsk(page);
  const legacy = host.getByRole('button', { name: CREATIVE_PARTNER_HOST_COPY.legacy, exact: true });
  const advanced = host.getByText(ASK_COPY.advanced, { exact: true });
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
  return workspace;
}

async function waitForQuietGround(workspace: Locator): Promise<void> {
  const primary = workspace.locator('[data-agent-run-primary-action]');
  await expect.poll(async () => (await primary.count()) === 1 && await primary.isEnabled()).toBe(true);
}

async function chooseLocalPlanner(workspace: Locator): Promise<void> {
  const source = workspace.getByTestId('agent-run-source-disclosure');
  await source.locator("summary[aria-label='Run source']").click();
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
  const planMode = workspace.getByTestId('agent-run-plan-mode-toggle');
  await expect(planMode).toBeEnabled();
  await planMode.check();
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
  await expect(
    workspace.getByRole('heading', {
      name: 'Continue in Local Region Review',
    }),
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

  // The honest-degradation half is asserted FIRST so it keeps running while the
  // warm half is blocked by the defect above.
  const coldContext: BrowserContext = await browser.newContext();
  const coldPage = await coldContext.newPage();
  await prepareProLayeredDocument(coldPage);
  await coldContext.setOffline(true);
  await askShortcut(coldPage).click();
  // Cold and uncached, the on-demand segment simply cannot arrive, so this half
  // may only demand honesty — never a composer the artifact could not load.
  await expect(coldPage.getByText(/Loading Agent Run|Could Not Load|reload/i).first()).toBeVisible();
  await expect(askComposer(coldPage)).toHaveCount(0);
  // The Ask-local load boundary is mounted now: `AppShell` wraps the workspace
  // Suspense in `AskWorkspaceLoadBoundary`, so the failure stops inside the
  // workspace host instead of escalating to the app-wide preload boundary that
  // replaces the whole editor. This half therefore pins what CP17's note asked
  // for once the boundary shipped — the editor and its document survive.
  const recovery = coldPage.getByRole('region', { name: ASK_WORKSPACE_LOAD_COPY.title });
  await expect(recovery).toBeVisible();
  await expect(recovery).toContainText(ASK_WORKSPACE_LOAD_COPY.message);
  // A module-scope `React.lazy` caches its rejection, so a Retry that cannot
  // retry — or a reload that would discard the open document — would be a lie.
  await expect(recovery.getByRole('button', { name: /reload|retry|try again/iu })).toHaveCount(0);
  await expect(coldPage.locator('[data-lazy-boundary="preload-failed"]')).toHaveCount(0);
  // Outside the boundary: the editor, the seven-layer document and the shipped
  // automation bridge that reads it are all still there.
  await expect(coldPage.locator('#canvas-workspace')).toBeVisible();
  expect((await shippedStatus(coldPage)).structure.layerCount).toBe(7);
  // Back to Editor is the offered recovery, and it takes it.
  const back = recovery.getByRole('button', { name: ASK_WORKSPACE_LOAD_COPY.returnToEditor, exact: true });
  await expect(back).toBeFocused();
  await back.click();
  await expect(recovery).toHaveCount(0);
  await expect(coldPage.locator('#canvas-workspace')).toBeVisible();
  expect((await shippedStatus(coldPage)).structure.layerCount).toBe(7);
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
});
