import type { StackCase } from './stacksCases';
import type { StackReading } from './stacksMeasure';

export function stackComplaint(one: StackCase, before: StackReading, now: StackReading): string | null {
  if (one.kind === 'exposure') {
    if (one.exposure?.moving && now.ghostMove > 22) return 'moving ghost';
    if (now.doubleEdge > 12) return 'doubled edges';
    if (now.halo > 14 || now.rimWide > 16) return 'light rim along edges';
    if (now.contrast < 0.78) return 'gray, flat look';
    if (now.edges < 0.65 || now.worstPatch < 0.45) return 'soft patch';
    if (now.chroma > 8 || now.satRatio < 0.75 || now.satRatio > 1.35) return 'color shift';
    if (now.grain > Math.max(3.5, before.grain * 0.95)) return 'noise not down';
    return null;
  }
  if (one.kind === 'focus') {
    if (now.doubleEdge > 10) return 'doubled edges';
    if (now.halo > 10 || now.rimWide > 13.5) return 'rim along depth edges';
    if (now.worstPatch < 0.52 || now.edges < 0.72) return 'soft patch';
    if (now.chroma > 5 || now.satRatio < 0.85 || now.satRatio > 1.18) return 'color shift';
    return null;
  }
  if (now.doubleEdge > 10) return 'doubled edges';
  if (now.edges < 0.70 || now.worstPatch < 0.50) return 'soft from shake';
  if (now.grain > before.grain * 0.58 || now.grain > 4.5) return 'noise not down';
  if (now.blotches > before.blotches * 0.60 && now.blotches > 3.0) return 'color blotches left';
  if (now.chroma > 4.5 || now.light > 5.5) return 'color shift';
  return null;
}
