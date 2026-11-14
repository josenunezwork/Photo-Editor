import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { numberParam } from './curveMath';

/** Zero means image-relative sigma; explicit radii remain source-pixel distances. */
export function shadowsHighlightsRadius(node: AdjustmentNode, width: number, height: number): number {
  const radius = numberParam(node, 'radius', 0);
  return Math.max(0.1, Math.min(1500, radius <= 0 ? Math.min(width, height) * 0.05 : radius));
}

/** Neutral correction must retain the source texture, including its sampling behavior. */
export function isNeutralShadowsHighlights(node: AdjustmentNode): boolean {
  return node.type === 'shadows-highlights' && numberParam(node, 'shadows', 0) === 0
    && numberParam(node, 'highlights', 0) === 0;
}
