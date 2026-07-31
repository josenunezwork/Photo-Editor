import type { EffectDropPosition } from '@/model/EditorValueTypes';

/** Direction of a keyboard-driven Move Up / Move Down within an effect or layer-style stack. */
export type StackMoveDirection = 'up' | 'down';

/** The adjacent-sibling drop target that reproduces a one-step keyboard move. */
export interface StackMove {
  readonly targetId: string;
  readonly position: EffectDropPosition;
}

/**
 * Resolve the reorder arguments for moving the item at `index` one step in `direction`.
 *
 * Returns the adjacent sibling id plus the drop `position` to feed into the existing
 * `reorderEffect` / `reorderLayerStyle` store actions, or `null` when the item is already
 * at the corresponding stack boundary (so the Move button should be disabled).
 */
export function stackMoveTarget(
  ids: readonly string[],
  index: number,
  direction: StackMoveDirection,
): StackMove | null {
  if (index < 0 || index >= ids.length) {
    return null;
  }

  if (direction === 'up') {
    const targetId = ids[index - 1];
    return targetId === undefined ? null : { targetId, position: 'above' };
  }

  const targetId = ids[index + 1];
  return targetId === undefined ? null : { targetId, position: 'below' };
}
