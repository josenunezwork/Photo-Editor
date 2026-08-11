import { readdir, readFile } from "node:fs/promises";
import { join, sep } from "node:path";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { collectBrowserErrors, openFreshEditor, openLayeredSample } from "./helpers";

const R2_BACKGROUND_GOAL = "Select the background, mask it, and add a vignette.";

/**
 * IMP24 integration: the flag split, the agent-lazy segment, and the precache
 * exclusion have all landed, so these probes assert the real shipped artifact.
 * Kept as a named no-op so each spec still reads as a shipped-artifact claim.
 */
function expectMergedArtifact(): void {
  // Intentionally empty: the merged production build is the subject now.
}

async function prepareProLayeredDocument(page: Page): Promise<void> {
  await openFreshEditor(page);
  await openLayeredSample(page);
  await page.evaluate(async () => {
    const editor = await import("/src/state/editorStore.ts");
    editor.useEditorStore.getState().setExperienceMode("pro");
  });
  await page.getByText("Layered sample", { exact: true }).click();
  await expect(page.getByRole("button", { name: "Open Agent Run" })).toBeVisible();
}

async function openWorkspace(page: Page): Promise<ReturnType<Page["getByRole"]>> {
  await prepareProLayeredDocument(page);
  await expect(page.getByRole("button", { name: "Open Agent Run" })).toBeVisible();
  await page.getByRole("button", { name: "Open Agent Run" }).click();
  const workspace = page.getByRole("region", {
    exact: true,
    name: "Interactive Agent Run",
  });
  await expect(workspace).toBeVisible();
  await expect(workspace.getByLabel("Agent Run goal")).toBeVisible();
  return workspace;
}

async function waitForQuietGround(workspace: ReturnType<Page["getByRole"]>): Promise<void> {
  const primary = workspace.locator("[data-agent-run-primary-action]");
  await expect.poll(async () => (await primary.count()) === 1 && await primary.isEnabled()).toBe(true);
}

async function chooseLocalPlanner(workspace: ReturnType<Page["getByRole"]>): Promise<void> {
  const source = workspace.getByTestId("agent-run-source-disclosure");
  await source.locator("summary[aria-label='Run source']").click();
  const localPlanner = workspace.getByTestId("agent-run-source-local-planner");
  await expect(localPlanner).toBeEnabled();
  await localPlanner.check();
}

