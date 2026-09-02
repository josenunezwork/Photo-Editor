/**
 * AX24 trust graduation — the pure eligibility judgement over AX7's
 * delegation track record, and the codec for the one durable object this
 * lane persists: a **suppression memory** (the down-path).
 *
 * ## What graduates, and what never does (ADR 0065)
 * A "graduation" here is an **offer**, never a grant. ADR 0065 decision 1:
 * the durable side can make a graduation *offerable*; it can never make one
 * *live*. The live ADR 0010 session grant is still minted by an in-session
 * human gesture through the existing fail-closed grant factory in
 * `agentOperationAllowlist.ts`, still bounded by its 30-minute ceiling, and
 * still dies with the document, the run, and the tab. Nothing in this module
 * — and nothing in its store — restores, constructs, or extends a grant,
 * under any wording. This module deliberately never imports a grant-minting
 * symbol; a test pins that as source text, comments included, so do not name
 * those symbols here even in prose.
 *
 * ## Where the evidence lives — derivation, not a second ledger
 * ADR 0065's "derive from run history" alternative is taken: the durable
 * evidence is the existing bounded run-history ledger, rolled up by AX7's
 * pure `buildAgentDelegationTrackRecordV1` at every evaluation. There is no
 * new outcome store, so there is nothing new that could drift from the
 * receipts it summarizes. What the ledger cannot honestly say (a per-mutation
 * kept/undone rate — Keep/Undo is not journalled and a proven rewind
 * truncates its own checkpoints) is not said: eligibility rests only on
 * applied / rejected / failed / repairReverted counts, run counts, and the
 * run-level revert signals the record actually carries.
 *
 * ## The one persisted object is tighten-only, on purpose
 * The document this codec serializes holds only **suppressions** — durable,
 * expiring "do not offer this class" records written when the operator
 * revokes, when the window shows a revert signal, or when an offer is
 * declined. A store that can only remove offers and never create one cannot
 * become an authority-laundering vector no matter how it is later corrupted
 * or replayed: its failure direction is silence (no offers), which is
 * today's behaviour. That is a strictly stronger position than persisting an
 * acceptance and checking it carefully, and it is the shape ADR 0014's
 * tighten-only rule picks when asked. Do not "improve" this back into a
 * persisted acceptance or grant — ADR 0065 rejects both by name.
 *
 * ## Fail direction (ADR 0065 decision 5)
 * The opposite of ADR 0014's, because this object is grant-adjacent: an
 * unreadable or malformed suppression memory means **no graduation is
 * offered** (`suppressions: null` below), never "no suppressions". A broken
 * policy asks more of the operator; a broken graduation memory offers them
 * nothing.
 *
 * ## The subset bound (ADR 0014)
 * An offer can only ever name a class the operator could already grant by
 * hand today: the candidate set is the intersection of the library's
 * fail-closed `AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1` with the
 * caller-declared manually-grantable surface (the trust dial's copy-gated
 * list). A class the manual surface does not render is not offerable here,
 * even though the library vocabulary admits five classes — the graduation
 * surface must be a strict subset of the manual one, so the UI copy gate is
 * the ceiling, deliberately.
 */
import {
  AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1,
  AGENT_OPERATION_CLASS_IDS_V1,
  parseAgentOperationClassV1,
  type AgentOperationClassV1,
} from '@/lib/automation/agent/operation/agentOperationAllowlist';
import {
  AGENT_DELEGATION_TRACK_RECORD_VERSION,
  type AgentDelegationTrackRecordV1,
} from '@/lib/automation/agent/delegation/agentDelegationTrackRecord';
import type { AgentRunHistoryEntryV1 } from '@/lib/automation/agent/run/agentRunHistoryStore';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/index';

export const AGENT_TRUST_GRADUATION_VERSION = 'agent-trust-graduation-v1' as const;
export const AGENT_TRUST_GRADUATION_DOCUMENT_VERSION =
  'agent-trust-graduation-document-v1' as const;

const DAY_MS = 24 * 60 * 60_000;

