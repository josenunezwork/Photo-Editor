import { deflateSync } from 'fflate';
import { methodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { readProjectMethodSource } from '@/lib/automation/project/jobs/projectMethodSourceReader';
import type { PreparedObjectProbability } from '@/lib/library/projectPhotoPrepStore';
import type { ProjectPhotoObjectPrepRequest } from '@/lib/library/projectPhotoPrepScheduler';
import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';
import { LOCAL_MODEL_CACHE, ObjectSegmentationRuntime } from './objectSegmentationRuntime';

/** A disappearing or corrupt cache entry ends the warm-up without going to the network. */
async function cachedModel() {
  const response = await caches.match(SALIENT_OBJECT_MODEL.url, { cacheName: LOCAL_MODEL_CACHE });
  if (!response) throw new Error('The local model is not cached.');
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length !== SALIENT_OBJECT_MODEL.byteLength || await sha256Bytes(bytes) !== SALIENT_OBJECT_MODEL.sha256) {
    throw new Error('The cached local model is invalid.');
  }
  return bytes;
}

const runtime = new ObjectSegmentationRuntime({
  loadModelBytes: cachedModel,
  wasmUrl: new URL(`${import.meta.env.BASE_URL}litert-wasm/`, globalThis.location.origin).href,
});

async function prepareObject({ ref, witness: preparedWitness }: ProjectPhotoObjectPrepRequest): Promise<PreparedObjectProbability | null> {
  const source = await readProjectMethodSource({ documents: [ref] }, ref.id, {
    maxPixels: 64_000_000,
    ensureReadPermission: async handle => await handle.queryPermission?.({ mode: 'read' }) === 'granted',
  });
  const witness = await methodSampleWitness(ref.id, source);
  if (!witness || witness.pixelDigest !== preparedWitness.pixelDigest
    || witness.originalByteDigest !== preparedWitness.originalByteDigest) return null;
  const { width, height, alpha } = await runtime.segment(source);
  return { width, height, alpha: { bytes: deflateSync(alpha, { level: 1 }), length: alpha.length } };
}

const worker = globalThis as unknown as {
  onmessage: (event: MessageEvent<ProjectPhotoObjectPrepRequest>) => void;
  postMessage: (result: Awaited<ReturnType<typeof prepareObject>>) => void;
};
worker.onmessage = ({ data }) => {
  void prepareObject(data).then(result => worker.postMessage(result), () => worker.postMessage(null));
};
