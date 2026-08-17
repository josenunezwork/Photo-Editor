import type { OpPreset } from '@/engine/ops/presets';
import type { CreativeStudioPresetFrameV1, CreativeStudioSystemPresetV1 } from './presets';

export interface StudioPixelFrameV1 { readonly x: number; readonly y: number; readonly width: number; readonly height: number; }
const rounded = (unit: number, total: number): number => Math.round((unit * total) / 10_000);

/** The compiler uses these exact rounding rules; materialization repeats them rather than drifting by CSS layout. */
export function mapStudioFrameToPixelsV1(frame: CreativeStudioPresetFrameV1, canvasWidth: number, canvasHeight: number): StudioPixelFrameV1 | null {
  if (!Number.isSafeInteger(canvasWidth) || !Number.isSafeInteger(canvasHeight) || canvasWidth < 1 || canvasHeight < 1) return null;
  const x = rounded(frame.x, canvasWidth); const y = rounded(frame.y, canvasHeight);
  const width = Math.max(1, rounded(frame.width, canvasWidth)); const height = Math.max(1, rounded(frame.height, canvasHeight));
  if (![x, y, width, height].every(Number.isSafeInteger) || x < 0 || y < 0 || x + width > canvasWidth || y + height > canvasHeight) return null;
  return Object.freeze({ x, y, width, height });
}

/** Frozen literals intentionally do not consult live OP_PRESETS during publication. */
const LOOKS: Readonly<Record<CreativeStudioSystemPresetV1['look'], OpPreset>> = Object.freeze({
  'editorial-contrast': Object.freeze({ id: 'creative-studio-dramatic-v1', label: 'Studio Editorial Contrast', nodes: [
    Object.freeze({ type: 'brightness-contrast', params: Object.freeze({ contrast: 0.22 }) }),
    Object.freeze({ type: 'vibrance', params: Object.freeze({ vibrance: 0.25 }) }),
    Object.freeze({ type: 'sharpen', params: Object.freeze({ stdDev: 0.9, scale: 0.8, threshold: 0 }) }),
    Object.freeze({ type: 'vignette', params: Object.freeze({ amount: -0.4, midpoint: 0.55, roundness: 0.5, feather: 0.5 }) }),
  ] }),
  'warm-asymmetric': Object.freeze({ id: 'creative-studio-warm-sunset-v1', label: 'Studio Warm Asymmetric', nodes: [
    Object.freeze({ type: 'color-temperature', params: Object.freeze({ temperature: 0.5, tint: 0.1 }) }),
    Object.freeze({ type: 'vibrance', params: Object.freeze({ vibrance: 0.3 }) }),
    Object.freeze({ type: 'vignette', params: Object.freeze({ amount: -0.3, feather: 0.6 }) }),
  ] }),
  'quiet-monochrome': Object.freeze({ id: 'creative-studio-bw-film-v1', label: 'Studio Quiet Monochrome', nodes: [
    Object.freeze({ type: 'black-white', params: Object.freeze({ red: 0.5, yellow: 0.7, green: 0.5, cyan: 0.5, blue: 0.2, magenta: 0.6 }) }),
    Object.freeze({ type: 'brightness-contrast', params: Object.freeze({ contrast: 0.18 }) }),
    Object.freeze({ type: 'vignette', params: Object.freeze({ amount: -0.45, midpoint: 0.55, feather: 0.5 }) }),
    Object.freeze({ type: 'noise-rgb', params: Object.freeze({ red: 0.06, green: 0.06, blue: 0.06, alpha: 0, gaussian: true }) }),
  ] }),
});

export function frozenStudioLookV1(look: CreativeStudioSystemPresetV1['look']): OpPreset {
  const preset = LOOKS[look];
  return Object.freeze({ id: `creative-studio-${look}-v1`, label: preset.label || look, nodes: preset.nodes.map((node) => ({ ...node, params: node.params ? { ...node.params } : undefined })) });
}
