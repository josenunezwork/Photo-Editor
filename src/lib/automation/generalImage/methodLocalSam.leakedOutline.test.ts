import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BusySubjectSceneEvidence } from '@/lib/marketplace/busySceneCutout';
import type { SmoothBackdropRefused } from '@/lib/marketplace/smoothBackdropCutout';
import { SALIENT_OBJECT_SIZE } from '@/lib/segmentation/salientObjectModel';
import type { LocalObjectModelPorts } from '@/lib/segmentation/localObjectSubject';
import { localMethodCatalog, localMethodIdentity } from './methodLocalCatalog';
import { parseStoredGeneralImageMethodDefinition } from './methodProtocol';
import { LEAKED_STUDIO_OUTLINE, leakedStudioOutline, resolveMethodSubject } from './methodLocalSam';
import { deriveClassicalSubject } from './methodLocalSubject';

// The cutout and the busy reading are set per test, so the gate's evidence is exact; everything else runs for real.
const state = vi.hoisted(() => ({ cut: null as unknown, scene: null as unknown }));
vi.mock('@/lib/marketplace/smoothBackdropCutout', async original => ({
  ...await original<typeof import('@/lib/marketplace/smoothBackdropCutout')>(),
  smoothBackdropCutout: () => state.cut,
}));
vi.mock('@/lib/marketplace/busySceneCutout', async original => ({
  ...await original<typeof import('@/lib/marketplace/busySceneCutout')>(),
  isBusySceneOrMultiObject: (_source: unknown, _candidate: unknown, report?: (scene: BusySubjectSceneEvidence) => void) => {
    if (state.scene) report?.(state.scene as BusySubjectSceneEvidence);
    return !!state.scene;
  },
}));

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

const W = 320, H = 320;
const inside = (x: number, y: number) => x >= 110 && x < 210 && y >= 90 && y < 240;
/** A candle-like product on a blue vignette. */
function vignettePhoto() {
  const rgba = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const fall = 1 - 0.5 * Math.hypot((x - W / 2) / (W / 2), (y - H / 2) / (H / 2)) ** 2;
    rgba.set(inside(x, y) ? [225, 215, 200, 255] : [130 * fall, 150 * fall, 200 * fall, 255], (y * W + x) * 4);
  }
  return { width: W, height: H, rgba, identity: 'source', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' as const };
}

/** The busy-scene reading the catalogue records for a vignette candle; `route` lets a test move it off busy-scene. */
function busyClassical(photo: ReturnType<typeof vignettePhoto>, route = 'busy-scene', reason = 'not-separated') {
  const real = deriveClassicalSubject(photo);
  return { ...real, busy: true, hasAlpha: false, workingAlpha: null,
    evidence: { ...real.evidence, alpha: null, confidence: 0, reason, route } };
}

/** IS-Net: the product box on its 1024 grid, decisive; no person. */
function objectModel(product = true) {
  const calls = { object: 0 };
  const ports: LocalObjectModelPorts = {
    segmentObject: async () => {
      calls.object++;
      const alpha = new Uint8Array(SALIENT_OBJECT_SIZE * SALIENT_OBJECT_SIZE);
      if (product) for (let y = 0; y < SALIENT_OBJECT_SIZE; y++) for (let x = 0; x < SALIENT_OBJECT_SIZE; x++) {
        if (inside(Math.floor(x * W / SALIENT_OBJECT_SIZE), Math.floor(y * H / SALIENT_OBJECT_SIZE))) alpha[y * SALIENT_OBJECT_SIZE + x] = 255;
      }
      return { width: SALIENT_OBJECT_SIZE, height: SALIENT_OBJECT_SIZE, alpha };
    },
    segmentPeople: async () => null,
  };
  return { ports, calls };
}

/** The measured vignette candle: quiet band, few strays against the frame, many against the contour. */
const leak = (overrides: Partial<SmoothBackdropRefused> & { measures?: Record<string, number> } = {}): SmoothBackdropRefused => ({
  refusal: 'stray-edges', quietBackdrop: true, ...overrides,
  measures: { medianGradient: 0.4, edgeShare: 0.045, borderEdgeShare: 0.01, backdropShare: 0.8, strayShare: 0.0038, strayPerContour: 1.03, level: 1, ...overrides.measures },
});
const vignetteScene: BusySubjectSceneEvidence = { studioBorder: false, variedBackdrop: true, contrastFrameContact: 0 };

