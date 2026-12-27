/**
 * Where a person stops complaining about a merged stack, set by inspecting all 16 non-stopped
 * work-half inspection strips (plus the 5 stopped cases) from bad to good before taking the
 * baseline count:
 * - Exposure: 07 static/moving brackets showed triple ghosts (ghost 34..73), dark gray skies/walls
 *   (contrast 0.65..0.73), and heavy local edge halos/tone reversals (halo 21..60, rimWide 13..31).
 * - Focus: 07-focus-desk-lamp2 (halo 3.5, rimWide 11.2, edges 0.88, worstPatch 0.66) is clean
 *   enough to leave; 11-focus-cat-vase-24mp (rimWide 14.5, worstPatch 0.35) and worse all show
 *   obvious bokeh halos, soft patches, or doubled depth edges.
 * - Night: 15 & 16 left strong grain/blotches (~4.6..5.0 from ~7.1..7.2, barely reduced) and
 *   shake blur (edges 0.12); real 6..12-shot averaging must cut flat grain/blotches by >=42%.
 */
import type { StackCase } from './stacksCases';
import type { StackReading } from './stacksMeasure';

/** Returns the first plain-word complaint a person would have, or null when they would leave it. */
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
  // Night burst (`less-noise`).
  if (now.doubleEdge > 10) return 'doubled edges';
  if (now.edges < 0.70 || now.worstPatch < 0.50) return 'soft from shake';
  if (now.grain > before.grain * 0.58 || now.grain > 4.5) return 'noise not down';
  if (now.blotches > before.blotches * 0.60 && now.blotches > 3.0) return 'color blotches left';
  if (now.chroma > 4.5 || now.light > 5.5) return 'color shift';
  return null;
}
