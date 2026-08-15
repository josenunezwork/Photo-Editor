import {
  AutomationMemoryDatabase,
  parseProcedureSkillIdV1,
  type ProcedureSkillVersionV1,
} from "@/lib/automation/project/memory";
// IMP24: type-only at module scope, loaded on use. Instantiating a saved
// procedure skill happens only when a person actually redeems one — never on
// this module's eager, install-precached render path — and its transitive
// admission-policy graph (agentProcedureWorkspacePolicy{,V2,V3},
// agentProcedureVersionedWorkspacePolicy, agentProcedureExecutionPolicyV3,
// agentPhotoAction) is ~4.5 kB gzip that every visitor would otherwise
// install. See ADR 0024.
import type { ProcedureSkillParameterAssignmentV1 } from "@/lib/automation/project/memory/procedureSkillInstantiation";

/**
 * The DOM only carries this opaque process-local id. Source JSON, review
 * state, role bindings, previews, leases, and authority never cross it.
 */
export const PROCEDURE_SKILL_HANDOFF_EVENT =
  "gimpshop:procedure-skill-review-handoff-v1";
export const PROCEDURE_SKILL_HANDOFF_ACK_EVENT =
  "gimpshop:procedure-skill-review-handoff-ack-v1";

export interface ProcedureSkillHandoffEventDetailV1 {
  readonly handoffId: string;
}

export interface ProcedureSkillHandoffDraftV1 {
  readonly skillId: string;
  readonly version: number;
  readonly artifactDigest: string;
  readonly assignments: readonly ProcedureSkillParameterAssignmentV1[];
}

export type ConsumeProcedureSkillHandoffResultV1 =
  | Readonly<{
      readonly status: "admitted";
      readonly source: string;
      /** Fixed locator plus bounded scalar values; never procedure source or authority. */
      readonly lineage: ProcedureSkillHandoffDraftV1;
    }>
  | Readonly<{
      readonly status: "rejected";
      readonly code:
        | "missing"
        | "replayed"
        | "invalid-handoff"
        | "missing-skill"
        | "stale-skill"
        | "invalid-skill";
    }>;

type HandoffRecord = Readonly<{
  readonly draft: ProcedureSkillHandoffDraftV1;
  consumed: boolean;
}>;

const records = new Map<string, HandoffRecord>();
let nextId = 0;

function isDigest(value: string): boolean {
  return /^[a-f0-9]{64}$/.test(value);
}

function validAssignment(value: ProcedureSkillParameterAssignmentV1): boolean {
  return typeof value.key === "string" && value.key.length > 0 &&
    (typeof value.value === "boolean" ||
      typeof value.value === "string" ||
      (typeof value.value === "number" && Number.isSafeInteger(value.value)));
}

function validDraft(value: ProcedureSkillHandoffDraftV1): boolean {
  return parseProcedureSkillIdV1(value.skillId) !== null &&
    Number.isSafeInteger(value.version) && value.version > 0 &&
    isDigest(value.artifactDigest) &&
    Array.isArray(value.assignments) && value.assignments.every(validAssignment);
}

function opaqueId(): string {
  nextId += 1;
  return `procedure-skill-handoff-${nextId}-${crypto.randomUUID()}`;
}

/** Creates one one-use local locator. It deliberately stores no procedure source. */
export function createProcedureSkillHandoffV1(
  draft: ProcedureSkillHandoffDraftV1,
): string | null {
  if (!validDraft(draft)) return null;
  const handoffId = opaqueId();
  const assignments = Object.freeze(draft.assignments.map((assignment) =>
    Object.freeze({ key: assignment.key, value: assignment.value }),
  ));
  records.set(handoffId, Object.freeze({
    consumed: false,
    draft: Object.freeze({
      skillId: draft.skillId,
      version: draft.version,
      artifactDigest: draft.artifactDigest,
      assignments,
    }),
  }));
  return handoffId;
}

/**
 * Publishes only an opaque id so a separately mounted Reviewed Procedure can
 * load it. Dispatch succeeds only when a live receiver synchronously claims
 * the one-use record; an unclaimed record is revoked immediately.
 */
export function dispatchProcedureSkillHandoffV1(handoffId: string): boolean {
  if (!records.has(handoffId) || typeof window === "undefined") return false;
  window.dispatchEvent(new CustomEvent<ProcedureSkillHandoffEventDetailV1>(
    PROCEDURE_SKILL_HANDOFF_EVENT,
    { detail: Object.freeze({ handoffId }) },
  ));
  const claimed = records.get(handoffId)?.consumed === true;
  if (!claimed) records.delete(handoffId);
  return claimed;
}

/**
 * Marks the locator consumed before storage I/O. The durable row is then
 * reloaded and its digest rechecked before instantiation/re-admission.
 */
export async function consumeProcedureSkillHandoffV1(
  handoffId: unknown,
  database = new AutomationMemoryDatabase(),
): Promise<ConsumeProcedureSkillHandoffResultV1> {
  if (typeof handoffId !== "string")
    return Object.freeze({ status: "rejected", code: "invalid-handoff" });
  const record = records.get(handoffId);
  if (!record) return Object.freeze({ status: "rejected", code: "missing" });
  if (record.consumed)
    return Object.freeze({ status: "rejected", code: "replayed" });
  records.set(handoffId, Object.freeze({ ...record, consumed: true }));
  let skill: ProcedureSkillVersionV1 | null;
  try {
    skill = await database.loadProcedureSkillVersion(
      record.draft.skillId,
      record.draft.version,
    );
  } catch {
    return Object.freeze({ status: "rejected", code: "missing-skill" });
  }
  if (!skill) return Object.freeze({ status: "rejected", code: "missing-skill" });
  if (skill.artifactDigest !== record.draft.artifactDigest)
    return Object.freeze({ status: "rejected", code: "stale-skill" });
  const { instantiateProcedureSkillV1 } = await import(
    "@/lib/automation/project/memory/procedureSkillInstantiation"
  );
  const instantiated = await instantiateProcedureSkillV1(
    skill,
    record.draft.assignments,
  );
  if (instantiated.status !== "admitted")
    return Object.freeze({ status: "rejected", code: "invalid-skill" });
  return Object.freeze({
    status: "admitted",
    source: instantiated.source,
    lineage: record.draft,
  });
}

/** Test-only reset; ordinary application code has no delete/retry path. */
export function resetProcedureSkillHandoffsForTest(): void {
  records.clear();
  nextId = 0;
}
