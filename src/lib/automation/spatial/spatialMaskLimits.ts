// Apart from the store: the mask authority and the segmentation worker read these limits without the database code.
export const SPATIAL_MASK_MAX_DIMENSION = 8_192;
export const SPATIAL_MASK_MAX_PIXELS = 16 * 1024 * 1024;
export const SPATIAL_MASK_MAX_COVERAGE = 0.5;
