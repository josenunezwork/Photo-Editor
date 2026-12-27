/**
 * Model files the browser fetches on first use instead of shipping them in the build, each pinned to an immutable
 * revision URL and its SHA-256. The runtime re-checks the hash before compiling; this list is the build-side half:
 * an emitted script may name only these model URLs, and only from the first-use segmentation root, so no entry, boot
 * or install-precached chunk can start a model download.
 */
export const APPROVED_REMOTE_MODEL_ARTIFACTS: Readonly<Record<string, string>> = Object.freeze({
  'https://huggingface.co/litert-community/DIS-ISNet-LiteRT/resolve/1b966dbe2f33bd5ca1299cf94fbab59265210b6b/dis.tflite':
    '0c3c93b6a2a65e7c69137ec82596944e6bfb97d982c75bab03acb0738dbaa087',
  // The on-device object selector behind Ask's Point and Brush marks (promptObjectModel.ts).
  'https://huggingface.co/litert-community/SAM2.1-Hiera-Tiny-Image-Encoder/resolve/d701df10082ef6bc9d5c47484070813578539df1/sam2_tiny_image_encoder_v2_fp16.tflite':
    '9f87693052c7c9bee2271f86d947420d7409ef0c2bec36c1885335afab90f6be',
  'https://huggingface.co/litert-community/SAM2.1-Hiera-Tiny-Mask-Decoder/resolve/8378b56235cbf6e4d74b487c1536e528b0d8c017/sam2_tiny_mask_decoder_v2_fp16.tflite':
    '80d668b19156c548f31a8c8eb3cc1da2127de36e24e96ef923467a1e54c99e76',
  'https://huggingface.co/litert-community/SAM2.1-Hiera-Tiny-Mask-Decoder/resolve/8378b56235cbf6e4d74b487c1536e528b0d8c017/prompt_encode_const.bin':
    'c1ac798f0cc0bd5e4b0dc94efe26f2f9dfe4d1d4cec141ab0350580ce7a48588',
  // The model that fills are started from (behindHole.ts).
  'https://huggingface.co/litert-community/MI-GAN-512-Places2-LiteRT/resolve/75d4375ae01baaf0451bd97a9034bd0c2ba1e6de/migan_fp16.tflite':
    'ef53f8dca69e5ce29629441128322c4d9a0a527b2a043703e0ab497f2463c25f',
  // The larger model that fills by itself (largeFill.worker.ts).
  'https://huggingface.co/michaelgold/big-lama/resolve/98ab7cface89a594b381f32fc7a9f2cae3f91ccc/big-lama.safetensors':
    '326ae1889b92d07c8819c35eaf561f8b290d057536eeb12524b72997f31005ec',
});
export const REMOTE_MODEL_ROOT = 'segmentation-lazy/';
const REMOTE_MODEL_URL = /https?:\/\/[^\s"'`<>]+?\.(?:tflite|onnx|task|safetensors|bin)(?:[/?#][^\s"'`<>]*)?(?=$|[\s"'`<>])/gu;

export function evaluateRemoteModelArtifacts(artifacts: Readonly<Record<string, string>>): string[] {
  const errors: string[] = [];
  for (const [path, source] of Object.entries(artifacts)) {
    const normalizedPath = path.replace(/\\/g, '/').replace(/^\.?\/+/, '');
    for (const [url] of source.matchAll(REMOTE_MODEL_URL)) {
      if (!Object.hasOwn(APPROVED_REMOTE_MODEL_ARTIFACTS, url)) errors.push(`Production artifact ${path} names an unapproved remote model file: ${url}`);
      else if (!normalizedPath.startsWith(REMOTE_MODEL_ROOT)) errors.push(`Production artifact ${path} names the first-use model ${url} outside ${REMOTE_MODEL_ROOT}; only that root may start its download.`);
    }
  }
  return errors;
}
