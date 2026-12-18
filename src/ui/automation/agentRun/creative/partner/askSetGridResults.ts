import type { ProjectPhotoResolvedLookState } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import { canKeepSetTile, canKeepSetTileInBatch, isReadySetDraft } from './askSetProgress';
import type { AskSetSessionView } from './useAskSetController';
import {
  publishAskSetGridResults,
  type AskSetGridPublication,
  type AskSetGridResult,
  type AskSetGridResults,
  type AskSetGridTile as GridTile,
} from '@/ui/projects/askSetGridBridge';

export {
  askSetBarLine, askSetGridFor, askSetGridKeep, askSetGridHosted, askSetGridOrder, askSetGridSnapshot, hostAskSetGrid, subscribeAskSetGrid,
  type AskSetGridKeep, type AskSetGridPublication, type AskSetGridResult, type AskSetGridResults,
} from '@/ui/projects/askSetGridBridge';

/**
 * A project Ask result painted on the project grid: each set draft becomes the grid's result input for its photo (the
 * After on the tile, a tick to include), and one bar sits across the top of the grid. The mapping is pure and reads Ask's
 * keep rules; the bridge (@/ui/projects/askSetGridBridge) carries the live set and its results to the project page,
 * which never imports this file.
 */

function tileState(tile: GridTile): ProjectPhotoResolvedLookState {
  if (tile.status === 'kept') return 'kept';
  return isReadySetDraft(tile) && !tile.noChange ? 'ready' : 'none';
}

/** Maps a set's drafts to the grid's result inputs. Photos outside the project (open tabs) have no tile and are left out. */
export function askSetGridResults(tiles: readonly GridTile[]): AskSetGridResults {
  const byRef = new Map<string, AskSetGridResult>();
  const states = new Map<string, ProjectPhotoResolvedLookState>();
  const keepAllTileIds: string[] = [];
  const keepableTileIds: string[] = [];
  let drafts = 0, kept = 0;
  for (const tile of tiles) {
    if (!tile.projectRefId || tile.isReferenceSource || byRef.has(tile.projectRefId)) continue;
    const state = tileState(tile);
    if (state === 'ready') drafts += 1;
    if (state === 'kept') kept += 1;
    const included = state === 'ready' && canKeepSetTileInBatch(tile);
    if (included) keepAllTileIds.push(tile.id);
    if (state === 'ready' && canKeepSetTile(tile) && !tile.smallerVersionAvailable) keepableTileIds.push(tile.id);
    byRef.set(tile.projectRefId, {
      tileId: tile.id, refId: tile.projectRefId, name: tile.name,
      afterUrl: state === 'ready' ? tile.afterUrl : null,
      included, includable: state === 'ready' && canKeepSetTile(tile), state,
    });
    if (state !== 'none') states.set(tile.projectRefId, state);
  }
  return { byRef, states, drafts, kept, keepAllTileIds, keepableTileIds };
}

/**
 * True while the set needs Ask's own review instead of the grid: the image engine (its consent, spending and questions
 * live there), a product to point at, or a 100% view. Those photos have no draft to paint.
 */
export function askSetNeedsPanel(view: Pick<AskSetSessionView, 'tiles' | 'inspection' | 'engineRunning' | 'engineStarted'>): boolean {
  if (view.inspection || view.engineRunning || view.engineStarted) return true;
  return view.tiles.some(tile => !tile.skipped && (tile.status === 'needs-engine' || tile.engineQuestion !== undefined
    || tile.engineWholePhotoQuestion !== undefined || tile.engineDraft === true || tile.subjectReview === 'choose-product'));
}

/** Ask's controller publishes its set here while it is on the grid, and null once it is not. */
export function publishAskSetGrid(publication: AskSetGridPublication | null) {
  publishAskSetGridResults(publication, publication ? askSetGridResults(publication.tiles) : null);
}
