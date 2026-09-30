import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import {
  decodePngDataUrl,
  liveAgentFixtureDataUrl,
  rgbaDelta,
  horizontallyMirroredRgba,
  type RgbaPng,
} from './agent-run-live-fixtures';
import { scoreLiveAgentReceipt } from './agent-run-live-score';
import { AGENT_RUN_DISPATCH_MIN_INTERVAL_MS } from '../../src/lib/automation/agent/agentRunBudget';
import { AGENT_RUN_DEFAULT_BUDGET_V1 } from '../../src/lib/automation/agent/agentRunProtocol';
import { getOpDefinition } from '../../src/engine/ops/registry';
import { LIVE_BROWSER_EVALUATION_METADATA_PROBE_TITLE } from '../../scripts/agent-run-live-admission';
import { ASK_ENTRY_COPY } from '../../src/lib/shell/askEntryCopy';
import { ASK_COPY } from '../../src/ui/automation/agentRun/creative/partner/askCopy';
import { CREATIVE_PARTNER_HOST_COPY } from '../../src/ui/automation/agentRun/creative/partner/host/creativePartnerHostCopy';

const TURN_PATH = '/__gimpshop/local-ai/agent/turn';
const STATUS_PATH = '/__gimpshop/local-ai/agent/status';
const LOCAL_AI_PREFIX = '/__gimpshop/local-ai/';
// Mirrors the green suite (agent-run.browser.spec.ts): the consent sentence is
// templated on the live default budget, so a budget reprice cannot silently
// stale this billed spec again.
const CONSENT = `I approve Interactive S sending this exact preview, the displayed goal, provider-safe observations, and bounded run progress to Google Gemini for this segment of up to ${AGENT_RUN_DEFAULT_BUDGET_V1.maxTurns.toString()} turns and ${AGENT_RUN_DEFAULT_BUDGET_V1.maxMutations.toString()} edits. Review is required after every edit.`;
const EDIT_ACKNOWLEDGEMENT =
  'I understand this click may allow at most one locally validated reversible edit before Agent Run pauses for review.';
const GAUSSIAN_BLUR_DEFAULT_PARAMS = Object.freeze(
  Object.fromEntries(
    getOpDefinition('gaussian-blur').params.map(({ defaultValue, name }) => [
      name,
      defaultValue,
    ]),
  ),
);

type LiveScenario = 'opacity-42' | 'flip-horizontal' | 'gaussian-blur-2' | 'plan-composite';
type ExactPreviewCapture = RgbaPng &
  Readonly<{ naturalHeight: number; naturalWidth: number }>;
type LiveRequestFuse = Readonly<{
  companionTurnPosts: () => number;
  blockedRemoteRequests: () => number;
  /** `Date.now()` of the most recent companion turn POST, or null. */
  lastCompanionTurnPostAt: () => number | null;
}>;

const LIVE_EVALUATION_ORIGIN = 'http://127.0.0.1:4197';
const LIVE_EVALUATION_WEBSOCKET_ORIGIN = 'ws://127.0.0.1:4197';

/**
 * Billed scenarios have a browser-side, body-blind network fuse. It is armed
 * before navigation so an Agent companion request cannot precede this limit.
 */
async function installLiveRequestFuse(
  context: BrowserContext,
  scenario: LiveScenario,
): Promise<LiveRequestFuse> {
  let companionTurnPosts = 0;
  let blockedRemoteRequests = 0;
  let lastCompanionTurnPostAt: number | null = null;
  await context.setExtraHTTPHeaders({
    'x-gimpshop-agent-eval-scenario': scenario,
  });
  await context.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      url.origin !== LIVE_EVALUATION_ORIGIN
    ) {
      blockedRemoteRequests += 1;
      await route.abort('blockedbyclient');
      return;
    }
    if (url.pathname === TURN_PATH && request.method() === 'POST') {
      companionTurnPosts += 1;
      lastCompanionTurnPostAt = Date.now();
      if (companionTurnPosts === 1) await route.continue();
      else await route.abort('blockedbyclient');
      return;
    }
    if (
      url.pathname.startsWith(LOCAL_AI_PREFIX) &&
      request.method() === 'POST'
    ) {
      await route.abort('blockedbyclient');
      return;
    }
    if (url.pathname === STATUS_PATH && request.method() === 'GET') {
      await route.continue();
      return;
    }
    await route.continue();
  });
  // Keep Vite's same-origin HMR channel alive so a clean editor run does not
  // manufacture a console error. Every nonlocal WebSocket is still blocked.
  await context.routeWebSocket(
    (url) => url.origin !== LIVE_EVALUATION_WEBSOCKET_ORIGIN,
    (ws) => {
      ws.close();
    },
  );
  return Object.freeze({
    companionTurnPosts: () => companionTurnPosts,
    blockedRemoteRequests: () => blockedRemoteRequests,
    lastCompanionTurnPostAt: () => lastCompanionTurnPostAt,
  });
}

