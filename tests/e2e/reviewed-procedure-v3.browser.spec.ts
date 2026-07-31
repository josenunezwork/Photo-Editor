import { expect, test, type Page } from "@playwright/test";

import { collectBrowserErrors, openFreshEditor } from "./helpers";

const LOCAL_AI_PREFIX = "/__gimpshop/local-ai/";

interface AutomationWindow extends Window {
  gimpshopAutomation?: {
    createBlankDocument: (payload: {
      height: number;
      name: string;
      width: number;
    }) => Promise<unknown>;
  };
}

function procedureV3Json(): string {
  return JSON.stringify({
    version: "agent-procedure-v3",
    title: "Normalize symbolic tonal consistency",
    policy: {
      review: "after-every-mutation",
      assertionFailure: "stop-for-review",
    },
    roles: [
      { key: "subject", label: "Subject art", accepts: ["raster"] },
      { key: "reference", label: "Reference art", accepts: ["raster"] },
    ],
    targetSets: [
      {
        key: "review-set",
        label: "Review set",
        roles: ["subject", "reference"],
      },
    ],
    body: [
      {
        kind: "inspect",
        id: "measure-before",
        title: "Measure contrast",
        bind: "before",
        tool: "gimpshop.inspect_image",
        args: { scope: "document", metrics: ["contrast"] },
      },
      {
        kind: "foreach",
        id: "each-reviewed-role",
        title: "Review every symbolic role",
        targetSet: "review-set",
        as: "item",
        body: [
          {
            kind: "if",
            id: "contrast-decision",
            title: "Choose normalized properties",
            when: {
              op: "lt",
              left: {
                kind: "inspection-value",
                variable: "before",
                metric: "contrast",
                field: "p01ToP99",
              },
              right: { kind: "basis-points", value: 5000 },
            },
            then: [
              {
                kind: "call",
                id: "raise-opacity",
                title: "Raise opacity",
                tool: "gimpshop.set_layer_properties",
                target: { kind: "loop-target", variable: "item" },
                args: { opacityBps: 10000, visible: true },
                postcondition: {
                  id: "verify-raised-opacity",
                  bind: "after-raised-opacity",
                  inspect: { scope: "document", metrics: ["contrast"] },
                  assert: {
                    op: "gte",
                    left: {
                      kind: "inspection-value",
                      variable: "after-raised-opacity",
                      metric: "contrast",
                      field: "p01ToP99",
                    },
                    right: { kind: "basis-points", value: 5000 },
                  },
                  onFailure: "stop-for-review",
                },
              },
            ],
            else: [
              {
                kind: "call",
                id: "keep-visible",
                title: "Keep visible",
                tool: "gimpshop.set_layer_properties",
                target: { kind: "loop-target", variable: "item" },
                args: { visible: true },
              },
            ],
          },
        ],
      },
    ],
  });
}

async function closeRemoteAndCompanionRequests(
  page: Page,
): Promise<() => Readonly<{ companion: number; remote: number }>> {
  let companion = 0;
  let remote = 0;
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.hostname !== "127.0.0.1" && url.hostname !== "localhost")
      remote += 1;
  });
  await page.route("**" + LOCAL_AI_PREFIX + "**", async (route) => {
    const url = new URL(route.request().url());
    if (!url.pathname.startsWith(LOCAL_AI_PREFIX)) return route.continue();
    // The mounted Agent Run shell performs a local readiness probe. It is a
    // query-only health check, not a provider turn; keep the real response in
    // place while the audit proves that no proposal/companion action occurs.
    if (url.pathname === LOCAL_AI_PREFIX + "agent/status")
      return route.continue();
    companion += 1;
    await route.abort("blockedbyclient");
  });
  return () => ({ companion, remote });
}

async function editorAndJobsState(
  page: Page,
): Promise<Readonly<{ history: number; jobs: number; revision: number }>> {
  return page.evaluate(async () => {
    const [editor, jobs] = await Promise.all([
      import("/src/state/editorStore.ts"),
      import("/src/state/automationJobsStore.ts"),
    ]);
    const state = editor.useEditorStore.getState();
    return {
      history: state.history.undoStack.length,
      jobs: jobs.useAutomationJobsStore.getState().jobs.length,
      revision: state.document?.revision ?? -1,
    };
  });
}

