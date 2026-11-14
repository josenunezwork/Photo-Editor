import type { AdjustmentNode } from '@/model/AdjustmentNode';

/** Ask amounts use a 1500 px reference edge; native nodes retain full document pixel units. */
export function scaleCreativeAssignmentNodeV1(node: AdjustmentNode, scale: number): void {
  const fields: Readonly<Record<string, readonly string[]>> = {
    'gaussian-blur': ['stdDevX', 'stdDevY'], sharpen: ['stdDev'], clarity: ['radius'],
    glow: ['radius'], 'film-grain': ['size'], 'shadows-highlights': ['radius'],
  };
  for (const field of fields[node.type] ?? []) {
    const value = node.params[field];
    if (typeof value === 'number') node.params[field] = value * scale;
  }
}
