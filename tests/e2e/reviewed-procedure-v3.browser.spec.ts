import { expect, test, type Locator, type Page } from "@playwright/test";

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

interface MountedState {
  readonly history: number;
  readonly jobs: number;
  readonly revision: number;
  readonly visible: boolean | null;
}

function procedureV3Json(): string {
  return JSON.stringify({
    version: "agent-procedure-v3",
    title: "Reviewed two-step visibility",
    policy: {
      review: "after-every-mutation",
      assertionFailure: "stop-for-review",
    },
    roles: [{ key: "subject", label: "Subject art", accepts: ["raster"] }],
    targetSets: [],
    body: [
      {
        kind: "call",
        id: "hide-subject",
        title: "Hide subject",
        tool: "gimpshop.set_layer_properties",
        target: { kind: "role", role: "subject" },
        args: { visible: false },
      },
      {
        kind: "call",
        id: "show-subject",
        title: "Show subject",
        tool: "gimpshop.set_layer_properties",
        target: { kind: "role", role: "subject" },
        args: { visible: true },
      },
    ],
  });
}

function noOpProcedureV3Json(): string {
  return JSON.stringify({
    version: "agent-procedure-v3",
    title: "Reviewed no-op proof",
    policy: {
      review: "after-every-mutation",
      assertionFailure: "stop-for-review",
    },
    roles: [{ key: "subject", label: "Subject art", accepts: ["raster"] }],
    targetSets: [],
    body: [
      {
        kind: "call",
        id: "already-visible",
        title: "Keep subject visible",
        tool: "gimpshop.set_layer_properties",
        target: { kind: "role", role: "subject" },
        args: { visible: true },
      },
    ],
  });
}

async function closeRemoteAndCompanionRequests(
  page: Page,
): Promise<() => Readonly<{ companion: number; remote: number }>> {
  let companion = 0;
  let remote = 0;
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname !== "127.0.0.1" && url.hostname !== "localhost") {
      remote += 1;
      return route.abort("blockedbyclient");
    }
    if (
      url.pathname.startsWith(LOCAL_AI_PREFIX) &&
      url.pathname !== LOCAL_AI_PREFIX + "agent/status"
    ) {
      companion += 1;
      return route.abort("blockedbyclient");
    }
    await route.continue();
  });
  return () => ({ companion, remote });
}

async function editorAndJobsState(page: Page): Promise<MountedState> {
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
      visible: state.document?.layers[0]?.visible ?? null,
    };
  });
}

