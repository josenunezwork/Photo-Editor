import { askTileMayJoinKeepAll } from '@/lib/automation/project/keepJoin/keepJoinPick';
import type { ObjectModelDownload } from '@/lib/segmentation/objectModelDownload';
import { CATALOGUE_LOOK_PROPOSAL_COPY as LOOK_COPY } from '@/ui/projects/catalogue-flow/catalogueLookProposalCopy';
import { ASK_SET_COPY } from './askSetCopy';
import { ASK_SET_UNDO_ALL_COPY } from './askSetKeepAllBatch';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';
import type { AskSetSessionView, AskSetTileView } from './useAskSetController';

type DraftTile = Pick<AskSetTileView, 'status' | 'afterUrl' | 'skipped' | 'isReferenceSource' | 'subjectReview'>;
type CountedTile = DraftTile & Pick<AskSetTileView, 'checked' | 'busyAction' | 'smallerVersionAvailable' | 'matteConfidence' | 'noChange' | 'engineDraft' | 'engineTaskOpen' | 'engineQuestion' | 'engineWholePhotoQuestion'>;

export function isEngineQuestionTile(tile: Pick<AskSetTileView, 'skipped' | 'status' | 'engineQuestion' | 'engineWholePhotoQuestion'>): boolean {
  return !tile.skipped && tile.status !== 'kept' && tile.status !== 'error'
    && Boolean(tile.engineQuestion || tile.engineWholePhotoQuestion);
}

export function needsSetProductChoice(tile: Pick<AskSetTileView, 'subjectReview'>): boolean {
  return tile.subjectReview === 'choose-product' || tile.subjectReview === 'scene-photo';
}

export function canKeepSetTile(tile: DraftTile & Pick<AskSetTileView, 'busyAction'>): boolean {
  return isReadySetDraft(tile) && tile.busyAction === null;
}

export function canKeepSetTileInBatch(tile: CountedTile): boolean {
  return canKeepSetTile(tile) && tile.checked && !tile.smallerVersionAvailable && askTileMayJoinKeepAll(tile);
}

export function isReadySetDraft(tile: DraftTile): boolean {
  return tile.status === 'ready' && Boolean(tile.afterUrl) && !tile.skipped && !tile.isReferenceSource && !needsSetProductChoice(tile);
}

export function countAskSetOutcomes(tiles: readonly CountedTile[]) {
  const active = tiles.filter(tile => !tile.skipped && !tile.isReferenceSource && tile.status === 'ready');
  return {
    total: tiles.length,
    drafts: active.filter(isReadySetDraft).length,
    edgeChecks: active.filter(tile => tile.matteConfidence === 'low' && !needsSetProductChoice(tile)).length,
    /** The edge checks that have a draft; the others were never among `drafts`. */
    edgeDrafts: active.filter(tile => tile.matteConfidence === 'low' && isReadySetDraft(tile)).length,
    subjectChoices: active.filter(tile => tile.subjectReview === 'choose-product').length,
    scenes: active.filter(tile => tile.subjectReview === 'scene-photo').length,
    eligible: active.filter(canKeepSetTileInBatch).length,
    skipped: tiles.filter(tile => tile.skipped).length,
    kept: tiles.filter(tile => tile.status === 'kept').length,
    unchanged: active.filter(tile => tile.noChange).length,
    unavailable: tiles.filter(tile => tile.status === 'error' && !tile.skipped).length,
    waitingOnAnswer: tiles.filter(isEngineQuestionTile).length,
    withEngine: tiles.filter(tile => tile.status === 'needs-engine' && !tile.skipped && !isEngineQuestionTile(tile)).length,
  };
}

/**
 * Whether every draft of the live set was kept and nothing remains unresolved (no unkept drafts, errors, product
 * choices, scene photos, pending questions, engine work, sample, or active Keep/Undo).
 */
