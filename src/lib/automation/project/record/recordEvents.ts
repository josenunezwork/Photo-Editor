/**
 * The append-only record of one project: twenty-four event types, the decoder that holds who may write each one, and
 * the counts derived from "looked" events. The writer (`projectRecordDb.ts`) assigns `seq`, `at` and `installId`.
 */
import type { Sha256Hex } from '@/lib/automation/core/digest';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import {
  CONTEXT_HOLD_REASONS, PHOTO_SCENE_BACKDROPS, isContextOutcomeKind,
  type ContextHoldReason, type ContextOutcomeKind, type PhotoSceneBackdrop,
} from '@/lib/automation/project/context/contextTypes';
import { EXPORT_EVENT_RULES, type ExportedPayloadV1, type ExportFinishedPayloadV1 } from './exportEvents';
import type { ProjectRecordDb } from './projectRecordDb';
import {
  RECORD_INSTALL_ID, isProjectKeyParts, isRecordCount, isRecordHash, isRecordText, isRecordTime, isRecordToken, type ProjectKeyV1,
} from './recordPrimitives';
import { ENGINE_SEND_EVENT_RULES, type SentPayloadV1, type SpentPayloadV1 } from './engineSendEvents';
import { decodePhotoFeaturePredicate, type PhotoFeaturePredicateV1 } from './recordStores';
import { MAX_APPLIED_FIXES } from './resultBasis';
import { RESULT_CLASSES, type ResultClass } from './resultEvidence';

export const MAX_PROJECT_RECORD_EVENTS = 500_000;
export const MAX_RECORD_EVENT_BYTES = 4_096;
/** A look at a result counts only when it stayed open at full size for at least this long. */
export const MIN_COUNTED_LOOK_MS = 2_000;
export const MAX_SHOWN_REASONS = 8;

export type RecordActor = 'person' | 'remembered' | 'run' | 'import';

interface RecordEventBase<Type extends string> {
  readonly v: 1;
  readonly projectId: string;
  readonly projectCreatedAt: number;
  /** 1-based and dense within the project. Assigned by the writer. */
  readonly seq: number;
  /** When the row was written. Assigned by the writer. */
  readonly at: number;
  /** This install's random id. Assigned by the writer. */
  readonly installId: string;
  readonly actor: RecordActor;
  /** The photo this is about. Null for a project-level event. */
  readonly refId: string | null;
  /** The run this belongs to. Null outside a run. */
  readonly jobId: string | null;
  readonly type: Type;
}

/** Counts are kept apart for each look version, code version and set of remembered choices. */
export interface LookCounterKeyV1 {
  readonly lookContentDigest: Sha256Hex;
  readonly codeDigest: Sha256Hex;
  readonly fixSetDigest: Sha256Hex;
}

