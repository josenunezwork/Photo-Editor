import { dilateSquare } from '@/lib/automation/generalImage/criticCoverageKernel';
import type { Layer, LayerProgram } from '@/lib/automation/generalImage/layerProgramTypes';
import { REMOVAL_ZONE_HALO_PX } from '@/lib/automation/generalImage/paidMarkFootprint';
import { classifyCompetitionKind } from '@/lib/automation/generalImage/sources/compete';

/** Share of the other step's mark that must lie within the halo of the target to count as the target's own rim. */
const RIM_SHARE = 0.95;
/** Pixels between the target and a shadow that still count as touching: two mattes rarely share an edge exactly. */
const SHADOW_CONTACT_PX = 2;

/**
 * Whether another step of the plan removes what is left of `layer`'s own target: its rim, or the shadow it casts ("remove
 * the painting", "remove the painting's shadow"). A paid reply takes the target away with its shadow, so such a mark must
 * not be protected from it. Protected, its slivers stay in the photo along the clean fill, `blendZoneEdgeMembrane` draws
 * their dark tone out over it, and the hardware check then refuses the picture the person paid for. Anything else another
 * step removes stays protected: the reply was not asked about it and still shows it. So does a mark that an unmix step
 * reads from the photo's own pixels, and a rim an earlier step already cleared.
 */
export function isRemovalRemnantOf(
  active: LayerProgram, layer: Layer, core: Uint8Array, other: Layer, mark: Uint8Array, width: number, height: number,
): boolean {
  if (other.kind !== 'patch') return false;
  const repaints = 'generative' in other.source ? other.source.generative.kind === 'remove'
    : !('op' in other.source) && classifyCompetitionKind(other.source) === 'removal';
  if (!repaints) return false;
  const near = (px: number) => dilateSquare(Uint8Array.from(core, value => value ? 1 : 0), width, height, px);
  if (/\bshadows?\b/iu.test(active.intent.find(entry => entry.layerId === other.id)?.say ?? '')) {
    const touching = near(SHADOW_CONTACT_PX);
    if (mark.some((value, i) => value && touching[i])) return true;
  }
  const order = [...active.pre, ...active.post].map(item => item.id);
  if (order.indexOf(other.id) < order.indexOf(layer.id)) return false;
  const halo = near(REMOVAL_ZONE_HALO_PX);
  let marked = 0, inside = 0;
  for (let i = 0; i < mark.length; i++) if (mark[i]) { marked++; if (halo[i]) inside++; }
  return marked > 0 && inside >= RIM_SHARE * marked;
}
