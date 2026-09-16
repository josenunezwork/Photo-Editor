/**
 * ADR 0014 policy persistence — the only module in this lane that touches a
 * storage API.
 *
 * `localStorage`, not IndexedDB, and the reason is the local erase path:
 * `isGimpshopKey` in `src/lib/hosted/localPrivacy.ts` matches every key
 * starting `gimpshop:` or `gimpshop.`, so Erase Local Data covers this policy
 * with zero edits to a file outside this lane. An IndexedDB store would
 * instead require appending a name to the hand-maintained `PRIVATE_DATABASES`
 * list. The document is 23 enum values; it does not need a database.
 *
 * This is the precedent every sibling store in the agent library points at; the
 * argument is ADR 0014 § "Storage: `localStorage`, and why that choice is the
 * erase-path argument".
 *
 * Reading NEVER writes. A malformed stored value stays on disk so the operator
 * can inspect or export it; only an explicit human edit or Reset to Catalog
 * Defaults overwrites it.
 */
import {
  defaultAgentOperationPolicyResolutionV1,
  parseAgentOperationPolicyDocumentTextV1,
  serializeAgentOperationPolicyDocumentV1,
  unreadableAgentOperationPolicyResolutionV1,
  type AgentOperationPolicyResolutionV1,
  type AgentOperationPolicyV1,
} from './agentOperationPolicy';

/** `gimpshop:camelCase`, matching `panelDock.ts` / `appearance.ts` / `layerStylePresets.ts`. */
export const AGENT_OPERATION_POLICY_STORAGE_KEY = 'gimpshop:agentOperationPolicy';

export type AgentOperationPolicyWriteResultV1 =
  | Readonly<{ readonly ok: true }>
  | Readonly<{
      readonly ok: false;
      readonly code: 'policy-storage-unavailable' | 'policy-storage-write-failed';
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
 * Loads the policy. Every uncertain state resolves to a coded refusal that
 * forces MORE review and blocks nothing (ADR 0014); nothing is ever written on
 * this path, including on failure.
 */
export function loadAgentOperationPolicyV1(
  storage?: Storage | null,
): AgentOperationPolicyResolutionV1 {
  const target = resolveStorage(storage);
  if (!target) return unreadableAgentOperationPolicyResolutionV1('policy-storage-unavailable');
  let raw: string | null;
  try {
    raw = target.getItem(AGENT_OPERATION_POLICY_STORAGE_KEY);
  } catch {
    return unreadableAgentOperationPolicyResolutionV1('policy-storage-unavailable');
  }
  // An absent key is not a degraded state: it is the baseline every existing
  // installation starts from.
  if (raw === null || raw === undefined) return defaultAgentOperationPolicyResolutionV1();
  const parsed = parseAgentOperationPolicyDocumentTextV1(raw);
  if (!parsed.ok) return unreadableAgentOperationPolicyResolutionV1(parsed.code);
  return Object.freeze({
    status: 'ready' as const,
    origin: 'stored' as const,
    policy: parsed.policy,
  });
}

/** Persists the policy. Quota, private mode, and a dead channel all return codes, never throws. */
export function saveAgentOperationPolicyV1(
  policy: AgentOperationPolicyV1,
  storage?: Storage | null,
): AgentOperationPolicyWriteResultV1 {
  const target = resolveStorage(storage);
  if (!target) return Object.freeze({ ok: false as const, code: 'policy-storage-unavailable' as const });
  let serialized: string;
  try {
    serialized = serializeAgentOperationPolicyDocumentV1(policy);
  } catch {
    return Object.freeze({ ok: false as const, code: 'policy-storage-write-failed' as const });
  }
  try {
    target.setItem(AGENT_OPERATION_POLICY_STORAGE_KEY, serialized);
  } catch {
    return Object.freeze({ ok: false as const, code: 'policy-storage-write-failed' as const });
  }
  return Object.freeze({ ok: true as const });
}

/**
 * The single overwrite path for a malformed stored value: an explicit human
 * Reset to Catalog Defaults. It removes the key rather than writing an
 * all-`allow` document, so "no policy" stays literally absent.
 */
export function clearAgentOperationPolicyV1(
  storage?: Storage | null,
): AgentOperationPolicyWriteResultV1 {
  const target = resolveStorage(storage);
  if (!target) return Object.freeze({ ok: false as const, code: 'policy-storage-unavailable' as const });
  try {
    target.removeItem(AGENT_OPERATION_POLICY_STORAGE_KEY);
  } catch {
    return Object.freeze({ ok: false as const, code: 'policy-storage-write-failed' as const });
  }
  return Object.freeze({ ok: true as const });
}
