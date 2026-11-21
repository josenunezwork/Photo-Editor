import { sha256Bytes } from '@/lib/automation/core/digest';
import { localMethodCatalog, localMethodIdentity } from './methodLocalCatalog';
import { digestGeneralImageMethodDefinition, parseStoredGeneralImageMethodDefinition } from './methodProtocol';
import { acceptMethodSampleTrial, createMethodSampleProof, methodSampleWitness, runMethodSampleTrial, type MethodProofContext, type MethodSampleProof } from './methodSampleProof';
import type { LocalMethodRunOptions, LocalMethodSource } from './methodLocalRunner';
import type { GeneralImageMethodVersion } from './methodTypes';

export async function sampleTestVersion(targetEdge = 32): Promise<GeneralImageMethodVersion> {
  const catalog = await localMethodCatalog();
  const definition = parseStoredGeneralImageMethodDefinition({
    schema: 'general-image-method-v6', name: 'Studio', purpose: 'Frame', appliesWhen: 'Single product', excludes: 'Glass', guidance: '',
    parameters: [{ name: 'margin', type: 'number', min: 0.05, max: 0.2, default: 0.1 }], referenceSlots: [],
    artifact: { kind: 'recipe', execution: 'device-local', capabilityRevision: catalog.revision, referenceProfileDigest: null,
      targetProfile: { width: targetEdge, height: targetEdge, background: '#ffffff', tone: { mode: 'preserve' }, shadow: 'keep' }, limits: catalog.limits,
      helpers: [{ ...await localMethodIdentity('subject-evidence'), policy: 'plain-or-admitted-matte' },
        { ...await localMethodIdentity('frame-subject'), margin: { parameter: 'margin' } },
        { ...await localMethodIdentity('background-fill'), mode: 'plain-or-admitted-matte' },
        { ...await localMethodIdentity('shadow'), preserve: true }],
      recipe: { id: 'studio', name: 'Studio', description: 'Frame', loop: 'product-cleanup', tags: [], steps: [{ type: 'fit-to-window' }] },
      checks: [{ ...await localMethodIdentity('source-preservation'), scope: 'subject', unit: 'fraction', required: true, maximum: 0 },
        { ...await localMethodIdentity('output-size'), scope: 'output', unit: 'pixels', required: true }], onCheckFailure: 'needs-check' },
  });
  if (!definition) throw new Error('Invalid fixture');
  return { methodId: 'studio', version: 1, parentDigest: null, contentDigest: await digestGeneralImageMethodDefinition(definition), definition, provenance: { model: 'host', route: 'routine' } };
}
export async function sampleTestSources(count = 3, scale = 1): Promise<LocalMethodSource[]> {
  return Promise.all(Array.from({ length: count }, async (_, index) => {
    const width = (80 + index * 10) * scale, height = 80 * scale;
    const rgba = new Uint8Array(width * height * 4);
    for (let y = 20 * scale; y < 60 * scale; y++) for (let x = 20 * scale; x < 60 * scale; x++) rgba.set([80 + index, 100, 120, 255], (y * width + x) * 4);
    return { width, height, rgba, identity: `photo-${index}`, revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' as const,
      originalByteDigest: await sha256Bytes(rgba) };
  }));
}
export async function sampleTestProof(version: GeneralImageMethodVersion, count = 3, options?: LocalMethodRunOptions, sourceScale = 1) {
  const sources = await sampleTestSources(count, sourceScale);
  const samples = await Promise.all(sources.map((s, i) => methodSampleWitness(`sample-${i}`, s)));
  if (samples.some(s => !s)) throw new Error('Invalid samples');
  const context: MethodProofContext = { version, parameters: {}, samples: samples.filter(s => s !== null) };
  const trials = await Promise.all(sources.map((source, i) => runMethodSampleTrial(version, context.samples[i]!, source, {}, options)));
  for (const trial of trials) if (!trial || !await acceptMethodSampleTrial(trial)) throw new Error(`Unaccepted trial: ${JSON.stringify(trial?.result.receipt)}`);
  const proof = await createMethodSampleProof(context, trials.filter(t => t !== null));
  if (!proof) throw new Error('Missing proof');
  return { context, trials: trials.filter(t => t !== null), proof, sources };
}

export async function staleSampleTestLook(version: GeneralImageMethodVersion, proof: MethodSampleProof) {
  const definition = structuredClone(version.definition);
  if (definition.schema !== 'general-image-method-v6') throw new Error('Expected a local fixture');
  const helper = definition.artifact.helpers[0]!;
  Object.assign(helper, { digest: 'a'.repeat(64) });
  const contentDigest = await digestGeneralImageMethodDefinition(definition);
  return { version: { ...version, definition, contentDigest },
    proof: { ...proof, methodContentDigest: contentDigest, catalogDigest: 'b'.repeat(64) } };
}