async function openV3Document(page: Page, name: string): Promise<void> {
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

async function openV3(
  page: Page,
  name: string,
  procedureJson = procedureV3Json(),
): Promise<Locator> {
  await openV3Document(page, name);
  let workspace: Locator;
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
  await procedure
    .getByRole("textbox", { name: "Reviewed procedure JSON" })
    .fill(procedureJson);
  await procedure
    .getByRole("button", { name: "Review Imported Procedure" })
    .click();
  await expect(procedure).toHaveAttribute(
    "data-agent-procedure-version",
    "agent-procedure-v3",
  );
  await expect(procedure).toHaveAttribute(
    "data-agent-procedure-v3-status",
    "binding",
  );
  return procedure;
}

async function bindAndPrepare(procedure: Locator): Promise<void> {
  await procedure
    .getByRole("combobox", { name: "Bind Subject art" })
    .selectOption({ index: 1 });
  await procedure.getByRole("button", { name: "Bind Roles" }).click();
  await expect(procedure).toHaveAttribute(
    "data-agent-procedure-v3-status",
    "ready",
  );
  await procedure
    .getByRole("button", { name: "Prepare Exact Preview" })
    .click();
  await expect(procedure).toHaveAttribute(
    "data-agent-procedure-v3-status",
    "preview-ready",
  );
  await expect(
    procedure.getByRole("img", { name: "Exact local procedure preview" }),
  ).toBeVisible();
}

test("mounted V3 performs two native mutations with fresh one-use reviews and a final preview", async ({
  page,
}) => {
  const errors = collectBrowserErrors(page);
  const requestCounts = await closeRemoteAndCompanionRequests(page);
  const procedure = await openV3(page, "V3 mounted execution proof");
  const before = await editorAndJobsState(page);
  expect(before.jobs).toBe(0);
  expect(before.visible).toBe(true);
  await bindAndPrepare(procedure);

  const firstRun = procedure.getByRole("button", {
    name: "Run Until Next Review",
  });
  await expect(firstRun).toBeEnabled();
  await firstRun.click();
  await expect(procedure).toHaveAttribute(
    "data-agent-procedure-v3-status",
    "review-required",
  );
  await expect
    .poll(() => editorAndJobsState(page))
    .toEqual({
      ...before,
      history: before.history + 1,
      revision: before.revision + 1,
      visible: false,
    });
  await expect(
    procedure.getByRole("button", { name: "Revert Native Edit" }),
  ).toBeVisible();

  await procedure
    .getByRole("button", { name: "Prepare Exact Preview" })
    .click();
  await expect(procedure).toHaveAttribute(
    "data-agent-procedure-v3-status",
    "preview-ready",
  );
  const continueButton = procedure.getByRole("button", {
    name: "Keep Result & Continue",
  });
  await expect(continueButton).toBeEnabled();
  await continueButton.click();
  await expect(procedure).toHaveAttribute(
    "data-agent-procedure-v3-status",
    "review-required",
  );
  await expect
    .poll(() => editorAndJobsState(page))
    .toEqual({
      ...before,
      history: before.history + 2,
      revision: before.revision + 2,
      visible: true,
    });

  await procedure
    .getByRole("button", { name: "Prepare Exact Preview" })
    .click();
  await procedure
    .getByRole("button", { name: "Keep Result & Continue" })
    .click();
  await expect(procedure).toHaveAttribute(
    "data-agent-procedure-v3-status",
    "complete",
  );
  await expect(
    procedure.getByRole("img", {
      name: "Final exact local procedure preview",
    }),
  ).toBeVisible();
  await expect
    .poll(() => editorAndJobsState(page))
    .toEqual({
      ...before,
      history: before.history + 2,
      revision: before.revision + 2,
      visible: true,
    });
  expect(requestCounts()).toEqual({ companion: 0, remote: 0 });
  errors.assertClean();
});

test("mounted V3 Revert uses the exact native History command and fails closed after History drift", async ({
  page,
}) => {
  const errors = collectBrowserErrors(page);
  const requestCounts = await closeRemoteAndCompanionRequests(page);
  const procedure = await openV3(page, "V3 native revert proof");
  const before = await editorAndJobsState(page);
  expect(before.jobs).toBe(0);
  await bindAndPrepare(procedure);
  await procedure
    .getByRole("button", { name: "Run Until Next Review" })
    .click();
  const revert = procedure.getByRole("button", { name: "Revert Native Edit" });
  await expect(revert).toBeVisible();
  await procedure
    .getByRole("button", { name: "Prepare Exact Preview" })
    .click();
  await expect(procedure).toHaveAttribute(
    "data-agent-procedure-v3-status",
    "preview-ready",
  );
  await expect(revert).toBeVisible();
  await revert.click();
  await expect.poll(() => editorAndJobsState(page)).toEqual(before);
  await expect(
    procedure.getByRole("button", { name: "Bind Roles" }),
  ).toBeEnabled();

  await bindAndPrepare(procedure);
  await procedure
    .getByRole("button", { name: "Run Until Next Review" })
    .click();
  await expect(revert).toBeVisible();
  await page.evaluate(async () => {
    const editor = await import("/src/state/editorStore.ts");
    const history = editor.useEditorStore.getState().history;
    editor.useEditorStore.setState({
      history: {
        ...history,
        undoStack: [...history.undoStack],
        redoStack: [...history.redoStack],
      },
    });
  });
  await revert.click();
  await expect(procedure).toHaveAttribute(
    "data-agent-procedure-v3-status",
    "attention-required",
  );
  await expect(procedure.getByRole("status")).toContainText(
    "exact document, checkpoint, or History witness changed",
  );
  await expect(procedure).toHaveAttribute(
    "data-agent-procedure-v3-checkpoint",
    "retained",
  );
  expect((await editorAndJobsState(page)).jobs).toBe(0);
  expect(requestCounts()).toEqual({ companion: 0, remote: 0 });
  errors.assertClean();
});

test("mounted V3 invalidates an ABA preview and settles Stop after native publication", async ({
  page,
}) => {
  const errors = collectBrowserErrors(page);
  const requestCounts = await closeRemoteAndCompanionRequests(page);
  const procedure = await openV3(page, "V3 ABA and Stop proof");
  expect((await editorAndJobsState(page)).jobs).toBe(0);
  await bindAndPrepare(procedure);
  const run = procedure.getByRole("button", { name: "Run Until Next Review" });
  await expect(run).toBeEnabled();
  await page.evaluate(async () => {
    const editor = await import("/src/state/editorStore.ts");
    const original = editor.useEditorStore.getState().document;
    if (!original) throw new Error("Document unavailable.");
    editor.useEditorStore.setState({ document: { ...original } });
    editor.useEditorStore.setState({ document: original });
  });
  await expect(run).toBeDisabled();
  await expect(
    procedure.getByRole("button", { name: "Bind Roles" }),
  ).toBeEnabled();

  await bindAndPrepare(procedure);
  const beforeStop = await editorAndJobsState(page);
  expect(beforeStop.jobs).toBe(0);
  await page.evaluate(() => {
    const subtle = crypto.subtle;
    const original = subtle.digest.bind(subtle);
    let releaseGate: (() => void) | null = null;
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    const state = window as unknown as Record<string, unknown>;
    state.__v3DigestGateSeen = false;
    state.__v3ReleaseDigestGate = () => releaseGate?.();
    Object.defineProperty(subtle, "digest", {
      configurable: true,
      value: async (...args: Parameters<SubtleCrypto["digest"]>) => {
        const output = await original(...args);
        if (state.__v3DigestGateSeen !== true) {
          state.__v3DigestGateSeen = true;
          await gate;
        }
        return output;
      },
    });
  });
  await run.click();
  await expect
    .poll(() => editorAndJobsState(page))
    .toMatchObject({
      revision: beforeStop.revision + 1,
      visible: false,
    });
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as unknown as Record<string, unknown>).__v3DigestGateSeen,
      ),
    )
    .toBe(true);
  const stop = procedure.getByRole("button", { name: "Stop" });
  await expect(stop).toBeEnabled();
  await stop.click();
  await page.evaluate(() => {
    const release = (window as unknown as Record<string, unknown>)
      .__v3ReleaseDigestGate;
    if (typeof release === "function") release();
  });
  await expect(procedure).toHaveAttribute(
    "data-agent-procedure-v3-status",
    "review-required",
  );
  await expect(procedure.getByRole("status")).toContainText(
    "Stop settled after a proven native edit",
  );
  await expect(procedure).toHaveAttribute(
    "data-agent-procedure-v3-checkpoint",
    "retained",
  );
  expect((await editorAndJobsState(page)).jobs).toBe(0);
  expect(requestCounts()).toEqual({ companion: 0, remote: 0 });
  errors.assertClean();
});

