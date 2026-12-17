/** Model identity shared by the native runner and its browser-facing response parsers. */
export const SAM31_MODEL_ID = 'sam3.1-multiplex' as const;
export const SAM31_BACKEND = 'mps' as const;
/**
 * Which runtime computed the image encoding the MPS decoder read: PyTorch on MPS, or the compiled Core ML fp16 model set
 * up by sam31CoremlConvert.py. Masks may differ by a pixel between them, so runs and saved results record it.
 */
export const SAM31_ENCODERS = ['mps', 'coreml-fp16'] as const;
export type Sam31Encoder = (typeof SAM31_ENCODERS)[number];
export const SAM31_CHECKPOINT_SHA256 = '0567debeec80ba4ac6369540c6c248025283cb3ff2b92827509e57e2b3541cb6' as const;