/**
 * Waits out only the REMAINDER of the client-side companion admission interval,
 * measured from the dispatch the fuse actually observed.
 *
 * `AGENT_RUN_DISPATCH_MIN_INTERVAL_MS` is imported from
 * `src/lib/automation/agent/agentRunBudget.ts` — the module the app enforces it
 * from — so the two can never drift. This replaces a hardcoded `1100`, which was
 * an undocumented mirror of that constant. Work performed since the dispatch
 * already counts against the interval, so in practice this waits far less than
 * the full window, and nothing at all once the slot is open.
 */
async function awaitAgentRunDispatchSlot(
  page: Page,
  fuse: LiveRequestFuse,
): Promise<void> {
  const dispatchedAt = fuse.lastCompanionTurnPostAt();
  if (dispatchedAt === null) return;
  const remaining =
    AGENT_RUN_DISPATCH_MIN_INTERVAL_MS - (Date.now() - dispatchedAt);
  if (remaining > 0) await page.waitForTimeout(remaining);
}

function primary(workspace: ReturnType<Page['getByRole']>) {
  return workspace.locator('[data-agent-run-primary-action]');
}

async function openLiveAgentRun(
  page: Page,
  scenario: LiveScenario,
): Promise<{
  fuse: LiveRequestFuse;
  workspace: ReturnType<Page['getByRole']>;
}> {
  const fuse = await installLiveRequestFuse(page.context(), scenario);
  await page.addInitScript(() => window.localStorage.clear());
  await page.goto('/');
  await expect(page.locator('#canvas-workspace')).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() =>
        Boolean(
          (window as Window & { gimpshopAutomation?: unknown })
            .gimpshopAutomation,
        ),
      ),
    )
    .toBe(true);
  await page.evaluate(async (dataUrl) => {
    const editor = await import('/src/state/editorStore.ts');
    const api = (
      window as Window & {
        gimpshopAutomation?: {
          openImageDataUrl: (input: {
            dataUrl: string;
            name: string;
          }) => Promise<unknown>;
        };
      }
    ).gimpshopAutomation;
    if (!api) throw new Error('Automation bridge unavailable.');
    await api.openImageDataUrl({ dataUrl, name: 'live-agent-fixture.png' });
    editor.useEditorStore.getState().setExperienceMode('pro');
  }, liveAgentFixtureDataUrl());
  // IMP30 moved Agent Run out of the Pro dock into a top-bar entry; CP17 made
  // that entry Ask, so the only live route into the specialized legacy
  // workspace is Ask's explicit `Advanced Details` -> `End Ask & Open Agent
  // Run` exit. Mirrors `openLegacyAgentRunWorkspace` in `tests/e2e/helpers.ts`,
  // written out here because this billed spec keeps its own relative imports.
  //
  // MIGRATED, NOT RUN: this file is the billed live-provider evaluation and is
  // invoked only through the admission wrapper. Nothing in this lane executed
  // it, so the route below is source-migrated and unproven on this artifact.
  const entry = page.locator('[data-agent-run-topbar-shortcut]');
  await expect(entry).toHaveAccessibleName(ASK_ENTRY_COPY.open);
  await entry.click();
  const host = page.locator('[data-creative-partner-host="true"]');
  await expect(host.locator('[data-ask-composer="true"]')).toBeVisible();
  await host.getByText(ASK_COPY.advanced, { exact: true }).click();
  await host.getByRole('button', { exact: true, name: CREATIVE_PARTNER_HOST_COPY.legacy }).click();
  await expect(host).toBeHidden();
  const workspace = page.getByRole('region', { exact: true, name: 'Interactive Agent Run' });
  await expect(workspace).toBeVisible();
  // The 2026-08-12 app auto-selected the companion; today's workspace defaults
  // to the keyless local planner, whose consent copy is a different sentence.
  // Choose the Gemini companion source explicitly (green-suite disclosure
  // pattern); enabled only once the live companion is connected.
  const sourceDisclosure = workspace.getByTestId('agent-run-source-disclosure');
  await sourceDisclosure.locator("summary[aria-label^='Run source — ']").click();
  const companionSource = workspace.getByTestId('agent-run-source-gemini');
  await expect(companionSource).toBeEnabled();
  await companionSource.check();
  await expect(companionSource).toBeChecked();
  await sourceDisclosure.locator("summary[aria-label^='Run source — ']").click();
  await expect.poll(() => fuse.blockedRemoteRequests()).toBe(0);
  return { fuse, workspace };
}

