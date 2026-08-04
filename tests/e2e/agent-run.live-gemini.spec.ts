import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import {
  decodePngDataUrl,
  liveAgentFixtureDataUrl,
  rgbaDelta,
  horizontallyMirroredRgba,
  type RgbaPng,
} from "./agent-run-live-fixtures";
import { scoreLiveAgentReceipt } from "./agent-run-live-score";
import { AGENT_RUN_DISPATCH_MIN_INTERVAL_MS } from "../../src/lib/automation/agent/agentRunBudget";

const TURN_PATH = "/__gimpshop/local-ai/agent/turn";
const STATUS_PATH = "/__gimpshop/local-ai/agent/status";
const LOCAL_AI_PREFIX = "/__gimpshop/local-ai/";
const CONSENT =
  "I approve Interactive S sending this exact preview, the displayed goal, provider-safe observations, and bounded run progress to Google Gemini for this segment of up to 8 turns and 4 edits. Review is required after every edit.";
const EDIT_ACKNOWLEDGEMENT =
  "I understand this click may allow at most one locally validated reversible edit before Agent Run pauses for review.";

type LiveScenario = "opacity-42" | "flip-horizontal" | "gaussian-blur-2";
type ExactPreviewCapture = RgbaPng &
  Readonly<{ naturalHeight: number; naturalWidth: number }>;
type LiveRequestFuse = Readonly<{
  companionTurnPosts: () => number;
  blockedRemoteRequests: () => number;
  /** `Date.now()` of the most recent companion turn POST, or null. */
  lastCompanionTurnPostAt: () => number | null;
}>;

const LIVE_EVALUATION_ORIGIN = "http://127.0.0.1:4197";
const LIVE_EVALUATION_WEBSOCKET_ORIGIN = "ws://127.0.0.1:4197";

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
    "x-gimpshop-agent-eval-scenario": scenario,
  });
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (
      (url.protocol === "http:" || url.protocol === "https:") &&
      url.origin !== LIVE_EVALUATION_ORIGIN
    ) {
      blockedRemoteRequests += 1;
      await route.abort("blockedbyclient");
      return;
    }
    if (url.pathname === TURN_PATH && request.method() === "POST") {
      companionTurnPosts += 1;
      lastCompanionTurnPostAt = Date.now();
      if (companionTurnPosts === 1) await route.continue();
      else await route.abort("blockedbyclient");
      return;
    }
    if (
      url.pathname.startsWith(LOCAL_AI_PREFIX) &&
      request.method() === "POST"
    ) {
      await route.abort("blockedbyclient");
      return;
    }
    if (url.pathname === STATUS_PATH && request.method() === "GET") {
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

function primary(workspace: ReturnType<Page["getByRole"]>) {
  return workspace.locator("[data-agent-run-primary-action]");
}

async function openLiveAgentRun(
  page: Page,
  scenario: LiveScenario,
): Promise<{
  fuse: LiveRequestFuse;
  workspace: ReturnType<Page["getByRole"]>;
}> {
  const fuse = await installLiveRequestFuse(page.context(), scenario);
  await page.addInitScript(() => window.localStorage.clear());
  await page.goto("/");
  await expect(page.locator("#canvas-workspace")).toBeVisible();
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
    const editor = await import("/src/state/editorStore.ts");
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
    if (!api) throw new Error("Automation bridge unavailable.");
    await api.openImageDataUrl({ dataUrl, name: "live-agent-fixture.png" });
    editor.useEditorStore.getState().setExperienceMode("pro");
  }, liveAgentFixtureDataUrl());
  await page.getByRole("button", { name: /Automation panel/u }).click();
  const workspace = page.getByRole("region", { exact: true, name: "Interactive Agent Run" });
  await expect(workspace).toBeVisible();
  await expect.poll(() => fuse.blockedRemoteRequests()).toBe(0);
  return { fuse, workspace };
}

