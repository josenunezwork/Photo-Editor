/**
 * Drives one group through Ask's set to the image engine (ADR 0305): the first photo alone, then,
 * only after the person says yes again, the rest two at a time. It adds no sender: it calls the set's own
 * `startEngine` with the approved consent key and words and `onlyTileIds` for the current batch (leaving other queued
 * photos un-skipped instead of marked Skipped), so the set's one assignment, spending limit and per-call holds cover
 * the whole group.
 *
 * `approve`, `correct` and `release` are the only ways in, and each makes a yes of its own out of what the card shows;
 * effects only carry on a run the person approved, and send the words of the yes that run holds. The approvals and the
 * run live in this hook's state: unmounting or a new plan object drops them, and nothing is stored.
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
  type GroupEngineCorrectionView,
  type GroupEngineMemberView,
  type GroupEngineQuestionMemberView,
  type GroupRunEvent,
  type GroupRunState,
} from '@/lib/automation/project/groupEngine';
import type { AskProjectRepeatPlan } from '@/ui/automation/agentRun/creative/partner/askProjectRepeatFix';
import { ASK_SET_ENGINE_WORDS_LIMIT, askSetCorrectedWords } from '@/ui/automation/agentRun/creative/partner/askSetReviewCopy';
import type { AskSetEngineCostSummary } from '@/ui/automation/agentRun/creative/partner/AskSetReviewSurface';
import type { AskSetCorrectionOutcome, AskSetPressEnd } from '@/ui/automation/agentRun/creative/partner/askSetTypes';
import type { AskSetTileView } from '@/ui/automation/agentRun/creative/partner/useAskSetController';
import { correctionOffer, groupEngineFacts, groupEngineFactsAsShown, leftForOnePhoto, missingGroupEngineFact, mostMicros, nothingLeftFor, spendInForce } from './groupEngineFacts';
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
  /** Which photo goes first; only while the offer is open. */
  readonly chooseFirst: (refId: string) => void;
  /** The person's edit of the words the next yes sends. It approves nothing. */
  readonly editWords: (words: string) => void;
  /** What the person types is wrong with the first result. It sends nothing. */
  readonly sayWrong: (wrong: string) => void;
  /**
   * Sends the first photo, and only it, with the words the card shows and what `sayWrong` holds. Call only from the
   * card's button handler, with the send that button named: 'open' is one more round of its own task, 'closed' the
   * photo again from the start. A press is ignored when the other one would be needed by now.
   */
  readonly correct: (send: GroupEngineCorrectionView['send']) => void;
  /**
   * "Send the Other N", with the words the card shows. Call only from the card's button handler; refused until
   * `firstShown` reported the picture, and while a typed correction is not sent.
   */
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
  /** The words the next yes sends: the plan's, then the person's edits and each correction that gave a new result. */
  readonly words: string;
  /** What the person typed is wrong with the first result and has not sent. */
  readonly wrong: string;
  readonly corrected: GroupEngineCorrectionView['last'];
  /** The photo the person chose to go first; null leaves the fixed pick. */
  readonly chosen: string | null;
  /**
   * The last yes that named the whole group. The run may hold a correction's, which names the first photo alone, so
   * the photos, receiver, limit and connection every later yes must still match are read from this one.
   */
  readonly group: GroupEngineApproval | null;
  /** The first result's picture the card reported loaded, for this run. The set drops a draft's picture as soon as the draft changes, so an old one never stands for a new draft. */
  readonly shownUrl: string | null;
  /**
   * Members the set actually dispatched to the image engine; only these get a `sent` row. The first photo leaves it
   * when it is sent again from the start, so that send is told apart from one the set refused.
   */
  readonly dispatched: ReadonlySet<string>;
  /** Members that left this device at least once in this run. */
  readonly left: ReadonlySet<string>;
  /** The yes the newest `sent` row names. */
  readonly sentUnder: GroupEngineApproval | null;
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
  | { readonly type: 'words'; readonly words: string }
  | { readonly type: 'wrong'; readonly wrong: string }
  | { readonly type: 'choose'; readonly refId: string }
  | { readonly type: 'correction-ended'; readonly last: NonNullable<GroupEngineCorrectionView['last']> }
  | { readonly type: 'shown'; readonly url: string }
  | { readonly type: 'dispatched'; readonly refIds: readonly string[]; readonly under: GroupEngineApproval }
  | { readonly type: 'spend-base'; readonly spend: SpendSnapshot | null }
  | { readonly type: 'close' };

