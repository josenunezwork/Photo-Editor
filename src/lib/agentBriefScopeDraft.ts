import {
  readDenseDataArray,
  readExactDataRecord,
} from '@/lib/automation/core/exactData';

/**
 * AX16 — a frozen, local-only description of a human-selected project scope.
 *
 * Supplying this record starts nothing. It grants no run, preview, consent,
 * plan, queue, provider request, or batch authority. The amended AX16 lane
 * deliberately leaves the Project Hub producer unwired; Agent-side consumers
 * accept the record only through optional props until a later lane owns that
 * entry point.
 *
 * This module intentionally does not import the Agent brief root. That root is
 * pinned to `agent-brief-lazy/`; sharing a value import with `agent-lazy/`
 * could let Rollup hoist this boundary into install precache.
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

/** Mirrors AX5's brief-id grammar without importing its pinned chunk. */
const SAFE_BRIEF_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$/;
const SAFE_LOCAL_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;
const FORBIDDEN_TEXT = /[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/u;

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

/**
 * Exact-shape parser for the optional Agent-side handoff.
 *
 * Project membership, project ordering, and previewability require live
 * Library data and therefore remain obligations of the deferred human-owned
 * producer. This parser can still prove the transport-independent facts: a
 * bounded, dense, distinct list; safe local identifiers; brief correlation;
 * and a pilot that is one of those selected refs.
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

  return Object.freeze({
    briefId,
    projectId,
    projectName,
    pilotDocumentRefId,
    documentRefIds: Object.freeze(documentRefIds),
  });
}
