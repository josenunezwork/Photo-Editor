import { ASK_SET_REVIEW_COPY as COPY } from './askSetCopy';
import type { AskSetSessionView, AskSetTileView } from './useAskSetController';

type DraftTile = Pick<AskSetTileView, 'status' | 'afterUrl' | 'skipped' | 'isReferenceSource' | 'subjectReview'>;
type CountedTile = DraftTile & Pick<AskSetTileView, 'checked' | 'busyAction' | 'smallerVersionAvailable' | 'matteConfidence' | 'noChange'>;

export function needsSetProductChoice(tile: Pick<AskSetTileView, 'subjectReview'>): boolean {
  return tile.subjectReview === 'choose-product' || tile.subjectReview === 'scene-photo';
}

export function canKeepSetTile(tile: DraftTile & Pick<AskSetTileView, 'busyAction'>): boolean {
  return isReadySetDraft(tile) && tile.busyAction === null;
}

export function canKeepSetTileInBatch(tile: CountedTile): boolean {
  return canKeepSetTile(tile) && tile.checked && !tile.smallerVersionAvailable;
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
    unavailable: tiles.filter(tile => tile.status === 'error').length,
  };
}

export type AskSetReviewCounts = ReturnType<typeof countAskSetOutcomes>;

/** The header and the conversation read the same outcomes even while preparation is settling. */
export function askSetProgress(view: Pick<AskSetSessionView, 'preparing' | 'keepingAll' | 'keepProgress'> & { readonly tiles: readonly CountedTile[] }): string {
  if (view.keepingAll && view.keepProgress) return COPY.keepingAll(view.keepProgress.done, view.keepProgress.total);
  const prepared = view.tiles.filter(tile => tile.status !== 'preparing').length;
  if (view.preparing && prepared < view.tiles.length) return COPY.preparingProgress(prepared, view.tiles.length);
  return COPY.outcomeCounts(countAskSetOutcomes(view.tiles));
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
