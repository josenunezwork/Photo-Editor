import "fake-indexeddb/auto";
import { afterEach, describe, expect, it } from "vitest";

import { AutomationMemoryDatabase } from "@/lib/automation/project/memory";
import { createProcedureSkillVersionV1 } from "@/lib/automation/project/memory";
import { suggestProcedureSkillParameterSlotsV1 } from "@/lib/automation/project/memory/procedureSkillInstantiation";

import {
  consumeProcedureSkillHandoffV1,
  createProcedureSkillHandoffV1,
  resetProcedureSkillHandoffsForTest,
} from "./procedureSkillHandoff";

const procedure = {
  version: "agent-procedure-v3",
  title: "Local polish",
  policy: { review: "after-every-mutation", assertionFailure: "stop-for-review" },
  roles: [{ key: "subject", label: "Subject", accepts: ["raster"] }],
  targetSets: [],
  body: [{ kind: "call", id: "show", title: "Show subject", tool: "gimpshop.set_layer_properties", target: { kind: "role", role: "subject" }, args: { visible: true, opacityBps: 6000, blendMode: "normal" } }],
} as const;

async function saved(database: AutomationMemoryDatabase) {
  const artifact = await createProcedureSkillVersionV1({
    skillId: "local-polish",
    version: 1,
    procedure: procedure as never,
    parameters: suggestProcedureSkillParameterSlotsV1(procedure as never),
  }, 10);
  if (!artifact) throw new Error("fixture failed");
  const saved = await database.saveProcedureSkillVersion({
    skillId: artifact.skillId,
    version: artifact.version,
    procedure: artifact.procedure,
    parameters: artifact.parameters,
  });
  if (saved.status !== "created") throw new Error("fixture storage failed");
  return saved.skill;
}

afterEach(() => resetProcedureSkillHandoffsForTest());

describe("procedure skill review handoff", () => {
  it("reloads the exact artifact and makes a one-use fresh source with no authority", async () => {
    const database = new AutomationMemoryDatabase({ databaseName: `handoff-${crypto.randomUUID()}` });
    const artifact = await saved(database);
    const assignments = [{ key: "show-visible", value: true }, { key: "show-opacity", value: 6000 }, { key: "show-blend-mode", value: "normal" }] as const;
    const id = createProcedureSkillHandoffV1({ skillId: artifact.skillId, version: artifact.version, artifactDigest: artifact.artifactDigest, assignments });
    expect(id).toBeTruthy();
    const consumed = await consumeProcedureSkillHandoffV1(id, database);
    expect(consumed).toMatchObject({ status: "admitted", source: expect.any(String) });
    await expect(consumeProcedureSkillHandoffV1(id, database)).resolves.toEqual({ status: "rejected", code: "replayed" });
  });

  it("fails closed for deleted or digest-mismatched local artifacts", async () => {
    const database = new AutomationMemoryDatabase({ databaseName: `handoff-${crypto.randomUUID()}` });
    const artifact = await saved(database);
    const assignments = [{ key: "show-visible", value: true }, { key: "show-opacity", value: 6000 }, { key: "show-blend-mode", value: "normal" }] as const;
    const stale = createProcedureSkillHandoffV1({ skillId: artifact.skillId, version: artifact.version, artifactDigest: "0".repeat(64), assignments });
    await expect(consumeProcedureSkillHandoffV1(stale, database)).resolves.toEqual({ status: "rejected", code: "stale-skill" });
    const deleted = createProcedureSkillHandoffV1({ skillId: artifact.skillId, version: artifact.version, artifactDigest: artifact.artifactDigest, assignments });
    await database.deleteProcedureSkillVersion(artifact.skillId, artifact.version);
    await expect(consumeProcedureSkillHandoffV1(deleted, database)).resolves.toEqual({ status: "rejected", code: "missing-skill" });
  });
});
