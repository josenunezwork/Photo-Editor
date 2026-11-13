import { readFile, writeFile } from 'node:fs/promises';
import { PNG } from 'pngjs';
import { inspectLibraryProjectBriefGoalBlockV1 } from '@/lib/automation/agent/brief/agentBriefProjectCompiler';
import { CREATIVE_PARTNER_SHARING_COPY } from '@/ui/automation/agentRun/creative/partner/creativePartnerSharingCopy';
import { CREATIVE_PARTNER_PROPOSAL_TOOL_V1, CREATIVE_PARTNER_REVIEW_TOOL_V1 } from '@/lib/automation/agent/creativePartner/providerPrompt';
import { join } from 'node:path';

import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { RECOVERY_REVIEW_COPY } from '@/ui/canvas/recoverySessionCopy';
import { ASK_ASSESSMENT_COPY, ASK_COPY, ASK_REFUSAL_COPY, ASK_SUPPORT_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { CREATIVE_PARTNER_HOST_COPY } from '@/ui/automation/agentRun/creative/partner/host/creativePartnerHostCopy';
import { AGENT_PLAN_LOCAL_PREVIEW_CONSENT_COPY } from '@/ui/automation/agentRun/workspace/copy';
import { PROVIDER_KEY_CONTROL_COPY } from '@/ui/automation/agentRun/provider/providerKeyControlCopy';
import { studioExitCopy } from '@/ui/creativeStudio/creativeStudioCopy';

/* -------------------------------------------------------------------------- *
 * FA1 stage F — the `agentic` artifact (ADR 0046).
 *
 * This suite is the sibling of `agent-run.shipped.browser.spec.ts`, and the
 * split is the point: that file proves what `npm run build` hands a static-host
 * user (no key surface, no egress, fail closed), this one proves the OTHER
 * artifact — built with `VITE_AGENTIC_BUILD=true` into `dist-agentic/`, whose
 * CSP names two provider origins and whose bundle carries the BYO-key browser
 * transports. Neither spec is edited to accommodate the other.
 *
 * Same instrument rules as the shipped suite, for the same reason: this config
 * serves a BUILT directory through `vite preview`, so `/src/**` does not exist
 * and any `page.evaluate(() => import("/src/..."))` fails. The only legal
 * instruments are real UI interaction, `window.gimpshopAutomation` (assigned
 * unconditionally by `src/automationRuntime/AutomationBridge.tsx`), DOM assertions, and
 * `page.on('request')` / `page.route` observation. The helpers below are
 * deliberately LOCAL copies rather than imports from `tests/e2e/helpers.ts`,
 * which belongs to the dev-server suites and may grow a `/src/**` import at any
 * time.
 * -------------------------------------------------------------------------- */

/** The `connect-src` origins ADR 0046 permits in this artifact, and only these. */
const OPENAI_ORIGIN = 'https://api.openai.com';
const GEMINI_ORIGIN = 'https://generativelanguage.googleapis.com';

/**
 * A synthetic key: 48 repetitions of one character. It satisfies the store's
 * shape rule (20–512 chars, no whitespace or control characters) and is
 * deliberately NOT vendor-prefixed — a `sk-…` / `AIza…` shaped literal is
 * exactly what `scripts/inspect-client-privacy-dist.ts` fails an artifact for,
 * in every mode, and a test fixture must not teach the shape it forbids.
 */
const SYNTHETIC_PROVIDER_KEY = 'z'.repeat(48);

/** Non-spatial goal: a spatial goal routes to Local Region Review, not a turn. */
const PROVIDER_GOAL = 'Warm up this photo.';

/** The same composite goal the shipped suite drives its keyless plan with. */
const R2_BACKGROUND_GOAL = 'Select the background, mask it, and add a vignette.';

/**
 * One valid OpenAI Responses reply carrying exactly one declared function call.
 * `gimpshop_finish_agent_run` is the api-safe spelling of
 * `gimpshop.finish_agent_run`; the harness collapses it into the closed
 * `finish` proposal, which is the cheapest complete round trip that still
 * exercises the real translator, normalizer, envelope, and review path.
 */
const CANNED_PROVIDER_REPLY = {
  id: 'resp_agentic_e2e',
  output: [
    {
      arguments: JSON.stringify({ outcomeCode: 'completed' }),
      call_id: 'call_agentic_e2e',
      name: 'gimpshop_finish_agent_run',
      type: 'function_call',
    },
  ],
  status: 'completed',
};

/** The slice of the shipped automation status this suite reads. */
interface AgenticStatus {
  document: { name: string; revision: number; width: number; height: number } | null;
  experienceMode: 'essentials' | 'pro';
  history: { redoCount: number; undoCount: number };
  structure: { layerCount: number; maskCount: number };
  viewport: { zoom: number; panX: number; panY: number };
}

interface AgenticAutomationWindow {
  gimpshopAutomation?: { getStatus: () => AgenticStatus };
}

/** One observed outbound provider request, recorded by the route handler. */
interface ProviderDispatch {
  readonly authorization: string;
  readonly method: string;
  readonly url: string;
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
    .poll(
      () =>
        page.evaluate(() =>
          Boolean((window as AgenticAutomationWindow).gimpshopAutomation),
        ),
      {
        message: 'The agentic automation bridge never appeared on window.',
        timeout: 30_000,
      },
    )
    .toBe(true);
}

async function agenticStatus(page: Page): Promise<AgenticStatus> {
  return page.evaluate(() => {
    const api = (window as AgenticAutomationWindow).gimpshopAutomation;
    if (!api) throw new Error('The GIMPshop automation bridge is not ready.');
    return api.getStatus();
  });
}

function agentRunWorkspace(page: Page): Locator {
  return page.getByRole('region', { exact: true, name: 'Interactive Agent Run' });
}

function agentRunShortcut(page: Page): Locator {
  return page.locator('[data-agent-run-topbar-shortcut]').and(page.getByRole('button', { name: ASK_ENTRY_COPY.open, exact: true }));
}

async function openAgenticEditor(page: Page): Promise<void> {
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

async function openAgenticLayeredSample(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Open the layered sample document' }).click();
  await expect
    .poll(async () => (await agenticStatus(page)).structure.layerCount, { timeout: 30_000 })
    .toBe(7);
  await expect.poll(async () => (await agenticStatus(page)).structure.maskCount).toBe(1);
  await expect(page.locator('#project-hub')).toBeHidden();
}

async function enterProWorkspace(page: Page): Promise<void> {
  const toggle = page.locator('button[data-experience-mode="essentials"]');
  await expect(toggle).toBeVisible();
  await toggle.click();
  await expect(page.locator('html')).toHaveAttribute('data-experience', 'pro');
  await expect.poll(async () => (await agenticStatus(page)).experienceMode).toBe('pro');
}

async function prepareProLayeredDocument(page: Page): Promise<void> {
  await openAgenticEditor(page);
  await openAgenticLayeredSample(page);
  await enterProWorkspace(page);
  await expect(agentRunShortcut(page)).toBeVisible();
}

async function enterSpecializedLegacy(page: Page): Promise<void> {
  const host = page.locator('[data-creative-partner-host="true"]');
  await expect(host.locator('[data-ask-composer="true"]')).toBeVisible();
  // ASK6: Advanced Details folded into Ask's one More Options disclosure, below the box.
  await host.getByText(ASK_COPY.moreOptions, { exact: true }).click();
  await host.getByRole('button', { name: CREATIVE_PARTNER_HOST_COPY.legacy, exact: true }).click();
  // The Ask host stays mounted hidden while the specialized legacy workspace owns the surface.
  await expect(host).toBeHidden();
}

async function openWorkspace(page: Page): Promise<Locator> {
  await prepareProLayeredDocument(page);
  await agentRunShortcut(page).click();
  await enterSpecializedLegacy(page);
  const workspace = agentRunWorkspace(page);
  await expect(workspace).toBeVisible();
  await expect(workspace.getByLabel('Agent Run goal')).toBeVisible();
  return workspace;
}

async function waitForCanvasToFit(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => {
    const status = (window as AgenticAutomationWindow).gimpshopAutomation?.getStatus();
    const box = document.getElementById('canvas-workspace')?.getBoundingClientRect();
    if (!status?.document || !box) return false;
    const { zoom, panX, panY } = status.viewport;
    return panX === Math.round((box.width - status.document.width * zoom) / 2)
      && panY === Math.round((box.height - status.document.height * zoom) / 2);
  }), { message: 'The untouched imported photo has not fitted the current canvas layout.' }).toBe(true);
}

/**
 * Idempotent `<details>` opener. The `open` attribute is the real signal — the
 * summary is a toggle, so an unconditional click would CLOSE an already-open
 * disclosure and leave every locator inside it hidden.
 */
async function openDisclosure(details: Locator, summaryLabel: string | Locator): Promise<void> {
  if ((await details.getAttribute('open')) === null) {
    const summary = typeof summaryLabel === 'string'
      ? details.locator(`summary[aria-label='${summaryLabel}']`)
      : summaryLabel;
    await summary.click();
  }
  await expect(details).toHaveAttribute('open', '');
}

function providerKeys(workspace: Locator): Locator {
  return workspace.getByTestId('agent-browser-provider-disclosure');
}

async function openProviderKeys(workspace: Locator): Promise<Locator> {
  const disclosure = providerKeys(workspace);
  await expect(disclosure).toHaveCount(1);
  await openDisclosure(disclosure, disclosure.locator("summary[aria-label^='Provider keys — ']"));
  return disclosure;
}

function runSources(workspace: Locator): Locator {
  return workspace.getByTestId('agent-run-source-disclosure');
}

async function openRunSources(workspace: Locator): Promise<Locator> {
  const disclosure = runSources(workspace);
  await openDisclosure(disclosure, disclosure.locator("summary[aria-label^='Run source — ']"));
  return disclosure;
}

/**
 * Saves a key and waits for the row's confirmed listing state. The workspace
 * reads provider listing metadata after the durable write; selectable sources
 * separately validate stored keys.
 */
async function storeProviderKey(
  workspace: Locator,
  source: 'openai-browser' | 'gemini-browser',
  value: string,
): Promise<void> {
  const disclosure = await openProviderKeys(workspace);
  const field = disclosure.getByTestId(`agent-browser-provider-key-${source}`);
  await expect(field).toHaveAttribute('type', 'password');
  await field.fill(value);
  const save = disclosure.getByTestId(`agent-browser-provider-save-${source}`);
  await expect(save).toBeEnabled();
  await save.click();
  await expect(
    disclosure.getByTestId(`agent-browser-provider-state-${source}`),
  ).toHaveText('Key stored');
  // Write-only field: saving clears the draft and the control never renders a
  // stored value back, so a key can never be read out of the DOM.
  await expect(field).toHaveValue('');
}

async function chooseRunSource(workspace: Locator, source: string): Promise<void> {
  const disclosure = await openRunSources(workspace);
  const radio = disclosure.getByTestId(`agent-run-source-${source}`);
  await expect(radio).toBeEnabled();
  await radio.check();
  await expect(radio).toBeChecked();
}

function primaryAction(workspace: Locator): Locator {
  return workspace.locator('[data-agent-run-primary-action]');
}

async function waitForQuietGround(workspace: Locator): Promise<void> {
  const primary = primaryAction(workspace);
  await expect
    .poll(async () => (await primary.count()) === 1 && (await primary.isEnabled()))
    .toBe(true);
}

/**
 * Prepares the exact preview and gives transfer consent for the currently
 * selected source. Keyed on the consent checkbox's testid rather than its
 * wording, so the spec does not pin copy.
 *
 * It deliberately does NOT wait for the primary action to become enabled:
 * preview consent is not key consent, and for a BYO-key source the run stays
 * refused until the separate arming gesture. Waiting on "enabled" here would
 * bake the assumption that those two decisions are one.
 */
