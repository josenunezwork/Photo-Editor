/**
 * Verifies that the decoded full-resolution pre/post composite PNG samples are
 * byte-identical at every unselected mask pixel. This deliberately examines
 * straight sRGB8 RGBA artifact samples, not compressed PNG bytes, source-layer
 * storage, hidden RGB before encoding, or a scaled preview.
 */
export interface RegionalBlurDecodedRgba8 {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

export const REGIONAL_BLUR_FULL_RESOLUTION_VERIFICATION_BASIS =
  'pre-post-full-resolution-composite-png-decoded-rgba8-v1' as const;
export const REGIONAL_BLUR_BACKGROUND_COMPLEMENT_VERIFICATION_BASIS =
  'pre-post-full-resolution-composite-png-decoded-rgba8-background-complement-v2' as const;

export type RegionalBlurMaskApplication =
  | 'stored-alpha8-direct-v1'
  | 'stored-subject-alpha8-to-background-binary-complement-v1';

export interface RegionalBlurFullResolutionIntegrityEvidence {
  readonly outputEncoding: 'png-srgb8';
  readonly unselectedSrgb8Verified: true;
  readonly verificationBasis: typeof REGIONAL_BLUR_FULL_RESOLUTION_VERIFICATION_BASIS | typeof REGIONAL_BLUR_BACKGROUND_COMPLEMENT_VERIFICATION_BASIS;
}

export function regionalBlurUnselectedRgba8Matches(
  before: RegionalBlurDecodedRgba8,
  after: RegionalBlurDecodedRgba8,
  maskAlpha8: Uint8Array,
  documentWidth: number,
  documentHeight: number,
  application: RegionalBlurMaskApplication = 'stored-alpha8-direct-v1',
): boolean {
  if (
    !Number.isSafeInteger(documentWidth) ||
    !Number.isSafeInteger(documentHeight) ||
    documentWidth <= 0 ||
    documentHeight <= 0 ||
    before.width !== documentWidth ||
    before.height !== documentHeight ||
    after.width !== documentWidth ||
    after.height !== documentHeight
  ) return false;

  const pixelCount = documentWidth * documentHeight;
  if (
    !Number.isSafeInteger(pixelCount) ||
    maskAlpha8.byteLength !== pixelCount ||
    before.data.byteLength !== pixelCount * 4 ||
    after.data.byteLength !== pixelCount * 4
  ) return false;

  for (let pixel = 0; pixel < pixelCount; pixel += 1) {
    const selected = application === 'stored-subject-alpha8-to-background-binary-complement-v1'
      ? maskAlpha8[pixel] !== 255
      : maskAlpha8[pixel] !== 0;
    if (selected) continue;
    const offset = pixel * 4;
    if (
      before.data[offset] !== after.data[offset] ||
      before.data[offset + 1] !== after.data[offset + 1] ||
      before.data[offset + 2] !== after.data[offset + 2] ||
      before.data[offset + 3] !== after.data[offset + 3]
    ) return false;
  }
  return true;
}

/** Returns evidence only after the exact decoded full-resolution comparison passes. */
export function verifyRegionalBlurFullResolutionPngIntegrity(
  before: RegionalBlurDecodedRgba8,
  after: RegionalBlurDecodedRgba8,
  maskAlpha8: Uint8Array,
  documentWidth: number,
  documentHeight: number,
  application: RegionalBlurMaskApplication = 'stored-alpha8-direct-v1',
): RegionalBlurFullResolutionIntegrityEvidence | null {
  if (!regionalBlurUnselectedRgba8Matches(before, after, maskAlpha8, documentWidth, documentHeight, application))
    return null;
  return Object.freeze({
    outputEncoding: 'png-srgb8' as const,
    unselectedSrgb8Verified: true as const,
    verificationBasis: application === 'stored-subject-alpha8-to-background-binary-complement-v1'
      ? REGIONAL_BLUR_BACKGROUND_COMPLEMENT_VERIFICATION_BASIS
      : REGIONAL_BLUR_FULL_RESOLUTION_VERIFICATION_BASIS,
  });
}