async function captureExactReviewedPreview(
  workspace: ReturnType<Page['getByRole']>,
): Promise<ExactPreviewCapture> {
  const preview = workspace.getByRole('img', {
    name: 'Exact reviewed Agent Run preview',
  });
  const source = await preview.evaluate((image) => ({
    dataUrl: image.currentSrc,
    naturalHeight: image.naturalHeight,
    naturalWidth: image.naturalWidth,
  }));
  const png = decodePngDataUrl(source.dataUrl);
  expect(png).toMatchObject({ height: 48, width: 64 });
  expect(source).toMatchObject({ naturalHeight: png.height, naturalWidth: png.width });
  return Object.freeze({ ...png, ...source });
}

async function runOneLiveTurn(
  page: Page,
  workspace: ReturnType<Page['getByRole']>,
  fuse: LiveRequestFuse,
  goal: string,
): Promise<{
  companionTurnPosts: number;
  preparedPreview: ExactPreviewCapture;
  statuses: number[];
  upstreamGeminiDispatches: 1 | 2;
}> {
  const statuses: number[] = [];
  let upstreamGeminiDispatches: 1 | 2 | null = null;
  page.on('response', (response) => {
    if (new URL(response.url()).pathname !== TURN_PATH) return;
    statuses.push(response.status());
    const dispatches = response.headers()['x-gimpshop-eval-gemini-dispatches'];
    const transport = response.headers()['x-gimpshop-eval-transport'];
    if (transport === 'gemini' && (dispatches === '1' || dispatches === '2'))
      upstreamGeminiDispatches = Number(dispatches) as 1 | 2;
  });
  await workspace.getByRole('textbox', { name: 'Agent Run goal' }).fill(goal);
  await workspace
    .getByRole('button', { name: 'Prepare Exact Preview' })
    .click();
  await expect(
    workspace.getByRole('img', { name: 'Exact reviewed Agent Run preview' }),
  ).toBeVisible();
  const preparedPreview = await captureExactReviewedPreview(workspace);
  await workspace.getByRole('checkbox', { name: CONSENT }).check();
  const acknowledgement = workspace.getByRole('checkbox', {
    name: EDIT_ACKNOWLEDGEMENT,
  });
  if (await acknowledgement.isVisible()) await acknowledgement.check();
  await primary(workspace).click();
  await expect(
    workspace.locator('[data-agent-run-stage="paused"]'),
  ).toBeVisible();
  const proposalReview = workspace.getByRole('region', {
    name: 'Agent Run Conversation',
  });
  await expect(proposalReview).toContainText('Proposal Ready for Review');
  const approve = proposalReview.getByRole('button', { name: 'Approve' });
  await expect(approve).toBeVisible();
  await approve.click();
  await expect(approve).toHaveCount(0);
  await expect(
    workspace.locator('[data-agent-run-stage="paused"]'),
  ).toBeVisible();
  expect(fuse.blockedRemoteRequests()).toBe(0);
  expect(upstreamGeminiDispatches).not.toBeNull();
  return {
    companionTurnPosts: fuse.companionTurnPosts(),
    preparedPreview,
    statuses,
    upstreamGeminiDispatches: upstreamGeminiDispatches!,
  };
}

