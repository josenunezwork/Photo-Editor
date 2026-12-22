/**
 * Drives one group through Ask's set to the image engine (ADR 0305): the first photo alone, then,
 * only after the person releases them, the rest two at a time. It adds no sender: it calls the set's own
 * `startEngine` with the approved consent key and `onlyTileIds` for the current batch (leaving other queued photos
 * un-skipped instead of marked Skipped), so the set's one assignment, spending limit and per-call holds cover the
 * whole group.
 *
 * `approve` and `release` are the only ways in; effects only carry on a run the person approved. The approval and
 * the run live in this hook's state: unmounting or a new plan object drops them, and nothing is stored.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  approvalStillHolds,
  approveGroup,
  GROUP_RUN_START,
  groupRunReducer,
  nextSend,
  pickFirstMember,
  type GroupApprovalRefusal,
  type GroupEngineApproval,
  type GroupEngineBoardView,
  type GroupEngineCardView,
  type GroupEngineMemberView,
  type GroupEngineQuestionMemberView,
  type GroupRunEvent,
  type GroupRunState,
} from '@/lib/automation/project/groupEngine';
import type { AskProjectRepeatPlan } from '@/ui/automation/agentRun/creative/partner/askProjectRepeatFix';
import type { AskSetEngineCostSummary } from '@/ui/automation/agentRun/creative/partner/AskSetReviewSurface';
import type { AskSetTileView } from '@/ui/automation/agentRun/creative/partner/useAskSetController';
import { groupEngineFacts, groupEngineFactsAsShown, missingGroupEngineFact, mostMicros } from './groupEngineFacts';
import { NO_GROUP_ENGINE_SEND_SINK, type GroupEngineSendSink, type GroupEngineSetPort } from './groupEngineSetPort';

export interface GroupEngineRun {
  /** True while this set is a group run: the set's own "Run with Image Engine…" prompt must not be shown. */
  readonly governing: boolean;
  /** True from approval until done or stopped: the set's own skip toggles must not act. */
  readonly locked: boolean;
  /** Queued tile ids in this run that have not yet been sent and are waiting their turn (never person-skipped tiles). */
  readonly waitingTileIds: ReadonlySet<string>;
  /** Tile ids of a stopped run that were dispatched and stopped before a result came back or failed. */
  readonly stoppedTileIds: ReadonlySet<string>;
  /** Tile ids of a stopped run that were never dispatched to the image engine. */
  readonly notSentTileIds: ReadonlySet<string>;
  readonly card: GroupEngineCardView | null;
  readonly board: GroupEngineBoardView | null;
  /**
   * Call only from the card's button handler, with the photos the card drew; a press is ignored when the photos
   * would differ from those (the card then draws the new ones for the next press).
   */
  readonly approve: (drawn?: readonly string[]) => void;
  /** "Send the Other N". Call only from the card's button handler; refused until `firstShown` reported the picture. */
  readonly release: () => void;
  /** The card's picture of the first result loaded on screen. Call only from that image's load handler. */
  readonly firstShown: (url: string) => void;
  readonly stopHere: (cause: 'person' | 'not-right') => void;
  /**
   * The stopped card's "Send the Other N": back to the offer for the photos never sent, a new approval with the cost and
   * recipients shown again. It sends nothing; only the offer's own Approve can, through `approve`. Undefined unless the
   * run stopped with photos never sent and the set has nothing out or held, so the stopped run's `spent` row is
   * written before its approval is dropped.
   */
  readonly offerAgain: (() => void) | undefined;
  /** Leaves the photos queued and unsent; the card closes. Acts before approval and after the run ended. */
  readonly notNow: () => void;
  /** Opens the first member's result at 100%. */
  readonly openFirst: () => void;
}

export interface GroupEngineRunInput {
  /** Governing only when `plan?.needsConsent === true`. */
  readonly plan: AskProjectRepeatPlan | null;
  readonly set: GroupEngineSetPort;
  readonly engineCost: AskSetEngineCostSummary | null | undefined;
  /** The photo's head identity now; null leaves the photo out of the group. */
  readonly headKeyOf: (refId: string) => string | null;
  readonly sink?: GroupEngineSendSink;
  readonly now?: () => number;
}

type SpendSnapshot = NonNullable<GroupEngineSetPort['view']['engineSpend']>;

