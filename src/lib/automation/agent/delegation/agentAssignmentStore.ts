/**
 * Agent Assignment persistence — the only module in this lane that touches a
 * storage API.
 *
 * `localStorage` under one `gimpshop:`-prefixed key, not IndexedDB, per
 * ADR 0058 decision 4 and the ADR 0014 precedent (`agentOperationPolicyStore.ts`):
 * `isGimpshopKey` in `src/lib/hosted/localPrivacy.ts` matches every key
 * starting `gimpshop:`, so Erase Local Data covers every Assignment with zero
 * edits to a file outside this lane, and the cleanup cannot be forgotten the
 * way a hand-maintained `PRIVATE_DATABASES` append can.
 *
 * ## Brief retention (LOCAL-ONLY, operator-authored)
 * An Assignment's title, brief, constraints, and success checks are the
 * operator's own text, retained purely so a delegated project stays
 * recognizable across sessions. The text is:
 * - **never uploaded** — this key is client-only browser storage; no code
 *   path sends it to the control plane or any provider, it is not project
 *   metadata and not a snapshot archive, so it sits outside the ADR 0002
 *   Cloud-backup opt-in, and standalone builds have no upload path at all;
 * - **never added to a receipt, a run-history row, a procedure export, a
 *   handoff artifact, a `.gimpshop` archive, the automation manifest, or a
 *   job plan** — nothing here is reachable from any of those writers;
 * - **deletable** — `deleteAgentAssignmentV1` removes one Assignment,
 *   `clearAllAgentAssignmentsV1` removes the key, and Erase Local Data clears
 *   the `gimpshop:` prefix wholesale;
 * - carried to a provider **only** when the operator starts a segment, and
 *   only because the brief is drafted into the goal composer and then travels
 *   the ordinary, unchanged goal path with its existing preflight, review,
 *   and policy proof. It never travels from this store directly.
 *
 * ## Reading never writes
 * A malformed stored value stays on disk so the operator can inspect or
 * export it; it surfaces as `{ status: 'unreadable' }` and only an explicit
 * human action (`clearAllAgentAssignmentsV1`) overwrites it. No read path
 * repairs, truncates, or rewrites the stored value.
 *
 * ## Fail-closed, never fatal — and never silent
 * Storage being unavailable surfaces as `{ status: 'unavailable' }`; a write
 * refused by the browser (quota, private mode, a dead channel) surfaces as
 * `{ status: 'write-failed' }`. A dropped Assignment must never be silent,
 * and an unavailable store must never break the hub or a run.
 *
 * ## Concurrency
 * Optimistic CAS on `recordDigest` (`updateAgentAssignmentV1` returns
 * `'conflict'` on mismatch), never a lease — the Assignment is not a Jobs
 * record and imports nothing from the Jobs coordinator.
 */
import {
  createAgentAssignmentRecordV1,
  parseAgentAssignmentRecordV1,
  validateAgentAssignmentUpdateV1,
  type AgentAssignmentRecordV1,
  type CreateAgentAssignmentInputV1,
} from './agentAssignmentRecord';

/** `gimpshop:camelCase`, matching `agentOperationPolicyStore.ts` / `panelDock.ts`. */
export const AGENT_ASSIGNMENT_STORAGE_KEY = 'gimpshop:agentAssignments';
export const AGENT_ASSIGNMENT_STORE_VERSION = 'agent-assignments-store-v1' as const;
/** Stored records retained; only `closed` Assignments are ever evicted. */
export const MAX_AGENT_ASSIGNMENTS = 50;

export type AgentAssignmentStoreUnavailableReason = 'storage-unavailable' | 'storage-read-failed';
export type AgentAssignmentStoreUnreadableReason = 'envelope-malformed' | 'record-invalid';

export type AgentAssignmentListResultV1 =
  | Readonly<{ readonly status: 'ready'; readonly assignments: readonly AgentAssignmentRecordV1[] }>
  | Readonly<{ readonly status: 'unavailable'; readonly reason: AgentAssignmentStoreUnavailableReason }>
  | Readonly<{ readonly status: 'unreadable'; readonly reason: AgentAssignmentStoreUnreadableReason }>;

export type AgentAssignmentCreateResultV1 =
  | Readonly<{ readonly status: 'stored'; readonly record: AgentAssignmentRecordV1 }>
  | Readonly<{ readonly status: 'invalid' }>
  | Readonly<{ readonly status: 'rejected-oversized' }>
  | Readonly<{ readonly status: 'duplicate' }>
  | Readonly<{ readonly status: 'at-capacity' }>
  | Readonly<{ readonly status: 'unavailable'; readonly reason: AgentAssignmentStoreUnavailableReason }>
  | Readonly<{ readonly status: 'unreadable'; readonly reason: AgentAssignmentStoreUnreadableReason }>
  | Readonly<{ readonly status: 'write-failed' }>;