async function prepareAndConsent(workspace: Locator, goal: string): Promise<void> {
  const reviewPace = workspace.locator('[data-agent-run-pace="review"]');
  await reviewPace.check();
  await expect(reviewPace).toBeChecked();
  await workspace.getByLabel('Agent Run goal').fill(goal);
  const prepare = workspace.getByRole('button', { name: 'Prepare Exact Preview' });
  await expect(prepare).toBeEnabled();
  await prepare.click();
  const consent = workspace.getByTestId('agent-run-interactive-s-consent');
  await expect(consent).toBeVisible({ timeout: 30_000 });
  await consent.check();
  await expect(consent).toBeChecked();
  await expect(primaryAction(workspace)).toHaveCount(1);
}

/** The per-run arming gesture: ADR 0046's second, separate decision. */
async function armRun(workspace: Locator): Promise<void> {
  const arm = workspace.getByTestId('agent-browser-provider-arm-input');
  await expect(arm).toBeVisible();
  await expect(arm).not.toBeChecked();
  await arm.check();
  await expect(arm).toBeChecked();
}

/**
 * Serves the canned reply for every provider request and records what actually
 * crossed the wire. Registered BEFORE `page.goto` — controllers pull on mount,
 * and a route added later would miss an early dispatch.
 */
async function routeProviderOrigin(
  page: Page,
  dispatches: ProviderDispatch[],
  body: unknown,
  status = 200,
): Promise<void> {
  await page.route(`${OPENAI_ORIGIN}/**`, async (route: Route) => {
    const request = route.request();
    const headers = await request.allHeaders();
    dispatches.push({
      authorization: headers.authorization ?? '',
      method: request.method(),
      url: request.url(),
    });
    await route.fulfill({
      body: typeof body === 'string' ? body : JSON.stringify(body),
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      status,
    });
  });
}

/** Every request that left the page's own origin, whatever the destination. */
function watchForeignRequests(page: Page, origin: string): string[] {
  const foreign: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).origin !== origin) foreign.push(request.url());
  });
  return foreign;
}

async function awaitFinishedRun(workspace: Locator): Promise<void> {
  await expect
    .poll(() => workspace.locator("[data-agent-run-stage='finished']").count(), {
      timeout: 90_000,
    })
    .toBe(1);
}

/**
 * The shipped suite's keyless composite plan, replayed verbatim in this
 * artifact. It is the parity claim of test 1: an agentic build with no key
 * stored must behave exactly like the standalone build.
 */
async function startStandingConsentPlan(workspace: Locator): Promise<void> {
  await chooseRunSource(workspace, 'local-planner');
  // OAS M6 — Plan Mode is the pace's "Review the plan, then run" position.
  const planPace = workspace.locator('[data-agent-run-pace="plan"]');
  await expect(planPace).toBeEnabled();
  await planPace.check();
  await expect(planPace).toBeChecked();
  await workspace.getByLabel('Agent Run goal').fill(R2_BACKGROUND_GOAL);
  await workspace.getByRole('button', { name: 'Prepare Exact Preview' }).click();
  const runConsent = workspace.getByTestId('agent-run-interactive-s-consent');
  await expect(runConsent).toBeVisible({ timeout: 30_000 });
  await expect(runConsent).toHaveAccessibleName(/Nothing leaves the browser/u);
  await runConsent.check();
  await waitForQuietGround(workspace);
  const primary = primaryAction(workspace);
  await expect(primary).toHaveAccessibleName('Ask Local Planner For A Proposal');
  await primary.click();
  const card = workspace.getByTestId('agent-run-plan-review');
  await expect(card).toBeVisible();
  const planHeading = card.getByRole('heading', { name: 'Review This Plan' });
  await expect(planHeading).toBeFocused();
  const steps = card.locator('[data-agent-plan-step-tool]');
  await expect(steps).toHaveCount(5);
  await card
    .getByRole('checkbox', {
      name: AGENT_PLAN_LOCAL_PREVIEW_CONSENT_COPY,
    })
    .check();
  await card.getByRole('button', { name: 'Approve Plan' }).click();
  await expect(workspace.getByTestId('agent-run-plan-preview-consent-chip')).toBeVisible();
  const conversation = workspace.getByRole('region', {
    exact: true,
    name: 'Agent Run Conversation',
  });
  const approveRead = conversation.getByRole('button', { name: 'Approve' });
  await expect(approveRead).toBeVisible();
  await approveRead.click();
  await expect(approveRead).toHaveCount(0);
}

/** Reads one directive's value list out of a serialized CSP. */
function cspDirective(policy: string, name: string): string[] {
  const directive = policy
    .split(';')
    .map((part) => part.trim())
    .find((part) => part === name || part.startsWith(`${name} `));
  expect(directive, `CSP is missing the ${name} directive: ${policy}`).toBeDefined();
  return (directive ?? '').split(/\s+/u).slice(1);
}

test('offers no BYO-key source until a key is stored, and runs the keyless local plan exactly as the standalone artifact does', async ({
  page,
}) => {
  const errors = collectBrowserErrors(page);
  const origin = new URL(test.info().project.use.baseURL as string).origin;
  const foreignRequests = watchForeignRequests(page, origin);
  const workspace = await openWorkspace(page);

  // 1. The key surface exists in this artifact (it does not in the standalone
  //    one) but reports nothing stored.
  const disclosure = await openProviderKeys(workspace);
  await expect(workspace.getByTestId('agent-browser-provider-summary')).toHaveText(
    'No key stored',
  );
  await expect(
    disclosure.getByTestId('agent-browser-provider-state-openai-browser'),
  ).toHaveText('No key');
  await expect(
    disclosure.getByTestId('agent-browser-provider-state-gemini-browser'),
  ).toHaveText('No key');

  // 2. Neither BYO-key source is offered, and the arming control is absent —
  //    it renders only when the effective run source IS a BYO-key source.
  const sources = await openRunSources(workspace);
  await expect(sources.getByTestId('agent-run-source-local-planner')).toHaveCount(1);
  await expect(sources.getByTestId('agent-run-source-openai-browser')).toHaveCount(0);
  await expect(sources.getByTestId('agent-run-source-gemini-browser')).toHaveCount(0);
  await expect(workspace.getByTestId('agent-browser-provider-arm')).toHaveCount(0);
  await expect(workspace.getByTestId('agent-browser-provider-arm-input')).toHaveCount(0);

  // 3. Keyless parity: the shipped suite's composite plan runs here unchanged,
  //    and nothing leaves the page's own origin while it does.
  await startStandingConsentPlan(workspace);
  await awaitFinishedRun(workspace);
  expect(foreignRequests).toEqual([]);
  errors.assertClean();
});

test('stores a key, which makes the OpenAI source selectable and survives a reload', async ({
  page,
}) => {
  const errors = collectBrowserErrors(page);
  const workspace = await openWorkspace(page);

  await storeProviderKey(workspace, 'openai-browser', SYNTHETIC_PROVIDER_KEY);
  await expect(workspace.getByTestId('agent-browser-provider-summary')).toHaveText(
    PROVIDER_KEY_CONTROL_COPY.storedCount(1),
  );

  // Storing one key offers exactly that one source. Gemini stays absent: the
  // picker is driven by which providers have a key, never by the artifact.
  const sources = await openRunSources(workspace);
  await expect(sources.getByTestId('agent-run-source-openai-browser')).toHaveCount(1);
  await expect(sources.getByTestId('agent-run-source-gemini-browser')).toHaveCount(0);
  await expect(
    sources.getByRole('radio', { name: /OpenAI \(your API key\)/u }),
  ).toHaveCount(1);

  // The key lives in the client-only `gimpshop-library` IndexedDB scope, so a
  // reload — which returns to the Project Hub and rebuilds the whole workspace
  // — must still find it. `page.goto('/')`'s init script clears localStorage on
  // every navigation; IndexedDB is deliberately untouched by it.
  await page.reload();
  await expect(page.locator('#project-hub')).toBeVisible();
  await awaitAutomationBridge(page);
  await openAgenticLayeredSample(page);
  await enterProWorkspace(page);
  await agentRunShortcut(page).click();
  await enterSpecializedLegacy(page);
  const reopened = agentRunWorkspace(page);
  await expect(reopened).toBeVisible();
  const reopenedKeys = await openProviderKeys(reopened);
  await expect(
    reopenedKeys.getByTestId('agent-browser-provider-state-openai-browser'),
  ).toHaveText('Key stored');
  await expect(
    (await openRunSources(reopened)).getByTestId('agent-run-source-openai-browser'),
  ).toHaveCount(1);
  errors.assertClean();
});

test('treats a stored key as storage, not consent: no provider request until the run is armed', async ({
  page,
}) => {
  const dispatches: ProviderDispatch[] = [];
  await routeProviderOrigin(page, dispatches, CANNED_PROVIDER_REPLY);
  const workspace = await openWorkspace(page);
  await storeProviderKey(workspace, 'openai-browser', SYNTHETIC_PROVIDER_KEY);
  await chooseRunSource(workspace, 'openai-browser');

  // The arming control appears with the source, un-ticked. Its presence is what
  // makes the negative below meaningful: the operator CAN consent, and has not.
  const arm = workspace.getByTestId('agent-browser-provider-arm-input');
  await expect(arm).toBeVisible();
  await expect(arm).not.toBeChecked();

  await prepareAndConsent(workspace, PROVIDER_GOAL);

  // Preview consent is not key consent. Un-armed, the run must be refused
  // VISIBLY — a disabled action carrying a stated reason, never an enabled
  // button whose click silently does nothing, which reads to a person as broken.
  const primary = primaryAction(workspace);
  await expect(primary).toHaveCount(1);
  await expect(primary).toBeDisabled();
  // Located by the id the disabled button's own `aria-describedby` points at,
  // so this asserts the reason a screen reader would actually announce.
  await expect(workspace.locator('#agent-run-prepare-reason')).toContainText(
    /stored key/i,
  );
  const beforeArming = dispatches.length;

  // The positive control for that negative, in the same test: the ONLY thing
  // that changes below is the arming tick, and the identical action then does
  // reach the provider. Without this the "no request" claim could pass because
  // the action was dead for some unrelated reason.
  await armRun(workspace);
  await waitForQuietGround(workspace);
  await primary.click();
  await expect
    .poll(() => dispatches.length, {
      message: 'The armed run never reached the provider origin.',
      timeout: 60_000,
    })
    .toBeGreaterThan(0);
  expect(
    beforeArming,
    'A provider request was dispatched before the operator armed the run.',
  ).toBe(0);
});

test('dispatches an armed run to the provider origin with the operator key and reviews the returned proposal', async ({
  page,
}) => {
  const dispatches: ProviderDispatch[] = [];
  await routeProviderOrigin(page, dispatches, CANNED_PROVIDER_REPLY);
  const workspace = await openWorkspace(page);
  await storeProviderKey(workspace, 'openai-browser', SYNTHETIC_PROVIDER_KEY);
  await chooseRunSource(workspace, 'openai-browser');
  await prepareAndConsent(workspace, PROVIDER_GOAL);
  await armRun(workspace);
  await waitForQuietGround(workspace);
  await primaryAction(workspace).click();

  // 1. The request was really issued to the provider origin, by the page.
  await expect
    .poll(() => dispatches.filter((dispatch) => dispatch.method === 'POST').length, {
      message: 'No POST reached the provider origin.',
      timeout: 60_000,
    })
    .toBe(1);
  const posted = dispatches.find((dispatch) => dispatch.method === 'POST');
  expect(posted?.url).toBe(`${OPENAI_ORIGIN}/v1/responses`);
  // 2. It carried the operator's own key in the vendor's auth header. Asserted
  //    as the exact bearer value: this is the whole ADR 0046 claim — the key the
  //    operator pasted, and nothing else, is what authenticates the call.
  expect(posted?.authorization).toBe(`Bearer ${SYNTHETIC_PROVIDER_KEY}`);

  // 3. The canned reply came back through the real translator/normalizer pair
  //    and became a locally reviewed proposal, exactly like a companion or
  //    hosted turn. A provider proposal carries no authority: the run pauses
  //    for a human Approve before it is allowed to finish.
  const conversation = workspace.getByRole('region', {
    exact: true,
    name: 'Agent Run Conversation',
  });
  const approve = conversation.getByRole('button', { name: 'Approve' });
  await expect(approve).toBeVisible({ timeout: 60_000 });
  const before = await agenticStatus(page);
  await approve.click();
  await awaitFinishedRun(workspace);

  // 4. `finish` proposes an end, not an edit: no document revision, no history.
  const after = await agenticStatus(page);
  expect(after.document?.revision ?? 0).toBe(before.document?.revision ?? 0);
  expect(after.history.undoCount).toBe(before.history.undoCount);
});

