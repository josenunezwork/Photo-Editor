// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const automationPanelTestState = vi.hoisted(() => ({ showGoal: true }));
const scrollIntoViewDescriptor = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  "scrollIntoView",
);

vi.mock("@/ui/panels/ColorPanel", () => ({
  ColorPanel: () => <div>Color content</div>,
}));
vi.mock("@/ui/panels/HistoryPanel", () => ({
  HistoryPanel: () => <div>History content</div>,
}));
vi.mock("@/ui/panels/LayersPanel", () => ({
  LayersPanel: () => <div>Layers content</div>,
}));
vi.mock("@/ui/panels/NavigatorPanel", () => ({
  NavigatorPanel: () => <div>Navigator content</div>,
}));
vi.mock("@/ui/panels/PropertiesPanel", () => ({
  PropertiesPanel: () => <div>Inspector content</div>,
}));
vi.mock("@/ui/panels/ScopesPanel", () => ({
  ScopesPanel: () => <div>Scopes content</div>,
}));
vi.mock("@/ui/panels/AutomationPanel", () => ({
  AutomationPanel: () =>
    automationPanelTestState.showGoal ? (
      <textarea id="agent-run-goal" aria-label="Agent Run goal" />
    ) : null,
}));
vi.mock("@/ui/panels/ProjectPanel", () => ({
  ProjectPanel: () => <div>Project content</div>,
}));

import { PanelDock } from "./PanelDock";
import {
  AUTOMATION_PANEL_COMMAND_EVENT,
  PRO_PANEL_DOCK_MIN_SPLIT_PERCENT,
} from "@/lib/panelDock";
import { useEditorStore } from "@/state/editorStore";
import { TooltipProvider } from "@/ui/primitives";

afterEach(() => {
  cleanup();
  automationPanelTestState.showGoal = true;
  vi.restoreAllMocks();
  if (scrollIntoViewDescriptor) {
    Object.defineProperty(
      HTMLElement.prototype,
      "scrollIntoView",
      scrollIntoViewDescriptor,
    );
  } else {
    Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  }
});

describe("PanelDock automation focus routing", () => {
  it("expands Automation and focuses the mounted Agent Run goal for a focus command", async () => {
    useEditorStore.setState({
      experienceMode: "pro",
      collapsedPanels: {
        ...useEditorStore.getState().collapsedPanels,
        layers: false,
      },
    });
    const scrollIntoView = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: scrollIntoView,
    });
    render(
      <TooltipProvider>
        <PanelDock />
      </TooltipProvider>,
    );

    window.dispatchEvent(
      new CustomEvent(AUTOMATION_PANEL_COMMAND_EVENT, {
        detail: { command: "focus" },
      }),
    );

    await waitFor(() =>
      expect(document.activeElement?.id).toBe("agent-run-goal"),
    );
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
    expect(
      document
        .querySelector('[data-pro-dock-split-handle="true"]')
        ?.getAttribute("aria-valuenow"),
    ).toBe(PRO_PANEL_DOCK_MIN_SPLIT_PERCENT.toString());
    expect(useEditorStore.getState().collapsedPanels).toEqual(
      expect.objectContaining({
        layers: true,
        properties: true,
        history: true,
      }),
    );
  });

  it("retries focus across animation frames until a delayed mounted Agent Run goal becomes available", async () => {
    automationPanelTestState.showGoal = false;
    const frames: FrameRequestCallback[] = [];
    useEditorStore.setState({ experienceMode: "pro" });
    const view = render(
      <TooltipProvider>
        <PanelDock />
      </TooltipProvider>,
    );
    const requestAnimationFrame = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((callback) => {
        frames.push(callback);
        return frames.length;
      });

    window.dispatchEvent(
      new CustomEvent(AUTOMATION_PANEL_COMMAND_EVENT, {
        detail: { command: "focus" },
      }),
    );
    await waitFor(() => expect(frames).toHaveLength(1));

    await act(async () => {
      frames.shift()?.(0);
    });
    expect(frames).toHaveLength(1);

    automationPanelTestState.showGoal = true;
    view.rerender(
      <TooltipProvider>
        <PanelDock />
      </TooltipProvider>,
    );
    await act(async () => {
      frames.shift()?.(16);
    });
    await waitFor(() =>
      expect(document.activeElement?.id).toBe("agent-run-goal"),
    );
    expect(requestAnimationFrame).toHaveBeenCalledTimes(3);
  });

  it("reclaims focus when the command launcher steals it during the post-mount confirmation window", async () => {
    const frames: FrameRequestCallback[] = [];
    useEditorStore.setState({ experienceMode: "pro" });
    render(
      <TooltipProvider>
        <PanelDock />
      </TooltipProvider>,
    );
    const launcher = document.createElement("button");
    launcher.textContent = "Open Agent Run";
    document.body.append(launcher);
    launcher.focus();
    const requestAnimationFrame = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((callback) => {
        frames.push(callback);
        return frames.length;
      });

    window.dispatchEvent(
      new CustomEvent(AUTOMATION_PANEL_COMMAND_EVENT, {
        detail: { command: "focus" },
      }),
    );
    await waitFor(() => expect(frames).toHaveLength(1));
    await act(async () => {
      frames.shift()?.(0);
    });
    expect(document.activeElement?.id).toBe("agent-run-goal");

    launcher.focus();
    await act(async () => {
      frames.shift()?.(16);
    });
    expect(document.activeElement?.id).toBe("agent-run-goal");
    expect(requestAnimationFrame).toHaveBeenCalledTimes(3);

    launcher.remove();
  });

  it("stops after the bounded one-second Agent Run focus retry when no target mounts", async () => {
    automationPanelTestState.showGoal = false;
    const frames: FrameRequestCallback[] = [];
    useEditorStore.setState({ experienceMode: "pro" });
    render(
      <TooltipProvider>
        <PanelDock />
      </TooltipProvider>,
    );
    const requestAnimationFrame = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((callback) => {
        frames.push(callback);
        return frames.length;
      });

    window.dispatchEvent(
      new CustomEvent(AUTOMATION_PANEL_COMMAND_EVENT, {
        detail: { command: "focus" },
      }),
    );
    for (let frame = 0; frame < 61; frame += 1) {
      await waitFor(() => expect(frames.length).toBeGreaterThan(0));
      await act(async () => {
        frames.shift()?.(frame * 16);
      });
    }

    expect(frames).toHaveLength(0);
    expect(requestAnimationFrame).toHaveBeenCalledTimes(61);
  });
});