async function openV3AuditDocument(page: Page, name: string): Promise<void> {
  await openFreshEditor(page);
  await page.evaluate(async (documentName) => {
    const editor = await import("/src/state/editorStore.ts");
    editor.useEditorStore.getState().setExperienceMode("pro");
    const api = (window as AutomationWindow).gimpshopAutomation;
    if (!api) throw new Error("Automation bridge unavailable.");
    await api.createBlankDocument({
      height: 96,
      name: documentName,
      width: 128,
    });
  }, name);
  const restore = page.getByRole("dialog", { name: "Restore previous tabs?" });
  // Recovery discovery is asynchronous on a narrow viewport. Wait briefly
  // for the real dialog before selecting the freshly created document; an
  // immediate isVisible() can race the modal mount and leave the shell in
  // Essentials with the Agent Run trigger inaccessible.
  await restore
    .waitFor({ state: "visible", timeout: 2_000 })
    .catch(() => undefined);
  if (await restore.isVisible()) {
    await restore.getByRole("button", { name: "Discard" }).click();
    await expect(restore).toBeHidden();
  }
  await page.getByText(name, { exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-experience", "pro");
}

async function openV3Audit(page: Page): Promise<ReturnType<Page["getByRole"]>> {
  await openV3AuditDocument(page, "V3 audit responsive proof");
  let workspace: ReturnType<Page["getByRole"]>;
  const narrowInspector = page.getByRole("button", {
    name: "Open Inspector drawer",
  });
  if (await narrowInspector.isVisible()) {
    await narrowInspector.click();
    const sheet = page.locator('[data-narrow-panel-sheet="open"]');
    await expect(sheet).toBeVisible();
    const automation = sheet.getByRole("button", { name: "Automation" });
    if ((await automation.getAttribute("aria-expanded")) !== "true")
      await automation.click();
    await expect(automation).toHaveAttribute("aria-expanded", "true");
    // AppShell keeps a hidden desktop Agent Run subtree mounted for state
    // continuity. Scope narrow assertions to the visible sheet instance.
    workspace = sheet.getByRole("region", { name: "Agent Run" });
  } else {
    await page.getByRole("button", { name: /Automation panel/u }).click();
    workspace = page.getByRole("region", { name: "Agent Run" });
  }
  await expect(workspace).toBeVisible();
  await workspace.getByRole("tab", { name: "Reviewed Procedure" }).click();
  const procedure = workspace.getByRole("region", {
    name: "Reviewed Procedure",
  });
  await expect(procedure).toBeVisible();
  await procedure
    .getByRole("textbox", { name: "Reviewed procedure JSON" })
    .fill(procedureV3Json());
  await procedure
    .getByRole("button", { name: "Review Imported Procedure" })
    .click();
  await expect(procedure).toHaveAttribute(
    "data-agent-procedure-version",
    "agent-procedure-v3",
  );
  await expect(
    procedure.locator(
      ":scope[data-agent-procedure-v3-audit], [data-agent-procedure-v3-audit]",
    ),
  ).toBeVisible();
  return procedure;
}

test("V3 renders an expanded symbolic audit while retaining no local execution authority", async ({
  page,
}) => {
  const errors = collectBrowserErrors(page);
  const requestCounts = await closeRemoteAndCompanionRequests(page);
  await openV3AuditDocument(page, "V3 audit authority proof");
  const before = await editorAndJobsState(page);
  const automationPanel = page.getByRole("button", {
    name: /Automation panel/u,
  });
  await automationPanel.click();
  const workspace = page.getByRole("region", { name: "Agent Run" });
  await workspace.getByRole("tab", { name: "Reviewed Procedure" }).click();
  const procedure = workspace.getByRole("region", {
    name: "Reviewed Procedure",
  });
  await procedure
    .getByRole("textbox", { name: "Reviewed procedure JSON" })
    .fill(procedureV3Json());
  await procedure
    .getByRole("button", { name: "Review Imported Procedure" })
    .click();

  await expect(procedure).toContainText("Normalize symbolic tonal consistency");
  await expect(procedure).toContainText("Symbolic Roles");
  await expect(procedure).toContainText("Subject art");
  await expect(procedure).toContainText("Reference art");
  await expect(procedure).toContainText("Target Sets");
  await expect(procedure).toContainText("Review set");
  await expect(procedure).toContainText(
    /subject.*reference|reference.*subject/u,
  );
  await expect(procedure).toContainText("Compiled Primitives");
  await expect(procedure).toContainText("Canonical Args");
  await expect(procedure).toContainText('{"opacityBps":10000,"visible":true}');
  await expect(procedure).toContainText('{"visible":true}');
  await expect(procedure).toContainText("Expanded Instructions and Branches");
  await expect(procedure).toContainText("each-reviewed-role");
  await expect(procedure).toContainText("2 expanded iterations");
  await expect(procedure).toContainText("contrast-decision");
  await expect(procedure).toContainText("Then");
  await expect(procedure).toContainText("Else");
  await expect(procedure).toContainText("Inspection Binds");
  await expect(procedure).toContainText(/before.*contrast|contrast.*before/u);
  await expect(procedure).toContainText(
    /after-raised-opacity.*contrast|contrast.*after-raised-opacity/u,
  );
  await expect(procedure).toContainText("Assertions");
  await expect(procedure).toContainText("stop-for-review");
  await expect(procedure).toContainText("Worst-Case Bounds");
  await expect(procedure).toContainText(
    /executions.*mutations.*inspections.*instructions/u,
  );
  await expect(procedure).toContainText("Source Digest:");
  await expect(procedure).toContainText("Execution Digest:");
  await expect(
    procedure.locator('[aria-label="Audit-Only Boundary"]'),
  ).toBeVisible();
  await expect(procedure).toContainText(
    "Procedure V3 execution is not enabled in this release.",
  );
  await expect(procedure).toContainText(
    "does not bind roles, prepare a preview, acquire execution authority",
  );

  await expect(
    procedure.getByRole("button", {
      name: /bind|preview|run|execute|submit|import/i,
    }),
  ).toHaveCount(0);
  await expect(procedure.getByRole("checkbox")).toHaveCount(0);
  await expect(procedure.locator("[data-agent-procedure-receipt]")).toHaveCount(
    0,
  );
  await expect.poll(() => editorAndJobsState(page)).toEqual(before);
  expect(requestCounts()).toEqual({ companion: 0, remote: 0 });
  errors.assertClean();
});

test("V3 audit remains horizontally contained and keyboard-reachable at 360 by 720 and 200% scale", async ({
  page,
  context,
}) => {
  const errors = collectBrowserErrors(page);
  const requestCounts = await closeRemoteAndCompanionRequests(page);
  await page.setViewportSize({ width: 360, height: 720 });
  const procedure = await openV3Audit(page);
  const cdp = await context.newCDPSession(page);
  await cdp.send("Emulation.setPageScaleFactor", { pageScaleFactor: 2 });
  const clear = procedure.getByRole("button", { name: "Clear Audit" });
  await clear.scrollIntoViewIfNeeded();
  await expect(clear).toBeInViewport();
  await clear.focus();
  await expect(clear).toBeFocused();
  const layout = await page.evaluate(() => ({
    clientWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
    procedureClientWidth:
      document.querySelector<HTMLElement>('[aria-label="Reviewed Procedure"]')
        ?.clientWidth ?? -1,
    procedureScrollWidth:
      document.querySelector<HTMLElement>('[aria-label="Reviewed Procedure"]')
        ?.scrollWidth ?? -1,
  }));
  expect(layout.clientWidth).toBe(360);
  expect(layout.scrollWidth).toBeLessThanOrEqual(layout.clientWidth);
  expect(layout.procedureScrollWidth).toBeLessThanOrEqual(
    layout.procedureClientWidth + 1,
  );
  expect(requestCounts()).toEqual({ companion: 0, remote: 0 });
  errors.assertClean();
});