test('fails closed onto the ordinary refusal path when the provider returns a malformed reply', async ({
  page,
}) => {
  const dispatches: ProviderDispatch[] = [];
  // Well-formed JSON, wrong shape: no `output`, no function call. The closed
  // taxonomy must absorb it — provider prose never reaches the UI.
  await routeProviderOrigin(page, dispatches, { unexpected: 'shape' });
  const workspace = await openWorkspace(page);
  await storeProviderKey(workspace, 'openai-browser', SYNTHETIC_PROVIDER_KEY);
  await chooseRunSource(workspace, 'openai-browser');
  await prepareAndConsent(workspace, PROVIDER_GOAL);
  await armRun(workspace);
  await waitForQuietGround(workspace);
  await primaryAction(workspace).click();

  await expect
    .poll(() => dispatches.filter((dispatch) => dispatch.method === 'POST').length, {
      message: 'No POST reached the provider origin.',
      timeout: 60_000,
    })
    .toBeGreaterThan(0);
  // The run stops on a closed code from the EXISTING hosted taxonomy — ADR 0046
  // §3 reuses those six codes rather than extending them, so a browser-transport
  // failure is indistinguishable downstream from a companion one. No provider
  // prose, no new code, no partial edit.
  const status = workspace.locator('[data-agent-run-status-code]');
  await expect
    .poll(async () => status.first().getAttribute('data-agent-run-status-code'), {
      message: 'A malformed provider reply did not fail closed onto invalid-plan.',
      timeout: 60_000,
    })
    .toBe('invalid-plan');
  await expect(workspace.locator("[data-agent-run-stage='stopped']")).toHaveCount(1);
});

test('states the run request ceiling on the arming card before anything is sent (AX8)', async ({
  page,
}) => {
  const errors = collectBrowserErrors(page);
  const workspace = await openWorkspace(page);
  await storeProviderKey(workspace, 'openai-browser', SYNTHETIC_PROVIDER_KEY);
  await chooseRunSource(workspace, 'openai-browser');

  // The spend statement renders with the source selection itself — before any
  // preview, consent, arming, or request. The default grant is 20 turns at 2
  // requests per turn: the same 40-request arithmetic docs/AUTOMATION.md
  // publishes, now stated where the operator decides to spend their key.
  const spend = workspace.getByTestId('agent-browser-provider-spend');
  await expect(spend).toBeVisible();
  await expect(spend).toContainText('at most 40 requests to OpenAI');
  await expect(spend).toContainText('never a cost or a price');
  // Guard B's currency pin, held at the artifact boundary too: counts are the
  // whole disclosure, and no money figure appears anywhere on the workspace.
  await expect(workspace.getByText(/[$€£]/u)).toHaveCount(0);
  errors.assertClean();
});

test('reframes a refused request as a setup error naming the real recipient (AX8)', async ({
  page,
}) => {
  const dispatches: ProviderDispatch[] = [];
  // 401 is what a mistyped or revoked key actually produces. It collapses onto
  // `provider-unavailable` (ADR 0046 §3's closed taxonomy stays closed) — the
  // COPY, not a new code, is what must read as a setup question. The body is
  // sentinel provider prose that must never surface in the UI.
  await routeProviderOrigin(
    page,
    dispatches,
    { error: { message: 'sentinel provider prose that must never surface' } },
    401,
  );
  const workspace = await openWorkspace(page);
  await storeProviderKey(workspace, 'openai-browser', SYNTHETIC_PROVIDER_KEY);
  await chooseRunSource(workspace, 'openai-browser');
  await prepareAndConsent(workspace, PROVIDER_GOAL);
  await armRun(workspace);
  await waitForQuietGround(workspace);
  await primaryAction(workspace).click();

  await expect
    .poll(() => dispatches.length, {
      message: 'The armed run never reached the provider origin.',
      timeout: 60_000,
    })
    .toBeGreaterThan(0);
  const status = workspace.locator('[data-agent-run-status-code]');
  await expect
    .poll(async () => status.first().getAttribute('data-agent-run-status-code'), {
      message: 'A refused key did not fail closed onto provider-unavailable.',
      timeout: 60_000,
    })
    .toBe('provider-unavailable');

  // The BYO-key setup framing, on screen: the recipient that actually refused
  // the bytes, and the stored key named as the most common cause…
  await expect(status.first()).toContainText(
    'The request to OpenAI was refused or did not arrive',
  );
  await expect(status.first()).toContainText('stored key');
  // …and none of the companion-era clauses that are wrong here: not the other
  // company, not a transience claim, not wait-and-retry advice.
  await expect(status.first()).not.toContainText('Gemini');
  await expect(status.first()).not.toContainText('Wait a moment');
  // Provider error prose is discarded at the normalizer boundary (ADR 0046 §3).
  await expect(workspace).not.toContainText(
    'sentinel provider prose that must never surface',
  );
});

test('forgets a stored key, withdrawing the source from the selector', async ({ page }) => {
  const errors = collectBrowserErrors(page);
  const workspace = await openWorkspace(page);
  await storeProviderKey(workspace, 'openai-browser', SYNTHETIC_PROVIDER_KEY);
  await chooseRunSource(workspace, 'openai-browser');
  await expect(workspace.getByTestId('agent-browser-provider-arm-input')).toBeVisible();

  const disclosure = await openProviderKeys(workspace);
  const forget = disclosure.getByTestId('agent-browser-provider-forget-openai-browser');
  await expect(forget).toBeVisible();
  await forget.click();

  await expect(
    disclosure.getByTestId('agent-browser-provider-state-openai-browser'),
  ).toHaveText('No key');
  await expect(workspace.getByTestId('agent-browser-provider-summary')).toHaveText(
    'No key stored',
  );
  const sources = await openRunSources(workspace);
  await expect(sources.getByTestId('agent-run-source-openai-browser')).toHaveCount(0);
  // Forgetting the key also withdraws any arming predicated on it: with no
  // BYO-key source effective, the arming control is gone entirely.
  await expect(workspace.getByTestId('agent-browser-provider-arm')).toHaveCount(0);
  // The Forget control itself only exists for a stored key.
  await expect(forget).toHaveCount(0);
  errors.assertClean();
});

test('serves a CSP naming exactly two provider origins and the fixed paired worker, with no wildcard', async () => {
  const outDir = join(process.cwd(), 'dist-agentic');
  const html = await readFile(join(outDir, 'index.html'), 'utf8');
  const headers = await readFile(join(outDir, '_headers'), 'utf8');

  const metaMatch = /<meta http-equiv="Content-Security-Policy" content="([^"]+)"/u.exec(html);
  expect(metaMatch, 'dist-agentic/index.html carries no meta CSP.').not.toBeNull();
  const metaPolicy = metaMatch![1];
  const headerMatch = /^\s*Content-Security-Policy:\s*(.+)$/mu.exec(headers);
  expect(headerMatch, 'dist-agentic/_headers carries no Content-Security-Policy.').not.toBeNull();
  const headerPolicy = headerMatch![1].trim();

  for (const [label, policy] of [
    ['meta', metaPolicy],
    ['_headers', headerPolicy],
  ] as const) {
    const connect = cspDirective(policy, 'connect-src');
    expect(connect, `${label} connect-src must name only the two ADR 0046 providers and fixed ADR 0090 worker.`).toEqual([
      "'self'",
      OPENAI_ORIGIN,
      GEMINI_ORIGIN,
      'http://127.0.0.1:48732',
    ]);
    // The wildcard this ADR deliberately did not take: `https:` would authorize
    // every host on the web, and agent web fetch is a separate, later decision.
    expect(connect).not.toContain('https:');
    expect(connect).not.toContain('*');
    // The agentic artifact inherits standalone's script policy verbatim: no
    // `unsafe-eval`, no Turnstile frame-src, no Supabase.
    expect(cspDirective(policy, 'script-src')).toEqual([
      "'self'",
      "'wasm-unsafe-eval'",
    ]);
    expect(policy).not.toContain('supabase.co');
    expect(policy).not.toContain('challenges.cloudflare.com');
  }
});


interface CpProviderPrompt {
  requestId: string;
  purpose: 'proposal' | 'review' | 'revision';
  text: string;
  clauses: Array<{ clauseId: string; text: string }>;
  imageParts: Array<{ partId: string; role: string }>;
}