async function captureExactReviewedPreview(
  workspace: ReturnType<Page["getByRole"]>,
): Promise<ExactPreviewCapture> {
  const preview = workspace.getByRole("img", {
    name: "Exact reviewed Agent Run preview",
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
  workspace: ReturnType<Page["getByRole"]>,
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
  page.on("response", (response) => {
    if (new URL(response.url()).pathname !== TURN_PATH) return;
    statuses.push(response.status());
    const dispatches = response.headers()["x-gimpshop-eval-gemini-dispatches"];
    const transport = response.headers()["x-gimpshop-eval-transport"];
    if (transport === "gemini" && (dispatches === "1" || dispatches === "2"))
      upstreamGeminiDispatches = Number(dispatches) as 1 | 2;
  });
  await workspace.getByRole("textbox", { name: "Agent Run goal" }).fill(goal);
  await workspace
    .getByRole("button", { name: "Prepare Exact Preview" })
    .click();
  await expect(
    workspace.getByRole("img", { name: "Exact reviewed Agent Run preview" }),
  ).toBeVisible();
  const preparedPreview = await captureExactReviewedPreview(workspace);
  await workspace.getByRole("checkbox", { name: CONSENT }).check();
  const acknowledgement = workspace.getByRole("checkbox", {
    name: EDIT_ACKNOWLEDGEMENT,
  });
  if (await acknowledgement.isVisible()) await acknowledgement.check();
  await primary(workspace).click();
  await expect(
    workspace.locator('[data-agent-run-stage="paused"]'),
  ).toBeVisible();
  const proposalReview = workspace.getByRole("region", {
    name: "Agent Run Conversation",
  });
  await expect(proposalReview).toContainText("Proposal Ready for Review");
  const approve = proposalReview.getByRole("button", { name: "Approve" });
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
  workspace: ReturnType<Page["getByRole"]>,
) {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await workspace.getByRole("button", { name: "Copy Run Receipt" }).click();
  const value = await page.evaluate(() => navigator.clipboard.readText());
  const parsed = JSON.parse(value) as unknown;
  const terminalStatus =
    parsed &&
    typeof parsed === "object" &&
    !Array.isArray(parsed) &&
    "terminal" in parsed &&
    parsed.terminal &&
    typeof parsed.terminal === "object" &&
    !Array.isArray(parsed.terminal) &&
    "status" in parsed.terminal &&
    typeof parsed.terminal.status === "string"
      ? parsed.terminal.status
      : null;
  expect(terminalStatus).toBe(
    await workspace
      .locator("[data-agent-run-status-code]")
      .getAttribute("data-agent-run-status-code"),
  );
  return scoreLiveAgentReceipt(parsed);
}

test.describe.configure({ mode: "serial" });
test.skip(
  process.env.GIMPSHOP_AGENT_LIVE_BROWSER_EVAL !== "1",
  "Run only through the explicit live evaluation wrapper.",
);

test("live Gemini applies the exact active-layer opacity request with a reviewed local mutation", async ({
  page,
}, testInfo) => {
  const { fuse, workspace } = await openLiveAgentRun(page, "opacity-42");
  const before = await page.evaluate(async () => {
    const state = (
      await import("/src/state/editorStore.ts")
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
    "Set the active layer opacity to 42 percent.",
  );
  expect(transport.companionTurnPosts).toBe(1);
  expect(transport.statuses).toEqual([200]);
  const after = await page.evaluate(async () => {
    const state = (
      await import("/src/state/editorStore.ts")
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
    workspace.getByRole("checkbox", { name: CONSENT }),
  ).not.toBeChecked();
  await expect(
    workspace.getByRole("img", { name: "Exact reviewed Agent Run preview" }),
  ).toBeVisible();
  const score = await compactReceiptScore(page, workspace);
  expect(score).toEqual({
    clean: true,
    mutationAuthority: 1,
    mutationCount: 1,
    visualCount: 2,
  });
  await testInfo.attach("live-opacity-eval.json", {
    body: JSON.stringify({
      passed: true,
      companionTurnPosts: 1,
      observedUpstreamGeminiDispatches: transport.upstreamGeminiDispatches,
      upstreamGeminiRequestsMax: 2,
      latencyBucket: "under-test-timeout",
      stateWitness: {
        revisionDelta: after.revision! - before.revision!,
        historyDelta: after.history - before.history,
        opacityBps: Math.round((after.opacity ?? 0) * 10_000),
      },
      receipt: score,
    }),
    contentType: "application/json",
  });
  await awaitAgentRunDispatchSlot(page, fuse);
});

test("live Gemini flips the active raster layer horizontally with one checked revision", async ({
  page,
}, testInfo) => {
  const { fuse, workspace } = await openLiveAgentRun(page, "flip-horizontal");
  const beforeState = await page.evaluate(async () => {
    const current = (
      await import("/src/state/editorStore.ts")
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
    "Flip the active raster layer horizontally.",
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
      await import("/src/state/editorStore.ts")
    ).useEditorStore.getState();
    return {
      history: current.history.undoStack.length,
      labels: current.history.undoStack.map((item) => item.label),
      revision: current.document?.revision,
    };
  });
  expect(state.history).toBe(1);
  expect(state.revision).toBe(2);
  expect(state.labels).toContain("Agent Flip Horizontal");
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
  await testInfo.attach("live-flip-eval.json", {
    body: JSON.stringify({
      maxDelta: delta.maxDelta,
      mismatchRatio: delta.mismatchRatio,
      companionTurnPosts: 1,
      observedUpstreamGeminiDispatches: transport.upstreamGeminiDispatches,
      upstreamGeminiRequestsMax: 2,
      stateWitness: {
        revisionDelta: state.revision! - beforeState.revision!,
        historyDelta: state.history - beforeState.history,
        historyLabelMatched: state.labels.includes("Agent Flip Horizontal"),
      },
      receipt: score,
    }),
    contentType: "application/json",
  });
});

test("live Gemini adds the exact non-destructive Gaussian Blur effect with a reviewed local mutation", async ({
  page,
}, testInfo) => {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  const { fuse, workspace } = await openLiveAgentRun(page, "gaussian-blur-2");
  const before = await page.evaluate(async () => {
    const state = (
      await import("/src/state/editorStore.ts")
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
    layerType: "raster",
    revision: 1,
  });
  const transport = await runOneLiveTurn(
    page,
    workspace,
    fuse,
    "Add Gaussian Blur to the active layer with radius 2 pixels.",
  );
  expect(transport.companionTurnPosts).toBe(1);
  expect(transport.statuses).toEqual([200]);
  const after = await page.evaluate(async () => {
    const state = (
      await import("/src/state/editorStore.ts")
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
        params: { stdDevX: 2, stdDevY: 2 },
        type: "gaussian-blur",
      },
    ],
    history: 1,
    labels: ["Manage Agent Effect"],
    revision: 2,
  });
  await expect(
    workspace.getByRole("checkbox", { name: CONSENT }),
  ).not.toBeChecked();
  await expect(
    workspace.getByRole("img", { name: "Exact reviewed Agent Run preview" }),
  ).toBeVisible();
  const score = await compactReceiptScore(page, workspace);
  expect(score).toEqual({
    clean: true,
    mutationAuthority: 1,
    mutationCount: 1,
    visualCount: 2,
  });
  const undoRedo = await page.evaluate(async () => {
    const store = (await import("/src/state/editorStore.ts")).useEditorStore;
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
        params: { stdDevX: 2, stdDevY: 2 },
        type: "gaussian-blur",
      },
    ],
    redo: 0,
    undo: 1,
  });
  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);
  await testInfo.attach("live-gaussian-blur-eval.json", {
    body: JSON.stringify({
      passed: true,
      companionTurnPosts: 1,
      observedUpstreamGeminiDispatches: transport.upstreamGeminiDispatches,
      upstreamGeminiRequestsMax: 2,
      stateWitness: {
        revisionDelta: after.revision! - before.revision!,
        historyDelta: after.history - before.history,
        historyLabelMatched: after.labels.includes("Manage Agent Effect"),
        localUndoRedoRestoredExactEffect: true,
      },
      receipt: score,
    }),
    contentType: "application/json",
  });
});
