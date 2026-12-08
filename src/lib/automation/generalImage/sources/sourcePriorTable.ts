/**
 * Per-source priors for layer competition, keyed only on physical, photo-independent features.
 *
 * Each cell of the table counts, for one class of request (what is asked, what surface it sits on, how the target was
 * grounded, how the mark lets light through, whether the surface repeats, how large the target is) and one local
 * source kind, how often that source was useful (admitted, or won the competition) and how often it was refused or
 * lost. The counts are a Laplace-smoothed Beta-binomial: Beta(useful + 1, failed + 1).
 *
 * `shouldSkipSource` is the only decision this module makes, and it is conservative on purpose: it says "skip" only
 * for a local competitor kind, on a fully known class, under the same toolkit revision the table was fitted on, with
 * at least `SOURCE_PRIOR_MIN_EVIDENCE` observations, when even the 95% Wilson upper bound of the useful rate is below
 * `SOURCE_PRIOR_SKIP_UPPER_BOUND`. With no useful observation at all that needs 22 failures in a row.
 *
 * Nothing in a table can name a photo: every key segment comes from a closed list, source kinds match a fixed
 * pattern, counts are integers, and the parser refuses any other field (fail closed). The table is not wired into
 * competition yet; the caller keeps the planned baseline and at least one other candidate regardless of this answer.
 */

export const SOURCE_PRIOR_TABLE_VERSION = 1;
/** Serialized tables above this size are refused, so a table stays a small summary and never a log. */
export const SOURCE_PRIOR_TABLE_MAX_BYTES = 16 * 1024;
/** No decision on fewer observations than this, whatever the rate. */
export const SOURCE_PRIOR_MIN_EVIDENCE = 10;
/** Skip only when the 95% Wilson upper bound of the useful rate is below this. */
export const SOURCE_PRIOR_SKIP_UPPER_BOUND = 0.15;
const WILSON_Z = 1.959963984540054;

export const SOURCE_PRIOR_REQUEST_CLASSES = Object.freeze([
  'remove-object', 'remove-overlay', 'remove-specks', 'recolor', 'composite', 'cutout',
] as const);
/** The scene model's surface kinds (`SCENE_SURFACE_KINDS`) plus `unknown`. */
export const SOURCE_PRIOR_SURFACE_KINDS = Object.freeze([
  'flat', 'textured', 'periodic', 'reflective', 'transparent', 'mixed', 'unknown',
] as const);
/** How the target was found: the scene model's part provenances that ground a layer, plus scattered specks. */
export const SOURCE_PRIOR_GROUNDINGS = Object.freeze([
  'tier0-classical', 'tier0-corner', 'tier0-hole', 'tier0-margin-mark', 'tier0-plane',
  'tier1-sam', 'tier1-pane-lattice', 'tier1-mark-stroke', 'tier1-auto-hardware', 'tier1-capability-mask',
  'scattered-specks', 'derived', 'unknown',
] as const);
export const SOURCE_PRIOR_TRANSMITTANCES = Object.freeze(['opaque', 'translucent', 'unknown'] as const);
export const SOURCE_PRIOR_PERIODICITIES = Object.freeze(['periodic', 'aperiodic', 'unknown'] as const);
/** Target area as a share of the frame; see `sourcePriorSizeBand`. */
export const SOURCE_PRIOR_SIZE_BANDS = Object.freeze(['small', 'medium', 'large', 'unknown'] as const);

/** Local competitors a prior may prune. The planned baseline, assets and generation are never skipped here. */
export const SOURCE_PRIOR_SKIPPABLE_KINDS = Object.freeze([
  'op:remove-mark', 'inpaint:donor', 'inpaint:lama', 'fill:match-ring',
] as const);

export type SourcePriorRequestClass = typeof SOURCE_PRIOR_REQUEST_CLASSES[number];
export type SourcePriorSurfaceKind = typeof SOURCE_PRIOR_SURFACE_KINDS[number];
export type SourcePriorGrounding = typeof SOURCE_PRIOR_GROUNDINGS[number];
export type SourcePriorTransmittance = typeof SOURCE_PRIOR_TRANSMITTANCES[number];
export type SourcePriorPeriodicity = typeof SOURCE_PRIOR_PERIODICITIES[number];
export type SourcePriorSizeBand = typeof SOURCE_PRIOR_SIZE_BANDS[number];

