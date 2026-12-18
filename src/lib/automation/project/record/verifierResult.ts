/**
 * One result of one measurement, with the number and the limit it was held to, plus the catalogue of measurements
 * and the readiness rule over a list of results. Stands alone: nothing here needs a look receipt to exist.
 */
import type { Sha256Hex } from '@/lib/automation/core/digest';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { isRecordHash, isRecordNumber, isRecordText, isRecordToken, recordDigest } from './recordPrimitives';

export const VERIFIER_STATUSES = ['pass', 'fail', 'noted', 'deferred', 'not-measured', 'pre-empted', 'not-applicable'] as const;
export type VerifierStatus = typeof VERIFIER_STATUSES[number];
export type VerifierRole = 'check' | 'guard';
export type VerifierUnit = 'fraction' | 'pixels' | 'channel-rms' | 'ratio' | 'count' | 'delta-e';
export type VerifierStage = 'draft' | 'full-size';
export type VerifierSource = 'measured' | 'taught-step' | 'model';

export interface VerifierLimitV1 {
  readonly min: number | null;
  readonly max: number | null;
}

export interface VerifierResultV1 {
  /** A token. Known ids are in VERIFIER_CATALOGUE; an unknown id is kept and ignored. */
  readonly id: string;
  /** The measurement's own revision text, 1 to 64 code units. Guards without one use '1'. */
  readonly revision: string;
  /** The measurement's identity digest when it has one. */
  readonly digest: Sha256Hex | null;
  readonly role: VerifierRole;
  readonly required: boolean;
  readonly status: VerifierStatus;
  readonly value: number | null;
  readonly unit: VerifierUnit;
  readonly limit: VerifierLimitV1 | null;
  readonly measuredAt: VerifierStage;
  readonly source: VerifierSource;
  /** A token or a short machine reason, at most 200 code units. Never a sentence for the screen. */
  readonly reason: string | null;
}

export const MAX_VERIFIERS = 48;

export const DEFECT_CLASSES = [
  'frame-size', 'frame-margin', 'frame-centre', 'background-colour', 'background-leftover', 'edge-halo',
  'product-part-missing', 'product-gap-filled', 'product-pixels-altered', 'mark-residue', 'text-left', 'text-damaged',
  'tone-clipped', 'tone-shifted', 'shadow-wrong', 'detached-debris', 'wrong-subject', 'soft-after-enlarge',
  'generated-content-changed',
] as const;
export type DefectClass = typeof DEFECT_CLASSES[number];

/** A defect class may be listed under a verifier only after that verifier caught at least 47 of 50 planted cases. */
export const VERIFIER_RECALL_BAR = { caught: 47, of: 50 } as const;

export interface VerifierCatalogueEntry {
  readonly id: string;
  readonly role: VerifierRole;
  readonly unit: VerifierUnit;
  /** True when the number depends on the size it was measured at. A pass at draft size then counts as not yet measured. */
  readonly sizeDependent: boolean;
  readonly detects: readonly DefectClass[];
}

const entry = (id: string, role: VerifierRole, unit: VerifierUnit, sizeDependent: boolean): VerifierCatalogueEntry =>
  Object.freeze({ id, role, unit, sizeDependent, detects: Object.freeze([]) });

/**
 * Every `detects` list ships empty: no defect class is claimed until a measurement reaches VERIFIER_RECALL_BAR on
 * planted cases, in a later reviewed change. Filling one here without that evidence would hide a class from
 * `notCheckedOf`.
 */
export const VERIFIER_CATALOGUE: readonly VerifierCatalogueEntry[] = Object.freeze([
  entry('subject-position', 'check', 'fraction', true),
  entry('subject-fill', 'check', 'fraction', true),
  entry('background-evenness', 'check', 'channel-rms', true),
  entry('background-residual', 'check', 'channel-rms', true),
  entry('tone-clipping', 'check', 'fraction', false),
  entry('source-preservation', 'check', 'fraction', false),
  entry('output-size', 'check', 'pixels', true),
  entry('subject-confidence', 'guard', 'fraction', false),
  entry('logo-residual', 'guard', 'fraction', true),
  entry('enlargement', 'guard', 'ratio', false),
  entry('specks-dropped', 'guard', 'count', false),
  entry('step-verdict', 'guard', 'count', false),
  entry('body-altered', 'guard', 'fraction', true),
  entry('detached-ink', 'guard', 'count', true),
  entry('backdrop-at-edge', 'guard', 'channel-rms', true),
  entry('edge-contrast', 'guard', 'ratio', true),
  entry('patch-lock', 'guard', 'fraction', true),
  entry('product-complete', 'guard', 'fraction', true),
]);

