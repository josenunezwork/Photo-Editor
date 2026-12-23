/**
 * Pure answers from project record rows about a person's repeated choices: which overrides to offer as remembered
 * choices, which Use Originals / Leave Out choices to ask again, which current results carry a remembered choice,
 * and how many remembered results the person later changed. Reads no storage, clock or network.
 */
import { choicePhotoKey, standingPersonChoices, type StandingChoice } from '@/lib/automation/project/decide/standingChoices';
import { normalizeHoldReason, type ContextHoldReason } from '@/lib/automation/project/context/contextTypes';
import { buildProjectContext, type ProjectContextEvent } from '@/lib/automation/project/context/projectContext';
import {
  DENIED_ADJUSTMENT_REASONS, MIN_PHOTOS_TO_RELAX, MIN_RUNS_TO_RELAX, inferProjectAdjustments,
} from '@/lib/automation/project/context/projectInference';
import type { RecordEventV1 } from './recordEvents';
import type { RunBindingV1, RunBoundFixV1 } from './recordStores';
import { MAX_FIX_SOURCE_EVENTS, rememberedFixRefusal, type RememberedFixV1 } from './rememberedFix';

export type RememberedOverride = 'keep-size' | 'smaller-result';

export interface RememberOfferV1 {
  readonly lookMethodId: string;
  readonly reason: ContextHoldReason;
  readonly override: RememberedOverride;
  /** The person's own choices of this override for this reason. */
  readonly photos: number;
  /** Runs those choices were made in. */
  readonly runs: number;
  /** `seq` of the contributing 'choice-made' events, ascending, the newest MAX_FIX_SOURCE_EVENTS. */
  readonly fromEventSeqs: readonly number[];
}

export interface AskAgainV1 {
  readonly lookMethodId: string;
  readonly reason: ContextHoldReason;
  readonly outcome: 'original' | 'omit';
  readonly photos: number;
  readonly runs: number;
}

export interface RememberedTouchV1 {
  readonly fixId: string;
  readonly jobId: string;
  readonly ordinal: number;
  readonly refId: string;
  readonly reason: ContextHoldReason;
  readonly override: RememberedOverride;
  /** `seq` of the 'choice-made' event written when it was applied. */
  readonly seq: number;
  readonly now: 'draft' | 'kept';
}

export interface LedgerInput {
  readonly lookMethodId: string;
  /** Every 'choice-made' event of the project (other types are ignored). */
  readonly events: readonly RecordEventV1[];
  /** Run id to the look it ran. A run missing here counts for nothing. */
  readonly lookOfJob: ReadonlyMap<string, string>;
  readonly fixes: readonly RememberedFixV1[];
  readonly now: number;
}

const ASK_AGAIN_OUTCOMES = ['original', 'omit'] as const;

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function isRememberedOverride(value: unknown): value is RememberedOverride {
  return value === 'keep-size' || value === 'smaller-result';
}

/** The person's standing choices across runs of `lookMethodId`: one that was taken back teaches nothing. */
function personChoicesForLook(
  events: readonly RecordEventV1[],
  lookOfJob: ReadonlyMap<string, string>,
  lookMethodId: string,
): StandingChoice[] {
  return [...standingPersonChoices(events).values()].filter(choice => lookOfJob.get(choice.jobId) === lookMethodId);
}

function toContextEvents(choices: readonly StandingChoice[]): ProjectContextEvent[] {
  return choices.map(choice => ({
    jobId: choice.jobId,
    ordinal: choice.ordinal,
    reason: choice.reason,
    outcome: choice.outcome,
    at: choice.at,
  }));
}

function boundFixForChoice(
  event: StandingChoice,
  bindings: ReadonlyMap<string, RunBindingV1>,
): { readonly fix: RunBoundFixV1; readonly override: RememberedOverride } | null {
  if (!isRememberedOverride(event.outcome)) return null;
  const binding = bindings.get(event.jobId);
  if (!binding) return null;
  const fix = binding.fixes.find(
    entry => entry.scope.kind === 'hold-reason'
      && entry.scope.reason === event.reason
      && entry.action.kind === 'override'
      && entry.action.override === event.outcome,
  );
  return fix ? { fix, override: event.outcome } : null;
}

