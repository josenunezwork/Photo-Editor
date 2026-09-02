import { create } from 'zustand';

import {
  readDenseDataArray,
  readExactDataRecord,
} from '@/lib/automation/core/exactData';

/**
 * AX16 — a frozen, local-only description of a human-selected project scope.
 *
 * Staging this record starts nothing. It grants no run, preview, consent,
 * plan, queue, provider request, or batch authority. The amended AX16 lane
 * deliberately leaves the Project Hub producer unwired; Agent-side consumers
 * accept only the one-shot reference returned here until a later lane owns
 * that entry point.
 *
 * Nothing in this store is persisted. The detailed document refs never enter
 * goal text, a provider request, a receipt, a project record, or a batch plan.
 * This module also avoids the Agent brief root: that graph is pinned to
 * `agent-brief-lazy/`, while this optional consumer belongs in `agent-lazy/`.
 */

/** Matches AX5's live `AgentBriefScopeRefV1.documentCount` ceiling. */
export const MAX_AGENT_BRIEF_SCOPE_DOCUMENT_REFS_V1 = 999;
export const AGENT_BRIEF_SCOPE_PROJECT_NAME_CHAR_CAP_V1 = 160;

export interface AgentBriefScopeV1 {
  /** Correlates the detailed scope to the brief promoted into the composer. */
  readonly briefId: string;
  readonly projectId: string;
  readonly projectName: string;
  /** A selected member that the future producer proved locally previewable. */
  readonly pilotDocumentRefId: string;
  /** Distinct refs in the project order supplied by the future producer. */
  readonly documentRefIds: readonly string[];
}

/** One publication of one correlated scope; no document refs ride this ref. */
export interface AgentBriefScopeDraftRefV1 {
  readonly briefId: string;
  readonly seq: number;
}

interface AgentBriefScopeDraftEnvelopeV1 {
  readonly ref: AgentBriefScopeDraftRefV1;
  readonly scope: AgentBriefScopeV1;
}

export interface AgentBriefScopeDraftStoreV1 {
  /** At most one not-yet-consumed publication. */
  readonly pending: AgentBriefScopeDraftEnvelopeV1 | null;
  /** The consumed scope currently owned by the mounted pill. */
  readonly active: AgentBriefScopeDraftEnvelopeV1 | null;
  /** Monotonic within this memory-only browser session. */
  readonly nextSeq: number;
}

