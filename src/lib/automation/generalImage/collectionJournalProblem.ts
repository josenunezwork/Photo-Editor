/**
 * Why photo sets are unavailable on the paired engine, in a closed form that travels in a status response header
 * (never the exact status JSON body, so older pages keep reading the status cleanly). Never carries file paths,
 * keys, tokens, or raw system messages.
 */

export const COLLECTION_JOURNAL_PROBLEM_HEADER = 'X-Gimpshop-Collection-Journal';
export const COLLECTION_JOURNAL_SET_ASIDE_PATH = 'collection/journal/set-aside';

export const COLLECTION_JOURNAL_PROBLEM_KINDS = Object.freeze(['full', 'damaged', 'in-use'] as const);
export type CollectionJournalProblemKind = typeof COLLECTION_JOURNAL_PROBLEM_KINDS[number];

/** `canSetAside` is only ever true on `damaged`, when the engine can move the damaged file aside unchanged on an explicit click. */
export type CollectionJournalProblem = Readonly<{
  kind: CollectionJournalProblemKind;
  canSetAside?: true;
}>;

const isKind = (value: unknown): value is CollectionJournalProblemKind =>
  typeof value === 'string' && (COLLECTION_JOURNAL_PROBLEM_KINDS as readonly string[]).includes(value);

/** Closed header formatter; throws on anything outside the closed set so nothing else can reach the wire. */
export function formatCollectionJournalProblemHeader(value: CollectionJournalProblem): string {
  if (!isKind(value.kind) || (value.canSetAside !== undefined && (value.canSetAside !== true || value.kind !== 'damaged'))) {
    throw new TypeError('Invalid collection journal problem.');
  }
  return value.canSetAside ? `${value.kind};set-aside` : value.kind;
}

/** Strict header parser: anything outside the exact format yields undefined so a bad header never breaks status reads. */
export function parseCollectionJournalProblemHeader(value: string | null | undefined): CollectionJournalProblem | undefined {
  if (typeof value !== 'string' || value.length > 64) return undefined;
  if (value === 'full' || value === 'in-use' || value === 'damaged') return Object.freeze({ kind: value });
  if (value === 'damaged;set-aside') return Object.freeze({ kind: 'damaged', canSetAside: true as const });
  return undefined;
}

export interface CollectionJournalSetAsideResponse {
  readonly version: 'general-image-v13';
  readonly ready: true;
}

/** Strict exact-record parser for the explicit set-aside reply; never accepts paths or extra keys. */
export function parseCollectionJournalSetAsideResponse(value: unknown): CollectionJournalSetAsideResponse | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length !== 2 || record.version !== 'general-image-v13' || record.ready !== true) return null;
  return Object.freeze({ version: 'general-image-v13', ready: true });
}
