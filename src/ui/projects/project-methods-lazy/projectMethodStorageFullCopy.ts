/**
 * Words for photos a run could not prepare because prepared results filled their room on this device, and for
 * freeing the room that stopped runs hold.
 *
 * Contract: nothing here names an action the screen does not offer. The other-runs fix line points at Free…,
 * which the group shows only when stopped runs hold something to free; when this run filled its own limit,
 * `fixThisRun` says so without blaming other runs.
 */
import { countNoun } from '@/lib/shell/copyFormat';

/** Same units as the storage-limit reason, so the button and the reason agree on the size. */
export function formatPreparedResultBytes(bytes: number): string {
  const gigabytes = bytes / 1024 ** 3;
  return gigabytes >= 0.1 ? `${gigabytes.toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;
}

export const PROJECT_METHOD_STORAGE_FULL_GROUP = Object.freeze({
  title: 'Not prepared: no room left',
  fix: 'Prepared results from other runs filled the room on this device. These photos and their originals are unchanged.',
  fixThisRun: 'Prepared results from this run filled the room on this device. These photos and their originals are unchanged.',
});

export const PROJECT_METHOD_STORAGE_RELEASE_COPY = Object.freeze({
  /** "Free 1.9 GB from 2 stopped runs". */
  free: (bytes: number, runs: number) => `Free ${formatPreparedResultBytes(bytes)} from ${countNoun(runs, 'stopped run')}`,
  freeing: 'Freeing space…',
  /** The button's tooltip: what is lost, so the size is never the only thing a person reads before deleting. */
  freeHelp: 'Removes prepared results that stopped runs never kept. Kept photos and originals are not touched. A new run prepares those photos again.',
  freed: (bytes: number) => `Freed ${formatPreparedResultBytes(bytes)}. Run the look again on these photos to prepare them.`,
  failed: 'Couldn’t free space. Nothing was removed. Try again in a moment.',
});