function startBox(plan: AskProjectRepeatPlan | null, only: ReadonlySet<string> | null = null, words = plan?.words ?? ''): Box {
  return { plan, run: GROUP_RUN_START, refusal: null, closed: false, words, wrong: '', corrected: null, chosen: null, group: null,
    shownUrl: null, dispatched: new Set(), left: new Set(), sentUnder: null, spendBase: null, only };
}

/** The person may change the words where the next yes sends them: after a first result, and in an offer made again. */
const wordsEditable = (box: Box): boolean => box.run.phase === 'first-shown' || (box.run.phase === 'offered' && box.only !== null);

const sendable = (words: string): boolean => words.trim() !== '' && words.trim().length <= ASK_SET_ENGINE_WORDS_LIMIT;

/** What a change of the run means for what the card holds beside it. */
function afterRunEvent(box: Box, event: GroupRunEvent): Partial<Box> {
  switch (event.type) {
    case 'approved': return { refusal: null, group: event.approval };
    case 'release': return { group: event.approval };
    case 'correct': return { corrected: null };
    // These words go out whole, so they are the ones the rest are offered with once this result is back.
    case 'resend': return { corrected: 'corrected', words: event.approval.facts.words, wrong: '',
      dispatched: new Set([...box.dispatched].filter(refId => refId !== box.run.first)) };
    default: return {};
  }
}

function boxReducer(box: Box, event: BoxEvent): Box {
  switch (event.type) {
    case 'reset':
      return startBox(event.plan);
    case 'offer-again':
      // A fresh offer: the stopped run's approval is dropped with it, so nothing can be sent under it again. The words
      // the person corrected stay, to be read and changed before the next yes.
      return box.run.phase === 'stopped' ? startBox(box.plan, event.only, box.words) : box;
    case 'run': {
      const run = groupRunReducer(box.run, event.event);
      return run === box.run ? box : { ...box, run, ...afterRunEvent(box, event.event) };
    }
    case 'refused':
      return box.run.phase === 'offered' ? { ...box, refusal: event.refusal } : box;
    case 'words':
      return wordsEditable(box) ? { ...box, words: event.words, refusal: null } : box;
    case 'wrong':
      return box.run.phase === 'first-shown' ? { ...box, wrong: event.wrong } : box;
    case 'choose':
      return box.run.phase === 'offered' ? { ...box, chosen: event.refId } : box;
    case 'correction-ended': {
      const { first, approval } = box.run;
      const back = first !== null && (event.last === 'corrected' || event.last === 'unchanged');
      const run = groupRunReducer(box.run, back ? { type: 'came-back', refId: first } : { type: 'correction-not-sent' });
      return { ...box, run, corrected: event.last,
        ...(event.last === 'corrected' && approval ? { words: approval.facts.words, wrong: '' } : {}) };
    }
    case 'shown':
      return box.run.phase === 'first-shown' && box.shownUrl !== event.url ? { ...box, shownUrl: event.url } : box;
    case 'dispatched':
      return { ...box, dispatched: new Set([...box.dispatched, ...event.refIds]), left: new Set([...box.left, ...event.refIds]), sentUnder: event.under };
    case 'spend-base':
      return box.run.phase === 'offered' ? { ...box, spendBase: event.spend } : box;
    case 'close':
      return { ...box, closed: true };
  }
}

/**
 * Where a batch is. `arming`: the batch is waiting one render to verify every member is still queued and un-skipped.
 * `sending`: `startEngine` was called once for the batch; the next batch waits until that call returned, the set is
 * idle and every member of the batch has an outcome. `correcting`: `correctEnginePhoto` was called once for the
 * correction the run holds; `before` is the draft it corrects, `outcome` what that call said when it ended.
 */
type Step =
  | { readonly kind: 'idle' }
  | { readonly kind: 'checking' }
  | { readonly kind: 'correcting'; readonly before: number; outcome: AskSetCorrectionOutcome | null }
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
 * produced a draft or an engine failure. `startEngine` refuses silently (busy, key, provider, allowance, a photo that
 * changed), and a refused tile shows none of these.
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

