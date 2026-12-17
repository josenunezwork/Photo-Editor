import { describe, expect, it } from 'vitest';
import { groundCompositeFrameRefusal } from '@/lib/automation/generalImage/groundCompositeFrame';
import {
  generalImageLayerProgramReplyAllowed,
  type GeneralImageLayerProgramContext,
  type LayerProgramWireScene,
} from '@/lib/automation/generalImage/layerProgramContract';
import type { Layer, ReframeSpec } from '@/lib/automation/generalImage/layerProgramTypes';

const scene: LayerProgramWireScene = {
  native: { width: 1200, height: 900 },
  working: { width: 1200, height: 900 },
  backdrop: 'plain',
  subject: { x: 180, y: 120, width: 640, height: 680 },
  tilt: 0,
  corners: [],
  logoReference: false,
  upscale: false,
  markRemoval: true,
  localSkills: 'qualified',
  localSkillSegmentation: true,
  semanticSegmentation: true,
  inpaintDonorAvailable: true,
  inpaintLamaAvailable: true,
  generativeEditAvailable: true,
  parts: [
    { pick: 1, id: 'subject', kind: 'product', label: 'Product', box: { left: 1500, top: 1333, right: 6833, bottom: 8889 }, reliable: true, surfaceKind: 'flat' },
    { pick: 2, id: 'backdrop', kind: 'backdrop', label: 'Backdrop', box: { left: 0, top: 0, right: 10000, bottom: 10000 }, reliable: true, surfaceKind: 'flat' },
  ],
};

// R01: a contact shadow composited under the product, then a square frame.
const ground: Layer = {
  id: 'l-ground', kind: 'patch', where: { pick: 2 }, detail: 'none',
  source: { op: 'ground-composite', params: { left: 5000, top: 0, right: 10000, bottom: 10000, floorLeft: 0, floorTop: 0, floorRight: 5000, floorBottom: 10000 } },
};
const tone: Layer = { id: 'l-tone', kind: 'adjust', where: { pick: 2 }, node: { type: 'exposure', params: { exposure: 0.1 }, opacity: 1 } };
const square: ReframeSpec = { kind: 'frame', width: 0, height: 0, square: true, margin: 0.1, marginPixels: null, padding: [255, 255, 255] };
const expand: ReframeSpec = { kind: 'frame', width: 0, height: 0, square: false, margin: null, marginPixels: null, padding: 'auto',
  expand: { left: 40, top: 0, right: 0, bottom: 0 } };
const perspective: ReframeSpec = { kind: 'perspective', width: 0, height: 0 };
const crop: ReframeSpec = { kind: 'crop', box: { left: 0, top: 0, right: 9000, bottom: 10_000 }, width: 900, height: 900, margin: 0, padding: 'refuse' };

function plan(pre: readonly Layer[], post: readonly Layer[], reframe: ReframeSpec | null) {
  const reasons: string[] = [];
  const context: GeneralImageLayerProgramContext = { mode: 'plan', scene, refusedRungs: [] };
  const reply = {
    kind: 'layer-program-plan', queries: [], pre, post, reframe, summary: 'Ground the product and frame it.',
    intent: [{ id: 'i-ground', layerId: 'l-ground', say: 'Ground the product.' }],
  };
  return { admitted: generalImageLayerProgramReplyAllowed(reply, context, false, reason => reasons.push(reason)), reasons };
}

describe('groundCompositeFrameRefusal', () => {
  it('admits a pre ground-composite under a plain frame and anything without ground-composite', () => {
    expect(groundCompositeFrameRefusal([ground], [], square)).toBeNull();
    expect(groundCompositeFrameRefusal([ground, tone], [], square)).toBeNull();
    expect(groundCompositeFrameRefusal([ground], [], null)).toBeNull();
    expect(groundCompositeFrameRefusal([tone], [tone], expand)).toBeNull();
  });

  it.each([
    ['perspective', [ground], [], perspective],
    ['expand', [ground], [], expand],
    ['post-section', [], [ground], square],
    ['post-layers', [ground], [tone], square],
    ['reframe-kind', [ground], [], crop],
  ] as const)('names the refusal %s', (reason, pre, post, reframe) => {
    const refusal = groundCompositeFrameRefusal(pre, post, reframe);
    expect(refusal?.reason).toBe(reason);
    // proposalDiagnostic maps the shared prefix onto proposal.reframe.
    expect(refusal?.message).toMatch(/^ground-composite cannot be combined with a reframe/);
  });

  it('keeps the crop sentence the planner already knows', () => {
    expect(groundCompositeFrameRefusal([ground], [], crop)?.message)
      .toBe('ground-composite cannot be combined with a reframe. Drop the reframe or the ground-composite layer');
  });
});

describe('contract admission of R01', () => {
  it('admits a ground-composite plan with a square frame', () => {
    expect(plan([ground], [], square)).toEqual({ admitted: true, reasons: [] });
  });

  it.each([
    ['an expansion', [ground], [], expand, /frame expansion/],
    ['a post ground-composite', [], [ground], square, /place ground-composite in pre/],
    ['a post layer after the frame', [ground], [tone], square, /no layer may follow the frame/],
    ['a crop', [ground], [], crop, /ground-composite cannot be combined with a reframe\. Drop/],
  ] as const)('still refuses %s by name', (_label, pre, post, reframe, reason) => {
    const verdict = plan(pre, post, reframe);
    expect(verdict.admitted).toBe(false);
    expect(verdict.reasons).toEqual([expect.stringMatching(reason)]);
  });
});
