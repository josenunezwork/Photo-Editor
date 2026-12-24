import type { EditorCommandParamSpec, EditorCommandParamValue, EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { WHOLE_LAYER_FILTER_PARAMS } from '@/lib/wholeLayerFilterParams';

/**
 * The values last applied for each whole-layer filter in this session, so reopening a filter dialog
 * starts where the person left off. Held in memory only: nothing is stored, and recipes and headless
 * commands keep resolving their own parameters from the table defaults.
 */
const applied = new Map<string, EditorCommandParameters>();

/** Whether a value still fits its parameter, so a stale or foreign value never reaches the filter. */
function fits(spec: EditorCommandParamSpec, value: EditorCommandParamValue | undefined): boolean {
  switch (spec.kind) {
    case 'number': return typeof value === 'number' && Number.isFinite(value) && value >= spec.min && value <= spec.max;
    case 'boolean': return typeof value === 'boolean';
    case 'enum': return typeof value === 'string' && spec.options.includes(value);
    case 'color': return typeof value === 'string' && /^#[0-9a-f]{6}$/u.test(value);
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

/** The values a filter dialog opens with: its defaults, overlaid with what was last applied for it. */
export function resolveInitialPhotoActionValues(method: string, remembered: EditorCommandParameters | undefined): EditorCommandParameters {
  return { ...(WHOLE_LAYER_FILTER_PARAMS[method]?.defaults ?? {}), ...(remembered ? ownValues(method, remembered) : {}) };
}

/** Records the values a filter was just applied with. Cancel never calls this. */
export function rememberPhotoActionValues(method: string, values: EditorCommandParameters): void {
  if (!WHOLE_LAYER_FILTER_PARAMS[method]) return;
  applied.set(method, ownValues(method, values));
}

/** What was last applied for this filter, merged over its defaults; null when nothing was applied yet. */
export function rememberedPhotoActionValues(method: string): EditorCommandParameters | null {
  const remembered = applied.get(method);
  return remembered ? resolveInitialPhotoActionValues(method, remembered) : null;
}

/** Forgets every remembered filter value (tests). */
export function forgetPhotoActionValues(): void {
  applied.clear();
}

/**
 * Apply closes the dialog before the full-size work starts. Its preview stays on the photo meanwhile, so the person
 * never sees the old picture come back between the two. `end` must run however the work ends.
 */
let applying = false;
const applyEnds = new Set<() => void>();

export function beginPhotoActionApply(): void {
  applying = true;
}

export function endPhotoActionApply(): void {
  applying = false;
  for (const settle of [...applyEnds]) settle();
  applyEnds.clear();
}

/** Runs `settle` once when the apply in progress ends; false, and never, when none is in progress. */
export function whenPhotoActionApplyEnds(settle: () => void): boolean {
  if (applying) applyEnds.add(settle);
  return applying;
}
