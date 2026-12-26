import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { areaGrid, type AreaGrid, type AreaWindow } from './areaLightness';
import { numberParam } from './curveMath';
import { usesAreaStoppingAtEdges } from './registry';

/** Zero means image-relative sigma; explicit radii remain source-pixel distances. */
export function shadowsHighlightsRadius(node: AdjustmentNode, width: number, height: number): number {
  const radius = numberParam(node, 'radius', 0);
  return Math.max(0.1, Math.min(1500, radius <= 0 ? Math.min(width, height) * 0.05 : radius));
}

/** The grid on which a node looks up how light its area is; null where it goes by the plain blur. */
export function shadowsHighlightsGrid(node: AdjustmentNode, width: number, height: number, window: AreaWindow | null = null): AreaGrid | null {
  return usesAreaStoppingAtEdges(node.params) ? areaGrid(shadowsHighlightsRadius(node, width, height), width, height, window) : null;
}

/** Neutral correction must retain the source texture, including its sampling behavior. */
export function isNeutralShadowsHighlights(node: AdjustmentNode): boolean {
  return node.type === 'shadows-highlights' && numberParam(node, 'shadows', 0) === 0
    && numberParam(node, 'highlights', 0) === 0;
}
