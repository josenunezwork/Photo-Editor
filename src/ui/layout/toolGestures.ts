import type { LassoMode, TransformMode } from '@/model/EditorValueTypes';

export interface ToolGestureContext {
  readonly hasSelection: boolean;
  readonly lassoMode?: LassoMode;
  readonly steady?: boolean;
  readonly transformMode?: TransformMode;
  readonly healSampled?: boolean;
  readonly readyShapeArmed?: boolean;
}

/**
 * The first thing to do, out of a tool's full hint: everything before its first ";" or sentence end. The rest is a
 * row behind "?". Never give this a refusal: the words after the break are often how to get out of it.
 */
export function leadingGesture(hint: string): string {
  return hint.split(/;|\.(?=\s)/, 1)[0]!.replace(/\.$/, '');
}
