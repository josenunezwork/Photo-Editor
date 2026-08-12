import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { mkdir, readdir, unlink, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  decodePngDataUrl,
  liveAgentFixtureDataUrl,
  rgbaDelta,
  horizontallyMirroredRgba,
  type RgbaPng,
} from "./agent-run-live-fixtures";
import { scoreLiveAgentReceipt } from "./agent-run-live-score";
import { AGENT_RUN_DEFAULT_BUDGET_V1 } from "../../src/lib/automation/agent/agentRunProtocol";

const TURN_PATH = "/__gimpshop/local-ai/agent/turn";
const STATUS_PATH = "/__gimpshop/local-ai/agent/status";
const LOCAL_AI_PREFIX = "/__gimpshop/local-ai/";
const CONSENT =
  `I approve Interactive S sending this exact preview, the displayed goal, provider-safe observations, and bounded run progress to Google Gemini for this segment of up to ${AGENT_RUN_DEFAULT_BUDGET_V1.maxTurns} turns and ${AGENT_RUN_DEFAULT_BUDGET_V1.maxMutations} edits. Review is required after every edit.`;
const EDIT_ACKNOWLEDGEMENT =
  "I understand this click may allow at most one locally validated reversible edit before Agent Run pauses for review.";
const OPACITY_TEST_TITLE =
  "live Gemini applies the exact active-layer opacity request with a reviewed local mutation";
const FLIP_TEST_TITLE =
  "live Gemini flips the active raster layer horizontally with one checked revision";
const GAUSSIAN_BLUR_TEST_TITLE =
  "live Gemini adds the exact non-destructive Gaussian Blur effect with a reviewed local mutation";
const LIVE_EVIDENCE_RUN = process.env.GIMPSHOP_AGENT_LIVE_EVIDENCE_RUN;
const LIVE_EVIDENCE_DIRECTORY = (() => {
  if (!LIVE_EVIDENCE_RUN) return null;
  if (!/^\d{4}-\d{2}-\d{2}(?:-[a-z0-9-]+)?$/u.test(LIVE_EVIDENCE_RUN)) {
    throw new Error("GIMPSHOP_AGENT_LIVE_EVIDENCE_RUN must be a date plus optional lowercase kebab suffix.");
  }
  return resolve("docs/evidence/live-gemini", LIVE_EVIDENCE_RUN);
})();

type LiveEvidenceScenario = "opacity-42" | "flip-horizontal" | "gaussian-blur-2";
type LiveScenario = LiveEvidenceScenario;
type ExactPreviewCapture = RgbaPng &
  Readonly<{ naturalHeight: number; naturalWidth: number }>;
type LiveEvidenceFrame = Readonly<{
  bytes: Buffer;
  fileName: string;
}>;
type LiveRequestFuse = Readonly<{
  companionTurnPosts: () => number;
  blockedRemoteRequests: () => number;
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
  });
}

function primary(workspace: ReturnType<Page["getByRole"]>) {
  return workspace.locator("[data-agent-run-primary-action]");
}

function expectedEvidenceFileNames(
  scenario: LiveEvidenceScenario,
): readonly string[] {
  return [
    `${scenario}-01-preview-before-consent.jpg`,
    `${scenario}-02-proposal-before-approval.jpg`,
    `${scenario}-03-result-awaiting-decision.jpg`,
    `${scenario}-04-receipt-ledger.jpg`,
  ];
}

function errorCode(error: unknown): string | null {
  if (!error || typeof error !== "object" || !("code" in error)) return null;
  return typeof error.code === "string" ? error.code : null;
}

/** Refuses a repeated scenario before navigation or any companion/provider work. */
async function assertLiveEvidenceScenarioIsFresh(
  scenario: LiveEvidenceScenario,
): Promise<void> {
  if (!LIVE_EVIDENCE_DIRECTORY) return;
  let entries: readonly string[] = [];
  try {
    entries = await readdir(LIVE_EVIDENCE_DIRECTORY);
  } catch (error: unknown) {
    if (errorCode(error) !== "ENOENT") throw error;
  }
  const collisions = expectedEvidenceFileNames(scenario).filter((name) =>
    entries.includes(name),
  );
  if (collisions.length > 0) {
    throw new Error(
      `Live evidence is append-only; ${LIVE_EVIDENCE_RUN} already contains ${collisions.join(", ")}. Use a fresh run label.`,
    );
  }
}

/**
 * Live evidence is opt-in even after the billed evaluator itself is admitted.
 * The fixed synthetic fixture is the only image in these tests. Screenshots
 * never contain the API key or provider transport, but still get a narrow
 * visible-text leak scan before they are written outside Playwright output.
 */