/**
 * Remembered-choice offers supported by the person's own choices for `input.lookMethodId`.
 * Delegates the bar to `inferProjectAdjustments` and drops any reason that is refused, already active, or not
 * supported by fresh choices strictly after a forgotten fix's `stateAt`.
 */
export function rememberOffers(input: LedgerInput): readonly RememberOfferV1[] {
  const activeReasons = new Set<ContextHoldReason>();
  const forgottenAfter = new Map<ContextHoldReason, number>();
  for (const fix of input.fixes) {
    if (fix.scope.kind !== 'hold-reason' || fix.scope.lookMethodId !== input.lookMethodId) continue;
    if (fix.state === 'active') activeReasons.add(fix.scope.reason);
    else if (fix.state === 'forgotten') {
      const held = forgottenAfter.get(fix.scope.reason);
      if (held === undefined || fix.stateAt > held) forgottenAfter.set(fix.scope.reason, fix.stateAt);
    }
  }

  // After Forget, only events strictly after the latest `stateAt` count for that scope.
  const eligible = personChoicesForLook(input.events, input.lookOfJob, input.lookMethodId).filter(choice => {
    const cutoff = forgottenAfter.get(normalizeHoldReason(choice.reason));
    return cutoff === undefined || choice.at > cutoff;
  });

  const adjustments = inferProjectAdjustments(buildProjectContext(toContextEvents(eligible), input.now));
  const offers: RememberOfferV1[] = [];
  for (const adjustment of adjustments) {
    if (adjustment.kind !== 'relax' || !isRememberedOverride(adjustment.override)) continue;
    if (activeReasons.has(adjustment.reason)) continue;
    if (rememberedFixRefusal(
      { kind: 'hold-reason', lookMethodId: input.lookMethodId, reason: adjustment.reason },
      { kind: 'override', override: adjustment.override },
    ) !== null) continue;

    const seqSet = new Set<number>();
    for (const choice of eligible) {
      if (choice.at <= input.now && normalizeHoldReason(choice.reason) === adjustment.reason
        && choice.outcome === adjustment.override && Number.isSafeInteger(choice.seq) && choice.seq >= 1) {
        seqSet.add(choice.seq);
      }
    }
    const fromEventSeqs = [...seqSet].sort((a, b) => a - b).slice(-MAX_FIX_SOURCE_EVENTS);

    offers.push({
      lookMethodId: input.lookMethodId,
      reason: adjustment.reason,
      override: adjustment.override,
      photos: adjustment.why.evidence.photos,
      runs: adjustment.why.evidence.runs,
      fromEventSeqs,
    });
  }
  return offers;
}

/**
 * Use Originals / Leave Out choices the person repeated enough to ask again on a new run.
 * Uses the imported thresholds and never-adjust table from `projectInference` and tallies from `buildProjectContext`.
 */
export function askAgainLines(input: LedgerInput): readonly AskAgainV1[] {
  const choices = personChoicesForLook(input.events, input.lookOfJob, input.lookMethodId);
  const context = buildProjectContext(toContextEvents(choices), input.now);
  const lines: AskAgainV1[] = [];
  for (const entry of context.reasons) {
    if (DENIED_ADJUSTMENT_REASONS.has(entry.reason) || entry.runs < MIN_RUNS_TO_RELAX) continue;
    const total = Object.values(entry.outcomes).reduce((sum, count) => sum + (count ?? 0), 0);
    for (const outcome of ASK_AGAIN_OUTCOMES) {
      const photos = entry.outcomes[outcome] ?? 0;
      if (photos < MIN_PHOTOS_TO_RELAX || entry.newest !== outcome || photos <= total - photos) continue;
      lines.push({
        lookMethodId: input.lookMethodId,
        reason: entry.reason,
        outcome,
        photos,
        runs: entry.runs,
      });
    }
  }
  return lines;
}

/**
 * Current draft or kept results that still carry a remembered choice: matched to the run's bound fix, carrying its
 * override now, and not superseded by a later person choice on the same `(jobId, ordinal)`.
 */
