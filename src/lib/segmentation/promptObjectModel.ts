// The on-device promptable object model behind Ask's Point and Brush marks: identity, pinned files and input
// preprocessing, shared by the segmentation worker and the tests so both hand the same tensor to the same file.
//
// SAM 2.1 Hiera-Tiny (Meta, Apache-2.0) as published in LiteRT form by litert-community. It runs on the LiteRT
// runtime the editor already ships. The three files are not bundled: they are fetched once, after the person says yes, from
// the pinned revisions below, checked against their byte length and SHA-256, and cached on the device. Only the
// fixed model URLs are requested; nothing about the photograph leaves the device.
//
// Worker-safe: no DOM, React or UI imports. Keep the export names stable; the worker imports them.

export const PROMPT_OBJECT_INPUT_SIZE = 1024;
/** Side of each of the decoder's three square logit planes. */
export const PROMPT_OBJECT_MASK_SIZE = 256;
export const PROMPT_OBJECT_CANDIDATES = 3;
/** The decoder's sparse prompt is fixed at [1, 2, 256]: one point plus padding, or two points. */
export const PROMPT_OBJECT_PROMPT_TOKENS = 2;
export const PROMPT_OBJECT_TOKEN_WIDTH = 256;
export const PROMPT_OBJECT_MEAN = /* @__PURE__ */ Object.freeze([0.485, 0.456, 0.406] as const);
export const PROMPT_OBJECT_STD = /* @__PURE__ */ Object.freeze([0.229, 0.224, 0.225] as const);

export interface PromptObjectModelFile {
  readonly url: string;
  readonly byteLength: number;
  readonly sha256: string;
}

export const PROMPT_OBJECT_MODEL = /* @__PURE__ */ Object.freeze({
  id: 'sam2.1-hiera-tiny-litert-fp16-v1',
  licence: 'Apache-2.0',
  inputSize: PROMPT_OBJECT_INPUT_SIZE,
  maskSize: PROMPT_OBJECT_MASK_SIZE,
  candidates: PROMPT_OBJECT_CANDIDATES,
  promptTokens: PROMPT_OBJECT_PROMPT_TOKENS,
  tokenWidth: PROMPT_OBJECT_TOKEN_WIDTH,
  mean: PROMPT_OBJECT_MEAN,
  std: PROMPT_OBJECT_STD,
  /** Revision-pinned, so the bytes behind each URL cannot change; length and hash are still checked on every load. */
  files: Object.freeze({
    encoder: Object.freeze<PromptObjectModelFile>({
      url: 'https://huggingface.co/litert-community/SAM2.1-Hiera-Tiny-Image-Encoder/resolve/d701df10082ef6bc9d5c47484070813578539df1/sam2_tiny_image_encoder_v2_fp16.tflite',
      byteLength: 80_278_528,
      sha256: '9f87693052c7c9bee2271f86d947420d7409ef0c2bec36c1885335afab90f6be',
    }),
    decoder: Object.freeze<PromptObjectModelFile>({
      url: 'https://huggingface.co/litert-community/SAM2.1-Hiera-Tiny-Mask-Decoder/resolve/8378b56235cbf6e4d74b487c1536e528b0d8c017/sam2_tiny_mask_decoder_v2_fp16.tflite',
      byteLength: 16_968_160,
      sha256: '80d668b19156c548f31a8c8eb3cc1da2127de36e24e96ef923467a1e54c99e76',
    }),
    promptConst: Object.freeze<PromptObjectModelFile>({
      url: 'https://huggingface.co/litert-community/SAM2.1-Hiera-Tiny-Mask-Decoder/resolve/8378b56235cbf6e4d74b487c1536e528b0d8c017/prompt_encode_const.bin',
      byteLength: 3_072,
      sha256: 'c1ac798f0cc0bd5e4b0dc94efe26f2f9dfe4d1d4cec141ab0350580ce7a48588',
    }),
  }),
  /**
   * Tensor shapes as LiteRT reports them (all float32 at the boundary). Match decoder inputs by shape, not index:
   * the encoder's three outputs feed the decoder's args_0, args_2 and args_3, and the sparse prompt is args_1.
   */
  tensors: Object.freeze({
    encoderInput: Object.freeze([1, 3, PROMPT_OBJECT_INPUT_SIZE, PROMPT_OBJECT_INPUT_SIZE] as const),
    imageEmbedding: Object.freeze([1, 256, 64, 64] as const),
    highResFeature1: Object.freeze([1, 64, 128, 128] as const),
    highResFeature0: Object.freeze([1, 32, 256, 256] as const),
    sparsePrompt: Object.freeze([1, PROMPT_OBJECT_PROMPT_TOKENS, PROMPT_OBJECT_TOKEN_WIDTH] as const),
    maskLogits: Object.freeze([1, PROMPT_OBJECT_CANDIDATES, PROMPT_OBJECT_MASK_SIZE, PROMPT_OBJECT_MASK_SIZE] as const),
    iouScores: Object.freeze([1, PROMPT_OBJECT_CANDIDATES] as const),
  }),
});

