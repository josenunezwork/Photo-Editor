/**
 * AX24 trust-graduation persistence — the only module in this lane that
 * touches a storage API.
 *
 * `localStorage`, not IndexedDB, and the reason is the local erase path:
 * `isGimpshopKey` in `src/lib/hosted/localPrivacy.ts` matches every key
 * starting `gimpshop:` or `gimpshop.`, so Erase Local Data covers this
 * memory with zero edits to a file outside this lane. An IndexedDB store
 * would instead require appending a name to the hand-maintained
 * `PRIVATE_DATABASES` list. The document is at most one bounded suppression
 * row per operation class; it does not need a database.
 *
 * What is stored is the DOWN-PATH ONLY (ADR 0065): durable, expiring
 * "do not offer this class" records. No session allowlist grant, no
 * acceptance, and no dial position is ever serialized — grants stay
 * in-memory-session-only by ADR 0010/0021 and never reach this module; the
 * codec's closed-key parser cannot even represent one, and the store test
 * pins the serialized bytes against every grant-shaped field name. Nothing
 * on a load path constructs, restores, or extends a grant, under any wording
 * (ADR 0065's verification boundary); a load produces exactly a
 * suppression-document resolution and nothing else.
 *
 * Fail direction (ADR 0065 decision 5, the opposite of ADR 0014's): an
 * unreadable or malformed memory means NO graduation is offered. Reading
 * NEVER writes — a malformed stored value stays on disk byte-unchanged so
 * the operator can inspect it; only an explicit save or clear overwrites it,
 * and clear removes the key rather than writing a default. Quota, private
 * mode, and a dead channel all return codes, never throw; a failed write
 * leaves the previously stored value standing.
 */
import {
  createAgentTrustGraduationDocumentV1,
  parseAgentTrustGraduationDocumentTextV1,
  serializeAgentTrustGraduationDocumentV1,
  type AgentTrustGraduationDocumentV1,
} from './agentTrustGraduation';

/** `gimpshop:camelCase`, matching `agentOperationPolicyStore.ts` and siblings. */
export const AGENT_TRUST_GRADUATION_STORAGE_KEY = 'gimpshop:agentTrustGraduation';

export type AgentTrustGraduationStorageCodeV1 =
  | 'graduation-storage-unavailable'
  | 'graduation-storage-write-failed';

/**
 * What a load produced. A degraded read carries no suppression document at
 * all; callers must treat it as "offer nothing" (`suppressions: null` in the
 * offer-plan input), NEVER as an empty suppression list — an unreadable
 * down-path memory must not loosen anything (a revoked class staying
 * revoked is the point of the memory).
 */
export type AgentTrustGraduationResolutionV1 =
  | Readonly<{
      readonly status: 'ready';
      readonly origin: 'empty-baseline' | 'stored';
      readonly document: AgentTrustGraduationDocumentV1;
    }>
  | Readonly<{
      readonly status: 'unreadable';
      readonly code:
        | 'graduation-document-too-large'
        | 'graduation-document-invalid'
        | 'graduation-storage-unavailable';
    }>;

export type AgentTrustGraduationWriteResultV1 =
  | Readonly<{ readonly ok: true }>
  | Readonly<{
      readonly ok: false;
      readonly code: AgentTrustGraduationStorageCodeV1 | 'graduation-document-invalid';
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
 * Loads the suppression memory. Nothing is ever written on this path,
 * including on failure; an absent key is not a degraded state — it is the
 * baseline every existing installation starts from (nothing suppressed,
 * because nothing was ever revoked or degraded).
 */
export function loadAgentTrustGraduationV1(
  storage?: Storage | null,
): AgentTrustGraduationResolutionV1 {
  const target = resolveStorage(storage);
  if (!target) {
    return Object.freeze({
      status: 'unreadable' as const,
      code: 'graduation-storage-unavailable' as const,
    });
  }
  let raw: string | null;
  try {
    raw = target.getItem(AGENT_TRUST_GRADUATION_STORAGE_KEY);
  } catch {
    return Object.freeze({
      status: 'unreadable' as const,
      code: 'graduation-storage-unavailable' as const,
    });
  }
  if (raw === null || raw === undefined) {
    return Object.freeze({
      status: 'ready' as const,
      origin: 'empty-baseline' as const,
      document: createAgentTrustGraduationDocumentV1(),
    });
  }
  const parsed = parseAgentTrustGraduationDocumentTextV1(raw);
  if (!parsed.ok) return Object.freeze({ status: 'unreadable' as const, code: parsed.code });
  return Object.freeze({
    status: 'ready' as const,
    origin: 'stored' as const,
    document: parsed.document,
  });
}

/**
 * Persists the suppression memory. The serialized bytes are re-parsed under
 * the codec's own fail-closed rules BEFORE any write, so a malformed
 * in-memory document is a visible coded refusal rather than stored garbage;
 * a quota failure surfaces as `graduation-storage-write-failed` rather than
 * a silent partial state.
 */
export function saveAgentTrustGraduationV1(
  document: AgentTrustGraduationDocumentV1,
  storage?: Storage | null,
): AgentTrustGraduationWriteResultV1 {
  let serialized: string;
  try {
    serialized = serializeAgentTrustGraduationDocumentV1(document);
  } catch {
    return Object.freeze({ ok: false as const, code: 'graduation-document-invalid' as const });
  }
  if (!parseAgentTrustGraduationDocumentTextV1(serialized).ok) {
    return Object.freeze({ ok: false as const, code: 'graduation-document-invalid' as const });
  }
  const target = resolveStorage(storage);
  if (!target) {
    return Object.freeze({ ok: false as const, code: 'graduation-storage-unavailable' as const });
  }
  try {
    target.setItem(AGENT_TRUST_GRADUATION_STORAGE_KEY, serialized);
  } catch {
    // QuotaExceededError, private mode, or a dead channel: fail closed and
    // visibly. The previously stored value, if any, is left standing.
    return Object.freeze({ ok: false as const, code: 'graduation-storage-write-failed' as const });
  }
  return Object.freeze({ ok: true as const });
}

/**
 * The single overwrite path for a malformed stored value: an explicit human
 * clear. It removes the key rather than writing an empty document, so "no
 * suppression memory" stays literally absent.
 */
export function clearAgentTrustGraduationV1(
  storage?: Storage | null,
): AgentTrustGraduationWriteResultV1 {
  const target = resolveStorage(storage);
  if (!target) {
    return Object.freeze({ ok: false as const, code: 'graduation-storage-unavailable' as const });
  }
  try {
    target.removeItem(AGENT_TRUST_GRADUATION_STORAGE_KEY);
  } catch {
    return Object.freeze({ ok: false as const, code: 'graduation-storage-write-failed' as const });
  }
  return Object.freeze({ ok: true as const });
}
