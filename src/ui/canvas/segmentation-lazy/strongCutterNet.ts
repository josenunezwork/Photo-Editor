/** The stronger cut-out model (lib/segmentation/strongCutterModel.ts) on the graphics chip, for a page or a worker that has its two files already. */
import * as ort from 'onnxruntime-web/jspi';

import { discInput, isDisc } from '@/lib/segmentation/knownDisc';
import { preparedForStrong, strongProbability } from '@/lib/segmentation/strongCutterModel';
import { SALIENT_OBJECT_SIZE as SIZE, type SalientObjectProbability } from '@/lib/segmentation/salientObjectModel';

/** Takes a photo as the finder of before gets it (preprocessForSalientObject), and keeps that memory for itself. */
export type StrongLook = (input: Float32Array) => Promise<SalientObjectProbability>;

/** Throws on a chip that does not run it, or runs it wrongly. */
export async function openStrongCutter(runtime: Uint8Array<ArrayBuffer>, model: Uint8Array<ArrayBuffer>): Promise<StrongLook> {
  // Given by hand, it looks for no file of its own.
  ort.env.wasm.wasmBinary = runtime.byteLength === runtime.buffer.byteLength ? runtime.buffer : runtime.slice().buffer;
  ort.env.wasm.numThreads = 1;
  // A buffer goes once the steps that used it are through: the fewer steps wait on the card, the less it holds. With one it is 2.9 GB at the most, with 4 it was 3.5, with 16 it was 5.1, and a photo takes as long.
  const session = await ort.InferenceSession.create(model, { executionProviders: [{ name: 'webgpu', storageBufferCacheMode: 'lazyRelease' }], extra: { ep: { webgpuexecutionprovider: { maxNumPendingDispatches: '1' } } } });
  const look: StrongLook = async (input) => {
    const given = new ort.Tensor('float32', preparedForStrong(input), [1, 3, SIZE, SIZE]), made = await session.run({ [session.inputNames[0]!]: given }), out = made[session.outputNames[0]!]!;
    try { return strongProbability(await out.getData() as Float32Array); } finally { out.dispose(); given.dispose(); }
  };
  if (!isDisc(await look(discInput()))) { await session.release(); throw new Error('This device does not run the stronger cut-out model correctly.'); }
  return look;
}
