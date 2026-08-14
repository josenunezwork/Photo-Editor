// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/ui/automation/AgentRunWorkspace", () => ({
  AgentRunWorkspace: () => <div>Agent Run body</div>,
}));

import { useAgentWorkspaceStore } from "@/lib/agentWorkspaceLayout";
import { TooltipProvider } from "@/ui/primitives";
import { AgentWorkspaceShell } from "./AgentWorkspaceShell";

afterEach(() => {
  cleanup();
  useAgentWorkspaceStore.setState({
    focusRequest: 0,
    ledgerHost: null,
    ledgerOpen: false,
    liveRunGuard: false,
    open: false,
  });
});

function renderShell(onClose = vi.fn()) {
  render(
    <TooltipProvider>
      <AgentWorkspaceShell onClose={onClose} presentation="column" />
    </TooltipProvider>,
  );
  return onClose;
}

describe("AgentWorkspaceShell close guard", () => {
  it("states the loss, preserves the run on cancel, and closes only after confirmation", async () => {
    useAgentWorkspaceStore.setState({ liveRunGuard: true });
    const onClose = renderShell();
    const user = userEvent.setup();

    await user.click(
      screen.getByRole("button", { name: "Close the Agent workspace" }),
    );
    const confirm = await screen.findByRole("alertdialog", {
      name: "Close the Agent Workspace?",
    });
    expect(confirm.textContent).toContain(
      "discards this run, its receipts, and its journal",
    );
    expect(confirm.textContent).toContain("stay undoable in History");

    await user.click(screen.getByRole("button", { name: "Keep Working" }));
    expect(onClose).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("alertdialog", {
        name: "Close the Agent Workspace?",
      }),
    ).toBeNull();

    await user.click(
      screen.getByRole("button", { name: "Close the Agent workspace" }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Close & Discard Run" }),
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps an idle workspace a one-click close", async () => {
    const onClose = renderShell();
    const user = userEvent.setup();

    await user.click(
      screen.getByRole("button", { name: "Close the Agent workspace" }),
    );

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});