export interface SourcePriorFeatures {
  readonly requestClass: SourcePriorRequestClass;
  readonly surfaceKind: SourcePriorSurfaceKind;
  readonly grounding: SourcePriorGrounding;
  readonly transmittance: SourcePriorTransmittance;
  readonly periodicity: SourcePriorPeriodicity;
  readonly sizeBand: SourcePriorSizeBand;
}

/** Counts for one source kind in one class. */
export interface SourcePriorCounts {
  /** Admitted, or won the competition. */
  readonly useful: number;
  /** Lost the competition while admitted. */
  readonly lost: number;
  /** Refused by the worker or the source. */
  readonly refused: number;
}

export interface SourcePriorTable {
  readonly version: typeof SOURCE_PRIOR_TABLE_VERSION;
  /** The worker toolkit revision the counts were observed under. Another revision never prunes. */
  readonly toolkitRevision: string;
  readonly cells: Readonly<Record<string, Readonly<Record<string, SourcePriorCounts>>>>;
}

export type SourcePriorOutcome = 'won' | 'admitted' | 'lost' | 'refused';

export interface SourcePriorObservation {
  readonly features: SourcePriorFeatures;
  readonly sourceKind: string;
  readonly outcome: SourcePriorOutcome;
}

export interface SourcePriorRequest extends SourcePriorFeatures {
  readonly sourceKind: string;
  readonly toolkitRevision: string;
}

export type SourcePriorSkipReason =
  | 'not-skippable' | 'revision-mismatch' | 'unknown-feature' | 'no-evidence' | 'thin-evidence' | 'useful-rate-plausible'
  | 'rarely-useful';

export interface SourcePriorDecision {
  readonly skip: boolean;
  readonly reason: SourcePriorSkipReason;
  readonly classKey: string;
  readonly n: number;
  /** Laplace-smoothed posterior mean of the useful rate, (useful + 1) / (n + 2). */
  readonly usefulMean: number;
  /** 95% Wilson upper bound of the useful rate; 1 with no evidence. */
  readonly usefulUpper: number;
}

const FEATURE_ORDER = [
  ['requestClass', SOURCE_PRIOR_REQUEST_CLASSES],
  ['surfaceKind', SOURCE_PRIOR_SURFACE_KINDS],
  ['grounding', SOURCE_PRIOR_GROUNDINGS],
  ['transmittance', SOURCE_PRIOR_TRANSMITTANCES],
  ['periodicity', SOURCE_PRIOR_PERIODICITIES],
  ['sizeBand', SOURCE_PRIOR_SIZE_BANDS],
] as const;
const SOURCE_KIND = /^(?:op|inpaint|fill):[a-z][a-z0-9-]{0,31}$/;
const REVISION = /^[A-Za-z0-9._-]{1,64}$/;
const COUNT_LIMIT = 1_000_000;