export type AgentAssignmentUpdateResultV1 =
  | Readonly<{ readonly status: 'updated'; readonly record: AgentAssignmentRecordV1 }>
  | Readonly<{ readonly status: 'not-found' }>
  | Readonly<{ readonly status: 'conflict' }>
  | Readonly<{ readonly status: 'invalid' }>
  | Readonly<{ readonly status: 'invalid-transition' }>
  | Readonly<{ readonly status: 'unavailable'; readonly reason: AgentAssignmentStoreUnavailableReason }>
  | Readonly<{ readonly status: 'unreadable'; readonly reason: AgentAssignmentStoreUnreadableReason }>
  | Readonly<{ readonly status: 'write-failed' }>;

export type AgentAssignmentDeleteResultV1 =
  | Readonly<{ readonly status: 'deleted' }>
  | Readonly<{ readonly status: 'not-found' }>
  | Readonly<{ readonly status: 'unavailable'; readonly reason: AgentAssignmentStoreUnavailableReason }>
  | Readonly<{ readonly status: 'unreadable'; readonly reason: AgentAssignmentStoreUnreadableReason }>
  | Readonly<{ readonly status: 'write-failed' }>;

export type AgentAssignmentClearResultV1 =
  | Readonly<{ readonly ok: true }>
  | Readonly<{ readonly ok: false; readonly code: 'storage-unavailable' | 'storage-write-failed' }>;

function freeze<T>(value: T): T {
  return Object.freeze(value);
}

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

function unavailable(reason: AgentAssignmentStoreUnavailableReason) {
  return freeze({ status: 'unavailable' as const, reason });
}

function unreadable(reason: AgentAssignmentStoreUnreadableReason) {
  return freeze({ status: 'unreadable' as const, reason });
}

type LoadedAssignments =
  | Readonly<{ readonly status: 'ready'; readonly assignments: readonly AgentAssignmentRecordV1[] }>
  | ReturnType<typeof unavailable>
  | ReturnType<typeof unreadable>;

async function loadAssignments(target: Storage): Promise<LoadedAssignments> {
  let raw: string | null;
  try {
    raw = target.getItem(AGENT_ASSIGNMENT_STORAGE_KEY);
  } catch {
    return unavailable('storage-read-failed');
  }
  // An absent key is not a degraded state: it is the baseline every existing
  // installation starts from.
  if (raw === null || raw === undefined) return freeze({ status: 'ready' as const, assignments: freeze([]) });
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return unreadable('envelope-malformed');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return unreadable('envelope-malformed');
  const envelope = parsed as Record<string, unknown>;
  const keys = Object.keys(envelope);
  if (keys.length !== 2 || envelope.version !== AGENT_ASSIGNMENT_STORE_VERSION
    || !Array.isArray(envelope.assignments) || envelope.assignments.length > MAX_AGENT_ASSIGNMENTS) {
    return unreadable('envelope-malformed');
  }
  const assignments: AgentAssignmentRecordV1[] = [];
  const seenIds = new Set<string>();
  for (const entry of envelope.assignments) {
    const record = await parseAgentAssignmentRecordV1(entry);
    if (!record || seenIds.has(record.id)) return unreadable('record-invalid');
    seenIds.add(record.id);
    assignments.push(record);
  }
  return freeze({ status: 'ready' as const, assignments: freeze(assignments) });
}

function writeAssignments(
  target: Storage,
  assignments: readonly AgentAssignmentRecordV1[],
): 'ok' | 'write-failed' {
  let serialized: string;
  try {
    serialized = JSON.stringify({ version: AGENT_ASSIGNMENT_STORE_VERSION, assignments });
  } catch {
    return 'write-failed';
  }
  try {
    target.setItem(AGENT_ASSIGNMENT_STORAGE_KEY, serialized);
  } catch {
    // Quota, private mode, and a dead channel all land here. The failure is
    // returned, never swallowed: a silently dropped Assignment is the defect
    // this store exists to prevent.
    return 'write-failed';
  }
  return 'ok';
}

/** Lists every stored Assignment. Reading never writes. */
export async function listAgentAssignmentsV1(storage?: Storage | null): Promise<AgentAssignmentListResultV1> {
  const target = resolveStorage(storage);
  if (!target) return unavailable('storage-unavailable');
  return loadAssignments(target);
}

/**
 * Creates and stores a fresh `draft` Assignment. At the cap, the
 * least-recently-updated `closed` Assignment is evicted; an `active`,
 * `parked`, or `draft` Assignment is NEVER evicted — silently discarding live
 * delegated work is the failure mode this lane exists to prevent — so a cap's
 * worth of live records returns `'at-capacity'` and the operator closes one.
 */