test("mounted V3 recovers to fresh role binding after a native semantic no-op", async ({
  page,
}) => {
  const errors = collectBrowserErrors(page);
  const requestCounts = await closeRemoteAndCompanionRequests(page);
  const procedure = await openV3(
    page,
    "V3 no-op recovery proof",
    noOpProcedureV3Json(),
  );
  const before = await editorAndJobsState(page);
  expect(before).toMatchObject({ jobs: 0, visible: true });
  await bindAndPrepare(procedure);
  await procedure
    .getByRole("button", { name: "Run Until Next Review" })
    .click();
  await expect(procedure).toHaveAttribute(
    "data-agent-procedure-v3-status",
    "binding",
  );
  await expect(
    procedure.getByRole("button", { name: "Bind Roles" }),
  ).toBeEnabled();
  await expect.poll(() => editorAndJobsState(page)).toEqual(before);
  expect(requestCounts()).toEqual({ companion: 0, remote: 0 });
  errors.assertClean();
});

test("mounted V3 rejects a final preview whose exact document drifts during digest", async ({
  page,
}) => {
  const errors = collectBrowserErrors(page);
  const requestCounts = await closeRemoteAndCompanionRequests(page);
  const procedure = await openV3(page, "V3 final preview drift proof");
  expect((await editorAndJobsState(page)).jobs).toBe(0);
  await bindAndPrepare(procedure);
  await procedure
    .getByRole("button", { name: "Run Until Next Review" })
    .click();
  await expect(procedure).toHaveAttribute(
    "data-agent-procedure-v3-status",
    "review-required",
  );
  await procedure
    .getByRole("button", { name: "Prepare Exact Preview" })
    .click();
  await procedure
    .getByRole("button", { name: "Keep Result & Continue" })
    .click();
  await expect(procedure).toHaveAttribute(
    "data-agent-procedure-v3-status",
    "review-required",
  );
  await procedure
    .getByRole("button", { name: "Prepare Exact Preview" })
    .click();

  await page.evaluate(() => {
    const subtle = crypto.subtle;
    const original = subtle.digest.bind(subtle);
    let releaseGate: (() => void) | null = null;
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    const state = window as unknown as Record<string, unknown>;
    state.__v3FinalDigestGateSeen = false;
    state.__v3ReleaseFinalDigestGate = () => releaseGate?.();
    Object.defineProperty(subtle, "digest", {
      configurable: true,
      value: async (...args: Parameters<SubtleCrypto["digest"]>) => {
        const input = args[1];
        const bytes = ArrayBuffer.isView(input)
          ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
          : input instanceof ArrayBuffer
            ? new Uint8Array(input)
            : null;
        const isFinalPreviewDigest =
          bytes &&
          new TextDecoder()
            .decode(bytes)
            .includes("gimpshop/review-witness/v3");
        const output = await original(...args);
        if (isFinalPreviewDigest && state.__v3FinalDigestGateSeen !== true) {
          state.__v3FinalDigestGateSeen = true;
          await gate;
        }
        return output;
      },
    });
  });
  await procedure
    .getByRole("button", { name: "Keep Result & Continue" })
    .click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as Record<string, unknown>)
            .__v3FinalDigestGateSeen,
      ),
    )
    .toBe(true);
  await page.evaluate(async () => {
    const editor = await import("/src/state/editorStore.ts");
    const current = editor.useEditorStore.getState().document;
    if (!current) throw new Error("Document unavailable.");
    editor.useEditorStore.setState({ document: { ...current } });
    const release = (window as unknown as Record<string, unknown>)
      .__v3ReleaseFinalDigestGate;
    if (typeof release === "function") release();
  });
  await expect(procedure).toHaveAttribute(
    "data-agent-procedure-v3-status",
    /^(?:attention-required|binding)$/,
  );
  await expect(
    procedure.getByRole("img", { name: "Final exact local procedure preview" }),
  ).toHaveCount(0);
  await expect(
    procedure.getByRole("button", { name: "Bind Roles" }),
  ).toBeEnabled();
  expect((await editorAndJobsState(page)).jobs).toBe(0);
  expect(requestCounts()).toEqual({ companion: 0, remote: 0 });
  errors.assertClean();
});

