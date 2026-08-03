// @vitest-environment jsdom
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  AGENT_RUN_DISPATCH_CANCELLED,
  AGENT_RUN_DISPATCH_MIN_INTERVAL_MS,
  AGENT_RUN_OPERATIONAL_BUDGET,
  waitForAgentRunDispatchSlot,
} from "@/lib/automation/agent/agentRunBudget";
import {
  automationEditorStatus,
  type AutomationEditorStatus,
} from "@/lib/automation/recipe/status";
import { createBlankDocument, type Document } from "@/model/Document";
import { useEditorStore } from "@/state/editorStore";
import {
  CanvasActionsProvider,
  useCanvasActionsRegistry,
  type CanvasActions,
} from "@/ui/canvas/CanvasActionsContext";
import { TooltipProvider } from "@/ui/primitives/Tooltip";

const companion = vi.hoisted(() => ({
  getStatus: vi.fn(),
  requestTurn: vi.fn(),
}));
const localExecution = vi.hoisted(() => ({ execute: vi.fn() }));

vi.mock("@/lib/automation/provider/agentCompanion", () => ({
  getAgentCompanionStatus: companion.getStatus,
  requestAgentCompanionTurn: companion.requestTurn,
  AgentCompanionFailureError: class AgentCompanionFailureError extends Error {},
  isAgentCompanionFailureError: () => false,
}));

vi.mock("@/lib/automation/agent/agentLocalToolExecution", () => ({
  executeAgentLocalToolV1: localExecution.execute,
}));

vi.mock("@/lib/automation/core/index", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/automation/core/index")>()),
  sha256Blob: vi
    .fn()
    .mockResolvedValue(
      "8528211eaeb93d00621370ff4a5cd90e0e64b3af40c544b7de293fa8cd4c3fb6",
    ),
}));

import { AgentRunWorkspace } from "./AgentRunWorkspace";

type Deferred<T> = {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
};

function deferred<T>(): Deferred<T> {
  let resolvePromise: ((value: T) => void) | undefined;
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve;
  });
  return {
    promise,
    resolve: (value) => resolvePromise?.(value),
  };
}

function currentStatus(): AutomationEditorStatus {
  const state = useEditorStore.getState();
  return automationEditorStatus({
    activeTool: state.activeTool,
    backgroundColor: state.backgroundColor,
    builtInRecipeCount: 0,
    compareEffectsEnabled: state.compareEffectsEnabled,
    compareEffectsPeek: state.compareEffectsPeek,
    compareEffectsSplit: state.compareEffectsSplit,
    customRecipeCount: 0,
    dirty: state.dirty,
    document: state.document,
    experienceMode: state.experienceMode,
    foregroundColor: state.foregroundColor,
    history: state.history,
    savedProjectName: state.savedProjectName,
    showGuides: state.showGuides,
    snapToGuides: state.snapToGuides,
    viewport: state.viewport,
  });
}

function responseFor(
  request: {
    readonly observation: { readonly observationDigest: string };
    readonly runId: string;
    readonly turn: number;
  },
  proposal: unknown,
) {
  return {
    actionDigest: "a".repeat(64),
    actionId: `action-${request.turn}`,
    basedOnObservationDigest: request.observation.observationDigest,
    model: "gemini-3.6-flash",
    profile: "interactive-s",
    proposal,
    runId: request.runId,
    turn: request.turn,
    version: "agent-run-v1",
  };
}

function CanvasHarness({
  actions,
  children,
}: {
  readonly actions: CanvasActions;
  readonly children: ReactNode;
}) {
  const { setActions } = useCanvasActionsRegistry();
  useEffect(() => {
    setActions(actions);
    return () => setActions(null);
  }, [actions, setActions]);
  return <>{children}</>;
}

function canvasActions(): CanvasActions {
  const pngDataUrl =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL5HgAAAABJRU5ErkJggg==";
  const pngBytes = Uint8Array.from(
    atob(pngDataUrl.slice("data:image/png;base64,".length)),
    (character) => character.charCodeAt(0),
  );
  return {
    renderPrecision: "uint8",
    snapshotComposite: vi.fn(async () => ({
      blob: new Blob([pngBytes], { type: "image/png" }),
      dataUrl: pngDataUrl,
      height: 1,
      width: 1,
    })),
  } as unknown as CanvasActions;
}

