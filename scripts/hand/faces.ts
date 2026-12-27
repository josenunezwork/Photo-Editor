import { readFile } from 'node:fs/promises';
import { findFacesInTiledFrame } from '@/lib/pixelOps/hidePrivate/findPrivateFaces';
import { facePlaces } from '@/lib/hand/placesFace';
import type { OfferedPlace } from '@/lib/hand/placesStain';
import type { HandPhoto } from '@/lib/hand/snapPath';
import { loadLiteRtInNode } from '../marketplaceBatch/liteRtNode';

/** The faces in a photo for a program without a window: the app's own bundled finder, run right here. */
export async function faces(photo: HandPhoto): Promise<OfferedPlace[]> {
  const bytes = new Uint8Array(await readFile(new URL('../../src/assets/models/selfie_multiclass_256x256.tflite', import.meta.url))), module = await loadLiteRtInNode(), model = await module.loadAndCompile(bytes, { accelerator: 'wasm' });
  try {
    const found = await findFacesInTiledFrame({ width: photo.width, height: photo.height, rgba: new Uint8Array(photo.data) }, photo.width, photo.height, async (rgba) => {
      const input = Float32Array.from({ length: 256 * 256 * 3 }, (_, i) => rgba[Math.floor(i / 3) * 4 + i % 3]! / 255), tensor = new module.Tensor(input, [1, 256, 256, 3]), outputs = await model.run(tensor).finally(() => tensor.delete());
      try { return (await outputs[0]!.data() as Float32Array).slice(); } finally { outputs.forEach((one) => one.delete()); }
    }, new AbortController().signal);
    return facePlaces(photo, found);
  } finally { model.delete(); }
}