test("mounted V3 clears prior Revert authority when a later checkpoint settlement drifts", async ({
  page,
}) => {
  const errors = collectBrowserErrors(page);
  const requestCounts = await closeRemoteAndCompanionRequests(page);
  const procedure = await openV3(page, "V3 settlement drift proof");
  const before = await editorAndJobsState(page);
  expect(before.jobs).toBe(0);
  await bindAndPrepare(procedure);
  await procedure
    .getByRole("button", { name: "Run Until Next Review" })
    .click();
  await expect(procedure).toHaveAttribute(
    "data-agent-procedure-v3-status",
    "review-required",
  );
  await procedure
    .getByRole("button", { name: "Prepare Exact Preview" })
    .click();
  await expect(procedure).toHaveAttribute(
    "data-agent-procedure-v3-status",
    "preview-ready",
  );
  const beforeSecond = await editorAndJobsState(page);
  expect(beforeSecond).toMatchObject({
    revision: before.revision + 1,
    visible: false,
    jobs: 0,
  });
  await page.evaluate(() => {
    const subtle = crypto.subtle;
    const original = subtle.digest.bind(subtle);
    let releaseGate: (() => void) | null = null;
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    const state = window as unknown as Record<string, unknown>;
    state.__v3SettlementDigestGateSeen = false;
    state.__v3ReleaseSettlementDigestGate = () => releaseGate?.();
    Object.defineProperty(subtle, "digest", {
      configurable: true,
      value: async (...args: Parameters<SubtleCrypto["digest"]>) => {
        const input = args[1];
        const bytes = ArrayBuffer.isView(input)
          ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
          : input instanceof ArrayBuffer
            ? new Uint8Array(input)
            : null;
        const digestInput = bytes ? new TextDecoder().decode(bytes) : "";
        const isSecondMutationReceipt =
          digestInput.includes("gimpshop/receipt/v3") &&
          digestInput.includes('"kind":"mutation"') &&
          digestInput.includes('"nodeId":"show-subject"');
        const output = await original(...args);
        if (
          isSecondMutationReceipt &&
          state.__v3SettlementDigestGateSeen !== true
        ) {
          state.__v3SettlementDigestGateSeen = true;
          await gate;
        }
        return output;
      },
    });
  });
  await procedure
    .getByRole("button", { name: "Keep Result & Continue" })
    .click();
  await expect
    .poll(() => editorAndJobsState(page))
    .toMatchObject({ revision: beforeSecond.revision + 1, visible: true });
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as Record<string, unknown>)
            .__v3SettlementDigestGateSeen,
      ),
    )
    .toBe(true);
  await page.evaluate(async () => {
    const editor = await import("/src/state/editorStore.ts");
    const state = editor.useEditorStore.getState();
    const layerId = state.document?.activeLayerId;
    if (!layerId) throw new Error("Active layer unavailable.");
    state.setLayerOpacity(layerId, 0.5);
    editor.useEditorStore.getState().undo();
    const release = (window as unknown as Record<string, unknown>)
      .__v3ReleaseSettlementDigestGate;
    if (typeof release === "function") release();
  });
  await expect(procedure).toHaveAttribute(
    "data-agent-procedure-v3-status",
    "attention-required",
  );
  await expect(procedure.getByRole("status")).toContainText(
    "Document or History changed while the native command settled",
  );
  await expect(
    procedure.getByRole("button", { name: "Bind Roles" }),
  ).toBeEnabled();
  await expect(
    procedure.getByRole("button", { name: "Prepare Exact Preview" }),
  ).toBeDisabled();
  expect((await editorAndJobsState(page)).jobs).toBe(0);
  expect(requestCounts()).toEqual({ companion: 0, remote: 0 });
  errors.assertClean();
});
