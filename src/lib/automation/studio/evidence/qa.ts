import { colorContrastRatio } from '@/lib/colorContrast';
import { normalizeHexColor } from '@/lib/color';
import type { BrandPolicyV1 } from '../contracts';
import type { StudioEvidenceCheckV1, StudioEvidenceQaPolicyV1, StudioSceneFactsV1 } from './types';

export const STUDIO_EVIDENCE_DEFAULT_QA_POLICY_V1: StudioEvidenceQaPolicyV1 = Object.freeze({
  minimumContrastRatio: 4.5,
  minimumSourceCoverageBp: 9_000,
  maximumAlignmentErrorBp: 100,
  maximumSpacingDeviationBp: 100,
  maximumFlattenedLayers: 0,
});

function check(id: StudioEvidenceCheckV1['id'], status: StudioEvidenceCheckV1['status'], summary: string, measuredValue: number | null = null, threshold: number | null = null): StudioEvidenceCheckV1 {
  return Object.freeze({ id, status, summary, measuredValue, threshold });
}

function contained(frame: StudioSceneFactsV1['layoutFrames'][number], zone: StudioSceneFactsV1['safeZones'][number]): boolean {
  return frame.x >= zone.x && frame.y >= zone.y && frame.x + frame.width <= zone.x + zone.width && frame.y + frame.height <= zone.y + zone.height;
}

function normalizedSet(values: readonly string[]): Set<string> {
  return new Set(values.map((value) => value.trim().toLowerCase()));
}

