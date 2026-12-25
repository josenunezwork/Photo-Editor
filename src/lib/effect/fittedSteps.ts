import { opDisplayLabel, opFindsItsArea } from '@/engine/ops/registry';
import type { AdjustmentNode } from '@/model/AdjustmentNode';

/**
 * Steps that were fitted to what one photo shows (`OpDefinition.findsItsArea`). On another photo their area lies in the
 * wrong place, and without it they cover everything, so whatever carries steps to another photo leaves them out and says so.
 */
export const fittedStepLabels = (effects: readonly AdjustmentNode[]): string[] =>
  [...new Set(effects.filter(({ enabled, type }) => enabled && opFindsItsArea(type)).map(({ type }) => opDisplayLabel(type)))];

/** The same list when none of them is fitted. */
export const withoutFittedSteps = (effects: AdjustmentNode[]): AdjustmentNode[] =>
  (effects.some(({ type }) => opFindsItsArea(type)) ? effects.filter(({ type }) => !opFindsItsArea(type)) : effects);

/** Said where steps are copied or given. */
export const fittedLeftOutText = (labels: readonly string[]): string =>
  `${labels.join(', ')} stays behind: it fits the skin of this photo only. Add it on each photo`;

/** Said where a layer got another picture. */
export const fittedTakenOffText = (labels: readonly string[]): string =>
  `${labels.join(', ')} was fitted to the old photo and came off. Add it again to find the skin here.`;
