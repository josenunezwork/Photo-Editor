import type { Plugin } from 'vite';

const FILE = 'new URL("ort-wasm-simd-threaded.jspi.wasm",import.meta.url)';

/** ONNX Runtime names its 18 MB WebAssembly file as an asset, so a build would ship it. It comes with the model's download instead (`strongCutterModel.ts`) and is handed over by the worker. */
export function onnxRuntimeFileStaysOut(): Plugin {
  return {
    name: 'onnx-runtime-file-stays-out',
    apply: 'build',
    enforce: 'pre',
    transform(source, id) {
      if (!id.includes('node_modules/onnxruntime-web/')) return null;
      if (!source.includes(FILE)) this.error('onnxruntime-web names its WebAssembly file in another way now; update onnx-runtime-file.ts with it.');
      return { code: source.replaceAll(FILE, 'new URL(import.meta.url)'), map: null };
    },
  };
}
