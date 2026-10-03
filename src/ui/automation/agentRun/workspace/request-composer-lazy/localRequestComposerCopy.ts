import { countNoun } from '@/lib/shell/copyFormat';

export const LOCAL_REQUEST_DRAFT_COPY = Object.freeze({
  choose: 'Add an edit',
  choosePlaceholder: 'Choose an operation…',
  empty: 'Choose an operation to begin. Each operation can appear once.',
  limit: 'The request has reached its seven-edit limit. Remove an edit to add another.',
  up: 'Up',
  down: 'Down',
  remove: 'Remove',
  preview: 'Generated Request',
  original: 'Current Goal to Replace',
  use: 'Use This Request',
  replace: 'Replace Goal with This Request',
  invalid: 'Finish every number within its shown range before using this request.',
  representation: 'A number requires exponent notation in its native numeric spelling. Choose another value within the shown range that can be written as a plain decimal; this composer cannot admit exponent notation.',
  emptyRequest: 'Add at least one edit before using this request.',
  refused: 'The local planner cannot admit this complete request. Adjust its values or remove an edit; no partial request will be inserted.',
  noOp: 'An edit would be refused as a no-op. Change its values or remove it.',
  composing: 'Finish entering the current number before using this request.',
  sharpen: 'Sharpen uses the native default strength. This request can specify radius and threshold; strength is not supported by the local request grammar.',
  noFields: 'This operation has no numeric parameters.',
  previewUnavailable: 'The complete request appears here once every numeric field is valid.',
});

export const localRequestCountCopy = (count: number): string => `${countNoun(count, 'edit')} of 7`;
export const localRequestPositionCopy = (label: string, index: number): string => `${index + 1}. ${label}`;
export const localRequestMoveCopy = (label: string, direction: 'up' | 'down'): string => `Move ${label} ${direction}`;
export const localRequestRemoveCopy = (label: string): string => `Remove ${label}`;
export const localRequestRangeCopy = (min: number, max: number, suffix = ''): string => `${min} to ${max}${suffix}`;
export const localRequestMovedCopy = (label: string, position: number): string => `${label} moved to position ${position + 1}.`;
export const localRequestRemovedCopy = (label: string): string => `${label} removed from the request.`;
export const localRequestAddedCopy = (label: string): string => `${label} added to the request.`;

export function localRequestClauseCopy(operation: string, effect: boolean, bindings: readonly string[]): string {
  const article = /^[aeiou]/u.test(operation) ? 'an' : 'a';
  // Semicolons separate numeric bindings without creating native clause boundaries.
  return `Add ${article} ${operation} ${effect ? 'effect' : 'adjustment'} to the whole image${bindings.length ? ` with ${bindings.join('; ')}` : ''}.`;
}
