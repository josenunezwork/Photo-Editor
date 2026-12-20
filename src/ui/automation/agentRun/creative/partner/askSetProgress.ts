import { askTileMayJoinKeepAll } from '@/lib/automation/project/keepJoin/keepJoinPick';
import type { ObjectModelDownload } from '@/lib/segmentation/objectModelDownload';
import { CATALOGUE_LOOK_PROPOSAL_COPY as LOOK_COPY } from '@/ui/projects/catalogue-flow/catalogueLookProposalCopy';
import { ASK_SET_COPY } from './askSetCopy';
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

/** `withEngine` and `waitingOnAnswer` are optional so callers that build counts by hand (and read no engine part) keep compiling. */
export type AskSetReviewCounts = Omit<ReturnType<typeof countAskSetOutcomes>, 'withEngine' | 'waitingOnAnswer'> & {
  readonly withEngine?: number;
  readonly waitingOnAnswer?: number;
};

/**
 * The header and the conversation read the same outcomes even while preparation is settling. `modelDownload` is the
 * look model's first-use download: before any photo is prepared it is the wait, so the line says so instead of 0 of N.
 */
export function askSetProgress(view: Pick<AskSetSessionView, 'preparing' | 'keepingAll' | 'keepProgress' | 'engineRunning' | 'engineStarted'> & { readonly tiles: readonly CountedTile[] },
  modelDownload: ObjectModelDownload | null = null): string {
  if (view.keepingAll && view.keepProgress) return COPY.keepingAll(view.keepProgress.done, view.keepProgress.total);
  const counts = countAskSetOutcomes(view.tiles);
  const prepared = view.tiles.filter(tile => tile.status !== 'preparing').length;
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
    if (!counts.kept) return COPY.replyNeedsEngine;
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
