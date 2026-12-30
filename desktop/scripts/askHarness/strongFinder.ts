/** The strong finder of the app (segmentation/strongCutterModel.ts) for the harness: on the processor instead of the graphics card, so slower and with the same outline. */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

import type { Pixels } from '@/lib/automation/askChain/types';
import { preprocessForSalientObject } from '@/lib/segmentation/salientObjectModel';
import { preparedForStrong, strongProbability } from '@/lib/segmentation/strongCutterModel';

const SIZE = 1024;
type Ort = typeof import('onnxruntime-web');
export function strongFinder(folder: string): (photo: Pixels) => Promise<Uint8Array> {
  const load = createRequire(join(process.cwd(), 'package.json')), ort = load(resolve('node_modules/onnxruntime-web/dist/ort.node.min.js')) as Ort;
  ort.env.wasm.numThreads = 6;
  let opened: ReturnType<Ort['InferenceSession']['create']> | null = null;
  return async (photo) => {
    opened ??= ort.InferenceSession.create(readFileSync(join(folder, 'model.onnx')), { executionProviders: ['wasm'] });
    const session = await opened, { data, height, width } = photo, input = preparedForStrong(preprocessForSalientObject(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), width, height));
    const came = await session.run({ [session.inputNames[0]!]: new ort.Tensor('float32', input, [1, 3, SIZE, SIZE]) }), small = strongProbability(came[session.outputNames[0]!]!.data as Float32Array).alpha, out = new Uint8Array(width * height);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const u = Math.min(SIZE - 1.001, Math.max(0, (x + 0.5) * SIZE / width - 0.5)), v = Math.min(SIZE - 1.001, Math.max(0, (y + 0.5) * SIZE / height - 0.5)), l = Math.floor(u), t = Math.floor(v), p = t * SIZE + l;
      out[y * width + x] = Math.round((small[p]! * (1 - u + l) + small[p + 1]! * (u - l)) * (1 - v + t) + (small[p + SIZE]! * (1 - u + l) + small[p + SIZE + 1]! * (u - l)) * (v - t));
    }
    return out;
  };
}
