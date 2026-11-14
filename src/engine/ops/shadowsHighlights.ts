import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { numberParam } from './curveMath';

/** Zero means image-relative sigma; explicit radii remain source-pixel distances. */
export function shadowsHighlightsRadius(node: AdjustmentNode, width: number, height: number): number {
  const radius = numberParam(node, 'radius', 0);
  return Math.max(0.1, Math.min(1500, radius <= 0 ? Math.min(width, height) * 0.05 : radius));
}
