/**
 * The stronger cut-out model behind Ask: BiRefNet V2 lite (ZhengPeng7, MIT; its backbone under Meta's DINOv3 licence) as its
 * author publishes it, in full precision: in half precision 2 of 13 masks came out different. It runs on ONNX Runtime Web,
 * whose WebAssembly file is as large as eight of this app, so it is fetched with the model and not shipped.
 * Both are fetched once, from a fixed revision, checked against SHA-256 and length, and kept on the device.
 * Nothing about a photo is sent anywhere.
 */
import { SALIENT_OBJECT_SIZE as SIZE, type SalientObjectProbability } from './salientObjectModel';

/** The two lengths stand in strongCutterFacts.ts too: its chunk belongs to the page, and a worker that reads this file must not load it. */
export interface PinnedFile { readonly url: string; readonly byteLength: number; readonly sha256: string }

export const STRONG_MODEL_FILE: PinnedFile = {
  url: 'https://huggingface.co/ZhengPeng7/BiRefNet-V2_lite-DIS5K/resolve/d7cd1a5619e74af544957590039dcc3268f68eab/onnx/model.onnx',
  byteLength: 143_916_968,
  sha256: '76ab71c2558d9cc77f53b63724edcd2bf7a42da8eeda48abc41b3332d42e8a52',
};
export const STRONG_RUNTIME_FILE: PinnedFile = {
  url: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort-wasm-simd-threaded.jspi.wasm',
  byteLength: 17_920_659,
  sha256: 'b89a3efceeb6df2ba29a66fef59f48fd7b7c22a62af54c3cfe05e63863a07fd5',
};

const MEAN = [0.485, 0.456, 0.406] as const, SPREAD = [0.229, 0.224, 0.225] as const;
/** Every caller prepares a photo for the finder of before (`x - 0.5`, preprocessForSalientObject): here it becomes this model's own, in place. */
export function preparedForStrong(input: Float32Array): Float32Array {
  const plane = SIZE * SIZE;
  if (input.length !== 3 * plane) throw new Error('Invalid input for the cut-out model.');
  for (let k = 0; k < 3; k += 1) for (let i = k * plane; i < (k + 1) * plane; i += 1) input[i] = (input[i]! + 0.5 - MEAN[k]!) / SPREAD[k]!;
  return input;
}

/** The model gives logits. */
export function strongProbability(values: ArrayLike<number>): SalientObjectProbability {
  if (values.length !== SIZE * SIZE) throw new Error('The cut-out model returned an unexpected output.');
  const alpha = new Uint8Array(values.length);
  for (let i = 0; i < alpha.length; i += 1) {
    const value = values[i]!;
    if (!Number.isFinite(value)) throw new Error('The cut-out model returned an unexpected output.');
    alpha[i] = Math.round(255 / (1 + Math.exp(-value)));
  }
  return { width: SIZE, height: SIZE, alpha };
}
