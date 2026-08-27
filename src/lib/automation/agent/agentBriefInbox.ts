/**
 * AX5 — the persisted brief inbox: a bounded, local-only FIFO queue so a
 * second handoff into Agent Run waits its turn instead of being refused or
 * silently clobbering the first. This is the only module in this lane that
 * touches a storage API.
 *
 * ## Draft only — nothing here starts anything
 * Queued items are drafts that survive a reload. Publishing a draft starts
 * nothing: no run begins, no plan is prepared, no consent is granted, and no
 * authority of any kind is transferred (`src/lib/agentWorkspaceGoalDraft.ts`,
 * module contract). The inbox is upstream of even the mailbox — a queued
 * brief's only reachable effect, ever, is text arriving in the goal composer
 * through the pump, where every existing preview/consent/review step still
 * stands.
 *
 * ## `localStorage`, not IndexedDB — key `gimpshop:agentBriefInbox`
 * Per the ADR 0014 precedent (`agentOperationPolicyStore.ts`) and ADR 0058
 * decision 4 (`agentAssignmentStore.ts`): `isGimpshopKey` in
 * `src/lib/hosted/localPrivacy.ts` matches every key starting `gimpshop:`, so
 * Erase Local Data covers the inbox with **zero edits** to any file outside
 * this lane, and cleanup cannot be forgotten the way a hand-maintained
 * `PRIVATE_DATABASES` append can. Goal text is local-only and never uploaded:
 * this key is client-only browser storage with no reachable upload path, and
 * a brief's text reaches a provider only after it lands in the goal composer
 * and travels the ordinary, unchanged goal path.
 *
 * ## Full means refuse, never evict
 * At the entry cap or the byte cap, `enqueue` returns `inbox-full` and writes
 * nothing. Evicting the head would silently destroy the operator's oldest
 * waiting brief — the exact loss this lane exists to stop.
 *
 * ## Reading never writes
 * A malformed stored document stays on disk so the operator can inspect or
 * export it; reads surface it as empty, writes refuse with `inbox-unreadable`,
 * and only the explicit `clearAgentBriefInboxV1` overwrites it. No read path
 * repairs, truncates, or rewrites the stored value.
 *
 * ## Never throws
 * Storage access itself throws in blocked-storage browsers (on property
 * access, not only `getItem`), and `setItem` throws `QuotaExceededError`.
 * Every path returns a code instead — fail closed and visible, never fatal.
 *
 * ## Not multi-tab-atomic — an honest, bounded limitation
 * `sequence` is assigned inside the synchronous read-then-write, so FIFO
 * order never depends on the clock; but two tabs enqueueing at the same
 * instant can overwrite each other's write and lose one brief. Solving that
 * is a storage-architecture round, not this substrate lane.
 */
import {
  parseAgentBriefListTextV1,
  parseAgentBriefV1,
  serializeAgentBriefListV1,
  AGENT_BRIEF_GOAL_CHAR_CAP,
  AGENT_BRIEF_ORIGINS_V1,
  AGENT_BRIEF_SCHEMA_VERSION,
  type AgentBriefOriginV1,
  type AgentBriefV1,
} from './agentBrief';
import { readExactDataRecord } from '../core/exactData';
import { safeAgentRunGoalTextV1 } from './agentRunProtocol';

/** `gimpshop:camelCase`, matching `agentOperationPolicyStore.ts` / `agentAssignmentStore.ts`. */
export const AGENT_BRIEF_INBOX_STORAGE_KEY = 'gimpshop:agentBriefInbox';
/** Waiting briefs retained; a full inbox refuses, it never evicts. */
export const MAX_AGENT_BRIEF_INBOX_ENTRIES = 8;
/** Cap on the whole serialized document, in UTF-8 bytes. */
export const MAX_AGENT_BRIEF_INBOX_BYTES = 24 * 1024;

export interface EnqueueAgentBriefInputV1 {
  readonly origin: AgentBriefOriginV1;
  readonly goalText: string;
}

