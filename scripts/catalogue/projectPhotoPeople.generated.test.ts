import { readFileSync } from 'node:fs';
import jpeg from 'jpeg-js';
import { afterAll, describe, expect, it } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import {
  createLocalSegmentationSelectionCandidate, preprocessRgba8ForLocalSegmentation, readLocalSegmentationSelectionCandidateAlpha8,
} from '@/lib/automation/spatial/localSegmentation';
import { plainBackgroundCutout } from '@/lib/marketplace/plainBackgroundCutout';
import { loadLiteRtInNode, type LiteRtNodeCompiledModel, type LiteRtNodeModule } from '../marketplaceBatch/liteRtNode';
import { deriveFaceConfidenceGridFromLogitsV1, PERSON_MATTE_HOLD_SHARE_V1, personMatteShareV1, projectPhotoPeopleV1 } from '@/lib/automation/agent/creativePartner/regions/faceRegionMask';

// Generated (not shop) photos at half size: five people-free products and two photos of a person.
const FIXTURES = new URL('../../src/ui/canvas/segmentation-lazy/__fixtures__/generated-products/', import.meta.url);
let loaded = null as Promise<{ module: LiteRtNodeModule; model: LiteRtNodeCompiledModel }> | null;
const model = () => loaded ??= (async () => {
  const module = await loadLiteRtInNode();
  const bytes = new Uint8Array(readFileSync(new URL('../../src/assets/models/selfie_multiclass_256x256.tflite', import.meta.url)));
  return { module, model: await module.loadAndCompile(bytes, { accelerator: 'wasm' }) };
})();
afterAll(async () => { (await loaded)?.model.delete(); });

async function evidence(name: string) {
  const image = jpeg.decode(readFileSync(new URL(`${name}.jpg`, FIXTURES)), { useTArray: true });
  const { width, height } = image;
  const rgba = new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.byteLength);
  const { module, model: compiled } = await model();
  const { input, preprocess } = preprocessRgba8ForLocalSegmentation(rgba, width, height);
  const tensor = new module.Tensor(input, [1, 256, 256, 3]);
  const outputs = await compiled.run(tensor).finally(() => tensor.delete());
  try {
    const logits = await outputs[0]!.data() as Float32Array;
    const binding = { source: {}, document: {}, documentId: 'generated', revision: 0, generation: 0, sourceDigest: await sha256Bytes(rgba), width, height };
    const person = readLocalSegmentationSelectionCandidateAlpha8(await createLocalSegmentationSelectionCandidate({
      binding, rgba, kind: 'subject', threshold: 0.55, backend: 'wasm', preprocess, logits }));
    const face = deriveFaceConfidenceGridFromLogitsV1(logits, preprocess);
    return { width, height, face, person, product: plainBackgroundCutout({ width, height, data: rgba }) };
  } finally { outputs.forEach(output => output.delete()); }
}

describe('project photo people check on generated photos', () => {
  it.each(['w03-sneaker', 'w05-bottle', 'w06-backpack', 'w10-two-bottles'])('releases the people-free product %s', async name => {
    const e = await evidence(name);
    expect(e.face).toBeNull();
    // The bug: the body-outline matte marks part of the product, so "any matte pixel" held it.
    expect(e.person?.some(v => v >= 128)).toBe(true);
    expect(personMatteShareV1(e.person)).toBeLessThan(PERSON_MATTE_HOLD_SHARE_V1);
    expect(projectPhotoPeopleV1(e)).toBe('clear');
  }, 60_000);
  it('releases the lamp', async () => { expect(projectPhotoPeopleV1(await evidence('w07-lamp'))).toBe('clear'); }, 60_000);
  it.each(['w08-person-tote', 'w09-person-headphones'])('holds the real person in %s', async name => {
    const e = await evidence(name);
    expect(e.face).not.toBeNull();
    expect(projectPhotoPeopleV1(e)).toBe('detected');
  }, 60_000);
  it('holds a faceless photo whose body-outline matte covers a large share', () => {
    const width = 10, height = 10, person = new Uint8Array(100).fill(255, 0, 40);
    expect(projectPhotoPeopleV1({ width, height, face: null, person, product: null })).toBe('detected');
    expect(projectPhotoPeopleV1({ width, height, face: null, person: person.fill(0, 30), product: null })).toBe('clear');
  });
});
