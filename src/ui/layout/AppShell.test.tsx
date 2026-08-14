// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal(
  "ResizeObserver",
  class {
    disconnect() {}
    observe() {}
    unobserve() {}
  },
);

vi.mock("@/ui/canvas/CanvasView", () => ({
  CanvasView: () => <div id="canvas-workspace" />,
}));
vi.mock("@/ui/canvas/CanvasActionsContext", () => ({
  CanvasActionsProvider: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
}));
vi.mock("@/app/AutomationBridge", () => ({ AutomationBridge: () => null }));
vi.mock("@/app/AutomationJobCoordinatorProvider", () => ({
  AutomationJobCoordinatorProvider: ({
    children,
  }: {
    children: React.ReactNode;
  }) => <>{children}</>,
}));
vi.mock("@/ui/automation/EditorCommandRegistry", () => ({
  EditorCommandRegistryProvider: ({
    children,
  }: {
    children: React.ReactNode;
  }) => <>{children}</>,
}));
vi.mock("@/app/AutomationWorkspaceHost", () => ({
  AutomationWorkspaceHost: () => null,
}));
vi.mock("@/ui/layout/PanelDock", () => ({
  PanelDock: () => (
    <div data-panel-dock="mounted">
      <button type="button">Panel dock action</button>
    </div>
  ),
}));
vi.mock("@/ui/layout/MenuBar", () => ({
  MenuBar: () => <div data-menu-bar="mounted" />,
}));
vi.mock("@/ui/layout/StatusBar", () => ({ StatusBar: () => <div /> }));
vi.mock("@/ui/layout/Toolbar", () => ({ Toolbar: () => <div /> }));
vi.mock("@/ui/layout/ToolOptionsBar", () => ({
  ToolOptionsBar: () => <div />,
}));
vi.mock("@/ui/layout/DocumentTabStrip", () => ({
  DocumentTabStrip: () => <div />,
}));
vi.mock("@/ui/automation/runWorkspace/AgentWorkspaceShell", () => ({
  AgentWorkspaceShell: ({
    presentation,
  }: {
    onClose: () => void;
    presentation: "column" | "sheet";
  }) => (
    <div
      aria-label="Agent Run"
      data-testid="mock-agent-workspace-shell"
      role={presentation === "sheet" ? "dialog" : "region"}
    >
      <textarea aria-label="Agent Run goal" />
    </div>
  ),
}));

import {
  AppShell,
  recoveryDialogSurfaceStyle,
  shouldBlockAutomationIsolationKey,
  shouldRestoreRecoveryReloadFocus,
} from "./AppShell";
import {
  AUTOMATION_PANEL_COMMAND_EVENT,
  PANEL_DOCK_MAX_WIDTH,
  PANEL_DOCK_MIN_WIDTH,
  dispatchAutomationPanelCommand,
} from "@/lib/panelDock";
import { useAgentWorkspaceStore } from "@/lib/agentWorkspaceLayout";
import { useEditorStore } from "@/state/editorStore";

function setViewportWidth(width: number): void {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: width,
  });
  fireEvent(window, new Event("resize"));
}

afterEach(() => {
  cleanup();
  useEditorStore.setState({
    automationDocumentIsolationActive: false,
    automationIsolationQuarantine: null,
    hubOpen: false,
    zenMode: false,
  });
  useAgentWorkspaceStore.setState({
    focusRequest: 0,
    liveRunGuard: false,
    open: false,
  });
});

describe("AppShell dock resize separator", () => {
  it("sits inside the automation keymap boundary so its unhandled arrows cannot nudge a layer", async () => {
    // This separator owns ArrowLeft/ArrowRight/Home/End and calls
    // preventDefault, which the canvas's window-level keydown honours via
    // `event.defaultPrevented`. ArrowUp/ArrowDown are unhandled, so they fell
    // through to the Move-tool nudge: focusing this separator and pressing
    // ArrowUp moved the active layer by a pixel (measured y 0 -> -1 in a real
    // browser at IMP30 lane A). jsdom cannot see that collision, so the
    // boundary is asserted directly.
    setViewportWidth(1440);
    useEditorStore.setState({ hubOpen: false, showPanels: true, zenMode: false });
    render(<AppShell />);

    const separator = await screen.findByRole("separator", {
      name: /resize panel dock/i,
    });
    expect(separator.closest("[data-automation-workspace-host]")).not.toBeNull();
  });
});

