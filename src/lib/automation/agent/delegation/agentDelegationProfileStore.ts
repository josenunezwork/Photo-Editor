/**
 * AX7 delegation-profile persistence — the only module in this lane that
 * touches a storage API.
 *
 * `localStorage`, not IndexedDB, and the reason is the local erase path:
 * `isGimpshopKey` in `src/lib/hosted/localPrivacy.ts` matches every key
 * starting `gimpshop:` or `gimpshop.`, so Erase Local Data covers this
 * library with zero edits to a file outside this lane. An IndexedDB store
 * would instead require appending a name to the hand-maintained
 * `PRIVATE_DATABASES` list. The document is at most eight bounded posture
 * bundles; it does not need a database.
 *
 * What is stored is POSTURE ONLY. Session allowlist grants are
 * in-memory-session-only by ADR 0010/0021 and never reach this module: the
 * codec's closed-key parser cannot even represent one, and the store test
 * pins the serialized bytes against every grant-shaped field name.
 *
 * Reading NEVER writes. A malformed stored value stays on disk so the
 * operator can inspect or export it; only an explicit human save or clear
 * overwrites it, and clear removes the key rather than writing a default.
 * Every uncertain load resolves to a coded refusal whose documented fallback
 * is MORE review: the built-in baseline profile (review-every-change,
 * catalog-default policy, Plan Mode off). Quota, private mode, and a dead
 * channel all return codes, never throw — the quota path is fail-closed and
 * visible, never silent.
 */
import {
  baselineAgentDelegationProfileV1,
  parseAgentDelegationProfileDocumentTextV1,
  agentDelegationProfileListProblemV1,
  serializeAgentDelegationProfileDocumentV1,
  type AgentDelegationProfileRefusalCodeV1,
  type AgentDelegationProfileV1,
} from './agentDelegationProfile';

/** `gimpshop:camelCase`, matching `agentOperationPolicyStore.ts` and siblings. */
export const AGENT_DELEGATION_PROFILE_STORAGE_KEY = 'gimpshop:agentDelegationProfiles';

export type AgentDelegationProfileStorageCodeV1 =
  | 'profile-storage-unavailable'
  | 'profile-storage-write-failed';

/**
 * What a load produced. A degraded read carries no profile list at all;
 * callers fall back to `baselineAgentDelegationProfileV1()`, which is more
 * review than any stored posture could have removed.
 */
export type AgentDelegationProfileResolutionV1 =
  | Readonly<{
      readonly status: 'ready';
      readonly origin: 'built-in-baseline' | 'stored';
      readonly profiles: readonly AgentDelegationProfileV1[];
    }>
  | Readonly<{
      readonly status: 'unreadable';
      readonly code: AgentDelegationProfileRefusalCodeV1 | 'profile-storage-unavailable';
    }>;

export type AgentDelegationProfileWriteResultV1 =
  | Readonly<{ readonly ok: true }>
  | Readonly<{
      readonly ok: false;
      readonly code:
        | AgentDelegationProfileStorageCodeV1
        | 'profile-library-too-large'
        | 'profile-duplicate-id';
    }>;

/**
 * Resolves the ambient storage without ever throwing. A browser that blocks
 * storage entirely throws on property access, not only on `getItem`.
 */
function ambientStorage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function resolveStorage(storage?: Storage | null): Storage | null {
  return storage === undefined ? ambientStorage() : storage;
}

/**
 * Loads the profile library. Nothing is ever written on this path, including
 * on failure; an absent key is not a degraded state — it is the baseline
 * every existing installation starts from.
 */
export function loadAgentDelegationProfilesV1(
  storage?: Storage | null,
): AgentDelegationProfileResolutionV1 {
  const target = resolveStorage(storage);
  if (!target) {
    return Object.freeze({
      status: 'unreadable' as const,
      code: 'profile-storage-unavailable' as const,
    });
  }
  let raw: string | null;
  try {
    raw = target.getItem(AGENT_DELEGATION_PROFILE_STORAGE_KEY);
  } catch {
    return Object.freeze({
      status: 'unreadable' as const,
      code: 'profile-storage-unavailable' as const,
    });
  }
  if (raw === null || raw === undefined) {
    return Object.freeze({
      status: 'ready' as const,
      origin: 'built-in-baseline' as const,
      profiles: Object.freeze([baselineAgentDelegationProfileV1()]),
    });
  }
  const parsed = parseAgentDelegationProfileDocumentTextV1(raw);
  if (!parsed.ok) return Object.freeze({ status: 'unreadable' as const, code: parsed.code });
  return Object.freeze({
    status: 'ready' as const,
    origin: 'stored' as const,
    profiles: parsed.profiles,
  });
}

/**
 * Persists the profile library. The list shape (count cap, unique ids) is
 * checked BEFORE any byte is serialized or written, so an over-cap save is a
 * visible coded refusal, and a quota failure surfaces as
 * `profile-storage-write-failed` rather than a silent partial state.
 */
export function saveAgentDelegationProfilesV1(
  profiles: readonly AgentDelegationProfileV1[],
  storage?: Storage | null,
): AgentDelegationProfileWriteResultV1 {
  const problem = agentDelegationProfileListProblemV1(profiles);
  if (problem) return Object.freeze({ ok: false as const, code: problem });
  const target = resolveStorage(storage);
  if (!target) {
    return Object.freeze({ ok: false as const, code: 'profile-storage-unavailable' as const });
  }
  let serialized: string;
  try {
    serialized = serializeAgentDelegationProfileDocumentV1(profiles);
  } catch {
    return Object.freeze({ ok: false as const, code: 'profile-storage-write-failed' as const });
  }
  try {
    target.setItem(AGENT_DELEGATION_PROFILE_STORAGE_KEY, serialized);
  } catch {
    // QuotaExceededError, private mode, or a dead channel: fail closed and
    // visibly. The previously stored value, if any, is left standing.
    return Object.freeze({ ok: false as const, code: 'profile-storage-write-failed' as const });
  }
  return Object.freeze({ ok: true as const });
}

/**
 * The single overwrite path for a malformed stored value: an explicit human
 * clear. It removes the key rather than writing a default library, so "no
 * stored profiles" stays literally absent.
 */
export function clearAgentDelegationProfilesV1(
  storage?: Storage | null,
): AgentDelegationProfileWriteResultV1 {
  const target = resolveStorage(storage);
  if (!target) {
    return Object.freeze({ ok: false as const, code: 'profile-storage-unavailable' as const });
  }
  try {
    target.removeItem(AGENT_DELEGATION_PROFILE_STORAGE_KEY);
  } catch {
    return Object.freeze({ ok: false as const, code: 'profile-storage-write-failed' as const });
  }
  return Object.freeze({ ok: true as const });
}
