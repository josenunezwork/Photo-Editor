// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import {
  PROCEDURE_SKILL_HANDOFF_EVENT,
  consumeProcedureSkillHandoffV1,
  createProcedureSkillHandoffV1,
  dispatchProcedureSkillHandoffV1,
  resetProcedureSkillHandoffsForTest,
} from "./procedureSkillHandoff";

const draft = {
  skillId: "saved-layer-edit",
  version: 1,
  artifactDigest: "a".repeat(64),
  assignments: [],
} as const;

afterEach(() => resetProcedureSkillHandoffsForTest());

describe("procedure skill handoff dispatch", () => {
  it("revokes an opaque locator when no Reviewed Procedure receiver claims it", async () => {
    const handoffId = createProcedureSkillHandoffV1(draft);
    expect(handoffId).toBeTruthy();
    expect(dispatchProcedureSkillHandoffV1(handoffId!)).toBe(false);
    await expect(consumeProcedureSkillHandoffV1(handoffId)).resolves.toEqual({
      status: "rejected",
      code: "missing",
    });
  });

  it("reports success only after a live receiver synchronously claims the locator", async () => {
    let consumption: ReturnType<typeof consumeProcedureSkillHandoffV1> | null = null;
    const onHandoff = (event: Event) => {
      const detail = (event as CustomEvent<{ handoffId?: unknown }>).detail;
      consumption = consumeProcedureSkillHandoffV1(detail?.handoffId);
    };
    window.addEventListener(PROCEDURE_SKILL_HANDOFF_EVENT, onHandoff);
    const handoffId = createProcedureSkillHandoffV1(draft);
    expect(dispatchProcedureSkillHandoffV1(handoffId!)).toBe(true);
    window.removeEventListener(PROCEDURE_SKILL_HANDOFF_EVENT, onHandoff);
    expect(consumption).not.toBeNull();
    await expect(consumption!).resolves.toMatchObject({
      status: "rejected",
      code: "missing-skill",
    });
  });
});
