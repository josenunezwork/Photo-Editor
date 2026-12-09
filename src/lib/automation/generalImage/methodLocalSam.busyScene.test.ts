import { describe, expect, it } from 'vitest';
import { localMethodCatalog, localMethodIdentity } from './methodLocalCatalog';
import { parseStoredGeneralImageMethodDefinition } from './methodProtocol';
import { resolveMethodSubject } from './methodLocalSam';
import { deriveClassicalSubject } from './methodLocalSubject';

async function whiteLook() {
  const catalog = await localMethodCatalog();
  const look = parseStoredGeneralImageMethodDefinition({
    schema: 'general-image-method-v6', name: 'White studio', purpose: 'White background', appliesWhen: 'One product', excludes: 'Scenes',
    guidance: '', parameters: [], referenceSlots: [],
    artifact: { kind: 'recipe', execution: 'device-local', capabilityRevision: catalog.revision, referenceProfileDigest: null,
      targetProfile: { width: 120, height: 120, background: '#ffffff', tone: { mode: 'preserve' }, shadow: 'keep' }, limits: catalog.limits,
      helpers: [
        { ...await localMethodIdentity('subject-evidence'), policy: 'plain-or-admitted-matte' },
        { ...await localMethodIdentity('frame-subject'), margin: 0.1 },
        { ...await localMethodIdentity('background-fill'), mode: 'plain-or-admitted-matte' },
        { ...await localMethodIdentity('shadow'), preserve: true },
      ], recipe: { id: 'white', name: 'White', description: 'Local studio', loop: 'product-cleanup', tags: [], steps: [{ type: 'fit-to-window' }] },
      checks: [
        { ...await localMethodIdentity('output-size'), scope: 'output', unit: 'pixels', required: true },
      ], onCheckFailure: 'needs-check' },
  });
  if (look?.schema !== 'general-image-method-v6') throw new Error('Expected a v6 look');
  return look;
}

const source = (width: number, height: number, rgba: Uint8Array) =>
  ({ width, height, rgba, identity: 'source', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' as const });

/** A room-like scene: a wall, a floor and many unrelated coloured panels reaching the frame. */
function roomScene(seed: number, width = 320, height = 240) {
  let state = seed;
  const random = () => ((state = (state * 1103515245 + 12345) >>> 0) / 2 ** 32);
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    rgba.set(y > height * 0.7 ? [120, 100, 80, 255] : [200 - y * 0.2, 190 - y * 0.1, 170, 255], (y * width + x) * 4);
  }
  for (let k = 0; k < 30; k++) {
    const bx = Math.floor(random() * width), by = Math.floor(random() * height);
    const bw = 8 + Math.floor(random() * 50), bh = 8 + Math.floor(random() * 50);
    const colour = [random() * 255, random() * 255, random() * 255, 255];
    for (let y = by; y < Math.min(height, by + bh); y++) for (let x = bx; x < Math.min(width, bx + bw); x++) rgba.set(colour, (y * width + x) * 4);
  }
  return source(width, height, rgba);
}

/** Two separate products on a flat white backdrop: an honest multiple-product refusal. */
function twoProductsOnWhite(width = 320, height = 240) {
  const rgba = new Uint8Array(width * height * 4).fill(255);
  for (const left of [50, 190]) for (let y = 70; y < 170; y++) for (let x = left; x < left + 80; x++) rgba.set([40, 70, 120, 255], (y * width + x) * 4);
  return source(width, height, rgba);
}

describe('busy-scene refusals name the background', () => {
  it('reports a room scene as a busy background, not as several products', async () => {
    const look = await whiteLook();
    for (const seed of [1, 2, 3]) {
      const photo = roomScene(seed);
      const classical = deriveClassicalSubject(photo);
      // The classical finder sees a busy scene and its segmenter cannot pick one object.
      expect(classical.busy).toBe(true);
      expect(classical.evidence.reason).toBe('more-than-one-product');
      const { evidence, record } = await resolveMethodSubject(look.artifact, photo);
      expect(evidence.alpha).toBeUndefined();
      expect(evidence.refusalReason).toBe('not-separated');
      expect(evidence.route).toBe('busy-scene');
      expect(record.route).toBe('busy-scene');
    }
  });

  it('keeps an honest multiple-product refusal on a plain backdrop (negative control)', async () => {
    const look = await whiteLook();
    const photo = twoProductsOnWhite();
    expect(deriveClassicalSubject(photo).busy).toBe(false);
    const { evidence } = await resolveMethodSubject(look.artifact, photo);
    expect(evidence.refusalReason).toBe('more-than-one-product');
    expect(evidence.route).not.toBe('busy-scene');
  });
});
