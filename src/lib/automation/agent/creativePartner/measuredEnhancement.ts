import type { CreativeAssignmentOperationValueV1 } from './assignmentTypes';
import type { MeasuredWish } from './namedProblems';
import { autoCorrection, isStudioLightBackground, linearToSrgbUnit, solveSafeContrast, type PhotoStatistics } from './photoStatistics';

/** Tone and colour adapt independently, so a vivid night scene never gets a flat portrait's recipe. */
export function measuredEnhancement(stats: PhotoStatistics, wish: MeasuredWish): readonly CreativeAssignmentOperationValueV1[] {
  const studio = isStudioLightBackground(stats);
  const range = linearToSrgbUnit(stats.highLuminance) - linearToSrgbUnit(stats.lowLuminance);
  const dark = stats.medianLuminance < 0.09;
  const strength = wish === 'nicer' ? 0.8 : 1;
  const out: CreativeAssignmentOperationValueV1[] = wish === 'professional' ? autoCorrection(stats).filter(op => op.kind !== 'exposure' || op.exposureMilliEv > 0) : [];
  const has = (kind: CreativeAssignmentOperationValueV1['kind']) => out.some(op => op.kind === kind);
  const contrast = Math.round(Math.max(55, Math.min(150, (0.85 - range) * 280)) * strength);
  // Holding brightness at zero keeps white backdrops white and avoids a global pre-pull on bright photos.
  const safe = solveSafeContrast(stats, contrast, { minBrightnessPermille: 0, maxBrightnessPermille: 0 });
  if (!has('brightness-contrast') && safe.contrastPermille >= 25) {
    out.push({ kind: 'brightness-contrast', brightnessPermille: 0, contrastPermille: safe.contrastPermille });
  } else if (!has('curves') && !has('exposure') && !has('shadows-highlights')) {
    // Curves hold both endpoints while separating midtones when a global contrast stretch has no headroom.
    out.push({ kind: 'curves', blackPermille: 0, toePermille: dark ? 18 : -24,
      midPermille: dark ? 55 : 18, shoulderPermille: stats.highLuminance > 0.75 ? -18 : 12, whitePermille: 0 });
  }
  if (dark && !studio && !has('shadows-highlights') && (stats.gamutEdgeShadowFraction ?? 0) < 0.01) {
    out.push({ kind: 'shadows-highlights', shadowsPermille: Math.round((100 + (0.09 - stats.medianLuminance) * 1200) * strength), highlightsPermille: 0 });
  }
  out.push({ kind: 'clarity', amountPermille: Math.round(Math.max(90, Math.min(170, (1 - range) * 240)) * strength), radiusPixels: 8 });
  if (wish !== 'vitality' && !has('vibrance') && (stats.meanChroma ?? 0) > 0.015) {
    const wanted = Math.round((stats.medianSaturation > 0.45 || stats.colourfulFraction > 0.3 ? 65 : 180) * strength);
    const vibrance = Math.min(wanted, Math.floor((stats.safeVibrancePermille ?? wanted) * 0.75));
    if (vibrance >= 25) out.push({ kind: 'vibrance', vibrancePermille: vibrance, saturationPermille: 0 });
  }
  return out;
}
