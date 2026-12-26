import { FILL_MODEL_BYTES } from './fillModelChoice';
import type { PromptObjectModelFile } from './promptObjectModel';

/** MI-GAN 512 (MIT). Not part of the app: fetched once after the person's yes, from an address whose bytes cannot change, and checked on every load. */
export const FILL_MODEL_FILE: PromptObjectModelFile = /* @__PURE__ */ Object.freeze({
  url: 'https://huggingface.co/litert-community/MI-GAN-512-Places2-LiteRT/resolve/75d4375ae01baaf0451bd97a9034bd0c2ba1e6de/migan_fp16.tflite',
  byteLength: FILL_MODEL_BYTES,
  sha256: 'ef53f8dca69e5ce29629441128322c4d9a0a527b2a043703e0ab497f2463c25f',
});
