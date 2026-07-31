/**
 * Closed version dispatch for imported Reviewed Procedure data.
 *
 * This is intentionally an admission-only seam: it does not upgrade, convert,
 * execute, persist, or otherwise grant authority to either procedure version.
 * The version discriminator is read only from an ordinary own data property so
 * a getter, prototype property, symbol, or hostile proxy cannot select a parser.
 */
import {
  AGENT_PROCEDURE_VERSION,
  MAX_AGENT_PROCEDURE_JSON_BYTES,
  type AgentProcedureV1,
} from "./agentProcedure";
import {
  AGENT_PROCEDURE_V2_VERSION,
  MAX_AGENT_PROCEDURE_V2_JSON_BYTES,
  type AgentProcedureV2,
} from "./agentProcedureV2";
import {
  AGENT_PROCEDURE_V3_VERSION,
  MAX_AGENT_PROCEDURE_V3_JSON_BYTES,
  type AgentProcedureV3,
} from "./agentProcedureV3";
import {
  admitAgentProcedureWorkspacePolicyV1,
  type AgentProcedureWorkspaceAuditV1,
  type AgentProcedureWorkspacePolicyFailureCode,
} from "./agentProcedureWorkspacePolicy";
import {
  admitAgentProcedureWorkspacePolicyV2,
  type AgentProcedureWorkspaceAuditV2,
  type AgentProcedureWorkspacePolicyFailureCodeV2,
} from "./agentProcedureWorkspacePolicyV2";
import {
  admitAgentProcedureWorkspacePolicyV3,
  type AgentProcedureWorkspaceAuditV3,
  type AgentProcedureWorkspacePolicyFailureCodeV3,
} from "./agentProcedureWorkspacePolicyV3";

const OWN = Object.prototype.hasOwnProperty;
const ARRAY_IS_ARRAY = Array.isArray;
const OBJECT_GET_OWN_PROPERTY_DESCRIPTOR = Object.getOwnPropertyDescriptor;
const OBJECT_GET_OWN_PROPERTY_DESCRIPTORS = Object.getOwnPropertyDescriptors;
const OBJECT_GET_OWN_PROPERTY_NAMES = Object.getOwnPropertyNames;
const OBJECT_GET_OWN_PROPERTY_SYMBOLS = Object.getOwnPropertySymbols;
const OBJECT_GET_PROTOTYPE_OF = Object.getPrototypeOf;
const INVALID_JSON = Symbol("invalid-json");
const MAX_RAW_IMPORT_BYTES = Math.min(
  MAX_AGENT_PROCEDURE_JSON_BYTES,
  MAX_AGENT_PROCEDURE_V2_JSON_BYTES,
  MAX_AGENT_PROCEDURE_V3_JSON_BYTES,
);

export type AgentProcedureVersionedWorkspacePolicyFailureCode =
  | AgentProcedureWorkspacePolicyFailureCode
  | AgentProcedureWorkspacePolicyFailureCodeV2
  | AgentProcedureWorkspacePolicyFailureCodeV3
  | "unsupported-version";

export type AgentProcedureVersionedWorkspacePolicyResult =
  | Readonly<{
      readonly status: "admitted";
      readonly version: typeof AGENT_PROCEDURE_VERSION;
      readonly procedure: AgentProcedureV1;
      readonly audit: AgentProcedureWorkspaceAuditV1;
    }>
  | Readonly<{
      readonly status: "admitted";
      readonly version: typeof AGENT_PROCEDURE_V2_VERSION;
      readonly procedure: AgentProcedureV2;
      readonly audit: AgentProcedureWorkspaceAuditV2;
    }>
  | Readonly<{
      readonly status: "admitted";
      readonly version: typeof AGENT_PROCEDURE_V3_VERSION;
      readonly procedure: AgentProcedureV3;
      readonly audit: AgentProcedureWorkspaceAuditV3;
    }>
  | Readonly<{
      readonly status: "rejected";
      readonly code: AgentProcedureVersionedWorkspacePolicyFailureCode;
    }>;

function reject(
  code: AgentProcedureVersionedWorkspacePolicyFailureCode,
): AgentProcedureVersionedWorkspacePolicyResult {
  return Object.freeze({ status: "rejected" as const, code });
}

/**
 * Returns only a plain root object with an own enumerable data `version` field.
 * Descriptor reads (rather than property reads) avoid invoking user accessors.
 * A transparent Proxy cannot be reliably identified by JavaScript; failures or
 * inconsistencies from any reflective operation are nevertheless fail-closed.
 */
