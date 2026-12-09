import type { MatteExpr, PartAtlas, PartRef, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { collectMatteRefs } from '@/lib/automation/generalImage/matteExpr';

/**
 * The frame the missed-sibling read (`missedSiblingHotspots.ts`) may not search, on the atlas's working grid:
 *
 * - every part the layer's `protect` names and every edge-protected part, and
 * - every other grounded part that shares no pixel with the removal matte.
 *
 * The second rule is what tells a kept object from the surface the instances lie on without a noun list: the table
 * the crumbs sit on overlaps the crumb matte and stays searchable; the mug beside them does not and is masked. A
 * part the matte only touches is treated as surface, so leftovers on it are still reported (the conservative side
 * is the other one: a surface part with no removed instance on it is masked and its leftovers go unreported).
 */
export function missedSiblingProtectedFrame(
  atlas: PartAtlas, protect: MatteExpr | undefined, matte: Pick<ResolvedMatte, 'roi' | 'alpha'>,
): Uint8Array {
  const { width, height } = atlas.workingSize;
  const frame = new Uint8Array(width * height);
  const { roi } = matte;
  if (matte.alpha.length !== roi.width * roi.height || roi.x < 0 || roi.y < 0 || roi.x + roi.width > width || roi.y + roi.height > height) {
    return frame;
  }
  const overlapsMatte = (mask: Uint8Array) => {
    for (let y = 0; y < roi.height; y += 1) {
      const row = (roi.y + y) * width + roi.x;
      for (let x = 0; x < roi.width; x += 1) if (matte.alpha[y * roi.width + x]! >= 128 && mask[row + x]! >= 128) return true;
    }
    return false;
  };
  const merge = (ref: PartRef, always: boolean) => {
    const mask = atlas.getMask(ref, 'working');
    if (!mask || mask.length !== frame.length || (!always && overlapsMatte(mask))) return;
    for (let i = 0; i < frame.length; i += 1) if (mask[i]! >= 128) frame[i] = 1;
  };
  const named = new Set<string>();
  for (const ref of protect ? collectMatteRefs(protect) : []) {
    if ('part' in ref) named.add(ref.part);
    merge(ref, true);
  }
  for (const part of atlas.listEdgeProtectedParts?.() ?? []) {
    if (named.has(part)) continue;
    named.add(part);
    merge({ part }, true);
  }
  for (const part of atlas.listParts()) if (!named.has(part)) merge({ part }, false);
  return frame;
}