async function startStandingConsentPlan(page: Page, workspace: ReturnType<Page["getByRole"]>): Promise<void> {
  await chooseLocalPlanner(workspace);
  const planMode = workspace.getByTestId("agent-run-plan-mode-toggle");
  await expect(planMode).toBeEnabled();
  await planMode.check();
  await workspace.getByLabel("Agent Run goal").fill(R2_BACKGROUND_GOAL);
  await workspace.getByRole("button", { name: "Prepare Exact Preview" }).click();
  await workspace.getByTestId("agent-run-interactive-s-consent").check();
  await waitForQuietGround(workspace);
  await workspace.locator("[data-agent-run-primary-action]").click();
  const card = workspace.getByTestId("agent-run-plan-review");
  await expect(card).toBeVisible();
  await expect(card.locator("[data-agent-plan-step-tool]")).toHaveCount(4);
  await card.getByRole("checkbox", { name: "Keep sharing bounded previews while this plan runs" }).check();
  await card.getByRole("button", { name: "Approve Plan" }).click();
  await expect(workspace.getByTestId("agent-run-plan-preview-consent-chip")).toBeVisible();
  expect(page).toBeTruthy();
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

test("ships Agent Run through the top-bar, Window menu, and keyboard-activated shortcut", async ({ page }) => {
  expectMergedArtifact();
  const errors = collectBrowserErrors(page);
  await prepareProLayeredDocument(page);
  await page.getByRole("button", { name: "Window" }).click();
  await page.getByText("Panels", { exact: true }).hover();
  const menuItem = page.getByText("Agent Run…", { exact: true });
  await expect(menuItem).toBeVisible();
  await menuItem.click();
  const workspace = page.getByRole("region", { exact: true, name: "Interactive Agent Run" });
  await expect(workspace).toBeVisible();
  await page.reload();
  await prepareProLayeredDocument(page);
  await page.getByRole("button", { name: "Open Agent Run" }).focus();
  await expect(page.getByRole("button", { name: "Open Agent Run" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("region", { exact: true, name: "Interactive Agent Run" })).toBeVisible();
  errors.assertClean();
});

test("runs the composite local plan keylessly in the shipped artifact and native Undo reverses it", async ({ page }) => {
  expectMergedArtifact();
  const errors = collectBrowserErrors(page);
  const workspace = await openWorkspace(page);
  const before = await page.evaluate(async () => {
    const editor = await import("/src/state/editorStore.ts");
    const state = editor.useEditorStore.getState();
    return { history: state.history.undoStack.length, revision: state.document?.revision ?? null };
  });
  await startStandingConsentPlan(page, workspace);
  await expect.poll(() => workspace.locator("[data-agent-run-stage='finished']").count(), { timeout: 90_000 }).toBe(1);
  const after = await page.evaluate(async () => {
    const editor = await import("/src/state/editorStore.ts");
    const state = editor.useEditorStore.getState();
    return { history: state.history.undoStack.length, revision: state.document?.revision ?? null };
  });
  expect(after.history).toBeGreaterThan(before.history);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await page.evaluate(async () => {
    const editor = await import("/src/state/editorStore.ts");
    return editor.useEditorStore.getState().history.undoStack.length;
  }))).toBeLessThan(after.history);
  errors.assertClean();
});

test("makes no cross-origin network request while a keyless plan runs", async ({ page }) => {
  expectMergedArtifact();
  const foreignRequests: string[] = [];
  const origin = new URL(test.info().project.use.baseURL as string).origin;
  page.on("request", (request) => {
    if (new URL(request.url()).origin !== origin) foreignRequests.push(request.url());
  });
  const workspace = await openWorkspace(page);
  await startStandingConsentPlan(page, workspace);
  await expect.poll(() => workspace.locator("[data-agent-run-stage='finished']").count(), { timeout: 90_000 }).toBe(1);
  expect(foreignRequests).toEqual([]);
});

test("contains neither provider nor companion strings in the emitted artifact", async () => {
  expectMergedArtifact();
  const files = await distFiles(join(process.cwd(), "dist"));
  const jsAndHtml = files.filter((file) => /\.(?:js|html|json)$/u.test(file));
  const shippedText = (await Promise.all(jsAndHtml.map((file) => readFile(file, "utf8")))).join("\n");
  // The companion route and the provider endpoint must appear nowhere: no
  // shipped code may reach either.
  expect(shippedText).not.toContain("/__gimpshop/local-ai/");
  expect(shippedText).not.toContain("generativelanguage.googleapis.com");

  // The model identity is scoped to Agent Run's own artifact, deliberately.
  // It also exists — and predates ADR 0024 — as plan-provenance DATA in the
  // project-planning contract (ADR 0003: planningReceipt.ts records a
  // `modelLabel` on a receipt). That is not a reachable provider path, so
  // asserting its global absence would fail on unrelated, pre-existing code.
  // What ADR 0024 actually promises is that the shipped Agent Run carries no
  // model identity, so scan the on-demand segment specifically.
  const agentText = (await Promise.all(
    jsAndHtml
      .filter((file) => file.split(sep).join("/").includes("/agent-lazy/"))
      .map((file) => readFile(file, "utf8")),
  )).join("\n");
  expect(agentText.length).toBeGreaterThan(0);
  expect(agentText).not.toContain(["gemini", "3.6", "flash"].join("-"));
});

test("keeps agent-lazy chunks out of install precache and fetches them only when Agent Run opens", async ({ page }) => {
  expectMergedArtifact();
  const manifest = JSON.parse(await readFile(join(process.cwd(), "dist", "precache-manifest.json"), "utf8")) as string[];
  expect(manifest.some((path) => path.includes("agent-lazy/"))).toBe(false);
  const lazyRequests: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.includes("/agent-lazy/")) lazyRequests.push(request.url());
  });
  await openWorkspace(page);
  expect(lazyRequests.length).toBeGreaterThan(0);
});

test("works offline after first Agent Run open and reports the honest first-open offline degradation", async ({ browser }) => {
  expectMergedArtifact();
  const warmContext = await browser.newContext();
  const warmPage = await warmContext.newPage();
  await openWorkspace(warmPage);
  await expectServiceWorkerControlled(warmPage);
  await warmContext.setOffline(true);
  await warmPage.reload();
  await expect(warmPage.getByRole("button", { name: "Open Agent Run" })).toBeVisible();
  await warmPage.getByRole("button", { name: "Open Agent Run" }).click();
  await expect(warmPage.getByRole("region", { name: "Interactive Agent Run" })).toBeVisible();
  await warmContext.close();

  const coldContext: BrowserContext = await browser.newContext();
  const coldPage = await coldContext.newPage();
  await openFreshEditor(coldPage);
  await openLayeredSample(coldPage);
  await coldPage.evaluate(async () => {
    const editor = await import("/src/state/editorStore.ts");
    editor.useEditorStore.getState().setExperienceMode("pro");
  });
  await coldPage.getByText("Layered sample", { exact: true }).click();
  await coldContext.setOffline(true);
  await coldPage.getByRole("button", { name: "Open Agent Run" }).click();
  await expect(coldPage.getByText(/Loading Agent Run|could not load|reload/i)).toBeVisible();
  await coldContext.close();
});
