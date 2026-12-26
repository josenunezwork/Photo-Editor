import type { EditorCommandParameters, EditorCommandParamValue } from '@/lib/automation/recipe/editorCommands';
import { WHOLE_LAYER_FILTER_PARAMS } from '@/lib/wholeLayerFilterParams';

/** Reads a number parameter, falling back to the table default. Total by construction. */
export function numberParam(
  method: string,
  params: EditorCommandParameters,
  name: string,
): number {
  const value = params[name];
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const fallback = WHOLE_LAYER_FILTER_PARAMS[method]?.defaults[name];
  return typeof fallback === 'number' ? fallback : 0;
}

/** Reads a boolean parameter, falling back to the table default. */
export function booleanParam(
  method: string,
  params: EditorCommandParameters,
  name: string,
): boolean {
  const value = params[name];
  if (typeof value === 'boolean') return value;
  return WHOLE_LAYER_FILTER_PARAMS[method]?.defaults[name] === true;
}

/** Reads an enum parameter, falling back to the table default. */
export function enumParam(
  method: string,
  params: EditorCommandParameters,
  name: string,
): string {
  const value = params[name];
  if (typeof value === 'string' && value.length > 0) return value;
  const fallback = WHOLE_LAYER_FILTER_PARAMS[method]?.defaults[name];
  return typeof fallback === 'string' ? fallback : '';
}

/**
 * Resolves one filter's parameters against its descriptors, on the main thread, before anything
 * crosses to the Worker.
 *
 * This is the "validated parameters" half of the worker request contract. Three properties:
 *
 * 1. **Total.** Every parameter the descriptor declares is present in the result, with the
 *    descriptor's default substituted for anything absent, mistyped or non-finite. That is exactly
 *    what the per-call `numberParam(method, params, name)` fallback used to do inside each kernel;
 *    it now happens once, here, so the Worker bundle does not have to carry a second copy of the
 *    descriptor table.
 * 2. **Closed.** Only declared names survive. An undeclared key a caller invented is dropped
 *    rather than forwarded, so the message that crosses the boundary is exactly the closed scalar
 *    vocabulary `EditorCommandParamSpec` defines — no free text, no identifiers, no paths.
 * 3. **Cloneable.** Every surviving value is a `number`, `boolean` or `string`, so
 *    `structuredClone` cannot fail and nothing carrying identity or authority can be smuggled
 *    through a parameter.
 *
 * One undeclared name passes: `savedKernel`, and only with the value the table's `savedDefaults` holds. It keeps a
 * saved recipe on the kernel it was saved with.
 *
 * `equalizeImage` declares no parameters and therefore resolves to `{}` — the same empty record
 * its kernel has always been handed.
 */
export function resolveWholeLayerFilterParams(
  method: string,
  params: EditorCommandParameters,
): EditorCommandParameters {
  const table = WHOLE_LAYER_FILTER_PARAMS[method];
  if (!table) return {};

  const resolved: Record<string, EditorCommandParamValue> = {};
  for (const spec of table.params) {
    if (spec.kind === 'boolean') {
      resolved[spec.name] = booleanParam(method, params, spec.name);
    } else if (spec.kind === 'number') {
      resolved[spec.name] = numberParam(method, params, spec.name);
    } else {
      // `enum` and `color` are both read as strings, and both fall back to the table default.
      resolved[spec.name] = enumParam(method, params, spec.name);
    }
  }
  const savedKernel = table.savedDefaults?.savedKernel;
  if (savedKernel !== undefined && params.savedKernel === savedKernel) resolved.savedKernel = savedKernel;
  return resolved;
}