/** Cassette replies inspect the real wire; no coordinator or brief is injected. */
test('CP18 agentic Ask: explicit sharing admits one bounded model revision and Keep alone publishes', async ({ page }, testInfo) => {
  const prompts: CpProviderPrompt[] = [];
  const wires: unknown[] = [];
  await page.route(`${GEMINI_ORIGIN}/**`, route => route.abort('blockedbyclient'));
  await page.route(`${OPENAI_ORIGIN}/**`, async route => {
    const request = route.request();
    expect(request.url()).toBe(`${OPENAI_ORIGIN}/v1/responses`);
    expect(request.headers().authorization).toBe(`Bearer ${SYNTHETIC_PROVIDER_KEY}`);
    const wire = request.postDataJSON() as { input: Array<{ content: Array<{ type: string; text?: string; image_url?: string }> }> };
    // ADR 0033's shared user-input envelope prefixes the JSON body and emits one label part
    // per image, so the prompt is the envelope's payload rather than a bare JSON text part.
    const envelope = 'Edit instruction:\n';
    const promptPart = wire.input[0]!.content.find(part => part.type === 'input_text' && part.text?.startsWith(`${envelope}{`));
    expect(promptPart).toBeDefined();
    const prompt = JSON.parse(promptPart!.text!.slice(envelope.length)) as CpProviderPrompt;
    prompts.push(prompt); wires.push(wire);
    const pictures = wire.input[0]!.content.filter(part => part.type === 'input_image');
    expect(pictures.length).toBe(prompt.purpose === 'review' ? 2 : 1);
    expect(pictures.every(part => part.image_url?.startsWith('data:image/png;base64,'))).toBe(true);
    const review = prompt.purpose === 'review';
    const finalReview = prompts.filter(row => row.purpose === 'review').length === 2;
    const reply = review ? { version: 'creative-partner-semantic-review-v1', requestId: prompt.requestId,
      judgments: prompt.clauses.map(clause => ({ clauseId: clause.clauseId,
        verdict: finalReview ? 'supports' : 'uncertain', inspectedPartIds: prompt.imageParts.map(part => part.partId),
        observation: finalReview ? 'The revised treatment adds restrained warmth relative to the original photo.'
          : 'The treatment warms the photo, but the result may be stronger than requested.' })) }
      : { version: 'creative-partner-proposal-v1', requestId: prompt.requestId,
        candidates: [{ operations: [{ kind: 'temperature', temperaturePermille: prompt.purpose === 'revision' ? 100 : 180, tintPermille: 0 }] }] };
    // Any accidental extra request is retained as a failure and never reaches a provider.
    expect(prompts.length).toBeLessThanOrEqual(4);
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: `cp18-response-${prompts.length}`,
      status: 'completed', output: [{ type: 'function_call', call_id: `cp18-call-${prompts.length}`,
        name: review ? CREATIVE_PARTNER_REVIEW_TOOL_V1 : CREATIVE_PARTNER_PROPOSAL_TOOL_V1, arguments: JSON.stringify(reply) }] }) });
  });
  await openAgenticEditor(page);
  const picture = new PNG({ width: 384, height: 240 });
  for (let i = 0; i < picture.data.length; i += 4) {
    const pixel = i / 4;
    picture.data[i] = 70 + pixel % 110;
    picture.data[i + 1] = 65 + Math.floor(pixel / 384) % 95;
    picture.data[i + 2] = 90 + pixel % 70;
    picture.data[i + 3] = 255;
  }
  await page.locator('input[type="file"][accept^=".gimpshoproj"][accept*="image/png"]').setInputFiles({ name: 'cp18-model-photo.png', mimeType: 'image/png', buffer: PNG.sync.write(picture) });
  await expect.poll(async () => (await agenticStatus(page)).structure.layerCount).toBe(1);
  const imported = await agenticStatus(page);
  await agentRunShortcut(page).click();
  const host = page.locator('[data-creative-partner-host="true"]');
  const composer = host.locator('[data-ask-composer="true"]');
  await expect(composer).toBeVisible();
  // Opening Ask refits an untouched viewport; capture review invariants after that layout settles.
  await waitForCanvasToFit(page);
  const original = await agenticStatus(page);
  expect(original).toEqual({ ...imported, viewport: original.viewport });
  await host.getByText(ASK_COPY.moreOptions, { exact: true }).click();
  const involvement = host.getByRole('combobox', { name: ASK_COPY.involvement, exact: true });
  await expect(involvement).toBeVisible();
  await involvement.selectOption('finish-draft');
  // ASK6: the model controls sit in the same More Options disclosure, which is already open.
  await storeProviderKey(host, 'openai-browser', SYNTHETIC_PROVIDER_KEY);
  await host.getByRole('button', { name: CREATIVE_PARTNER_HOST_COPY.model, exact: true }).click();
  await composer.fill('Make it warmer');
  await host.locator('form button[type="submit"]').click();
  const review = host.getByRole('region', { name: CREATIVE_PARTNER_SHARING_COPY.title, exact: true });
  const send = review.getByRole('button', { name: CREATIVE_PARTNER_SHARING_COPY.send, exact: true });
  await expect(send).toBeEnabled();
  await expect(review.getByLabel(CREATIVE_PARTNER_SHARING_COPY.text, { exact: true })).toContainText('Make it warmer');
  await expect(review.locator('img')).toHaveCount(1);
  expect(await review.locator('img').getAttribute('src')).toMatch(/^data:image\/png;base64,/u);
  expect(prompts).toEqual([]);
  expect(await agenticStatus(page)).toEqual(original);
  await composer.fill('Retain this unsent correction through Cancel');
  await review.getByRole('button', { name: CREATIVE_PARTNER_SHARING_COPY.cancel, exact: true }).click();
  await expect(review).toHaveCount(0);
  await expect(composer).toHaveValue('Retain this unsent correction through Cancel');
  expect(prompts).toEqual([]);
  expect(await agenticStatus(page)).toEqual(original);
  // Cancelling a sharing review unwinds the suspended stage, so the truthful state is Stopped
  // and its supported route back into work is the explicit Continue of CP1 §7 — not a silently
  // still-live composer. The retained request, not a fresh one, is what gets reviewed again.
  await host.getByRole('button', { name: ASK_COPY.resume, exact: true }).click();
  await expect(send).toBeEnabled();
  await expect(review.getByLabel(CREATIVE_PARTNER_SHARING_COPY.text, { exact: true })).toContainText('Make it warmer');
  expect(prompts).toEqual([]);
  expect(await agenticStatus(page)).toEqual(original);
  await composer.fill('These newer words stay unsent');
  await send.click();
  // Gate on the wire settling before reading the decision surface, so a missing review reports
  // as the absent request it is rather than as a mystery disabled Keep.
  await expect.poll(() => prompts.map(prompt => prompt.purpose).join(','),
    { message: 'The bounded model loop did not complete on the wire.', timeout: 30_000 }).toBe('proposal,review,revision,review');
  const keep = host.getByRole('button', { name: ASK_COPY.keep, exact: true });
  await expect(keep).toBeEnabled();
  expect(prompts.map(prompt => prompt.purpose)).toEqual(['proposal', 'review', 'revision', 'review']);
  expect(new Set(prompts.map(prompt => prompt.requestId)).size).toBe(4);
  expect(prompts.every(prompt => prompt.text === 'Make it warmer')).toBe(true);
  expect(await agenticStatus(page)).toEqual(original);
  await expect(composer).toHaveValue('These newer words stay unsent');
  await keep.click();
  await expect.poll(async () => (await agenticStatus(page)).history.undoCount).toBe(original.history.undoCount + 1);
  await host.getByRole('heading', { name: ASK_COPY.title, exact: true }).click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await agenticStatus(page)).history.undoCount).toBe(original.history.undoCount);
  expect(prompts).toHaveLength(4);
  const evidencePath = testInfo.outputPath('cp18-real-wire-mocked-replies.json');
  await writeFile(evidencePath, JSON.stringify({ original, prompts, wires }, null, 2));
  await testInfo.attach('cp18-real-wire-mocked-replies', { path: evidencePath, contentType: 'application/json' });
});

/**
 * CP0 §7 and CP2 §5, R49/R50. A correction is new selected material: the agreement covered the
 * words the person reviewed, so different words need a revised review before anything is prepared.
 * That review renews nothing — the spent counters and the original expiry carry through it — and
 * the request it authorizes carries the correction's own wording rather than the first request's.
 * Cancel leaves the checked draft and the counters exactly where they were.
 */
test('CP18 agentic Ask: a correction needs revised coverage and spends the same allowance', async ({ page }, testInfo) => {
  const prompts: CpProviderPrompt[] = [];
  await page.route(`${GEMINI_ORIGIN}/**`, route => route.abort('blockedbyclient'));
  await page.route(`${OPENAI_ORIGIN}/**`, async route => {
    const request = route.request();
    expect(request.headers().authorization).toBe(`Bearer ${SYNTHETIC_PROVIDER_KEY}`);
    const wire = request.postDataJSON() as { input: Array<{ content: Array<{ type: string; text?: string }> }> };
    const envelope = 'Edit instruction:\n';
    const promptPart = wire.input[0]!.content.find(part => part.type === 'input_text' && part.text?.startsWith(`${envelope}{`));
    const prompt = JSON.parse(promptPart!.text!.slice(envelope.length)) as CpProviderPrompt;
    prompts.push(prompt);
    const review = prompt.purpose === 'review';
    const reply = review ? { version: 'creative-partner-semantic-review-v1', requestId: prompt.requestId,
      judgments: prompt.clauses.map(clause => ({ clauseId: clause.clauseId, verdict: 'supports',
        inspectedPartIds: prompt.imageParts.map(part => part.partId),
        observation: 'The treatment matches the requested direction.' })) }
      : { version: 'creative-partner-proposal-v1', requestId: prompt.requestId,
        candidates: [{ operations: [{ kind: 'temperature', temperaturePermille: prompt.text === 'Make it warmer' ? 180 : 100, tintPermille: 0 }] }] };
    // A fifth request would mean the correction minted allowance; keep it as a failure.
    expect(prompts.length).toBeLessThanOrEqual(4);
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: `cp49-response-${prompts.length}`,
      status: 'completed', output: [{ type: 'function_call', call_id: `cp49-call-${prompts.length}`,
        name: review ? CREATIVE_PARTNER_REVIEW_TOOL_V1 : CREATIVE_PARTNER_PROPOSAL_TOOL_V1, arguments: JSON.stringify(reply) }] }) });
  });
  await openAgenticEditor(page);
  const picture = new PNG({ width: 384, height: 240 });
  for (let i = 0; i < picture.data.length; i += 4) {
    const pixel = i / 4;
    picture.data[i] = 60 + pixel % 120;
    picture.data[i + 1] = 70 + Math.floor(pixel / 384) % 90;
    picture.data[i + 2] = 95 + pixel % 60;
    picture.data[i + 3] = 255;
  }
  await page.locator('input[type="file"][accept^=".gimpshoproj"][accept*="image/png"]').setInputFiles({ name: 'cp49-correction-photo.png', mimeType: 'image/png', buffer: PNG.sync.write(picture) });
  await expect.poll(async () => (await agenticStatus(page)).structure.layerCount).toBe(1);
  const imported = await agenticStatus(page);
  await agentRunShortcut(page).click();
  const host = page.locator('[data-creative-partner-host="true"]');
  const composer = host.locator('[data-ask-composer="true"]');
  await expect(composer).toBeVisible();
  await waitForCanvasToFit(page);
  const original = await agenticStatus(page);
  expect(original).toEqual({ ...imported, viewport: original.viewport });
  // ASK6: Advanced Details folded into Ask's one More Options disclosure, below the box.
  await host.getByText(ASK_COPY.moreOptions, { exact: true }).click();
  await storeProviderKey(host, 'openai-browser', SYNTHETIC_PROVIDER_KEY);
  await host.getByRole('button', { name: CREATIVE_PARTNER_HOST_COPY.model, exact: true }).click();

  const review = host.getByRole('region', { name: CREATIVE_PARTNER_SHARING_COPY.title, exact: true });
  const send = review.getByRole('button', { name: CREATIVE_PARTNER_SHARING_COPY.send, exact: true });
  const selectedText = () => review.getByLabel(CREATIVE_PARTNER_SHARING_COPY.text, { exact: true });
  const submit = async (text: string) => {
    await composer.fill(text);
    await host.locator('form button[type="submit"]').click();
  };

  // First request: the ordinary reviewed agreement, one bounded proposal and its review.
  await submit('Make it warmer');
  await expect(send).toBeEnabled();
  await expect(selectedText()).toContainText('Make it warmer');
  await expect(review.getByText(CREATIVE_PARTNER_SHARING_COPY.remaining(6, 3), { exact: true })).toBeVisible();
  await send.click();
  await expect.poll(() => prompts.map(prompt => prompt.purpose).join(','),
    { message: 'The first model turn did not settle on the wire.', timeout: 30_000 }).toBe('proposal,review');
  await expect(host.getByRole('button', { name: ASK_COPY.keep, exact: true })).toBeEnabled();
  expect(await agenticStatus(page)).toEqual(original);

  // The correction. Its words were never in the reviewed agreement, so it may not be dispatched on
  // the strength of the first review — and it may not dead-end either. A revised review appears,
  // naming the new words and what is left of the same allowance, and renewing nothing.
  await submit('Make it a little less warm');
  await expect(send).toBeEnabled();
  await expect(selectedText()).toContainText('Make it a little less warm');
  await expect(selectedText()).not.toContainText('Make it warmer');
  await expect(review.getByText(CREATIVE_PARTNER_SHARING_COPY.retainedLimits, { exact: true })).toBeVisible();
  await expect(review.getByText(CREATIVE_PARTNER_SHARING_COPY.remaining(4, 2), { exact: true })).toBeVisible();
  expect(prompts.map(prompt => prompt.purpose)).toEqual(['proposal', 'review']);

  await send.click();
  await expect.poll(() => prompts.map(prompt => prompt.purpose).join(','),
    { message: 'The revised agreement never dispatched the correction.', timeout: 30_000 }).toBe('proposal,review,proposal,review');
  // R50: the correction's own words are what left the device, and the first request's words are not
  // re-sent as this instruction. Each request is distinct; four requests, one allowance.
  expect(prompts.map(prompt => prompt.text)).toEqual([
    'Make it warmer', 'Make it warmer', 'Make it a little less warm', 'Make it a little less warm',
  ]);
  expect(prompts.every(prompt => prompt.clauses.length === 1)).toBe(true);
  expect(prompts.slice(2).every(prompt => prompt.clauses[0]!.text === 'Make it a little less warm')).toBe(true);
  expect(new Set(prompts.map(prompt => prompt.requestId)).size).toBe(4);
  // Approving revised coverage published nothing by itself: the photo is still the person's.
  expect(await agenticStatus(page)).toEqual(original);
  // R67: that second review is correlated against the words this submission actually sent, so the
  // model's verdict settles the correction's own clause. Discarding it left the clause unjudged and
  // the draft partial, from a review the person had already paid a request for.
  await host.getByText(ASK_COPY.interpretation, { exact: true }).click();
  const settled = host.getByText(`${ASK_SUPPORT_COPY.executable} · ${ASK_ASSESSMENT_COPY['visually-supported']}`, { exact: true });
  await expect(settled).toHaveCount(1);
  await expect(settled).toBeVisible();
  await expect(host.getByText(ASK_ASSESSMENT_COPY['needs-human-judgment'], { exact: false })).toHaveCount(0);

  // R69. A third correction. Two requests are left of the original six — the ledger carried straight
  // through two reviews — and CP0 §7 holds exactly two back for checking and revising the current
  // draft. That remainder cannot fund another proposal, so the person is told the allowance is spent
  // instead of being offered a sharing review that would refuse the request it had just authorized.
  // Nothing is dispatched, nothing is refunded, and the photo and the kept words are left alone.
  await submit('Make it warmer again');
  await expect(host.getByText(ASK_REFUSAL_COPY['allowance-exhausted'], { exact: true }).first()).toBeVisible();
  await expect(review).toHaveCount(0);
  expect(prompts).toHaveLength(4);
  expect(await agenticStatus(page)).toEqual(original);
  await expect(host.getByText('Make it a little less warm', { exact: true }).first()).toBeVisible();
  // Asking again neither refunds nor resets it: the same refusal, the same four requests.
  await submit('Make it warmer again');
  await expect(review).toHaveCount(0);
  await expect(host.getByText(ASK_REFUSAL_COPY['allowance-exhausted'], { exact: true }).first()).toBeVisible();
  expect(prompts).toHaveLength(4);
  expect(await agenticStatus(page)).toEqual(original);
  const evidencePath = testInfo.outputPath('cp49-revised-coverage-wire.json');
  await writeFile(evidencePath, JSON.stringify({ original, prompts }, null, 2));
  await testInfo.attach('cp49-revised-coverage-wire', { path: evidencePath, contentType: 'application/json' });
});

