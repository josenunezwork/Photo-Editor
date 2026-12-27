import type { OpCategory } from '@/engine/ops/registry';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';

/**
 * The Layer ▸ Add to Photo adjustment-layer rows, kept in one place so `layerMenu.ts` and
 * `commandValues/adjustments.ts` derive the same command ids.
 */
export const ADJUSTMENT_LAYER_MENU_ROWS: readonly { readonly label: string; readonly type: AdjustmentOpType }[] = Object.freeze([
  Object.freeze({ label: 'New Curves Adjustment Layer', type: 'curves' }),
  Object.freeze({ label: 'New Levels Adjustment Layer', type: 'levels' }),
  Object.freeze({ label: 'New Exposure Adjustment Layer', type: 'exposure' }),
  Object.freeze({ label: 'New Hue-Saturation Adjustment Layer', type: 'hue-saturation' }),
  Object.freeze({ label: 'New White Balance Adjustment Layer', type: 'color-temperature' }),
]);

/** The origin menu (`Image` or `Filter`) that owns an adjustment's registered command id. */
export function adjustmentOriginMenu(category: OpCategory): 'Image' | 'Filter' {
  return category === 'Tone' || category === 'Color' ? 'Image' : 'Filter';
}
