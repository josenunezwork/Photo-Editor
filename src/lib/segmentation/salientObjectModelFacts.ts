// The on-device object segmentation model's size, apart from the model itself. It imports nothing and names no URL
// (only the segmentation root may name the model it downloads), so the project page can say how large the download
// is without loading the model's runtime. salientObjectModel.ts builds the model's identity from it.

/** The pinned model file's length in bytes. */
export const SALIENT_OBJECT_MODEL_BYTES = 176_223_448;