/** What a press that ended means for the run that has its yes. The Stop in the set's own header is the person's, as the card's is. */
function endedRun(end: AskSetPressEnd, approval: GroupEngineApproval, engineCost: AskSetEngineCostSummary | null | undefined): GroupRunEvent {
  if (end === 'stopped') return { type: 'stop', cause: 'person' };
  return { type: 'stop', cause: 'approval-void', why: end === 'replaced' ? 'run-changed'
    : engineCost?.spendingLimitMicros === approval.facts.limitMicros ? 'connection-changed' : 'limit-changed' };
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
  return { refId, tileId: tile?.id ?? '', ...(tile ? { ordinal: tile.ordinal } : {}), name: tile?.name ?? refId, thumbUrl: tile?.beforeUrl ?? null };
}

/** A result the person can still say what is wrong with: they have neither kept nor skipped it. */
const takesCorrection = (tile: AskSetTileView | null | undefined): tile is AskSetTileView =>
  tile?.engineDraft === true && tile.status !== 'kept' && !tile.skipped;

/** What a correction of this result would send and cost, beside the words the card shows for the next yes. */
const offerFor = (tile: AskSetTileView, words: string, { set, engineCost }: Pick<GroupEngineRunInput, 'set' | 'engineCost'>) =>
  correctionOffer(tile.engineResult, set.view.engineSpend, engineCost, words, tile.enginePhotoChanged === true);

/** The first result's tile, once the card reported the picture it holds now. */
function seenFirst(input: GroupEngineRunInput, { run, group, shownUrl }: Box): AskSetTileView | null {
  if (run.phase !== 'first-shown' || !group || !run.first) return null;
  const tile = tileOf(input.set.view.tiles, group.facts.projectId, run.first);
  return tile?.afterUrl && tile.afterUrl === shownUrl ? tile : null;
}