export type RecordEventV1 =
  | (RecordEventBase<'run-started'> & { readonly lookMethodId: string; readonly lookContentDigest: Sha256Hex; readonly targetCount: number; readonly startedBy: 'person' | 'watch-folder' | 'schedule' })
  | (RecordEventBase<'run-ended'> & { readonly status: 'succeeded' | 'failed' | 'cancelled'; readonly finishedHidden: boolean })
  | (RecordEventBase<'result-looked'> & {
      readonly resultId: string;
      readonly outputDigest: Sha256Hex;
      readonly counter: LookCounterKeyV1;
      readonly backdrop: PhotoSceneBackdrop | null;
      /** True when this result was in the run's spot-check sample. */
      readonly sampled: boolean;
      readonly view: 'full-size';
      readonly shownMs: number;
      readonly verdict: 'ok' | 'changed';
      readonly changedWhy: 'mistake' | 'taste' | null;
      /** The caption tokens the tile carried when it was opened. Unknown tokens are kept. */
      readonly shownReasons: readonly string[];
      /** Which ordering policy put it there. Null before such a policy exists. */
      readonly policyDigest: Sha256Hex | null;
    })
  | (RecordEventBase<'result-set-aside'> & { readonly resultId: string; readonly outputDigest: Sha256Hex | null })
  | (RecordEventBase<'result-put-back'> & { readonly resultId: string })
  | (RecordEventBase<'result-kept'> & {
      readonly resultId: string;
      readonly operationId: string;
      readonly basisDigest: Sha256Hex | null;
      readonly intentDigest: Sha256Hex | null;
      readonly outputDigest: Sha256Hex | null;
      readonly resultClass: ResultClass;
      readonly appliedFixIds: readonly string[];
    })
  | (RecordEventBase<'result-undone'> & { readonly resultId: string; readonly operationId: string; readonly cause: 'undo' | 'forget-put-back' })
  | (RecordEventBase<'found-later'> & { readonly resultId: string; readonly outputDigest: Sha256Hex | null; readonly how: 'undone' | 'fixed' | 'replaced' | 'reported' })
  | (RecordEventBase<'choice-made'> & { readonly ordinal: number; readonly reason: ContextHoldReason; readonly outcome: ContextOutcomeKind })
  | (RecordEventBase<'fix-proposed'> & { readonly fixId: string })
  | (RecordEventBase<'fix-activated'> & { readonly fixId: string })
  | (RecordEventBase<'fix-forgotten'> & { readonly fixId: string; readonly putBack: number })
  | (RecordEventBase<'fix-lapsed'> & { readonly fixId: string; readonly cause: 'reshoot' | 'look-removed' })
  | (RecordEventBase<'look-changed'> & { readonly lookMethodId: string; readonly fromContentDigest: Sha256Hex | null; readonly toContentDigest: Sha256Hex })
  | (RecordEventBase<'look-scope-set'> & { readonly lookMethodId: string; readonly predicate: PhotoFeaturePredicateV1 | null })
  /**
   * One row per photo for a person's choice (`refId` set, `count` = photos in that one choice); the newest row for a
   * photo and look decides. `use-the-look` is the way back from `leave`.
   */
  | (RecordEventBase<'left-alone-decided'> & { readonly lookMethodId: string; readonly count: number; readonly decision: 'leave' | 'suggest-a-look' | 'use-the-look' })
  /** `folderDigest` is `recordDigest('folder', …)` of the watched folder's identity, never a path: a tick is per folder. */
  | (RecordEventBase<'autonomy-set'> & { readonly what: 'run-look-on-new-photos'; readonly folderDigest: Sha256Hex; readonly on: boolean })
  | (RecordEventBase<'draft-evicted'> & { readonly resultId: string; readonly outputDigest: Sha256Hex; readonly maskDigest: Sha256Hex | null; readonly bytesFreed: number })
  | (RecordEventBase<'draft-rebuilt'> & { readonly resultId: string; readonly same: boolean })
  | (RecordEventBase<'legacy-copied'> & { readonly from: 'fix-ledger' | 'context-events' | 'export-ledger' | 'review-holds' | 'forget-list'; readonly rows: number })
  | (RecordEventBase<'sent'> & SentPayloadV1)
  | (RecordEventBase<'spent'> & SpentPayloadV1)
  | (RecordEventBase<'exported'> & ExportedPayloadV1)
  | (RecordEventBase<'export-finished'> & ExportFinishedPayloadV1);

export type RecordEventType = RecordEventV1['type'];
type OmitFromEach<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
/** What a caller hands to the writer: an event without the four fields the writer assigns. One member per event type. */
export type NewRecordEvent = OmitFromEach<RecordEventV1, 'v' | 'seq' | 'at' | 'installId'>;

// ── Decoder ──────────────────────────────────────────────────────────────

type Fields = Readonly<Record<string, unknown>>;
type Need = 'null' | 'set' | 'any';
interface EventRule {
  readonly keys: readonly string[];
  readonly actors: readonly RecordActor[];
  readonly refId: Need;
  readonly jobId: Need;
  /** Payload checks; also holds any cross-field actor rule. */
  readonly valid: (r: Fields) => boolean;
}

const BASE_KEYS = ['v', 'projectId', 'projectCreatedAt', 'seq', 'at', 'installId', 'actor', 'refId', 'jobId', 'type'] as const;
const HOLD_REASONS: ReadonlySet<string> = new Set(CONTEXT_HOLD_REASONS);
const BACKDROPS: ReadonlySet<string> = new Set(PHOTO_SCENE_BACKDROPS);
const RESULT_CLASS_SET: ReadonlySet<string> = new Set(RESULT_CLASSES);
const MAX_TARGETS = 5_000;

const oneOf = (value: unknown, ...allowed: readonly string[]): boolean => typeof value === 'string' && allowed.includes(value);
const nullableHash = (value: unknown): boolean => value === null || isRecordHash(value);
const text = (value: unknown): boolean => isRecordText(value);

function uniqueTextList(value: unknown, max: number, item: (entry: unknown) => boolean): readonly string[] | null {
  const list = readDenseDataArray(value, max);
  if (!list) return null;
  const items = Array.from(list);
  if (!items.every(item) || new Set(items).size !== items.length) return null;
  return items as string[];
}