describe('leakedStudioOutline', () => {
  it('matches the measured vignette candles', () => {
    expect(leakedStudioOutline(leak(), 0)).toBe(true);
    expect(leakedStudioOutline(leak(), null)).toBe(true);
    expect(leakedStudioOutline(leak({ measures: { strayShare: 0.00598, strayPerContour: 1.27 } }), 0)).toBe(true);
  });

  it('does not match a room, a textured or clipped frame, or a refusal without the signature', () => {
    expect(leakedStudioOutline(leak({ quietBackdrop: false }), 0)).toBe(false); // room: busy outer band
    expect(leakedStudioOutline(leak({ measures: { edgeShare: 0.15 } }), 0)).toBe(false); // edge-dense scene
    expect(leakedStudioOutline(leak({ measures: { edgeShare: LEAKED_STUDIO_OUTLINE.maximumEdgeShare + 1e-6 } }), 0)).toBe(false);
    expect(leakedStudioOutline(leak(), 0.04)).toBe(false); // clipped by the frame
    expect(leakedStudioOutline(leak({ measures: { strayShare: 0.0117, strayPerContour: 4.6 } }), 0)).toBe(false); // clutter
    expect(leakedStudioOutline(leak({ measures: { strayPerContour: 0.45 } }), 0)).toBe(false); // no leak signature
    expect(leakedStudioOutline(leak({ refusal: 'unstable-outline' }), 0)).toBe(false);
    expect(leakedStudioOutline({ refusal: 'stray-edges', quietBackdrop: true }, 0)).toBe(false); // no measures
  });
});

describe('the object model answers a leaked studio outline on the busy-scene route', () => {
  beforeEach(() => { state.cut = leak(); state.scene = vignetteScene; });

  async function run(photo: ReturnType<typeof vignettePhoto>, classical: ReturnType<typeof busyClassical>, ports?: LocalObjectModelPorts) {
    const look = await whiteLook();
    return resolveMethodSubject(look.artifact, photo, {
      readClassical: async () => classical,
      ...(ports ? { getObjectModel: () => ports } : {}),
    });
  }

  it('asks IS-Net and admits its matte through the shared checks', async () => {
    const photo = vignettePhoto(), model = objectModel();
    const { evidence, record } = await run(photo, busyClassical(photo), model.ports);
    expect(model.calls.object).toBe(1);
    expect(evidence.refusalReason).toBeUndefined();
    expect(evidence.route).toBe('local-object-model');
    expect(evidence.alpha?.length).toBe(W * H);
    expect(record.attempts.map(a => [a.route, a.reason])).toEqual([['local-object-model', null]]);
  });

  it('also answers the busy reader\'s own product count, as the smooth route does', async () => {
    const photo = vignettePhoto(), model = objectModel();
    const { evidence } = await run(photo, busyClassical(photo, 'busy-scene', 'more-than-one-product'), model.ports);
    expect(model.calls.object).toBe(1);
    expect(evidence.route).toBe('local-object-model');
  });

  it('keeps main\'s answer when IS-Net refuses, with its attempt recorded after the smooth one', async () => {
    const photo = vignettePhoto(), model = objectModel(false);
    const main = await run(photo, busyClassical(photo));
    const gated = await run(photo, busyClassical(photo), model.ports);
    expect(model.calls.object).toBe(1);
    expect(gated.evidence).toEqual(main.evidence);
    expect(gated.record.attempts).toEqual([...main.record.attempts, expect.objectContaining({ route: 'local-object-model' })]);
    expect(gated.record.attempts[0]!.route).toBe('smooth-backdrop');
  });

  const negatives: [string, () => void, string?][] = [
    ['a room (busy outer band)', () => { state.cut = leak({ quietBackdrop: false }); }],
    ['an edge-dense frame', () => { state.cut = leak({ measures: { edgeShare: 0.2 } }); }],
    ['a product cut by the frame', () => { state.scene = { ...vignetteScene, contrastFrameContact: 0.04 }; }],
    ['strays over the cutout\'s share limit', () => { state.cut = leak({ measures: { strayShare: 0.0155, strayPerContour: 5.2 } }); }],
    ['no leaked-outline signature', () => { state.cut = leak({ measures: { strayPerContour: 0.4 } }); }],
    ['a different cutout refusal', () => { state.cut = leak({ refusal: 'unstable-outline' }); }],
    ['a busy reading off the busy-scene route', () => undefined, 'plain-background'],
  ];
  for (const [name, arrange, route] of negatives) {
    it(`leaves ${name} byte-identical to main and never asks IS-Net`, async () => {
      arrange();
      const photo = vignettePhoto(), model = objectModel();
      const main = await run(photo, busyClassical(photo, route));
      const gated = await run(photo, busyClassical(photo, route), model.ports);
      expect(model.calls.object).toBe(0);
      expect(gated.evidence).toEqual(main.evidence);
      expect(gated.record).toEqual(main.record);
    });
  }
});