/* ========================================================================== *
 * R57 — the CP3 §12 rows that had NO agentic-artifact case at all
 *
 * The route × artifact matrix recorded six rows with a "—" in the agentic
 * column: Search Commands, Creative Studio, AI/Batch Treatment, Project
 * Mission, Standing Brief and the Jobs launcher/inbox. CP3 §12 requires a
 * concrete public-UI journey on EVERY affected artifact, and ADR 0046 makes
 * this the artifact where a provider origin is actually reachable — so each
 * case below drives the legacy Hub/editor route and additionally proves that
 * route never reaches `api.openai.com` or `generativelanguage.googleapis.com`.
 *
 * Every provider request is intercepted and recorded rather than allowed, so a
 * regression here is recorded as a refused dispatch, never as real egress.
 *
 * Like the rest of this file the helpers are LOCAL: this config serves a built
 * directory, so no `/src/**` import may ever be evaluated by the page.
 * ========================================================================== */

interface AgenticLibraryProject {
  id: string;
  name: string;
  documents: { id: string; title: string }[];
}

interface AgenticLibraryWindow {
  gimpshopAutomation?: {
    createProject: (name: string) => Promise<AgenticLibraryProject>;
    listProjects: () => Promise<AgenticLibraryProject[]>;
  };
}

/**
 * Blocks and records every request to the two ADR 0046 provider origins.
 * Registered before `page.goto` by each caller — a controller pulls on mount,
 * and a later route would miss an early dispatch.
 */
async function recordAndBlockProviderTraffic(page: Page): Promise<{ dispatched: () => readonly string[] }> {
  const dispatched: string[] = [];
  for (const origin of [OPENAI_ORIGIN, GEMINI_ORIGIN]) {
    await page.route(`${origin}/**`, async (route: Route) => {
      dispatched.push(route.request().url());
      await route.abort();
    });
  }
  return { dispatched: () => dispatched };
}

async function createAgenticProject(page: Page, name: string): Promise<AgenticLibraryProject> {
  return page.evaluate((projectName) => {
    const api = (window as AgenticLibraryWindow).gimpshopAutomation;
    if (!api) throw new Error('The GIMPshop automation bridge is not ready.');
    return api.createProject(projectName);
  }, name);
}

async function dropAgenticPngs(page: Page, target: Locator, names: readonly string[], edge = 16): Promise<void> {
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

async function openAgenticProjectDetail(page: Page, projectId: string): Promise<Locator> {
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

async function openAgenticAutomateProject(page: Page, detail: Locator): Promise<Locator> {
  const trigger = detail.locator('[data-project-automation-open="true"]');
  await expect(trigger).toBeVisible();
  await trigger.click();
  const planner = page.getByRole('dialog', { name: 'Automate Project' });
  await expect(planner).toBeVisible();
  return planner;
}

function agenticSearchLauncher(page: Page): Locator {
  return page
    .getByRole('button', { name: new RegExp('^Open ' + ASK_ENTRY_COPY.searchTitle + ',') })
    .filter({ visible: true });
}

function agenticSearchDialog(page: Page): Locator {
  return page.getByRole('dialog', { exact: true, name: ASK_ENTRY_COPY.searchTitle });
}

test('CP3 §12 Search Commands in the agentic artifact: honest labels, real execution, and an Ask handoff that contacts no provider', async ({
  page,
}) => {
  const errors = collectBrowserErrors(page);
  const provider = await recordAndBlockProviderTraffic(page);
  await prepareProLayeredDocument(page);
  const before = await agenticStatus(page);

  const launcher = agenticSearchLauncher(page);
  await expect(launcher).toHaveCount(1);
  await launcher.click();
  const dialog = agenticSearchDialog(page);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('combobox')).toHaveAttribute('placeholder', ASK_ENTRY_COPY.searchPlaceholder);

  // Honest label: a command this document cannot run says why and does nothing.
  // Rows are activated by Enter, not by clicking: a real pointer click on a
  // palette result is reported "not stable" until the test times out (red item
  // R57-1, undiagnosed). The keyboard path reaches the same `runCommand`.
  await dialog.getByRole('combobox').fill('duplicate selected layers');
  const blocked = dialog.getByRole('option').filter({ hasText: 'Duplicate Selected Layers' }).first();
  await expect(blocked).toHaveAttribute('aria-disabled', 'true');
  await expect(blocked).toHaveAttribute('data-active', 'true');
  await dialog.getByRole('combobox').press('Enter');
  await expect(dialog).toBeVisible();
  expect(await agenticStatus(page)).toEqual(before);

  // Execution, then the ordinary reversible native undo.
  await dialog.getByRole('combobox').fill('stamp visible');
  const stamp = dialog.getByRole('option').filter({ hasText: 'Stamp Visible' }).first();
  await expect(stamp).toHaveAttribute('data-active', 'true');
  await dialog.getByRole('combobox').press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect
    .poll(async () => (await agenticStatus(page)).structure.layerCount)
    .toBe(before.structure.layerCount + 1);
  await page.keyboard.press('Control+z');
  await expect
    .poll(async () => (await agenticStatus(page)).structure.layerCount)
    .toBe(before.structure.layerCount);

  // The explicit Ask handoff drafts words; with no key stored and no arming
  // gesture it cannot reach a provider, and nothing is sent.
  const goal = 'make the whole photo warmer';
  await agenticSearchLauncher(page).click();
  await agenticSearchDialog(page).getByRole('combobox').fill(goal);
  const offer = agenticSearchDialog(page).locator('[data-command-palette-agent-offer="true"]');
  await expect(offer).toBeVisible();
  await expect(offer).toContainText(ASK_ENTRY_COPY.offer);
  await expect(offer).toContainText(ASK_ENTRY_COPY.draftOnly);
  await agenticSearchDialog(page).getByRole('combobox').press('Control+End');
  await expect(offer).toHaveAttribute('data-active', 'true');
  await agenticSearchDialog(page).getByRole('combobox').press('Enter');
  const composer = page.locator('[data-creative-partner-host="true"] [data-ask-composer="true"]');
  await expect(composer).toBeVisible();
  await expect(composer).toHaveValue(goal);
  expect(provider.dispatched(), 'drafting words in Ask must contact no provider').toEqual([]);
  errors.assertClean();
});

test('CP3 §12 Creative Studio in the agentic artifact: three local previews, then a cancel that leaves the document and the wire alone', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const errors = collectBrowserErrors(page);
  const provider = await recordAndBlockProviderTraffic(page);
  await prepareProLayeredDocument(page);
  const before = await agenticStatus(page);

  const openStudio = async (): Promise<Locator> => {
    await page.getByRole('button', { exact: true, name: 'Window' }).click();
    await page.getByRole('menuitem', { exact: true, name: 'Creative Studio…' }).click();
    const studio = page.getByRole('region', { name: 'Creative Studio' });
    await expect(studio).toBeVisible();
    return studio;
  };

  const studio = await openStudio();
  await expect(page.getByRole('heading', { name: 'Brief' })).toBeFocused();
  await page.getByPlaceholder('Describe the audience, feeling, and non-negotiables').fill('A precise local campaign with clear hierarchy');
  await page.getByPlaceholder('Who should this reach?').fill('Returning customers');
  await page.getByPlaceholder('What should be created?').fill('Launch poster');
  await page.getByPlaceholder('Exact supporting copy for the design').fill('Now shipping');
  await studio.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'References' })).toBeFocused();
  await studio.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Directions' })).toBeFocused();

  await studio.getByRole('button', { name: 'Generate Three Local Previews' }).click();
  const previews = studio.getByRole('img', { name: /^Local candidate preview:/ });
  await expect(previews).toHaveCount(3, { timeout: 120_000 });
  // Rendering and verification stay on this device even in the artifact whose
  // CSP names two provider origins.
  expect(provider.dispatched(), 'Creative Studio must render locally').toEqual([]);

  await studio.getByRole('radio', { name: /^Editorial Signal/ }).click();
  await studio.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Review & Approve' })).toBeFocused();
  const approve = studio.getByRole('button', { name: 'Approve Exact Direction' });
  await expect(approve).toBeDisabled();
  await studio.getByRole('button', { name: 'Show Verification Details' }).click();
  await expect(studio.getByRole('region', { name: 'Verification Details' })).toBeVisible();
  await expect(approve).toBeEnabled();
  await approve.click();
  await expect(studio.getByRole('button', { name: 'Exact Direction Approved' })).toBeVisible();
  expect(await agenticStatus(page)).toEqual(before);

  await studio.getByRole('button', { name: 'Close Creative Studio' }).filter({ visible: true }).click();
  const exitDialog = page.getByRole('dialog', { name: studioExitCopy.title });
  await expect(exitDialog).toBeVisible();
  await exitDialog.getByRole('button', {
    name: studioExitCopy.discardApproval,
    exact: true,
  }).click();
  await expect(studio).toBeHidden();
  expect(await agenticStatus(page)).toEqual(before);
  await expect(page.getByRole('tab', { name: /Creative Studio Composition/ })).toHaveCount(0);

  // Reopening returns to the stage it was left on with the written brief
  // intact, and with the exact approval retired rather than carried over.
  const reopened = await openStudio();
  await expect(reopened.getByRole('heading', { level: 1, name: 'Review & Approve' })).toBeVisible();
  await expect(reopened.getByRole('button', { name: 'Exact Direction Approved' })).toHaveCount(0);
  await reopened.getByRole('button', { exact: true, name: 'Brief' }).filter({ visible: true }).click();
  await expect(reopened.getByPlaceholder('Who should this reach?')).toHaveValue('Returning customers');
  expect(provider.dispatched()).toEqual([]);
  errors.assertClean();
});