interface Box {
  readonly plan: AskProjectRepeatPlan | null;
  readonly run: GroupRunState;
  readonly refusal: GroupApprovalRefusal | null;
  readonly closed: boolean;
  /** The first result's picture the card reported loaded, for this run. */
  readonly shownUrl: string | null;
  /** Members the set actually dispatched to the image engine; only these get a `sent` row. */
  readonly dispatched: ReadonlySet<string>;
  /** The set's assignment spend when the person approved, so the group's own cost is told apart from earlier runs'. */
  readonly spendBase: SpendSnapshot | null;
  /** Set by `offerAgain`: the offer names only these photos (the ones a stopped run never sent); null is the whole plan. */
  readonly only: ReadonlySet<string> | null;
}

type BoxEvent =
  | { readonly type: 'reset'; readonly plan: AskProjectRepeatPlan | null }
  | { readonly type: 'offer-again'; readonly only: ReadonlySet<string> }
  | { readonly type: 'run'; readonly event: GroupRunEvent }
  | { readonly type: 'refused'; readonly refusal: GroupApprovalRefusal }
  | { readonly type: 'shown'; readonly url: string }
  | { readonly type: 'dispatched'; readonly refIds: readonly string[] }
  | { readonly type: 'spend-base'; readonly spend: SpendSnapshot | null }
  | { readonly type: 'close' };

function startBox(plan: AskProjectRepeatPlan | null, only: ReadonlySet<string> | null = null): Box {
  return { plan, run: GROUP_RUN_START, refusal: null, closed: false, shownUrl: null, dispatched: new Set(), spendBase: null, only };
}

function boxReducer(box: Box, event: BoxEvent): Box {
  switch (event.type) {
    case 'reset':
      return startBox(event.plan);
    case 'offer-again':
      // A fresh offer: the stopped run's approval is dropped with it, so nothing can be sent under it again.
      return box.run.phase === 'stopped' ? startBox(box.plan, event.only) : box;
    case 'run': {
      const run = groupRunReducer(box.run, event.event);
      return run === box.run ? box : { ...box, run, refusal: event.event.type === 'approved' ? null : box.refusal };
    }
    case 'refused':
      return box.run.phase === 'offered' ? { ...box, refusal: event.refusal } : box;
    case 'shown':
      return box.run.phase === 'first-shown' ? { ...box, shownUrl: event.url } : box;
    case 'dispatched':
      return { ...box, dispatched: new Set([...box.dispatched, ...event.refIds]) };
    case 'spend-base':
      return box.run.phase === 'offered' ? { ...box, spendBase: event.spend } : box;
    case 'close':
      return { ...box, closed: true };
  }
}

/**
 * Where a batch is. `arming`: the batch is waiting one render to verify every member is still queued and un-skipped.
 * `sending`: `startEngine` was called once for the batch; the next batch waits until that call returned, the set is
 * idle and every member of the batch has an outcome.
 */
type Step =
  | { readonly kind: 'idle' }
  | { readonly kind: 'checking' }
  | { readonly kind: 'arming'; readonly batch: readonly string[]; readonly tick: number }
  | { readonly kind: 'sending'; readonly batch: readonly string[]; ended: boolean };

const IDLE: Step = { kind: 'idle' };
const EMPTY_WAITING_TILE_IDS: ReadonlySet<string> = new Set();

/** A tile still waiting in the set's engine queue with no task open: what `startEngine` would send. */
function queued(tile: AskSetTileView): boolean {
  return tile.status === 'needs-engine' && !tile.engineTaskOpen;
}

function tileOf(tiles: readonly AskSetTileView[], projectId: string, refId: string): AskSetTileView | undefined {
  return tiles.find(tile => tile.projectId === projectId && tile.projectRefId === refId);
}

/** The photos the card names before approval: the plan's photos still queued, not skipped and with a known head. */
function offeredMembers(
  plan: AskProjectRepeatPlan,
  tiles: readonly AskSetTileView[],
  headKeyOf: (refId: string) => string | null,
  only: ReadonlySet<string> | null = null,
): readonly { readonly tile: AskSetTileView; readonly refId: string; readonly headKey: string }[] {
  const wanted = new Set(only === null ? plan.refIds : plan.refIds.filter(refId => only.has(refId)));
  const seen = new Set<string>();
  const members: { tile: AskSetTileView; refId: string; headKey: string }[] = [];
  for (const tile of tiles) {
    const refId = tile.projectRefId;
    if (refId === null || tile.projectId !== plan.projectId || !wanted.has(refId) || seen.has(refId)) continue;
    if (!queued(tile) || tile.skipped || tile.engineDraft) continue;
    const headKey = headKeyOf(refId);
    if (headKey === null) continue;
    seen.add(refId);
    members.push({ tile, refId, headKey });
  }
  return members;
}