export async function createAgentAssignmentV1(
  input: CreateAgentAssignmentInputV1,
  options: Readonly<{ readonly now: number; readonly id?: string; readonly storage?: Storage | null }>,
): Promise<AgentAssignmentCreateResultV1> {
  const target = resolveStorage(options.storage);
  if (!target) return unavailable('storage-unavailable');
  const loaded = await loadAssignments(target);
  if (loaded.status !== 'ready') return loaded;
  const built = await createAgentAssignmentRecordV1(input, { now: options.now, id: options.id });
  if (!built.ok) {
    return freeze({ status: built.code === 'record-oversized' ? 'rejected-oversized' as const : 'invalid' as const });
  }
  if (loaded.assignments.some((existing) => existing.id === built.record.id)) {
    return freeze({ status: 'duplicate' as const });
  }
  const retained = [...loaded.assignments];
  while (retained.length >= MAX_AGENT_ASSIGNMENTS) {
    let evict = -1;
    for (let index = 0; index < retained.length; index += 1) {
      const candidate = retained[index]!;
      if (candidate.lifecycle !== 'closed') continue;
      if (evict === -1 || candidate.updatedAt < retained[evict]!.updatedAt) evict = index;
    }
    if (evict === -1) return freeze({ status: 'at-capacity' as const });
    retained.splice(evict, 1);
  }
  retained.push(built.record);
  if (writeAssignments(target, retained) !== 'ok') return freeze({ status: 'write-failed' as const });
  return freeze({ status: 'stored' as const, record: built.record });
}

/**
 * Replaces one Assignment under optimistic concurrency: the caller states the
 * `recordDigest` it read, a mismatch is `'conflict'`, and the replacement must
 * be a legal successor (`validateAgentAssignmentUpdateV1`).
 */
export async function updateAgentAssignmentV1(
  input: Readonly<{
    readonly id: string;
    readonly expectedRecordDigest: string;
    readonly next: AgentAssignmentRecordV1;
  }>,
  storage?: Storage | null,
): Promise<AgentAssignmentUpdateResultV1> {
  const target = resolveStorage(storage);
  if (!target) return unavailable('storage-unavailable');
  const loaded = await loadAssignments(target);
  if (loaded.status !== 'ready') return loaded;
  const index = loaded.assignments.findIndex((existing) => existing.id === input.id);
  if (index === -1) return freeze({ status: 'not-found' as const });
  const prior = loaded.assignments[index]!;
  if (prior.recordDigest !== input.expectedRecordDigest) return freeze({ status: 'conflict' as const });
  // The replacement is untrusted until re-parsed: the store persists only
  // digest-sealed records it has proven.
  const next = await parseAgentAssignmentRecordV1(input.next);
  if (!next || next.id !== input.id) return freeze({ status: 'invalid' as const });
  if (validateAgentAssignmentUpdateV1(prior, next) !== 'ok') {
    return freeze({ status: 'invalid-transition' as const });
  }
  const retained = [...loaded.assignments];
  retained[index] = next;
  if (writeAssignments(target, retained) !== 'ok') return freeze({ status: 'write-failed' as const });
  return freeze({ status: 'updated' as const, record: next });
}

/** Deletes one Assignment permanently. An explicit human action. */
export async function deleteAgentAssignmentV1(
  id: string,
  storage?: Storage | null,
): Promise<AgentAssignmentDeleteResultV1> {
  const target = resolveStorage(storage);
  if (!target) return unavailable('storage-unavailable');
  const loaded = await loadAssignments(target);
  if (loaded.status !== 'ready') return loaded;
  try {
    const { deleteCreativeAssignmentDataV1 } = await import('@/lib/library/creativeExampleDb');
    await deleteCreativeAssignmentDataV1(id);
  } catch {
    return freeze({ status: 'write-failed' as const });
  }
  // Cleanup can await IndexedDB. Preserve unrelated Assignments written while
  // it was pending instead of replacing storage with the old preimage.
  const current = await loadAssignments(target);
  if (current.status !== 'ready') return current;
  const retained = current.assignments.filter((existing) => existing.id !== id);
  if (retained.length === current.assignments.length) return freeze({ status: 'not-found' as const });
  if (writeAssignments(target, retained) !== 'ok') return freeze({ status: 'write-failed' as const });
  return freeze({ status: 'deleted' as const });
}

/**
 * The single overwrite path for a malformed stored value: an explicit human
 * gesture that removes the key outright, so "no Assignments" stays literally
 * absent.
 */
export async function clearAllAgentAssignmentsV1(storage?: Storage | null): Promise<AgentAssignmentClearResultV1> {
  const target = resolveStorage(storage);
  if (!target) return freeze({ ok: false as const, code: 'storage-unavailable' as const });
  try {
    const { clearCreativeAssignmentDataV1 } = await import('@/lib/library/creativeExampleDb');
    await clearCreativeAssignmentDataV1();
    target.removeItem(AGENT_ASSIGNMENT_STORAGE_KEY);
  } catch {
    return freeze({ ok: false as const, code: 'storage-write-failed' as const });
  }
  return freeze({ ok: true as const });
}