export function rememberedTouches(input: {
  readonly events: readonly RecordEventV1[];
  readonly bindings: ReadonlyMap<string, RunBindingV1>;
  /** What the run item holds now. `override` is the stored result's review override, null when it has none. */
  readonly resultOf: (jobId: string, ordinal: number) => { readonly state: 'draft' | 'kept' | 'none'; readonly override: RememberedOverride | null };
}): readonly RememberedTouchV1[] {
  const personChoices = standingPersonChoices(input.events);

  interface Candidate {
    readonly fixId: string;
    readonly jobId: string;
    readonly ordinal: number;
    readonly refId: string;
    readonly reason: ContextHoldReason;
    readonly override: RememberedOverride;
    readonly seq: number;
  }
  const latestRemembered = new Map<string, Candidate>();
  for (const event of input.events) {
    if (event.type !== 'choice-made' || event.actor !== 'remembered' || event.jobId === null || event.refId === null) continue;
    const matched = boundFixForChoice(event as StandingChoice, input.bindings);
    if (!matched) continue;
    const key = choicePhotoKey(event.jobId, event.ordinal);
    if ((personChoices.get(key)?.seq ?? 0) > event.seq) continue;
    const held = latestRemembered.get(key);
    if (!held || event.seq > held.seq) {
      latestRemembered.set(key, {
        fixId: matched.fix.id,
        jobId: event.jobId,
        ordinal: event.ordinal,
        refId: event.refId,
        reason: event.reason,
        override: matched.override,
        seq: event.seq,
      });
    }
  }

  const touches: RememberedTouchV1[] = [];
  for (const candidate of latestRemembered.values()) {
    const current = input.resultOf(candidate.jobId, candidate.ordinal);
    if ((current.state !== 'draft' && current.state !== 'kept') || current.override !== candidate.override) continue;
    touches.push({ ...candidate, now: current.state });
  }
  return touches.sort((a, b) => cmp(a.jobId, b.jobId) || a.ordinal - b.ordinal);
}

/**
 * Per remembered fix id, how many results it was applied to that the person later changed (a later person
 * `'choice-made'` on the same `(jobId, ordinal)` or a later `'result-undone'` with `cause === 'undo'`).
 * `'forget-put-back'` undos are never counted.
 */
export function secondThoughts(input: {
  readonly events: readonly RecordEventV1[];
  readonly bindings: ReadonlyMap<string, RunBindingV1>;
}): ReadonlyMap<string, number> {
  const personChoices = standingPersonChoices(input.events);
  const latestUndoSeq = new Map<string, number>();
  const applied = new Map<string, { readonly fixId: string; readonly jobId: string; readonly ordinal: number; readonly seq: number }>();

  for (const event of input.events) {
    if (event.type === 'choice-made' && event.jobId !== null) {
      if (event.actor !== 'remembered') continue;
      const matched = boundFixForChoice(event as StandingChoice, input.bindings);
      if (!matched) continue;
      const key = `${matched.fix.id}\u0000${choicePhotoKey(event.jobId, event.ordinal)}`;
      const held = applied.get(key);
      if (!held || event.seq > held.seq) {
        applied.set(key, { fixId: matched.fix.id, jobId: event.jobId, ordinal: event.ordinal, seq: event.seq });
      }
    } else if (event.type === 'result-undone' && event.actor === 'person' && event.cause === 'undo') {
      const held = latestUndoSeq.get(event.resultId);
      if (held === undefined || event.seq > held) latestUndoSeq.set(event.resultId, event.seq);
    }
  }

  const counts = new Map<string, number>();
  for (const item of applied.values()) {
    const personSeq = personChoices.get(choicePhotoKey(item.jobId, item.ordinal))?.seq ?? 0;
    const undoSeq = latestUndoSeq.get(`method:${item.jobId}:${item.ordinal}`);
    if (personSeq > item.seq || (undoSeq !== undefined && undoSeq > item.seq)) {
      counts.set(item.fixId, (counts.get(item.fixId) ?? 0) + 1);
    }
  }
  return counts;
}
