/**
 * The V1 Studio fallback trio, authored as ordinary `CreativeLayoutV1` values.
 *
 * These are application-authored proposals, not a whitelist: they are parsed by
 * the same total `parseCreativeLayoutV1` any other layout is parsed by, and the
 * compiler treats them exactly like any other admitted layout. There is one
 * code path, so a preset cannot drift away from what an authored layout may say.
 */
import { CREATIVE_STUDIO_V1, parseCreativeLayoutV1, type CreativeLayoutV1, type CreativeStudioLayoutFrameV1 } from './contracts';

export const CREATIVE_STUDIO_CANDIDATE_COUNT_V1 = 3 as const;
export type CreativeStudioSystemPresetIdV1 = 'editorial-hero' | 'asymmetric-poster' | 'minimal-quote';

/** @deprecated Use `CreativeStudioLayoutFrameV1`; a preset frame is just a layout frame. */
export type CreativeStudioPresetFrameV1 = CreativeStudioLayoutFrameV1;
export interface CreativeStudioSystemPresetV1 {
  readonly id: CreativeStudioSystemPresetIdV1;
  readonly label: 'Editorial Signal' | 'Expressive Color' | 'Quiet Precision';
  readonly look: CreativeLayoutV1['look'];
  /** The authored artifact this preset is; everything else here is derived from it. */
  readonly layout: CreativeLayoutV1;
  readonly frames: readonly CreativeStudioLayoutFrameV1[];
}
function frame(role: CreativeStudioLayoutFrameV1['role'], x: number, y: number, width: number, height: number, textSource: CreativeStudioLayoutFrameV1['textSource'] = 'none', palette: CreativeStudioLayoutFrameV1['palette'] = 'neutral-light', emphasis: CreativeStudioLayoutFrameV1['emphasis'] = 'normal', preset: CreativeStudioLayoutFrameV1['preset'] = 'editorial', fit: CreativeStudioLayoutFrameV1['fit'] = null, shape: CreativeStudioLayoutFrameV1['shape'] = null): unknown {
  return Object.freeze({ role, x, y, width, height, textSource, palette, emphasis, preset, fit, shape });
}
/** Authoring goes through the parser, so a malformed built-in fails at module load. */
function layout(look: CreativeLayoutV1['look'], frames: readonly unknown[]): CreativeLayoutV1 {
  const parsed = parseCreativeLayoutV1({ version: CREATIVE_STUDIO_V1, kind: 'creative-layout', look, frames: [...frames] });
  if (!parsed) throw new TypeError('Invalid built-in Creative Studio layout.');
  return parsed;
}
function preset(id: CreativeStudioSystemPresetIdV1, label: CreativeStudioSystemPresetV1['label'], authored: CreativeLayoutV1): CreativeStudioSystemPresetV1 {
  return Object.freeze({ id, label, look: authored.look, layout: authored, frames: authored.frames });
}

/** Immutable and intentionally small: this is the local fallback tier, not the grammar. */
const PRESETS = Object.assign(Object.create(null) as Record<CreativeStudioSystemPresetIdV1, CreativeStudioSystemPresetV1>, {
  'editorial-hero': preset('editorial-hero', 'Editorial Signal', layout('editorial-contrast', [
    frame('image', 0, 0, 10_000, 10_000, 'none', 'neutral-light', 'normal', 'soft-photo', 'cover'),
    frame('headline', 600, 680, 8_800, 1_600, 'brief-objective', 'neutral-light', 'strong', 'editorial'),
    frame('body', 600, 2_520, 5_800, 760, 'brief-required-copy-1', 'neutral-light', 'normal', 'editorial'),
    frame('treatment', 0, 0, 10_000, 10_000, 'none', 'neutral-light', 'normal', 'high-contrast'),
  ])),
  'asymmetric-poster': preset('asymmetric-poster', 'Expressive Color', layout('warm-asymmetric', [
    frame('image', 3_800, 0, 6_200, 10_000, 'none', 'neutral-light', 'normal', 'soft-photo', 'cover'),
    frame('shape', 0, 0, 3_800, 10_000, 'none', 'brand-secondary', 'normal', 'bold', null, 'rectangle'),
    frame('headline', 540, 1_000, 4_700, 3_000, 'brief-objective', 'brand-primary', 'strong', 'bold'),
    frame('body', 620, 7_900, 3_900, 720, 'brief-required-copy-1', 'brand-primary', 'normal', 'bold'),
    frame('treatment', 0, 0, 10_000, 10_000, 'none', 'neutral-light', 'normal', 'high-contrast'),
  ])),
  // Re-skeletoned in CS4a. Until then this was `editorial-hero` with the type
  // slid down and the filter changed: the same role bag over a byte-identical
  // full-bleed image frame, which the distinctness metric measures as one
  // composition shown twice (A1 same, A2 0.000 — recorded in the corpus as
  // `shipped-v0-trio-pair`). The third skeleton is a quiet plinth: the
  // photograph keeps the whole canvas, and a calm light card inset in the lower
  // third carries the type.
  //
  // The plinth is load-bearing in two ways. It is what separates this direction
  // from `editorial-hero` — under a byte-identical full-bleed image, panel
  // placement is the only structural axis left with room to move, and A1
  // measures panel geometry precisely so a locked hero photograph stays
  // workable. And there is no background layer anywhere in the pipeline
  // (`prepareCandidate` composes exactly image → shape? → headline → body), so
  // an inset image window would publish a document that is mostly transparent
  // canvas. Full bleed plus an opaque panel keeps every pixel painted.
  'minimal-quote': preset('minimal-quote', 'Quiet Precision', layout('quiet-monochrome', [
    frame('image', 0, 0, 10_000, 10_000, 'none', 'neutral-light', 'normal', 'soft-photo', 'cover'),
    frame('shape', 600, 6_600, 8_800, 2_800, 'none', 'neutral-light', 'normal', 'minimal', null, 'rectangle'),
    frame('headline', 1_200, 7_000, 7_600, 1_400, 'brief-objective', 'neutral-dark', 'strong', 'minimal'),
    frame('body', 1_200, 8_600, 6_000, 700, 'brief-required-copy-1', 'neutral-dark', 'muted', 'minimal'),
    frame('treatment', 0, 0, 10_000, 10_000, 'none', 'neutral-light', 'normal', 'minimal'),
  ])),
});
export const CREATIVE_STUDIO_SYSTEM_PRESETS_V1: Readonly<Record<CreativeStudioSystemPresetIdV1, CreativeStudioSystemPresetV1>> = Object.freeze(PRESETS);
export const CREATIVE_STUDIO_SYSTEM_PRESET_IDS_V1: readonly CreativeStudioSystemPresetIdV1[] = Object.freeze(['editorial-hero', 'asymmetric-poster', 'minimal-quote']);