const tokenList = (value: unknown): boolean => {
  const list = readDenseDataArray(value, MAX_SHOWN_REASONS);
  return list !== null && Array.from(list).every(isRecordToken);
};

function decodeCounter(value: unknown): LookCounterKeyV1 | null {
  const r = readExactDataRecord(value, { required: ['lookContentDigest', 'codeDigest', 'fixSetDigest'] });
  if (!r || !isRecordHash(r.lookContentDigest) || !isRecordHash(r.codeDigest) || !isRecordHash(r.fixSetDigest)) return null;
  return { lookContentDigest: r.lookContentDigest, codeDigest: r.codeDigest, fixSetDigest: r.fixSetDigest };
}

const PERSON: readonly RecordActor[] = ['person'];
const RUN: readonly RecordActor[] = ['run'];
const PERSON_OR_RUN: readonly RecordActor[] = ['person', 'run'];

/**
 * Per-type keys and rules. The three person-only rows (`result-kept`, `fix-activated` and `fix-forgotten`,
 * `autonomy-set`) are the contract's statement of who decides: widening their actors lets a run keep a result,
 * turn a remembered choice on, or let itself start unattended.
 */
const EVENT_RULES: Readonly<Record<RecordEventType, EventRule>> = {
  'run-started': {
    keys: ['lookMethodId', 'lookContentDigest', 'targetCount', 'startedBy'], actors: ['person', 'run'], refId: 'null', jobId: 'set',
    valid: r => text(r.lookMethodId) && isRecordHash(r.lookContentDigest) && isRecordCount(r.targetCount, MAX_TARGETS)
      && (r.targetCount as number) >= 1 && oneOf(r.startedBy, 'person', 'watch-folder', 'schedule')
      && r.actor === (r.startedBy === 'person' ? 'person' : 'run'),
  },
  'run-ended': {
    keys: ['status', 'finishedHidden'], actors: RUN, refId: 'null', jobId: 'set',
    valid: r => oneOf(r.status, 'succeeded', 'failed', 'cancelled') && typeof r.finishedHidden === 'boolean',
  },
  'result-looked': {
    keys: ['resultId', 'outputDigest', 'counter', 'backdrop', 'sampled', 'view', 'shownMs', 'verdict', 'changedWhy', 'shownReasons', 'policyDigest'],
    actors: PERSON, refId: 'set', jobId: 'any',
    valid: r => text(r.resultId) && isRecordHash(r.outputDigest) && decodeCounter(r.counter) !== null
      && (r.backdrop === null || (typeof r.backdrop === 'string' && BACKDROPS.has(r.backdrop))) && typeof r.sampled === 'boolean'
      && r.view === 'full-size' && isRecordCount(r.shownMs, 86_400_000) && oneOf(r.verdict, 'ok', 'changed')
      && (r.changedWhy === null || (r.verdict === 'changed' && oneOf(r.changedWhy, 'mistake', 'taste')))
      && tokenList(r.shownReasons) && nullableHash(r.policyDigest),
  },
  'result-set-aside': {
    keys: ['resultId', 'outputDigest'], actors: PERSON, refId: 'set', jobId: 'any', valid: r => text(r.resultId) && nullableHash(r.outputDigest),
  },
  'result-put-back': { keys: ['resultId'], actors: PERSON, refId: 'set', jobId: 'any', valid: r => text(r.resultId) },
  'result-kept': {
    keys: ['resultId', 'operationId', 'basisDigest', 'intentDigest', 'outputDigest', 'resultClass', 'appliedFixIds'],
    actors: PERSON, refId: 'set', jobId: 'any',
    valid: r => text(r.resultId) && text(r.operationId) && nullableHash(r.basisDigest) && nullableHash(r.intentDigest)
      && nullableHash(r.outputDigest) && typeof r.resultClass === 'string' && RESULT_CLASS_SET.has(r.resultClass)
      && uniqueTextList(r.appliedFixIds, MAX_APPLIED_FIXES, text) !== null,
  },
  'result-undone': {
    keys: ['resultId', 'operationId', 'cause'], actors: PERSON, refId: 'set', jobId: 'any',
    valid: r => text(r.resultId) && text(r.operationId) && oneOf(r.cause, 'undo', 'forget-put-back'),
  },
  'found-later': {
    keys: ['resultId', 'outputDigest', 'how'], actors: PERSON_OR_RUN, refId: 'set', jobId: 'any',
    valid: r => text(r.resultId) && nullableHash(r.outputDigest) && oneOf(r.how, 'undone', 'fixed', 'replaced', 'reported'),
  },
  'choice-made': {
    keys: ['ordinal', 'reason', 'outcome'], actors: ['person', 'remembered'], refId: 'set', jobId: 'set',
    valid: r => isRecordCount(r.ordinal) && typeof r.reason === 'string' && HOLD_REASONS.has(r.reason) && isContextOutcomeKind(r.outcome),
  },
  'fix-proposed': { keys: ['fixId'], actors: PERSON_OR_RUN, refId: 'null', jobId: 'any', valid: r => text(r.fixId) },
  'fix-activated': { keys: ['fixId'], actors: PERSON, refId: 'null', jobId: 'any', valid: r => text(r.fixId) },
  'fix-forgotten': {
    keys: ['fixId', 'putBack'], actors: PERSON, refId: 'null', jobId: 'any', valid: r => text(r.fixId) && isRecordCount(r.putBack, MAX_TARGETS),
  },
  'fix-lapsed': {
    keys: ['fixId', 'cause'], actors: RUN, refId: 'null', jobId: 'any', valid: r => text(r.fixId) && oneOf(r.cause, 'reshoot', 'look-removed'),
  },
  'look-changed': {
    keys: ['lookMethodId', 'fromContentDigest', 'toContentDigest'], actors: PERSON, refId: 'null', jobId: 'null',
    valid: r => text(r.lookMethodId) && nullableHash(r.fromContentDigest) && isRecordHash(r.toContentDigest),
  },
  'look-scope-set': {
    keys: ['lookMethodId', 'predicate'], actors: PERSON, refId: 'null', jobId: 'null',
    valid: r => text(r.lookMethodId) && (r.predicate === null || decodePhotoFeaturePredicate(r.predicate) !== null),
  },
  'left-alone-decided': {
    keys: ['lookMethodId', 'count', 'decision'], actors: PERSON, refId: 'any', jobId: 'null',
    valid: r => text(r.lookMethodId) && isRecordCount(r.count, MAX_TARGETS) && oneOf(r.decision, 'leave', 'suggest-a-look', 'use-the-look'),
  },
  'autonomy-set': {
    keys: ['what', 'folderDigest', 'on'], actors: PERSON, refId: 'null', jobId: 'null',
    valid: r => r.what === 'run-look-on-new-photos' && isRecordHash(r.folderDigest) && typeof r.on === 'boolean',
  },
  'draft-evicted': {
    keys: ['resultId', 'outputDigest', 'maskDigest', 'bytesFreed'], actors: PERSON_OR_RUN, refId: 'set', jobId: 'any',
    valid: r => text(r.resultId) && isRecordHash(r.outputDigest) && nullableHash(r.maskDigest) && isRecordCount(r.bytesFreed),
  },
  'draft-rebuilt': {
    keys: ['resultId', 'same'], actors: RUN, refId: 'set', jobId: 'any', valid: r => text(r.resultId) && typeof r.same === 'boolean',
  },
  'legacy-copied': {
    keys: ['from', 'rows'], actors: ['import'], refId: 'null', jobId: 'null',
    valid: r => oneOf(r.from, 'fix-ledger', 'context-events', 'export-ledger', 'review-holds', 'forget-list') && isRecordCount(r.rows, 100_000),
  },
  ...ENGINE_SEND_EVENT_RULES,
  ...EXPORT_EVENT_RULES,
};

