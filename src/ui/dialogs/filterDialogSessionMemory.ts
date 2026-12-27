import type { EditorCommandParamSpec, EditorCommandParamValue, EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { WHOLE_LAYER_FILTER_PARAMS } from '@/lib/wholeLayerFilterParams';

import { filterStartValues, growMarks } from './filterPatternSize';

/**
 * The values last applied for each whole-layer filter in this session, so reopening a filter dialog
 * starts where the person left off. Held in memory only: nothing is stored, and recipes and headless
 * commands keep resolving their own parameters from the table defaults.
 */
const applied = new Map<string, { readonly growth: number; readonly values: EditorCommandParameters }>();

/** Whether a value still fits its parameter, so a stale or foreign value never reaches the filter. */
function fits(spec: EditorCommandParamSpec, value: EditorCommandParamValue | undefined): boolean {
  switch (spec.kind) {
    case 'number': return typeof value === 'number' && Number.isFinite(value) && value >= spec.min && value <= spec.max;
    case 'boolean': return typeof value === 'boolean';
    case 'enum': return typeof value === 'string' && spec.options.includes(value);
    case 'color': return typeof value === 'string' && /^#[0-9a-f]{6}$/u.test(value);
    // No filter takes words.
    case 'text': return false;
  }
}

/** Keeps only this filter's own parameters, each still within what its table declares. */
function ownValues(method: string, values: EditorCommandParameters): EditorCommandParameters {
  const kept: Record<string, EditorCommandParamValue> = {};
  for (const spec of WHOLE_LAYER_FILTER_PARAMS[method]?.params ?? []) {
    const value = values[spec.name];
    if (value !== undefined && fits(spec, value)) kept[spec.name] = value;
  }
  return kept;
}

/** Records the values a filter was just applied with, and how large marks stood on that photo. Cancel never calls this. */
export function rememberFilterDialogValues(method: string, values: EditorCommandParameters, growth = 1): void {
  if (!WHOLE_LAYER_FILTER_PARAMS[method]) return;
  applied.set(method, { growth, values: ownValues(method, values) });
}

/** What was last applied for this filter, its marks as large on this photo as they were on that one; null when nothing was applied yet. */
export function rememberedFilterDialogValues(method: string, growth = 1): EditorCommandParameters | null {
  const remembered = applied.get(method);
  return remembered ? { ...filterStartValues(method, growth), ...growMarks(method, remembered.values, growth / remembered.growth) } : null;
}

/** Forgets every remembered filter value (tests). */
export function forgetFilterDialogValues(): void {
  applied.clear();
}

/**
 * Apply closes the dialog before the full-size work starts. Its preview stays on the photo meanwhile, so the person
 * never sees the old picture come back between the two. `end` must run however the work ends.
 */
let applying = false;
const applyEnds = new Set<() => void>();

export function beginFilterApply(): void {
  applying = true;
}

export function endFilterApply(): void {
  applying = false;
  for (const settle of [...applyEnds]) settle();
  applyEnds.clear();
}

/** Runs `settle` once when the apply in progress ends; false, and never, when none is in progress. */
export function whenFilterApplyEnds(settle: () => void): boolean {
  if (applying) applyEnds.add(settle);
  return applying;
}
