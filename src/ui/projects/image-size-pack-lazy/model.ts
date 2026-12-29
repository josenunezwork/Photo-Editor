import { LIMITS, targetReason, type Outcome, type Target } from '@/lib/export/pngSizePack/contract';
import type { PackState } from '@/lib/export/pngSizePack/session';

export interface TargetDraft { name: string; width: string; height: string }
export type TargetField = keyof TargetDraft;
export type TargetError = 'name' | 'duplicate-name' | 'dimension' | 'duplicate-dimensions';
export const toTargets = (drafts: TargetDraft[]): Target[] => drafts.map(t => ({ name: t.name, width: Number(t.width), height: Number(t.height) }));
export function targetErrors(drafts: TargetDraft[]): Partial<Record<TargetField, TargetError>>[] {
  const targets = toTargets(drafts);
  return targets.map(target => {
    if (!targetReason(target, targets)) return {};
    const errors: Partial<Record<TargetField, TargetError>> = {};
    if (!target.name.trim() || target.name.length > 80 || /[\u0000-\u001f\u007f]/u.test(target.name)) errors.name = 'name';
    else if (targets.filter(t => t.name.trim().toLowerCase() === target.name.trim().toLowerCase()).length > 1) errors.name = 'duplicate-name';
    for (const field of ['width', 'height'] as const) {
      if (!Number.isSafeInteger(target[field]) || target[field] < 1 || target[field] > LIMITS.targetSide) errors[field] = 'dimension';
    }
    if (target.width * target.height > LIMITS.targetPixels) errors.width = errors.height = 'dimension';
    if (!errors.width && !errors.height && targets.filter(t => t.width === target.width && t.height === target.height).length > 1) errors.width = errors.height = 'duplicate-dimensions';
    return errors;
  });
}
/** How many of these copies one run keeps, at most: `processPack` sets this much aside for each and passes over one that no longer fits. */
export function copiesWithRoom(photos: number, targets: readonly Target[]): number {
  const pixels = targets.map(target => target.width * target.height);
  let room = LIMITS.retainedBytes - 4 * Math.max(0, ...pixels), copies = 0;
  for (let photo = 0; photo < photos; photo++) for (const size of pixels) {
    if (5 * size + 65_536 <= room) { room -= 5 * size + 65_536; copies++; }
  }
  return copies;
}
export interface Selection { binding: string; keys: string[] }
export const outputKey = (row: Outcome): string => JSON.stringify([row.id, row.hash]);
// The complete settled result set is part of selection authority, including held rows.
export function resultBinding(state: PackState): string | null {
  if (state.running || !state.outcomes.length || state.outcomes.some(row => row.state === 'pending')) return null;
  return JSON.stringify([state.generation, state.outcomes.map(row => [row.id, row.state, row.hash, row.sourceHash, row.filename, row.target, row.bytes?.length])]);
}
export const readyRows = (state: PackState): Outcome[] => resultBinding(state) === null ? [] : state.outcomes.filter(row => row.state === 'ready' && !!row.hash && !!row.filename && !!row.bytes);
/** Before anyone ticks or unticks (`null`), every ready copy the person asked for is selected; a selection made for other results is empty. */
export const selectedOutputs = (state: PackState, selection: Selection | null): Outcome[] => {
  if (!selection) return readyRows(state);
  return selection.binding === resultBinding(state) ? readyRows(state).filter(row => selection.keys.includes(outputKey(row))) : [];
};
