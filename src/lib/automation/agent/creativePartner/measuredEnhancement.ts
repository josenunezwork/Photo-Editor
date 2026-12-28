import { PARTIAL_CLIP_MIN, stopsToWhite as sharedStopsToWhite } from '@/lib/color/photoLightFaults';
import type { CreativeAssignmentOperationValueV1 } from './assignmentTypes';
import { whiteBalanceOf, type MeasuredWish } from './namedProblems';
import { linear, type PhotoStatistics } from './photoStatistics';
import { linearToSrgbUnit, isStudioLightBackground, solveSafeContrast, autoCorrection, safePositiveExposureMilliEv, safeNegativeExposureMilliEv } from './photoCorrection';

const LIGHT_STEP = 350;
/** How far the shadows come up where one side of a photo lies in shade; more turns them gray before it evens the light. */
const SHADE_LIFT = 750;

/** Bright all over, down to the thing on a light backdrop: more light would only wash the photo out. */
export function isBrightEnough(stats: PhotoStatistics): boolean {
  return !stats.draftExposureMilliEv && stats.highlightChannel >= 0.9
    && (stats.subjectMedianLuminance ?? stats.medianLuminance) >= 0.5 && (stats.darkFraction ?? 1) < 0.2;
}

/** So many stops brighter, and the brightest things of a photo are as white as in a well lit one. */
export const stopsToWhite = sharedStopsToWhite;

/** How light a well lit thing is where it is light, in linear light; the most that one is lifted; and below this it is black by nature, or may be. */
const LIT_THING = 0.6, MOST_FOR_A_THING = 2.2, BLACK_THING = 0.06;
/** "The mug is too dark": a thing has seldom something white, but most of it tells how much light it lacks, not a lit rim. */
function thingLacks(lightest: number): number {
  const light = Math.max(0.001, linear(lightest));
  return Math.min(MOST_FOR_A_THING, Math.log2(LIT_THING / light)) * Math.min(1, light / BLACK_THING);
}

/**
 * "It's too dark": nearly every well lit photo, and every well lit face or thing in one, has something close to white, so the
 * brightest things say how much light is missing. Where they are bright already only the rest is lifted.
 */