describe("AppShell Agent workspace lifetime", () => {
  it("preserves the same mounted run shell while Hub or Zen temporarily owns the stage", async () => {
    setViewportWidth(1200);
    useEditorStore.setState({
      hubOpen: false,
      showPanels: true,
      zenMode: false,
    });
    useAgentWorkspaceStore.setState({ open: true });
    render(<AppShell />);

    const shell = await screen.findByTestId("mock-agent-workspace-shell");
    const host = shell.closest<HTMLElement>(
      "[data-agent-workspace-preserved]",
    );
    expect(host?.dataset.agentWorkspacePreserved).toBe("visible");

    useEditorStore.setState({ zenMode: true });
    await waitFor(() =>
      expect(host?.dataset.agentWorkspacePreserved).toBe("hidden"),
    );
    expect(screen.getByTestId("mock-agent-workspace-shell")).toBe(shell);

    useEditorStore.setState({ hubOpen: true, zenMode: false });
    await waitFor(() =>
      expect(host?.dataset.agentWorkspacePreserved).toBe("hidden"),
    );
    expect(screen.getByTestId("mock-agent-workspace-shell")).toBe(shell);

    useEditorStore.setState({ hubOpen: false });
    await waitFor(() =>
      expect(host?.dataset.agentWorkspacePreserved).toBe("visible"),
    );
    expect(screen.getByTestId("mock-agent-workspace-shell")).toBe(shell);
  });
});

