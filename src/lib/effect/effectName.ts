import { hasOp, opDisplayLabel } from '@/engine/ops/registry';
import type { AdjustmentNode } from '@/model/AdjustmentNode';

type NamedNode = Pick<AdjustmentNode, 'params' | 'type'>;

const MATCH_COLOR = 'Match Color';
const TITLE_START = MATCH_COLOR + ' · ';
/** Match Color keeps its colors as a 3D LUT; the id it stores that under tells it from a LUT file the person opened. */
export const MATCH_COLOR_LUT_ID = 'match-lut';
/** Scene-light LUT created by Add from Another Photo; keeps the Match Color prefix while allowing one-click Match again. */
export const PLACED_LIGHT_LUT_ID = 'match-lut-placed';

export function madeByMatchColor({ params, type }: NamedNode): boolean {
  return type === '3d-lut' && typeof params.assetId === 'string' && params.assetId.startsWith(MATCH_COLOR_LUT_ID + '-');
}

export function madeByPlacedLight({ params, type }: NamedNode): boolean {
  return type === '3d-lut' && typeof params.assetId === 'string' && params.assetId.startsWith(PLACED_LIGHT_LUT_ID + '-');
}

export const matchColorLutTitle = (reference: string): string => TITLE_START + reference;

/** The photo or layer the colors came from, out of the title above. */
export const matchedReference = (title: string): string => title.startsWith(TITLE_START) ? title.slice(TITLE_START.length) : title;

/** What the person knows this adjustment by: the command that made it, or else the adjustment's own name. */
export function effectName(node: NamedNode): string {
  if (madeByMatchColor(node)) return MATCH_COLOR;
  return hasOp(node.type) ? opDisplayLabel(node.type) : node.type;
}
