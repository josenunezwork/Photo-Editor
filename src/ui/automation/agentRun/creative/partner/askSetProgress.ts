import { ASK_SET_REVIEW_COPY as COPY } from './askSetCopy';
import type { AskSetSessionView, AskSetTileView } from './useAskSetController';

/** Tile state is the source of truth even while a cancelled preparation is settling. */
export function askSetProgress(view: Pick<AskSetSessionView, 'preparing' | 'keepingAll' | 'keepProgress'> & { readonly tiles: readonly Pick<AskSetTileView, 'status' | 'skipped' | 'isReferenceSource' | 'matteConfidence'>[] }): string {
  const ready = view.tiles.filter(tile => tile.status === 'ready' && !tile.skipped && !tile.isReferenceSource);
  if (view.keepingAll && view.keepProgress) return COPY.keepingAll(view.keepProgress.done, view.keepProgress.total);
  const prepared = view.tiles.filter(tile => tile.status !== 'preparing').length;
  if (view.preparing && prepared < view.tiles.length) return COPY.preparingProgress(prepared, view.tiles.length);
  return COPY.readyCounts(ready.length, ready.filter(tile => tile.matteConfidence === 'low').length,
    view.tiles.filter(tile => tile.skipped).length, view.tiles.filter(tile => tile.status === 'kept').length);
}
