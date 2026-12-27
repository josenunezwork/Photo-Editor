import type { EditorCommandParamSpec, EditorCommandParamValue, EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { WHOLE_LAYER_FILTER_PARAMS } from '@/lib/wholeLayerFilterParams';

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
export function ownFilterValues(method: string, values: EditorCommandParameters): EditorCommandParameters {
  const kept: Record<string, EditorCommandParamValue> = {};
  for (const spec of WHOLE_LAYER_FILTER_PARAMS[method]?.params ?? []) {
    const value = values[spec.name];
    if (value !== undefined && fits(spec, value)) kept[spec.name] = value;
  }
  return kept;
}
