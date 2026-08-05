// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  automationEditorStatus,
  type AutomationEditorStatus,
} from "@/lib/automation/recipe/status";
import { createBlankDocument } from "@/model/Document";
import { useEditorStore } from "@/state/editorStore";
import {
  CanvasActionsProvider,
  useCanvasActionsRegistry,
  type CanvasActions,
} from "@/ui/canvas/CanvasActionsContext";
import { TooltipProvider } from "@/ui/primitives/Tooltip";

/**
 * IMP15 lane G workspace wiring.
 *
 * The goal composer replaced the bare `<textarea>` in the run workspace. This
 * suite covers only the seam: that the textarea's own contract survived, and —
 * the part that actually matters — that editing the goal still tears down the
 * prepared preview and its consent exactly as it did before, because the
 * composer routes every edit through the workspace's existing `updateGoal`.
 *
 * It lives in its own file rather than in `AgentRunWorkspace.test.tsx` so the
 * concurrently-developed lanes of this round have no shared test surface to
 * merge.
 */

const companion = vi.hoisted(() => ({
  getStatus: vi.fn(),
  requestTurn: vi.fn(),
}));
const localExecution = vi.hoisted(() => ({ execute: vi.fn() }));

vi.mock("@/lib/automation/provider/agentCompanion", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/lib/automation/provider/agentCompanion")
  >()),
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

const PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL5HgAAAABJRU5ErkJggg==";
const PNG_BYTES = Uint8Array.from(
  atob(PNG_DATA_URL.slice("data:image/png;base64,".length)),
  (character) => character.charCodeAt(0),
);

function canvasActions(): CanvasActions {
  return {
    renderPrecision: "uint8",
    snapshotComposite: vi.fn(async () => ({
      blob: new Blob([PNG_BYTES], { type: "image/png" }),
      dataUrl: PNG_DATA_URL,
      height: 1,
      width: 1,
    })),
    withRevertedDocumentState: vi.fn(
      async (run: (lease: unknown) => Promise<unknown>) => run({}),
    ),
  } as unknown as CanvasActions;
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

function installDocument() {
  useEditorStore.getState().setDocument(createBlankDocument(4, 4));
}

function renderWorkspace() {
  return render(
    <TooltipProvider>
      <CanvasActionsProvider>
        <CanvasHarness actions={canvasActions()}>
          <AgentRunWorkspace executionAvailable />
        </CanvasHarness>
      </CanvasActionsProvider>
    </TooltipProvider>,
  );
}

function goalBox(): HTMLTextAreaElement {
  return screen.getByRole("textbox", {
    name: "Agent Run goal",
  }) as HTMLTextAreaElement;
}

describe("Agent Run workspace — goal composer seam", () => {
  afterEach(cleanup);

  beforeEach(() => {
    companion.getStatus.mockReset();
    companion.requestTurn.mockReset();
    localExecution.execute.mockReset();
    companion.getStatus.mockResolvedValue({ ready: true });
    useEditorStore.getState().setDocument(null);
    window.gimpshopAutomation = { getStatus: currentStatus } as never;
  });

  it("keeps the goal textarea the workspace and AppShell address by id", () => {
    installDocument();
    renderWorkspace();
    const goal = goalBox();
    expect(goal.id).toBe("agent-run-goal");
    expect(goal.maxLength).toBe(2000);
    // AppShell's Agent Run focus selector must still resolve.
    expect(
      document.querySelector(
        "[data-agent-run-primary-action]:not(:disabled), #agent-run-goal",
      ),
    ).toBeTruthy();
  });

  it("tears down the prepared preview and its consent when the goal changes", async () => {
    const user = userEvent.setup();
    installDocument();
    renderWorkspace();

    await user.type(goalBox(), "Set the active layer opacity to 50%.");
    const prepare = screen.getByRole("button", {
      name: "Prepare Exact Preview",
    }) as HTMLButtonElement;
    await waitFor(() => expect(prepare.disabled).toBe(false));
    await user.click(prepare);
    const consent = await screen.findByTestId(
      "agent-run-interactive-s-consent",
    );
    await user.click(consent);
    await screen.findByRole("button", { name: /Ask Gemini For A Proposal/i });

    // One keystroke in the composer must revoke the prepared preview and the
    // consent granted against it, exactly as the bare textarea did.
    await user.type(goalBox(), " Please.");
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: /Ask Gemini For A Proposal/i }),
      ).toBeNull(),
    );
    expect(companion.requestTurn).not.toHaveBeenCalled();
  });

  it("tears down preview and consent when a starter chip fills the goal", async () => {
    const user = userEvent.setup();
    installDocument();
    renderWorkspace();

    await user.type(goalBox(), "Set the active layer opacity to 50%.");
    const prepare = screen.getByRole("button", {
      name: "Prepare Exact Preview",
    }) as HTMLButtonElement;
    await waitFor(() => expect(prepare.disabled).toBe(false));
    await user.click(prepare);
    await user.click(
      await screen.findByTestId("agent-run-interactive-s-consent"),
    );
    await screen.findByRole("button", { name: /Ask Gemini For A Proposal/i });

    await user.click(
      screen.getByRole("button", { name: "Improve Tone and Color" }),
    );
    expect(goalBox().value).toBe(
      "Improve tone and color while keeping the edit non-destructive.",
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: /Ask Gemini For A Proposal/i }),
      ).toBeNull(),
    );
    expect(companion.requestTurn).not.toHaveBeenCalled();
  });

  it("renders the local preflight verdict beside the goal without granting anything", async () => {
    const user = userEvent.setup();
    installDocument();
    renderWorkspace();

    await user.type(goalBox(), "Merge the layers and flatten everything.");
    expect(await screen.findByText("Outside Agent Run")).toBeTruthy();
    // Advisory only: a refused-looking verdict neither blocks preparing nor
    // creates consent.
    expect(
      (
        screen.getByRole("button", {
          name: "Prepare Exact Preview",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
    expect(screen.queryByTestId("agent-run-interactive-s-consent")).toBeNull();
    expect(companion.requestTurn).not.toHaveBeenCalled();
  });

});