export interface AgentBriefInboxOptionsV1 {
  readonly storage?: Storage | null;
  /** Test seam for a frozen clock; production uses `Date.now`. */
  readonly now?: () => number;
  /** Test seam for deterministic ids; production uses `crypto.randomUUID`. */
  readonly id?: () => string;
}

export type EnqueueAgentBriefResultV1 =
  | Readonly<{ readonly ok: true; readonly brief: AgentBriefV1; readonly position: number }>
  | Readonly<{
      readonly ok: false;
      readonly code:
        | 'inbox-full'
        | 'brief-invalid'
        | 'inbox-unreadable'
        | 'inbox-storage-unavailable'
        | 'inbox-storage-write-failed';
    }>;

export type AgentBriefInboxWriteResultV1 =
  | Readonly<{ readonly ok: true }>
  | Readonly<{
      readonly ok: false;
      readonly code:
        | 'brief-not-found'
        | 'inbox-unreadable'
        | 'inbox-storage-unavailable'
        | 'inbox-storage-write-failed';
    }>;

const EMPTY: readonly AgentBriefV1[] = Object.freeze([]);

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

type InboxDocument =
  | Readonly<{ readonly state: 'ready'; readonly briefs: readonly AgentBriefV1[] }>
  | Readonly<{ readonly state: 'unreadable' }>
  | Readonly<{ readonly state: 'unavailable' }>;

function readDocument(storage?: Storage | null): InboxDocument {
  const target = resolveStorage(storage);
  if (!target) return freeze({ state: 'unavailable' as const });
  let raw: string | null;
  try {
    raw = target.getItem(AGENT_BRIEF_INBOX_STORAGE_KEY);
  } catch {
    return freeze({ state: 'unavailable' as const });
  }
  // An absent key is not a degraded state: it is the empty inbox every
  // existing installation starts from.
  if (raw === null || raw === undefined) return freeze({ state: 'ready' as const, briefs: EMPTY });
  const briefs = parseAgentBriefListTextV1(raw, MAX_AGENT_BRIEF_INBOX_ENTRIES);
  if (briefs === null) return freeze({ state: 'unreadable' as const });
  return freeze({ state: 'ready' as const, briefs });
}

function writeBriefs(
  briefs: readonly AgentBriefV1[],
  storage?: Storage | null,
): 'written' | 'write-failed' {
  const target = resolveStorage(storage);
  if (!target) return 'write-failed';
  try {
    target.setItem(AGENT_BRIEF_INBOX_STORAGE_KEY, serializeAgentBriefListV1(briefs));
  } catch {
    // Quota, private mode, a dead channel: fail closed and visible.
    return 'write-failed';
  }
  return 'written';
}

/**
 * The waiting briefs, FIFO by `sequence`. `[]` when the inbox is absent,
 * unreadable, or storage is blocked — reading never writes, and a malformed
 * document stays on disk for the operator to inspect.
 */
export function readAgentBriefInboxV1(storage?: Storage | null): readonly AgentBriefV1[] {
  const document = readDocument(storage);
  return document.state === 'ready' ? document.briefs : EMPTY;
}

/** The next brief the pump would promote, without taking it. */
export function peekAgentBriefInboxHeadV1(storage?: Storage | null): AgentBriefV1 | null {
  return readAgentBriefInboxV1(storage)[0] ?? null;
}

function defaultBriefId(): string {
  return globalThis.crypto.randomUUID();
}

/**
 * Queues one brief. Refuses when full (never evicts), when the input is
 * invalid, when the stored document is unreadable (it is never clobbered),
 * and when storage is unavailable or refuses the write. `sequence` is
 * assigned inside the write — `max(existing) + 1` — so FIFO order survives
 * two enqueues in the same millisecond and never depends on the clock.
 *
 * Queueing starts nothing. The brief sits until the pump promotes it into the
 * goal-draft mailbox, and that promotion is itself a draft handoff only.
 */