export function isAskSetSettled(state: {
  readonly open: boolean;
  readonly preparing: boolean;
  readonly keepingAll: boolean;
  readonly undoingAll: boolean;
  readonly engineRunning: boolean;
  readonly engineRepliesRunning: number;
  readonly hasSample: boolean;
  readonly hasPendingReference: boolean;
  /** This build has no image engine: photos that wait for one wait for nothing. */
  readonly noEngine?: boolean;
  readonly tiles: readonly CountedTile[];
}): boolean {
  if (!state.open || state.preparing || state.keepingAll || state.undoingAll
    || state.engineRunning || state.engineRepliesRunning > 0
    || state.hasSample || state.hasPendingReference) {
    return false;
  }
  // Nothing was made and nothing can be: over a photo the person opens next, such a review only hides it and takes its wishes.
  if (state.noEngine && state.tiles.length > 0 && state.tiles.every(tile => tile.status === 'needs-engine' && tile.busyAction === null && !tile.engineTaskOpen)) return true;
  if (state.tiles.some(tile => tile.busyAction !== null || tile.status === 'preparing' || tile.status === 'needs-engine' || tile.engineTaskOpen)) {
    return false;
  }
  const counts = countAskSetOutcomes(state.tiles);
  return counts.kept > 0
    && counts.drafts === 0
    && counts.waitingOnAnswer === 0
    && counts.subjectChoices === 0
    && counts.scenes === 0
    && counts.unavailable === 0
    && counts.withEngine === 0;
}

/** How many photos are past preparing: the one count behind every "Making drafts: N of M…". */
export function askSetPreparedCount(tiles: readonly Pick<AskSetTileView, 'status'>[]): number {
  return tiles.filter(tile => tile.status !== 'preparing').length;
}

/** The review grid's three runs, drawn in this order: photos waiting on the person, then ready ones, then finished ones. */
export type AskSetTileRun = 'need' | 'ready' | 'done';
export const ASK_SET_TILE_RUNS: readonly AskSetTileRun[] = ['need', 'ready', 'done'];

type RunTile = Pick<AskSetTileView, 'id' | 'status' | 'afterUrl' | 'skipped' | 'isReferenceSource' | 'subjectReview' | 'matteConfidence'
  | 'noChange' | 'engineTaskOpen' | 'engineQuestion' | 'engineWholePhotoQuestion'>;

/**
 * Which run a tile is drawn in. "need" is the header's "need you" set read per tile: an engine question, a Check Edges,
 * Choose the Product or Scene Photo badge, a Retry, or a stopped group's stopped / not sent photo. "done" is kept,
 * skipped, undone, unchanged or a reference photo. Everything else (drafts, preparing, with the engine) is "ready".
 * Only the drawing order reads this: `#N`, typed photo numbers, the 100% view's order and every Keep read photo order.
 */
export function askSetTileRun(tile: RunTile, stoppedWithEngineTileIds?: ReadonlySet<string>, notSentTileIds?: ReadonlySet<string>): AskSetTileRun {
  if (tile.status === 'kept' || tile.status === 'undone' || tile.skipped || tile.isReferenceSource) return 'done';
  if (isEngineQuestionTile(tile) || tile.status === 'error') return 'need';
  if (tile.subjectReview === 'scene-photo' || tile.subjectReview === 'choose-product' || tile.subjectReview === 'check-edges'
    || tile.matteConfidence === 'low') return 'need';
  if (tile.status === 'needs-engine' && !tile.afterUrl && !tile.engineTaskOpen
    && (stoppedWithEngineTileIds?.has(tile.id) || notSentTileIds?.has(tile.id))) return 'need';
  return tile.noChange ? 'done' : 'ready';
}

/** The non-empty runs in drawing order, each keeping photo order inside it. */
export function askSetTileRuns<T extends RunTile>(tiles: readonly T[], stoppedWithEngineTileIds?: ReadonlySet<string>,
  notSentTileIds?: ReadonlySet<string>): { readonly run: AskSetTileRun; readonly tiles: readonly T[] }[] {
  const byRun: Record<AskSetTileRun, T[]> = { need: [], ready: [], done: [] };
  for (const tile of tiles) byRun[askSetTileRun(tile, stoppedWithEngineTileIds, notSentTileIds)].push(tile);
  return ASK_SET_TILE_RUNS.filter(run => byRun[run].length > 0).map(run => ({ run, tiles: byRun[run] }));
}

/** `withEngine` and `waitingOnAnswer` are optional so callers that build counts by hand (and read no engine part) keep compiling. */
export type AskSetReviewCounts = Omit<ReturnType<typeof countAskSetOutcomes>, 'withEngine' | 'waitingOnAnswer' | 'edgeDrafts'> & {
  readonly edgeDrafts?: number;
  readonly withEngine?: number;
  readonly waitingOnAnswer?: number;
};