function installDocument(): Document {
  const document = createBlankDocument(32, 32, "Mounted Agent Run");
  useEditorStore.getState().setDocument(document);
  return document;
}

function renderWorkspace(actions = canvasActions()) {
  return render(
    <TooltipProvider>
      <CanvasActionsProvider>
        <CanvasHarness actions={actions}>
          <AgentRunWorkspace executionAvailable />
        </CanvasHarness>
      </CanvasActionsProvider>
    </TooltipProvider>,
  );
}

async function prepareAndApprove(
  user: ReturnType<typeof userEvent.setup>,
  goal = "Set the active layer opacity to 50%.",
) {
  await user.type(
    screen.getByRole("textbox", { name: "Agent Run goal" }),
    goal,
  );
  const prepare = screen.getByRole("button", {
    name: "Prepare Exact Preview",
  }) as HTMLButtonElement;
  await waitFor(() => expect(prepare.disabled).toBe(false));
  await user.click(prepare);
  await user.click(
    await screen.findByTestId("agent-run-interactive-s-consent"),
  );
}

describe("Agent Run operational authority", () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    companion.getStatus.mockReset();
    companion.requestTurn.mockReset();
    localExecution.execute.mockReset();
    companion.getStatus.mockResolvedValue({ ready: true });
    useEditorStore.getState().setDocument(null);
    window.gimpshopAutomation = { getStatus: currentStatus } as never;
  });

  it("uses the frozen protocol limits", () => {
    expect(AGENT_RUN_OPERATIONAL_BUDGET).toEqual({
      maxTurns: 8,
      maxMutations: 4,
      maxVisualObservations: 5,
    });
    expect(Object.isFrozen(AGENT_RUN_OPERATIONAL_BUDGET)).toBe(true);
  });

  it("paces dispatches by 1050ms and clears the timer on abort", async () => {
    vi.useFakeTimers();
    try {
      const controller = new AbortController();
      const pending = waitForAgentRunDispatchSlot(
        10_000,
        controller.signal,
        () => 10_000,
      );
      await vi.advanceTimersByTimeAsync(AGENT_RUN_DISPATCH_MIN_INTERVAL_MS - 1);
      let settled = false;
      void pending.then(() => {
        settled = true;
      });
      await Promise.resolve();
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await expect(pending).resolves.toBeUndefined();

      const aborted = waitForAgentRunDispatchSlot(
        10_000,
        controller.signal,
        () => 10_000,
      );
      controller.abort();
      await expect(aborted).rejects.toThrow(AGENT_RUN_DISPATCH_CANCELLED);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("mounts a visible, disabled Agent Run shell without a document", async () => {
    renderWorkspace();
    expect(
      await screen.findAllByRole("region", { name: "Interactive Agent Run" }),
    ).toHaveLength(1);
    expect(
      (
        screen.getByRole("button", {
          name: /Prepare Exact Preview/i,
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("keeps the goal and current next action ahead of collapsed safety settings", async () => {
    const user = userEvent.setup();
    installDocument();
    renderWorkspace();

    const workspace = await screen.findByRole("region", {
      name: "Interactive Agent Run",
    });
    const goal = within(workspace).getByRole("textbox", {
      name: "Agent Run goal",
    });
    const prepare = within(workspace).getByRole("button", {
      name: "Prepare Exact Preview",
    });
    const settings = within(workspace).getByTestId(
      "agent-run-settings",
    ) as HTMLDetailsElement;

    expect(
      goal.compareDocumentPosition(prepare) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(
      prepare.compareDocumentPosition(settings) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(settings.open).toBe(false);
    expect(within(settings).getByText("Session Review Policy")).toBeTruthy();
    expect(
      workspace.querySelectorAll("[data-agent-run-primary-action]"),
    ).toHaveLength(1);
    expect(within(workspace).getByText("Explore 21 Capabilities")).toBeTruthy();
    expect(
      within(workspace).getByText("12 ready · 10 guided starters"),
    ).toBeTruthy();
    expect(
      within(workspace).queryByRole("button", {
        name: "Ask Gemini For A Proposal",
      }),
    ).toBeNull();
    expect(
      within(workspace).queryByRole("button", { name: "Pause" }),
    ).toBeNull();

    await user.click(within(settings).getByText("Run Settings & Privacy"));
    expect(settings.open).toBe(true);
  });

  it("drafts a ready capability example without preview, provider, or mutation authority", async () => {
    const user = userEvent.setup();
    installDocument();
    renderWorkspace();

    const workspace = await screen.findByRole("region", {
      name: "Interactive Agent Run",
    });
    await user.click(
      within(workspace).getByRole("button", {
        name: /Explore 21 Capabilities/u,
      }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Browse Agent Capabilities",
    });
    await user.click(
      within(dialog).getByRole("button", { name: "All Capabilities (21)" }),
    );
    await user.type(
      within(dialog).getByRole("searchbox", {
        name: "Search agent capabilities",
      }),
      "text creation",
    );
    const card = dialog.querySelector(
      '[data-agent-capability="text-creation"]',
    );
    expect(card).not.toBeNull();
    await user.click(
      within(card as HTMLElement).getByRole("button", { name: "Use Example" }),
    );

    const goal = within(workspace).getByRole("textbox", {
      name: "Agent Run goal",
    }) as HTMLTextAreaElement;
    await waitFor(() => expect(document.activeElement).toBe(goal));
    expect(goal.value).toBe(
      "Add a text layer “Fresh” in white at font size 48.",
    );
    expect(
      screen.queryByRole("dialog", { name: "Browse Agent Capabilities" }),
    ).toBeNull();
    expect(companion.requestTurn).not.toHaveBeenCalled();
    expect(localExecution.execute).not.toHaveBeenCalled();
    expect(screen.queryByTestId("agent-run-interactive-s-consent")).toBeNull();
    expect(
      workspace.querySelectorAll("[data-agent-run-primary-action]"),
    ).toHaveLength(1);
  });

  it("focuses the local candidate action after choosing the opacity starter", async () => {
    const user = userEvent.setup();
    installDocument();
    renderWorkspace();

    await user.click(
      screen.getByRole("button", { name: /Explore 21 Capabilities/u }),
    );
    const starter = await screen.findByTestId(
      "agent-capability-starter-compare-active-layer-opacity",
    );
    await user.click(
      within(starter).getByRole("button", { name: "Use This Capability" }),
    );

    const generate = await screen.findByRole("button", {
      name: "Generate Candidates",
    });
    await waitFor(() => expect(document.activeElement).toBe(generate));
    expect(
      screen.queryByRole("dialog", { name: "Browse Agent Capabilities" }),
    ).toBeNull();
    expect(companion.requestTurn).not.toHaveBeenCalled();
    expect(localExecution.execute).not.toHaveBeenCalled();
  });

  it.each([
    ["export-reviewed-run", "Filename pattern", "Local source tab"],
    ["place-embedded-document-copy", "Local source tab", "Filename pattern"],
  ] as const)(
    "opens the %s capability starter in its route-correct Output Assembly task",
    async (starterId, presentControl, absentControl) => {
      const user = userEvent.setup();
      installDocument();
      renderWorkspace();

      await user.click(
        screen.getByRole("button", { name: /Explore 21 Capabilities/u }),
      );
      const starter = await screen.findByTestId(
        `agent-capability-starter-${starterId}`,
      );
      await user.click(
        within(starter).getByRole("button", { name: "Open Local Handoff" }),
      );

      expect(
        await screen.findByRole("region", { name: "Output Assembly" }),
      ).toBeTruthy();
      expect(screen.getByLabelText(presentControl)).toBeTruthy();
      expect(screen.queryByLabelText(absentControl)).toBeNull();
    },
  );

  it("replaces a stale draft with the selected background-review goal", async () => {
    const user = userEvent.setup();
    installDocument();
    renderWorkspace();
    const goal = screen.getByRole("textbox", {
      name: "Agent Run goal",
    }) as HTMLTextAreaElement;
    await user.type(goal, "Set the active layer opacity to 80%.");

    await user.click(
      screen.getByRole("button", { name: /Explore 21 Capabilities/u }),
    );
    const starter = await screen.findByTestId(
      "agent-capability-starter-blur-approved-background",
    );
    await user.click(
      within(starter).getByRole("button", { name: "Open Local Handoff" }),
    );

    expect(goal.value).toBe(
      "Blur the background after I approve the exact local mask.",
    );
    expect(
      screen.getByRole("heading", { name: "Continue in Local Region Review" }),
    ).toBeTruthy();
    expect(companion.requestTurn).not.toHaveBeenCalled();
    expect(localExecution.execute).not.toHaveBeenCalled();
  });

  it("dispatches the bounded Jobs opener used by the global host", async () => {
    const user = userEvent.setup();
    installDocument();
    renderWorkspace();
    const events: Event[] = [];
    const listener = (event: Event) => events.push(event);
    window.addEventListener("gimpshop:open-automation-jobs", listener);
    try {
      await user.click(
        screen.getByRole("button", { name: /Explore 21 Capabilities/u }),
      );
      const starter = await screen.findByTestId(
        "agent-capability-starter-review-agent-jobs",
      );
      await user.click(
        within(starter).getByRole("button", { name: "Open Local Handoff" }),
      );
      expect(events).toHaveLength(1);
      expect((events[0] as CustomEvent).detail).toEqual({
        opener: "agent-capability",
      });
      expect(companion.requestTurn).not.toHaveBeenCalled();
      expect(localExecution.execute).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("gimpshop:open-automation-jobs", listener);
    }
  });

  it("stops an in-flight dispatch and discards its late proposal before local execution or receipt publication", async () => {
    const user = userEvent.setup();
    installDocument();
    const lateResponse = deferred<ReturnType<typeof responseFor>>();
    companion.requestTurn.mockImplementation(() => lateResponse.promise);
    renderWorkspace();

    await prepareAndApprove(user);
    await user.click(
      screen.getByRole("button", { name: /Ask Gemini For A Proposal/i }),
    );
    await waitFor(() => expect(companion.requestTurn).toHaveBeenCalledOnce());
    await user.click(screen.getByRole("button", { name: "Stop" }));

    const request = companion.requestTurn.mock.calls[0]?.[0] as Parameters<
      typeof responseFor
    >[0];
    await act(async () => {
      lateResponse.resolve(
        responseFor(request, {
          args: { layer: "layer-1", opacityBps: 5000 },
          kind: "tool-call",
          tool: "gimpshop.set_layer_properties",
        }),
      );
      await Promise.resolve();
    });

    expect(localExecution.execute).not.toHaveBeenCalled();
    expect(
      screen.getByText(
        "Stop requested. No new local action will start and late results are discarded, but content already sent to Google cannot be retracted. A local action already in progress may finish first.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText("Applied — Review Result")).toBeNull();
    expect(
      screen.queryByRole("region", { name: "Run receipt handoff" }),
    ).toBeNull();
  });

  it("holds a validated proposal behind one human approval and ignores a second approval", async () => {
    const user = userEvent.setup();
    installDocument();
    companion.requestTurn.mockImplementation((request) =>
      Promise.resolve(
        responseFor(request, {
          args: { layer: "layer-1", opacityBps: 5000 },
          kind: "tool-call",
          tool: "gimpshop.set_layer_properties",
        }),
      ),
    );
    localExecution.execute.mockResolvedValue({ kind: "read", revision: 0 });
    renderWorkspace();

    await prepareAndApprove(user);
    await user.click(
      screen.getByRole("button", { name: /Ask Gemini For A Proposal/i }),
    );
    const conversation = await screen.findByRole("region", {
      name: "Agent Run Conversation",
    });
    const workspace = screen.getByRole("region", {
      name: "Interactive Agent Run",
    });
    expect(
      screen.getAllByRole("region", { name: "Interactive Agent Run" }),
    ).toHaveLength(1);
    expect(
      screen.getAllByRole("region", { name: "Agent Run Conversation" }),
    ).toHaveLength(1);
    expect(workspace.contains(conversation)).toBe(true);
    const approve = await screen.findByRole("button", { name: "Approve" });
    expect(localExecution.execute).not.toHaveBeenCalled();
    await user.click(approve);
    await user.click(approve);
    await waitFor(() => expect(localExecution.execute).toHaveBeenCalledOnce());
  });

  it("hard-resets a delayed local read when the exact document object changes", async () => {
    const user = userEvent.setup();
    const original = installDocument();
    const delayedRead = deferred<{
      readonly kind: "read";
      readonly revision: number;
    }>();
    companion.requestTurn.mockImplementation((request) =>
      Promise.resolve(
        responseFor(request, {
          args: { metrics: ["contrast"], scope: "document" },
          kind: "tool-call",
          tool: "gimpshop.inspect_image",
        }),
      ),
    );
    localExecution.execute.mockImplementation(() => delayedRead.promise);
    renderWorkspace();

    await prepareAndApprove(user, "Inspect the overall image contrast.");
    await user.click(
      screen.getByRole("button", { name: /Ask Gemini For A Proposal/i }),
    );
    await user.click(await screen.findByRole("button", { name: "Approve" }));
    await waitFor(() => expect(localExecution.execute).toHaveBeenCalledOnce());
    const executionInput = localExecution.execute.mock.calls[0]?.[0] as {
      readonly signal: AbortSignal;
    };

    act(() => {
      useEditorStore.setState({ document: { ...original } });
    });
    expect(
      await screen.findByText(
        "The active document changed. The previous Agent Run was cleared; prepare a fresh exact preview for this document.",
      ),
    ).toBeTruthy();
    expect(executionInput.signal.aborted).toBe(true);
    expect(
      screen.queryByRole("region", { name: "Agent Run Conversation" }),
    ).toBeNull();
    expect(
      screen.queryByRole("region", { name: "Run receipt handoff" }),
    ).toBeNull();
    expect(screen.queryByTestId("agent-run-interactive-s-consent")).toBeNull();
    expect(
      screen.queryByRole("img", { name: "Exact reviewed Agent Run preview" }),
    ).toBeNull();

    await act(async () => {
      delayedRead.resolve({ kind: "read", revision: original.revision });
      await Promise.resolve();
    });
    expect(
      screen.queryByRole("region", { name: "Agent Run Conversation" }),
    ).toBeNull();
    expect(
      screen.queryByRole("region", { name: "Run receipt handoff" }),
    ).toBeNull();
    expect(companion.requestTurn).toHaveBeenCalledOnce();
  });

  it.each([
    [
      "layer properties",
      {
        args: { layer: "layer-1", opacityBps: 5000 },
        kind: "tool-call",
        tool: "gimpshop.set_layer_properties",
      },
      /Change Layer Properties/,
      /Target:\s*Active layer/,
      /Opacity:\s*50%/,
    ],
    [
      "selection algebra",
      {
        args: { operation: "feather", radius: 12 },
        kind: "tool-call",
        tool: "gimpshop.manage_selection",
      },
      /Change Selection/,
      /Target:\s*Document selection/,
      /radius:\s*12/,
    ],
  ] as const)(
    "renders exact bounded %s proposal details before Approve",
    async (_name, proposal, title, target, value) => {
      const user = userEvent.setup();
      installDocument();
      companion.requestTurn.mockImplementation((request) =>
        Promise.resolve(responseFor(request, proposal)),
      );
      renderWorkspace();

      await prepareAndApprove(user);
      await user.click(
        screen.getByRole("button", { name: /Ask Gemini For A Proposal/i }),
      );
      const details = await screen.findByRole("region", {
        name: "Exact proposal review details",
      });
      expect(details.textContent).toMatch(title);
      expect(details.textContent).toMatch(target);
      expect(details.textContent).toMatch(value);
      expect(details.textContent).toMatch(/Operation:/);
      expect(document.activeElement).toBe(details.querySelector("h3"));
      expect(screen.getByRole("button", { name: "Approve" })).toBeTruthy();
      expect(localExecution.execute).not.toHaveBeenCalled();
    },
  );

  it("renders null-prototype apply-recipe steps for review without starting a local mutation", async () => {
    const user = userEvent.setup();
    installDocument();
    const steps = [{ action: "adaptive-equalize", type: "apply-photo-action" }];
    Object.setPrototypeOf(steps, null);
    companion.requestTurn.mockImplementation((request) =>
      Promise.resolve(
        responseFor(request, {
          args: { steps },
          kind: "tool-call",
          tool: "gimpshop.apply_recipe",
        }),
      ),
    );
    renderWorkspace();

    await prepareAndApprove(
      user,
      "Improve the whole photo with adaptive equalization.",
    );
    await user.click(
      screen.getByRole("button", { name: /Ask Gemini For A Proposal/i }),
    );

    const details = await screen.findByRole("region", {
      name: "Exact proposal review details",
    });
    expect(details.textContent).toContain("Apply Closed Recipe");
    expect(details.textContent).toContain("Step 1: adaptive equalize");
    expect(
      (
        screen.getByRole("button", {
          name: "Approve Proposal Above",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(
      screen.getAllByRole("region", { name: "Agent Run Conversation" }),
    ).toHaveLength(1);
    expect(localExecution.execute).not.toHaveBeenCalled();
  });

  it("revise preserves the editable goal draft but revokes its preview and proposal authority", async () => {
    const user = userEvent.setup();
    installDocument();
    companion.requestTurn.mockImplementation((request) =>
      Promise.resolve(
        responseFor(request, {
          args: { layer: "layer-1", opacityBps: 5000 },
          kind: "tool-call",
          tool: "gimpshop.set_layer_properties",
        }),
      ),
    );
    renderWorkspace();

    const oldGoal = "Set the active layer opacity to 50%.";
    await prepareAndApprove(user, oldGoal);
    await user.click(
      screen.getByRole("button", { name: /Ask Gemini For A Proposal/i }),
    );
    const revise = await screen.findByRole("button", { name: "Revise" });
    expect(document.activeElement).toBe(
      screen.getByRole("heading", { name: "Change Layer Properties" }),
    );
    await user.click(revise);
    // A late/double click against the detached review control cannot revive it.
    await user.click(revise);

    await waitFor(() =>
      expect(
        (
          screen.getByRole("textbox", {
            name: "Agent Run goal",
          }) as HTMLTextAreaElement
        ).value,
      ).toBe(oldGoal),
    );
    expect(screen.queryByTestId("agent-run-interactive-s-consent")).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Ask Gemini For A Proposal/i }),
    ).toBeNull();
    expect(
      (
        screen.getByRole("button", {
          name: "Prepare Exact Preview",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
    expect(companion.requestTurn).toHaveBeenCalledOnce();
    expect(localExecution.execute).not.toHaveBeenCalled();

    // Preserving the draft alone is not authority: it still needs a brand-new
    // exact preview and consent before any new provider request can exist.
    expect(
      screen
        .getByRole("button", {
          name: "Prepare Exact Preview",
        })
        .getAttribute("data-agent-run-primary-action"),
    ).toBe("true");
    expect(companion.requestTurn).toHaveBeenCalledOnce();
  });

  it.each([
    [
      "uncertain commit",
      {
        code: "commit-state-uncertain",
        kind: "uncertain",
        revisionAfter: 1,
        revisionBefore: 1,
      },
      /may have changed the document without a complete receipt/i,
    ],
    [
      "partial mutation",
      {
        code: "partial-revision-change",
        kind: "attention-required",
        revisionAfter: 2,
        revisionBefore: 1,
      },
      /changed the document but did not return a complete receipt/i,
    ],
  ] as const)(
    "stops for typed %s outcomes and prepares local-only recovery evidence",
    async (_name, outcome, expectedCopy) => {
      const user = userEvent.setup();
      installDocument();
      companion.requestTurn.mockImplementation((request) =>
        Promise.resolve(
          responseFor(request, {
            args: { layer: "layer-1", opacityBps: 5000 },
            kind: "tool-call",
            tool: "gimpshop.set_layer_properties",
          }),
        ),
      );
      localExecution.execute.mockResolvedValue(outcome);
      renderWorkspace();

      await prepareAndApprove(user);
      await user.click(
        screen.getByRole("button", { name: /Ask Gemini For A Proposal/i }),
      );

      await waitFor(() => expect(companion.requestTurn).toHaveBeenCalledOnce());
      await user.click(await screen.findByRole("button", { name: "Approve" }));
      await waitFor(() =>
        expect(localExecution.execute).toHaveBeenCalledOnce(),
      );
      expect(await screen.findByText(expectedCopy)).toBeTruthy();
      expect(
        screen.getByText(
          /Local-only final review. These preview bytes were not sent to Google./i,
        ),
      ).toBeTruthy();
      expect(
        screen.getByRole("region", { name: "Run receipt handoff" }),
      ).toBeTruthy();
    },
  );

  it("revokes reviewed consent when the authority profile changes before dispatch", async () => {
    const user = userEvent.setup();
    installDocument();
    renderWorkspace();

    await prepareAndApprove(user);
    expect(
      (
        screen.getByRole("button", {
          name: /Ask Gemini For A Proposal/i,
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
    await user.click(screen.getByText("Run Settings & Privacy"));
    await user.click(
      screen.getByRole("button", { name: /^Procedure M Runs locally/i }),
    );

    expect(
      screen.getByText(
        /The prior exact preview and consent were revoked; prepare a new exact preview before the selected profile can continue/i,
      ),
    ).toBeTruthy();
    expect(screen.queryByTestId("agent-run-interactive-s-consent")).toBeNull();
    expect(companion.requestTurn).not.toHaveBeenCalled();
  });
});