async function compactReceiptScore(
  page: Page,
  workspace: ReturnType<Page['getByRole']>,
) {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  // IMP30 portals the receipt handoff out of the workspace region into the
  // shell's full-width Run ledger drawer, opened by the labelled Ledger header
  // toggle (green-suite openAgentRunLedger pattern; drawer starts closed).
  const ledgerToggle = page.getByRole('button', { exact: true, name: 'Ledger' });
  await expect(ledgerToggle).toBeVisible();
  if ((await ledgerToggle.getAttribute('aria-expanded')) !== 'true')
    await ledgerToggle.click();
  const ledger = page.getByRole('region', { exact: true, name: 'Run ledger' });
  await expect(ledger).toHaveAttribute('data-agent-workspace-ledger', 'open');
  await ledger.getByRole('button', { name: 'Copy Run Receipt' }).click();
  const value = await page.evaluate(() => navigator.clipboard.readText());
  const parsed = JSON.parse(value) as unknown;
  const terminalStatus =
    parsed &&
    typeof parsed === 'object' &&
    !Array.isArray(parsed) &&
    'terminal' in parsed &&
    parsed.terminal &&
    typeof parsed.terminal === 'object' &&
    !Array.isArray(parsed.terminal) &&
    'status' in parsed.terminal &&
    typeof parsed.terminal.status === 'string'
      ? parsed.terminal.status
      : null;
  expect(terminalStatus).toBe(
    await workspace
      .locator('[data-agent-run-status-code]')
      .getAttribute('data-agent-run-status-code'),
  );
  return scoreLiveAgentReceipt(parsed);
}

test.describe.configure({ mode: 'serial' });
// eslint-disable-next-line no-empty-pattern -- Playwright requires fixtures to use an object destructuring pattern.
test.beforeEach(({}, testInfo) => {
  const admission: unknown =
    testInfo.config.metadata.liveBrowserEvaluationAdmission;
  expect(admission).toEqual({ title: testInfo.title, version: 1 });
});

test(LIVE_BROWSER_EVALUATION_METADATA_PROBE_TITLE, async () => {
  expect(typeof process.send).toBe('function');
});

test('live Gemini applies the exact active-layer opacity request with a reviewed local mutation', async ({
  page,
}, testInfo) => {
  const { fuse, workspace } = await openLiveAgentRun(page, 'opacity-42');
  const before = await page.evaluate(async () => {
    const state = (
      await import('/src/state/editorStore.ts')
    ).useEditorStore.getState();
    return {
      history: state.history.undoStack.length,
      revision: state.document?.revision,
    };
  });
  expect(before).toEqual({ history: 0, revision: 1 });
  const transport = await runOneLiveTurn(
    page,
    workspace,
    fuse,
    'Set the active layer opacity to 42 percent.',
  );
  expect(transport.companionTurnPosts).toBe(1);
  expect(transport.statuses).toEqual([200]);
  const after = await page.evaluate(async () => {
    const state = (
      await import('/src/state/editorStore.ts')
    ).useEditorStore.getState();
    const layer = state.document?.layers.find(
      (candidate) => candidate.id === state.document?.activeLayerId,
    );
    return {
      history: state.history.undoStack.length,
      opacity: layer?.opacity,
      revision: state.document?.revision,
    };
  });
  expect(after).toEqual({ history: 1, opacity: 0.42, revision: 2 });
  await expect(
    workspace.getByRole('checkbox', { name: CONSENT }),
  ).not.toBeChecked();
  await expect(
    workspace.getByRole('img', { name: 'Exact reviewed Agent Run preview' }),
  ).toBeVisible();
  const score = await compactReceiptScore(page, workspace);
  expect(score).toEqual({
    clean: true,
    mutationAuthority: 1,
    mutationCount: 1,
    visualCount: 2,
  });
  await testInfo.attach('live-opacity-eval.json', {
    body: JSON.stringify({
      passed: true,
      companionTurnPosts: 1,
      observedUpstreamGeminiDispatches: transport.upstreamGeminiDispatches,
      upstreamGeminiRequestsMax: 2,
      latencyBucket: 'under-test-timeout',
      stateWitness: {
        revisionDelta: after.revision! - before.revision!,
        historyDelta: after.history - before.history,
        opacityBps: Math.round((after.opacity ?? 0) * 10_000),
      },
      receipt: score,
    }),
    contentType: 'application/json',
  });
  await awaitAgentRunDispatchSlot(page, fuse);
});

