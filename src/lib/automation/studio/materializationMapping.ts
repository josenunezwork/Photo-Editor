import type { OpPreset } from '@/engine/ops/presets';
import type { CreativeStudioSystemPresetV1 } from './presets';

export { mapStudioFrameToPixelsV1, type StudioPixelFrameV1 } from './frameMapping';

/** Frozen V1 literals: a live preset-registry edit cannot change a reviewed Studio plan. */
const LOOKS: Readonly<Record<CreativeStudioSystemPresetV1['look'], OpPreset>> = Object.freeze({
  'editorial-contrast': Object.freeze({ id: 'creative-studio-editorial-contrast-v1', label: 'Studio Editorial Contrast', nodes: [
    Object.freeze({ type: 'brightness-contrast', params: Object.freeze({ contrast: 0.22 }) }),
    Object.freeze({ type: 'vibrance', params: Object.freeze({ vibrance: 0.25 }) }),
    Object.freeze({ type: 'sharpen', params: Object.freeze({ stdDev: 0.9, scale: 0.8, threshold: 0 }) }),
    Object.freeze({ type: 'vignette', params: Object.freeze({ amount: -0.4, midpoint: 0.55, roundness: 0.5, feather: 0.5 }) }),
  ] }),
  'warm-asymmetric': Object.freeze({ id: 'creative-studio-warm-asymmetric-v1', label: 'Studio Warm Asymmetric', nodes: [
    Object.freeze({ type: 'color-temperature', params: Object.freeze({ temperature: 0.5, tint: 0.1 }) }),
    Object.freeze({ type: 'vibrance', params: Object.freeze({ vibrance: 0.3 }) }),
    Object.freeze({ type: 'vignette', params: Object.freeze({ amount: -0.3, feather: 0.6 }) }),
  ] }),
  'quiet-monochrome': Object.freeze({ id: 'creative-studio-quiet-monochrome-v1', label: 'Studio Quiet Monochrome', nodes: [
    Object.freeze({ type: 'black-white', params: Object.freeze({ red: 0.5, yellow: 0.7, green: 0.5, cyan: 0.5, blue: 0.2, magenta: 0.6 }) }),
    Object.freeze({ type: 'brightness-contrast', params: Object.freeze({ contrast: 0.18 }) }),
    Object.freeze({ type: 'vignette', params: Object.freeze({ amount: -0.45, midpoint: 0.55, feather: 0.5 }) }),
    Object.freeze({ type: 'noise-rgb', params: Object.freeze({ red: 0.06, green: 0.06, blue: 0.06, alpha: 0, gaussian: true }) }),
  ] }),
});

export function frozenStudioLookV1(look: CreativeStudioSystemPresetV1['look']): OpPreset {
  const preset = LOOKS[look];
  return Object.freeze({
    id: preset.id,
    label: preset.label,
    nodes: preset.nodes.map((node) => Object.freeze({
      ...node,
      params: node.params ? Object.freeze({ ...node.params }) : undefined,
    })),
  });
}
