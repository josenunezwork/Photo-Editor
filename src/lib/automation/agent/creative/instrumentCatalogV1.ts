import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { getOpDefinition } from '@/engine/ops/registry';
import type { CreativeTypedCandidateV1 } from './creativeSessionTypes';
import { parseCreativeTypedCandidateV1 } from './creativeCandidateProposal';
import { mapCreativeTemperatureV1 } from './instrumentCorrectionMappingV1';

/** Accepted ADR 0076 coordinates; the two axes are independent local inputs. */
export const CREATIVE_LIGHT_BALANCE_CATALOG_V1 = Object.freeze({
  templateId: 'light-balance-v1' as const,
  min: -1000, max: 1000, step: 10,
  scope: 'both-regions' as const,
});

/**
 * Closed recipes only. Output order for Light Balance is INSIDE then OUTSIDE;
 * it must never be applied as a sequential whole-photo effect stack.
 */
export function mapCreativeTypedCandidateV1(
  input: CreativeTypedCandidateV1,
  ownedEffectIds: readonly string[],
): readonly AdjustmentNode[] | null {
  const candidate = parseCreativeTypedCandidateV1(input);
  if (!candidate) return null;
  let nodes: Omit<AdjustmentNode, 'id'>[];
  const temperature = (value: number): Omit<AdjustmentNode, 'id'> => ({
    type: 'color-temperature', params: { ...mapCreativeTemperatureV1(value)! }, enabled: true, opacity: 1,
  });
  const exposure = (value: number): Omit<AdjustmentNode, 'id'> => ({
    type: 'exposure', params: { exposure: value / 1000, blackLevel: 0 }, enabled: true, opacity: 1,
  });
  switch (candidate.templateId) {
    case 'temperature-v1': nodes = [temperature(candidate.temperaturePermille)]; break;
    case 'exposure-v1': nodes = [exposure(candidate.exposureMilliEv)]; break;
    case 'exposure-temperature-v1': nodes = [exposure(candidate.exposureMilliEv), temperature(candidate.temperaturePermille)]; break;
    case 'light-balance-v1': nodes = [exposure(candidate.liftMillistops + candidate.balanceMillistops), exposure(candidate.liftMillistops - candidate.balanceMillistops)]; break;
    case 'warm-color': nodes = [temperature(180)]; break;
    case 'tonal-contrast': nodes = [{ type: 'brightness-contrast', params: { brightness: 0, contrast: .18 }, enabled: true, opacity: 1 }]; break;
    case 'soft-detail': nodes = [{ type: 'clarity', params: { amount: -.18, radius: 42 }, enabled: true, opacity: 1 }]; break;
  }
  if (ownedEffectIds.length !== nodes.length || ownedEffectIds.some(id => typeof id !== 'string' || !id.length)
    || new Set(ownedEffectIds).size !== ownedEffectIds.length) return null;
  // Registry drift must withdraw a recipe, not turn it into different treatment.
  for (const node of nodes) {
    const specs = getOpDefinition(node.type).params;
    if (specs.length !== Object.keys(node.params).length) return null;
    for (const spec of specs) {
      const value = node.params[spec.name];
      if (spec.kind !== 'slider' || typeof value !== 'number' || !Number.isFinite(value)
        || value < spec.min || value > spec.max) return null;
    }
  }
  return Object.freeze(nodes.map((node, index) => ({ ...node, id: ownedEffectIds[index]! })));
}
