import type { CreativeAssignmentOperationValueV1 } from './assignmentTypes';
import type { MeasuredWish } from './namedProblems';
import { linear, type PhotoStatistics } from './photoStatistics';
import { linearToSrgbUnit, isStudioLightBackground, solveSafeContrast, autoCorrection, safePositiveExposureMilliEv } from './photoCorrection';

const LIGHT_STEP = 350;
/**
 * "It's too dark": nearly every well lit photo, and every well lit face or thing in one, has something close to white, so the
 * brightest things say how much light is missing. Where they are bright already only the rest is lifted.
 */
function missingLight(stats: PhotoStatistics): readonly CreativeAssignmentOperationValueV1[] {
  const drafted = stats.draftExposureMilliEv ?? 0;
  const missing = Math.round(Math.log2(0.92 / Math.max(0.01, linear(stats.highlightChannel))) * 1000) - drafted;
  if (missing >= LIGHT_STEP) return [{ kind: 'exposure', exposureMilliEv: Math.min(4000, missing) }];
  // The draft has given it already, and the person wants more.
  if (drafted > 0) return [{ kind: 'exposure', exposureMilliEv: LIGHT_STEP }];
  const exposure = safePositiveExposureMilliEv(stats.safeHighlightByte, LIGHT_STEP);
  if (exposure >= LIGHT_STEP) return [{ kind: 'exposure', exposureMilliEv: exposure }];
  const liftsShadows = (stats.gamutEdgeShadowFraction ?? 0) < 0.012;
  return [
    ...(exposure >= 60 ? [{ kind: 'exposure', exposureMilliEv: exposure } as const] : []),
    { kind: 'brightness-contrast', brightnessPermille: liftsShadows ? 185 : 215, contrastPermille: 0 },
    ...(liftsShadows ? [{ kind: 'shadows-highlights', shadowsPermille: 200, highlightsPermille: 0 } as const] : []),
  ];
}

/**
 * Light that haze, or a fading print, has laid over everything, in linear light: without it the darkest color of the darkest
 * things would be near black. Where the darkest is lighter than `most`, it is a pale thing in its own color, and keeps most of it.
 */
function veilOf(stats: PhotoStatistics, most: number): number {
  const darkest = linear(Math.max(0, (stats.safeShadowByte ?? 0) - 1) / 255);
  return darkest > most ? most * most / darkest : darkest;
}
/** Less than this is an ordinary photo's black. */
const LEAST_VEIL = 0.02;
/** Takes the veil away and lets the brightest things be white again. A photo with nothing near white in it is stretched only so far. */
function withoutVeil(stats: PhotoStatistics, veil: number): CreativeAssignmentOperationValueV1 {
  const white = Math.max(0.72, Math.min(1, linear(stats.highlightChannel) / 0.92));
  return { kind: 'curves', blackPermille: Math.round(veil * -1000) || 0, toePermille: 0, midPermille: 0,
    shoulderPermille: 0, whitePermille: Math.round((1 - white) * 1000) };
}

/** Tone and colour adapt independently, so a vivid night scene never gets a flat portrait's recipe. */
export function measuredEnhancement(stats: PhotoStatistics, wish: MeasuredWish): readonly CreativeAssignmentOperationValueV1[] {
  if (wish === 'light') return missingLight(stats);
  // Curves are for whole photos, and only they have a `lightColor`.
  if (wish === 'vitality' && stats.lightColor && !stats.draftTakesVeilAway) {
    const veil = veilOf(stats, 0.22);
    if (veil >= LEAST_VEIL) return [withoutVeil(stats, veil)];
  }
  const studio = isStudioLightBackground(stats);
  const range = linearToSrgbUnit(stats.highLuminance) - linearToSrgbUnit(stats.lowLuminance);
  const dark = stats.medianLuminance < 0.09;
  const strength = wish === 'nicer' ? 0.8 : 1;
  const out: CreativeAssignmentOperationValueV1[] = wish === 'professional' ? autoCorrection(stats).filter(op => op.kind !== 'exposure' || op.exposureMilliEv > 0) : [];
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
