/**
 * Photo and run state machines, with the moves that are allowed. Nothing here is stored by itself: a photo state is
 * stored inside a `photoLatest` row and run limits inside a `runBindings` row.
 */
import type { Sha256Hex } from '@/lib/automation/core/digest';
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { CONTEXT_HOLD_REASONS, type ContextHoldReason } from '@/lib/automation/project/context/contextTypes';
import type { AutomationJobStatus } from '@/lib/automation/project/jobs/types';
import type { ProjectMethodFixKind, ProjectPhotoResolvedLookState } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import { isRecordCount, isRecordHash, isRecordText } from './recordPrimitives';
import type { StaleCause } from './resultBasis';
import type { ResultClass } from './resultEvidence';

// ── One photo under one look ─────────────────────────────────────────────

export type PhotoLookStateV1 =
  | { readonly state: 'none' }
  | { readonly state: 'left-alone' }
  | { readonly state: 'queued'; readonly jobId: string }
  | { readonly state: 'draft'; readonly resultId: string; readonly stale: StaleCause | null }
  | { readonly state: 'ready'; readonly resultId: string; readonly stale: StaleCause | null }
  | { readonly state: 'needs-you'; readonly resultId: string | null; readonly reason: ContextHoldReason }
  | { readonly state: 'set-aside'; readonly resultId: string; readonly was: 'draft' | 'ready' }
  | { readonly state: 'fixed'; readonly how: ProjectMethodFixKind }
  | { readonly state: 'kept'; readonly resultId: string; readonly wouldChange: boolean };

export type PhotoLookStateName = PhotoLookStateV1['state'];

export type PhotoLookTrigger =
  | 'scope-excludes' | 'scope-includes'
  | 'run-queued' | 'run-dropped' | 'made-draft' | 'made-ready' | 'made-held'
  | 'full-size-passed' | 'full-size-failed'
  | 'person-override' | 'person-set-aside' | 'person-put-back' | 'person-keep' | 'person-undo'
  | 'person-fixed' | 'person-unfixed' | 'person-rerun'
  | 'reshoot';

/**
 * Every legal move; any pair not listed is illegal. `kept` is entered only by `person-keep`, and a kept photo is run
 * again only by `person-rerun`: adding `run-queued` under `kept` would let a run replace a kept result unasked.
 */
export const PHOTO_LOOK_MOVES: Readonly<Record<PhotoLookStateName, Readonly<Partial<Record<PhotoLookTrigger, readonly PhotoLookStateName[]>>>>> = {
  none: { 'scope-excludes': ['left-alone'], 'run-queued': ['queued'], 'person-fixed': ['fixed'], reshoot: ['none'] },
  'left-alone': { 'scope-includes': ['none'], 'person-fixed': ['fixed'], reshoot: ['none'] },
  queued: { 'made-draft': ['draft'], 'made-ready': ['ready'], 'made-held': ['needs-you'], 'run-dropped': ['none'], reshoot: ['none'] },
  draft: {
    'full-size-passed': ['ready'], 'full-size-failed': ['needs-you'], 'person-set-aside': ['set-aside'], 'person-keep': ['kept'],
    'run-queued': ['queued'], 'person-fixed': ['fixed'], reshoot: ['none'],
  },
  ready: {
    'full-size-failed': ['needs-you'], 'person-set-aside': ['set-aside'], 'person-keep': ['kept'], 'run-queued': ['queued'],
    'person-fixed': ['fixed'], reshoot: ['none'],
  },
  'needs-you': { 'person-override': ['queued', 'draft', 'ready'], 'run-queued': ['queued'], 'person-fixed': ['fixed'], reshoot: ['none'] },
  'set-aside': {
    'person-put-back': ['draft', 'ready'], 'person-keep': ['kept'], 'run-queued': ['queued'], 'person-fixed': ['fixed'], reshoot: ['none'],
  },
  fixed: { 'person-unfixed': ['none'], reshoot: ['none'] },
  kept: { 'person-undo': ['draft', 'ready', 'none'], 'person-rerun': ['queued'], reshoot: ['none'] },
};

const HOLD_REASONS: ReadonlySet<string> = new Set(CONTEXT_HOLD_REASONS);
const STALE_CAUSES: ReadonlySet<string> = new Set<StaleCause>(['source-changed', 'look-changed', 'fixes-changed', 'code-changed', 'set-changed']);
const FIX_KINDS: ReadonlySet<string> = new Set<ProjectMethodFixKind>(['by-hand', 'ask', 'original', 'left-out']);
const isStale = (value: unknown): value is StaleCause | null => value === null || (typeof value === 'string' && STALE_CAUSES.has(value));

