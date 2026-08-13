// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1,
  recordAcceptedAgentMutationV1,
  type AgentAcceptedMutationLedgerV1,
} from "@/lib/automation/agent/agentRunProcedureRecorder";
import {
  AGENT_RUN_MINTED_RECIPE_TAG,
  AGENT_RUN_RECIPE_MINT_REFUSAL_COPY,
} from "@/lib/automation/agent/agentRunRecipeMint";
import type { AutomationRecipe } from "@/lib/automation/recipe/recipes";

import { ApplyRunToProject } from "./ApplyRunToProject";

const persisted = vi.hoisted(() => vi.fn());
vi.mock("@/lib/automation/recipe/recipes", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/automation/recipe/recipes")>();
  return { ...actual, persistCustomAutomationRecipes: persisted };
});

afterEach(cleanup);
beforeEach(() => {
  persisted.mockClear();
  localStorage.clear();
});

function ledgerOf(
  accepted: readonly Readonly<{
    tool: string;
    args: Readonly<Record<string, unknown>>;
  }>[],
): AgentAcceptedMutationLedgerV1 {
  let ledger = EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1;
  let revision = 3;
  for (const entry of accepted) {
    ledger = recordAcceptedAgentMutationV1(ledger, {
      tool: entry.tool,
      args: entry.args,
      document: { id: "doc-1", revision, layers: [] },
      revisionBefore: revision,
      revisionAfter: revision + 1,
    });
    revision += 1;
  }
  return ledger;
}

const EXPRESSIBLE = ledgerOf([
  {
    tool: "gimpshop.apply_recipe",
    args: { steps: [{ type: "apply-photo-action", action: "dehaze" }] },
  },
  {
    tool: "gimpshop.apply_portable_look",
    args: { layer: "layer-1", presetId: "warm-sunset" },
  },
]);
const BLOCKED = ledgerOf([
  {
    tool: "gimpshop.apply_recipe",
    args: { steps: [{ type: "apply-photo-action", action: "dehaze" }] },
  },
  { tool: "gimpshop.manage_effect", args: { op: "add" } },
]);
const PROJECTS = [{ id: "project-1", name: "Summer Shoot" }] as const;

describe("ApplyRunToProject", () => {
  it("renders nothing before the terminal action row is visible", () => {
    const { container } = render(
      <ApplyRunToProject
        busy={false}
        ledger={EXPRESSIBLE}
        mutationsUsed={2}
        onOpenAutomateProject={vi.fn()}
        projects={PROJECTS}
        visible={false}
      />,
    );
    expect(container.innerHTML).toBe("");
  });

  it("renders nothing for a settled run without committed edits", () => {
    const { container } = render(
      <ApplyRunToProject
        busy={false}
        ledger={EMPTY_AGENT_ACCEPTED_MUTATION_LEDGER_V1}
        mutationsUsed={0}
        onOpenAutomateProject={vi.fn()}
        projects={PROJECTS}
        visible
      />,
    );
    expect(container.innerHTML).toBe("");
  });

  it("offers the bridge only when every committed edit is recipe-expressible", () => {
    render(
      <ApplyRunToProject
        busy={false}
        ledger={EXPRESSIBLE}
        mutationsUsed={2}
        onOpenAutomateProject={vi.fn()}
        projects={PROJECTS}
        visible
      />,
    );
    expect(
      screen.getByTestId("agent-run-jobs-bridge-offer"),
    ).toBeTruthy();
    expect(
      screen.getByText(/nothing is queued/i),
    ).toBeTruthy();
  });

  it("withholds the offer and names the blocked edits for a mixed run", () => {
    render(
      <ApplyRunToProject
        busy={false}
        ledger={BLOCKED}
        mutationsUsed={2}
        onOpenAutomateProject={vi.fn()}
        projects={PROJECTS}
        visible
      />,
    );
    expect(
      screen.queryByTestId("agent-run-jobs-bridge-offer"),
    ).toBeNull();
    expect(
      screen.getByText(
        AGENT_RUN_RECIPE_MINT_REFUSAL_COPY["steps-not-recipe-expressible"],
      ),
    ).toBeTruthy();
    expect(
      screen.getByTestId("agent-run-jobs-bridge-blockers").textContent,
    ).toContain("Edit 2:");
  });

  it("saves the minted recipe with its provenance tag, then opens the chosen project", async () => {
    const user = userEvent.setup();
    const open = vi.fn(async () => undefined);
    render(
      <ApplyRunToProject
        busy={false}
        ledger={EXPRESSIBLE}
        mutationsUsed={2}
        onOpenAutomateProject={open}
        projects={PROJECTS}
        visible
      />,
    );
    await user.click(screen.getByTestId("agent-run-jobs-bridge-offer"));
    expect(persisted).toHaveBeenCalledTimes(1);
    const savedRecipes = persisted.mock.calls[0]![0] as AutomationRecipe[];
    const saved = savedRecipes[savedRecipes.length - 1]!;
    expect(saved.tags).toContain(AGENT_RUN_MINTED_RECIPE_TAG);
    expect(saved.steps).toHaveLength(2);
    expect(open).toHaveBeenCalledWith("project-1");
    expect(
      await screen.findByText(/Recipe saved to this device/),
    ).toBeTruthy();
  });

  it("reports a saved recipe honestly when opening the workspace fails", async () => {
    const user = userEvent.setup();
    const open = vi.fn(async () => {
      throw new Error("project-unavailable");
    });
    render(
      <ApplyRunToProject
        busy={false}
        ledger={EXPRESSIBLE}
        mutationsUsed={2}
        onOpenAutomateProject={open}
        projects={[]}
        visible
      />,
    );
    await user.click(screen.getByTestId("agent-run-jobs-bridge-offer"));
    expect(open).toHaveBeenCalledWith(null);
    expect(
      await screen.findByText(/saved to this device, but Automate Project/),
    ).toBeTruthy();
  });
});
