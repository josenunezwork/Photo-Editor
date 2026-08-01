import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";

import { AutomationMemoryDatabase } from "@/lib/automation/project/memory";

import { createAutomationMemoryStore } from "./automationMemoryStore";

const draft = {
  skillId: "portrait-polish",
  version: 1,
  procedure: {
    version: "agent-procedure-v3",
    title: "Portrait polish",
    policy: { review: "after-every-mutation", assertionFailure: "stop-for-review" },
    roles: [{ key: "subject", label: "Subject", accepts: ["raster"] }],
    targetSets: [],
    body: [{ kind: "call", id: "opacity", title: "Set opacity", tool: "gimpshop.set_layer_properties", target: { kind: "role", role: "subject" }, args: { opacityBps: 6_000 } }],
  },
  parameters: [{ key: "opacity-opacity", label: "Set opacity opacity", nodeId: "opacity", field: "opacityBps", valueType: "basis-points" }],
};

describe("createAutomationMemoryStore", () => {
  it("hydrates only verified local skill versions and refreshes after immutable writes", async () => {
    const database = new AutomationMemoryDatabase({ databaseName: `memory-store-${crypto.randomUUID()}`, indexedDb: new IDBFactory(), now: () => 100 });
    const store = createAutomationMemoryStore(database);
    await store.getState().hydrate();
    expect(store.getState()).toMatchObject({ hydrationState: "ready", skills: [] });
    expect((await store.getState().saveSkill(draft)).status).toBe("created");
    expect(store.getState().skills).toHaveLength(1);
    expect(await store.getState().deleteSkill("portrait-polish", 1)).toEqual({ status: "deleted", deletedExemplars: 0 });
    expect(store.getState().skills).toEqual([]);
  });
});
