import type { AdjustmentParamValue } from '@/model/AdjustmentNode';

/**
 * Pre-ramp projects stored Gradient Map as two named colors. Preserve that
 * exact two-stop perceptual mapping when loading rather than silently falling
 * back to the new default ramp. The migration is local and id-derived, so
 * repeated loads are stable and untrusted manifest values gain no authority.
 */
export function migrateLegacyGradientMapParams(params: Record<string, AdjustmentParamValue>, nodeId: string): Record<string, AdjustmentParamValue> {
  // A pre-ramp Gradient Map carries a source-RGB `mix` scalar the shipped op's
  // exact map semantics have no use for: discard that retired local field on
  // every load while retaining the durable authored ramp.
  const { mix: _retiredMix, ...withoutRetiredMix } = params;
  if (withoutRetiredMix.gradient && typeof withoutRetiredMix.gradient === 'object' && !Array.isArray(withoutRetiredMix.gradient)) return withoutRetiredMix;
  const shadow = typeof withoutRetiredMix.shadow === 'string' ? withoutRetiredMix.shadow : null;
  const highlight = typeof withoutRetiredMix.highlight === 'string' ? withoutRetiredMix.highlight : null;
  if (!shadow || !highlight) return withoutRetiredMix;
  const { shadow: _shadow, highlight: _highlight, ...rest } = withoutRetiredMix;
  return {
    ...rest,
    gradient: {
      stops: [
        { id: stableLegacyGradientStopId(nodeId, 'shadow'), offset: 0, color: shadow, opacity: 1 },
        { id: stableLegacyGradientStopId(nodeId, 'highlight'), offset: 1, color: highlight, opacity: 1 },
      ],
    },
  };
}

/** Keep V1-derived ramp identities bounded even when a legacy effect id is 128 characters. */
function stableLegacyGradientStopId(nodeId: string, role: 'shadow' | 'highlight'): string {
  const source = `${nodeId}:${role}:gradient-stop-v2`;
  let hash = 2166136261;
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `gradient-v2-${(hash >>> 0).toString(16).padStart(8, '0')}-${role}`;
}
