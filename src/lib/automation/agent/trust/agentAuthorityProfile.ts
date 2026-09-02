/** Wire-only authority profiles. A parsed profile is a policy description, never consent. */
export const AGENT_AUTHORITY_PROFILE_VERSION = 'agent-authority-profile-v1' as const;
export type AgentAuthorityProfileId = 'interactive-s' | 'procedure-m' | 'project-l' | 'project-review-l';
export type AgentAuthorityProfile =
  | Readonly<{ version: typeof AGENT_AUTHORITY_PROFILE_VERSION; id: 'interactive-s'; surface: 'agent-run'; maxTurns: 20; maxMutations: 4; maxVisualObservations: 12; proofRule: 'each-mutation' }>
  | Readonly<{ version: typeof AGENT_AUTHORITY_PROFILE_VERSION; id: 'procedure-m'; surface: 'reviewed-procedure-v3'; maxMutations: 16; maxMilestoneSpan: 4; proofRule: 'checked-local' }>
  | Readonly<{ version: typeof AGENT_AUTHORITY_PROFILE_VERSION; id: 'project-l'; surface: 'project-batch'; maxTargets: 1000; maxMutationsPerTarget: 16; maxMilestoneTargets: 25; proofRule: 'canary-target-milestones' }>
  // ADR 0060: per-document interactive review over a project. Additive only — `project-l` above
  // stays byte-identical. Ceilings are interactive-scale on purpose, not batch-scale: a human
  // reviews every target, and MAX_DOCUMENT_TABS = 24 makes anything above 24 unreachable anyway.
  | Readonly<{ version: typeof AGENT_AUTHORITY_PROFILE_VERSION; id: 'project-review-l'; surface: 'agent-run'; maxTargets: 24; maxMutationsPerTarget: 4; proofRule: 'each-target-review' }>;

const own = Object.prototype.hasOwnProperty;
import { readDenseDataArray as readDenseCore, readExactDataRecord as readExactCore } from '@/lib/automation/core/index';

/**
 * Validates an ordinary object without invoking a caller-controlled getter. Consumers that
 * need values should use `readExactDataRecord`, which returns descriptor values rather than
 * reading from the untrusted object.
 */
export function hasExactDataKeys(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return readExactDataRecord(value, keys) !== null;
}

export function readExactDataRecord(value: unknown, keys: readonly string[]): Record<string, unknown> | null {
  try { if (value === null || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return null; } catch { return null; }
  return readExactCore(value, { required: keys }) as Record<string, unknown> | null;
}

export function isDenseDataArray(value: unknown, maxLength: number): value is readonly unknown[] {
  return readDenseDataArray(value, maxLength) !== null;
}

/** Returns descriptor values detached from an untrusted dense array. */
export function readDenseDataArray(value: unknown, maxLength: number): unknown[] | null {
  return readDenseCore(value, maxLength) as unknown[] | null;
}

/** Only call for newly reconstructed DTOs, never untrusted caller input. */
export function freezeDto<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Record<string, unknown>)) freezeDto(child);
    Object.freeze(value);
  }
  return value;
}

const profiles = freezeDto({
  'interactive-s': { version: AGENT_AUTHORITY_PROFILE_VERSION, id: 'interactive-s', surface: 'agent-run', maxTurns: 20, maxMutations: 4, maxVisualObservations: 12, proofRule: 'each-mutation' },
  'procedure-m': { version: AGENT_AUTHORITY_PROFILE_VERSION, id: 'procedure-m', surface: 'reviewed-procedure-v3', maxMutations: 16, maxMilestoneSpan: 4, proofRule: 'checked-local' },
  'project-l': { version: AGENT_AUTHORITY_PROFILE_VERSION, id: 'project-l', surface: 'project-batch', maxTargets: 1000, maxMutationsPerTarget: 16, maxMilestoneTargets: 25, proofRule: 'canary-target-milestones' },
  'project-review-l': { version: AGENT_AUTHORITY_PROFILE_VERSION, id: 'project-review-l', surface: 'agent-run', maxTargets: 24, maxMutationsPerTarget: 4, proofRule: 'each-target-review' },
} as const);
export const AGENT_AUTHORITY_PROFILES: Readonly<Record<AgentAuthorityProfileId, AgentAuthorityProfile>> = profiles;
export function parseAgentAuthorityProfile(value: unknown): AgentAuthorityProfile | null {
  const raw = readExactDataRecord(value, ['version', 'id']);
  if (!raw || raw.version !== AGENT_AUTHORITY_PROFILE_VERSION || typeof raw.id !== 'string') return null;
  return own.call(profiles, raw.id) ? profiles[raw.id as AgentAuthorityProfileId] : null;
}
