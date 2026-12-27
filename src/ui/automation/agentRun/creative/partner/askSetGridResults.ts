import type { ProjectPhotoResolvedLookState } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import { STORAGE_FULL_LEAD } from '@/lib/platform/storageFullCopy';
import { PROJECT_LINKED_COPY } from '@/ui/projects/projectLinkedCopy';
import { ASK_SET_COPY } from './askSetCopy';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';
import { ASK_PROJECT_COPY } from './host/askProjectCopy';
import { canKeepSetTile, canKeepSetTileInBatch, isReadySetDraft } from './askSetProgress';
import { isPhotoWriteRefusalNote } from './askSetTilePure';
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

const SHORT_KEEP_REFUSALS: ReadonlyMap<string, string> = new Map([
  [COPY.noteCropRefused, 'Open to crop'],
  [COPY.noteAlreadyShape, 'Already this shape'],
  [ASK_PROJECT_COPY.briefBlocked, 'Instructions'],
  [ASK_PROJECT_COPY.whiteBlocked, 'White locked'],
  [COPY.noteCapacityFull, 'Version limit'],
  [COPY.noteSaveFailed, 'Couldn’t save'],
  [COPY.noteKeepUnconfirmed, 'Check photo'],
  [COPY.noteLayersLeftOut, 'Extra layers'],
  [ASK_SET_COPY.changed, 'Photo changed'],
  [PROJECT_LINKED_COPY.unreadableProject, 'Couldn’t read'],
]);

/** Short tile caption for a Keep refusal; the full sentence stays in the tile's tooltip and spoken name. */
function shortKeepRefusal(note: string): string {
  const exact = SHORT_KEEP_REFUSALS.get(note);
  if (exact) return exact;
  if (note.startsWith(STORAGE_FULL_LEAD)) return 'No room left';
  if (note.startsWith(COPY.deviceSizeLimit)) return 'Too large';
  if (isPhotoWriteRefusalNote(note)) return 'Photo is open';
  return 'Not kept';
}

function tileState(tile: GridTile): ProjectPhotoResolvedLookState {
  if (tile.status === 'kept') return 'kept';
  return isReadySetDraft(tile) && !tile.noChange ? 'ready' : 'none';
}

/** Maps a set's drafts to the grid's result inputs. Photos outside the project (open tabs) have no tile and are left out. */
export function askSetGridResults(tiles: readonly GridTile[], preparing = true): AskSetGridResults {
  const byRef = new Map<string, AskSetGridResult>();
  const states = new Map<string, ProjectPhotoResolvedLookState>();
  const keepAllTileIds: string[] = [];
  const keepableTileIds: string[] = [];
  let drafts = 0, kept = 0;
  for (const tile of tiles) {
    if (!tile.projectRefId || byRef.has(tile.projectRefId)) continue;
    if (tile.isReferenceSource) {
      byRef.set(tile.projectRefId, { tileId: tile.id, refId: tile.projectRefId, name: tile.name, number: tiles.length > 1 ? tile.ordinal : null,
        afterUrl: null, included: false, includable: false, state: 'none', note: 'reference' });
      continue;
    }
    const state = tileState(tile);
    if (state === 'ready') drafts += 1;
    if (state === 'kept') kept += 1;
    const included = state === 'ready' && canKeepSetTileInBatch(tile);
    if (included) keepAllTileIds.push(tile.id);
    if (state === 'ready' && canKeepSetTile(tile) && !tile.smallerVersionAvailable) keepableTileIds.push(tile.id);
    const keepNote = tile.keepNote && tile.keepNote === tile.note
      ? { short: shortKeepRefusal(tile.keepNote), full: tile.keepNote } : null;
    byRef.set(tile.projectRefId, {
      tileId: tile.id, refId: tile.projectRefId, name: tile.name, number: tiles.length > 1 ? tile.ordinal : null,
      afterUrl: state === 'ready' ? tile.afterUrl : null,
      included, includable: state === 'ready' && canKeepSetTile(tile), state,
      note: state !== 'none' ? null : tile.skipped ? 'skipped' : tile.status === 'error' ? 'failed'
        // One photo being tried again; while the whole set is drafted the bar's count says it.
        : tile.status === 'preparing' && !preparing ? 'making' : tile.noLine ? 'no-line' : tile.noChange ? 'unchanged' : null,
      ...(keepNote ? { keepNote } : {}),
      crop: state === 'ready' ? tile.cropPlacement ?? null : null,
    });
    if (state !== 'none') states.set(tile.projectRefId, state);
  }
  return { byRef, states, drafts, kept, keepAllTileIds, keepableTileIds };
}

/**
 * True while the set needs Ask's own review instead of the grid: the image engine (its consent, spending and questions
 * live there), a 100% view, an error whose Try Again is not this device's own (the tile has that one), or an unkept photo waiting on a review
 * control the grid does not have (product choice, scene photo, edge check / low-confidence matte, or a smaller-version
 * keep choice).
 */
export function askSetNeedsPanel(view: Pick<AskSetSessionView, 'tiles' | 'inspection' | 'engineRunning' | 'engineStarted'>): boolean {
  if (view.inspection || view.engineRunning || view.engineStarted) return true;
  return view.tiles.some(tile => {
    if (tile.skipped) return false;
    if (tile.status === 'needs-engine' || tile.status === 'error' && !tile.prepRetry
      || tile.engineQuestion !== undefined || tile.engineWholePhotoQuestion !== undefined || tile.engineDraft === true) {
      return true;
    }
    if (tile.isReferenceSource || tile.status === 'kept') return false;
    return tile.subjectReview === 'choose-product' || tile.subjectReview === 'scene-photo'
      || tile.subjectReview === 'check-edges' || tile.matteConfidence === 'low'
      || tile.smallerVersionAvailable === true;
  });
}

/** Ask's controller publishes its set here while it is on the grid, and null once it is not. */
export function publishAskSetGrid(publication: AskSetGridPublication | null) {
  publishAskSetGridResults(publication, publication ? askSetGridResults(publication.tiles, publication.preparing) : null);
}
