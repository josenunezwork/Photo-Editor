// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AutomationMemoryDatabase } from "@/lib/automation/project/memory";
import { suggestProcedureSkillParameterSlotsV1 } from "@/lib/automation/project/memory/procedureSkillInstantiation";
import type { LibraryProject } from "@/lib/library/types";

import { FullProjectRequestWorkspace } from "./FullProjectRequestWorkspace";

const procedure = {
  version: "agent-procedure-v3",
  title: "Portrait polish",
  policy: { review: "after-every-mutation", assertionFailure: "stop-for-review" },
  roles: [{ key: "subject", label: "Subject", accepts: ["raster"] }],
  targetSets: [],
  body: [{ kind: "call", id: "polish", title: "Polish portrait", tool: "gimpshop.set_layer_properties", target: { kind: "role", role: "subject" }, args: { visible: true } }],
} as const;

const project: LibraryProject = {
  id: "project-1", name: "Portraits", createdAt: 1, updatedAt: 1,
  documents: [{ id: "doc-1", title: "portrait.png", width: 32, height: 24, layerCount: 1, thumbnail: "data:image/png;base64,AA==", source: { kind: "snapshot", tileDocumentId: "tile-1" }, addedAt: 1 }],
};

async function saveSkill(): Promise<void> {
  Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: new IDBFactory() });
  const database = new AutomationMemoryDatabase();
  const result = await database.saveProcedureSkillVersion({
    skillId: "portrait-polish",
    version: 1,
    procedure: procedure as never,
    parameters: suggestProcedureSkillParameterSlotsV1(procedure as never),
  });
  if (result.status !== "created") throw new Error("failed fixture");
}

afterEach(() => { cleanup(); });

describe("Full Project saved Procedure Skill reuse", () => {
  it("keeps manual local scalar editing and opaque fresh-review handoff available before any provider advice", async () => {
    await saveSkill();
    const user = userEvent.setup();
    const handoffs: unknown[] = [];
    const listener = (event: Event) => handoffs.push((event as CustomEvent).detail);
    window.addEventListener("gimpshop:procedure-skill-review-handoff-v1", listener);
    render(<FullProjectRequestWorkspace project={project} onBack={vi.fn()} />);
    await user.type(screen.getByLabelText(/what do you want across this project/i), "Polish portrait colors");
    const choice = await screen.findByRole("radio", { name: /use saved skill portrait-polish version 1/i });
    expect(screen.getByRole("button", { name: /ask local companion for parameter suggestions/i })).toBeTruthy();
    await user.click(choice);
    expect(screen.getByRole("checkbox", { name: /polish portrait visible/i })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /load for fresh reviewed procedure/i }));
    expect(handoffs).toHaveLength(1);
    expect(JSON.stringify(handoffs[0])).not.toContain("agent-procedure");
    expect(JSON.stringify(handoffs[0])).not.toContain("portrait-polish");
    window.removeEventListener("gimpshop:procedure-skill-review-handoff-v1", listener);
  });
});