/** Minimum applied mutations of a class inside the evidence window. */
export const AGENT_TRUST_GRADUATION_MIN_APPLIED_V1 = 12;
/** Minimum distinct contributing runs; one lucky session cannot graduate. */
export const AGENT_TRUST_GRADUATION_MIN_RUNS_V1 = 3;
/** Evidence recency window. Bounded further by the 50-run history LRU. */
export const AGENT_TRUST_GRADUATION_EVIDENCE_WINDOW_MS = 30 * DAY_MS;
/** Sticky down-path window for a revoke or an observed revert signal. */
export const AGENT_TRUST_GRADUATION_SUPPRESSION_MS = 30 * DAY_MS;
/** Gentler window for "Not now": the offer stops nagging, nothing degrades. */
export const AGENT_TRUST_GRADUATION_DECLINED_SUPPRESSION_MS = 7 * DAY_MS;
/** Serialized-document byte bound; web-storage quota discipline. */
export const AGENT_TRUST_GRADUATION_DOCUMENT_MAX_BYTES = 8_192;
/** At most one suppression per operation class. */
export const MAX_AGENT_TRUST_GRADUATION_SUPPRESSIONS =
  AGENT_OPERATION_CLASS_IDS_V1.length;

export type AgentTrustGraduationSuppressionReasonV1 =
  | 'revoked'
  | 'degraded'
  | 'declined';

const SUPPRESSION_REASONS = new Set<string>([
  'revoked',
  'degraded',
  'declined',
] satisfies readonly AgentTrustGraduationSuppressionReasonV1[]);

/** A durable, expiring "do not offer this class" record. Tighten-only. */
export interface AgentTrustGraduationSuppressionV1 {
  readonly operationClass: AgentOperationClassV1;
  readonly reason: AgentTrustGraduationSuppressionReasonV1;
  readonly suppressedFromMs: number;
  readonly suppressedUntilMs: number;
}

/**
 * The only object this lane persists. Field names deliberately share no
 * spelling with a serialized session grant's (granted-at, expires-at,
 * gesture) so a forbidden-substring test can prove no grant was serialized;
 * the structural markers state what the document is NOT.
 */
export interface AgentTrustGraduationDocumentV1 {
  readonly version: typeof AGENT_TRUST_GRADUATION_DOCUMENT_VERSION;
  /** Structural marker: this memory can only remove offers, never add one. */
  readonly direction: 'suppress-only';
  /** Always false: no serialized form of this document carries a grant. */
  readonly carriesGrant: false;
  /** Always false: suppressing an offer moves no authority anywhere. */
  readonly authorityGranted: false;
  readonly suppressions: readonly AgentTrustGraduationSuppressionV1[];
}

export type AgentTrustGraduationDocumentParseV1 =
  | Readonly<{ readonly ok: true; readonly document: AgentTrustGraduationDocumentV1 }>
  | Readonly<{
      readonly ok: false;
      readonly code: 'graduation-document-too-large' | 'graduation-document-invalid';
    }>;

export type AgentTrustGraduationSuppressionWriteV1 =
  | Readonly<{ readonly ok: true; readonly document: AgentTrustGraduationDocumentV1 }>
  | Readonly<{ readonly ok: false; readonly code: 'unknown-class' | 'invalid-clock' }>;