async function captureLiveEvidence(
  page: Page,
  fileName: string,
): Promise<LiveEvidenceFrame | null> {
  if (!LIVE_EVIDENCE_DIRECTORY) return null;
  const visibleText = await page.locator("body").innerText();
  expect(visibleText).not.toMatch(
    /(?:AIza[\w-]{20,}|sk-[\w-]{20,}|xox[baprs]-[\w-]{20,}|GEMINI_API_KEY|GOOGLE_API_KEY|OPENAI_API_KEY|data:image|\/(?:Users|home)\/)/u,
  );
  // Move the pointer without moving focus. Focus is part of the reviewed
  // preview binding, so a screenshot helper must be observational only.
  await page.mouse.move(500, 120);
  await expect(page.locator('[role="tooltip"]:visible')).toHaveCount(0);
  const bytes = await page.screenshot({
    animations: "disabled",
    fullPage: false,
    quality: 88,
    type: "jpeg",
  });
  return Object.freeze({ bytes, fileName });
}

async function recordLiveEvidence(
  frames: LiveEvidenceFrame[],
  page: Page,
  fileName: string,
): Promise<void> {
  const frame = await captureLiveEvidence(page, fileName);
  if (frame) frames.push(frame);
}

/**
 * Publishes one complete scenario only after every semantic assertion passes.
 * Exclusive writes prevent replacement; rollback removes files written by a
 * failed promotion attempt so the dated directory cannot contain a mixed run.
 */
async function commitLiveEvidenceScenario(
  scenario: LiveEvidenceScenario,
  frames: readonly LiveEvidenceFrame[],
): Promise<void> {
  if (!LIVE_EVIDENCE_DIRECTORY) {
    if (frames.length !== 0) throw new Error("Unexpected in-memory live evidence without an admitted run label.");
    return;
  }
  const expected = [...expectedEvidenceFileNames(scenario)].sort();
  const actual = frames.map((frame) => frame.fileName).sort();
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`Live evidence for ${scenario} must contain exactly four reviewed frames.`);
  }
  await mkdir(LIVE_EVIDENCE_DIRECTORY, { recursive: true });
  const written: string[] = [];
  try {
    for (const frame of frames) {
      const destination = resolve(LIVE_EVIDENCE_DIRECTORY, frame.fileName);
      await writeFile(destination, frame.bytes, { flag: "wx" });
      written.push(destination);
    }
  } catch (error: unknown) {
    await Promise.all(written.map(async (path) => unlink(path).catch(() => undefined)));
    throw error;
  }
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
  // Agent Run has its own workspace now. The Automation panel only exposes
  // its launcher; focusing that panel no longer opens the workspace as a side
  // effect. Use the dedicated shortcut so live evaluation follows the same
  // entry contract as the shipped-artifact suite.
  await page.getByRole("button", { name: "Open Agent Run" }).click();
  const workspace = page.getByRole("region", { exact: true, name: "Interactive Agent Run" });
  await expect(workspace).toBeVisible();
  await expect(
    workspace.getByRole("status", { name: "Gemini companion connected" }),
  ).toBeVisible();
  const source = workspace.getByTestId("agent-run-source-disclosure");
  await source.locator("summary[aria-label='Run source']").click();
  const gemini = workspace.getByTestId("agent-run-source-gemini");
  await expect(gemini).toBeEnabled();
  await gemini.check();
  await expect(gemini).toBeChecked();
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
  evidenceSlug: LiveEvidenceScenario,
  evidenceFrames: LiveEvidenceFrame[],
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
  const consent = workspace.getByRole("checkbox", { name: CONSENT });
  await consent.scrollIntoViewIfNeeded();
  await expect(consent).toBeVisible();
  await recordLiveEvidence(
    evidenceFrames,
    page,
    `${evidenceSlug}-01-preview-before-consent.jpg`,
  );
  await consent.check();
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
  await approve.scrollIntoViewIfNeeded();
  await recordLiveEvidence(
    evidenceFrames,
    page,
    `${evidenceSlug}-02-proposal-before-approval.jpg`,
  );
  await approve.click();
  await expect(approve).toHaveCount(0);
  await expect(
    workspace.locator('[data-agent-run-stage="paused"]'),
  ).toBeVisible();
  await workspace.locator("[data-agent-run-status-code]").scrollIntoViewIfNeeded();
  await recordLiveEvidence(
    evidenceFrames,
    page,
    `${evidenceSlug}-03-result-awaiting-decision.jpg`,
  );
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
  evidenceSlug: LiveEvidenceScenario,
  evidenceFrames: LiveEvidenceFrame[],
) {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  // The receipt is portaled into the shell's Ledger drawer. Looking for it
  // inside the workspace used to pass only during the portal-host mount race.
  const ledgerToggle = page.getByRole("button", { name: "Ledger", exact: true });
  if ((await ledgerToggle.getAttribute("aria-expanded")) !== "true") {
    await ledgerToggle.click();
  }
  await expect(ledgerToggle).toHaveAttribute("aria-expanded", "true");
  const ledger = page.getByRole("region", { name: "Run ledger" });
  const copy = ledger.getByRole("button", { name: "Copy Run Receipt" });
  await copy.scrollIntoViewIfNeeded();
  await expect(copy).toBeVisible();
  await recordLiveEvidence(
    evidenceFrames,
    page,
    `${evidenceSlug}-04-receipt-ledger.jpg`,
  );
  await copy.click();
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
  process.env.GIMPSHOP_AGENT_LIVE_BROWSER_EVAL !== "1" ||
    process.env.GIMPSHOP_AGENT_LIVE_EXACT_WRAPPER !== "1",
  "Run only through the exact-title live evaluation wrapper.",
);

