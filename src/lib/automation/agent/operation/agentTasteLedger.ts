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
} from './agentOperationAllowlist';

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

// ---------------------------------------------------------------------------
// V2 — the per-mille strength aggregate (CR3, under the consolidated
// `.codex/ax27-taste-ledger.md` § 1D.3 amendment)
// ---------------------------------------------------------------------------

/**
 * V2 versions the document rather than adding optional fields to V1, because
 * V1's parser is exact-key strict: one optional field would mark every stored
 * V1 document malformed on the next read. Both versions are parsed
 * explicitly, a V1 document migrates IN MEMORY, and nothing is written until a
 * human-triggered record or reset.
 *
 * The row swaps V1's three fixed pick counters for one bounded integer
 * aggregate. What that aggregate may do is narrow and stated: after
 * `AGENT_TASTE_MIN_SAMPLE_V1` valid samples it may set the strength rail's
 * VISIBLE STARTING POSITION. It may never choose, approve, execute, reorder,
 * hide, or persist authority; it is not a term of any admission; and it still
 * holds nothing but small integers keyed by the closed operation-class
 * vocabulary — no free text, no timestamps, no ids, no digests, no
 * document/layer/run identity.
 */
export const AGENT_TASTE_LEDGER_SCHEMA_V2 = 2 as const;
export const AGENT_TASTE_LEDGER_KIND_V2 = 'agent-taste-ledger-v2' as const;

/**
 * The inclusive per-mille ceiling, mirroring the derivation's
 * `PROPOSAL_STRENGTH_MAX_PERMILLE_V2`. It is restated here rather than
 * imported: this module is UI-neutral pure data and must not reach into the
 * automation runtime.
 */
export const AGENT_TASTE_MAX_STRENGTH_PERMILLE_V2 = 2_000;

/** The only sum a valid row can reach: every sample at the ceiling. */
export const AGENT_TASTE_MAX_STRENGTH_SUM_PERMILLE_V2 =
  MAX_AGENT_TASTE_COUNT_V1 * AGENT_TASTE_MAX_STRENGTH_PERMILLE_V2;

/** The legacy percent tiers, as the per-mille values a migration reads them as. */
export const AGENT_TASTE_LEGACY_PICK_PERMILLE_V2 = Object.freeze({
  picks50: 500,
  picks100: 1_000,
  picks150: 1_500,
} as const);

export interface AgentTasteStrengthAggregateV2 {
  /** 0…`MAX_AGENT_TASTE_COUNT_V1`. */
  readonly samples: number;
  /** 0…`AGENT_TASTE_MAX_STRENGTH_SUM_PERMILLE_V2`, never above `samples × 2000`. */
  readonly sumPermille: number;
}

export interface AgentTasteClassRowV2 {
  readonly operationClass: AgentOperationClassV1;
  readonly kept: number;
  readonly undone: number;
  readonly strength: AgentTasteStrengthAggregateV2;
}

export interface AgentTasteLedgerV2 {
  readonly schemaVersion: typeof AGENT_TASTE_LEDGER_SCHEMA_V2;
  readonly kind: typeof AGENT_TASTE_LEDGER_KIND_V2;
  readonly rows: readonly AgentTasteClassRowV2[];
}

const ROW_KEYS_V2: readonly string[] = Object.freeze(['operationClass', 'kept', 'undone', 'strength']);
const STRENGTH_KEYS_V2: readonly string[] = Object.freeze(['samples', 'sumPermille']);
const LEDGER_KEYS_V2: readonly string[] = Object.freeze(['schemaVersion', 'kind', 'rows']);

const ZERO_STRENGTH_V2: AgentTasteStrengthAggregateV2 = Object.freeze({ samples: 0, sumPermille: 0 });

function freezeStrengthV2(strength: AgentTasteStrengthAggregateV2): AgentTasteStrengthAggregateV2 {
  return strength.samples === 0 && strength.sumPermille === 0
    ? ZERO_STRENGTH_V2
    : Object.freeze({ samples: strength.samples, sumPermille: strength.sumPermille });
}

function freezeRowV2(row: AgentTasteClassRowV2): AgentTasteClassRowV2 {
  return Object.freeze({
    operationClass: row.operationClass,
    kept: row.kept,
    undone: row.undone,
    strength: freezeStrengthV2(row.strength),
  });
}

function rowHasAnyCountV2(row: AgentTasteClassRowV2): boolean {
  return row.kept > 0 || row.undone > 0 || row.strength.samples > 0;
}