function isValidTimeMs(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

const CLASS_ORDER = new Map<AgentOperationClassV1, number>(
  AGENT_OPERATION_CLASS_IDS_V1.map((id, index) => [id, index]),
);

function freezeSuppression(
  suppression: AgentTrustGraduationSuppressionV1,
): AgentTrustGraduationSuppressionV1 {
  return Object.freeze({
    operationClass: suppression.operationClass,
    reason: suppression.reason,
    suppressedFromMs: suppression.suppressedFromMs,
    suppressedUntilMs: suppression.suppressedUntilMs,
  });
}

function freezeDocument(
  suppressions: readonly AgentTrustGraduationSuppressionV1[],
): AgentTrustGraduationDocumentV1 {
  const ordered = [...suppressions].sort(
    (left, right) =>
      CLASS_ORDER.get(left.operationClass)! - CLASS_ORDER.get(right.operationClass)!,
  );
  return Object.freeze({
    version: AGENT_TRUST_GRADUATION_DOCUMENT_VERSION,
    direction: 'suppress-only' as const,
    carriesGrant: false as const,
    authorityGranted: false as const,
    suppressions: Object.freeze(ordered.map(freezeSuppression)),
  });
}

/** The baseline document every installation starts from: nothing suppressed. */
export function createAgentTrustGraduationDocumentV1(): AgentTrustGraduationDocumentV1 {
  return freezeDocument([]);
}

/**
 * Serializes with a fixed key order so identical documents are byte-equal.
 * A well-formed document (≤ one row per class, integer times) is structurally
 * far below the byte bound.
 */
export function serializeAgentTrustGraduationDocumentV1(
  document: AgentTrustGraduationDocumentV1,
): string {
  return JSON.stringify({
    version: document.version,
    direction: document.direction,
    carriesGrant: document.carriesGrant,
    authorityGranted: document.authorityGranted,
    suppressions: document.suppressions.map((suppression) => ({
      operationClass: suppression.operationClass,
      reason: suppression.reason,
      suppressedFromMs: suppression.suppressedFromMs,
      suppressedUntilMs: suppression.suppressedUntilMs,
    })),
  });
}

/**
 * Fail-closed parse of a stored document. Every refusal is total — a
 * document with one bad row is refused whole, never repaired, and the caller
 * treats an unreadable memory as "offer nothing" (ADR 0065 decision 5),
 * never as "no suppressions".
 */
export function parseAgentTrustGraduationDocumentTextV1(
  raw: string,
): AgentTrustGraduationDocumentParseV1 {
  if (typeof raw !== 'string') {
    return Object.freeze({ ok: false as const, code: 'graduation-document-invalid' as const });
  }
  let byteLength: number;
  try {
    byteLength = new TextEncoder().encode(raw).length;
  } catch {
    return Object.freeze({ ok: false as const, code: 'graduation-document-invalid' as const });
  }
  if (byteLength > AGENT_TRUST_GRADUATION_DOCUMENT_MAX_BYTES) {
    return Object.freeze({ ok: false as const, code: 'graduation-document-too-large' as const });
  }
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return Object.freeze({ ok: false as const, code: 'graduation-document-invalid' as const });
  }
  const record = readExactDataRecord(value, {
    required: ['version', 'direction', 'carriesGrant', 'authorityGranted', 'suppressions'],
  });
  if (
    !record ||
    record.version !== AGENT_TRUST_GRADUATION_DOCUMENT_VERSION ||
    record.direction !== 'suppress-only' ||
    record.carriesGrant !== false ||
    record.authorityGranted !== false
  ) {
    return Object.freeze({ ok: false as const, code: 'graduation-document-invalid' as const });
  }
  const rows = readDenseDataArray(record.suppressions, MAX_AGENT_TRUST_GRADUATION_SUPPRESSIONS);
  if (!rows) {
    return Object.freeze({ ok: false as const, code: 'graduation-document-invalid' as const });
  }
  const suppressions: AgentTrustGraduationSuppressionV1[] = [];
  const seen = new Set<AgentOperationClassV1>();
  for (const row of rows) {
    const suppression = readExactDataRecord(row, {
      required: ['operationClass', 'reason', 'suppressedFromMs', 'suppressedUntilMs'],
    });
    if (!suppression) {
      return Object.freeze({ ok: false as const, code: 'graduation-document-invalid' as const });
    }
    const operationClass = parseAgentOperationClassV1(suppression.operationClass);
    if (
      operationClass === null ||
      seen.has(operationClass) ||
      typeof suppression.reason !== 'string' ||
      !SUPPRESSION_REASONS.has(suppression.reason) ||
      !isValidTimeMs(suppression.suppressedFromMs) ||
      !isValidTimeMs(suppression.suppressedUntilMs) ||
      suppression.suppressedUntilMs < suppression.suppressedFromMs
    ) {
      return Object.freeze({ ok: false as const, code: 'graduation-document-invalid' as const });
    }
    seen.add(operationClass);
    suppressions.push({
      operationClass,
      reason: suppression.reason as AgentTrustGraduationSuppressionReasonV1,
      suppressedFromMs: suppression.suppressedFromMs,
      suppressedUntilMs: suppression.suppressedUntilMs,
    });
  }
  return Object.freeze({ ok: true as const, document: freezeDocument(suppressions) });
}

