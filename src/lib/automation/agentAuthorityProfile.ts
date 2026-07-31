/** Wire-only authority profiles. A parsed profile is a policy description, never consent. */
export const AGENT_AUTHORITY_PROFILE_VERSION = "agent-authority-profile-v1" as const;
export type AgentAuthorityProfileId = "interactive-s" | "procedure-m" | "project-l";
export type AgentAuthorityProfile =
  | Readonly<{ version: typeof AGENT_AUTHORITY_PROFILE_VERSION; id: "interactive-s"; surface: "agent-run"; maxTurns: 8; maxMutations: 4; maxVisualObservations: 5; proofRule: "each-mutation" }>
  | Readonly<{ version: typeof AGENT_AUTHORITY_PROFILE_VERSION; id: "procedure-m"; surface: "reviewed-procedure-v3"; maxMutations: 16; maxMilestoneSpan: 4; proofRule: "checked-local" }>
  | Readonly<{ version: typeof AGENT_AUTHORITY_PROFILE_VERSION; id: "project-l"; surface: "project-batch"; maxTargets: 1000; maxMutationsPerTarget: 16; maxMilestoneTargets: 25; proofRule: "canary-target-milestones" }>;

const own = Object.prototype.hasOwnProperty;
const defineOwnProperty = Object.defineProperty;

/**
 * Validates an ordinary object without invoking a caller-controlled getter. Consumers that
 * need values should use `readExactDataRecord`, which returns descriptor values rather than
 * reading from the untrusted object.
 */
export function hasExactDataKeys(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return readExactDataRecord(value, keys) !== null;
}

export function readExactDataRecord(value: unknown, keys: readonly string[]): Record<string, unknown> | null {
  try {
    if (value === null || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype || Object.getOwnPropertySymbols(value).length !== 0) return null;
    const names = Object.getOwnPropertyNames(value);
    if (names.length !== keys.length) return null;
    const output: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    for (const key of keys) {
      if (!own.call(value, key) || !names.includes(key)) return null;
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) return null;
      output[key] = descriptor.value;
    }
    return output;
  } catch { return null; }
}

export function isDenseDataArray(value: unknown, maxLength: number): value is readonly unknown[] {
  return readDenseDataArray(value, maxLength) !== null;
}

/** Returns descriptor values detached from an untrusted dense array. */
export function readDenseDataArray(value: unknown, maxLength: number): unknown[] | null {
  try {
    if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || Object.getOwnPropertySymbols(value).length !== 0) return null;
    const names = Object.getOwnPropertyNames(value);
    const length = Object.getOwnPropertyDescriptor(value, "length");
    if (!length || length.enumerable || !("value" in length) || !Number.isSafeInteger(length.value) || length.value < 0 || length.value > maxLength) return null;
    const arrayLength = length.value;
    if (names.length !== arrayLength + 1 || names[names.length - 1] !== "length") return null;
    const output: unknown[] = [];
    for (let index = 0; index < arrayLength; index += 1) {
      const key = String(index); const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !descriptor.enumerable || !("value" in descriptor) || !names.includes(key)) return null;
      // Defining an own data property avoids Array.prototype numeric setters installed by
      // hostile callers. `push` and assignment would invoke those setters for a fresh array.
      defineOwnProperty(output, key, { value: descriptor.value, enumerable: true, configurable: true, writable: true });
    }
    return output;
  } catch { return null; }
}

/** Only call for newly reconstructed DTOs, never untrusted caller input. */
export function freezeDto<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Record<string, unknown>)) freezeDto(child);
    Object.freeze(value);
  }
  return value;
}

const profiles = freezeDto({
  "interactive-s": { version: AGENT_AUTHORITY_PROFILE_VERSION, id: "interactive-s", surface: "agent-run", maxTurns: 8, maxMutations: 4, maxVisualObservations: 5, proofRule: "each-mutation" },
  "procedure-m": { version: AGENT_AUTHORITY_PROFILE_VERSION, id: "procedure-m", surface: "reviewed-procedure-v3", maxMutations: 16, maxMilestoneSpan: 4, proofRule: "checked-local" },
  "project-l": { version: AGENT_AUTHORITY_PROFILE_VERSION, id: "project-l", surface: "project-batch", maxTargets: 1000, maxMutationsPerTarget: 16, maxMilestoneTargets: 25, proofRule: "canary-target-milestones" },
} as const);
export const AGENT_AUTHORITY_PROFILES: Readonly<Record<AgentAuthorityProfileId, AgentAuthorityProfile>> = profiles;
export function parseAgentAuthorityProfile(value: unknown): AgentAuthorityProfile | null {
  const raw = readExactDataRecord(value, ["version", "id"]);
  if (!raw || raw.version !== AGENT_AUTHORITY_PROFILE_VERSION || typeof raw.id !== "string") return null;
  return own.call(profiles, raw.id) ? profiles[raw.id as AgentAuthorityProfileId] : null;
}