/** Canonical class order, nonzero rows only, deep-frozen. */
function freezeLedgerV2(rows: readonly AgentTasteClassRowV2[]): AgentTasteLedgerV2 {
  const ordered = rows
    .filter(rowHasAnyCountV2)
    .slice()
    .sort(
      (left, right) =>
        (CLASS_ORDER.get(left.operationClass) ?? Number.MAX_SAFE_INTEGER)
        - (CLASS_ORDER.get(right.operationClass) ?? Number.MAX_SAFE_INTEGER),
    )
    .map(freezeRowV2);
  return Object.freeze({
    schemaVersion: AGENT_TASTE_LEDGER_SCHEMA_V2,
    kind: AGENT_TASTE_LEDGER_KIND_V2,
    rows: Object.freeze(ordered),
  });
}

/** The shared empty V2 document. */
export const EMPTY_AGENT_TASTE_LEDGER_V2: AgentTasteLedgerV2 = freezeLedgerV2([]);

function zeroRowV2(operationClass: AgentOperationClassV1): AgentTasteClassRowV2 {
  return { operationClass, kept: 0, undone: 0, strength: ZERO_STRENGTH_V2 };
}

function findRowV2(
  ledger: AgentTasteLedgerV2 | null,
  operationClass: string,
): AgentTasteClassRowV2 | undefined {
  return ledger?.rows.find((row) => row.operationClass === operationClass);
}

/**
 * Bounded decay for the aggregate, applied once when `samples` is already at
 * the cap. The two counters are decayed TOGETHER: halving them independently
 * would turn the saturated `255 / 510_000` into the invalid `127 / 255_000`,
 * a row claiming a 2,008-per-mille mean nothing could have produced. The mean
 * is preserved to within one per mille instead.
 */
function decayStrengthV2(strength: AgentTasteStrengthAggregateV2): AgentTasteStrengthAggregateV2 {
  const decayedSamples = Math.floor(strength.samples / 2);
  if (decayedSamples <= 0) return ZERO_STRENGTH_V2;
  const decayedSumPermille = Math.min(
    decayedSamples * AGENT_TASTE_MAX_STRENGTH_PERMILLE_V2,
    Math.round((strength.sumPermille * decayedSamples) / strength.samples),
  );
  return { samples: decayedSamples, sumPermille: decayedSumPermille };
}

function tallyStrengthV2(
  strength: AgentTasteStrengthAggregateV2,
  strengthPermille: number,
): AgentTasteStrengthAggregateV2 {
  const base = strength.samples >= MAX_AGENT_TASTE_COUNT_V1 ? decayStrengthV2(strength) : strength;
  return { samples: base.samples + 1, sumPermille: base.sumPermille + strengthPermille };
}

/**
 * The V2 verdict tally. Saturating `kept` or `undone` floor-halves BOTH of
 * them, exactly as V1's row halving did — but it no longer touches the
 * strength aggregate, which carries its own bounded decay. Coupling them would
 * throw away strength evidence because an unrelated counter filled up.
 */
function tallyVerdictV2(row: AgentTasteClassRowV2, verdict: AgentTasteVerdictV1): AgentTasteClassRowV2 {
  const key = verdict === 'kept' ? 'kept' : 'undone';
  if (row[key] >= MAX_AGENT_TASTE_COUNT_V1) {
    return {
      operationClass: row.operationClass,
      kept: Math.floor(row.kept / 2),
      undone: Math.floor(row.undone / 2),
      strength: row.strength,
    };
  }
  return { ...row, [key]: row[key] + 1 };
}

function replaceRowV2(
  ledger: AgentTasteLedgerV2,
  next: AgentTasteClassRowV2,
): AgentTasteLedgerV2 {
  const others = ledger.rows.filter((row) => row.operationClass !== next.operationClass);
  return freezeLedgerV2([...others, next]);
}

/** Records one Keep or one proven Undo. An unknown class returns the input unchanged. */
export function recordAgentTasteVerdictV2(
  ledger: AgentTasteLedgerV2 | null,
  operationClass: unknown,
  verdict: AgentTasteVerdictV1,
): AgentTasteLedgerV2 {
  const unchanged = ledger ?? EMPTY_AGENT_TASTE_LEDGER_V2;
  if (verdict !== 'kept' && verdict !== 'undone') return unchanged;
  const parsedClass = parseAgentOperationClassV1(operationClass);
  if (parsedClass === null) return unchanged;
  const existing = findRowV2(unchanged, parsedClass) ?? zeroRowV2(parsedClass);
  return replaceRowV2(unchanged, tallyVerdictV2(existing, verdict));
}

function isValidStrengthPermille(value: unknown): value is number {
  return (
    typeof value === 'number'
    && Number.isSafeInteger(value)
    && value >= 0
    && value <= AGENT_TASTE_MAX_STRENGTH_PERMILLE_V2
  );
}

