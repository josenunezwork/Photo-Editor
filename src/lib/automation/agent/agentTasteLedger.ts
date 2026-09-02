/**
 * AX27 taste ledger — the verdicts the operator already gives (Keep, a proven
 * Undo, a Compare-Options strength pick), kept as a closed, bounded,
 * integer-only local record.
 *
 * This module is pure: no storage, no React, no clock. The document holds
 * NOTHING but small integers keyed by the closed `AgentOperationClassV1`
 * vocabulary — no timestamps, no ids, no digests, no free text, no
 * document/layer/run identity. It is a local UI preference tally, never a
 * planning input, and nothing derived from it may cross the wire
 * (ADR 0031 posture; see `agentPolicyFeedback.ts:1-9`).
 *
 * The only production power a reader of this ledger may take is to WITHHOLD
 * an endorsement the data no longer supports and show the symmetric local
 * note instead. It must never reorder, pre-select, propose, or touch
 * authority — a wrong prior that only withholds a sentence costs one absent
 * sentence; a wrong prior that reorders options costs a wrong edit.
 */
import {
  AGENT_OPERATION_CLASS_IDS_V1,
  parseAgentOperationClassV1,
  type AgentOperationClassV1,
} from './operation/agentOperationAllowlist';

export const AGENT_TASTE_LEDGER_SCHEMA_V1 = 1 as const;
export const AGENT_TASTE_LEDGER_KIND_V1 = 'agent-taste-ledger-v1' as const;

/**
 * Saturating cap per counter. Recording into a counter already at the cap
 * halves every counter in that row (integer division, floor) instead of
 * incrementing — bounded storage with implicit decay, so a person whose
 * taste changes is not outvoted forever by a year-old opinion. The single
 * verdict that triggers the halving is absorbed by it; against 255
 * accumulated decisions one tally is noise, and the alternative (increment
 * past the cap, then halve) would leave a counter that is not the floor-half
 * of its previous value.
 */
export const MAX_AGENT_TASTE_COUNT_V1 = 255;

/** No direction and no lean is reported below this many decisions in a row. */
export const AGENT_TASTE_MIN_SAMPLE_V1 = 5;

/** The closed Compare-Options scale (`PROPOSAL_STRENGTH_VARIANT_SCALES_PERCENT`). */
export const AGENT_TASTE_STRENGTH_SCALES_PERCENT_V1 = Object.freeze([50, 100, 150] as const);
export type AgentTasteStrengthScalePercentV1 =
  (typeof AGENT_TASTE_STRENGTH_SCALES_PERCENT_V1)[number];

export type AgentTasteVerdictV1 = 'kept' | 'undone';

export interface AgentTasteClassRowV1 {
  readonly operationClass: AgentOperationClassV1;
  readonly kept: number;
  readonly undone: number;
  readonly picks50: number;
  readonly picks100: number;
  readonly picks150: number;
}

export interface AgentTasteLedgerV1 {
  readonly schemaVersion: typeof AGENT_TASTE_LEDGER_SCHEMA_V1;
  readonly kind: typeof AGENT_TASTE_LEDGER_KIND_V1;
  /**
   * Only rows with at least one nonzero counter, ordered by
   * `AGENT_OPERATION_CLASS_IDS_V1` so the document carries no implied
   * ranking.
   */
  readonly rows: readonly AgentTasteClassRowV1[];
}

/**
 * `'unknown'` below the minimum sample AND on a tie — silence, never a
 * guess. The consumer contract for `'net-undone'` is suppression of the
 * "Kept before on this device" endorsement, nothing more.
 */
export type AgentTasteDirectionV1 = 'net-kept' | 'net-undone' | 'unknown';

/** `'unknown'` below the minimum sample and whenever no tier is a strict plurality. */
export type AgentTasteStrengthLeanV1 =
  | 'prefers-subtle'
  | 'prefers-proposed'
  | 'prefers-stronger'
  | 'unknown';

const CLASS_ORDER = new Map<AgentOperationClassV1, number>(
  AGENT_OPERATION_CLASS_IDS_V1.map((id, index) => [id, index]),
);

const ROW_COUNTER_KEYS = Object.freeze([
  'kept',
  'undone',
  'picks50',
  'picks100',
  'picks150',
] as const);
type RowCounterKey = (typeof ROW_COUNTER_KEYS)[number];

const ROW_KEYS: readonly string[] = Object.freeze(['operationClass', ...ROW_COUNTER_KEYS]);
const LEDGER_KEYS: readonly string[] = Object.freeze(['schemaVersion', 'kind', 'rows']);

