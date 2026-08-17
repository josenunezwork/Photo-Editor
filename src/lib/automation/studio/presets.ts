/**
 * The whole V1 Studio visual vocabulary. These are application-authored
 * instructions, not prompt output: a candidate can select one of these plans
 * only by reproducing its closed element list exactly.
 */
import type { StudioDesignElementV1 } from './contracts';

export const CREATIVE_STUDIO_CANDIDATE_COUNT_V1 = 3 as const;
export type CreativeStudioSystemPresetIdV1 = 'editorial-hero' | 'asymmetric-poster' | 'minimal-quote';

export interface CreativeStudioPresetFrameV1 extends StudioDesignElementV1 {
  readonly fit: 'cover' | null;
  readonly shape: 'rectangle' | null;
}
export interface CreativeStudioSystemPresetV1 {
  readonly id: CreativeStudioSystemPresetIdV1;
  readonly label: 'Editorial Signal' | 'Expressive Color' | 'Quiet Precision';
  readonly look: 'editorial-contrast' | 'warm-asymmetric' | 'quiet-monochrome';
  readonly frames: readonly CreativeStudioPresetFrameV1[];
}
function frame(role: CreativeStudioPresetFrameV1['role'], x: number, y: number, width: number, height: number, textSource: CreativeStudioPresetFrameV1['textSource'] = 'none', palette: CreativeStudioPresetFrameV1['palette'] = 'neutral-light', emphasis: CreativeStudioPresetFrameV1['emphasis'] = 'normal', preset: CreativeStudioPresetFrameV1['preset'] = 'editorial', fit: CreativeStudioPresetFrameV1['fit'] = null, shape: CreativeStudioPresetFrameV1['shape'] = null): CreativeStudioPresetFrameV1 {
  return Object.freeze({ role, x, y, width, height, textSource, palette, emphasis, preset, fit, shape });
}

/** Immutable and intentionally small: V1 always compares these exact three. */
const PRESETS = Object.assign(Object.create(null) as Record<CreativeStudioSystemPresetIdV1, CreativeStudioSystemPresetV1>, {
  'editorial-hero': Object.freeze({ id: 'editorial-hero', label: 'Editorial Signal', look: 'editorial-contrast', frames: Object.freeze([
    frame('image', 0, 0, 10_000, 10_000, 'none', 'neutral-light', 'normal', 'soft-photo', 'cover'),
    frame('headline', 600, 680, 8_800, 1_600, 'brief-objective', 'neutral-light', 'strong', 'editorial'),
    frame('body', 600, 2_520, 5_800, 760, 'brief-required-copy-1', 'neutral-light', 'normal', 'editorial'),
    frame('treatment', 0, 0, 10_000, 10_000, 'none', 'neutral-light', 'normal', 'high-contrast'),
  ]) }),
  'asymmetric-poster': Object.freeze({ id: 'asymmetric-poster', label: 'Expressive Color', look: 'warm-asymmetric', frames: Object.freeze([
    frame('image', 3_800, 0, 6_200, 10_000, 'none', 'neutral-light', 'normal', 'soft-photo', 'cover'),
    frame('shape', 0, 0, 3_800, 10_000, 'none', 'brand-secondary', 'normal', 'bold', null, 'rectangle'),
    frame('headline', 540, 1_000, 4_700, 3_000, 'brief-objective', 'brand-primary', 'strong', 'bold'),
    frame('body', 620, 7_900, 3_900, 720, 'brief-required-copy-1', 'brand-primary', 'normal', 'bold'),
    frame('treatment', 0, 0, 10_000, 10_000, 'none', 'neutral-light', 'normal', 'high-contrast'),
  ]) }),
  'minimal-quote': Object.freeze({ id: 'minimal-quote', label: 'Quiet Precision', look: 'quiet-monochrome', frames: Object.freeze([
    frame('image', 0, 0, 10_000, 10_000, 'none', 'neutral-light', 'normal', 'soft-photo', 'cover'),
    frame('headline', 1_200, 3_000, 7_600, 2_300, 'brief-objective', 'neutral-dark', 'strong', 'minimal'),
    frame('body', 1_200, 5_650, 5_200, 680, 'brief-required-copy-1', 'neutral-dark', 'muted', 'minimal'),
    frame('treatment', 0, 0, 10_000, 10_000, 'none', 'neutral-light', 'normal', 'minimal'),
  ]) }),
});
export const CREATIVE_STUDIO_SYSTEM_PRESETS_V1: Readonly<Record<CreativeStudioSystemPresetIdV1, CreativeStudioSystemPresetV1>> = Object.freeze(PRESETS);
export const CREATIVE_STUDIO_SYSTEM_PRESET_IDS_V1: readonly CreativeStudioSystemPresetIdV1[] = Object.freeze(['editorial-hero', 'asymmetric-poster', 'minimal-quote']);
