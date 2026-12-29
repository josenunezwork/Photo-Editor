/**
 * Local-only record of project and photo entries a person removed from Recents.
 * Stored as `{ [workId]: dismissedAt }` under `gimpshop.hiddenRecentWork.v1` so
 * taking a project photo out of Recents never deletes or edits the project, its
 * tile snapshot, its versions, or Cloud backup; opening or saving the photo again
 * advances its timestamp past `dismissedAt` and brings it back naturally.
 */

import { storedEntries } from '@/lib/platform/storedList';

const HIDDEN_RECENT_WORK_KEY = 'gimpshop.hiddenRecentWork.v1';
const MAX_HIDDEN_RECENT_WORK = 64;

export type HiddenRecentWorkMap = Readonly<Record<string, number>>;

const newest = (entries: [string, number][], most: number) => entries.sort((a, b) => b[1] - a[1]).slice(0, most);
const hidden = storedEntries<number>({
  key: HIDDEN_RECENT_WORK_KEY, strict: true,
  entry: at => typeof at === 'number' && Number.isFinite(at) ? at : null,
  tidy: entries => entries.length > MAX_HIDDEN_RECENT_WORK ? newest(entries, MAX_HIDDEN_RECENT_WORK) : entries,
});

/** Stable snapshot for `useSyncExternalStore`. */
export const getHiddenRecentWorkSnapshot: () => HiddenRecentWorkMap = hidden.read;
export const subscribeHiddenRecentWork = hidden.subscribe;

/** True when `id` was removed from Recents at or after its current timestamp `at`. */
export function isRecentWorkHidden(hidden: HiddenRecentWorkMap | undefined, id: string, at: number): boolean {
  if (!hidden) return false;
  const dismissedAt = hidden[id];
  return typeof dismissedAt === 'number' && dismissedAt >= at;
}

/**
 * Records that `id` (at timestamp `at`) was removed from Recents. Returns false
 * if browser storage refused to read or write, leaving the entry visible.
 */
export function hideRecentWork(id: string, at: number): boolean {
  if (!Number.isFinite(at)) return false;
  // The newly hidden id always has a place, so hiding an older photo never evicts itself.
  return hidden.change(({ [id]: before = -Infinity, ...others }) =>
    Object.fromEntries([[id, Math.max(before, at)], ...newest(Object.entries(others), MAX_HIDDEN_RECENT_WORK - 1)])).stored;
}
