import type { CreativeAssignmentOperationValueV1 } from './assignmentTypes';
import type { MeasuredWish } from './namedProblems';
import { type PhotoStatistics } from './photoStatistics';
import { linearToSrgbUnit, isStudioLightBackground, solveSafeContrast, autoCorrection } from './photoCorrection';

/** Tone and colour adapt independently, so a vivid night scene never gets a flat portrait's recipe. */
export function measuredEnhancement(stats: PhotoStatistics, wish: MeasuredWish): readonly CreativeAssignmentOperationValueV1[] {
  const studio = isStudioLightBackground(stats);
  const range = linearToSrgbUnit(stats.highLuminance) - linearToSrgbUnit(stats.lowLuminance);
  const dark = stats.medianLuminance < 0.09;
  const strength = wish === 'nicer' ? 0.8 : 1;
  // The evidence about white paper is for “fix this”. Here the light is only ever lifted, so it would do no more than move the contrast.
  const out: CreativeAssignmentOperationValueV1[] = wish === 'professional'
    ? autoCorrection({ ...stats, exposureEvidence: undefined }).filter(op => op.kind !== 'exposure' || op.exposureMilliEv > 0) : [];
  const has = (kind: CreativeAssignmentOperationValueV1['kind']) => out.some(op => op.kind === kind);
  const contrast = wish === 'vitality'
    ? Math.round(Math.max(135, Math.min(200, (1.05 - range * 0.65) * 260)) * strength)
    : Math.round(Math.max(55, Math.min(150, (0.85 - range) * 280)) * strength);
  // Holding brightness at zero keeps white backdrops white and avoids a global pre-pull on bright photos.
  const safe = solveSafeContrast(stats, contrast, { minBrightnessPermille: 0, maxBrightnessPermille: 0 });
  if (!has('brightness-contrast') && safe.contrastPermille >= 25) {
    out.push({ kind: 'brightness-contrast', brightnessPermille: 0, contrastPermille: safe.contrastPermille });
  }
  if (wish === 'vitality' && safe.contrastPermille < 90 && !has('curves') && !has('exposure') && !has('shadows-highlights')) {
    // When highlights or shadows cap global linear contrast, an endpoint-pinned S-curve adds visible
    // tonal separation across portraits and studio subjects without clipping 0 or 255.
    const shadowDepth = dark ? -35 : -85;
    const shoulderLift = (stats.safeHighlightByte ?? 255) >= 250 ? 45 : 65;
    out.push({
      kind: 'curves',
      blackPermille: 0,
      toePermille: shadowDepth,
      midPermille: dark ? 40 : 0,
      shoulderPermille: shoulderLift,
      whitePermille: 0,
    });
  } else if (safe.contrastPermille < 25 && !has('curves') && !has('exposure') && !has('shadows-highlights')) {
    // Curves hold both endpoints while separating midtones when a global contrast stretch has no headroom.
    out.push({ kind: 'curves', blackPermille: 0, toePermille: dark ? 18 : -24,
      midPermille: dark ? 55 : 18, shoulderPermille: stats.highLuminance > 0.75 ? -18 : 12, whitePermille: 0 });
  }
  if (dark && !studio && !has('shadows-highlights') && (stats.gamutEdgeShadowFraction ?? 0) < 0.01) {
    out.push({ kind: 'shadows-highlights', shadowsPermille: Math.round((100 + (0.09 - stats.medianLuminance) * 1200) * strength), highlightsPermille: 0 });
  }
  const clarityFloor = wish === 'vitality' ? 145 : 90;
  const clarityRadius = wish === 'vitality' ? 24 : 8;
  out.push({
    kind: 'clarity',
    amountPermille: Math.round(Math.max(clarityFloor, Math.min(180, (1 - range * (wish === 'vitality' ? 0.65 : 1)) * 240)) * strength),
    radiusPixels: clarityRadius,
  });
  if (wish !== 'vitality' && !has('vibrance') && (stats.meanChroma ?? 0) > 0.015) {
    const wanted = Math.round((stats.medianSaturation > 0.45 || stats.colourfulFraction > 0.3 ? 65 : 180) * strength);
    const vibrance = Math.min(wanted, Math.floor((stats.safeVibrancePermille ?? wanted) * 0.75));
    if (vibrance >= 25) out.push({ kind: 'vibrance', vibrancePermille: vibrance, saturationPermille: 0 });
  }
  return out;
}