function missingLight(stats: PhotoStatistics): readonly CreativeAssignmentOperationValueV1[] {
  const drafted = stats.draftExposureMilliEv ?? 0;
  const highlight = stats.faultEvidence?.effectiveHighlight ?? stats.highlightChannel;
  const missing = Math.round((stats.thingsLight === undefined ? stopsToWhite(highlight) : thingLacks(stats.thingsLight)) * 1000) - drafted;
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
 * "It's too bright": where the photo's light is cut off, about three quarters of a stop too much fell on it. That comes off
 * everything that still has its drawing; what is cut off cannot come back, and becomes a soft white rather than a flat gray.
 * White that is meant as white, a backdrop or a page, stays white: there the light comes off everything else.
 */
function lessLight(stats: PhotoStatistics, again = false): readonly CreativeAssignmentOperationValueV1[] {
  // Channel-agnostic partial highlight clipping proves an overexposed colored subject even when its light backdrop clipped to white.
  const subjectClipsChannel = !again && (stats.faultEvidence?.partialClipShare ?? 0) > PARTIAL_CLIP_MIN;
  if (stats.standsOnWhite && !subjectClipsChannel) {
    return [again || stats.draftBendsTones ? { kind: 'curves', blackPermille: 0, toePermille: -20, midPermille: -40, shoulderPermille: -35, whitePermille: 0 }
      : { kind: 'curves', blackPermille: 0, toePermille: -55, midPermille: -105, shoulderPermille: -90, whitePermille: 0 }];
  }
  // Curves are for whole photos, and only they have a `brightColor`.
  if (stats.highlightChannel >= 0.99 && stats.brightColor && !stats.draftBendsTones) {
    // The more of it is cut off, the more light there was.
    const much = stats.faultEvidence ? Math.min(1.7, 0.85 + 1.6 * stats.faultEvidence.cutOffShare) : 1;
    return [{ kind: 'curves', blackPermille: 0, toePermille: Math.round(-55 * much), midPermille: Math.round(-86 * much), shoulderPermille: Math.round(-107 * much), whitePermille: Math.round(-124 * Math.min(1.3, much)) }];
  }
  return [{ kind: 'exposure', exposureMilliEv: Math.min(-60, safeNegativeExposureMilliEv(stats.safeShadowByte, -LIGHT_STEP)) }];
}

/**
 * Light that haze, or a fading print, has laid over everything, in linear light: without it the darkest color of the darkest
 * things would be near black. Where the darkest is lighter than `most`, it is a pale thing in its own color, and keeps most of it.
 */
export function veilOf(stats: PhotoStatistics, most = 1): number {
  const darkest = linear(Math.max(0, (stats.safeShadowByte ?? 0) - 1) / 255);
  return darkest > most ? most * most / darkest : darkest;
}
/** `veilOf` for each color, where the person has named the haze and its color. Null where the darkest things are black, or were not measured. */
export function coloredVeilOf(stats: PhotoStatistics): readonly [number, number, number] | null {
  const darkest = stats.faultEvidence?.darkest;
  if (!darkest || Math.max(...darkest) < LEAST_VEIL) return null;
  // A photo of pale things only keeps most of what is light in its darkest.
  const share = Math.min(1, MOST_VEIL / darkest[1]) ** 2;
  return [darkest[0] * share, darkest[1] * share, darkest[2] * share];
}
/** What red and blue lose beforehand, so that with the black point all three share each loses its own veil. */
function ownBlacks([red, green, blue]: readonly [number, number, number]): Readonly<{ redBlackPermille?: number; blueBlackPermille?: number }> {
  const [r, b] = [red, blue].map(veil => Math.round((veil - green) / (1 - green) * 1000)) as [number, number];
  return { ...(r ? { redBlackPermille: r } : {}), ...(b ? { blueBlackPermille: b } : {}) };
}
/** Less than this is an ordinary photo's black. */
const LEAST_VEIL = 0.02, MOST_VEIL = 0.265;
/** Takes the veil away and lets the brightest things be white again. A photo with nothing near white in it is stretched only so far. */
function withoutVeil(stats: PhotoStatistics, veil: number, middle = 0): Extract<CreativeAssignmentOperationValueV1, { kind: 'curves' }> {
  // The white balance that follows takes light away. Half of it is given back here; with all of it the lamp's brightest channel is cut off.
  const white = Math.max(0.69, Math.min(1, linear(stats.highlightChannel * Math.sqrt(stats.keepsLight ?? 1)) / 0.92));
  return { kind: 'curves', blackPermille: Math.round(veil * -1000) || 0, toePermille: Math.round(middle * 0.7), midPermille: middle,
    shoulderPermille: Math.round(middle * 0.6), whitePermille: Math.round((1 - white) * 1000) };
}

/** Yellowed paper is no yellower than this; a brighter color belongs to the thing itself, a wall or skin. */
const YELLOWED = 0.07;
/** "Bring back the color": the dyes of a print fade unevenly, so its darks turn gray and red and its whites yellow. */
function withoutFading(stats: PhotoStatistics): readonly CreativeAssignmentOperationValueV1[] {
  const veil = veilOf(stats, 0.06), bright = stats.brightColor;
  // Nothing has faded, or the draft has mended it already: then the words ask for more color.
  if (veil < LEAST_VEIL * 0.6 || !bright || stats.draftBendsTones) {
    const vibrance = Math.min(300, stats.safeVibrancePermille ?? 300);
    return [{ kind: 'vibrance', vibrancePermille: Math.max(220, vibrance), saturationPermille: 0 }];
  }
  const curve = withoutVeil(stats, veil, -70);
  // A black-and-white print must not get a tint.
  if ((stats.meanChroma ?? 0) < 0.015) return [curve];
  // Measure yellowing in highlights and red dye creep in midtones (`neutralMean`) so both strong neutral faded
  // prints and warm-toned rooms recover cleanly without over-cooling warm scenes or adding magenta onto red dye lift.
  const redHighlight = Math.min(1 + YELLOWED, Math.max(1 / (1 + YELLOWED), bright[0]));
  const blueHighlight = Math.min(1 + YELLOWED, Math.max(1 / (1 + 2 * YELLOWED), bright[1]));
  const [nR, nG, nB] = stats.neutralMean;
  const hasMid = stats.neutralCount >= 8 && nG > 0.05 && nR > 0 && nB > 0;
  const midRedRatio = hasMid ? nR / nG : redHighlight;
  const midRedExcess = Math.max(0.055, Math.min(0.28, midRedRatio - redHighlight));
  const redMix = Math.min(1.28, redHighlight + midRedExcess * 0.88);
  const [temperature, tint] = whiteBalanceOf(redMix, blueHighlight);
  const clampedTint = Math.round(Math.max(-320, Math.min(80, tint)));
  return [curve, { kind: 'temperature', temperaturePermille: Math.round(temperature * 0.9), tintPermille: clampedTint }];
}

/** Tone and colour adapt independently, so a vivid night scene never gets a flat portrait's recipe. */
export function measuredEnhancement(stats: PhotoStatistics, wish: MeasuredWish): readonly CreativeAssignmentOperationValueV1[] {
  if (wish === 'light') return missingLight(stats);
  if (wish === 'dim' || wish === 'dim again') return lessLight(stats, wish === 'dim again');
  if (wish === 'faded') return withoutFading(stats);
  if (wish === 'even') return [{ kind: 'shadows-highlights', shadowsPermille: SHADE_LIFT, highlightsPermille: 0 }];
  // Curves and `brightColor` are for whole photos.
  if (wish === 'vitality' && stats.brightColor && !stats.draftBendsTones) {
    const own = stats.coloredVeil, veil = own ? own[1] : veilOf(stats, MOST_VEIL);
    // Haze leaves the colors duller than its light alone explains. Its own color is only taken off where the person has named one.
    if (own || veil >= LEAST_VEIL) return [{ ...withoutVeil(stats, veil), ...(own ? ownBlacks(own) : {}) }, ...(!own && (stats.meanChroma ?? 0) > 0.015 ? [{ kind: 'vibrance', vibrancePermille: 60, saturationPermille: 0 } as const] : [])];
  }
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

/** With the light the draft already gives this thing, so that the same words twice do not give all of it twice. */
export const withDraftedLight = (statistics: PhotoStatistics, drafted: CreativeAssignmentOperationValueV1 | null | undefined): PhotoStatistics =>
  drafted?.kind === 'exposure' ? { ...statistics, draftExposureMilliEv: drafted.exposureMilliEv } : statistics;