const meets = (need: Need, value: unknown): boolean =>
  need === 'null' ? value === null : need === 'set' ? value !== null : true;

/** Plain-data copy of a decoded payload value, so a returned event shares no object with the stored one. */
const copy = (value: unknown): unknown => (value === null || typeof value !== 'object' ? value
  : Array.isArray(value) ? value.map(copy) : Object.fromEntries(Object.entries(value).map(([k, v]) => [k, copy(v)])));

export function decodeRecordEvent(value: unknown): RecordEventV1 | null {
  const head = readExactDataRecord(value, { required: ['type'], ignoreUnknownKeys: true });
  if (!head || typeof head.type !== 'string' || !Object.prototype.hasOwnProperty.call(EVENT_RULES, head.type)) return null;
  const rule = EVENT_RULES[head.type as RecordEventType];
  const r = readExactDataRecord(value, { required: [...BASE_KEYS, ...rule.keys] });
  if (!r || r.v !== 1 || !isProjectKeyParts(r.projectId, r.projectCreatedAt) || !isRecordCount(r.seq, MAX_PROJECT_RECORD_EVENTS)
    || r.seq < 1 || !isRecordTime(r.at) || typeof r.installId !== 'string' || !RECORD_INSTALL_ID.test(r.installId)
    || (r.refId !== null && !isRecordText(r.refId, 256)) || (r.jobId !== null && !text(r.jobId))
    || !rule.actors.includes(r.actor as RecordActor) || !meets(rule.refId, r.refId) || !meets(rule.jobId, r.jobId) || !rule.valid(r)) return null;
  const out: Record<string, unknown> = {};
  for (const key of [...BASE_KEYS, ...rule.keys]) out[key] = copy(r[key]);
  return out as unknown as RecordEventV1;
}