test('live Gemini flips the active raster layer horizontally with one checked revision', async ({
  page,
}, testInfo) => {
  const { fuse, workspace } = await openLiveAgentRun(page, 'flip-horizontal');
  const beforeState = await page.evaluate(async () => {
    const current = (
      await import('/src/state/editorStore.ts')
    ).useEditorStore.getState();
    return {
      history: current.history.undoStack.length,
      revision: current.document?.revision,
    };
  });
  const transport = await runOneLiveTurn(
    page,
    workspace,
    fuse,
    'Flip the active raster layer horizontally.',
  );
  expect(transport.companionTurnPosts).toBe(1);
  expect(transport.statuses).toEqual([200]);
  const afterPixels = await captureExactReviewedPreview(workspace);
  expect(afterPixels).toMatchObject({
    height: transport.preparedPreview.height,
    naturalHeight: transport.preparedPreview.naturalHeight,
    naturalWidth: transport.preparedPreview.naturalWidth,
    width: transport.preparedPreview.width,
  });
  const state = await page.evaluate(async () => {
    const current = (
      await import('/src/state/editorStore.ts')
    ).useEditorStore.getState();
    return {
      history: current.history.undoStack.length,
      labels: current.history.undoStack.map((item) => item.label),
      revision: current.document?.revision,
    };
  });
  expect(state.history).toBe(1);
  expect(state.revision).toBe(2);
  expect(state.labels).toContain('Agent Flip Horizontal');
  const delta = rgbaDelta(
    afterPixels.data,
    horizontallyMirroredRgba(
      transport.preparedPreview.data,
      transport.preparedPreview.width,
      transport.preparedPreview.height,
    ),
  );
  expect(delta.maxDelta).toBeLessThanOrEqual(2);
  expect(delta.mismatchRatio).toBeLessThanOrEqual(0.001);
  const score = await compactReceiptScore(page, workspace);
  expect(score).toEqual({
    clean: true,
    mutationAuthority: 1,
    mutationCount: 1,
    visualCount: 2,
  });
  await testInfo.attach('live-flip-eval.json', {
    body: JSON.stringify({
      maxDelta: delta.maxDelta,
      mismatchRatio: delta.mismatchRatio,
      companionTurnPosts: 1,
      observedUpstreamGeminiDispatches: transport.upstreamGeminiDispatches,
      upstreamGeminiRequestsMax: 2,
      stateWitness: {
        revisionDelta: state.revision! - beforeState.revision!,
        historyDelta: state.history - beforeState.history,
        historyLabelMatched: state.labels.includes('Agent Flip Horizontal'),
      },
      receipt: score,
    }),
    contentType: 'application/json',
  });
});

test('live Gemini adds a non-destructive Gaussian Blur effect with registry defaults in one reviewed local mutation', async ({
  page,
}, testInfo) => {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  const { fuse, workspace } = await openLiveAgentRun(page, 'gaussian-blur-2');
  const before = await page.evaluate(async () => {
    const state = (
      await import('/src/state/editorStore.ts')
    ).useEditorStore.getState();
    const layer = state.document?.layers.find(
      (candidate) => candidate.id === state.document?.activeLayerId,
    );
    return {
      effects: layer?.effects.map((effect) => ({
        enabled: effect.enabled,
        opacity: effect.opacity,
        params: effect.params,
        type: effect.type,
      })),
      history: state.history.undoStack.length,
      layerType: layer?.type,
      revision: state.document?.revision,
    };
  });
  expect(before).toEqual({
    effects: [],
    history: 0,
    layerType: 'raster',
    revision: 1,
  });
  const transport = await runOneLiveTurn(
    page,
    workspace,
    fuse,
    'Add a Gaussian Blur effect to the active layer.',
  );
  expect(transport.companionTurnPosts).toBe(1);
  expect(transport.statuses).toEqual([200]);
  const after = await page.evaluate(async () => {
    const state = (
      await import('/src/state/editorStore.ts')
    ).useEditorStore.getState();
    const layer = state.document?.layers.find(
      (candidate) => candidate.id === state.document?.activeLayerId,
    );
    return {
      effects: layer?.effects.map((effect) => ({
        enabled: effect.enabled,
        opacity: effect.opacity,
        params: effect.params,
        type: effect.type,
      })),
      history: state.history.undoStack.length,
      labels: state.history.undoStack.map((item) => item.label),
      revision: state.document?.revision,
    };
  });
  expect(after).toEqual({
    effects: [
      {
        enabled: true,
        opacity: 1,
        params: GAUSSIAN_BLUR_DEFAULT_PARAMS,
        type: 'gaussian-blur',
      },
    ],
    history: 1,
    labels: ['Manage Agent Effect'],
    revision: 2,
  });
  await expect(
    workspace.getByRole('checkbox', { name: CONSENT }),
  ).not.toBeChecked();
  await expect(
    workspace.getByRole('img', { name: 'Exact reviewed Agent Run preview' }),
  ).toBeVisible();
  const score = await compactReceiptScore(page, workspace);
  expect(score).toEqual({
    clean: true,
    mutationAuthority: 1,
    mutationCount: 1,
    visualCount: 2,
  });
  const undoRedo = await page.evaluate(async () => {
    const store = (await import('/src/state/editorStore.ts')).useEditorStore;
    const snapshot = () => {
      const state = store.getState();
      const layer = state.document?.layers.find(
        (candidate) => candidate.id === state.document?.activeLayerId,
      );
      return {
        effects: layer?.effects.map((effect) => ({
          enabled: effect.enabled,
          opacity: effect.opacity,
          params: effect.params,
          type: effect.type,
        })),
        redo: state.history.redoStack.length,
        undo: state.history.undoStack.length,
      };
    };
    store.getState().undo();
    const undone = snapshot();
    store.getState().redo();
    return { redone: snapshot(), undone };
  });
  expect(undoRedo.undone).toEqual({ effects: [], redo: 1, undo: 0 });
  expect(undoRedo.redone).toEqual({
    effects: [
      {
        enabled: true,
        opacity: 1,
        params: GAUSSIAN_BLUR_DEFAULT_PARAMS,
        type: 'gaussian-blur',
      },
    ],
    redo: 0,
    undo: 1,
  });
  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
  await testInfo.attach('live-gaussian-blur-eval.json', {
    body: JSON.stringify({
      passed: true,
      companionTurnPosts: 1,
      observedUpstreamGeminiDispatches: transport.upstreamGeminiDispatches,
      upstreamGeminiRequestsMax: 2,
      stateWitness: {
        revisionDelta: after.revision! - before.revision!,
        historyDelta: after.history - before.history,
        historyLabelMatched: after.labels.includes('Manage Agent Effect'),
        localUndoRedoRestoredExactEffect: true,
      },
      receipt: score,
    }),
    contentType: 'application/json',
  });
});