function freezeRow(row: AgentTasteClassRowV1): AgentTasteClassRowV1 {
  return Object.freeze({
    operationClass: row.operationClass,
    kept: row.kept,
    undone: row.undone,
    picks50: row.picks50,
    picks100: row.picks100,
    picks150: row.picks150,
  });
}

function rowHasAnyCount(row: AgentTasteClassRowV1): boolean {
  return ROW_COUNTER_KEYS.some((key) => row[key] > 0);
}

/** Canonical order, nonzero rows only, deep-frozen. */
function freezeLedger(rows: readonly AgentTasteClassRowV1[]): AgentTasteLedgerV1 {
  const ordered = rows
    .filter(rowHasAnyCount)
    .slice()
    .sort(
      (left, right) =>
        (CLASS_ORDER.get(left.operationClass) ?? Number.MAX_SAFE_INTEGER)
        - (CLASS_ORDER.get(right.operationClass) ?? Number.MAX_SAFE_INTEGER),
    )
    .map(freezeRow);
  return Object.freeze({
    schemaVersion: AGENT_TASTE_LEDGER_SCHEMA_V1,
    kind: AGENT_TASTE_LEDGER_KIND_V1,
    rows: Object.freeze(ordered),
  });
}

/** The shared empty document — the state every installation starts from. */
export const EMPTY_AGENT_TASTE_LEDGER_V1: AgentTasteLedgerV1 = freezeLedger([]);

function zeroRow(operationClass: AgentOperationClassV1): AgentTasteClassRowV1 {
  return { operationClass, kept: 0, undone: 0, picks50: 0, picks100: 0, picks150: 0 };
}

function findRow(
  ledger: AgentTasteLedgerV1 | null,
  operationClass: string,
): AgentTasteClassRowV1 | undefined {
  return ledger?.rows.find((row) => row.operationClass === operationClass);
}

function halveRow(row: AgentTasteClassRowV1): AgentTasteClassRowV1 {
  return {
    operationClass: row.operationClass,
    kept: Math.floor(row.kept / 2),
    undone: Math.floor(row.undone / 2),
    picks50: Math.floor(row.picks50 / 2),
    picks100: Math.floor(row.picks100 / 2),
    picks150: Math.floor(row.picks150 / 2),
  };
}

/**
 * Applies one tally to one row counter with the saturation rule: a counter
 * already at `MAX_AGENT_TASTE_COUNT_V1` turns the recording into a floor-half
 * of every counter in the row, absorbing the increment.
 */
function tallyRow(row: AgentTasteClassRowV1, key: RowCounterKey): AgentTasteClassRowV1 {
  if (row[key] >= MAX_AGENT_TASTE_COUNT_V1) return halveRow(row);
  return { ...row, [key]: row[key] + 1 };
}

function recordInto(
  ledger: AgentTasteLedgerV1 | null,
  operationClass: unknown,
  key: RowCounterKey | null,
): AgentTasteLedgerV1 {
  const unchanged = ledger ?? EMPTY_AGENT_TASTE_LEDGER_V1;
  if (key === null) return unchanged;
  const parsedClass = parseAgentOperationClassV1(operationClass);
  // An unknown class is dropped, never coerced — same reference back, so a
  // caller can tell "nothing was recorded" by identity.
  if (parsedClass === null) return unchanged;
  const existing = findRow(unchanged, parsedClass) ?? zeroRow(parsedClass);
  const next = tallyRow(existing, key);
  const others = unchanged.rows.filter((row) => row.operationClass !== parsedClass);
  return freezeLedger([...others, next]);
}

/** Records one Keep or one proven Undo. An unknown class returns the input unchanged. */
export function recordAgentTasteVerdictV1(
  ledger: AgentTasteLedgerV1 | null,
  operationClass: unknown,
  verdict: AgentTasteVerdictV1,
): AgentTasteLedgerV1 {
  const key: RowCounterKey | null =
    verdict === 'kept' ? 'kept' : verdict === 'undone' ? 'undone' : null;
  return recordInto(ledger, operationClass, key);
}

/**
 * Records one Compare-Options pick. An unknown class or a scale outside the
 * closed {50, 100, 150} triple returns the input unchanged.
 */
export function recordAgentTasteStrengthPickV1(
  ledger: AgentTasteLedgerV1 | null,
  operationClass: unknown,
  scalePercent: unknown,
): AgentTasteLedgerV1 {
  const key: RowCounterKey | null =
    scalePercent === 50
      ? 'picks50'
      : scalePercent === 100
        ? 'picks100'
        : scalePercent === 150
          ? 'picks150'
          : null;
  return recordInto(ledger, operationClass, key);
}

/**
 * The Keep/Undo direction for one class. `'unknown'` for an absent or null
 * ledger, below `AGENT_TASTE_MIN_SAMPLE_V1` decisions, and on a tie.
 */
