export const GENERAL_IMAGE_METHOD_REFERENCE_DECODE_REVISION = 'general-image-raster-decode-v1' as const;
export const GENERAL_IMAGE_METHOD_REFERENCE_WITNESS_DOMAIN = 'general-image-method-reference-witness-v1' as const;
export const GENERAL_IMAGE_METHOD_REFERENCE_LIMITS = /*#__PURE__*/ Object.freeze({ references: 1, pixels: 2_000_000, pngBytes: 8 * 1024 * 1024 });

/** Stable reference content identity excludes filenames, paths and task-local asset identifiers. */
export interface GeneralImageMethodReferenceWitness {
  readonly slotName: string;
  readonly width: number;
  readonly height: number;
  readonly pixelDigest: string;
  readonly canonicalPngDigest: string;
  readonly canonicalPngBytes: number;
  readonly decodeRevision: typeof GENERAL_IMAGE_METHOD_REFERENCE_DECODE_REVISION;
}