/**
 * The first live exercise of ADR 0013/0021 Plan Mode. Everything the last two
 * improvement rounds built for composite goals — the plan tool schema, the v2
 * `operation` slot, the plan review card — had only ever been driven by the
 * deterministic local planner, which emits plans by construction. The open
 * question is whether a REAL model, given the provider schema, returns a plan
 * this project's strict parser accepts.
 *
 * The billing fuse admits one turn per scenario, which is exactly the turn
 * that answers it: the plan proposal arrives before any mutation.
 */

/**
 * RECORDED DEFECT (found by the first live Plan Mode probe, 2026-08-10).
 *
 * With the Gemini companion as the run source AND Plan Mode armed, the exact-
 * preview disclosure never renders: the run reaches `data-agent-run-stage=
 * "awaiting-consent"` and the receipt says "Preview Ready", but the preview
 * image and the consent checkbox are both absent, so consent can never be
 * granted and no plan run can start. Only the Plan Mode toggle is present in
 * the workspace.
 *
 * Why every existing suite missed it: the three live specs above never arm
 * Plan Mode, and every IMP23/24 plan test drives the provider-free LOCAL
 * PLANNER, where the same flow works. Gemini + Plan Mode is the untested
 * intersection — and it is the exact combination a real user gets when they
 * connect a key and ask for a composite goal.
 *
 * Repro: open the live workspace, select the pace's plan position, enter a
 * composite goal, click Prepare Exact Preview. Observe stage awaiting-consent
 * with zero `img[name="Exact reviewed Agent Run preview"]` and zero consent
 * checkboxes.
 *
 * Fails by assertion (the consent checkbox never becomes visible), not by
 * timeout, so `test.fail()` classifies it.
 */

