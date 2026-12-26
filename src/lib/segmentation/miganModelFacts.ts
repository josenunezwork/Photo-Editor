// The on-device MI-GAN fill model's byte length, apart from the model itself. It imports nothing and names no URL
// (only the first-use segmentation root may name the model it downloads), so the ask line can state the download size
// without loading the model's runtime. `miganRuntime.ts` builds the model descriptor from it.

/** The pinned `migan_fp16.tflite` file's length in bytes. */
export const MIGAN_MODEL_BYTES = 16_312_640;
