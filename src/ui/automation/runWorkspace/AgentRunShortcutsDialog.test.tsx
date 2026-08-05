// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";

import {
  AGENT_RUN_KEY_BINDINGS_V1,
  agentRunKeyLabel,
  type AgentRunKeyPlatformV1,
} from "@/lib/automation/agent/agentRunKeymap";
import { TooltipProvider } from "@/ui/primitives/Tooltip";

import { AgentRunShortcutsDialog } from "./AgentRunShortcutsDialog";

// Radix's tooltipped dialog close button measures itself; jsdom has no
// ResizeObserver. Matches the stub the primitives' own suites use.
vi.stubGlobal(
  "ResizeObserver",
  class {
    disconnect() {}
    observe() {}
    unobserve() {}
  },
);

afterEach(cleanup);

function Harness({ platform = "other" }: { platform?: AgentRunKeyPlatformV1 }) {
  const [open, setOpen] = useState(false);
  return (
    <TooltipProvider>
      <button type="button">Outside opener</button>
      <AgentRunShortcutsDialog
        onOpenChange={setOpen}
        open={open}
        platform={platform}
      />
    </TooltipProvider>
  );
}

describe("AgentRunShortcutsDialog", () => {
  it("exposes a named visible affordance that reports its dialog state", () => {
    render(<Harness />);
    const opener = screen.getByRole("button", {
      name: "Agent Run keyboard shortcuts",
    });
    expect(opener.getAttribute("aria-haspopup")).toBe("dialog");
    expect(opener.getAttribute("aria-expanded")).toBe("false");
  });

  it("renders one documented row per binding, derived from the table", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(
      screen.getByRole("button", { name: "Agent Run keyboard shortcuts" }),
    );
    const dialog = await screen.findByRole("dialog");
    const rows = dialog.querySelectorAll("[data-agent-run-shortcut]");
    expect(rows).toHaveLength(AGENT_RUN_KEY_BINDINGS_V1.length);
    for (const binding of AGENT_RUN_KEY_BINDINGS_V1) {
      const row = dialog.querySelector(
        `[data-agent-run-shortcut="${binding.action}"]`,
      );
      expect(row?.textContent).toContain(binding.description);
      expect(row?.textContent).toContain(agentRunKeyLabel(binding, "other"));
    }
  });

  it("labels the chords for the platform it is given", async () => {
    const user = userEvent.setup();
    render(<Harness platform="mac" />);
    await user.click(
      screen.getByRole("button", { name: "Agent Run keyboard shortcuts" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(
      dialog.querySelector('[data-agent-run-shortcut="approve-proposal"]')
        ?.textContent,
    ).toContain("⌘↩");
    expect(
      dialog.querySelector('[data-agent-run-shortcut="request-revision"]')
        ?.textContent,
    ).toContain("⌥R");
  });

  it("has an accessible name and description on the surface", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(
      screen.getByRole("button", { name: "Agent Run keyboard shortcuts" }),
    );
    expect(
      await screen.findByRole("dialog", {
        name: "Agent Run Keyboard Shortcuts",
      }),
    ).toBeTruthy();
    expect(
      screen.getByText(/never while you are typing in a field/i),
    ).toBeTruthy();
  });

  it("closes on Escape and returns focus to the opener", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const opener = screen.getByRole("button", {
      name: "Agent Run keyboard shortcuts",
    });
    await user.click(opener);
    await screen.findByRole("dialog");
    // Radix listens for Escape at the document, which is where a real keystroke
    // from the trapped dialog ends up. Under jsdom its dismissable layer needs a
    // settled tick after a click-driven open before it accepts the key, so the
    // dispatch is polled rather than fired once.
    await waitFor(() => {
      fireEvent.keyDown(document, { key: "Escape" });
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(opener);
    });
  });

  it("returns focus to the control that was focused when a shortcut opened it", async () => {
    const user = userEvent.setup();
    function ShortcutHarness() {
      const [open, setOpen] = useState(false);
      return (
        <TooltipProvider>
          <button onKeyDown={() => setOpen(true)} type="button">
            Approve
          </button>
          <AgentRunShortcutsDialog
            onOpenChange={setOpen}
            open={open}
            platform="other"
          />
        </TooltipProvider>
      );
    }
    render(<ShortcutHarness />);
    const approve = screen.getByRole("button", { name: "Approve" });
    approve.focus();
    fireEvent.keyDown(approve, { altKey: true, code: "KeyK", key: "k" });
    await screen.findByRole("dialog");
    await waitFor(() => {
      fireEvent.keyDown(document, { key: "Escape" });
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    // Not the sheet's own button: focus goes back where the operator was.
    await waitFor(() => {
      expect(document.activeElement).toBe(approve);
    });
  });

  it("reports the open state back through onOpenChange only", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(
      <TooltipProvider>
        <AgentRunShortcutsDialog
          onOpenChange={onOpenChange}
          open={false}
          platform="other"
        />
      </TooltipProvider>,
    );
    await user.click(
      screen.getByRole("button", { name: "Agent Run keyboard shortcuts" }),
    );
    expect(onOpenChange).toHaveBeenCalledWith(true);
    // The sheet stays closed while the host owns the state; it never opens itself.
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