/** Total first-use download, for progress copy. */
export const PROMPT_OBJECT_DOWNLOAD_BYTES =
  PROMPT_OBJECT_MODEL.files.encoder.byteLength + PROMPT_OBJECT_MODEL.files.decoder.byteLength + PROMPT_OBJECT_MODEL.files.promptConst.byteLength;

/**
 * RGBA to the encoder's NCHW input: the whole frame stretched to 1024 square, ignoring aspect ratio (prompt points
 * and output masks use the same stretch, so they line up without letterbox bookkeeping), area-averaged so a large
 * photograph is not aliased, then ImageNet-normalised `(x / 255 - mean) / std`.
 */
export function preprocessForPromptObject(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): Float32Array {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || rgba.length !== width * height * 4) {
    throw new Error('Invalid image for the object selector.');
  }
  const size = PROMPT_OBJECT_INPUT_SIZE, plane = size * size;
  const out = new Float32Array(3 * plane);
  const span = (count: number, source: number) => {
    const start = new Int32Array(count), end = new Int32Array(count);
    for (let i = 0; i < count; i++) {
      const a = (i * source) / count, b = ((i + 1) * source) / count;
      start[i] = Math.min(source - 1, Math.floor(a));
      end[i] = Math.max(start[i]! + 1, Math.min(source, Math.ceil(b)));
    }
    return { start, end };
  };
  const columns = span(size, width), rows = span(size, height);
  const scaleR = 1 / (255 * PROMPT_OBJECT_STD[0]), scaleG = 1 / (255 * PROMPT_OBJECT_STD[1]), scaleB = 1 / (255 * PROMPT_OBJECT_STD[2]);
  const offR = PROMPT_OBJECT_MEAN[0] / PROMPT_OBJECT_STD[0], offG = PROMPT_OBJECT_MEAN[1] / PROMPT_OBJECT_STD[1], offB = PROMPT_OBJECT_MEAN[2] / PROMPT_OBJECT_STD[2];
  // Each source row is reduced horizontally into one integer sum per output column at most once (the row shared by
  // two neighbouring output rows is kept), then summed vertically. Sums are exact integers, so the result matches a
  // float accumulator exactly: at 50 MP the largest per-output sum is about 10 * 5 * 255 * 4, far inside Uint32.
  const rowCache = new Uint32Array(size * 3), acc = new Uint32Array(size * 3);
  let cachedRow = -1;
  const reduceRow = (sy: number) => {
    const base = sy * width * 4;
    for (let x = 0; x < size; x++) {
      const x1 = columns.end[x]!;
      let r = 0, g = 0, b = 0;
      for (let sx = columns.start[x]!, p = base + sx * 4; sx < x1; sx++, p += 4) { r += rgba[p]!; g += rgba[p + 1]!; b += rgba[p + 2]!; }
      rowCache[x * 3] = r; rowCache[x * 3 + 1] = g; rowCache[x * 3 + 2] = b;
    }
    cachedRow = sy;
  };
  for (let y = 0; y < size; y++) {
    acc.fill(0);
    const y0 = rows.start[y]!, y1 = rows.end[y]!;
    for (let sy = y0; sy < y1; sy++) {
      if (sy !== cachedRow) reduceRow(sy);
      for (let k = 0; k < size * 3; k++) acc[k] += rowCache[k]!;
    }
    for (let x = 0; x < size; x++) {
      const n = 1 / ((columns.end[x]! - columns.start[x]!) * (y1 - y0)), i = y * size + x;
      out[i] = acc[x * 3]! * n * scaleR - offR; out[plane + i] = acc[x * 3 + 1]! * n * scaleG - offG; out[2 * plane + i] = acc[x * 3 + 2]! * n * scaleB - offB;
    }
  }
  return out;
}