const isMember = <T extends string>(list: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (list as readonly string[]).includes(value);

export function isSourcePriorSourceKind(value: unknown): value is string {
  return typeof value === 'string' && SOURCE_KIND.test(value);
}

/** Validates features from any caller; throws on a value outside the closed lists or on any extra field. */
export function parseSourcePriorFeatures(value: unknown): SourcePriorFeatures {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Source prior features must be an object.');
  const record = value as Record<string, unknown>;
  const names = new Set<string>(FEATURE_ORDER.map(([name]) => name));
  for (const key of Object.keys(record)) if (!names.has(key)) throw new Error(`Source prior features carry an unknown field ${JSON.stringify(key)}.`);
  const out: Record<string, string> = {};
  for (const [name, list] of FEATURE_ORDER) {
    if (!isMember(list, record[name])) throw new Error(`Source prior feature ${name} is not one of the known values.`);
    out[name] = record[name] as string;
  }
  return Object.freeze(out) as unknown as SourcePriorFeatures;
}

export function sourcePriorClassKey(features: SourcePriorFeatures): string {
  return FEATURE_ORDER.map(([name]) => features[name]).join('|');
}

function parseClassKey(key: string): SourcePriorFeatures {
  const parts = key.split('|');
  if (parts.length !== FEATURE_ORDER.length) throw new Error('A source prior class key has the wrong shape.');
  return parseSourcePriorFeatures(Object.fromEntries(FEATURE_ORDER.map(([name], i) => [name, parts[i]])));
}

/** Target area share of the frame: under 0.5% small, under 5% medium, otherwise large. */
export function sourcePriorSizeBand(targetPixels: number, framePixels: number): SourcePriorSizeBand {
  if (!(targetPixels >= 0) || !(framePixels > 0) || !Number.isFinite(targetPixels) || !Number.isFinite(framePixels)) return 'unknown';
  const share = targetPixels / framePixels;
  return share < 0.005 ? 'small' : share < 0.05 ? 'medium' : 'large';
}

export function emptySourcePriorTable(toolkitRevision: string): SourcePriorTable {
  if (!REVISION.test(toolkitRevision)) throw new Error('A source prior table needs a plain toolkit revision.');
  return Object.freeze({ version: SOURCE_PRIOR_TABLE_VERSION, toolkitRevision, cells: Object.freeze({}) });
}

/** Adds observations to a table and returns a new table. Observations are validated like a parsed table. */
export function addSourcePriorObservations(
  table: SourcePriorTable, observations: readonly SourcePriorObservation[],
): SourcePriorTable {
  const cells: Record<string, Record<string, { useful: number; lost: number; refused: number }>> = {};
  for (const [key, kinds] of Object.entries(table.cells)) {
    cells[key] = {};
    for (const [kind, counts] of Object.entries(kinds)) cells[key]![kind] = { ...counts };
  }
  for (const observation of observations) {
    const key = sourcePriorClassKey(parseSourcePriorFeatures(observation.features));
    if (!isSourcePriorSourceKind(observation.sourceKind)) throw new Error('A source prior observation has an invalid source kind.');
    const counts = ((cells[key] ??= {})[observation.sourceKind] ??= { useful: 0, lost: 0, refused: 0 });
    if (observation.outcome === 'won' || observation.outcome === 'admitted') counts.useful += 1;
    else if (observation.outcome === 'lost') counts.lost += 1;
    else if (observation.outcome === 'refused') counts.refused += 1;
    else throw new Error('A source prior observation has an unknown outcome.');
  }
  return freezeTable(table.toolkitRevision, cells);
}

function freezeTable(toolkitRevision: string, cells: Record<string, Record<string, SourcePriorCounts>>): SourcePriorTable {
  const sorted: Record<string, Readonly<Record<string, SourcePriorCounts>>> = {};
  for (const key of Object.keys(cells).sort()) {
    const kinds: Record<string, SourcePriorCounts> = {};
    for (const kind of Object.keys(cells[key]!).sort()) {
      const { useful, lost, refused } = cells[key]![kind]!;
      kinds[kind] = Object.freeze({ useful, lost, refused });
    }
    sorted[key] = Object.freeze(kinds);
  }
  return Object.freeze({ version: SOURCE_PRIOR_TABLE_VERSION, toolkitRevision, cells: Object.freeze(sorted) });
}

/** Deterministic JSON (sorted keys). Throws when the result would exceed the size cap. */
export function serializeSourcePriorTable(table: SourcePriorTable): string {
  const text = JSON.stringify(parseSourcePriorTableValue(table), null, 1) + '\n';
  if (new TextEncoder().encode(text).length > SOURCE_PRIOR_TABLE_MAX_BYTES) {
    throw new Error(`A source prior table must stay under ${SOURCE_PRIOR_TABLE_MAX_BYTES} bytes.`);
  }
  return text;
}

export function parseSourcePriorTable(text: string): SourcePriorTable {
  if (new TextEncoder().encode(text).length > SOURCE_PRIOR_TABLE_MAX_BYTES) {
    throw new Error(`A source prior table must stay under ${SOURCE_PRIOR_TABLE_MAX_BYTES} bytes.`);
  }
  return parseSourcePriorTableValue(JSON.parse(text) as unknown);
}

const isCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= COUNT_LIMIT;

/** Strict structural check: refuses any field, key or value outside the schema. */
export function parseSourcePriorTableValue(value: unknown): SourcePriorTable {
  const fail = (why: string): never => { throw new Error(`Refused source prior table: ${why}.`); };
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('not an object');
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) if (!['version', 'toolkitRevision', 'cells'].includes(key)) fail(`unknown field ${JSON.stringify(key)}`);
  if (record.version !== SOURCE_PRIOR_TABLE_VERSION) fail('unsupported version');
  if (typeof record.toolkitRevision !== 'string' || !REVISION.test(record.toolkitRevision)) fail('bad toolkit revision');
  const cells = record.cells;
  if (!cells || typeof cells !== 'object' || Array.isArray(cells)) fail('cells is not an object');
  const out: Record<string, Record<string, SourcePriorCounts>> = {};
  for (const [key, kinds] of Object.entries(cells as Record<string, unknown>)) {
    try { parseClassKey(key); } catch { fail('a class key is not built from known features'); }
    if (!kinds || typeof kinds !== 'object' || Array.isArray(kinds)) fail('a cell is not an object');
    out[key] = {};
    for (const [kind, counts] of Object.entries(kinds as Record<string, unknown>)) {
      if (!isSourcePriorSourceKind(kind)) fail('a source kind is not a plain local kind');
      if (!counts || typeof counts !== 'object' || Array.isArray(counts)) fail('counts are not an object');
      const c = counts as Record<string, unknown>;
      if (Object.keys(c).some(name => !['useful', 'lost', 'refused'].includes(name))) fail('counts carry an unknown field');
      if (!isCount(c.useful) || !isCount(c.lost) || !isCount(c.refused)) fail('counts are not small non-negative integers');
      out[key]![kind] = { useful: c.useful as number, lost: c.lost as number, refused: c.refused as number };
    }
  }
  return freezeTable(record.toolkitRevision as string, out);
}

