import { describe, expect, it } from 'vitest';
import { localMethodCatalog, localMethodIdentity } from './methodLocalCatalog';
import { parseStoredGeneralImageMethodDefinition } from './methodProtocol';
import { resolveMethodSubject } from './methodLocalSam';
import { paidOutlineEligible } from './paidOutlineEligibility';
import { isMethodPointCutoutFailure } from '@/lib/automation/project/jobs/projectMethodTypes';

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

/** A studio photo: a smooth vignette backdrop and a product two levels above the tone it sits on. */
function faintProductOnVignette(width = 320, height = 320) {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const fall = 1 - 0.5 * Math.hypot((x - width / 2) / (width / 2), (y - height / 2) / (height / 2)) ** 2;
    const lift = x >= 110 && x < 210 && y >= 90 && y < 240 ? 2 : 0;
    rgba.set([130 * fall + lift, 150 * fall + lift, 200 * fall + lift, 255], (y * width + x) * 4);
  }
  return source(width, height, rgba);
}

describe('a product that blends into a quiet studio backdrop', () => {
  it('is held as low contrast, not as a busy background or an unclear outline', async () => {
    const look = await whiteLook();
    const { evidence, record } = await resolveMethodSubject(look.artifact, faintProductOnVignette());
    expect(evidence.alpha).toBeUndefined();
    expect(evidence.refusalReason).toBe('low-contrast');
    expect(evidence.route).toBe('smooth-backdrop');
    expect(record.route).toBe('smooth-backdrop');
  });

  it('leaves a room scene a busy background', async () => {
    const look = await whiteLook();
    for (const seed of [1, 2, 3]) {
      const { evidence } = await resolveMethodSubject(look.artifact, roomScene(seed));
      expect(evidence.refusalReason).toBe('not-separated');
      expect(evidence.route).toBe('busy-scene');
    }
  });
});

describe('low contrast keeps exactly the offers not-separated had', () => {
  const routes = [undefined, 'smooth-backdrop', 'plain-background', 'local-object-model', 'sam31-text', 'busy-scene', 'mark-evidence', 'source-alpha'];
  const failureSets = [
    ['X'], ['X; model-unsure'], ['X; local-object-model-unavailable'], ['X; person-or-animal'], ['X; more-than-one-product'],
    ['X', 'logo-differs'], ['X', 'X'], ['no-subject; X'], ['more-than-one-product; X'],
  ];
  it('is eligible for a paid outline and a point repair exactly where not-separated is', () => {
    let compared = 0, eligible = 0;
    for (const set of failureSets) for (const route of routes) {
      const before = set.map(f => f.replaceAll('X', 'not-separated')), after = set.map(f => f.replaceAll('X', 'low-contrast'));
      expect(paidOutlineEligible(after, route), `${after} ${route}`).toBe(paidOutlineEligible(before, route));
      expect(isMethodPointCutoutFailure(after), `${after}`).toBe(isMethodPointCutoutFailure(before));
      compared += 1; if (paidOutlineEligible(before, route)) eligible += 1;
    }
    expect(compared).toBe(failureSets.length * routes.length);
    // Both outcomes are exercised: some combinations are offered, some are not.
    expect(eligible).toBeGreaterThan(0);
    expect(eligible).toBeLessThan(compared);
    // The held photo itself keeps both offers on the route it is recorded on.
    expect(paidOutlineEligible(['low-contrast'], 'smooth-backdrop')).toBe(true);
    expect(isMethodPointCutoutFailure(['low-contrast'])).toBe(true);
    // No new class: a busy room stays ineligible.
    expect(paidOutlineEligible(['low-contrast'], 'busy-scene')).toBe(false);
  });
});