test('CP3 §12 AI & Batch Treatment in the agentic artifact: import-only planning, and a queued Batch Treatment that reaches Jobs without provider traffic', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const errors = collectBrowserErrors(page);
  const provider = await recordAndBlockProviderTraffic(page);
  await openAgenticEditor(page);
  const project = await createAgenticProject(page, 'Agentic Batch Treatment');
  const detail = await openAgenticProjectDetail(page, project.id);
  await dropAgenticPngs(page, detail, ['target-one.png', 'target-two.png']);
  await expect(detail.locator('[data-project-doc-tile]')).toHaveCount(2);

  const planner = await openAgenticAutomateProject(page, detail);
  // The agentic artifact is still a BUILT artifact: its AI Treatment planning
  // half is import-only, exactly as the standalone build's is. ADR 0046 widens
  // Ask's transports, not the Hub's planning surface.
  await expect(planner.getByRole('heading', { name: 'Run an Imported Treatment Plan' })).toBeVisible();
  await expect(planner.getByRole('button', { name: /Check Connection/ })).toHaveCount(0);

  const planImport = planner.locator('input[type="file"][accept*="json"]').first();
  await planImport.setInputFiles({
    buffer: Buffer.from('not a plan'),
    mimeType: 'application/json',
    name: 'invalid-agentic-plan.json',
  });
  const recovery = planner.getByRole('alert').filter({ hasText: 'Plan Import Needs Your Review' });
  await expect(recovery).toBeVisible();
  await recovery.getByRole('button', { name: 'Choose Another Plan' }).click();
  await expect(planImport).toBeFocused();

  await planner.getByRole('button', { name: 'Use a Recipe Instead' }).click();
  await expect(planner.locator('#project-automation-recipe')).toHaveValue('social-pack-starter');
  const queue = planner.getByRole('button', { name: 'Queue Automation' });
  await expect(queue).toBeEnabled();
  await queue.click();
  await expect(planner.getByRole('heading', { name: 'Batch Treatment Submitted' })).toBeVisible({ timeout: 60_000 });
  await expect(planner).toContainText('Job ID');

  await planner.getByRole('button', { name: 'View Jobs' }).click();
  const jobs = page.getByRole('dialog', { name: 'Automation Jobs' });
  await expect(jobs).toBeVisible();
  const job = jobs.getByRole('article').filter({ hasText: 'Social Pack Starter' });
  await expect(job).toBeVisible({ timeout: 60_000 });
  await expect(job).toContainText('Project: Agentic Batch Treatment');
  await expect(job).toContainText(/Queued|Running|Succeeded|Failed|Cancelled|Interrupted|Paused/);
  // Escape dismisses the inbox and hands the planner back. The header Close
  // control is present, but clicking it while the planner is mounted behind
  // the inbox did not dismiss it (red item R57-2).
  await expect(jobs.getByRole('button', { name: 'Close automation jobs' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(jobs).toHaveCount(0);
  await expect(planner.getByRole('heading', { name: 'Batch Treatment Submitted' })).toBeVisible();

  expect(provider.dispatched(), 'a local Batch Treatment must contact no provider').toEqual([]);
  errors.assertClean();
});

test('CP3 §12 Full Project Request in the agentic artifact: review only, with no plan creation and no provider consent control', async ({
  page,
}) => {
  const errors = collectBrowserErrors(page);
  const provider = await recordAndBlockProviderTraffic(page);
  await openAgenticEditor(page);
  const project = await createAgenticProject(page, 'Agentic Project Mission');
  const detail = await openAgenticProjectDetail(page, project.id);
  await dropAgenticPngs(page, detail, ['mission-one.png']);
  await expect(detail.locator('[data-project-doc-tile]')).toHaveCount(1);

  const planner = await openAgenticAutomateProject(page, detail);
  await planner.getByRole('button', { name: 'Full Project Request' }).click();
  const review = planner.locator('[data-full-project-request="true"]');
  await expect(review.getByRole('heading', { name: 'Review an Existing Project Intent Plan' })).toBeVisible();
  await expect(review.getByRole('button', { name: 'Create Planning-Only Plan' })).toHaveCount(0);
  await expect(review.getByRole('button', { name: /^(?:Run|Approve|Queue)/ })).toHaveCount(0);
  // The BYO-key artifact exposes no planning consent here: this surface has no
  // provider route to consent to.
  await expect(review.getByRole('checkbox')).toHaveCount(0);

  const planImport = review.locator('input[type="file"][accept*="json"]').first();
  await planImport.setInputFiles({
    buffer: Buffer.from('{"not":"a project intent plan"}'),
    mimeType: 'application/json',
    name: 'invalid-agentic-intent.json',
  });
  const failure = review.getByRole('alert');
  await expect(failure).toBeVisible();
  await expect(failure).toBeFocused();

  await review.getByRole('button', { exact: true, name: 'Back' }).click();
  await expect(planner.getByRole('heading', { name: 'Run an Imported Treatment Plan' })).toBeVisible();
  await planner.getByRole('button', { name: 'Close project automation' }).click();
  await expect(planner).toHaveCount(0);
  await expect(page.locator(`[data-project-detail="${project.id}"]`)).toBeVisible();

  expect(provider.dispatched()).toEqual([]);
  errors.assertClean();
});

test('CP3 §12 Jobs launcher in the agentic artifact: an honest empty inbox, a keyboard-safe close, and a return path', async ({
  page,
}) => {
  const errors = collectBrowserErrors(page);
  const provider = await recordAndBlockProviderTraffic(page);
  await openAgenticEditor(page);

  const launcher = page.locator('[data-automation-jobs-launcher="true"]');
  await expect(launcher).toBeVisible({ timeout: 30_000 });
  await expect(launcher).toHaveAccessibleName('Open automation jobs');
  await launcher.focus();
  await page.keyboard.press('Space');
  const jobs = page.getByRole('dialog', { name: 'Automation Jobs' });
  await expect(jobs).toBeVisible();
  await expect(jobs.locator('#automation-jobs-empty-heading')).toBeVisible();
  await expect(jobs.getByRole('article')).toHaveCount(0);

  await page.keyboard.press('Escape');
  await expect(jobs).toHaveCount(0);
  await expect(launcher).toBeFocused();

  await launcher.click();
  await expect(jobs).toBeVisible();
  await jobs.getByRole('button', { exact: true, name: 'Open Projects' }).click();
  await expect(jobs).toHaveCount(0);
  await expect(page.locator('[data-hub-section="projects"]')).toBeVisible();

  expect(provider.dispatched()).toEqual([]);
  errors.assertClean();
});

/* ========================================================================== *
 * R68/R78 — Stop and Cancel keep the settled draft (CP0 §5, CP1 §7)
 *
 * Stop aborts cancellable work and revokes the live execution handles; it is
 * not Undo and it is not Dismiss. The checked draft the person is looking at is
 * the last settled view, and CP0 §7 lets explicit Continue revalidate the same
 * agreement and go on correcting exactly that draft. Cancelling a sharing
 * review takes the same path — the Ask host cancels the review and stops the
 * assignment in one gesture — so it has to keep the same promise.
 *
 * Both cases drive the real wire with mocked replies through real UI input, and
 * both check the photograph itself never changed: nothing here publishes.
 * -------------------------------------------------------------------------- */

/** The shared setup for the two continuity journeys: real key, real route, one photo, one review. */
async function cpContinuityFixture(page: Page, name: string) {
  const prompts: CpProviderPrompt[] = [];
  await page.route(`${GEMINI_ORIGIN}/**`, route => route.abort('blockedbyclient'));
  await page.route(`${OPENAI_ORIGIN}/**`, async route => {
    const request = route.request();
    expect(request.headers().authorization).toBe(`Bearer ${SYNTHETIC_PROVIDER_KEY}`);
    const wire = request.postDataJSON() as { input: Array<{ content: Array<{ type: string; text?: string }> }> };
    const envelope = 'Edit instruction:\n';
    const promptPart = wire.input[0]!.content.find(part => part.type === 'input_text' && part.text?.startsWith(`${envelope}{`));
    const prompt = JSON.parse(promptPart!.text!.slice(envelope.length)) as CpProviderPrompt;
    prompts.push(prompt);
    const review = prompt.purpose === 'review';
    const reply = review ? { version: 'creative-partner-semantic-review-v1', requestId: prompt.requestId,
      judgments: prompt.clauses.map(clause => ({ clauseId: clause.clauseId, verdict: 'supports',
        inspectedPartIds: prompt.imageParts.map(part => part.partId),
        observation: 'The treatment matches the requested direction.' })) }
      : { version: 'creative-partner-proposal-v1', requestId: prompt.requestId,
        candidates: [{ operations: [{ kind: 'temperature', temperaturePermille: prompt.text === 'Make it warmer' ? 180 : 100, tintPermille: 0 }] }] };
    // A fifth request would mean Stop, Cancel or Continue minted allowance; keep it as a failure.
    expect(prompts.length).toBeLessThanOrEqual(4);
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: `cp-continuity-${prompts.length}`,
      status: 'completed', output: [{ type: 'function_call', call_id: `cp-continuity-call-${prompts.length}`,
        name: review ? CREATIVE_PARTNER_REVIEW_TOOL_V1 : CREATIVE_PARTNER_PROPOSAL_TOOL_V1, arguments: JSON.stringify(reply) }] }) });
  });
  await openAgenticEditor(page);
  const picture = new PNG({ width: 384, height: 240 });
  for (let i = 0; i < picture.data.length; i += 4) {
    const pixel = i / 4;
    picture.data[i] = 55 + pixel % 130;
    picture.data[i + 1] = 65 + Math.floor(pixel / 384) % 95;
    picture.data[i + 2] = 90 + pixel % 70;
    picture.data[i + 3] = 255;
  }
  await page.locator('input[type="file"][accept^=".gimpshoproj"][accept*="image/png"]').setInputFiles({ name: `${name}.png`, mimeType: 'image/png', buffer: PNG.sync.write(picture) });
  await expect.poll(async () => (await agenticStatus(page)).structure.layerCount).toBe(1);
  const imported = await agenticStatus(page);
  await agentRunShortcut(page).click();
  const host = page.locator('[data-creative-partner-host="true"]');
  const composer = host.locator('[data-ask-composer="true"]');
  await expect(composer).toBeVisible();
  // Opening Ask refits an untouched viewport; capture continuity invariants after that layout settles.
  await waitForCanvasToFit(page);
  const original = await agenticStatus(page);
  expect(original).toEqual({ ...imported, viewport: original.viewport });
  // ASK6: Advanced Details folded into Ask's one More Options disclosure, below the box.
  await host.getByText(ASK_COPY.moreOptions, { exact: true }).click();
  await storeProviderKey(host, 'openai-browser', SYNTHETIC_PROVIDER_KEY);
  await host.getByRole('button', { name: CREATIVE_PARTNER_HOST_COPY.model, exact: true }).click();
  const review = host.getByRole('region', { name: CREATIVE_PARTNER_SHARING_COPY.title, exact: true });
  return {
    prompts, original, host, review,
    purposes: () => prompts.map(prompt => prompt.purpose).join(','),
    send: review.getByRole('button', { name: CREATIVE_PARTNER_SHARING_COPY.send, exact: true }),
    cancel: review.getByRole('button', { name: CREATIVE_PARTNER_SHARING_COPY.cancel, exact: true }),
    stop: host.getByRole('button', { name: ASK_COPY.stop, exact: true }).first(),
    resume: host.getByRole('button', { name: ASK_COPY.resume, exact: true }).first(),
    async submit(text: string) {
      await composer.fill(text);
      await host.locator('form button[type="submit"]').click();
    },
  };
}