/**
 * Records one suppression (the down-path transition). Re-suppressing a class
 * replaces its row — the newest observation owns the window. `declined` gets
 * the shorter window: it is politeness, not distrust.
 */
export function recordAgentTrustGraduationSuppressionV1(
  document: AgentTrustGraduationDocumentV1,
  operationClass: unknown,
  reason: AgentTrustGraduationSuppressionReasonV1,
  nowMs: number,
): AgentTrustGraduationSuppressionWriteV1 {
  const parsed = parseAgentOperationClassV1(operationClass);
  if (parsed === null || !SUPPRESSION_REASONS.has(reason)) {
    return Object.freeze({ ok: false as const, code: 'unknown-class' as const });
  }
  if (!isValidTimeMs(nowMs)) {
    return Object.freeze({ ok: false as const, code: 'invalid-clock' as const });
  }
  const windowMs =
    reason === 'declined'
      ? AGENT_TRUST_GRADUATION_DECLINED_SUPPRESSION_MS
      : AGENT_TRUST_GRADUATION_SUPPRESSION_MS;
  const remaining = document.suppressions.filter(
    (existing) => existing.operationClass !== parsed,
  );
  return Object.freeze({
    ok: true as const,
    document: freezeDocument([
      ...remaining,
      {
        operationClass: parsed,
        reason,
        suppressedFromMs: nowMs,
        suppressedUntilMs: nowMs + windowMs,
      },
    ]),
  });
}

/**
 * A suppression is live through its final instant: at exactly
 * `suppressedUntilMs` the class is STILL suppressed (fail toward no offer),
 * and a suppression whose `suppressedFromMs` sits in the future — clock skew
 * — suppresses anyway, for the same reason.
 */
export function isAgentTrustGraduationClassSuppressedV1(
  document: AgentTrustGraduationDocumentV1,
  operationClass: AgentOperationClassV1,
  nowMs: number,
): boolean {
  if (!isValidTimeMs(nowMs)) return true;
  return document.suppressions.some(
    (suppression) =>
      suppression.operationClass === operationClass && nowMs <= suppression.suppressedUntilMs,
  );
}

/** Which stored history entries may serve as evidence right now. */
export interface AgentTrustGraduationEvidenceWindowV1 {
  readonly entries: readonly AgentRunHistoryEntryV1[];
  /**
   * Entries whose `endedAt` is unreadable or in the future. Any anomaly makes
   * the whole window untrustworthy — an entry that cannot be placed in time
   * could be a recent disaster.
   */
  readonly anomalousEntries: number;
}

/**
 * Selects the recency window. Inclusion is inclusive at the old edge: an
 * entry ending exactly `windowMs` ago still counts (both as good news and as
 * bad news — the window never trims a revert one instant early).
 */
export function selectAgentTrustGraduationEvidenceWindowV1(
  entries: readonly AgentRunHistoryEntryV1[],
  nowMs: number,
): AgentTrustGraduationEvidenceWindowV1 {
  const source = Array.isArray(entries) ? entries : [];
  if (!isValidTimeMs(nowMs)) {
    return Object.freeze({ entries: Object.freeze([]), anomalousEntries: source.length || 1 });
  }
  const windowed: AgentRunHistoryEntryV1[] = [];
  let anomalousEntries = 0;
  for (const entry of source) {
    let endedAt: unknown;
    try {
      endedAt = (entry as { readonly endedAt?: unknown } | null)?.endedAt;
    } catch {
      anomalousEntries += 1;
      continue;
    }
    if (!isValidTimeMs(endedAt) || endedAt > nowMs) {
      anomalousEntries += 1;
      continue;
    }
    if (endedAt >= nowMs - AGENT_TRUST_GRADUATION_EVIDENCE_WINDOW_MS) windowed.push(entry);
  }
  return Object.freeze({ entries: Object.freeze(windowed), anomalousEntries });
}