/**
 * Records one released strength, in per mille. An unknown class or a value
 * outside the uncoerced integer 0…2000 band returns the input unchanged, so a
 * caller can tell "nothing was recorded" by reference identity.
 *
 * The caller owes the precondition this module cannot check: a sample is
 * written only after the exact released proposal produced a real commit with a
 * valid witness. A rejected, declined, stale, failed, unwitnessed,
 * preview-only, or executor-no-op release records nothing.
 */
export function recordAgentTasteStrengthPermilleV2(
  ledger: AgentTasteLedgerV2 | null,
  operationClass: unknown,
  strengthPermille: unknown,
): AgentTasteLedgerV2 {
  const unchanged = ledger ?? EMPTY_AGENT_TASTE_LEDGER_V2;
  if (!isValidStrengthPermille(strengthPermille)) return unchanged;
  const parsedClass = parseAgentOperationClassV1(operationClass);
  if (parsedClass === null) return unchanged;
  const existing = findRowV2(unchanged, parsedClass) ?? zeroRowV2(parsedClass);
  return replaceRowV2(unchanged, {
    ...existing,
    strength: tallyStrengthV2(existing.strength, strengthPermille),
  });
}

/**
 * Clears one class's strength aggregate and NOTHING else: its Keep/Undo
 * evidence and every other class survive. Returns the input unchanged when
 * there is nothing to clear.
 */
export function resetAgentTasteStrengthV2(
  ledger: AgentTasteLedgerV2 | null,
  operationClass: unknown,
): AgentTasteLedgerV2 {
  const unchanged = ledger ?? EMPTY_AGENT_TASTE_LEDGER_V2;
  const parsedClass = parseAgentOperationClassV1(operationClass);
  if (parsedClass === null) return unchanged;
  const existing = findRowV2(unchanged, parsedClass);
  if (existing === undefined || existing.strength.samples === 0) return unchanged;
  return replaceRowV2(unchanged, { ...existing, strength: ZERO_STRENGTH_V2 });
}

/**
 * The Keep/Undo direction for one class, unchanged from V1's rule.
 */
export function agentTasteDirectionV2(
  ledger: AgentTasteLedgerV2 | null,
  operationClass: string,
): AgentTasteDirectionV1 {
  const row = findRowV2(ledger, operationClass);
  if (row === undefined) return 'unknown';
  if (row.kept + row.undone < AGENT_TASTE_MIN_SAMPLE_V1) return 'unknown';
  if (row.undone > row.kept) return 'net-undone';
  if (row.kept > row.undone) return 'net-kept';
  return 'unknown';
}

/**
 * The rounded usual strength for one class, or `null` below
 * `AGENT_TASTE_MIN_SAMPLE_V1` samples and for an absent row. `null` is not a
 * degraded state — it is the ordinary answer until the person has actually
 * released five strengths for this class.
 *
 * The one production power of this number is the rail's VISIBLE starting
 * position. It does not rewrite the pending proposal, pre-approve anything,
 * mint or satisfy a release, or skip the final revalidation/display fence.
 */
export function agentTasteUsualStrengthPermilleV2(
  ledger: AgentTasteLedgerV2 | null,
  operationClass: string,
): number | null {
  const row = findRowV2(ledger, operationClass);
  if (row === undefined) return null;
  if (row.strength.samples < AGENT_TASTE_MIN_SAMPLE_V1) return null;
  const mean = Math.round(row.strength.sumPermille / row.strength.samples);
  return Math.min(AGENT_TASTE_MAX_STRENGTH_PERMILLE_V2, Math.max(0, mean));
}

/**
 * Reads a V1 document as V2, in memory. Legacy picks become their per-mille
 * values (50 → 500, 100 → 1000, 150 → 1500); when their sum would exceed the
 * sample cap, all three counts are floor-halved TOGETHER until it does not, so
 * the migrated mean is the one the stored counts describe. No order is
 * inferred and no timestamp is attached, because V1 never held either.
 */
export function migrateAgentTasteLedgerV1ToV2(ledger: AgentTasteLedgerV1): AgentTasteLedgerV2 {
  return freezeLedgerV2(ledger.rows.map((row) => {
    let picks50 = row.picks50;
    let picks100 = row.picks100;
    let picks150 = row.picks150;
    while (picks50 + picks100 + picks150 > MAX_AGENT_TASTE_COUNT_V1) {
      picks50 = Math.floor(picks50 / 2);
      picks100 = Math.floor(picks100 / 2);
      picks150 = Math.floor(picks150 / 2);
    }
    return {
      operationClass: row.operationClass,
      kept: row.kept,
      undone: row.undone,
      strength: {
        samples: picks50 + picks100 + picks150,
        sumPermille:
          picks50 * AGENT_TASTE_LEGACY_PICK_PERMILLE_V2.picks50
          + picks100 * AGENT_TASTE_LEGACY_PICK_PERMILLE_V2.picks100
          + picks150 * AGENT_TASTE_LEGACY_PICK_PERMILLE_V2.picks150,
      },
    };
  }));
}