/** 95% Wilson score upper bound for `successes` out of `n`; 1 when n is 0. */
export function wilsonUpperBound(successes: number, n: number): number {
  if (n <= 0) return 1;
  const p = successes / n, z2 = WILSON_Z * WILSON_Z;
  return Math.min(1, (p + z2 / (2 * n) + WILSON_Z * Math.sqrt(p * (1 - p) / n + z2 / (4 * n * n))) / (1 + z2 / n));
}

export function lookupSourcePrior(
  table: SourcePriorTable, features: SourcePriorFeatures, sourceKind: string,
): SourcePriorCounts | null {
  return table.cells[sourcePriorClassKey(features)]?.[sourceKind] ?? null;
}

/**
 * Whether competition may leave out `request.sourceKind` for this class. Pure; any doubt answers "do not skip".
 */
export function shouldSkipSource(prior: SourcePriorTable, request: SourcePriorRequest): SourcePriorDecision {
  const features = parseSourcePriorFeatures(Object.fromEntries(FEATURE_ORDER.map(([name]) => [name, request[name]])));
  const classKey = sourcePriorClassKey(features);
  const counts = lookupSourcePrior(prior, features, request.sourceKind);
  const useful = counts?.useful ?? 0;
  const n = counts ? counts.useful + counts.lost + counts.refused : 0;
  const usefulMean = (useful + 1) / (n + 2);
  const usefulUpper = wilsonUpperBound(useful, n);
  const answer = (skip: boolean, reason: SourcePriorSkipReason): SourcePriorDecision =>
    Object.freeze({ skip, reason, classKey, n, usefulMean, usefulUpper });
  if (!isMember(SOURCE_PRIOR_SKIPPABLE_KINDS, request.sourceKind)) return answer(false, 'not-skippable');
  if (request.toolkitRevision !== prior.toolkitRevision) return answer(false, 'revision-mismatch');
  if (FEATURE_ORDER.some(([name]) => features[name] === 'unknown')) return answer(false, 'unknown-feature');
  if (n === 0) return answer(false, 'no-evidence');
  if (n < SOURCE_PRIOR_MIN_EVIDENCE) return answer(false, 'thin-evidence');
  if (!(usefulUpper < SOURCE_PRIOR_SKIP_UPPER_BOUND)) return answer(false, 'useful-rate-plausible');
  return answer(true, 'rarely-useful');
}
