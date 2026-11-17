import { localMethodCatalog, localMethodIdentity } from '@/lib/automation/generalImage/methodLocalCatalog';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';

export async function localMethodFixture(): Promise<Extract<GeneralImageMethodDefinition, { schema: 'general-image-method-v6' }>> {
  const catalog = await localMethodCatalog();
  return { schema: 'general-image-method-v6', name: 'Studio', purpose: 'Centre on white', appliesWhen: 'Complete product with alpha', excludes: 'Ambiguous scenes', guidance: '',
    parameters: [{ name: 'margin', type: 'number', min: 0.05, max: 0.2, default: 0.1 }], referenceSlots: [],
    artifact: { kind: 'recipe', execution: 'device-local', capabilityRevision: catalog.revision, referenceProfileDigest: null,
      targetProfile: { width: 120, height: 120, background: '#ffffff', tone: { mode: 'preserve' }, shadow: 'remove' }, limits: catalog.limits,
      helpers: [
        { ...await localMethodIdentity('subject-evidence'), policy: 'plain-or-admitted-matte' },
        { ...await localMethodIdentity('frame-subject'), margin: { parameter: 'margin' } },
        { ...await localMethodIdentity('background-fill'), mode: 'plain-or-admitted-matte' },
      ], recipe: { id: 'studio', name: 'Studio', description: 'Studio', loop: 'product-cleanup', tags: [], steps: [{ type: 'fit-to-window' }] },
      checks: [
        { ...await localMethodIdentity('source-preservation'), scope: 'subject', unit: 'fraction', required: true, maximum: 0 },
        { ...await localMethodIdentity('output-size'), scope: 'output', unit: 'pixels', required: true },
      ], onCheckFailure: 'needs-check' } };
}
export function localMethodPixels() {
  const width = 200, height = 160, rgba = new Uint8Array(width * height * 4);
  for (let y = 30; y < 130; y++) for (let x = 50; x < 150; x++) rgba.set([80, 100, 120, 255], (y * width + x) * 4);
  return { width, height, rgba };
}
