import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BusySubjectSceneEvidence } from '@/lib/marketplace/busySceneCutout';
import { SALIENT_OBJECT_SIZE } from '@/lib/segmentation/salientObjectModel';
import type { LocalObjectModelPorts } from '@/lib/segmentation/localObjectSubject';
import { METHOD_CLIPPED_CONTACT } from './methodLocalFraming';
import { localMethodCatalog, localMethodIdentity } from './methodLocalCatalog';
import { parseStoredGeneralImageMethodDefinition } from './methodProtocol';
import { resolveMethodSubject } from './methodLocalSam';
import { deriveClassicalSubject, localObjectModelMayAnswer, quietBusyScene } from './methodLocalSubject';

// The plain route finds nothing and the busy reader's verdict is set per test; everything after it runs for real.
const state = vi.hoisted(() => ({ scene: null as unknown, sceneCutout: null as unknown }));
vi.mock('@/lib/marketplace/plainBackgroundCutout', async original => ({
  ...await original<typeof import('@/lib/marketplace/plainBackgroundCutout')>(),
  chooseMarketplaceCutout: () => null,
}));
vi.mock('@/lib/marketplace/busySceneCutout', async original => ({
  ...await original<typeof import('@/lib/marketplace/busySceneCutout')>(),
  isBusySceneOrMultiObject: (_source: unknown, _candidate: unknown, report?: (scene: BusySubjectSceneEvidence) => void) => {
    if (state.scene) report?.(state.scene as BusySubjectSceneEvidence);
    return !!state.scene;
  },
  segmentBusySceneSubject: () => state.sceneCutout,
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
const inside = (x: number, y: number) => x >= 110 && x < 210 && y >= 70 && y < 250;
/** A beige lamp on beige paper: the product is a shade darker than the backdrop. */
function beigeLamp() {
  const rgba = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    rgba.set(inside(x, y) ? [196, 182, 160, 255] : [226, 216, 198, 255], (y * W + x) * 4);
  }
  return { width: W, height: H, rgba, identity: 'source', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' as const };
}

/** IS-Net: the lamp's box on its 1024 grid, decisive; no person. */
function objectModel() {
  const calls = { object: 0 };
  const ports: LocalObjectModelPorts = {
    segmentObject: async () => {
      calls.object++;
      const alpha = new Uint8Array(SALIENT_OBJECT_SIZE * SALIENT_OBJECT_SIZE);
      for (let y = 0; y < SALIENT_OBJECT_SIZE; y++) for (let x = 0; x < SALIENT_OBJECT_SIZE; x++) {
        if (inside(Math.floor(x * W / SALIENT_OBJECT_SIZE), Math.floor(y * H / SALIENT_OBJECT_SIZE))) alpha[y * SALIENT_OBJECT_SIZE + x] = 255;
      }
      return { width: SALIENT_OBJECT_SIZE, height: SALIENT_OBJECT_SIZE, alpha };
    },
    segmentPeople: async () => null,
  };
  return { ports, calls };
}

/** The busy reading the release run records on the lamp2 rows: studio border, plain backdrop, nothing at the frame. */
const quiet: BusySubjectSceneEvidence = { studioBorder: true, variedBackdrop: false, contrastFrameContact: 0 };
const room: BusySubjectSceneEvidence = { studioBorder: false, variedBackdrop: true, contrastFrameContact: 0 };

describe('quietBusyScene', () => {
  it('is the negation of the room evidence on a studio border', () => {
    expect(quietBusyScene(quiet)).toBe(true);
    expect(quietBusyScene({ ...quiet, contrastFrameContact: null })).toBe(true);
    expect(quietBusyScene({ ...quiet, contrastFrameContact: METHOD_CLIPPED_CONTACT })).toBe(true);
    expect(quietBusyScene(null)).toBe(false);
    expect(quietBusyScene(room)).toBe(false);
    expect(quietBusyScene({ ...quiet, studioBorder: false })).toBe(false); // vignette candles and rooms
    expect(quietBusyScene({ ...quiet, variedBackdrop: true })).toBe(false);
    expect(quietBusyScene({ ...quiet, contrastFrameContact: METHOD_CLIPPED_CONTACT + 1e-6 })).toBe(false); // clipped
  });
});

describe('a quiet busy reading lets the object model answer off the busy-scene route', () => {
  beforeEach(() => { state.scene = quiet; state.sceneCutout = null; });

  it('marks the classical result and still forwards the reading to the caller', () => {
    const seen: BusySubjectSceneEvidence[] = [];
    const classical = deriveClassicalSubject(beigeLamp(), false, null, undefined, scene => seen.push(scene));
    expect(seen).toEqual([quiet]);
    expect(classical.busy).toBe(true);
    expect(classical.quietBusy).toBe(true);
    expect(classical.evidence).toMatchObject({ reason: 'no-subject', route: 'source-alpha' });
    expect(localObjectModelMayAnswer(classical)).toBe(true);
  });

  it('asks IS-Net and admits its matte through the shared checks', async () => {
    const look = await whiteLook(), model = objectModel();
    const { evidence, record } = await resolveMethodSubject(look.artifact, beigeLamp(), { getObjectModel: () => model.ports });
    expect(model.calls.object).toBe(1);
    expect(evidence.refusalReason).toBeUndefined();
    expect(evidence.route).toBe('local-object-model');
    expect(evidence.alpha?.length).toBe(W * H);
    expect(record.attempts.map(a => [a.route, a.reason])).toEqual([['local-object-model', null]]);
  });

  const negatives: [string, BusySubjectSceneEvidence | null, unknown][] = [
    ['a room (no studio border, varied backdrop)', room, null],
    ['a vignette (no studio border)', { ...quiet, studioBorder: false }, null],
    ['a varied backdrop', { ...quiet, variedBackdrop: true }, null],
    ['a candidate cut by the frame', { ...quiet, contrastFrameContact: 0.04 }, null],
    ['a quiet reading on the busy-scene route', quiet, { status: 'ambiguous', reason: 'more-than-one-product' }],
  ];
  for (const [name, scene, sceneCutout] of negatives) {
    it(`never asks the object model for ${name}, and answers as without it`, async () => {
      state.scene = scene; state.sceneCutout = sceneCutout;
      const classical = deriveClassicalSubject(beigeLamp());
      expect(classical.busy).toBe(true);
      expect(localObjectModelMayAnswer(classical)).toBe(false);
      const look = await whiteLook(), model = objectModel();
      const without = await resolveMethodSubject(look.artifact, beigeLamp(), {});
      const withModel = await resolveMethodSubject(look.artifact, beigeLamp(), { getObjectModel: () => model.ports });
      expect(model.calls.object).toBe(0);
      expect(withModel).toEqual(without);
    });
  }

  it('leaves a non-busy result without the flag, field for field', () => {
    state.scene = null;
    const classical = deriveClassicalSubject(beigeLamp());
    expect(classical.busy).toBe(false);
    expect('quietBusy' in classical).toBe(false);
    state.scene = room;
    expect('quietBusy' in deriveClassicalSubject(beigeLamp())).toBe(false);
  });
});