export function enqueueAgentBriefV1(
  input: EnqueueAgentBriefInputV1,
  options: AgentBriefInboxOptionsV1 = {},
): EnqueueAgentBriefResultV1 {
  try {
    const record = readExactDataRecord(input, { required: ['origin', 'goalText'] });
    const origin = record
      ? AGENT_BRIEF_ORIGINS_V1.find((candidate) => candidate === record.origin) ?? null
      : null;
    const goalText = record && typeof record.goalText === 'string'
      ? safeAgentRunGoalTextV1(record.goalText.trim(), 1, AGENT_BRIEF_GOAL_CHAR_CAP)
      : null;
    if (!origin || goalText === null) return freeze({ ok: false as const, code: 'brief-invalid' as const });
    const document = readDocument(options.storage);
    if (document.state === 'unavailable') {
      return freeze({ ok: false as const, code: 'inbox-storage-unavailable' as const });
    }
    if (document.state === 'unreadable') {
      return freeze({ ok: false as const, code: 'inbox-unreadable' as const });
    }
    const briefs = document.briefs;
    if (briefs.length >= MAX_AGENT_BRIEF_INBOX_ENTRIES) {
      return freeze({ ok: false as const, code: 'inbox-full' as const });
    }
    let sequence = 0;
    for (const existing of briefs) sequence = Math.max(sequence, existing.sequence);
    const brief = parseAgentBriefV1({
      schemaVersion: AGENT_BRIEF_SCHEMA_VERSION,
      id: (options.id ?? defaultBriefId)(),
      queuedAt: (options.now ?? Date.now)(),
      sequence: sequence + 1,
      origin,
      goalText,
    });
    // The codec is the single authority on what a stored brief is; a seam
    // handing back a malformed id or clock is refused, never persisted.
    if (!brief) return freeze({ ok: false as const, code: 'brief-invalid' as const });
    const next = [...briefs, brief];
    const bytes = new TextEncoder().encode(serializeAgentBriefListV1(next)).length;
    // The byte cap also answers "which error wins": eight maximum-length
    // briefs exceed 24 kB, so the byte cap refuses before the entry cap can.
    if (bytes > MAX_AGENT_BRIEF_INBOX_BYTES) {
      return freeze({ ok: false as const, code: 'inbox-full' as const });
    }
    if (writeBriefs(next, options.storage) !== 'written') {
      return freeze({ ok: false as const, code: 'inbox-storage-write-failed' as const });
    }
    return freeze({ ok: true as const, brief, position: next.length });
  } catch {
    return freeze({ ok: false as const, code: 'inbox-storage-write-failed' as const });
  }
}

/** Removes one brief by id. Refuses on an unreadable document; never repairs. */
export function removeAgentBriefV1(
  id: string,
  storage?: Storage | null,
): AgentBriefInboxWriteResultV1 {
  try {
    const document = readDocument(storage);
    if (document.state === 'unavailable') {
      return freeze({ ok: false as const, code: 'inbox-storage-unavailable' as const });
    }
    if (document.state === 'unreadable') {
      return freeze({ ok: false as const, code: 'inbox-unreadable' as const });
    }
    const next = document.briefs.filter((brief) => brief.id !== id);
    if (next.length === document.briefs.length) {
      return freeze({ ok: false as const, code: 'brief-not-found' as const });
    }
    if (writeBriefs(next, storage) !== 'written') {
      return freeze({ ok: false as const, code: 'inbox-storage-write-failed' as const });
    }
    return freeze({ ok: true as const });
  } catch {
    return freeze({ ok: false as const, code: 'inbox-storage-write-failed' as const });
  }
}

/**
 * The single overwrite path for a malformed stored document: an explicit
 * clear. It removes the key rather than writing an empty document, so "no
 * inbox" stays literally absent (the `clearAgentOperationPolicyV1` shape).
 */
export function clearAgentBriefInboxV1(
  storage?: Storage | null,
): AgentBriefInboxWriteResultV1 {
  const target = resolveStorage(storage);
  if (!target) return freeze({ ok: false as const, code: 'inbox-storage-unavailable' as const });
  try {
    target.removeItem(AGENT_BRIEF_INBOX_STORAGE_KEY);
  } catch {
    return freeze({ ok: false as const, code: 'inbox-storage-write-failed' as const });
  }
  return freeze({ ok: true as const });
}