// ── Counts ───────────────────────────────────────────────────────────────

export interface LookCountsV1 {
  readonly sample: { readonly looked: number; readonly changed: number };
  readonly everyLook: { readonly looked: number; readonly changed: number };
}

export function sameLookCounter(a: LookCounterKeyV1, b: LookCounterKeyV1): boolean {
  return a.lookContentDigest === b.lookContentDigest && a.codeDigest === b.codeDigest && a.fixSetDigest === b.fixSetDigest;
}

type LookedEvent = Extract<RecordEventV1, { type: 'result-looked' }>;

/**
 * In `shownReasons` of a look planned because a taught step changed the result. Such a look is not `sampled`: it was
 * chosen for what was done to the photo, so it may not enter the sample's estimate for the whole run.
 */
export const TAUGHT_STEP_TOKEN = 'taught-step';

/** A look the run planned: one of its sample, or one of a taught step's own spot checks. */
export const isSpotCheckLook = (look: Pick<LookedEvent, 'sampled' | 'shownReasons'>): boolean =>
  look.sampled || look.shownReasons.includes(TAUGHT_STEP_TOKEN);

/**
 * Counted looks under one counter. Only the newest look at each result picture counts. A change with no stated
 * reason counts as changed; a 'taste' change does not. Sample and every-look are reported apart, never summed.
 */
export function lookCounts(events: readonly RecordEventV1[], counter: LookCounterKeyV1): LookCountsV1 {
  const latest = new Map<string, LookedEvent>();
  for (const event of events) {
    if (event.type !== 'result-looked' || event.view !== 'full-size' || event.shownMs < MIN_COUNTED_LOOK_MS
      || !sameLookCounter(event.counter, counter)) continue;
    const key = `${event.resultId}\n${event.outputDigest}`;
    const held = latest.get(key);
    if (!held || held.seq < event.seq) latest.set(key, event);
  }
  const looks = [...latest.values()];
  const tally = (list: readonly LookedEvent[]) =>
    ({ looked: list.length, changed: list.filter(e => e.verdict === 'changed' && e.changedWhy !== 'taste').length });
  return { sample: tally(looks.filter(e => e.sampled)), everyLook: tally(looks) };
}

const SAMPLE_BOUND_NUMERATORS = [3, 4.7, 6.3, 7.8] as const;

/** An upper bound on the share changed, or null when there are too few looks to say anything. For gates in code; never shown as a per cent. */
export function sampleBound(changed: number, looked: number): number | null {
  if (looked < 60 || changed > 3 || changed < 0 || !Number.isInteger(changed)) return null;
  return SAMPLE_BOUND_NUMERATORS[changed]! / looked;
}

/**
 * True only when the newest 'autonomy-set' for this folder is on. Reads through the record reader and fails closed:
 * an unreadable 'autonomy-set' row or a read that stopped before the end gives false, since either could hide a
 * later 'off'. A tick for one folder never answers for another.
 */
export async function unattendedTurnedOn(
  reader: Pick<ProjectRecordDb, 'readEventsOfType'>, project: ProjectKeyV1, folderDigest: Sha256Hex,
): Promise<boolean> {
  const read = await reader.readEventsOfType(project, 'autonomy-set');
  if (read.unreadable > 0 || read.truncated) return false;
  let latest: Extract<RecordEventV1, { type: 'autonomy-set' }> | null = null;
  for (const event of read.rows) {
    if (event.type === 'autonomy-set' && event.what === 'run-look-on-new-photos' && event.folderDigest === folderDigest
      && (!latest || latest.seq < event.seq)) latest = event;
  }
  return latest?.on ?? false;
}
