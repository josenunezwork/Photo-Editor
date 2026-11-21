import { sha256Bytes } from '@/lib/automation/core/digest';
import { UPSCALE_TILE_SIZE, renderGeneralImageUpscale, type GeneralImageUpscaler } from './upscaleRaster';

type LiteRt = typeof import('@litertjs/core');
export const UPSCALE_MODEL_BYTES = 45_756;
export const UPSCALE_MODEL_SHA256 = '567638b215ac331ba47adca201618471e298520b8a7a8760e970e60fbc06a428';

/** Each draft owns its tensors and model until it settles, including after a Stop during native inference. */
export function createLiteRtGeneralImageUpscaler(load: (signal: AbortSignal) => Promise<{ module: LiteRt; bytes: Uint8Array }>): GeneralImageUpscaler {
  return async (source, target, signal) => {
    const { module, bytes } = await load(signal);
    if (bytes.byteLength !== UPSCALE_MODEL_BYTES || await sha256Bytes(bytes) !== UPSCALE_MODEL_SHA256) throw new Error('The bundled upscale model failed its integrity check.');
    signal.throwIfAborted();
    const model = await module.loadAndCompile(bytes, { accelerator: 'wasm' });
    try {
      return await renderGeneralImageUpscale(source, target, async data => {
        const tensor = new module.Tensor(data, [1, UPSCALE_TILE_SIZE, UPSCALE_TILE_SIZE, 1]);
        let outputs: Awaited<ReturnType<typeof model.run>> = [];
        try {
          outputs = await model.run(tensor);
          if (outputs.length !== 1) throw new Error('Unexpected upscale tensor count.');
          const values = await outputs[0]!.data();
          if (!(values instanceof Float32Array)) throw new Error('Unexpected upscale tensor type.');
          return values.slice();
        } finally {
          outputs.forEach(output => output.delete());
          tensor.delete();
        }
      }, signal);
    } finally { model.delete(); }
  };
}