/** The counts an offer shows back to the operator. Integers only; no score. */
export interface AgentTrustGraduationEvidenceV1 {
  readonly applied: number;
  readonly rejected: number;
  readonly failed: number;
  readonly repairReverted: number;
  readonly runs: number;
  readonly runsAnalyzed: number;
  readonly windowMs: number;
}

export type AgentTrustGraduationOfferReasonV1 =
  | 'earned'
  | 'invalid-clock'
  | 'memory-unreadable'
  | 'evidence-untrustworthy'
  | 'revert-observed'
  | 'suppressed'
  | 'refusals-observed'
  | 'below-threshold';

export interface AgentTrustGraduationOfferV1 {
  readonly operationClass: AgentOperationClassV1;
  readonly offerable: boolean;
  readonly reason: AgentTrustGraduationOfferReasonV1;
  readonly evidence: AgentTrustGraduationEvidenceV1;
}

export interface AgentTrustGraduationOfferPlanInputV1 {
  /** AX7's rollup, built over THIS window's entries, never over all history. */
  readonly trackRecord: AgentDelegationTrackRecordV1;
  /** From {@link selectAgentTrustGraduationEvidenceWindowV1}. */
  readonly anomalousEntries: number;
  /**
   * The classes the manual grant surface actually renders (the trust dial's
   * copy-gated list). The candidate set is this intersected with the
   * library's allowlistable set — the ADR 0014 subset bound.
   */
  readonly manuallyGrantableClasses: readonly AgentOperationClassV1[];
  /** Parsed suppressions, or `null` when the memory was unreadable. */
  readonly suppressions: readonly AgentTrustGraduationSuppressionV1[] | null;
  readonly nowMs: number;
}

export interface AgentTrustGraduationOfferPlanV1 {
  readonly version: typeof AGENT_TRUST_GRADUATION_VERSION;
  /** One row per candidate class, in the fixed vocabulary order. */
  readonly offers: readonly AgentTrustGraduationOfferV1[];
  readonly offerableClasses: readonly AgentOperationClassV1[];
  /**
   * Candidate classes whose window shows a revert signal and which carry no
   * live suppression. The consumer must record a `degraded` suppression for
   * each BEFORE rendering any offer — that write is what makes the down-path
   * survive the bad run aging out of the window.
   */
  readonly degradeNow: readonly AgentOperationClassV1[];
  /** Always false: a plan is a judgement about offers, never a grant. */
  readonly carriesGrant: false;
  /** Always false: rendering an offer moves no authority anywhere. */
  readonly authorityGranted: false;
}

const EMPTY_EVIDENCE: AgentTrustGraduationEvidenceV1 = Object.freeze({
  applied: 0,
  rejected: 0,
  failed: 0,
  repairReverted: 0,
  runs: 0,
  runsAnalyzed: 0,
  windowMs: AGENT_TRUST_GRADUATION_EVIDENCE_WINDOW_MS,
});

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/**
 * The single graduation judgement. Pure, synchronous, total, fail-closed:
 * every uncertain input direction resolves to "not offerable".
 *
 * Signal taxonomy, deliberately conservative:
 * - **Sticky (`revert-observed` → `degradeNow`):** the class's own
 *   `repairReverted`, plus every run-level revert signal the record carries —
 *   `rewoundRuns`, `humanUndoneRuns`, `unpairedRepairReverts`, and
 *   `unclassifiedMutationRows` (every revert-tool journal row lands there).
 *   None of the run-level four can name a class, so all candidates are held:
 *   attributing an unattributable revert to "some other class" would be
 *   inventing evidence in the loosening direction.
 * - **Non-sticky (`refusals-observed`):** `failed` or `rejected` in the
 *   window block the offer while present but write no suppression — a
 *   rejection at review is the review system working, not a betrayal.
 * - **Untrustworthy:** excluded (corrupt) or anomalous entries, a truncated
 *   analysis, or a version-drifted record refuse every offer whole.
 */