function ordinaryVersion(
  value: unknown,
):
  | typeof AGENT_PROCEDURE_VERSION
  | typeof AGENT_PROCEDURE_V2_VERSION
  | typeof AGENT_PROCEDURE_V3_VERSION
  | null {
  try {
    if (value === null || typeof value !== "object" || ARRAY_IS_ARRAY(value))
      return null;
    if (
      OBJECT_GET_PROTOTYPE_OF(value) !== Object.prototype ||
      OBJECT_GET_OWN_PROPERTY_SYMBOLS(value).length !== 0
    )
      return null;
    const descriptors = OBJECT_GET_OWN_PROPERTY_DESCRIPTORS(value);
    const names = OBJECT_GET_OWN_PROPERTY_NAMES(descriptors);
    for (let index = 0; index < names.length; index += 1) {
      const descriptor = OBJECT_GET_OWN_PROPERTY_DESCRIPTOR(
        descriptors,
        names[index],
      );
      if (!descriptor || !OWN.call(descriptor, "value")) return null;
      const propertyDescriptor = descriptor.value;
      if (
        propertyDescriptor === null ||
        typeof propertyDescriptor !== "object" ||
        !OWN.call(propertyDescriptor, "enumerable") ||
        propertyDescriptor.enumerable !== true ||
        !OWN.call(propertyDescriptor, "value")
      )
        return null;
    }
    const versionDescriptor = OBJECT_GET_OWN_PROPERTY_DESCRIPTOR(
      descriptors,
      "version",
    );
    if (!versionDescriptor || !OWN.call(versionDescriptor, "value"))
      return null;
    const version = versionDescriptor.value;
    if (
      !version ||
      !version.enumerable ||
      !OWN.call(version, "value") ||
      typeof version.value !== "string"
    )
      return null;
    if (
      version.value !== AGENT_PROCEDURE_VERSION &&
      version.value !== AGENT_PROCEDURE_V2_VERSION &&
      version.value !== AGENT_PROCEDURE_V3_VERSION
    )
      return null;
    // Ensure no descriptor changed while the proxy traps were being consulted.
    const confirmed = OBJECT_GET_OWN_PROPERTY_DESCRIPTOR(value, "version");
    if (
      !confirmed ||
      !confirmed.enumerable ||
      !OWN.call(confirmed, "value") ||
      confirmed.value !== version.value
    )
      return null;
    return version.value;
  } catch {
    return null;
  }
}

function importSource(input: unknown): unknown | typeof INVALID_JSON {
  if (typeof input !== "string") return input;
  // This bound applies before JSON.parse, including whitespace and multi-byte text.
  if (input.length > MAX_RAW_IMPORT_BYTES) return INVALID_JSON;
  try {
    if (new TextEncoder().encode(input).byteLength > MAX_RAW_IMPORT_BYTES)
      return INVALID_JSON;
  } catch {
    return INVALID_JSON;
  }
  try {
    return JSON.parse(input) as unknown;
  } catch {
    return INVALID_JSON;
  }
}

/**
 * Selects exactly one existing version policy from a closed literal version.
 * No cross-version digest comparison or automatic conversion is permitted.
 */
export async function admitAgentProcedureVersionedWorkspacePolicy(
  input: unknown,
  expectedDigest?: unknown,
): Promise<AgentProcedureVersionedWorkspacePolicyResult> {
  const source = importSource(input);
  if (source === INVALID_JSON) return reject("invalid-json");
  const version = ordinaryVersion(source);
  if (!version) return reject("unsupported-version");

  if (version === AGENT_PROCEDURE_VERSION) {
    const result = await admitAgentProcedureWorkspacePolicyV1(
      source,
      expectedDigest,
    );
    if (result.status === "rejected") return reject(result.code);
    return Object.freeze({
      status: "admitted" as const,
      version,
      procedure: result.procedure,
      audit: result.audit,
    });
  }

  if (version === AGENT_PROCEDURE_V2_VERSION) {
    const result = await admitAgentProcedureWorkspacePolicyV2(
      source,
      expectedDigest,
    );
    if (result.status === "rejected") return reject(result.code);
    return Object.freeze({
      status: "admitted" as const,
      version,
      procedure: result.procedure,
      audit: result.audit,
    });
  }

  const result = await admitAgentProcedureWorkspacePolicyV3(
    source,
    expectedDigest,
  );
  if (result.status === "rejected") return reject(result.code);
  return Object.freeze({
    status: "admitted" as const,
    version,
    procedure: result.procedure,
    audit: result.audit,
  });
}
