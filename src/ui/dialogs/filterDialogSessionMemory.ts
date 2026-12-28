import type { EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { WHOLE_LAYER_FILTER_PARAMS } from '@/lib/wholeLayerFilterParams';

import { filterStartValues, growMarks } from './filterPatternSize';

/**
 * The values last applied for each whole-layer filter in this session, so reopening a filter dialog
 * starts where the person left off. Held in memory only: nothing is stored, and recipes and headless
 * commands keep resolving their own parameters from the table defaults.
 */
type RememberedEntry = { readonly growth: number; readonly values: EditorCommandParameters };
const applied = new Map<string, RememberedEntry>();
let lastRemembered: { readonly method: string; readonly previous: RememberedEntry | undefined } | null = null;
let applyRollback: { readonly method: string; readonly previous: RememberedEntry | undefined } | null = null;

/** Records the values (`ownFilterValues`) a filter was just applied with, and how large marks stood on that photo. Cancel never calls this. */
export function rememberFilterDialogValues(method: string, values: EditorCommandParameters, growth = 1): void {
  if (!WHOLE_LAYER_FILTER_PARAMS[method]) return;
  lastRemembered = { method, previous: applied.get(method) };
  applied.set(method, { growth, values });
}

/** What was last applied for this filter, its marks as large on this photo as they were on that one; null when nothing was applied yet. */
export function rememberedFilterDialogValues(method: string, growth = 1): EditorCommandParameters | null {
  const remembered = applied.get(method);
  return remembered ? { ...filterStartValues(method, growth), ...growMarks(method, remembered.values, growth / remembered.growth) } : null;
}

/** Forgets every remembered filter value (tests). */
export function forgetFilterDialogValues(): void {
  applied.clear();
  lastRemembered = null;
  applyRollback = null;
}

/**
 * Apply closes the dialog before the full-size work starts. Its preview stays on the photo meanwhile, so the person
 * never sees the old picture come back between the two. `end` must run however the work ends.
 */
let applying = false;
const applyEnds = new Set<() => void>();

export function beginFilterApply(): void {
  applying = true;
  applyRollback = lastRemembered;
  lastRemembered = null;
}

export function endFilterApply(appliedOk = true): void {
  applying = false;
  if (!appliedOk && applyRollback) {
    if (applyRollback.previous) applied.set(applyRollback.method, applyRollback.previous);
    else applied.delete(applyRollback.method);
  }
  applyRollback = null;
  for (const settle of [...applyEnds]) settle();
  applyEnds.clear();
}

/** Runs `settle` once when the apply in progress ends; false, and never, when none is in progress. */
export function whenFilterApplyEnds(settle: () => void): boolean {
  if (applying) applyEnds.add(settle);
  return applying;
}
