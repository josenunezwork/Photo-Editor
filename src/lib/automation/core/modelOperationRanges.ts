type FieldRanges = Readonly<Record<string, readonly (readonly [string, number, number])[]>>;

// Registries read these bounds while loading; keep this module free of runtime imports.
/**
 * `.codex/cp2-runtime-and-capabilities.md` § 2: the deliberately conservative values a MODEL-backed
 * route may propose. ADR 0099 leaves them exactly as CP2 set them; `providerResponse.ts` admits a
 * model proposal only inside them and the coordinator refuses a model-origin graph that moves a value
 * outside them (`creativeAssignmentGraphWithinCp2BoundsV1`).
 */
export const CREATIVE_ASSIGNMENT_CP2_FIELD_RANGES_V1: FieldRanges = Object.freeze({
  exposure: [['exposureMilliEv', -2000, 2000]],
  'brightness-contrast': [['brightnessPermille', -300, 300], ['contrastPermille', -300, 300]],
  temperature: [['temperaturePermille', -600, 600], ['tintPermille', -250, 250]],
  vibrance: [['vibrancePermille', -400, 400], ['saturationPermille', -400, 400]],
  clarity: [['amountPermille', -300, 300], ['radiusPixels', 1, 64]],
  'gaussian-blur': [['stdDevMilliPixels', 0, 24000]],
  sharpen: [['stdDevMilliPixels', 240, 2000], ['scalePermille', 0, 1500], ['thresholdPermille', 0, 100]],
});