export function agentTasteDirectionV1(
  ledger: AgentTasteLedgerV1 | null,
  operationClass: string,
): AgentTasteDirectionV1 {
  const row = findRow(ledger, operationClass);
  if (row === undefined) return 'unknown';
  if (row.kept + row.undone < AGENT_TASTE_MIN_SAMPLE_V1) return 'unknown';
  if (row.undone > row.kept) return 'net-undone';
  if (row.kept > row.undone) return 'net-kept';
  return 'unknown';
}

/**
 * The Compare-Options lean for one class. `'unknown'` unless the three pick
 * counters sum to at least `AGENT_TASTE_MIN_SAMPLE_V1` AND one tier is a
 * strict plurality.
 */
export function agentTasteStrengthLeanV1(
  ledger: AgentTasteLedgerV1 | null,
  operationClass: string,
): AgentTasteStrengthLeanV1 {
  const row = findRow(ledger, operationClass);
  if (row === undefined) return 'unknown';
  if (row.picks50 + row.picks100 + row.picks150 < AGENT_TASTE_MIN_SAMPLE_V1) return 'unknown';
  if (row.picks50 > row.picks100 && row.picks50 > row.picks150) return 'prefers-subtle';
  if (row.picks100 > row.picks50 && row.picks100 > row.picks150) return 'prefers-proposed';
  if (row.picks150 > row.picks50 && row.picks150 > row.picks100) return 'prefers-stronger';
  return 'unknown';
}

function isValidCount(value: unknown): value is number {
  return (
    typeof value === 'number'
    && Number.isInteger(value)
    && value >= 0
    && value <= MAX_AGENT_TASTE_COUNT_V1
  );
}

function hasExactKeys(value: object, keys: readonly string[]): boolean {
  const present = Object.keys(value);
  return present.length === keys.length && keys.every((key) => present.includes(key));
}

function parseRow(value: unknown): AgentTasteClassRowV1 | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  // Exact keys only: a v1 row that carries anything beyond the closed fields
  // is rejected wholesale, so free text cannot ride along unnoticed.
  if (!hasExactKeys(value, ROW_KEYS)) return null;
  const candidate = value as Record<string, unknown>;
  const operationClass = parseAgentOperationClassV1(candidate['operationClass']);
  if (operationClass === null) return null;
  for (const key of ROW_COUNTER_KEYS) {
    if (!isValidCount(candidate[key])) return null;
  }
  return {
    operationClass,
    kept: candidate['kept'] as number,
    undone: candidate['undone'] as number,
    picks50: candidate['picks50'] as number,
    picks100: candidate['picks100'] as number,
    picks150: candidate['picks150'] as number,
  };
}

/**
 * Parses a stored document. Every defect — non-JSON, a wrong `schemaVersion`
 * or `kind`, an unknown operation class, a negative / non-integer /
 * above-cap count, a duplicated class row, an extra field anywhere —
 * rejects the WHOLE document with `null`. Never coerces, never repairs,
 * never throws; the caller decides what to do with the malformed original
 * (the store leaves it on disk for the operator to inspect).
 */
export function parseAgentTasteLedgerTextV1(text: unknown): AgentTasteLedgerV1 | null {
  if (typeof text !== 'string') return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  if (!hasExactKeys(value, LEDGER_KEYS)) return null;
  const candidate = value as Record<string, unknown>;
  if (candidate['schemaVersion'] !== AGENT_TASTE_LEDGER_SCHEMA_V1) return null;
  if (candidate['kind'] !== AGENT_TASTE_LEDGER_KIND_V1) return null;
  const rawRows = candidate['rows'];
  if (!Array.isArray(rawRows)) return null;
  const rows: AgentTasteClassRowV1[] = [];
  const seen = new Set<AgentOperationClassV1>();
  for (const rawRow of rawRows) {
    const row = parseRow(rawRow);
    if (row === null) return null;
    if (seen.has(row.operationClass)) return null;
    seen.add(row.operationClass);
    rows.push(row);
  }
  return freezeLedger(rows);
}

/** Deterministic serialization: fixed field order, canonical row order. */
export function serializeAgentTasteLedgerV1(ledger: AgentTasteLedgerV1): string {
  const normalized = freezeLedger(ledger.rows);
  return JSON.stringify({
    schemaVersion: normalized.schemaVersion,
    kind: normalized.kind,
    rows: normalized.rows.map((row) => ({
      operationClass: row.operationClass,
      kept: row.kept,
      undone: row.undone,
      picks50: row.picks50,
      picks100: row.picks100,
      picks150: row.picks150,
    })),
  });
}