export function catalogueDigestOf(catalogue: readonly VerifierCatalogueEntry[]): Promise<Sha256Hex> {
  const sorted = [...catalogue].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return recordDigest('catalogue', sorted.map(e => ({ id: e.id, role: e.role, unit: e.unit, sizeDependent: e.sizeDependent, detects: [...e.detects].sort() })));
}

const STATUSES: ReadonlySet<string> = new Set(VERIFIER_STATUSES);
const ROLES: ReadonlySet<string> = new Set<VerifierRole>(['check', 'guard']);
const UNITS: ReadonlySet<string> = new Set<VerifierUnit>(['fraction', 'pixels', 'channel-rms', 'ratio', 'count', 'delta-e']);
const STAGES: ReadonlySet<string> = new Set<VerifierStage>(['draft', 'full-size']);
const SOURCES: ReadonlySet<string> = new Set<VerifierSource>(['measured', 'taught-step', 'model']);
const MAX_REASON = 200;

function decodeLimit(value: unknown): VerifierLimitV1 | null {
  const r = readExactDataRecord(value, { required: ['min', 'max'] });
  if (!r || (r.min !== null && !isRecordNumber(r.min)) || (r.max !== null && !isRecordNumber(r.max))) return null;
  if (r.min === null && r.max === null) return null;
  if (typeof r.min === 'number' && typeof r.max === 'number' && r.min > r.max) return null;
  return { min: r.min as number | null, max: r.max as number | null };
}

const insideLimit = (value: number, limit: VerifierLimitV1): boolean =>
  (limit.min === null || value >= limit.min) && (limit.max === null || value <= limit.max);

const VERIFIER_KEYS = ['id', 'revision', 'digest', 'role', 'required', 'status', 'value', 'unit', 'limit', 'measuredAt', 'source', 'reason'] as const;

export function decodeVerifierResult(value: unknown): VerifierResultV1 | null {
  const r = readExactDataRecord(value, { required: VERIFIER_KEYS });
  if (!r || !isRecordToken(r.id) || !isRecordText(r.revision, 64) || (r.digest !== null && !isRecordHash(r.digest))
    || typeof r.role !== 'string' || !ROLES.has(r.role) || typeof r.required !== 'boolean'
    || typeof r.status !== 'string' || !STATUSES.has(r.status) || (r.value !== null && !isRecordNumber(r.value))
    || typeof r.unit !== 'string' || !UNITS.has(r.unit) || typeof r.measuredAt !== 'string' || !STAGES.has(r.measuredAt)
    || typeof r.source !== 'string' || !SOURCES.has(r.source) || (r.reason !== null && !isRecordText(r.reason, MAX_REASON))) return null;
  const limit = r.limit === null ? null : decodeLimit(r.limit);
  if (r.limit !== null && !limit) return null;
  const status = r.status as VerifierStatus;
  const number = r.value as number | null;
  const reason = r.reason as string | null;
  switch (status) {
    case 'pass':
      if (number === null || !limit || !insideLimit(number, limit) || reason !== null) return null;
      break;
    case 'fail':
      if (reason === null) return null;
      if (number === null ? limit !== null : (!limit || insideLimit(number, limit))) return null;
      break;
    case 'noted':
      if (number === null || limit !== null) return null;
      break;
    case 'deferred':
      if (number !== null || r.measuredAt !== 'draft') return null;
      break;
    case 'not-measured': case 'pre-empted':
      if (number !== null || reason === null) return null;
      break;
    case 'not-applicable':
      if (number !== null) return null;
      break;
  }
  // A model saying "fine" is never stored as a pass.
  if (r.source === 'model' && status === 'pass') return null;
  return {
    id: r.id, revision: r.revision, digest: r.digest as Sha256Hex | null, role: r.role as VerifierRole, required: r.required,
    status, value: number, unit: r.unit as VerifierUnit, limit, measuredAt: r.measuredAt as VerifierStage,
    source: r.source as VerifierSource, reason,
  };
}

