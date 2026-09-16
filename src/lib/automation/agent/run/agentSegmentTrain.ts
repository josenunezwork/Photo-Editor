import { readExactDataRecord } from '@/lib/automation/core/exactData';

import type { AgentRunSourceV1 } from '@/lib/automation/agent/local/agentLocalPlanner';

/**
 * AX19 — the segment handoff: what a budget-cliff continuation may carry.
 *
 * A segment handoff carries delegation posture: the route the prior segment
 * actually ran on, its composed provider identity, the plan-mode gesture, the
 * ADR 0024 remainder (display-only), and the AX6 Assignment link. It never
 * carries the two per-run safety gestures: a fresh exact preview and a fresh
 * consent. Every segment prepares its own preview from live pixels and obtains
 * its own consent decision for it; nothing here may skip the preview
 * preparation, and nothing may reuse a prior segment's prepared preview,
 * generation counter, sha256, or consent stamp. ADR 0061 as landed kills every
 * preview-consent grant at the continuation seam, so this module deliberately
 * contains no grant, no liveness check, and no auto-continue support.
 *
 * The record is local-only. It is never projected to a request: the wire
 * continuation stays the closed three-field `AgentRunContinuationContextV1`
 * (`agentRunContinuation.ts`), and `docs/AUTOMATION.md` pins that the
 * continuation context carries no free text. Clause text here is
 * operator-derived (ADR 0027 clause synthesis over the operator's own goal),
 * which makes it display-safe locally and wire-forbidden.
 */
export const AGENT_SEGMENT_TRAIN_VERSION = 'agent-segment-train-v1' as const;
export const MAX_AGENT_SEGMENT_TRAIN_UNSERVED_CLAUSES = 8;
/** Equals `MAX_AGENT_INTENT_CHARS` (`agentRunProtocol.ts`); pinned by test. */
export const MAX_AGENT_SEGMENT_TRAIN_CLAUSE_CHARS = 280;
const MAX_BINDING_KEY_CHARS = 64;
const MAX_ASSIGNMENT_ID_CHARS = 128;

/**
 * The closed run-source vocabulary, stated locally so this module never takes
 * a value dependency on `agentLocalPlanner`. That module is otherwise
 * exclusive to the `agent-run` chunk family, and a second chunk family
 * importing it (measured with an `agent-project` pin on this file) hoists the
 * whole local planner into a shared install-precached chunk — the catalogued
 * precache failure mode. The module therefore also ships deliberately
 * UNPINNED, folding into its importers' `agent-run` chunk; keeping it free of
 * planner value imports is what keeps a future pin safe. The test suite pins
 * this list to the planner module's own vocabulary, so drift is a red test,
 * not a silent fork.
 */
const AGENT_SEGMENT_TRAIN_RUN_SOURCES: readonly AgentRunSourceV1[] = [
  'gemini',
  'local-planner',
  'openai-browser',
  'gemini-browser',
];

export interface AgentSegmentUnservedClauseV1 {
  readonly text: string;
  readonly reason: string;
}

export interface AgentSegmentAssignmentLinkV1 {
  readonly assignmentId: string;
  readonly priorSegmentId: string;
}

/** Local-only. Never projected to a request; see `agentRunContinuation.ts`. */
export interface AgentSegmentHandoffV1 {
  readonly version: typeof AGENT_SEGMENT_TRAIN_VERSION;
  /** The route the PRIOR segment actually ran on, not what a selector would pick now. */
  readonly runSource: AgentRunSourceV1;
  /** Composed provider identity the prior segment's previews were bound to. */
  readonly previewBindingKey: string;
  readonly planModeArmed: boolean;
  /** ADR 0024 remainder, display-only, bounded. */
  readonly unservedClauses: readonly AgentSegmentUnservedClauseV1[];
  /** AX6 chain link; null when no Assignment was bound. */
  readonly assignment: AgentSegmentAssignmentLinkV1 | null;
}

export interface AgentSegmentHandoffInputV1 {
  readonly runSource: AgentRunSourceV1;
  readonly previewBindingKey: string;
  readonly planModeArmed: boolean;
  readonly unservedClauses: readonly AgentSegmentUnservedClauseV1[] | null;
  readonly assignment: AgentSegmentAssignmentLinkV1 | null;
}

function validRunSource(value: unknown): value is AgentRunSourceV1 {
  return (
    typeof value === 'string' &&
    AGENT_SEGMENT_TRAIN_RUN_SOURCES.includes(value as AgentRunSourceV1)
  );
}

function boundedText(value: unknown, maxChars: number): value is string {
  return (
    typeof value === 'string' && value.length > 0 && value.length <= maxChars
  );
}

function clampClauseText(value: string): string {
  return value.length > MAX_AGENT_SEGMENT_TRAIN_CLAUSE_CHARS
    ? value.slice(0, MAX_AGENT_SEGMENT_TRAIN_CLAUSE_CHARS)
    : value;
}