/**
 * A member's outcome from its tile; null while it is out or waits on the person's answer to the engine. A draft
 * while the run is still out may be an in-between candidate, so it counts only once the run has ended (or the set
 * presented it as ready). Coming back says a result exists, not that its picture was shown: see `firstShown`.
 */
function outcomeOf(tile: AskSetTileView | undefined, runEnded: boolean): 'came-back' | 'failed' | null {
  if (tile && (tile.status === 'kept' || tile.status === 'ready')) return 'came-back';
  if (tile?.status === 'error') return 'failed';
  if (!runEnded) return null;
  // The engine asked the person something: only their answer moves this photo on.
  if (tile?.engineQuestion || tile?.engineWholePhotoQuestion) return null;
  return tile?.engineDraft ? 'came-back' : 'failed';
}

/**
 * Whether the set really dispatched this tile to the image engine: it opened a task for it, or the task has already
 * produced a draft or an engine failure. `startEngine` refuses silently (busy, key, provider, allowance), and a
 * refused tile shows none of these; an allowance refusal is an error with `engineRetry: false`.
 */
function dispatchedTile(tile: AskSetTileView | undefined): boolean {
  if (!tile) return false;
  return tile.engineTaskOpen === true || tile.engineDraft === true || tile.status === 'ready' || tile.status === 'kept'
    || (tile.status === 'error' && tile.engineRetry === true);
}

/** Everything the assignment may have cost: settled, unmatched receipts and calls whose cost is not confirmed yet. */
const spendTotal = (spend: SpendSnapshot): number => spend.settledMicros + (spend.unmatchedMicros ?? 0) + spend.unconfirmedMicros;

/** Settled spend shown on the set's spend line (`AskSetReviewSurface`): excludes unconfirmed holds shown under Reserved. */
const spendSettled = (spend: SpendSnapshot): number => spend.settledMicros + (spend.unmatchedMicros ?? 0);

/**
 * What this group cost for the persisted `spent` row: the set's assignment total, less what that same assignment had
 * already cost when the person approved (a set's later runs reuse its assignment). A new assignment started from
 * nothing, so all of it counts.
 */
function groupSpend(spend: SpendSnapshot | null | undefined, base: SpendSnapshot | null): number | null {
  if (!spend) return null;
  return Math.max(0, spendTotal(spend) - (base && base.assignmentId === spend.assignmentId ? spendTotal(base) : 0));
}

/** What the card shows as spent, using the same settled + unmatched basis as the set review's spend line. */
function groupSpentShown(spend: SpendSnapshot | null | undefined, base: SpendSnapshot | null): number | null {
  if (!spend) return null;
  return Math.max(0, spendSettled(spend) - (base && base.assignmentId === spend.assignmentId ? spendSettled(base) : 0));
}

function sentSoFar(run: GroupRunState): ReadonlySet<string> {
  return new Set([...run.outcomes.keys(), ...run.inFlight]);
}

/** The facts now, for the approved members: a member already sent keeps its approved head (keeping it moves the head). */
function factsNow(
  approval: GroupEngineApproval,
  run: GroupRunState,
  tiles: readonly AskSetTileView[],
  engineCost: AskSetEngineCostSummary | null | undefined,
  headKeyOf: (refId: string) => string | null,
) {
  const was = approval.facts;
  const sent = sentSoFar(run);
  const members: { refId: string; headKey: string }[] = [];
  for (const member of was.members) {
    if (sent.has(member.refId)) { members.push(member); continue; }
    const headKey = tileOf(tiles, was.projectId, member.refId) ? headKeyOf(member.refId) : null;
    if (headKey !== null) members.push({ refId: member.refId, headKey });
  }
  return groupEngineFactsAsShown({ plan: { projectId: was.projectId, jobId: was.jobId, words: was.words }, members, engineCost });
}

/**
 * A member's result still waiting for the person to open and keep it. Skipped photos count as not kept, and so
 * does an 'undone' engine draft: one whose result can no longer be kept again (any other undone draft is 'ready').
 */
function waitingToKeepTile(tile: AskSetTileView | undefined): tile is AskSetTileView {
  if (!tile || tile.skipped || tile.status === 'kept' || tile.status === 'error' || tile.status === 'undone') return false;
  return tile.status === 'ready' || tile.engineDraft === true;
}