/** Mirrors AX5's brief-id grammar without importing its pinned chunk. */
const SAFE_BRIEF_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/;
const SAFE_LOCAL_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;
const FORBIDDEN_TEXT =
  /[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/u;

function safeId(value: unknown, pattern: RegExp): string | null {
  return typeof value === 'string' && pattern.test(value) ? value : null;
}

function safeProjectName(value: unknown): string | null {
  if (
    typeof value !== 'string' ||
    value.length < 1 ||
    value.length > AGENT_BRIEF_SCOPE_PROJECT_NAME_CHAR_CAP_V1 ||
    value.trim() !== value ||
    value.normalize('NFKC') !== value ||
    FORBIDDEN_TEXT.test(value)
  )
    return null;
  return value;
}

const frozenRecord = <T extends object>(value: T): Readonly<T> =>
  Object.freeze(Object.assign(Object.create(null), value)) as Readonly<T>;

/**
 * Exact-shape parser for the optional Agent-side handoff.
 *
 * Project membership, project ordering, and previewability require live
 * Library data and therefore remain obligations of the deferred human-owned
 * producer. This parser proves only transport-independent facts: a bounded,
 * dense, distinct list; safe local identifiers; brief correlation; and a
 * pilot that is one of the selected refs. It returns `null` for hostile input.
 */
export function parseAgentBriefScopeV1(
  value: unknown,
): AgentBriefScopeV1 | null {
  const record = readExactDataRecord(value, {
    required: [
      'briefId',
      'projectId',
      'projectName',
      'pilotDocumentRefId',
      'documentRefIds',
    ],
  });
  if (!record) return null;
  const briefId = safeId(record.briefId, SAFE_BRIEF_ID);
  const projectId = safeId(record.projectId, SAFE_LOCAL_ID);
  const projectName = safeProjectName(record.projectName);
  const pilotDocumentRefId = safeId(
    record.pilotDocumentRefId,
    SAFE_LOCAL_ID,
  );
  const inputRefs = readDenseDataArray(
    record.documentRefIds,
    MAX_AGENT_BRIEF_SCOPE_DOCUMENT_REFS_V1,
  );
  if (
    !briefId ||
    !projectId ||
    !projectName ||
    !pilotDocumentRefId ||
    !inputRefs ||
    inputRefs.length === 0
  )
    return null;

  const documentRefIds: string[] = [];
  const seen = new Set<string>();
  for (const inputRef of inputRefs) {
    const ref = safeId(inputRef, SAFE_LOCAL_ID);
    if (!ref || seen.has(ref)) return null;
    seen.add(ref);
    documentRefIds.push(ref);
  }
  if (!seen.has(pilotDocumentRefId)) return null;

  return frozenRecord({
    briefId,
    projectId,
    projectName,
    pilotDocumentRefId,
    documentRefIds: Object.freeze(documentRefIds),
  });
}

export function parseAgentBriefScopeDraftRefV1(
  value: unknown,
): AgentBriefScopeDraftRefV1 | null {
  const record = readExactDataRecord(value, {
    required: ['briefId', 'seq'],
  });
  if (!record) return null;
  const briefId = safeId(record.briefId, SAFE_BRIEF_ID);
  if (
    !briefId ||
    !Number.isSafeInteger(record.seq) ||
    (record.seq as number) < 1
  )
    return null;
  return frozenRecord({ briefId, seq: record.seq as number });
}

const sameRef = (
  left: AgentBriefScopeDraftRefV1,
  right: AgentBriefScopeDraftRefV1,
): boolean => left.briefId === right.briefId && left.seq === right.seq;

export const useAgentBriefScopeDraftStore =
  create<AgentBriefScopeDraftStoreV1>(() => ({
    active: null,
    nextSeq: 0,
    pending: null,
  }));

/**
 * Publish one inert scope and return the only ref that can consume it.
 * A newer unconsumed publication replaces an older one; an active pill is
 * never replaced and may coexist with one future pending publication.
 */
export function stageAgentBriefScopeDraftV1(
  value: unknown,
): AgentBriefScopeDraftRefV1 | null {
  const scope = parseAgentBriefScopeV1(value);
  if (!scope) return null;
  const state = useAgentBriefScopeDraftStore.getState();
  if (state.nextSeq >= Number.MAX_SAFE_INTEGER) return null;
  const ref = frozenRecord({
    briefId: scope.briefId,
    seq: state.nextSeq + 1,
  });
  useAgentBriefScopeDraftStore.setState({
    nextSeq: ref.seq,
    pending: frozenRecord({ ref, scope }),
  });
  return ref;
}

/** Non-destructive render read for a not-yet-consumed exact publication. */
export function peekAgentBriefScopeDraftV1(
  value: unknown,
): AgentBriefScopeV1 | null {
  const ref = parseAgentBriefScopeDraftRefV1(value);
  const pending = useAgentBriefScopeDraftStore.getState().pending;
  return ref && pending && sameRef(ref, pending.ref) ? pending.scope : null;
}

/** Read the scope already claimed by the mounted pill. */
export function readActiveAgentBriefScopeDraftV1(
  value: unknown,
): AgentBriefScopeV1 | null {
  const ref = parseAgentBriefScopeDraftRefV1(value);
  const active = useAgentBriefScopeDraftStore.getState().active;
  return ref && active && sameRef(ref, active.ref) ? active.scope : null;
}

/**
 * One-shot committed take. A live active scope blocks a future publication
 * from replacing it; the pending record remains available for its later run.
 */
export function consumeAgentBriefScopeDraftV1(
  value: unknown,
): AgentBriefScopeV1 | null {
  const ref = parseAgentBriefScopeDraftRefV1(value);
  if (!ref) return null;
  let consumed: AgentBriefScopeV1 | null = null;
  useAgentBriefScopeDraftStore.setState((state) => {
    if (
      state.active ||
      !state.pending ||
      !sameRef(ref, state.pending.ref)
    )
      return state;
    consumed = state.pending.scope;
    return { active: state.pending, pending: null };
  });
  return consumed;
}

/**
 * Clear only one correlated publication. Omitting the ref is a test and
 * terminal-recovery seam; ordinary pill dismissal always supplies its ref.
 */
export function clearAgentBriefScopeDraftV1(value?: unknown): boolean {
  if (value === undefined) {
    const state = useAgentBriefScopeDraftStore.getState();
    const changed = Boolean(state.pending || state.active);
    useAgentBriefScopeDraftStore.setState({ active: null, pending: null });
    return changed;
  }
  const ref = parseAgentBriefScopeDraftRefV1(value);
  if (!ref) return false;
  let cleared = false;
  useAgentBriefScopeDraftStore.setState((state) => {
    const activeMatches = Boolean(
      state.active && sameRef(ref, state.active.ref),
    );
    const pendingMatches = Boolean(
      state.pending && sameRef(ref, state.pending.ref),
    );
    if (!activeMatches && !pendingMatches) return state;
    cleared = true;
    return {
      active: activeMatches ? null : state.active,
      pending: pendingMatches ? null : state.pending,
    };
  });
  return cleared;
}