export function decodePhotoLookState(value: unknown): PhotoLookStateV1 | null {
  const head = readExactDataRecord(value, { required: ['state'], ignoreUnknownKeys: true });
  switch (head?.state) {
    case 'none': case 'left-alone':
      return readExactDataRecord(value, { required: ['state'] }) ? { state: head.state } : null;
    case 'queued': {
      const r = readExactDataRecord(value, { required: ['state', 'jobId'] });
      return r && isRecordText(r.jobId) ? { state: 'queued', jobId: r.jobId } : null;
    }
    case 'draft': case 'ready': {
      const r = readExactDataRecord(value, { required: ['state', 'resultId', 'stale'] });
      return r && isRecordText(r.resultId) && isStale(r.stale) ? { state: head.state, resultId: r.resultId, stale: r.stale } : null;
    }
    case 'needs-you': {
      const r = readExactDataRecord(value, { required: ['state', 'resultId', 'reason'] });
      if (!r || (r.resultId !== null && !isRecordText(r.resultId)) || typeof r.reason !== 'string' || !HOLD_REASONS.has(r.reason)) return null;
      return { state: 'needs-you', resultId: r.resultId as string | null, reason: r.reason as ContextHoldReason };
    }
    case 'set-aside': {
      const r = readExactDataRecord(value, { required: ['state', 'resultId', 'was'] });
      return r && isRecordText(r.resultId) && (r.was === 'draft' || r.was === 'ready') ? { state: 'set-aside', resultId: r.resultId, was: r.was } : null;
    }
    case 'fixed': {
      const r = readExactDataRecord(value, { required: ['state', 'how'] });
      return r && typeof r.how === 'string' && FIX_KINDS.has(r.how) ? { state: 'fixed', how: r.how as ProjectMethodFixKind } : null;
    }
    case 'kept': {
      const r = readExactDataRecord(value, { required: ['state', 'resultId', 'wouldChange'] });
      return r && isRecordText(r.resultId) && typeof r.wouldChange === 'boolean' ? { state: 'kept', resultId: r.resultId, wouldChange: r.wouldChange } : null;
    }
    default:
      return null;
  }
}

export function isLegalPhotoLookMove(from: PhotoLookStateName, trigger: PhotoLookTrigger, to: PhotoLookStateName): boolean {
  return PHOTO_LOOK_MOVES[from]?.[trigger]?.includes(to) ?? false;
}

/** Today's six display states. `draftCountsAsReady` is chosen by the result of experiment E1. */
export function resolvedLookStateOf(state: PhotoLookStateV1, draftCountsAsReady: boolean): ProjectPhotoResolvedLookState {
  switch (state.state) {
    case 'none': case 'left-alone': case 'queued': return 'none';
    case 'ready': return 'ready';
    case 'draft': return draftCountsAsReady ? 'ready' : 'none';
    case 'needs-you': return 'needs-check';
    case 'set-aside': return 'held';
    case 'fixed': return 'fixed';
    case 'kept': return 'kept';
  }
}

// ── Draft bytes ──────────────────────────────────────────────────────────

export type DraftBytesState = 'staged' | 'evicted' | 'kept' | 'discarded';
export const DRAFT_BYTES_MOVES: Readonly<Record<DraftBytesState, readonly DraftBytesState[]>> = {
  staged: ['evicted', 'kept', 'discarded'],
  evicted: ['staged', 'discarded'],
  kept: ['staged'],
  discarded: [],
};

/**
 * Whether a draft's stored bytes may be dropped to free space. A look the person gave must not be thrown away with
 * the thing they looked at, so a counted look protects every state but `kept`. Nothing in this lane evicts anything.
 */
export function mayEvictDraft(facts: {
  readonly resultClass: ResultClass;
  readonly photoState: PhotoLookStateName;
  readonly hasCountedLook: boolean;
  /** The person agreed, for this project, to drop drafts that were not kept. False until the owner decides otherwise. */
  readonly personAgreed: boolean;
}): boolean {
  if (facts.resultClass !== 'computed') return false;
  if (facts.photoState === 'kept') return true;
  if (facts.hasCountedLook) return false;
  if (facts.photoState === 'draft' || facts.photoState === 'ready' || facts.photoState === 'set-aside') return facts.personAgreed;
  return false;
}

/** Whether a rebuilt draft may take the old one's place. A rebuild that differs is discarded and every look at the old one is void. */
export function rebuildIsSame(old: { readonly outputDigest: string; readonly maskDigest: string | null }, rebuilt: { readonly outputDigest: string; readonly maskDigest: string | null }): boolean {
  return old.outputDigest === rebuilt.outputDigest && old.maskDigest === rebuilt.maskDigest;
}

// ── One run ──────────────────────────────────────────────────────────────

export const MAX_RECIPIENT_TEXT = 120;
const MAX_SPEND_CEILING_MICROS = 1_000_000_000;

