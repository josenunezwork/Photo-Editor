import { readFile } from 'node:fs/promises';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { deriveFaceConfidenceGridFromLogitsV1, projectPhotoPeopleV1 } from '@/lib/automation/agent/creativePartner/regions/faceRegionMask';
import {
  createLocalSegmentationSelectionCandidate, LOCAL_SEGMENTATION_MODEL, preprocessRgba8ForLocalSegmentation,
  readLocalSegmentationSelectionCandidateAlpha8,
} from '@/lib/automation/spatial/localSegmentation';
import { plainBackgroundCutout } from '@/lib/marketplace/plainBackgroundCutout';
import { loadLiteRtInNode, type LiteRtNodeCompiledModel, type LiteRtNodeModule } from '../marketplaceBatch/liteRtNode';

async function loadPersonModel() {
  const bytes = new Uint8Array(await readFile(new URL('../../src/assets/models/selfie_multiclass_256x256.tflite', import.meta.url)));
  if (bytes.byteLength !== LOCAL_SEGMENTATION_MODEL.byteLength || await sha256Bytes(bytes) !== LOCAL_SEGMENTATION_MODEL.sha256) {
    throw new Error('The bundled person model failed its integrity check.');
  }
  const module = await loadLiteRtInNode();
  return { module, model: await module.loadAndCompile(bytes, { accelerator: 'wasm' }) };
}

/**
 * The role batch's people check, the same rule as the project screen (`projectPhotoPeopleV1`): a face, unless it is a product mark, or a
 * body-outline matte over a large share of the frame. One selfie-model pass gives both the matte and the face grid.
 */
export function openRoleMethodPeopleCheck() {
  let state: Promise<{ module: LiteRtNodeModule; model: LiteRtNodeCompiledModel }> | undefined;
  return {
    async check(frame: { readonly width: number; readonly height: number; readonly rgba: Uint8Array }): Promise<'detected' | 'clear'> {
      const { module, model } = await (state ??= loadPersonModel());
      const { input, preprocess } = preprocessRgba8ForLocalSegmentation(frame.rgba, frame.width, frame.height);
      const tensor = new module.Tensor(input, [1, 256, 256, 3]);
      const outputs = await model.run(tensor).finally(() => tensor.delete());
      try {
        const logits = outputs.length === 1 ? await outputs[0]!.data() : null;
        if (!(logits instanceof Float32Array)) throw new Error('The people check returned invalid output.');
        const binding = { source: frame, document: frame, documentId: 'local-role-method', revision: 0, generation: 0,
          sourceDigest: await sha256Bytes(frame.rgba), width: frame.width, height: frame.height };
        let person = null as Uint8Array | null;
        try {
          person = readLocalSegmentationSelectionCandidateAlpha8(await createLocalSegmentationSelectionCandidate({
            binding, rgba: frame.rgba, kind: 'subject', threshold: 0.55, backend: 'wasm', preprocess, logits }));
        } catch (error) {
          if (!(error instanceof Error && error.message === 'The local segmentation selection candidate is empty.')) throw error;
        }
        const face = deriveFaceConfidenceGridFromLogitsV1(logits, preprocess);
        const product = face ? plainBackgroundCutout({ width: frame.width, height: frame.height, data: frame.rgba }) : null;
        return projectPhotoPeopleV1({ face, width: frame.width, height: frame.height, product, person });
      } finally {
        outputs.forEach(output => output.delete());
      }
    },
    async close() {
      const loaded = await state?.catch(() => undefined);
      loaded?.model.delete();
      state = undefined;
    },
  };
}