/**
 * R68. Stop after the draft has settled, then Continue, then a correction. The correction is only
 * possible if the draft survived: its request carries that draft as the `derived` image, and there
 * is nothing else to send. Continue revalidates the same agreement rather than minting one, so the
 * two requests already spent stay spent and the correction needs no second review.
 */
test('CP18 agentic Ask: Stop keeps the settled draft, and Continue corrects that same draft', async ({ page }, testInfo) => {
  const f = await cpContinuityFixture(page, 'cp-stop-continuity-photo');

  await f.submit('Make it warmer');
  await expect(f.send).toBeEnabled();
  await f.send.click();
  await expect.poll(() => f.purposes(), { message: 'The first model turn did not settle on the wire.', timeout: 30_000 }).toBe('proposal,review');
  await expect(f.host.getByRole('button', { name: ASK_COPY.keep, exact: true })).toBeEnabled();
  expect(await agenticStatus(page)).toEqual(f.original);

  // Stop. Cancellable work ends and the live execution handles are revoked, but the checked draft
  // is the last settled view: the assignment reports it stopped and still offers Continue. A settled
  // draft keeps Stop among Ask's options, so open them first.
  await revealAgenticAskOptions(f.host);
  await f.stop.click();
  await expect(f.host.getByText(ASK_REFUSAL_COPY.cancelled, { exact: true }).first()).toBeVisible();
  await expect(f.resume).toBeEnabled();
  expect(f.purposes()).toBe('proposal,review');
  expect(await agenticStatus(page)).toEqual(f.original);

  // Continue, then correct that draft with the same reviewed words. No second review is needed and
  // none is offered: the agreement was revalidated, not replaced.
  await f.resume.click();
  await f.submit('Make it warmer');
  await expect.poll(() => f.purposes(), { message: 'The correction after Stop never dispatched.', timeout: 30_000 }).toBe('proposal,review,proposal,review');
  await expect(f.review).toHaveCount(0);
  // The correction shared the retained draft itself — a derived preview, not the original photo.
  expect(f.prompts[2]!.imageParts.map(part => part.role)).toEqual(['derived']);
  expect(f.prompts[3]!.imageParts.map(part => part.role)).toEqual(['reference', 'derived']);
  expect(new Set(f.prompts.map(prompt => prompt.requestId)).size).toBe(4);
  // Four requests under one allowance, and Stop refunded none of them. Nothing was published.
  expect(await agenticStatus(page)).toEqual(f.original);
  const evidencePath = testInfo.outputPath('cp-stop-continue-correction.json');
  await writeFile(evidencePath, JSON.stringify({ original: f.original, prompts: f.prompts }, null, 2));
  await testInfo.attach('cp-stop-continue-correction', { path: evidencePath, contentType: 'application/json' });
});

/**
 * R78. Cancel on a revised sharing review, then Continue, then Send. Cancel stops the assignment,
 * so it took the same teardown path as Stop and destroyed the very draft the review was about;
 * Send then dispatched nothing and settled `stale-frame`. The review is re-raised on Continue and
 * its Send dispatches exactly one request, carrying the correction's own wording.
 */
test('CP18 agentic Ask: a cancelled revised review is re-raised by Continue and sends exactly once', async ({ page }, testInfo) => {
  const f = await cpContinuityFixture(page, 'cp-cancel-continuity-photo');

  await f.submit('Make it warmer');
  await expect(f.send).toBeEnabled();
  await f.send.click();
  await expect.poll(() => f.purposes(), { message: 'The first model turn did not settle on the wire.', timeout: 30_000 }).toBe('proposal,review');
  await expect(f.host.getByRole('button', { name: ASK_COPY.keep, exact: true })).toBeEnabled();

  // New words are new selected material, so a revised review is raised before anything is prepared.
  await f.submit('Make it a little less warm');
  await expect(f.send).toBeEnabled();
  await expect(f.review.getByLabel(CREATIVE_PARTNER_SHARING_COPY.text, { exact: true })).toContainText('Make it a little less warm');
  await expect(f.review.getByText(CREATIVE_PARTNER_SHARING_COPY.remaining(4, 2), { exact: true })).toBeVisible();

  // Cancel sends nothing and keeps the draft it was asking about.
  await f.cancel.click();
  await expect(f.review).toHaveCount(0);
  await expect(f.resume).toBeEnabled();
  expect(f.purposes()).toBe('proposal,review');
  expect(await agenticStatus(page)).toEqual(f.original);

  // Continue re-raises exactly that review, still naming the same remaining allowance.
  await f.resume.click();
  await expect(f.send).toBeEnabled();
  await expect(f.review.getByLabel(CREATIVE_PARTNER_SHARING_COPY.text, { exact: true })).toContainText('Make it a little less warm');
  await expect(f.review.getByText(CREATIVE_PARTNER_SHARING_COPY.retainedLimits, { exact: true })).toBeVisible();
  await expect(f.review.getByText(CREATIVE_PARTNER_SHARING_COPY.remaining(4, 2), { exact: true })).toBeVisible();
  expect(f.purposes()).toBe('proposal,review');

  // And its Send dispatches the correction once, from the draft that survived the cancellation.
  await f.send.click();
  await expect.poll(() => f.purposes(), { message: 'The re-raised review never dispatched the correction.', timeout: 30_000 }).toBe('proposal,review,proposal,review');
  expect(f.prompts.map(prompt => prompt.text)).toEqual([
    'Make it warmer', 'Make it warmer', 'Make it a little less warm', 'Make it a little less warm',
  ]);
  expect(f.prompts[2]!.imageParts.map(part => part.role)).toEqual(['derived']);
  expect(new Set(f.prompts.map(prompt => prompt.requestId)).size).toBe(4);
  expect(await agenticStatus(page)).toEqual(f.original);
  const evidencePath = testInfo.outputPath('cp-cancel-continue-send.json');
  await writeFile(evidencePath, JSON.stringify({ original: f.original, prompts: f.prompts }, null, 2));
  await testInfo.attach('cp-cancel-continue-send', { path: evidencePath, contentType: 'application/json' });
});

/* ========================================================================== *
 * R75 — Standing Brief and a real job's pause/resume/stop/return, on the
 * ADR 0046 agentic artifact
 *
 * R57's six cases left two CP3 §12 rows still unproven on this artifact: the
 * Standing Brief row, which had no case on ANY artifact until the dev suite
 * got one, and the control half of the Jobs row — pause, resume, stop, and
 * returning to the workspace with the job's state truthfully shown — which
 * dev proves only on SEEDED records injected through `/src/**`.
 *
 * This is the artifact where a provider origin is actually reachable, so each
 * case additionally proves the journey never reaches `api.openai.com` or
 * `generativelanguage.googleapis.com`: a standing brief is copied into a goal
 * composer and a Batch Treatment runs locally, and neither is a provider
 * conversation. Every provider request is intercepted and recorded rather than
 * allowed, so a regression is a refused dispatch, never real egress.
 *
 * The one source import this section adds is the product's own goal-block
 * compiler, evaluated in the Playwright RUNNER so the expected brief block is
 * compiled rather than re-typed. No `/src/**` module is evaluated by the page.
 * ========================================================================== */

const AGENTIC_BRIEF_PROJECT = 'Agentic Standing Brief';
const AGENTIC_BRIEF_OBJECTIVE = 'Warm evening light across the whole set';
const AGENTIC_BRIEF_KEEP = ['Skin tones stay natural', 'Sky detail stays visible'];
const AGENTIC_BRIEF_CONSTRAINTS = ['Highlights stay recoverable'];
const AGENTIC_BRIEF_SUCCESS = ['Every photo reads as one evening set'];

type AgenticBriefField = 'objective' | 'keep' | 'avoid' | 'successChecks';

