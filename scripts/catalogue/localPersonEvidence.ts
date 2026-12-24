import { readFile } from 'node:fs/promises';
import { sha256Bytes } from '@/lib/automation/core/digest';
import {
  createLocalSegmentationSelectionCandidate, LOCAL_SEGMENTATION_MODEL, preprocessRgba8ForLocalSegmentation,
  readLocalSegmentationSelectionCandidateAlpha8,
} from '@/lib/automation/spatial/localSegmentation';
import type { LocalObjectModelPorts } from '@/lib/segmentation/localObjectSubject';
import type { LocalModelRun } from '../marketplaceBatch/localObjectModel';
import { loadLiteRtInNode, type LiteRtNodeCompiledModel, type LiteRtNodeModule } from '../marketplaceBatch/liteRtNode';

async function loadPersonModel() {
  const bytes = new Uint8Array(await readFile(new URL('../../src/assets/models/selfie_multiclass_256x256.tflite', import.meta.url)));
  if (bytes.byteLength !== LOCAL_SEGMENTATION_MODEL.byteLength || await sha256Bytes(bytes) !== LOCAL_SEGMENTATION_MODEL.sha256) {
    throw new Error('The bundled person model failed its integrity check.');
  }
  const module = await loadLiteRtInNode();
  return { module, model: await module.loadAndCompile(bytes, { accelerator: 'wasm' }) };
}

async function runOwnPersonModel({ module, model }: { module: LiteRtNodeModule; model: LiteRtNodeCompiledModel }, input: Float32Array) {
  const tensor = new module.Tensor(input, [1, 256, 256, 3]);
  const outputs = await model.run(tensor).finally(() => tensor.delete());
  try {
    const logits = outputs.length === 1 ? await outputs[0]!.data() : null;
    if (!(logits instanceof Float32Array)) throw new Error('The people check returned invalid output.');
    return logits.slice();
  } finally {
    outputs.forEach(output => output.delete());
  }
}

/**
 * The role batch needs only the bundled people check, so the optional object model is never loaded. `skin` reads bare skin
 * instead of the whole person with clothes and what they hold. `threshold` is the least confidence a pixel counts at.
 * With `runModel` the same model runs where it is already loaded, on the input prepared here.
 */
export function openLocalPersonModel(kind: 'subject' | 'skin' = 'subject', threshold = 0.55, runModel?: LocalModelRun) {
  let state: Promise<{ module: LiteRtNodeModule; model: LiteRtNodeCompiledModel }> | undefined;
  return {
    async segmentPeople(frame: Parameters<LocalObjectModelPorts['segmentPeople']>[0]) {
      const { input, preprocess } = preprocessRgba8ForLocalSegmentation(frame.rgba, frame.width, frame.height);
      const logits = runModel ? await runModel('people', input) : await runOwnPersonModel(await (state ??= loadPersonModel()), input);
      try {
        const binding = { source: frame, document: frame, documentId: 'local-role-method', revision: 0, generation: 0,
          sourceDigest: await sha256Bytes(frame.rgba), width: frame.width, height: frame.height };
        const candidate = await createLocalSegmentationSelectionCandidate({ binding, rgba: frame.rgba,
          kind, threshold, backend: 'wasm', preprocess, logits });
        const alpha = readLocalSegmentationSelectionCandidateAlpha8(candidate);
        if (!alpha) throw new Error('Local person evidence is unavailable.');
        return alpha;
      } catch (error) {
        if (error instanceof Error && error.message === 'The local segmentation selection candidate is empty.') return null;
        throw error;
      }
    },
    async close() {
      const loaded = await state?.catch(() => undefined);
      loaded?.model.delete();
      state = undefined;
    },
  };
}
