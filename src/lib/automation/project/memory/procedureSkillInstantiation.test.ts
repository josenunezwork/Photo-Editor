import { describe, expect, it } from "vitest";

import { createProcedureSkillVersionV1 } from "./types";
import {
  instantiateProcedureSkillV1,
  suggestProcedureSkillParameterSlotsV1,
} from "./procedureSkillInstantiation";

const procedure = {
  version: "agent-procedure-v3",
  title: "Layer polish",
  policy: { review: "after-every-mutation", assertionFailure: "stop-for-review" },
  roles: [{ key: "subject", label: "Subject", accepts: ["raster"] }],
  targetSets: [],
  body: [{
    kind: "call",
    id: "polish",
    title: "Polish subject",
    tool: "gimpshop.set_layer_properties",
    target: { kind: "role", role: "subject" },
    args: { visible: true, opacityBps: 6_000, blendMode: "normal" },
  }],
};

describe("instantiateProcedureSkillV1", () => {
  it("suggests exact typed call slots and re-admits a substituted V3 source", async () => {
    const slots = suggestProcedureSkillParameterSlotsV1(procedure as never);
    expect(slots.map((slot) => `${slot.nodeId}:${slot.field}`)).toEqual([
      "polish:visible", "polish:opacityBps", "polish:blendMode",
    ]);
    const skill = await createProcedureSkillVersionV1({
      skillId: "portrait-polish",
      version: 1,
      procedure,
      parameters: slots,
    }, 10);
    expect(skill).not.toBeNull();
    const result = await instantiateProcedureSkillV1(skill, [
      { key: "polish-visible", value: false },
      { key: "polish-opacity", value: 7_200 },
      { key: "polish-blend-mode", value: "multiply" },
    ]);
    expect(result.status).toBe("admitted");
    if (result.status !== "admitted") throw new Error("expected admitted source");
    expect(result.source).toContain('"opacityBps":7200');
    expect(result.procedure.body[0]).toMatchObject({
      args: { visible: false, opacityBps: 7_200, blendMode: "multiply" },
    });
  });

  it("rejects malformed, stale, and undeclared substitutions before a source can load", async () => {
    const slots = suggestProcedureSkillParameterSlotsV1(procedure as never);
    const skill = await createProcedureSkillVersionV1({
      skillId: "portrait-polish",
      version: 1,
      procedure,
      parameters: slots,
    }, 10);
    if (!skill) throw new Error("expected skill");
    expect(await instantiateProcedureSkillV1({ ...skill, artifactDigest: "0".repeat(64) }, [])).toEqual({
      status: "rejected", code: "invalid-skill",
    });
    expect(await instantiateProcedureSkillV1(skill, [
      { key: "polish-visible", value: "false" },
      { key: "polish-opacity", value: 7_200 },
      { key: "polish-blend-mode", value: "multiply" },
    ])).toEqual({ status: "rejected", code: "invalid-parameters" });
    expect(await instantiateProcedureSkillV1(skill, [
      { key: "polish-visible", value: false },
      { key: "polish-opacity", value: 7_200 },
      { key: "not-a-slot", value: "multiply" },
    ])).toEqual({ status: "rejected", code: "invalid-parameters" });
  });
});