export function useGroupEngineRun(input: GroupEngineRunInput): GroupEngineRun {
  const { plan, set, engineCost, headKeyOf } = input;
  const [stored, dispatch] = useReducer(boxReducer, plan, startBox);
  // A new plan object is a new press of the offer: it starts again from nothing.
  if (stored.plan !== plan) dispatch({ type: 'reset', plan });
  const box = stored.plan === plan ? stored : startBox(plan);
  const { run, group } = box;
  const governing = plan?.needsConsent === true;
  const [tick, setTick] = useState(0);

  const latest = useRef({ input, box, tick });
  useLayoutEffect(() => { latest.current = { input, box, tick }; });
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const step = useRef<Step>(IDLE);
  // The yes a correction's call was made for. One yes makes one call: `step` goes idle before the run's own state says
  // the correction ended, and another change can be drawn in between.
  const correctionSent = useRef<GroupEngineApproval | null>(null);
  // The press behind each yes (the set's `enginePress`), asked again right before anything goes out under that yes. What
  // the card shows (`stands`) does not move when the set's own Stop is pressed or another set takes these photos.
  const presses = useRef(new WeakMap<GroupEngineApproval, () => AskSetPressEnd | null>());
  const busy = useRef(false);
  // The approval a run's end was already reported for, so `set.stop` happens once per run.
  const ended = useRef<GroupEngineApproval | null>(null);
  // The amount the last `spent` row said for an approval; a later, higher amount writes a corrected row.
  const spentWritten = useRef<{ readonly approval: GroupEngineApproval; readonly micros: number } | null>(null);
  useEffect(() => { step.current = IDLE; }, [plan]);

  /** The press still stands: nothing the person saw or typed has changed since. */
  const stands = useCallback((asked: AskProjectRepeatPlan | null, pressed: Box) =>
    mounted.current && latest.current.input.plan === asked && latest.current.box === pressed, []);

  const approve = useCallback((drawn?: readonly string[]) => {
    const { input: now, box: pressed } = latest.current;
    const asked = now.plan;
    const words = pressed.words.trim();
    if (asked?.needsConsent !== true || pressed.run.phase !== 'offered' || busy.current || (wordsEditable(pressed) && !sendable(words))) return;
    const members = offeredMembers(asked, now.set.view.tiles, now.headKeyOf, pressed.only);
    if (drawn && (drawn.length !== members.length || members.some((member, index) => member.refId !== drawn[index]))) return;
    const facts = groupEngineFacts({ plan: { projectId: asked.projectId, jobId: asked.jobId, words }, members, engineCost: now.engineCost });
    if (!facts) {
      dispatch({ type: 'refused', refusal: missingGroupEngineFact(now.engineCost) ?? 'no-members' });
      return;
    }
    if (leftForOnePhoto(now.set.view.engineSpend, now.engineCost) === null) return;
    const over = now.set.enginePress();
    busy.current = true;
    void (async () => {
      try {
        const approved = await approveGroup(facts, (now.now ?? Date.now)());
        if (!stands(asked, pressed)) return;
        if (!approved.ok) { dispatch({ type: 'refused', refusal: approved.refusal }); return; }
        const first = await pickFirstMember(facts.jobId, facts.members.map(member => member.refId), pressed.chosen);
        if (first === null || !stands(asked, pressed)) return;
        // The send itself is the effect below: it checks the press and the batch, and calls startEngine with `onlyTileIds`.
        presses.current.set(approved.approval, over);
        dispatch({ type: 'spend-base', spend: latest.current.input.set.view.engineSpend ?? null });
        dispatch({ type: 'run', event: { type: 'approved', approval: approved.approval, first } });
      } finally {
        busy.current = false;
      }
    })();
  }, [stands]);

  const chooseFirst = useCallback((refId: string) => { dispatch({ type: 'choose', refId }); }, []);
  const editWords = useCallback((words: string) => { dispatch({ type: 'words', words }); }, []);
  const sayWrong = useCallback((wrong: string) => { dispatch({ type: 'wrong', wrong }); }, []);

  const firstShown = useCallback((url: string) => {
    const { input: now, box: { run: current } } = latest.current;
    if (current.phase !== 'first-shown' || !current.first || !current.approval || !url) return;
    if (tileOf(now.set.view.tiles, current.approval.facts.projectId, current.first)?.afterUrl === url) dispatch({ type: 'shown', url });
  }, []);

  /**
   * A yes given while the first result is on screen: the group's own terms must still be the ones shown, then a new
   * approval is made of `words` and `members`, and `then` hands it to the run. Changed terms stop the run instead.
   * `resending` is the tile whose photo goes again from the start: it must still be the version Before shows.
   */
  const approveNext = useCallback((pressed: Box, members: 'group' | { readonly refId: string; readonly headKey: string }, words: string,
    then: (approval: GroupEngineApproval) => void, resending?: string) => {
    const asked = latest.current.input.plan;
    const { group: was, run: current } = pressed;
    if (!was || busy.current) return;
    const over = latest.current.input.set.enginePress();
    busy.current = true;
    void (async () => {
      try {
        const photo = resending === undefined ? 'as-shown' : await latest.current.input.set.enginePhotoAsShown(resending);
        const { input: now } = latest.current;
        const facts = factsNow(was, current, now.set.view.tiles, now.engineCost, now.headKeyOf);
        // A correction sends the first photo alone, so a change to the others is left for their own yes to find.
        const holds = await approvalStillHolds(was, members === 'group' ? facts : { ...facts, members: was.facts.members }, sentSoFar(current));
        const next = await approveGroup({ ...was.facts, words, members: members === 'group' ? was.facts.members : [members] }, (now.now ?? Date.now)());
        if (!stands(asked, pressed)) return;
        const end = over();
        // Terms that changed are named one by one, unless these are another set's photos by now.
        if (!holds.ok && end !== 'replaced') dispatch({ type: 'run', event: { type: 'stop', cause: 'approval-void', why: holds.why } });
        else if (end === 'stopped' && members !== 'group') dispatch({ type: 'correction-ended', last: end });
        else if (end) dispatch({ type: 'run', event: endedRun(end, was, now.engineCost) });
        else if (photo !== 'as-shown') dispatch({ type: 'correction-ended', last: photo });
        else if (next.ok) {
          presses.current.set(next.approval, over);
          then(next.approval);
        }
      } finally {
        busy.current = false;
      }
    })();
  }, [stands]);

  const release = useCallback(() => {
    const { input: now, box: pressed } = latest.current;
    const seen = seenFirst(now, pressed);
    // The rest go only after the person saw the first, and never past a correction they typed and can still send.
    if (!seen || (pressed.wrong.trim() !== '' && takesCorrection(seen)) || !sendable(pressed.words)) return;
    if (leftForOnePhoto(now.set.view.engineSpend, now.engineCost) === null) return;
    approveNext(pressed, 'group', pressed.words.trim(), approval => dispatch({ type: 'run', event: { type: 'release', approval } }));
  }, [approveNext]);

  const correct = useCallback((send: GroupEngineCorrectionView['send']) => {
    const { input: now, box: pressed } = latest.current;
    const tile = seenFirst(now, pressed);
    const refId = pressed.run.first;
    const offer = takesCorrection(tile) ? offerFor(tile, pressed.words, now) : null;
    // Anything else still running is the set's to refuse: it answers 'not-sent', and the card says so.
    if (!tile || !refId || !offer || offer.mostMicros === null) return;
    // The button said which send it is: once the other one is needed, the card draws that one for a press of its own.
    if (offer.send !== send) return;
    const headKey = now.headKeyOf(refId);
    // Every word the card shows, for either send: the open task is then given only what it does not hold yet.
    const words = askSetCorrectedWords(pressed.words, pressed.wrong);
    if (headKey === null || pressed.wrong.trim() === '' || !sendable(words)) return;
    approveNext(pressed, { refId, headKey }, words, approval => {
      // The send itself is the effect below, in both cases.
      if (send === 'open') dispatch({ type: 'run', event: { type: 'correct', approval } });
      else if (latest.current.input.set.requeueEngineTile(tile.id, words)) dispatch({ type: 'run', event: { type: 'resend', approval } });
      else dispatch({ type: 'correction-ended', last: 'not-sent' });
    }, send === 'closed' ? tile.id : undefined);
  }, [approveNext]);

  const stopHere = useCallback((cause: 'person' | 'not-right') => {
    dispatch({ type: 'run', event: { type: 'stop', cause } });
  }, []);

  const offerAgain = useCallback(() => {
    const { input: now, box: { run: current, dispatched: sent } } = latest.current;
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
    const { phase } = latest.current.box.run;
    if (phase === 'offered' || phase === 'done' || phase === 'stopped') dispatch({ type: 'close' });
  }, []);

  const openFirst = useCallback(() => {
    const { input: now, box: { run: current } } = latest.current;
    if (!current.first || !current.approval) return;
    const tile = firstUnkeptResult(now.set.view.tiles, current.approval.facts.projectId, current.first, current.order)
      ?? tileOf(now.set.view.tiles, current.approval.facts.projectId, current.first);
    if (tile) void now.set.inspectTile100(tile.id);
  }, []);

  const tiles = set.view.tiles;
  const engineRunning = set.view.engineRunning === true;

  // The record's `sent` rows: written when the set is seen to have dispatched a member, also after a stop, and never
  // for a member `startEngine` refused.
  const { dispatched, left, sentUnder, spendBase } = box;
  useEffect(() => {
    const approval = run.approval;
    if (!approval || !mounted.current) return;
    const projectId = approval.facts.projectId;
    const fresh = run.order.filter(refId => (run.inFlight.includes(refId) || run.outcomes.has(refId))
      && !dispatched.has(refId) && dispatchedTile(tileOf(tiles, projectId, refId)));
    if (fresh.length === 0) return;
    dispatch({ type: 'dispatched', refIds: fresh, under: approval });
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
    // Read here, and nothing below waits before it sends. A yes with no press on record sends nothing.
    const over = presses.current.get(approval);
    const end = over ? over() : 'replaced';
    const endRun = (how: AskSetPressEnd) => {
      step.current = IDLE;
      dispatch({ type: 'run', event: endedRun(how, approval, now.engineCost) });
    };
    // Stop or another set has already stopped what is out, so the run ends with it. Changed terms leave a pair that is
    // out to finish: the next one is not sent. With the first result on screen nothing is out and the next yes has a press of its own.
    if (run.phase !== 'first-shown' && (end === 'replaced' || (end === 'stopped' && !run.correcting))) { endRun(end); return; }
    if (run.correcting && run.first !== null) {
      const tile = tileOf(tiles, projectId, run.first);
      if (current.kind !== 'correcting') {
        if (correctionSent.current === approval) return;
        correctionSent.current = approval;
        const sending: Step = { kind: 'correcting', before: tile?.engineResult?.draft ?? 0, outcome: null };
        step.current = sending;
        const finish = (outcome: AskSetCorrectionOutcome) => {
          sending.outcome = outcome;
          if (mounted.current) setTick(value => value + 1);
        };
        // The approved words, once, to that one photo's open task. A call that broke off may have been charged, so it counts as sent.
        (tile && end === null ? now.set.correctEnginePhoto(tile.id, approval.facts.words) : Promise.resolve(end ?? 'not-sent' as const)).then(finish, () => { finish('sent'); });
        return;
      }
      if (current.outcome === null || engineRunning) return;
      const kept = tile?.status === 'kept';
      // The engine asked the person something about the correction: only their answer moves it on.
      if (current.outcome === 'sent' && !kept && (tile?.engineQuestion || tile?.engineWholePhotoQuestion)) return;
      step.current = IDLE;
      if (current.outcome === 'limit' || current.outcome === 'replaced') endRun(current.outcome);
      else if (current.outcome !== 'sent') dispatch({ type: 'correction-ended', last: current.outcome });
      else if (!kept && !tile?.engineDraft) dispatch({ type: 'run', event: { type: 'failed', refId: run.first } });
      else dispatch({ type: 'correction-ended', last: !kept && (tile?.engineResult?.draft ?? 0) > current.before ? 'corrected' : 'unchanged' });
      return;
    }
    const wasDispatched = (refId: string) => dispatched.has(refId) || dispatchedTile(tileOf(tiles, projectId, refId));
    // The set's run ended without dispatching a member: `startEngine` refused. Nothing of that member left the device.
    const refused = runEnded ? run.inFlight.filter(refId => !wasDispatched(refId)) : [];
    if (refused.length > 0) {
      if (end) { endRun(end); return; }
      step.current = IDLE;
      dispatch({ type: 'run', event: refused.some(refId => tileOf(tiles, projectId, refId)?.enginePhotoChanged)
        ? { type: 'stop', cause: 'approval-void', why: 'members-changed' }
        : { type: 'stop', cause: nothingLeftFor(now.set.view.engineSpend, now.engineCost) ? 'no-money' : 'refused' } });
      return;
    }
    let reported = false;
    for (const refId of run.inFlight) {
      // A member the set has not dispatched has no outcome yet, whatever its tile says.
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
        if (!mounted.current || step.current.kind !== 'checking' || latest.current.box.run !== run) {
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
    if (end) { endRun(end); return; }
    const sending: Step = { kind: 'sending', batch, ended: false };
    step.current = sending;
    dispatch({ type: 'run', event: { type: 'sent', refIds: batch } });
    const finish = () => {
      sending.ended = true;
      if (mounted.current) setTick(value => value + 1);
    };
    // Only the checked batch's tiles go, even if another tile joined the queue since this render, and only with the
    // words the person said yes to: the set's own may hold more than the engine's part of the request, or an older one.
    now.set.startEngine(approval.facts.consentKey, new Set(waiting.map(tile => tile.id)), undefined, approval.facts.words).then(finish, finish);
  }, [run, tiles, engineRunning, tick, dispatched]);

  // The end of a run: the set stops what is still out (unless it finished). Another set that has these photos is left alone.
  useEffect(() => {
    const approval = run.approval;
    if (!approval || (run.phase !== 'done' && run.phase !== 'stopped') || ended.current === approval) return;
    ended.current = approval;
    step.current = IDLE;
    if (run.phase === 'stopped' && run.stop?.why !== 'run-changed') latest.current.input.set.stop();
  }, [run]);

  // The `spent` row: written once the set has nothing live and nothing held, so calls still out after a Stop are in
  // it, and written again whenever a late settlement raises the amount; the board reads the newest row, so it is
  // never lower than what the group cost. It names the yes of the newest `sent` row, which is how the reader pairs them.
  const engineSpend = set.view.engineSpend;
  useEffect(() => {
    const approval = sentUnder ?? run.approval;
    if (!approval || (run.phase !== 'done' && run.phase !== 'stopped') || engineRunning || !engineSpend || engineSpend.heldMicros > 0) return;
    const micros = groupSpend(engineSpend, spendBase);
    const written = spentWritten.current?.approval === approval ? spentWritten.current.micros : null;
    if (micros === null || (written !== null && micros <= written)) return;
    spentWritten.current = { approval, micros };
    try {
      (latest.current.input.sink ?? NO_GROUP_ENGINE_SEND_SINK).spent({
        projectId: approval.facts.projectId, jobId: approval.facts.jobId, approvalDigest: approval.digest,
        settledMicros: micros, limitMicros: approval.facts.limitMicros,
        photos: left.size, ended: run.phase === 'done' ? 'done' : 'stopped',
      });
    } catch { /* the record never blocks the run */ }
  }, [run, engineRunning, engineSpend, left, sentUnder, spendBase]);

  const approval = run.approval;
  const cardProject = group?.facts.projectId ?? plan?.projectId ?? '';
  const members: readonly GroupEngineMemberView[] = !governing || !plan ? []
    : group ? group.facts.members.map(member => memberView(tiles, cardProject, member.refId))
      : offeredMembers(plan, tiles, headKeyOf, box.only).map(member => memberView(tiles, cardProject, member.refId));
  // Who goes first is shown before the yes, so the fixed pick is worked out while the offer is open.
  const offeredKey = governing && run.phase === 'offered' ? members.map(member => member.refId).join('\n') : '';
  const jobId = plan?.jobId ?? '';
  const [fixedFirst, setFixedFirst] = useState({ key: '', refId: null as string | null });
  useEffect(() => {
    if (offeredKey === '') return;
    let live = true;
    void pickFirstMember(jobId, offeredKey.split('\n')).then(refId => { if (live) setFixedFirst({ key: offeredKey, refId }); });
    return () => { live = false; };
  }, [jobId, offeredKey]);
  const goesFirst = box.chosen !== null && members.some(member => member.refId === box.chosen) ? box.chosen
    : fixedFirst.key === offeredKey ? fixedFirst.refId : null;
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
  let toCheck = 0;
  if (approval) {
    for (const refId of run.order) {
      const tile = tileOf(tiles, cardProject, refId);
      if (tile?.status === 'kept') kept += 1;
      else if (waitingToKeepTile(tile)) {
        leftToKeep += 1;
        if ((tile.engineResult?.toCheck ?? null) !== null) toCheck += 1;
      }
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
  // An offer names the limit its yes would be given for; a run already approved names the one it was approved with.
  const limit = group ? group.facts.limitMicros : engineCost?.spendingLimitMicros ?? null;
  const offer = run.phase === 'first-shown' && takesCorrection(firstTile) ? offerFor(firstTile, box.words, input) : null;
  const card: GroupEngineCardView | null = !governing || !plan || box.closed ? null : {
    phase: run.phase,
    words: box.words,
    wordsEditable: wordsEditable(box),
    members,
    goesFirst,
    recipients: group ? group.facts.recipients : engineCost?.recipients?.trim() ? engineCost.recipients : null,
    sharePreviews: group ? group.facts.sharePreviews : engineCost?.sharePreviews === true,
    wholePhotos: group ? group.facts.wholePhotos : engineCost?.imageServiceEnabled === true,
    aboutMicros: engineCost?.perPhotoCostMicros ?? null,
    mostMicros: mostMicros(limit, group ? spend : spendInForce(spend, engineCost)),
    nothingLeft: nothingLeftFor(spend, engineCost),
    limitMicros: limit,
    refusal: approval ? null : box.refusal ?? (members.length === 0 ? 'no-members' : missingGroupEngineFact(engineCost)),
    first: run.first ? { ...memberView(tiles, cardProject, run.first), resultUrl: firstTile?.afterUrl ?? null,
      shown: Boolean(firstTile?.afterUrl) && box.shownUrl === firstTile?.afterUrl, toCheck: firstTile?.engineResult?.toCheck ?? null,
      // Once kept, the photo is this result, and Before is what it was.
      photoChanged: firstTile?.enginePhotoChanged === true && firstTile.status !== 'kept' } : null,
    correction: offer && { ...offer, last: box.corrected },
    wrong: box.wrong,
    correcting: run.correcting,
    toCheck,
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
  const sent = left.size;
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
    chooseFirst,
    editWords,
    sayWrong,
    correct,
    release,
    firstShown,
    stopHere,
    offerAgain: run.phase === 'stopped' && stoppedPartition.notSentCount > 0 && !engineRunning && (engineSpend?.heldMicros ?? 0) === 0
      ? offerAgain : undefined,
    notNow,
    openFirst,
  };
}