function hasNoSymbols(value: object): boolean {
  return Object.getOwnPropertySymbols(value).length === 0;
}

function parseStrengthV2(value: unknown): AgentTasteStrengthAggregateV2 | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  if (!hasNoSymbols(value) || !hasExactKeys(value, STRENGTH_KEYS_V2)) return null;
  const candidate = value as Record<string, unknown>;
  const samples = candidate['samples'];
  const sumPermille = candidate['sumPermille'];
  if (!isValidCount(samples)) return null;
  if (
    typeof sumPermille !== 'number'
    || !Number.isSafeInteger(sumPermille)
    || sumPermille < 0
    || sumPermille > AGENT_TASTE_MAX_STRENGTH_SUM_PERMILLE_V2
  ) return null;
  // The one cross-field invariant: no row may claim a mean above the ceiling.
  // It also forces `samples === 0` to carry `sumPermille === 0`.
  if (sumPermille > samples * AGENT_TASTE_MAX_STRENGTH_PERMILLE_V2) return null;
  return { samples, sumPermille };
}

function parseRowV2(value: unknown): AgentTasteClassRowV2 | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  if (!hasNoSymbols(value) || !hasExactKeys(value, ROW_KEYS_V2)) return null;
  const candidate = value as Record<string, unknown>;
  const operationClass = parseAgentOperationClassV1(candidate['operationClass']);
  if (operationClass === null) return null;
  if (!isValidCount(candidate['kept']) || !isValidCount(candidate['undone'])) return null;
  const strength = parseStrengthV2(candidate['strength']);
  if (strength === null) return null;
  return {
    operationClass,
    kept: candidate['kept'] as number,
    undone: candidate['undone'] as number,
    strength,
  };
}

/**
 * Parses a stored V2 document, and only a V2 document. Every defect rejects
 * the WHOLE document with `null`, exactly as V1 does: never coerces, never
 * repairs, never throws.
 */
export function parseAgentTasteLedgerTextV2(text: unknown): AgentTasteLedgerV2 | null {
  if (typeof text !== 'string') return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  if (!hasNoSymbols(value) || !hasExactKeys(value, LEDGER_KEYS_V2)) return null;
  const candidate = value as Record<string, unknown>;
  if (candidate['schemaVersion'] !== AGENT_TASTE_LEDGER_SCHEMA_V2) return null;
  if (candidate['kind'] !== AGENT_TASTE_LEDGER_KIND_V2) return null;
  const rawRows = candidate['rows'];
  if (!Array.isArray(rawRows)) return null;
  const rows: AgentTasteClassRowV2[] = [];
  const seen = new Set<AgentOperationClassV1>();
  for (const rawRow of rawRows) {
    const row = parseRowV2(rawRow);
    if (row === null) return null;
    if (seen.has(row.operationClass)) return null;
    seen.add(row.operationClass);
    rows.push(row);
  }
  return freezeLedgerV2(rows);
}

export type AgentTasteLedgerReadV2 = Readonly<{
  readonly ledger: AgentTasteLedgerV2;
  /** `'migrated-v1'` documents are in-memory only until an explicit record/reset. */
  readonly origin: 'v2' | 'migrated-v1';
}>;

/**
 * Reads a stored document as V2, accepting either version. A V1 document is
 * migrated in memory and reported as such; the caller must not write it back
 * on a read path.
 */
export function readAgentTasteLedgerTextV2(text: unknown): AgentTasteLedgerReadV2 | null {
  const asV2 = parseAgentTasteLedgerTextV2(text);
  if (asV2 !== null) return Object.freeze({ ledger: asV2, origin: 'v2' as const });
  const asV1 = parseAgentTasteLedgerTextV1(text);
  if (asV1 !== null) {
    return Object.freeze({ ledger: migrateAgentTasteLedgerV1ToV2(asV1), origin: 'migrated-v1' as const });
  }
  return null;
}

/** Deterministic serialization: fixed field order, canonical row order. */
export function serializeAgentTasteLedgerV2(ledger: AgentTasteLedgerV2): string {
  const normalized = freezeLedgerV2(ledger.rows);
  return JSON.stringify({
    schemaVersion: normalized.schemaVersion,
    kind: normalized.kind,
    rows: normalized.rows.map((row) => ({
      operationClass: row.operationClass,
      kept: row.kept,
      undone: row.undone,
      strength: { samples: row.strength.samples, sumPermille: row.strength.sumPermille },
    })),
  });
}