export function evaluateStudioEvidenceQaV1(
  scene: StudioSceneFactsV1,
  brandPolicy: BrandPolicyV1 | null,
  policy: StudioEvidenceQaPolicyV1,
): readonly StudioEvidenceCheckV1[] {
  const overflowKnown = scene.textBoxes.filter((box) => box.overflow !== null);
  const overflowCount = overflowKnown.filter((box) => box.overflow === true).length;
  const textFit = !scene.completeness.textBoxes || overflowKnown.length !== scene.textBoxes.length
    ? check('text-fit', 'unmeasurable', 'Text fitting was not measured by the injected layout host.')
    : check('text-fit', overflowCount === 0 ? 'pass' : 'warn', overflowCount === 0 ? 'All measured text boxes fit.' : `${overflowCount} measured text box(es) overflow.`, overflowCount, 0);

  const frames = [...scene.layoutFrames, ...scene.textBoxes.map((box) => box.frame)];
  const safeInsets = !scene.completeness.safeZones || !scene.completeness.layoutFrames || scene.safeZones.length === 0 || frames.length === 0
    ? check('safe-insets', 'unmeasurable', 'Safe-zone containment requires both safe zones and layout frames.')
    : (() => {
      const outside = frames.filter((frame) => !scene.safeZones.some((zone) => contained(frame, zone))).length;
      return check('safe-insets', outside === 0 ? 'pass' : 'warn', outside === 0 ? 'All measured frames are inside a safe zone.' : `${outside} measured frame(s) fall outside every safe zone.`, outside, 0);
    })();

  const measurableContrast = scene.textBoxes.filter((box) => box.foregroundColor !== null && box.backgroundColor !== null);
  const lowestContrast = measurableContrast.reduce<number | null>((lowest, box) => {
    const ratio = colorContrastRatio(box.foregroundColor!, box.backgroundColor!);
    return lowest === null || ratio < lowest ? ratio : lowest;
  }, null);
  const contrast = !scene.completeness.contrast || measurableContrast.length !== scene.textBoxes.length || lowestContrast === null
    ? check('contrast', 'unmeasurable', 'Contrast requires deterministic foreground and compositor-owned background samples.')
    : check('contrast', lowestContrast >= policy.minimumContrastRatio ? 'pass' : 'warn', lowestContrast >= policy.minimumContrastRatio ? 'Measured text contrast meets the configured threshold.' : 'Measured text contrast is below the configured threshold.', lowestContrast, policy.minimumContrastRatio);

  const sourceCoverage = scene.sourceCoverageBp === null
    ? check('source-coverage', 'unmeasurable', 'Source coverage was not measured.')
    : check('source-coverage', scene.sourceCoverageBp >= policy.minimumSourceCoverageBp ? 'pass' : 'warn', scene.sourceCoverageBp >= policy.minimumSourceCoverageBp ? 'Measured source coverage meets the configured threshold.' : 'Measured source coverage is below the configured threshold.', scene.sourceCoverageBp, policy.minimumSourceCoverageBp);

  const alignment = scene.alignmentErrorBp === null ? check('alignment', 'unmeasurable', 'Alignment requires host-supplied geometry measurements.') : check('alignment', scene.alignmentErrorBp <= policy.maximumAlignmentErrorBp ? 'pass' : 'warn', scene.alignmentErrorBp <= policy.maximumAlignmentErrorBp ? 'Measured alignment stays within tolerance.' : 'Measured alignment exceeds tolerance.', scene.alignmentErrorBp, policy.maximumAlignmentErrorBp);
  const spacing = scene.spacingDeviationBp === null ? check('spacing', 'unmeasurable', 'Spacing requires host-supplied geometry measurements.') : check('spacing', scene.spacingDeviationBp <= policy.maximumSpacingDeviationBp ? 'pass' : 'warn', scene.spacingDeviationBp <= policy.maximumSpacingDeviationBp ? 'Measured spacing stays within tolerance.' : 'Measured spacing exceeds tolerance.', scene.spacingDeviationBp, policy.maximumSpacingDeviationBp);

  const allowedColors = brandPolicy?.allowedColors.map((color) => normalizeHexColor(color)?.toLowerCase() ?? color.toLowerCase()) ?? [];
  const usedColors = scene.usedColors.map((color) => normalizeHexColor(color)?.toLowerCase()).filter((color): color is string => color !== null);
  const palette = brandPolicy === null || !scene.completeness.palette || allowedColors.length === 0 || usedColors.length === 0
    ? check('brand-palette', 'unmeasurable', 'Palette compliance requires a brand palette and measured colours.')
    : (() => {
      const unapproved = usedColors.filter((color) => !allowedColors.includes(color)).length;
      return check('brand-palette', unapproved === 0 ? 'pass' : 'warn', unapproved === 0 ? 'All measured colours comply with the brand palette.' : `${unapproved} measured colour(s) are outside the brand palette.`, unapproved, 0);
    })();

  const allowedFonts = brandPolicy === null ? new Set<string>() : normalizedSet(brandPolicy.allowedFontFamilies);
  const usedFonts = normalizedSet(scene.usedFontFamilies);
  const fonts = brandPolicy === null || !scene.completeness.fontFamilies || allowedFonts.size === 0 || usedFonts.size === 0
    ? check('brand-font', 'unmeasurable', 'Font compliance requires a brand policy and measured font families.')
    : (() => {
      const unapproved = [...usedFonts].filter((font) => !allowedFonts.has(font)).length;
      return check('brand-font', unapproved === 0 ? 'pass' : 'warn', unapproved === 0 ? 'All measured font families comply with the brand policy.' : `${unapproved} measured font family/families are outside the brand policy.`, unapproved, 0);
    })();

  const editable = check('editable-structure', scene.flattenedLayerCount <= policy.maximumFlattenedLayers && scene.editableLayerCount > 0 ? 'pass' : 'warn', scene.flattenedLayerCount <= policy.maximumFlattenedLayers && scene.editableLayerCount > 0 ? 'The measured layer structure remains editable.' : 'The measured layer structure includes flattening or no editable layers.', scene.flattenedLayerCount, policy.maximumFlattenedLayers);
  return Object.freeze([textFit, safeInsets, contrast, sourceCoverage, alignment, spacing, palette, fonts, editable]);
}