export function computeAgentTrustGraduationOfferPlanV1(
  input: AgentTrustGraduationOfferPlanInputV1,
): AgentTrustGraduationOfferPlanV1 {
  const { trackRecord, manuallyGrantableClasses, suppressions, nowMs } = input;

  const clockValid = isValidTimeMs(nowMs);
  const memoryReadable = Array.isArray(suppressions);
  const recordTrustworthy =
    trackRecord !== null &&
    typeof trackRecord === 'object' &&
    trackRecord.version === AGENT_DELEGATION_TRACK_RECORD_VERSION &&
    isCount(input.anomalousEntries) &&
    input.anomalousEntries === 0 &&
    trackRecord.excludedEntries === 0 &&
    trackRecord.ignoredBeyondCap === 0;
  const runLevelRevertSignal =
    recordTrustworthy &&
    (trackRecord.rewoundRuns > 0 ||
      trackRecord.humanUndoneRuns > 0 ||
      trackRecord.unpairedRepairReverts > 0 ||
      trackRecord.unclassifiedMutationRows > 0);

  const manual = new Set(manuallyGrantableClasses);
  const candidates = AGENT_ALLOWLISTABLE_OPERATION_CLASSES_V1.filter((operationClass) =>
    manual.has(operationClass),
  );

  const suppressionDocument = memoryReadable
    ? freezeDocument(suppressions)
    : createAgentTrustGraduationDocumentV1();

  const offers: AgentTrustGraduationOfferV1[] = [];
  const degradeNow: AgentOperationClassV1[] = [];
  for (const operationClass of candidates) {
    const row = recordTrustworthy
      ? trackRecord.classes.find((candidate) => candidate.operationClass === operationClass)
      : undefined;
    const evidence: AgentTrustGraduationEvidenceV1 =
      row &&
      isCount(row.applied) &&
      isCount(row.rejected) &&
      isCount(row.failed) &&
      isCount(row.repairReverted) &&
      isCount(row.runs)
        ? Object.freeze({
            applied: row.applied,
            rejected: row.rejected,
            failed: row.failed,
            repairReverted: row.repairReverted,
            runs: row.runs,
            runsAnalyzed: isCount(trackRecord.runsAnalyzed) ? trackRecord.runsAnalyzed : 0,
            windowMs: AGENT_TRUST_GRADUATION_EVIDENCE_WINDOW_MS,
          })
        : EMPTY_EVIDENCE;

    let reason: AgentTrustGraduationOfferReasonV1;
    if (!clockValid) {
      reason = 'invalid-clock';
    } else if (!memoryReadable) {
      reason = 'memory-unreadable';
    } else if (!recordTrustworthy || evidence === EMPTY_EVIDENCE) {
      reason = 'evidence-untrustworthy';
    } else if (runLevelRevertSignal || evidence.repairReverted > 0) {
      reason = 'revert-observed';
      if (!isAgentTrustGraduationClassSuppressedV1(suppressionDocument, operationClass, nowMs)) {
        degradeNow.push(operationClass);
      }
    } else if (
      isAgentTrustGraduationClassSuppressedV1(suppressionDocument, operationClass, nowMs)
    ) {
      reason = 'suppressed';
    } else if (evidence.failed > 0 || evidence.rejected > 0) {
      reason = 'refusals-observed';
    } else if (
      evidence.applied < AGENT_TRUST_GRADUATION_MIN_APPLIED_V1 ||
      evidence.runs < AGENT_TRUST_GRADUATION_MIN_RUNS_V1
    ) {
      reason = 'below-threshold';
    } else {
      reason = 'earned';
    }

    offers.push(
      Object.freeze({
        operationClass,
        offerable: reason === 'earned',
        reason,
        evidence,
      }),
    );
  }

  return Object.freeze({
    version: AGENT_TRUST_GRADUATION_VERSION,
    offers: Object.freeze(offers),
    offerableClasses: Object.freeze(
      offers.filter((offer) => offer.offerable).map((offer) => offer.operationClass),
    ),
    degradeNow: Object.freeze(degradeNow),
    carriesGrant: false as const,
    authorityGranted: false as const,
  });
}
