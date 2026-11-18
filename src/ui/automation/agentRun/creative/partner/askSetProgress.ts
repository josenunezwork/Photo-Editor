import { ASK_SET_REVIEW_COPY as COPY } from './askSetCopy';
import type { AskSetSessionView, AskSetTileView } from './useAskSetController';

type DraftTile = Pick<AskSetTileView, 'status' | 'afterUrl' | 'skipped' | 'isReferenceSource'>;

export function isReadySetDraft(tile: DraftTile): boolean {
  return tile.status === 'ready' && Boolean(tile.afterUrl) && !tile.skipped && !tile.isReferenceSource;
}

/** Tile state is the source of truth even while a cancelled preparation is settling. */
export function askSetProgress(view: Pick<AskSetSessionView, 'preparing' | 'keepingAll' | 'keepProgress'> & { readonly tiles: readonly (DraftTile & Pick<AskSetTileView, 'matteConfidence'>)[] }): string {
  const ready = view.tiles.filter(isReadySetDraft);
  if (view.keepingAll && view.keepProgress) return COPY.keepingAll(view.keepProgress.done, view.keepProgress.total);
  const prepared = view.tiles.filter(tile => tile.status !== 'preparing').length;
  if (view.preparing && prepared < view.tiles.length) return COPY.preparingProgress(prepared, view.tiles.length);
  return COPY.readyCounts(ready.length, ready.filter(tile => tile.matteConfidence === 'low').length,
    view.tiles.filter(tile => tile.skipped).length, view.tiles.filter(tile => tile.status === 'kept').length);
}