/** Decodes a list: at most MAX_VERIFIERS, every entry valid, no id twice. */
export function decodeVerifierList(value: unknown): readonly VerifierResultV1[] | null {
  const list = readDenseDataArray(value, MAX_VERIFIERS);
  if (!list) return null;
  const seen = new Set<string>();
  const out: VerifierResultV1[] = [];
  for (const raw of Array.from(list)) {
    const result = decodeVerifierResult(raw);
    if (!result || seen.has(result.id)) return null;
    seen.add(result.id);
    out.push(result);
  }
  return out;
}

/** One check as the look runner reports it today. Structural, so nothing is imported from the runner. */
export interface LocalCheckLike {
  readonly metric: string;
  readonly required: boolean;
  readonly status: 'pass' | 'fail' | 'unavailable';
  readonly value: number | null;
  readonly reason: string | null;
}

/** Maps one runner check. `threshold` is the limit the runner compared with, or null when it had none. */
export function verifierFromLocalCheck(check: LocalCheckLike, facts: {
  readonly threshold: number | null;
  readonly revision: string;
  readonly digest: Sha256Hex | null;
  readonly unit: VerifierUnit;
  readonly measuredAt: VerifierStage;
  readonly receiptHasFailures: boolean;
}): VerifierResultV1 {
  const base = {
    id: check.metric, revision: facts.revision, digest: facts.digest, role: 'check' as const, required: check.required,
    unit: facts.unit, measuredAt: facts.measuredAt, source: 'measured' as const,
  };
  if (check.status === 'pass' || check.status === 'fail') {
    // A number with nothing to compare it with is not a pass.
    if (facts.threshold === null) return { ...base, status: 'noted', value: check.value, limit: null, reason: null };
    const limit = { min: null, max: facts.threshold };
    return check.status === 'pass'
      ? { ...base, status: 'pass', value: check.value, limit, reason: null }
      : { ...base, status: 'fail', value: check.value, limit, reason: check.reason ?? 'outside-method-threshold' };
  }
  const empty = { value: null, limit: null };
  if (check.reason === 'full-size-check-at-keep') return { ...base, ...empty, status: 'deferred', reason: check.reason };
  if (check.reason === 'measurement-unavailable') return { ...base, ...empty, status: 'not-measured', reason: check.reason };
  if (facts.receiptHasFailures) return { ...base, ...empty, status: 'pre-empted', reason: check.reason };
  return { ...base, ...empty, status: 'not-measured', reason: check.reason ?? 'measurement-unavailable' };
}

/** `(value - min)` or `(max - value)`, whichever is smaller and defined, divided by the limit's size. Null without a value or a limit. Never stored. */
export function headroomOf(value: number | null, limit: VerifierLimitV1 | null): number | null {
  if (value === null || limit === null) return null;
  const sides: number[] = [];
  if (limit.min !== null) sides.push(value - limit.min);
  if (limit.max !== null) sides.push(limit.max - value);
  if (sides.length === 0) return null;
  const room = Math.min(...sides);
  // A one-sided limit has no width; its size is the bound's own magnitude, so 0.02 under a 0.04 ceiling is 0.5.
  const size = limit.min !== null && limit.max !== null ? limit.max - limit.min : Math.abs((limit.max ?? limit.min)!);
  return size === 0 ? null : room / size;
}

export type Readiness = 'ready' | 'draft' | 'needs-you';

export function readinessOf(verifiers: readonly VerifierResultV1[], catalogue: readonly VerifierCatalogueEntry[] = VERIFIER_CATALOGUE): Readiness {
  const required = verifiers.filter(v => v.required);
  if (required.some(v => v.status === 'fail' || v.status === 'not-measured' || v.status === 'pre-empted')) return 'needs-you';
  if (required.some(v => v.status === 'deferred')) return 'draft';
  const sizeDependent = new Set(catalogue.filter(e => e.sizeDependent).map(e => e.id));
  if (required.some(v => v.status === 'pass' && v.measuredAt === 'draft' && sizeDependent.has(v.id))) return 'draft';
  return 'ready';
}

/** The defect classes no verifier in the list has looked for. */
export function notCheckedOf(verifiers: readonly VerifierResultV1[], catalogue: readonly VerifierCatalogueEntry[] = VERIFIER_CATALOGUE): readonly DefectClass[] {
  const looked = new Set(verifiers.filter(v => v.status === 'pass' || v.status === 'fail').map(v => v.id));
  const covered = new Set<DefectClass>();
  for (const e of catalogue) if (looked.has(e.id)) for (const c of e.detects) covered.add(c);
  return DEFECT_CLASSES.filter(c => !covered.has(c));
}
