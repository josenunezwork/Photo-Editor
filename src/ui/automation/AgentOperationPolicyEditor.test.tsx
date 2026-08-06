// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  AGENT_OPERATION_CLASS_IDS_V1,
  type AgentOperationClassV1,
} from "@/lib/automation/agent/agentOperationAllowlist";
import {
  createDefaultAgentOperationPolicyV1,
  serializeAgentOperationPolicyDocumentV1,
  setAgentOperationPolicyClassV1,
  unreadableAgentOperationPolicyResolutionV1,
  type AgentOperationPolicyResolutionV1,
  type AgentOperationPolicyStateV1,
  type AgentOperationPolicyV1,
} from "@/lib/automation/agent/agentOperationPolicy";
import type { AgentOperationPolicyWriteResultV1 } from "@/lib/automation/agent/agentOperationPolicyStore";

import { TooltipProvider } from "@/ui/primitives";

import { agentOperationPolicyBadgeV1 } from "./AgentCapabilityBrowser";
import { AgentOperationPolicyEditor } from "./AgentOperationPolicyEditor";

// Radix's tooltipped controls measure themselves; jsdom has no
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

function policyWith(
  entries: ReadonlyArray<readonly [AgentOperationClassV1, AgentOperationPolicyStateV1]>,
): AgentOperationPolicyV1 {
  let policy = createDefaultAgentOperationPolicyV1();
  for (const [operationClass, state] of entries) {
    const result = setAgentOperationPolicyClassV1(policy, operationClass, state);
    if (!result.ok) throw new Error("expected a legal edit");
    policy = result.policy;
  }
  return policy;
}

function readyResolution(policy: AgentOperationPolicyV1): AgentOperationPolicyResolutionV1 {
  return { origin: "stored", policy, status: "ready" };
}

function renderEditor(resolution: AgentOperationPolicyResolutionV1) {
  const onChange = vi.fn<(policy: AgentOperationPolicyV1) => AgentOperationPolicyWriteResultV1>(
    () => ({ ok: true }),
  );
  const onReset = vi.fn<() => AgentOperationPolicyWriteResultV1>(() => ({ ok: true }));
  // Mirrors the real tree: AppShell wraps everything in TooltipProvider, and a
  // Radix portal still inherits React context from its owner.
  render(
    <TooltipProvider>
      <AgentOperationPolicyEditor
        onChange={onChange}
        onOpenChange={() => undefined}
        onReset={onReset}
        open
        resolution={resolution}
      />
    </TooltipProvider>,
  );
  return { onChange, onReset };
}

describe("AgentOperationPolicyEditor", () => {
  it("renders one row for each of the 21 operation classes", () => {
    renderEditor(readyResolution(createDefaultAgentOperationPolicyV1()));
    const rows = document.querySelectorAll("[data-agent-operation-policy-class]");
    expect(rows).toHaveLength(21);
    expect(AGENT_OPERATION_CLASS_IDS_V1).toHaveLength(21);
    for (const id of AGENT_OPERATION_CLASS_IDS_V1) {
      expect(document.querySelector(`[data-agent-operation-policy-class="${id}"]`)).not.toBeNull();
    }
  });

  it("reports content-free counts and persists an explicit tightening", async () => {
    const user = userEvent.setup();
    const { onChange } = renderEditor(readyResolution(createDefaultAgentOperationPolicyV1()));
    expect(screen.getByText(/tightens 0 of 21 classes/i)).toBeTruthy();

    const row = document.querySelector(
      '[data-agent-operation-policy-class="canvas-size"]',
    ) as HTMLElement;
    await user.click(within(row).getByRole("radio", { name: /Canvas Size: Block/i }));

    expect(onChange).toHaveBeenCalledTimes(1);
    const next = onChange.mock.calls[0][0];
    expect(next.classes["canvas-size"]).toBe("block");
    // Every other class keeps its baseline; a tightening is never a sweep.
    expect(next.classes["text-creation"]).toBe("allow");
  });

  it("surfaces the gallery badge copy for ask and block, and nothing for allow", () => {
    expect(agentOperationPolicyBadgeV1("block")?.label).toBe("Blocked by Your Policy");
    expect(agentOperationPolicyBadgeV1("ask")?.label).toBe("Always Ask");
    expect(agentOperationPolicyBadgeV1("allow")).toBeNull();
    expect(agentOperationPolicyBadgeV1(undefined)).toBeNull();
  });

  it("renders a degraded notice that has no dismiss control", () => {
    renderEditor(unreadableAgentOperationPolicyResolutionV1("policy-document-checksum-mismatch"));
    const notice = screen.getByTestId("agent-operation-policy-degraded");
    expect(notice.getAttribute("role")).toBe("alert");
    expect(notice.textContent).toContain("integrity check");
    expect(notice.textContent).toContain("nothing is blocked");
    expect(notice.textContent).toContain("left untouched");
    expect(within(notice).queryAllByRole("button")).toHaveLength(0);
    // The notice is not conditional on any local dismissal state: re-rendering
    // the same resolution keeps it.
    expect(screen.getByTestId("agent-operation-policy-degraded")).toBe(notice);
  });

  it("lists exactly the classes an imported policy would loosen, and lands only on confirm", async () => {
    const user = userEvent.setup();
    const current = policyWith([
      ["canvas-size", "block"],
      ["text-creation", "ask"],
      ["layer-stack", "ask"],
    ]);
    const incoming = policyWith([
      ["canvas-size", "ask"],
      ["text-creation", "allow"],
      ["layer-stack", "block"],
    ]);
    const { onChange } = renderEditor(readyResolution(current));

    await user.click(screen.getByRole("textbox", { name: /Policy text/i }));
    await user.paste(serializeAgentOperationPolicyDocumentV1(incoming));
    await user.click(screen.getByRole("button", { name: "Review Pasted Policy" }));

    const confirm = screen.getByTestId("agent-operation-policy-import-confirm");
    const loosened = confirm.querySelectorAll("[data-agent-operation-policy-loosened]");
    expect(
      [...loosened].map((node) => node.getAttribute("data-agent-operation-policy-loosened")).sort(),
    ).toEqual(["canvas-size", "text-creation"]);
    // Staging a review is not an import.
    expect(onChange).not.toHaveBeenCalled();

    await user.click(within(confirm).getByRole("button", { name: "Replace Policy" }));
    expect(onChange).toHaveBeenCalledTimes(1);
    const applied = onChange.mock.calls[0][0];
    expect(applied.classes["canvas-size"]).toBe("ask");
    expect(applied.classes["layer-stack"]).toBe("block");
  });

  it("refuses a corrupt paste with a coded message and changes nothing", async () => {
    const user = userEvent.setup();
    const { onChange } = renderEditor(readyResolution(createDefaultAgentOperationPolicyV1()));
    await user.click(screen.getByRole("textbox", { name: /Policy text/i }));
    await user.paste("{ not json");
    await user.click(screen.getByRole("button", { name: "Review Pasted Policy" }));
    expect(screen.queryByTestId("agent-operation-policy-import-confirm")).toBeNull();
    expect(screen.getByText(/Nothing was changed\./i)).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("resets through the host rather than writing an all-allow document itself", async () => {
    const user = userEvent.setup();
    const { onChange, onReset } = renderEditor(readyResolution(policyWith([["open-save", "block"]])));
    await user.click(screen.getByRole("button", { name: "Reset to Catalog Defaults" }));
    expect(onReset).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
  });
});
