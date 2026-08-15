// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/ui/automation/AgentRunWorkspace", () => ({
  AgentRunWorkspace: () => (
    <>
      <textarea
        aria-label="Mock Agent Run goal"
        id="agent-run-goal"
      />
      <button data-agent-run-primary-action="true" type="button">
        Mock primary action
      </button>
    </>
  ),
}));

import { useAgentWorkspaceStore } from "@/lib/agentWorkspaceLayout";
import { TooltipProvider } from "@/ui/primitives";
import { AgentWorkspaceShell } from "./AgentWorkspaceShell";

vi.stubGlobal(
  "ResizeObserver",
  class {
    disconnect() {}
    observe() {}
    unobserve() {}
  },
);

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

function ModalHarness() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)} type="button">
        Open Agent Run
      </button>
      {open ? (
        <AgentWorkspaceShell
          onClose={() => setOpen(false)}
          presentation="sheet"
        />
      ) : null}
    </>
  );
}

describe("AgentWorkspaceShell close guard", () => {
  it("preserves the same live run subtree across column and sheet presentations", async () => {
    const user = userEvent.setup();
    const view = render(
      <TooltipProvider>
        <AgentWorkspaceShell onClose={() => undefined} presentation="column" />
      </TooltipProvider>,
    );
    const goal = screen.getByRole("textbox", { name: "Mock Agent Run goal" });
    await user.type(goal, "Keep this pending review");

    view.rerender(
      <TooltipProvider>
        <AgentWorkspaceShell onClose={() => undefined} presentation="sheet" />
      </TooltipProvider>,
    );

    expect(screen.getByRole("dialog", { name: "Agent Run" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Mock Agent Run goal" })).toBe(
      goal,
    );
    expect((goal as HTMLTextAreaElement).value).toBe(
      "Keep this pending review",
    );

    const ledger = screen.getByRole("button", { name: "Ledger" });
    ledger.focus();
    expect(document.activeElement).toBe(ledger);

    view.rerender(
      <TooltipProvider>
        <AgentWorkspaceShell onClose={() => undefined} presentation="column" />
      </TooltipProvider>,
    );
    expect(screen.queryByRole("dialog", { name: "Agent Run" })).toBeNull();
    expect(screen.getByRole("textbox", { name: "Mock Agent Run goal" })).toBe(
      goal,
    );
    await waitFor(() => expect(document.activeElement).toBe(ledger));
  });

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

  it("claims focus from its opener, contains focus, and restores the opener on close", async () => {
    const user = userEvent.setup();
    render(
      <TooltipProvider>
        <ModalHarness />
      </TooltipProvider>,
    );
    const opener = screen.getByRole("button", { name: "Open Agent Run" });
    await user.click(opener);

    const dialog = await screen.findByRole("dialog", { name: "Agent Run" });
    const goal = screen.getByRole("textbox", { name: "Mock Agent Run goal" });
    await waitFor(() => expect(document.activeElement).toBe(goal));

    const background = document.createElement("button");
    background.textContent = "Background control";
    document.body.append(background);
    background.focus();
    await waitFor(() =>
      expect(dialog.contains(document.activeElement)).toBe(true),
    );
    expect(document.activeElement).not.toBe(background);
    background.remove();

    const first = screen.getByRole("button", { name: "Ledger" });
    const last = screen.getByRole("button", { name: "Mock primary action" });
    last.focus();
    await user.tab();
    expect(document.activeElement).toBe(first);
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(last);

    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Agent Run" })).toBeNull(),
    );
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it("lets its marked nested alertdialog own focus", async () => {
    useAgentWorkspaceStore.setState({ liveRunGuard: true });
    const user = userEvent.setup();
    render(
      <TooltipProvider>
        <AgentWorkspaceShell onClose={() => undefined} presentation="sheet" />
      </TooltipProvider>,
    );

    const goal = screen.getByRole("textbox", { name: "Mock Agent Run goal" });
    await waitFor(() => expect(document.activeElement).toBe(goal));
    await user.click(
      screen.getByRole("button", { name: "Close the Agent workspace" }),
    );
    const alert = await screen.findByRole("alertdialog", {
      name: "Close the Agent Workspace?",
    });
    const cancel = screen.getByRole("button", { name: "Keep Working" });
    await waitFor(() => expect(document.activeElement).toBe(cancel));
    expect(alert.contains(document.activeElement)).toBe(true);
  });

  it("contains a key event from DOM-portalled ledger content", async () => {
    useAgentWorkspaceStore.setState({ ledgerOpen: true });
    const user = userEvent.setup();
    render(
      <TooltipProvider>
        <AgentWorkspaceShell onClose={() => undefined} presentation="sheet" />
      </TooltipProvider>,
    );
    const ledgerHost = document.querySelector<HTMLElement>(
      "#agent-workspace-ledger > div",
    );
    if (!ledgerHost) throw new Error("Ledger host unavailable.");
    const portalledAction = document.createElement("button");
    portalledAction.textContent = "Portalled receipt action";
    ledgerHost.append(portalledAction);

    portalledAction.focus();
    await user.tab();
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Ledger" }),
    );
  });

  it("disables modal ownership while a preserved sheet is inactive", async () => {
    const outside = document.createElement("button");
    outside.textContent = "Hub control";
    document.body.append(outside);
    render(
      <TooltipProvider>
        <AgentWorkspaceShell
          active={false}
          onClose={() => undefined}
          presentation="sheet"
        />
      </TooltipProvider>,
    );

    outside.focus();
    expect(document.activeElement).toBe(outside);
    expect(screen.queryByRole("dialog", { name: "Agent Run" })).toBeNull();
    outside.remove();
  });
});