/** What a run may do without asking again. A run nobody started cannot send and cannot spend: the type has no such value. */
export type RunLimitsV1 =
  | { readonly startedBy: 'person'; readonly leavesDevice: false | { readonly recipient: string; readonly what: 'whole-photo-preview' | 'crop' }; readonly spendCeilingMicros: number }
  | { readonly startedBy: 'watch-folder' | 'schedule'; readonly leavesDevice: false; readonly spendCeilingMicros: 0 };

export function decodeRunLimits(value: unknown): RunLimitsV1 | null {
  const r = readExactDataRecord(value, { required: ['startedBy', 'leavesDevice', 'spendCeilingMicros'] });
  if (!r) return null;
  if (r.startedBy === 'watch-folder' || r.startedBy === 'schedule') {
    return r.leavesDevice === false && r.spendCeilingMicros === 0 ? { startedBy: r.startedBy, leavesDevice: false, spendCeilingMicros: 0 } : null;
  }
  if (r.startedBy !== 'person' || !isRecordCount(r.spendCeilingMicros, MAX_SPEND_CEILING_MICROS)) return null;
  if (r.leavesDevice === false) return { startedBy: 'person', leavesDevice: false, spendCeilingMicros: r.spendCeilingMicros };
  const to = readExactDataRecord(r.leavesDevice, { required: ['recipient', 'what'] });
  if (!to || !isRecordText(to.recipient, MAX_RECIPIENT_TEXT) || (to.what !== 'whole-photo-preview' && to.what !== 'crop')) return null;
  return { startedBy: 'person', leavesDevice: { recipient: to.recipient, what: to.what }, spendCeilingMicros: r.spendCeilingMicros };
}

export type LookRunPhase = 'waiting' | 'working' | 'stopped' | 'ended';

export type LookRunStateV1 =
  | { readonly phase: 'waiting'; readonly status: 'queued'; readonly limits: RunLimitsV1 }
  | { readonly phase: 'working'; readonly status: 'running'; readonly limits: RunLimitsV1 }
  | { readonly phase: 'stopped'; readonly status: 'paused' | 'interrupted'; readonly limits: RunLimitsV1 }
  | { readonly phase: 'ended'; readonly status: 'succeeded' | 'failed' | 'cancelled'; readonly limits: RunLimitsV1; readonly finishedHidden: boolean };

/** The jobs ledger owns the seven statuses and their moves; this restates one fact about them: nothing leaves `ended`. */
export const LOOK_RUN_PHASE_MOVES: Readonly<Record<LookRunPhase, readonly LookRunPhase[]>> = {
  waiting: ['working', 'stopped', 'ended'],
  working: ['waiting', 'stopped', 'ended'],
  stopped: ['waiting', 'working', 'ended'],
  ended: [],
};

/** Exhaustive, so a new job status fails the type check here. */
export function lookRunPhaseOf(status: AutomationJobStatus): LookRunPhase {
  switch (status) {
    case 'queued': return 'waiting';
    case 'running': return 'working';
    case 'paused': case 'interrupted': return 'stopped';
    case 'succeeded': case 'failed': case 'cancelled': return 'ended';
  }
}

/** The spot-check sample exists only in these phases. */
export function sampleIsDefined(phase: LookRunPhase): boolean {
  return phase === 'stopped' || phase === 'ended';
}

export type RunStartRefusal = 'limits-invalid' | 'unattended-not-turned-on' | 'unattended-targets-not-new' | 'targets-not-runnable';

/**
 * `facts.folderDigest` is the folder the run would work on and `facts.turnedOnFolderDigest` the folder whose tick
 * `unattendedTurnedOn` confirmed (null when none). A run nobody started needs both, and equal: a tick for one folder
 * never lets a run start on another.
 */
export function mayStartRun(
  request: { readonly limits: unknown; readonly targetStates: readonly PhotoLookStateName[] },
  facts: { readonly folderDigest: Sha256Hex | null; readonly turnedOnFolderDigest: Sha256Hex | null },
): { readonly ok: true; readonly limits: RunLimitsV1 } | { readonly ok: false; readonly refusal: RunStartRefusal } {
  const limits = decodeRunLimits(request.limits);
  if (!limits) return { ok: false, refusal: 'limits-invalid' };
  if (limits.startedBy !== 'person') {
    if (!isRecordHash(facts.folderDigest) || facts.turnedOnFolderDigest !== facts.folderDigest) return { ok: false, refusal: 'unattended-not-turned-on' };
    if (request.targetStates.some(state => state !== 'none')) return { ok: false, refusal: 'unattended-targets-not-new' };
  } else if (request.targetStates.some(state => state === 'queued' || state === 'fixed' || state === 'left-alone')) {
    return { ok: false, refusal: 'targets-not-runnable' };
  }
  return { ok: true, limits };
}