/**
 * The result "Open the Next" opens: the first member's while it is still a result waiting for Keep, else the next
 * member in run order that is. Opening a kept, skipped or undone photo (or one the set no longer holds) would show
 * nothing to keep.
 */
function firstUnkeptResult(tiles: readonly AskSetTileView[], projectId: string, first: string, order: readonly string[]): AskSetTileView | undefined {
  for (const refId of [first, ...order.filter(other => other !== first)]) {
    const tile = tileOf(tiles, projectId, refId);
    if (waitingToKeepTile(tile) && tile.afterUrl) return tile;
  }
  return undefined;
}

function memberView(tiles: readonly AskSetTileView[], projectId: string, refId: string): GroupEngineMemberView {
  const tile = tileOf(tiles, projectId, refId);
  return { refId, tileId: tile?.id ?? '', name: tile?.name ?? refId, thumbUrl: tile?.beforeUrl ?? null };
}

export function useGroupEngineRun(input: GroupEngineRunInput): GroupEngineRun {
  const { plan, set, engineCost, headKeyOf } = input;
  const [stored, dispatch] = useReducer(boxReducer, plan, startBox);
  // A new plan object is a new press of the offer: it starts again from nothing.
  if (stored.plan !== plan) dispatch({ type: 'reset', plan });
  const box = stored.plan === plan ? stored : startBox(plan);
  const { run } = box;
  const governing = plan?.needsConsent === true;
  const [tick, setTick] = useState(0);

  const latest = useRef({ input, run, tick, shownUrl: box.shownUrl, only: box.only, dispatched: box.dispatched });
  useLayoutEffect(() => { latest.current = { input, run, tick, shownUrl: box.shownUrl, only: box.only, dispatched: box.dispatched }; });
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const step = useRef<Step>(IDLE);
  const busy = useRef(false);
  // The approval a run's end was already reported for, so `set.stop` happens once per run.
  const ended = useRef<GroupEngineApproval | null>(null);
  // The amount the last `spent` row said for an approval; a later, higher amount writes a corrected row.
  const spentWritten = useRef<{ readonly approval: GroupEngineApproval; readonly micros: number } | null>(null);
  useEffect(() => { step.current = IDLE; }, [plan]);

  const stillOffered = useCallback((asked: AskProjectRepeatPlan) =>
    mounted.current && latest.current.input.plan === asked && latest.current.run.phase === 'offered', []);

  const approve = useCallback((drawn?: readonly string[]) => {
    const { input: now, run: current, only } = latest.current;
    const asked = now.plan;
    if (asked?.needsConsent !== true || current.phase !== 'offered' || busy.current) return;
    const members = offeredMembers(asked, now.set.view.tiles, now.headKeyOf, only);
    if (drawn && (drawn.length !== members.length || members.some((member, index) => member.refId !== drawn[index]))) return;
    const facts = groupEngineFacts({ plan: asked, members, engineCost: now.engineCost });
    if (!facts) {
      dispatch({ type: 'refused', refusal: missingGroupEngineFact(now.engineCost) ?? 'no-members' });
      return;
    }
    busy.current = true;
    void (async () => {
      try {
        const approved = await approveGroup(facts, (now.now ?? Date.now)());
        if (!stillOffered(asked)) return;
        if (!approved.ok) { dispatch({ type: 'refused', refusal: approved.refusal }); return; }
        const first = await pickFirstMember(facts.jobId, facts.members.map(member => member.refId));
        if (first === null || !stillOffered(asked)) return;
        // The send itself is the effect below: it checks the batch and calls startEngine with `onlyTileIds`.
        dispatch({ type: 'spend-base', spend: latest.current.input.set.view.engineSpend ?? null });
        dispatch({ type: 'run', event: { type: 'approved', approval: approved.approval, first } });
      } finally {
        busy.current = false;
      }
    })();
  }, [stillOffered]);

  const firstShown = useCallback((url: string) => {
    const { input: now, run: current } = latest.current;
    if (current.phase !== 'first-shown' || !current.first || !current.approval || !url) return;
    if (tileOf(now.set.view.tiles, current.approval.facts.projectId, current.first)?.afterUrl === url) dispatch({ type: 'shown', url });
  }, []);

  const release = useCallback(() => {
    const { input: now, run: current, shownUrl } = latest.current;
    const approval = current.approval;
    if (current.phase !== 'first-shown' || !approval || !current.first || busy.current) return;
    // The rest go only after the person saw the first: its picture as it is now, reported loaded by the card.
    const firstUrl = tileOf(now.set.view.tiles, approval.facts.projectId, current.first)?.afterUrl ?? null;
    if (firstUrl === null || shownUrl !== firstUrl) return;
    busy.current = true;
    void (async () => {
      try {
        const holds = await approvalStillHolds(approval, factsNow(approval, current, now.set.view.tiles, now.engineCost, now.headKeyOf),
          sentSoFar(current));
        if (!mounted.current || latest.current.run.approval !== approval || latest.current.run.phase !== 'first-shown'
          || latest.current.shownUrl !== firstUrl) return;
        dispatch({ type: 'run', event: holds.ok ? { type: 'release' } : { type: 'stop', cause: 'approval-void', why: holds.why } });
      } finally {
        busy.current = false;
      }
    })();
  }, []);

  const stopHere = useCallback((cause: 'person' | 'not-right') => {
    dispatch({ type: 'run', event: { type: 'stop', cause } });
  }, []);

  const offerAgain = useCallback(() => {
    const { input: now, run: current, dispatched: sent } = latest.current;
    const approval = current.approval;
    const asked = now.plan;
    if (asked?.needsConsent !== true || current.phase !== 'stopped' || !approval || busy.current) return;
    if (now.set.view.engineRunning === true || (now.set.view.engineSpend?.heldMicros ?? 0) > 0) return;
    // The photos the card counts as not sent: never dispatched by the set. A photo stopped while with the image engine,
    // or one that came back, is not offered again; `offeredMembers` also drops any no longer queued as it was.
    const projectId = approval.facts.projectId;
    const unsent = new Set(current.order.filter(refId => !sent.has(refId) && !dispatchedTile(tileOf(now.set.view.tiles, projectId, refId))));
    if (offeredMembers(asked, now.set.view.tiles, now.headKeyOf, unsent).length === 0) return;
    dispatch({ type: 'offer-again', only: unsent });
  }, []);

  const notNow = useCallback(() => {
    const phase = latest.current.run.phase;
    if (phase === 'offered' || phase === 'done' || phase === 'stopped') dispatch({ type: 'close' });
  }, []);

  const openFirst = useCallback(() => {
    const { input: now, run: current } = latest.current;
    if (!current.first || !current.approval) return;
    const tile = firstUnkeptResult(now.set.view.tiles, current.approval.facts.projectId, current.first, current.order)
      ?? tileOf(now.set.view.tiles, current.approval.facts.projectId, current.first);
    if (tile) void now.set.inspectTile100(tile.id);
  }, []);

  const tiles = set.view.tiles;
  const engineRunning = set.view.engineRunning === true;

  // The record's `sent` rows: written when the set is seen to have dispatched a member, also after a stop, and never
  // for a member `startEngine` refused.
  const { dispatched, spendBase } = box;
  useEffect(() => {
    const approval = run.approval;
    if (!approval || !mounted.current) return;
    const projectId = approval.facts.projectId;
    const fresh = run.order.filter(refId => (run.inFlight.includes(refId) || run.outcomes.has(refId))
      && !dispatched.has(refId) && dispatchedTile(tileOf(tiles, projectId, refId)));
    if (fresh.length === 0) return;
    dispatch({ type: 'dispatched', refIds: fresh });
    const sink = latest.current.input.sink ?? NO_GROUP_ENGINE_SEND_SINK;
    for (const refId of fresh) {
      try {
        sink.sent({ projectId, refId, jobId: approval.facts.jobId, approvalDigest: approval.digest,
          sentTo: approval.facts.recipients, whole: approval.facts.wholePhotos, first: refId === run.first });
      } catch { /* the record never blocks a send */ }
    }
  }, [run, tiles, dispatched]);

  // The send loop. It acts only on an approved run and sends only what the run's `nextSend` allows.
  useEffect(() => {
    const now = latest.current.input;
    const approval = run.approval;
    if (!approval || !mounted.current || run.phase === 'offered') return;
    const projectId = approval.facts.projectId;
    const current = step.current;
    const runEnded = current.kind === 'sending' && current.ended && !engineRunning;
    if (run.phase === 'done' || run.phase === 'stopped') return;
    const wasDispatched = (refId: string) => dispatched.has(refId) || dispatchedTile(tileOf(tiles, projectId, refId));
    // The set's run ended without dispatching a member: `startEngine` refused. Nothing of it left the device.
    if (runEnded && run.inFlight.some(refId => !wasDispatched(refId))) {
      step.current = IDLE;
      dispatch({ type: 'run', event: { type: 'stop', cause: 'refused' } });
      return;
    }
    let reported = false;
    for (const refId of run.inFlight) {
      // A member the set has not dispatched has no outcome yet, whatever its tile says (an allowance refusal is an error).
      if (!wasDispatched(refId)) continue;
      const outcome = outcomeOf(tileOf(tiles, projectId, refId), runEnded);
      if (outcome) {
        dispatch({ type: 'run', event: { type: outcome, refId } });
        reported = true;
      }
    }
    if (reported) return;
    if (current.kind === 'sending') {
      if (!runEnded || !current.batch.every(refId => run.outcomes.has(refId))) return;
      step.current = IDLE;
    }
    const batch = nextSend(run);
    if (batch.length === 0 || engineRunning || step.current.kind === 'checking') return;

    const stop = (why: 'members-changed') => {
      step.current = IDLE;
      dispatch({ type: 'run', event: { type: 'stop', cause: 'approval-void', why } });
    };
    const arm = () => {
      // Other queued photos (and later arrivals) stay un-skipped; `startEngine` receives only this batch's tile ids.
      const armedAt = latest.current.tick + 1;
      step.current = { kind: 'arming', batch, tick: armedAt };
      setTick(armedAt);
    };

    if (step.current.kind === 'idle') {
      if (run.phase !== 'rest-sending') { arm(); return; }
      // Before every batch of the rest, the approval must still hold for what the person would see now.
      step.current = { kind: 'checking' };
      const facts = factsNow(approval, run, tiles, now.engineCost, now.headKeyOf);
      void approvalStillHolds(approval, facts, sentSoFar(run)).then(holds => {
        if (!mounted.current || step.current.kind !== 'checking' || latest.current.run !== run) {
          if (step.current.kind === 'checking') { step.current = IDLE; setTick(value => value + 1); }
          return;
        }
        if (!holds.ok) {
          step.current = IDLE;
          dispatch({ type: 'run', event: { type: 'stop', cause: 'approval-void', why: holds.why } });
          return;
        }
        arm();
      });
      return;
    }

    if (step.current.kind !== 'arming' || tick < step.current.tick) return;
    const armed = step.current.batch;
    if (armed.length !== batch.length || armed.some((refId, index) => batch[index] !== refId)) { stop('members-changed'); return; }
    // Every member of this batch is still queued and un-skipped, one tile per member, or nothing is sent.
    const batchSet = new Set(batch);
    const waiting = tiles.filter(tile => queued(tile) && !tile.skipped
      && tile.projectId === projectId && tile.projectRefId !== null && batchSet.has(tile.projectRefId));
    const exact = waiting.length === batch.length
      && batch.every(refId => waiting.filter(tile => tile.projectRefId === refId).length === 1);
    if (!exact) { stop('members-changed'); return; }
    const sending: Step = { kind: 'sending', batch, ended: false };
    step.current = sending;
    dispatch({ type: 'run', event: { type: 'sent', refIds: batch } });
    const finish = () => {
      sending.ended = true;
      if (mounted.current) setTick(value => value + 1);
    };
    // Only the checked batch's tiles go, even if another tile joined the queue since this render.
    now.set.startEngine(approval.facts.consentKey, new Set(waiting.map(tile => tile.id))).then(finish, finish);
  }, [run, tiles, engineRunning, tick, dispatched]);

  // The end of a run: the set stops what is still out (unless it finished).
  useEffect(() => {
    const approval = run.approval;
    if (!approval || (run.phase !== 'done' && run.phase !== 'stopped') || ended.current === approval) return;
    ended.current = approval;
    step.current = IDLE;
    if (run.phase === 'stopped') latest.current.input.set.stop();
  }, [run]);

  // The `spent` row: written once the set has nothing live and nothing held, so calls still out after a Stop are in
  // it, and written again whenever a late settlement raises the amount; the board reads the newest row, so it is
  // never lower than what the group cost.
  const engineSpend = set.view.engineSpend;
  useEffect(() => {
    const approval = run.approval;
    if (!approval || (run.phase !== 'done' && run.phase !== 'stopped') || engineRunning || !engineSpend || engineSpend.heldMicros > 0) return;
    const micros = groupSpend(engineSpend, spendBase);
    const written = spentWritten.current?.approval === approval ? spentWritten.current.micros : null;
    if (micros === null || (written !== null && micros <= written)) return;
    spentWritten.current = { approval, micros };
    try {
      (latest.current.input.sink ?? NO_GROUP_ENGINE_SEND_SINK).spent({
        projectId: approval.facts.projectId, jobId: approval.facts.jobId, approvalDigest: approval.digest,
        settledMicros: micros, limitMicros: approval.facts.limitMicros,
        photos: dispatched.size, ended: run.phase === 'done' ? 'done' : 'stopped',
      });
    } catch { /* the record never blocks the run */ }
  }, [run, engineRunning, engineSpend, dispatched, spendBase]);

  const approval = run.approval;
  const cardProject = approval?.facts.projectId ?? plan?.projectId ?? '';
  const members: readonly GroupEngineMemberView[] = !governing || !plan ? []
    : approval ? approval.facts.members.map(member => memberView(tiles, cardProject, member.refId))
      : offeredMembers(plan, tiles, headKeyOf, box.only).map(member => memberView(tiles, cardProject, member.refId));
  const outcomes = [...run.outcomes.values()];
  const isDispatched = (refId: string) => dispatched.has(refId)
    || ((run.inFlight.includes(refId) || run.outcomes.has(refId)) && dispatchedTile(tileOf(tiles, cardProject, refId)));
  // Results or errors that arrive after a stop are not run outcomes, but the person still sees them;
  // partitioning run.order across cameBack, failed, stoppedWithEngine and notSent accounts for every photo once.
  const stoppedPartition = useMemo(() => {
    const isDispatchedNow = (refId: string) => dispatched.has(refId)
      || ((run.inFlight.includes(refId) || run.outcomes.has(refId)) && dispatchedTile(tileOf(tiles, cardProject, refId)));
    const lateBackIds = new Set(run.phase === 'stopped'
      ? run.inFlight.filter(refId => isDispatchedNow(refId) && outcomeOf(tileOf(tiles, cardProject, refId), !engineRunning) === 'came-back')
      : []);
    const lateFailedIds = new Set(run.phase === 'stopped'
      ? run.inFlight.filter(refId => isDispatchedNow(refId) && !lateBackIds.has(refId) && tileOf(tiles, cardProject, refId)?.status === 'error')
      : []);
    const stoppedTileIds = new Set<string>();
    const notSentTileIds = new Set<string>();
    let stoppedWithEngine = 0;
    let notSentCount = 0;
    if (approval && run.phase === 'stopped') {
      for (const refId of run.order) {
        const tile = tileOf(tiles, cardProject, refId);
        if (!isDispatchedNow(refId)) {
          notSentCount += 1;
          if (tile) notSentTileIds.add(tile.id);
        } else if (!run.outcomes.has(refId) && !lateBackIds.has(refId) && !lateFailedIds.has(refId)) {
          stoppedWithEngine += 1;
          if (tile) stoppedTileIds.add(tile.id);
        }
      }
    }
    return {
      lateBackIds,
      lateFailedIds,
      stoppedWithEngine,
      notSentCount,
      stoppedTileIds: stoppedTileIds.size > 0 ? stoppedTileIds : EMPTY_WAITING_TILE_IDS,
      notSentTileIds: notSentTileIds.size > 0 ? notSentTileIds : EMPTY_WAITING_TILE_IDS,
    };
  }, [approval, run, tiles, cardProject, dispatched, engineRunning]);
  const cameBack = outcomes.filter(outcome => outcome === 'came-back').length + stoppedPartition.lateBackIds.size;
  const failed = outcomes.filter(outcome => outcome === 'failed').length + stoppedPartition.lateFailedIds.size;
  const stoppedWithEngine = stoppedPartition.stoppedWithEngine;
  let kept = 0;
  let leftToKeep = 0;
  if (approval) {
    for (const refId of run.order) {
      const tile = tileOf(tiles, cardProject, refId);
      if (tile?.status === 'kept') kept += 1;
      else if (waitingToKeepTile(tile)) leftToKeep += 1;
    }
  }
  const notKept = approval
    ? run.phase === 'done'
      ? Math.max(0, run.order.length - kept - leftToKeep)
      : Math.max(0, cameBack - kept - leftToKeep)
    : 0;
  const firstTile = run.first ? tileOf(tiles, cardProject, run.first) : undefined;
  const needsAnswer: readonly GroupEngineQuestionMemberView[] =
    approval && (run.phase === 'first-sending' || run.phase === 'rest-sending')
      ? run.inFlight.flatMap(refId => {
          const tile = tileOf(tiles, cardProject, refId);
          if (!tile || tile.skipped || tile.status === 'kept' || tile.status === 'error') return [];
          if (!tile.engineQuestion && !tile.engineWholePhotoQuestion) return [];
          return [{ refId, tileId: tile.id, ordinal: tile.ordinal, name: tile.name }];
        }).sort((a, b) => a.ordinal - b.ordinal)
      : [];
  const spend = set.view.engineSpend;
  const limit = approval ? approval.facts.limitMicros : engineCost?.spendingLimitMicros ?? null;
  const card: GroupEngineCardView | null = !governing || !plan || box.closed ? null : {
    phase: run.phase,
    words: plan.words,
    members,
    recipients: approval ? approval.facts.recipients : engineCost?.recipients?.trim() ? engineCost.recipients : null,
    sharePreviews: approval ? approval.facts.sharePreviews : engineCost?.sharePreviews === true,
    wholePhotos: approval ? approval.facts.wholePhotos : engineCost?.imageServiceEnabled === true,
    mostMicros: mostMicros(limit, spend),
    limitMicros: limit,
    refusal: approval ? null : box.refusal ?? (members.length === 0 ? 'no-members' : missingGroupEngineFact(engineCost)),
    first: run.first ? { ...memberView(tiles, cardProject, run.first), resultUrl: firstTile?.afterUrl ?? null,
      shown: Boolean(firstTile?.afterUrl) && box.shownUrl === firstTile?.afterUrl } : null,
    cameBack,
    kept,
    leftToKeep,
    notKept,
    failed,
    stoppedWithEngine,
    // Not dispatched by the set, whether never sent or refused: what the person still has unsent.
    notSent: approval ? (run.phase === 'stopped' ? stoppedPartition.notSentCount : run.order.filter(refId => !isDispatched(refId)).length) : members.length,
    spentMicros: groupSpentShown(spend, spendBase),
    stop: run.stop,
    needsAnswer,
  };
  // One object per change of what the line says, so publishing it does not churn the page on every Ask render.
  const boardProject = governing && plan ? plan.projectId : null;
  const boardJob = governing && plan ? plan.jobId : null;
  const count = members.length;
  const sent = dispatched.size;
  // Close Review discards the set's tiles (unkept results with them) but not this run: with none of its photos left
  // in the set, the project page's line would point at results that are gone, so it is not published.
  const inSet = !approval || run.order.some(refId => tileOf(tiles, cardProject, refId) !== undefined);
  const board = useMemo<GroupEngineBoardView | null>(() => boardProject === null || boardJob === null || count === 0 || !inSet ? null
    : { projectId: boardProject, jobId: boardJob, phase: run.phase, count, sent, cameBack, kept, leftToKeep, notKept },
  [boardProject, boardJob, run.phase, count, sent, cameBack, kept, leftToKeep, notKept, inSet]);
  const locked = governing && (run.phase === 'first-sending' || run.phase === 'first-shown' || run.phase === 'rest-sending');
  const waitingTileIds = useMemo<ReadonlySet<string>>(() => {
    if (!locked || !approval) return EMPTY_WAITING_TILE_IDS;
    const projectId = approval.facts.projectId;
    const sent = sentSoFar(run);
    const ids = new Set<string>();
    for (const refId of run.order) {
      if (sent.has(refId)) continue;
      const tile = tileOf(tiles, projectId, refId);
      if (tile && queued(tile) && !tile.skipped) ids.add(tile.id);
    }
    return ids.size > 0 ? ids : EMPTY_WAITING_TILE_IDS;
  }, [locked, approval, run, tiles]);
  return {
    governing,
    locked,
    waitingTileIds,
    stoppedTileIds: stoppedPartition.stoppedTileIds,
    notSentTileIds: stoppedPartition.notSentTileIds,
    card,
    board,
    approve,
    release,
    firstShown,
    stopHere,
    offerAgain: run.phase === 'stopped' && stoppedPartition.notSentCount > 0 && !engineRunning && (engineSpend?.heldMicros ?? 0) === 0
      ? offerAgain : undefined,
    notNow,
    openFirst,
  };
}