const opacityLiveTest =
  process.env.GIMPSHOP_AGENT_LIVE_EXACT_TITLE === OPACITY_TEST_TITLE
    ? test
    : test.skip;
opacityLiveTest(OPACITY_TEST_TITLE, async ({
  page,
}, testInfo) => {
  const evidenceFrames: LiveEvidenceFrame[] = [];
  await assertLiveEvidenceScenarioIsFresh("opacity-42");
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
    "opacity-42",
    evidenceFrames,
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
  const score = await compactReceiptScore(
    page,
    workspace,
    "opacity-42",
    evidenceFrames,
  );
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
  if (LIVE_EVIDENCE_DIRECTORY) {
    console.log(JSON.stringify({
      classification: "live-browser-evidence",
      companionTurnPosts: transport.companionTurnPosts,
      scenario: "opacity-42",
      upstreamGeminiDispatches: transport.upstreamGeminiDispatches,
    }));
  }
  await commitLiveEvidenceScenario("opacity-42", evidenceFrames);
});

const flipLiveTest =
  process.env.GIMPSHOP_AGENT_LIVE_EXACT_TITLE === FLIP_TEST_TITLE
    ? test
    : test.skip;
flipLiveTest(FLIP_TEST_TITLE, async ({
  page,
}, testInfo) => {
  const evidenceFrames: LiveEvidenceFrame[] = [];
  await assertLiveEvidenceScenarioIsFresh("flip-horizontal");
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
    "flip-horizontal",
    evidenceFrames,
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
  const score = await compactReceiptScore(
    page,
    workspace,
    "flip-horizontal",
    evidenceFrames,
  );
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
  if (LIVE_EVIDENCE_DIRECTORY) {
    console.log(JSON.stringify({
      classification: "live-browser-evidence",
      companionTurnPosts: transport.companionTurnPosts,
      scenario: "flip-horizontal",
      upstreamGeminiDispatches: transport.upstreamGeminiDispatches,
    }));
  }
  await commitLiveEvidenceScenario("flip-horizontal", evidenceFrames);
});

const gaussianBlurLiveTest =
  process.env.GIMPSHOP_AGENT_LIVE_EXACT_TITLE === GAUSSIAN_BLUR_TEST_TITLE
    ? test
    : test.skip;
gaussianBlurLiveTest(GAUSSIAN_BLUR_TEST_TITLE, async ({
  page,
}, testInfo) => {
  const evidenceFrames: LiveEvidenceFrame[] = [];
  await assertLiveEvidenceScenarioIsFresh("gaussian-blur-2");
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
    "gaussian-blur-2",
    evidenceFrames,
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
  const score = await compactReceiptScore(
    page,
    workspace,
    "gaussian-blur-2",
    evidenceFrames,
  );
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
  if (LIVE_EVIDENCE_DIRECTORY) {
    console.log(JSON.stringify({
      classification: "live-browser-evidence",
      companionTurnPosts: transport.companionTurnPosts,
      scenario: "gaussian-blur-2",
      upstreamGeminiDispatches: transport.upstreamGeminiDispatches,
    }));
  }
  await commitLiveEvidenceScenario("gaussian-blur-2", evidenceFrames);
});

/**
 * Static no-go sentinel. ADR 0021's accepted Plan-scoped parameter authority
 * needs an explicit retain-or-tighten decision and provider-free adversarial
 * proof before this title may enter the strict billed wrapper allowlist.
 * Keeping an empty skipped test makes broad-suite discovery honest without
 * leaving a remotely active probe or an unrelated expected-failure mask.
 */
test.skip(
  "live Gemini proposes a well-formed operation-named plan for a composite goal",
  async () => undefined,
);