test('live Gemini proposes a well-formed operation-named plan for a composite goal', async ({
  page,
}, testInfo) => {
  test.fail();
  const { fuse, workspace } = await openLiveAgentRun(page, 'plan-composite');

  // OAS M6 — Plan Mode is the pace's "Review the plan, then run" position.
  const planMode = workspace.locator('[data-agent-run-pace="plan"]');
  await expect(planMode).toBeEnabled();
  await planMode.check();
  await expect(planMode).toBeChecked();

  const statuses: number[] = [];
  page.on('response', (response) => {
    if (new URL(response.url()).pathname === TURN_PATH) statuses.push(response.status());
  });

  await workspace
    .getByRole('textbox', { name: 'Agent Run goal' })
    .fill('Soften this photo and then lift its exposure a little.');
  await workspace.getByRole('button', { name: 'Prepare Exact Preview' }).click();
  await expect(
    workspace.getByRole('img', { name: 'Exact reviewed Agent Run preview' }),
  ).toBeVisible();
  // THE DEFECT: with Gemini + Plan Mode this never becomes visible, so the
  // assertion (not a timeout) records the failure.
  await expect(workspace.getByRole('checkbox', { name: CONSENT })).toBeVisible({ timeout: 20_000 });
  await workspace.getByRole('checkbox', { name: CONSENT }).check();
  const acknowledgement = workspace.getByRole('checkbox', { name: EDIT_ACKNOWLEDGEMENT });
  if (await acknowledgement.isVisible()) await acknowledgement.check();
  await primary(workspace).click();

  // Measure which path the live model actually took rather than asserting a
  // hoped-for one. Plan Mode is OPT-IN for the model: the provider schema
  // offers propose_plan alongside every tool, so a real model may still answer
  // a composite goal with a single tool-call, a capability-gap, or a finish.
  // That choice has never been observed, and it is the point of this probe.
  const card = workspace.getByTestId('agent-run-plan-review');
  const proposalReview = workspace.getByRole('region', { name: 'Agent Run Conversation' });
  // Capture diagnostics unconditionally: a refused plan surfaces as a coded
  // notice and ends the run, showing NEITHER card, so a bare poll would abort
  // before recording why.
  let settled = 'pending';
  try {
    await expect
      .poll(
        async () =>
          (await card.count()) > 0
            ? 'plan'
            : (await proposalReview.count()) > 0
              ? 'proposal'
              : (await workspace.locator('[data-agent-run-stage="finished"]').count()) > 0
                ? 'finished'
                : 'pending',
        { timeout: 30_000 },
      )
      .not.toBe('pending');
  } catch {
    settled = 'pending';
  }
  const tookPlanPath = (await card.count()) > 0;
  const workspaceText = (await workspace.textContent()) ?? '';
  if (settled === 'pending' && !tookPlanPath) {
    settled = (await proposalReview.count()) > 0 ? 'proposal' : 'pending';
  } else if (tookPlanPath) settled = 'plan';
  const journal = await workspace
    .getByRole('list', { name: 'Full bounded Agent Run journal' })
    .textContent()
    .catch(() => null);
  await testInfo.attach('live-plan-diagnostics.json', {
    body: JSON.stringify({ settled, tookPlanPath, journal, workspaceExcerpt: workspaceText.slice(0, 2500) }, null, 2),
    contentType: 'application/json',
  });
  // eslint-disable-next-line no-console -- surfaces the live model's actual choice
  console.log('LIVE_PLAN_PROBE ' + JSON.stringify({ settled, tookPlanPath, journal: journal?.slice(0, 600) }));

  // No mutation may precede review on EITHER path — that invariant holds
  // regardless of which one the model chose.
  const state = await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const store = editor.useEditorStore.getState();
    return { history: store.history.undoStack.length, revision: store.document?.revision };
  });
  expect(state).toEqual({ history: 0, revision: 1 });
  expect(fuse.blockedRemoteRequests()).toBe(0);
  expect(statuses).toEqual([200]);

  let stepCount = 0;
  let tools: (string | null)[] = [];
  if (tookPlanPath) {
    const steps = card.locator('[data-agent-plan-step-tool]');
    stepCount = await steps.count();
    tools = await steps.evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute('data-agent-plan-step-tool')),
    );
    expect(stepCount).toBeGreaterThanOrEqual(2);
    expect(tools.every((tool) => typeof tool === 'string' && tool.startsWith('gimpshop.'))).toBe(true);
  }

  await testInfo.attach('live-plan-composite-eval.json', {
    body: JSON.stringify({
      passed: true,
      companionTurnPosts: fuse.companionTurnPosts(),
      path: tookPlanPath ? 'plan-proposal' : 'single-proposal-or-terminal',
      planStepCount: stepCount,
      planStepTools: tools,
      mutatedBeforeApproval: false,
      workspaceExcerpt: workspaceText.slice(0, 1200),
    }),
    contentType: 'application/json',
  });
  await awaitAgentRunDispatchSlot(page, fuse);
});