describe("AppShell narrow inspector drawer", () => {
  it("keeps the closed drawer mounted and inert, opens it accessibly, and restores trigger focus after Escape", async () => {
    setViewportWidth(600);
    useEditorStore.setState({
      hubOpen: false,
      showPanels: true,
      zenMode: false,
    });
    const user = userEvent.setup();
    render(<AppShell />);

    const trigger = await screen.findByRole("button", {
      name: "Open Inspector drawer",
    });
    const closedSheet = document.querySelector<HTMLElement>(
      '[data-narrow-panel-sheet="closed"]',
    );
    expect(closedSheet).not.toBeNull();
    expect(closedSheet?.hasAttribute("inert")).toBe(true);
    expect(closedSheet?.getAttribute("aria-hidden")).toBe("true");

    await user.click(trigger);
    const dialog = await screen.findByRole("dialog", { name: "Inspector" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.hasAttribute("inert")).toBe(false);
    expect(dialog.textContent).toContain("Inspector");

    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() =>
      expect(
        document
          .querySelector('[data-narrow-panel-sheet="closed"]')
          ?.hasAttribute("inert"),
      ).toBe(true),
    );
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("opens the dedicated Agent sheet for focus without racing the Inspector drawer", async () => {
    setViewportWidth(600);
    useEditorStore.setState({
      hubOpen: false,
      showPanels: true,
      zenMode: false,
    });
    render(<AppShell />);

    dispatchAutomationPanelCommand("focus");

    const dialog = await screen.findByRole("dialog", { name: "Agent Run" });
    expect(dialog.querySelector('[aria-label="Agent Run goal"]')).not.toBeNull();
    expect(screen.queryByRole("dialog", { name: "Automation" })).toBeNull();
    expect(document.querySelector('[data-narrow-panel-sheet="open"]')).toBeNull();
  });

  it("cycles Tab focus inside the open drawer", async () => {
    setViewportWidth(600);
    useEditorStore.setState({
      hubOpen: false,
      showPanels: true,
      zenMode: false,
    });
    const user = userEvent.setup();
    render(<AppShell />);

    await user.click(
      await screen.findByRole("button", { name: "Open Inspector drawer" }),
    );
    const close = await screen.findByRole("button", {
      name: "Close Inspector drawer",
    });
    const panelAction = screen.getByRole("button", {
      name: "Panel dock action",
    });

    close.focus();
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(panelAction);
    await user.tab();
    expect(document.activeElement).toBe(close);
  });

  it("allows a portaled open alertdialog to retain focus over the drawer", async () => {
    setViewportWidth(600);
    useEditorStore.setState({
      automationIsolationQuarantine: null,
      hubOpen: false,
      showPanels: true,
      zenMode: false,
    });
    const user = userEvent.setup();
    render(<AppShell />);

    await user.click(
      await screen.findByRole("button", { name: "Open Inspector drawer" }),
    );
    useEditorStore.setState({
      automationIsolationQuarantine: {
        documentId: "nested-alert-dialog",
        reason: "restore-integrity-failed",
      },
    });

    const alert = await screen.findByRole("alertdialog", {
      name: "Automation Recovery Required",
    });
    expect(alert.getAttribute("data-state")).toBe("open");
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Reload GIMPshop Web…" }),
      ),
    );
  });

  it("allows a marked portaled menu to retain focus over the drawer", async () => {
    setViewportWidth(600);
    useEditorStore.setState({
      hubOpen: false,
      showPanels: true,
      zenMode: false,
    });
    const user = userEvent.setup();
    render(<AppShell />);

    await user.click(
      await screen.findByRole("button", { name: "Open Inspector drawer" }),
    );
    const menu = document.createElement("div");
    menu.dataset.gimpshopFocusLayer = "true";
    menu.dataset.state = "open";
    menu.setAttribute("role", "menu");
    const item = document.createElement("button");
    item.textContent = "Portaled menu item";
    item.setAttribute("role", "menuitem");
    menu.append(item);
    document.body.append(menu);

    item.focus();
    await waitFor(() => expect(document.activeElement).toBe(item));
    menu.remove();
  });

  it("resets a closed drawer's stale automation context for generic panel reopens", async () => {
    setViewportWidth(600);
    useEditorStore.setState({
      hubOpen: false,
      showPanels: true,
      zenMode: false,
    });
    render(<AppShell />);

    window.dispatchEvent(
      new CustomEvent(AUTOMATION_PANEL_COMMAND_EVENT, {
        detail: { command: "show" },
      }),
    );
    const automationDrawer = await screen.findByRole("dialog", {
      name: "Automation",
    });
    fireEvent.keyDown(automationDrawer, { key: "Escape" });
    await waitFor(() =>
      expect(
        document.querySelector('[data-narrow-panel-sheet="closed"]'),
      ).not.toBeNull(),
    );

    useEditorStore.setState({ activeEssentialPanel: "history" });
    expect(
      await screen.findByRole("dialog", { name: "Inspector" }),
    ).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Inspector" }), {
      key: "Escape",
    });

    useEditorStore.setState((state) => ({
      collapsedPanels: { ...state.collapsedPanels, history: true },
    }));
    expect(
      await screen.findByRole("dialog", { name: "Inspector" }),
    ).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Inspector" }), {
      key: "Escape",
    });

    useEditorStore.setState({ showPanels: false });
    await screen.findByRole("button", { name: "Show panels" });
    useEditorStore.setState({ showPanels: true });
    expect(
      await screen.findByRole("dialog", { name: "Inspector" }),
    ).toBeTruthy();
  });

  it("blocks editor shortcuts while CanvasView reports a busy document-tab transition", async () => {
    setViewportWidth(1200);
    useEditorStore.setState({
      hubOpen: false,
      showPanels: false,
      zenMode: false,
      automationDocumentIsolationActive: false,
    });
    render(<AppShell />);
    const chrome = document.querySelector<HTMLElement>(".app-chrome");
    expect(chrome?.hasAttribute("inert")).toBe(false);

    // CanvasView is the browser-side owner of this transient transition signal.
    chrome?.setAttribute("data-document-tabs-busy", "true");
    chrome?.setAttribute("inert", "");
    expect(chrome?.hasAttribute("inert")).toBe(true);

    useEditorStore.setState({ automationDocumentIsolationActive: true });
    await waitFor(() => expect(chrome?.hasAttribute("inert")).toBe(true));

    const blockedShortcut = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "z",
    });
    window.dispatchEvent(blockedShortcut);
    expect(blockedShortcut.defaultPrevented).toBe(true);

    const tabTraversal = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "Tab",
    });
    window.dispatchEvent(tabTraversal);
    expect(tabTraversal.defaultPrevented).toBe(false);
  });
});