function agenticBriefGoalBlock(): string {
  const inspection = inspectLibraryProjectBriefGoalBlockV1(
    AGENTIC_BRIEF_PROJECT,
    {
      avoid: AGENTIC_BRIEF_CONSTRAINTS,
      keep: AGENTIC_BRIEF_KEEP,
      objective: AGENTIC_BRIEF_OBJECTIVE,
      successChecks: AGENTIC_BRIEF_SUCCESS,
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
 * Opens Ask's header and advanced options where they are closed: a settled draft keeps Stop
 * there. A local copy of `revealAskOptions` in `tests/e2e/helpers.ts`, for the reason the module header gives.
 */
async function revealAgenticAskOptions(host: Locator): Promise<void> {
  for (const selector of ['details[data-ask-header-options="true"]', 'details[data-ask-advanced="true"]']) {
    const details = host.locator(selector);
    // `:scope >`: the agentic artifact nests the Provider keys disclosure inside these options.
    if (await details.count() === 1 && await details.getAttribute('open') === null) await details.locator(':scope > summary').click();
  }
}

/**
 * A reload can land on the recovery prompt when the previous tab was dirty. It
 * is an ordinary Radix dialog, so everything behind it goes `aria-hidden` and
 * the hub's own controls resolve to empty accessible names.
 */
async function dismissAgenticRecoveryPrompt(page: Page): Promise<void> {
  // Not Now keeps the checkpoints and closes the review without restoring a tab over the hub.
  const review = page.getByRole('dialog', { name: RECOVERY_REVIEW_COPY.label });
  if (await review.isVisible()) {
    await review.getByRole('button', { name: RECOVERY_REVIEW_COPY.notNow, exact: true }).click();
    await expect(review).toHaveCount(0);
  }
}

/** Idempotent: the standing-brief disclosure is a toggle, never click it blindly. */
async function openAgenticBriefEditor(detail: Locator): Promise<Locator> {
  const toggle = detail.locator('[data-project-brief-toggle="true"]');
  await expect(toggle).toBeVisible();
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') {
    await toggle.click();
  }
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  const editor = detail.locator('[data-project-brief-editor="true"]');
  await expect(editor).toBeVisible({ timeout: 30_000 });
  return editor;
}

function agenticBriefField(editor: Locator, key: AgenticBriefField): Locator {
  return editor.locator(`[data-project-brief-field="${key}"]`);
}

async function fillAgenticBrief(editor: Locator): Promise<void> {
  await agenticBriefField(editor, 'objective').fill(AGENTIC_BRIEF_OBJECTIVE);
  await agenticBriefField(editor, 'keep').fill(AGENTIC_BRIEF_KEEP.join('\n'));
  await agenticBriefField(editor, 'avoid').fill(AGENTIC_BRIEF_CONSTRAINTS.join('\n'));
  await agenticBriefField(editor, 'successChecks').fill(AGENTIC_BRIEF_SUCCESS.join('\n'));
  // Blur the last field so the editor's own `onBlur` flush runs before reload.
  await editor.locator('[data-project-brief-publish="true"]').focus();
}

test('CP3 §12 Standing Brief in the agentic artifact: a member document reveals the compiled goal, the brief persists and clears, and no provider is contacted', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const errors = collectBrowserErrors(page);
  const provider = await recordAndBlockProviderTraffic(page);

  await openAgenticEditor(page);
  const project = await createAgenticProject(page, AGENTIC_BRIEF_PROJECT);
  const detail = await openAgenticProjectDetail(page, project.id);
  await dropAgenticPngs(page, detail, ['brief-source.png']);
  await expect(detail.locator('[data-project-doc-tile]')).toHaveCount(1);

  // Membership is established the way a person establishes it: by opening one
  // of THIS project's documents. Scope to the tile — the detail header's own
  // "Open AI and automation for this project" control also starts with "Open ".
  await detail
    .locator('[data-project-doc-tile]')
    .first()
    .getByRole('button', { name: /^Open / })
    .click();
  await expect(page.locator('.app-chrome')).toHaveAttribute('data-hub-open', 'false');
  await expect
    .poll(async () => (await agenticStatus(page)).document !== null, { timeout: 30_000 })
    .toBe(true);
  const beforeHandoff = await agenticStatus(page);

  await page.getByRole('button', { name: 'Back to the Project Hub' }).click();
  const hubDetail = await openAgenticProjectDetail(page, project.id);
  const editor = await openAgenticBriefEditor(hubDetail);

  // Disclosure: the consent sentence is displayed and the publish control is
  // described by that exact element.
  const consent = editor.locator('#project-brief-consent-copy');
  await expect(consent).toBeVisible();
  expect((await consent.innerText()).trim().length).toBeGreaterThan(0);
  const publish = editor.locator('[data-project-brief-publish="true"]');
  await expect(publish).toHaveAttribute('aria-describedby', 'project-brief-consent-copy');

  await fillAgenticBrief(editor);
  await expect(publish).toHaveAttribute('aria-disabled', 'false');
  await publish.click();

  // The handoff opened the LEGACY workspace with the compiled brief drafted and
  // started nothing: no history entry, no document revision, no dispatch.
  await expect(page.locator('.app-chrome')).toHaveAttribute('data-hub-open', 'false');
  const workspace = agentRunWorkspace(page);
  await expect(workspace).toBeVisible();
  await expect(workspace.getByLabel('Agent Run goal')).toHaveValue(agenticBriefGoalBlock());
  expect(agenticBriefGoalBlock()).toContain(AGENTIC_BRIEF_PROJECT);
  const afterHandoff = await agenticStatus(page);
  expect(afterHandoff.history).toEqual(beforeHandoff.history);
  expect(afterHandoff.document?.revision).toBe(beforeHandoff.document?.revision);
  expect(provider.dispatched(), 'drafting a goal is not a provider conversation').toEqual([]);

  // Persistence across a full reload of the built agentic artifact.
  await page.reload();
  await dismissAgenticRecoveryPrompt(page);
  await expect(page.locator('#project-hub')).toBeVisible({ timeout: 30_000 });
  const reloadedDetail = await openAgenticProjectDetail(page, project.id);
  await expect(
    reloadedDetail.locator('[data-project-brief-toggle="true"]'),
  ).toContainText('Brief set');
  const reloadedEditor = await openAgenticBriefEditor(reloadedDetail);
  await expect(agenticBriefField(reloadedEditor, 'objective')).toHaveValue(AGENTIC_BRIEF_OBJECTIVE);
  await expect(agenticBriefField(reloadedEditor, 'keep')).toHaveValue(AGENTIC_BRIEF_KEEP.join('\n'));
  await expect(agenticBriefField(reloadedEditor, 'avoid')).toHaveValue(AGENTIC_BRIEF_CONSTRAINTS.join('\n'));
  await expect(agenticBriefField(reloadedEditor, 'successChecks')).toHaveValue(AGENTIC_BRIEF_SUCCESS.join('\n'));

  // Deletion: Clear Brief empties the visible fields and the durable record.
  await reloadedEditor.locator('[data-project-brief-clear="true"]').click();
  await expect(reloadedEditor.locator('[data-project-brief-notice]')).toBeVisible();
  for (const key of ['objective', 'keep', 'avoid', 'successChecks'] as const) {
    await expect(agenticBriefField(reloadedEditor, key)).toHaveValue('');
  }

  await page.reload();
  await dismissAgenticRecoveryPrompt(page);
  await expect(page.locator('#project-hub')).toBeVisible({ timeout: 30_000 });
  const clearedDetail = await openAgenticProjectDetail(page, project.id);
  await expect(
    clearedDetail.locator('[data-project-brief-toggle="true"]'),
  ).toContainText('Not set');
  const clearedEditor = await openAgenticBriefEditor(clearedDetail);
  await expect(agenticBriefField(clearedEditor, 'objective')).toHaveValue('');

  expect(provider.dispatched()).toEqual([]);
  errors.assertClean();
});

test('CP3 §12 Standing Brief in the agentic artifact: a non-member document gets the honest inbox position, not the goal', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const errors = collectBrowserErrors(page);
  const provider = await recordAndBlockProviderTraffic(page);

  await openAgenticEditor(page);
  const bystander = await createAgenticProject(page, 'Agentic Standing Brief Bystander');
  const bystanderDetail = await openAgenticProjectDetail(page, bystander.id);
  await dropAgenticPngs(page, bystanderDetail, ['bystander-source.png']);
  await expect(bystanderDetail.locator('[data-project-doc-tile]')).toHaveCount(1);
  await bystanderDetail
    .locator('[data-project-doc-tile]')
    .first()
    .getByRole('button', { name: /^Open / })
    .click();
  await expect(page.locator('.app-chrome')).toHaveAttribute('data-hub-open', 'false');
  await expect
    .poll(async () => (await agenticStatus(page)).document !== null, { timeout: 30_000 })
    .toBe(true);
  await page.getByRole('button', { name: 'Back to the Project Hub' }).click();

  const project = await createAgenticProject(page, AGENTIC_BRIEF_PROJECT);
  const detail = await openAgenticProjectDetail(page, project.id);
  const editor = await openAgenticBriefEditor(detail);
  await fillAgenticBrief(editor);

  const publish = editor.locator('[data-project-brief-publish="true"]');
  await publish.click();

  // The open document is not a member of this project, so the goal is NOT
  // revealed: the hub keeps the surface and the legacy workspace never takes it.
  await expect(editor.locator('[data-project-brief-notice="success"]')).toBeVisible();
  await expect(page.locator('.app-chrome')).toHaveAttribute('data-hub-open', 'true');
  await expect(agentRunWorkspace(page)).toHaveCount(0);

  // A second copy cannot overwrite the waiting one: the honest answer is a
  // queue position, and it still starts nothing.
  await publish.click();
  const queued = editor.locator('[data-project-brief-notice="neutral"]');
  await expect(queued).toBeVisible();
  await expect(queued).toContainText('1');
  await expect(page.locator('.app-chrome')).toHaveAttribute('data-hub-open', 'true');
  await expect(agentRunWorkspace(page)).toHaveCount(0);

  expect(provider.dispatched()).toEqual([]);
  errors.assertClean();
});

/** The status words a Jobs row displays; used to record what this case observed. */
const AGENTIC_JOB_STATUS_WORDS =
  /(Queued|Running|Paused|Succeeded|Failed|Cancelled|Interrupted)/u;

async function agenticJobStatus(row: Locator): Promise<string> {
  // A row that is between two sections for one frame is not an error; returning
  // a word keeps `expect.poll` retrying, where a thrown `innerText` would not.
  if ((await row.count()) !== 1) return 'absent';
  return AGENTIC_JOB_STATUS_WORDS.exec(await row.innerText())?.[1] ?? 'unknown';
}

/**
 * Records every status the row displays while `ready` is still false, so a red
 * run reports the state the job actually reached instead of a bare timeout,
 * and so the case can prove afterwards that it acted on a LIVE job.
 */
async function pollAgenticJobRow(
  row: Locator,
  observed: string[],
  ready: () => Promise<boolean>,
  message: string,
  timeout = 90_000,
): Promise<void> {
  await expect
    .poll(
      async () => {
        const status = await agenticJobStatus(row);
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
async function pauseAgenticBatch(row: Locator, observed: string[]): Promise<Locator> {
  const pause = row.getByRole('button', { name: /^Pause( After Current Target)?$/u });
  await pollAgenticJobRow(
    row,
    observed,
    async () => (await pause.count()) === 1 && (await pause.isEnabled()),
    'The live batch never offered a pause control.',
  );
  await pause.click();
  const resume = row.getByRole('button', { exact: true, name: 'Resume' });
  await pollAgenticJobRow(
    row,
    observed,
    async () => (await resume.count()) === 1 && (await resume.isVisible()),
    'The paused batch never offered Resume.',
  );
  return resume;
}

test('CP3 §12 Jobs control in the agentic artifact: a real Batch Treatment pauses, resumes and stops, and the workspace returns to its true state', async ({
  page,
}) => {
  // The dev cases for this journey drive SEEDED job records injected through
  // `/src/**`, which a built artifact cannot do, so this case queues a REAL
  // batch over real dropped photos and takes the controls the product offers
  // for the state that job is genuinely in.
  test.setTimeout(300_000);
  const errors = collectBrowserErrors(page);
  const provider = await recordAndBlockProviderTraffic(page);

  await openAgenticEditor(page);
  const project = await createAgenticProject(page, 'Agentic Batch Controls');
  const detail = await openAgenticProjectDetail(page, project.id);
  const photos = Array.from({ length: 20 }, (_, index) => `control-${(index + 1).toString()}.png`);
  // Twenty 512 px sources rather than the 16 px stamps the other cases use. The
  // batch has to still be live while a person works the controls, and the
  // runway is bought with TARGET COUNT rather than target size on purpose: each
  // target's work blocks the page's main thread, and a 1024 px source froze the
  // inbox past the config's 15 s expect budget between clicks (measured). More,
  // smaller targets keep the same runway with responsive controls. Nothing
  // else about the ingest path differs.
  await dropAgenticPngs(page, detail, photos, 512);
  await expect(detail.locator('[data-project-doc-tile]')).toHaveCount(photos.length);

  const planner = await openAgenticAutomateProject(page, detail);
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
  await expect(row).toContainText('Project: Agentic Batch Controls');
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
  await pollAgenticJobRow(
    row,
    observed,
    async () => (await agenticJobStatus(row)) === 'Running',
    'The queued batch never started running.',
  );
  await expect(
    row.getByRole('button', { exact: true, name: 'Pause After Current Target' }),
  ).toBeEnabled(live);
  await expect(cancel).toBeEnabled(live);

  // ── Pause ───────────────────────────────────────────────────────────────
  const resume = await pauseAgenticBatch(row, observed);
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
  await pollAgenticJobRow(
    row,
    observed,
    async () => (await resume.count()) === 0,
    'Resume did not return the batch to the live sections.',
  );
  await expect(row).toContainText(/Queued|Running/u, live);

  // ── Stop ────────────────────────────────────────────────────────────────
  await pauseAgenticBatch(row, observed);
  await cancel.click();
  await expect(confirm).toBeVisible(live);
  await expect(confirm).toHaveAccessibleName('Cancel Paused Batch?');
  await expect(confirm.getByRole('button', { exact: true, name: 'Keep Paused' })).toBeFocused();
  await confirm.getByRole('button', { exact: true, name: 'Cancel Batch' }).click();
  await expect(confirm).toHaveCount(0, live);
  await pollAgenticJobRow(
    row,
    observed,
    async () => (await agenticJobStatus(row)) === 'Cancelled',
    'The stopped batch never settled as Cancelled.',
    60_000,
  );

  // ── Return ──────────────────────────────────────────────────────────────
  // The inbox header's own Close control is a known defect on this deep link
  // (R74), so the return is taken with Escape, exactly as the R57 cases do.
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

  expect(provider.dispatched(), 'a local Batch Treatment must contact no provider').toEqual([]);
  errors.assertClean();
});