function freezeClause(
  text: string,
  reason: string,
): AgentSegmentUnservedClauseV1 {
  return Object.freeze({ text, reason });
}

/**
 * Builds the handoff from the terminal workspace's own state. Clause text is
 * clamped, never trusted; the clause list is truncated to its bound. A
 * present-but-invalid field makes the whole record null — it is never repaired
 * by dropping the field (`.codex/ax5-brief-object-and-queue.md` § 3.2, the
 * optional-field discipline).
 */
export function buildAgentSegmentHandoffV1(
  input: AgentSegmentHandoffInputV1,
): AgentSegmentHandoffV1 | null {
  if (
    !validRunSource(input.runSource) ||
    !boundedText(input.previewBindingKey, MAX_BINDING_KEY_CHARS) ||
    typeof input.planModeArmed !== 'boolean'
  )
    return null;
  const sourceClauses = input.unservedClauses ?? [];
  if (!Array.isArray(sourceClauses)) return null;
  const clauses: AgentSegmentUnservedClauseV1[] = [];
  for (const clause of sourceClauses.slice(
    0,
    MAX_AGENT_SEGMENT_TRAIN_UNSERVED_CLAUSES,
  )) {
    if (
      clause === null ||
      typeof clause !== 'object' ||
      typeof clause.text !== 'string' ||
      typeof clause.reason !== 'string' ||
      clause.text.trim().length === 0
    )
      return null;
    clauses.push(
      freezeClause(clampClauseText(clause.text), clampClauseText(clause.reason)),
    );
  }
  let assignment: AgentSegmentAssignmentLinkV1 | null = null;
  if (input.assignment !== null) {
    if (
      typeof input.assignment !== 'object' ||
      !boundedText(input.assignment.assignmentId, MAX_ASSIGNMENT_ID_CHARS) ||
      !boundedText(input.assignment.priorSegmentId, MAX_ASSIGNMENT_ID_CHARS)
    )
      return null;
    assignment = Object.freeze({
      assignmentId: input.assignment.assignmentId,
      priorSegmentId: input.assignment.priorSegmentId,
    });
  }
  return Object.freeze({
    version: AGENT_SEGMENT_TRAIN_VERSION,
    runSource: input.runSource,
    previewBindingKey: input.previewBindingKey,
    planModeArmed: input.planModeArmed,
    unservedClauses: Object.freeze(clauses),
    assignment,
  });
}

/**
 * Strict parser for the handoff record. Unlike the builder it repairs nothing:
 * an unknown version, an extra or missing key, an overlong clause, or a
 * malformed assignment link rejects the whole record.
 */
export function parseAgentSegmentHandoffV1(
  value: unknown,
): AgentSegmentHandoffV1 | null {
  const record = readExactDataRecord(value, {
    required: [
      'version',
      'runSource',
      'previewBindingKey',
      'planModeArmed',
      'unservedClauses',
      'assignment',
    ],
  });
  if (
    !record ||
    record.version !== AGENT_SEGMENT_TRAIN_VERSION ||
    !validRunSource(record.runSource) ||
    !boundedText(record.previewBindingKey, MAX_BINDING_KEY_CHARS) ||
    typeof record.planModeArmed !== 'boolean'
  )
    return null;
  const rawClauses = record.unservedClauses;
  if (
    !Array.isArray(rawClauses) ||
    rawClauses.length > MAX_AGENT_SEGMENT_TRAIN_UNSERVED_CLAUSES
  )
    return null;
  const clauses: AgentSegmentUnservedClauseV1[] = [];
  for (const item of rawClauses) {
    const clause = readExactDataRecord(item, {
      required: ['text', 'reason'],
    });
    if (
      !clause ||
      !boundedText(clause.text, MAX_AGENT_SEGMENT_TRAIN_CLAUSE_CHARS) ||
      !boundedText(clause.reason, MAX_AGENT_SEGMENT_TRAIN_CLAUSE_CHARS)
    )
      return null;
    clauses.push(freezeClause(clause.text, clause.reason));
  }
  let assignment: AgentSegmentAssignmentLinkV1 | null = null;
  if (record.assignment !== null) {
    const link = readExactDataRecord(record.assignment, {
      required: ['assignmentId', 'priorSegmentId'],
    });
    if (
      !link ||
      !boundedText(link.assignmentId, MAX_ASSIGNMENT_ID_CHARS) ||
      !boundedText(link.priorSegmentId, MAX_ASSIGNMENT_ID_CHARS)
    )
      return null;
    assignment = Object.freeze({
      assignmentId: link.assignmentId,
      priorSegmentId: link.priorSegmentId,
    });
  }
  return Object.freeze({
    version: AGENT_SEGMENT_TRAIN_VERSION,
    runSource: record.runSource,
    previewBindingKey: record.previewBindingKey,
    planModeArmed: record.planModeArmed,
    unservedClauses: Object.freeze(clauses),
    assignment,
  });
}