describe("AppShell accessibility helpers", () => {
  it("keeps the dock in a fixed grid column and clamps keyboard resizing to its advertised bounds", () => {
    setViewportWidth(1200);
    useEditorStore.setState({
      hubOpen: false,
      panelWidth: 312,
      showPanels: true,
      zenMode: false,
    });
    render(<AppShell />);

    const workspace = document.querySelector<HTMLElement>("main");
    expect(workspace?.style.gridTemplateColumns).toContain("312px");

    const resize = screen.getByRole("separator", {
      name: /resize panel dock, 312 px wide/i,
    });
    fireEvent.keyDown(resize, { key: "End" });
    expect(useEditorStore.getState().panelWidth).toBe(PANEL_DOCK_MAX_WIDTH);
    expect(workspace?.style.gridTemplateColumns).toContain(
      PANEL_DOCK_MAX_WIDTH.toString() + "px",
    );

    fireEvent.keyDown(resize, { key: "Home" });
    expect(useEditorStore.getState().panelWidth).toBe(PANEL_DOCK_MIN_WIDTH);
    expect(workspace?.style.gridTemplateColumns).toContain(
      PANEL_DOCK_MIN_WIDTH.toString() + "px",
    );
  });

  it("leaves Tab available while blocking ordinary editor shortcuts during isolation", () => {
    expect(
      shouldBlockAutomationIsolationKey({ key: "Tab", target: null }),
    ).toBe(false);
    expect(shouldBlockAutomationIsolationKey({ key: "z", target: null })).toBe(
      true,
    );
  });

  it("keeps recovery dialogs within the physical viewport margin and restores focus only after nested confirmation closes", () => {
    expect(recoveryDialogSurfaceStyle(375, 812, 2)).toEqual({
      width: 175.5,
      maxHeight: 394,
    });
    expect(shouldRestoreRecoveryReloadFocus(false, true, true)).toBe(true);
    expect(shouldRestoreRecoveryReloadFocus(true, true, true)).toBe(false);
  });

  it("keeps the recovery boundary mounted behind a nested reload confirmation with clear discard copy", async () => {
    setViewportWidth(1200);
    useEditorStore.setState({
      automationDocumentIsolationActive: false,
      automationIsolationQuarantine: {
        documentId: "document-under-recovery",
        reason: "restore-integrity-failed",
      },
      hubOpen: false,
      showPanels: false,
      zenMode: false,
    });
    const user = userEvent.setup();
    render(<AppShell />);

    const recovery = await screen.findByRole("alertdialog", {
      name: "Automation Recovery Required",
    });
    expect(recovery.textContent).toContain(
      "Editing remains blocked to protect this session.",
    );

    await user.click(
      screen.getByRole("button", { name: "Reload GIMPshop Web…" }),
    );
    await screen.findByRole("alertdialog", { name: "Reload GIMPshop Web?" });
    expect(document.querySelectorAll('[role="alertdialog"]')).toHaveLength(2);
    const confirmation = screen.getByRole("alertdialog", {
      name: "Reload GIMPshop Web?",
    });
    expect(confirmation.textContent).toContain(
      "Reloading may discard unsaved work in this browser session.",
    );
    expect(confirmation.textContent).toContain("Stay Blocked");
    expect(document.body.contains(recovery)).toBe(true);
  });
});
