import type { EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';

/**
 * The worker's parameter readers. **Table-free, and that is the point.**
 *
 * These are the `@/lib/wholeLayerFilterParams` readers with their descriptor-table fallback
 * removed, because the caller now hands the worker a record in which every declared parameter is
 * already present and already the right type — see `resolveWholeLayerFilterParams` in
 * `wholeLayerFilterResolvedParams.ts`, which the main thread applies before anything is posted.
 *
 * WHY THE FALLBACK MOVED TO THE BOUNDARY. `wholeLayerFilterRegistry.ts` now lives inside the
 * Worker bundle, which Vite builds in a separate Rollup pass sharing no chunk with the main graph.
 * Anything it imports is a *second copy* of those bytes, charged in full to the non-Agent
 * on-demand aggregate — which had 1.12 kB of headroom against a 13.59 kB worker. Importing the
 * descriptor module would have duplicated all 22 filters' ranges, enum option lists, command ids
 * and the History-label formatter; even a defaults-only duplicate measured 0.35 kB gzip, and
 * duplicated data can drift. Resolving once, on the side that already holds the authoritative
 * table, duplicates nothing.
 *
 * WHAT PROTECTS THE PROPERTY THAT RUNNING WITH NO PARAMETERS RUNS AT DEFAULTS.
 * `wholeLayerFilterResolvedParams.test.ts` asserts two things over all 22 filters: that
 * `resolveWholeLayerFilterParams(method, {})` deep-equals the descriptor defaults, and — by
 * recording every key each `process` actually reads — that no kernel reads a name the descriptor
 * does not declare. The second is a guarantee the previous arrangement did not have: a typo'd
 * parameter name used to silently fall back to `0` with nothing to notice it.
 *
 * The final `0` / `false` / `''` are therefore unreachable in production. They are kept, rather
 * than throwing, because a kernel is not the place to discover a contract violation: a filter that
 * ran with a zero radius is recoverable by Undo, and the shape guards above it are what fail loud.
 */

/** Reads a number parameter from an already-resolved record. */
export function numberParam(params: EditorCommandParameters, name: string): number {
  const value = params[name];
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/** Reads a boolean parameter from an already-resolved record. */
export function booleanParam(params: EditorCommandParameters, name: string): boolean {
  return params[name] === true;
}

/** Reads an enum parameter from an already-resolved record. */
export function enumParam(params: EditorCommandParameters, name: string): string {
  const value = params[name];
  return typeof value === 'string' && value.length > 0 ? value : '';
}