/**
 * The header and the conversation read the same outcomes even while preparation is settling. `modelDownload` is the
 * look model's first-use download: before any photo is prepared it is the wait, so the line says so instead of 0 of N.
 */
export function askSetProgress(view: Pick<AskSetSessionView, 'preparing' | 'keepingAll' | 'keepProgress' | 'undoingAll' | 'undoProgress' | 'engineRunning' | 'engineStarted'> & { readonly tiles: readonly CountedTile[] },
  modelDownload: ObjectModelDownload | null = null): string {
  if (view.undoingAll && view.undoProgress) return ASK_SET_UNDO_ALL_COPY.undoingAll(view.undoProgress.done, view.undoProgress.total);
  if (view.keepingAll && view.keepProgress) return COPY.keepingAll(view.keepProgress.done, view.keepProgress.total);
  const counts = countAskSetOutcomes(view.tiles);
  const prepared = askSetPreparedCount(view.tiles);
  if (view.preparing && modelDownload && prepared === 0) return LOOK_COPY.downloadingModel(modelDownload);
  if (view.preparing && counts.total === 0) return ASK_SET_COPY.preparing;
  if (view.preparing && (prepared < counts.total || !counts.drafts)) return COPY.preparingProgress(prepared, counts.total);
  if (!counts.drafts && counts.waitingOnAnswer > 0) {
    const hasOpenTask = view.tiles.some(tile => tile.engineTaskOpen);
    const stillRunning = view.engineRunning
      ? view.tiles.filter(tile => tile.status === 'needs-engine' && !tile.skipped && !isEngineQuestionTile(tile)
        && (tile.engineTaskOpen || !hasOpenTask)).length
      : 0;
    return COPY.waitingOnAnswerStatus(counts.waitingOnAnswer, { stillRunning, kept: counts.kept });
  }
  if (!counts.drafts && view.tiles.some(tile => tile.status === 'needs-engine' && !tile.skipped)) {
    if (view.engineRunning) return COPY.enginePreparingDrafts;
    if (!counts.kept) return COPY.waitingForEngine(counts.withEngine);
  }
  if (counts.kept > 0 && !counts.drafts && view.tiles.some(tile => tile.engineDraft)) {
    return COPY.replyKeptSet(counts.kept, counts.total);
  }
  // The same condition the review surface uses to show Stop: the engine is running, or started with an active task still open.
  const engineBusy = Boolean(view.engineRunning) || Boolean(view.engineStarted)
    && view.tiles.some(tile => tile.status === 'needs-engine' && !tile.skipped && tile.engineTaskOpen && !isEngineQuestionTile(tile));
  return COPY.outcomeCounts(counts, engineBusy);
}

export function askSetToneSummary(tiles: readonly Pick<AskSetTileView, 'toneOutcome' | 'skipped'>[]): string {
  const outcomes = tiles.flatMap(tile => tile.toneOutcome && !tile.skipped ? [tile.toneOutcome] : []);
  const groups = new Set(outcomes.flatMap(outcome => outcome.matchedGroup ? [outcome.matchedGroup] : []));
  const matched = outcomes.filter(outcome => outcome.matched).length;
  const noPeers = outcomes.filter(outcome => outcome.noPeers).length;
  return [
    groups.size > 0 ? COPY.matchedProductGroups(groups.size) : null,
    matched > 0 && groups.size === 0 ? COPY.toneMatchedCount(matched) : null,
    noPeers > 0 ? COPY.toneKeptNoPeersCount(noPeers) : null,
  ].filter(Boolean).join(' · ');
}

/**
 * Whether nothing of the live set has gone, or waits to go, to the image engine: its words left no engine step, no
 * photo is queued for, open in or drafted by the engine, and no run of it ever started. Any doubt reads false.
 */
export function askSetRanOnDevice(view: Pick<AskSetSessionView, 'intent' | 'engineStarted' | 'engineRunning' | 'engineSpend' | 'engineSpendUnavailable' | 'tiles'>): boolean {
  return view.intent !== null && view.intent.engineStepWords === null && !view.engineStarted && !view.engineRunning
    && !view.engineSpend && !view.engineSpendUnavailable
    && view.tiles.every(tile => tile.status !== 'needs-engine' && !tile.engineDraft && !tile.engineTaskOpen);
}
