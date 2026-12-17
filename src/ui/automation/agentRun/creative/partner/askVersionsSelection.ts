import { useState } from 'react';

/** The Original tile's id. It can be selected like a version; it is never in `ids` and never arrives. */
export const ASK_VERSION_ORIGINAL_ID = 'ask-version:original';

/** Tiles drawn before the rest fold into "+n", the Original tile included. */
export const ASK_VERSIONS_MAX_TILES = 5;

/** The strip's outer height on the photo (padding, 48 px tile, caption line, border): canvas fit insets reserve this. */
export const ASK_VERSIONS_STRIP_HEIGHT_PX = 76;

/**
 * Which version the photo shows and the bar keeps. `ids` are the versions that exist, oldest first; `newIds` are
 * versions that arrived while the person was looking at another tile and have not been looked at since.
 */
export type AskVersionsSelection = Readonly<{ ids: readonly string[]; selectedId: string | null; newIds: readonly string[] }>;

export type AskVersionsAction =
  | Readonly<{ type: 'sync'; ids: readonly string[] }>
  | Readonly<{ type: 'select'; id: string }>
  | Readonly<{ type: 'seen'; id: string }>;

export const ASK_VERSIONS_EMPTY: AskVersionsSelection = Object.freeze({ ids: Object.freeze([]), selectedId: null, newIds: Object.freeze([]) });

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

/**
 * The arrival rule. A version arriving while the newest is selected (or while nothing is) moves the selection to it:
 * the person was following the latest. Arriving while an older tile, or Original, is selected leaves `selectedId`
 * alone and marks the arrival new, so a try never takes the photo away from what the person is looking at. Do not
 * "simplify" `sync` to always select the newest: that is the swap this strip exists to remove.
 */
export function askVersionsReducer(state: AskVersionsSelection, action: AskVersionsAction): AskVersionsSelection {
  if (action.type === 'select') {
    if (action.id !== ASK_VERSION_ORIGINAL_ID && !state.ids.includes(action.id)) return state;
    const newIds = state.newIds.filter(id => id !== action.id);
    if (state.selectedId === action.id && newIds.length === state.newIds.length) return state;
    return { ids: state.ids, selectedId: action.id, newIds };
  }
  if (action.type === 'seen') {
    return state.newIds.includes(action.id) ? { ...state, newIds: state.newIds.filter(id => id !== action.id) } : state;
  }
  if (sameList(state.ids, action.ids)) return state;
  const ids = [...action.ids];
  const newest = ids[ids.length - 1] ?? null;
  const arrived = ids.filter(id => !state.ids.includes(id));
  const previousNewest = state.ids[state.ids.length - 1] ?? null;
  const onOriginal = state.selectedId === ASK_VERSION_ORIGINAL_ID;
  const selectedGone = state.selectedId !== null && !onOriginal && !ids.includes(state.selectedId);
  const following = state.selectedId === null || selectedGone || state.selectedId === previousNewest;
  const selectedId = following ? newest : state.selectedId;
  const kept = state.newIds.filter(id => ids.includes(id));
  // On first sight nothing is "new": the marks are for arrivals the person might have missed, not for the first result.
  const marked = state.ids.length === 0 ? [] : arrived;
  return { ids, selectedId, newIds: [...kept, ...marked].filter(id => id !== selectedId) };
}

/**
 * The version ids drawn as tiles when there are more than fit beside Original: the newest ones, with the selected
 * (and the previewed) version swapped in for the oldest of them, so the tile the person chose never folds into "+n".
 */
export function askVersionsVisibleIds(ids: readonly string[], pinned: readonly (string | null | undefined)[], max = ASK_VERSIONS_MAX_TILES): readonly string[] {
  const room = Math.max(1, max - 1);
  if (ids.length <= room) return ids;
  const shown = new Set(ids.slice(ids.length - room));
  for (const id of pinned) {
    if (!id || shown.has(id) || !ids.includes(id)) continue;
    const drop = ids.find(candidate => shown.has(candidate) && !pinned.includes(candidate));
    if (drop === undefined) break;
    shown.delete(drop);
    shown.add(id);
  }
  return ids.filter(id => shown.has(id));
}

/** The tile one step left (-1) or right (+1) of `currentId`, Original first, wrapping; for `[` / `]` wherever they are bound. */
export function askVersionsNeighbour(ids: readonly string[], currentId: string | null, step: -1 | 1): string {
  const tiles = [ASK_VERSION_ORIGINAL_ID, ...ids];
  const index = currentId === null ? -1 : tiles.indexOf(currentId);
  if (index < 0) return step > 0 ? (tiles[1] ?? ASK_VERSION_ORIGINAL_ID) : tiles[tiles.length - 1]!;
  return tiles[(index + step + tiles.length) % tiles.length]!;
}

/**
 * Selection for a strip whose caller only knows which versions exist. The list is reconciled during render, not in
 * an effect, so the frame a version arrives in already has the right `selectedId` and the photo never flashes it.
 */
export function useAskVersionsSelection(ids: readonly string[]): Readonly<{
  selectedId: string | null; newIds: readonly string[]; select: (id: string) => void; seen: (id: string) => void;
}> {
  const [state, setState] = useState<AskVersionsSelection>(() => askVersionsReducer(ASK_VERSIONS_EMPTY, { type: 'sync', ids }));
  const synced = askVersionsReducer(state, { type: 'sync', ids });
  if (synced !== state) setState(synced);
  return {
    selectedId: synced.selectedId,
    newIds: synced.newIds,
    select: id => setState(current => askVersionsReducer(current, { type: 'select', id })),
    seen: id => setState(current => askVersionsReducer(current, { type: 'seen', id })),
  };
}
