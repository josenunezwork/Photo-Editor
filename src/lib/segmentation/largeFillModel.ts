import { LARGE_FILL_BYTES } from './largeFillChoice';
import type { PromptObjectModelFile } from './promptObjectModel';

/** Big LaMa (Apache-2.0). Not part of the app: fetched once after the person's yes, from an address whose bytes cannot change, and checked. */
export const LARGE_FILL_FILE: PromptObjectModelFile = /* @__PURE__ */ Object.freeze({
  url: 'https://huggingface.co/michaelgold/big-lama/resolve/98ab7cface89a594b381f32fc7a9f2cae3f91ccc/big-lama.safetensors',
  byteLength: LARGE_FILL_BYTES,
  sha256: '326ae1889b92d07c8819c35eaf561f8b290d057536eeb12524b72997f31005ec',
});

/** What is kept of it on the device: half the bytes, in the graphics card's order (bigLamaWeights.ts). Another order needs another name and hash. */
export const LARGE_FILL_KEPT = /* @__PURE__ */ Object.freeze({
  cache: 'gimpshop-large-fill-v1',
  key: '/large-fill/weights',
  sha256: 'f65d46fe11bc5cc3ea6f5d0d1910f4dddf862157da662d4b1e78aeaceb6cb6e8',
});
