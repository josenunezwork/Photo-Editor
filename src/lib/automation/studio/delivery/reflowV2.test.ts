import { describe, expect, it } from 'vitest';
import {
  DESIGN_LAYOUT_QUANTUM_V2,
  DESIGN_LAYOUT_UNITS_V2,
  parseDesignCandidateSpecV2,
  type DesignCandidateSpecV2,
  type DesignElementV2,
  type DesignFrameV2,
} from '@/lib/automation/studio/grammar/designSpecV2';
import { parseDesignReflowSpecV2, type DesignReflowSpecV2 } from './reflowSpecV2';
import { reflowDesignSpecV2, type DesignReflowOutcomeV2 } from './reflowV2';
import { fixtureDesignSpecV2, parsedFixtureSpecV2 } from './__fixtures__/deliveryFixtures';

const DIGEST = '2'.repeat(64);

function reflowRecord(rules: Record<string, unknown>[]): DesignReflowSpecV2 {
  const parsed = parseDesignReflowSpecV2({
    version: 'design-reflow-spec-v2', kind: 'design-reflow-spec-v2', specDigest: DIGEST, rules,
  });
  if (!parsed) throw new Error('test reflow record does not parse');
  return parsed;
}

function rule(elementId: string, anchor: string, growth: string, drops: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    elementId, anchor, growth,
    dropBelowAspectBp: null, dropAboveAspectBp: null, ...drops,
  };
}

function reflowOrThrow(input: Parameters<typeof reflowDesignSpecV2>[0]): DesignReflowOutcomeV2 {
  const result = reflowDesignSpecV2(input);
  if (result.code !== 'reflowed') throw new Error(`expected a reflow, got ${result.code}`);
  return result.outcome;
}

function frameOf(spec: DesignCandidateSpecV2, id: string): DesignFrameV2 {
  const element = spec.elements.find((entry): entry is Exclude<DesignElementV2, { kind: 'treatment' }> =>
    entry.id === id && entry.kind !== 'treatment');
  if (!element) throw new Error(`no framed element ${id}`);
  return element.frame;
}

/** Frame in device pixels, which is the space "keeps its shape" is true in. */
function pixelBox(frame: DesignFrameV2, width: number, height: number) {
  return {
    x: (frame.x * width) / DESIGN_LAYOUT_UNITS_V2,
    y: (frame.y * height) / DESIGN_LAYOUT_UNITS_V2,
    width: (frame.width * width) / DESIGN_LAYOUT_UNITS_V2,
    height: (frame.height * height) / DESIGN_LAYOUT_UNITS_V2,
  };
}

/**
 * A minimal one-element specification, so an arithmetic assertion is about the
 * arithmetic and not about which of ten fixture elements moved.
 */
function singleElementSpec(frame: DesignFrameV2, width: number, height: number): DesignCandidateSpecV2 {
  const base = fixtureDesignSpecV2(width, height);
  const spec = parseDesignCandidateSpecV2({
    ...base,
    canvas: { width, height, artboards: [] },
    grid: null,
    elements: [{
      id: 'block', kind: 'shape', geometry: 'rect', sides: null,
      frame: { x: frame.x, y: frame.y, width: frame.width, height: frame.height },
      radiusPm: 0, fill: { kind: 'solid', token: 'ink', alphaBp: 10_000 },
      stroke: null, opacityBp: 10_000, blend: 'normal',
    }],
    rationale: { direction: 'One block.', hierarchy: [], risks: [] },
  });
  if (!spec) throw new Error('single-element fixture does not parse');
  return spec;
}

describe('reflow arithmetic', () => {
  it('is deterministic: the same spec and size twice give identical geometry', () => {
    const spec = parsedFixtureSpecV2(800, 1_000);
    const a = reflowOrThrow({ spec, reflow: null, targetWidth: 1_080, targetHeight: 1_920 });
    const b = reflowOrThrow({ spec, reflow: null, targetWidth: 1_080, targetHeight: 1_920 });
    expect(JSON.stringify(a.spec)).toBe(JSON.stringify(b.spec));
  });

  it('is NOT a rescale: a proportional element keeps its pixel aspect across an aspect change', () => {
    // A square block on a square canvas. Stretching it onto 2:1 would make it a
    // 2:1 block; reflowing it keeps it square.
    const spec = singleElementSpec({ x: 2_000, y: 2_000, width: 4_000, height: 4_000 }, 1_000, 1_000);
    const before = pixelBox(frameOf(spec, 'block'), 1_000, 1_000);
    expect(before.width).toBeCloseTo(before.height, 6);

    const outcome = reflowOrThrow({
      spec, reflow: reflowRecord([rule('block', 'center', 'proportional')]),
      targetWidth: 2_000, targetHeight: 1_000,
    });
    const after = pixelBox(frameOf(outcome.spec, 'block'), 2_000, 1_000);
    expect(after.width).toBeCloseTo(after.height, 0);
    // Min edge is unchanged (1000 -> 1000), so a proportional block keeps its size.
    expect(after.width).toBeCloseTo(before.width, 0);
  });

  it('scales a proportional element by the MIN-EDGE ratio, the same reference type uses', () => {
    const spec = singleElementSpec({ x: 1_000, y: 1_000, width: 2_000, height: 2_000 }, 1_000, 1_000);
    const outcome = reflowOrThrow({
      spec, reflow: reflowRecord([rule('block', 'center', 'proportional')]),
      targetWidth: 2_000, targetHeight: 2_000,
    });
    const after = pixelBox(frameOf(outcome.spec, 'block'), 2_000, 2_000);
    // Min edge doubled, so a 200 px block becomes 400 px.
    expect(after.width).toBeCloseTo(400, 0);
    expect(after.height).toBeCloseTo(400, 0);
  });

  it('holds the anchored edge: a top-left anchor keeps its top-left inset in pixels', () => {
    const spec = singleElementSpec({ x: 1_000, y: 1_000, width: 2_000, height: 2_000 }, 1_000, 1_000);
    const outcome = reflowOrThrow({
      spec, reflow: reflowRecord([rule('block', 'top-left', 'proportional')]),
      targetWidth: 1_000, targetHeight: 2_000,
    });
    const after = pixelBox(frameOf(outcome.spec, 'block'), 1_000, 2_000);
    // Min edge is unchanged, so the 100 px insets survive verbatim.
    expect(after.x).toBeCloseTo(100, 0);
    expect(after.y).toBeCloseTo(100, 0);
  });

  it('holds the far edge for a bottom-right anchor', () => {
    const spec = singleElementSpec({ x: 6_000, y: 6_000, width: 3_000, height: 3_000 }, 1_000, 1_000);
    const outcome = reflowOrThrow({
      spec, reflow: reflowRecord([rule('block', 'bottom-right', 'proportional')]),
      targetWidth: 1_000, targetHeight: 2_000,
    });
    const after = pixelBox(frameOf(outcome.spec, 'block'), 1_000, 2_000);
    // Source right inset 100 px, bottom inset 100 px; both preserved.
    expect(1_000 - (after.x + after.width)).toBeCloseTo(100, 0);
    expect(2_000 - (after.y + after.height)).toBeCloseTo(100, 0);
  });

  it('fills the width for fill-width, preserving only the side insets', () => {
    const spec = singleElementSpec({ x: 1_000, y: 4_000, width: 8_000, height: 2_000 }, 1_000, 1_000);
    const outcome = reflowOrThrow({
      spec, reflow: reflowRecord([rule('block', 'left', 'fill-width')]),
      targetWidth: 2_000, targetHeight: 1_000,
    });
    const after = pixelBox(frameOf(outcome.spec, 'block'), 2_000, 1_000);
    expect(after.x).toBeCloseTo(100, 0);
    expect(after.width).toBeCloseTo(2_000 - 200, 0);
    // Height still scales proportionally: min edge unchanged, so 200 px stays 200.
    expect(after.height).toBeCloseTo(200, 0);
  });

  it('fills both axes for fill, which is what a ground needs', () => {
    const spec = singleElementSpec({ x: 0, y: 0, width: 10_000, height: 10_000 }, 1_000, 1_000);
    const outcome = reflowOrThrow({
      spec, reflow: reflowRecord([rule('block', 'top-left', 'fill')]),
      targetWidth: 1_080, targetHeight: 1_920,
    });
    const frame = frameOf(outcome.spec, 'block');
    expect(frame).toEqual({ x: 0, y: 0, width: DESIGN_LAYOUT_UNITS_V2, height: DESIGN_LAYOUT_UNITS_V2 });
  });

  it('keeps every frame quantized and inside the canvas after rounding', () => {
    const spec = parsedFixtureSpecV2(800, 1_000);
    for (const [width, height] of [[1_080, 1_920], [1_920, 1_080], [1_456, 180], [1_213, 1_702]] as const) {
      const outcome = reflowOrThrow({ spec, reflow: null, targetWidth: width, targetHeight: height });
      for (const element of outcome.spec.elements) {
        if (element.kind === 'treatment') continue;
        const { x, y, width: w, height: h } = element.frame;
        expect(x % DESIGN_LAYOUT_QUANTUM_V2).toBe(0);
        expect(w % DESIGN_LAYOUT_QUANTUM_V2).toBe(0);
        expect(x + w).toBeLessThanOrEqual(DESIGN_LAYOUT_UNITS_V2);
        expect(y + h).toBeLessThanOrEqual(DESIGN_LAYOUT_UNITS_V2);
      }
    }
  });

  it('flags every element that reflowed on the undeclared default', () => {
    const spec = parsedFixtureSpecV2(800, 1_000);
    const outcome = reflowOrThrow({ spec, reflow: null, targetWidth: 1_080, targetHeight: 1_080 });
    const framed = spec.elements.filter((element) => element.kind !== 'treatment').map((element) => element.id);
    expect(outcome.undeclaredElementIds).toEqual(framed);
  });

  it('does not flag an element that declared its behaviour', () => {
    const spec = parsedFixtureSpecV2(800, 1_000);
    const outcome = reflowOrThrow({
      spec,
      reflow: reflowRecord([rule('headline', 'top-left', 'proportional')]),
      targetWidth: 1_080, targetHeight: 1_080,
    });
    expect(outcome.undeclaredElementIds).not.toContain('headline');
    expect(outcome.undeclaredElementIds).toContain('body-copy');
  });

  it('omits an element at a declared dropAt rather than crushing it', () => {
    const spec = parsedFixtureSpecV2(800, 1_000);
    // "Only keep this caption on something wider than 1.2:1." A square is 10000
    // bp and drops; a 16:9 landscape is 17778 bp and keeps it.
    const reflow = reflowRecord([rule('caption', 'bottom-left', 'proportional', { dropBelowAspectBp: 12_000 })]);
    const square = reflowOrThrow({ spec, reflow, targetWidth: 1_080, targetHeight: 1_080 });
    expect(square.droppedElementIds).toEqual(['caption']);
    expect(square.spec.elements.map((element) => element.id)).not.toContain('caption');
    // ...and the hierarchy stops naming an element that is no longer there.
    expect(square.spec.rationale.hierarchy).not.toContain('caption');
    expect(square.spec.rationale.hierarchy).toContain('headline');

    const wide = reflowOrThrow({ spec, reflow, targetWidth: 1_920, targetHeight: 1_080 });
    expect(wide.droppedElementIds).toEqual([]);
    expect(wide.spec.elements.map((element) => element.id)).toContain('caption');
  });

  it('keeps the treatment last after a drop', () => {
    const spec = parsedFixtureSpecV2(800, 1_000);
    const reflow = reflowRecord([rule('badge', 'bottom-right', 'proportional', { dropBelowAspectBp: 20_000 })]);
    const outcome = reflowOrThrow({ spec, reflow, targetWidth: 1_080, targetHeight: 1_080 });
    const ids = outcome.spec.elements.map((element) => element.id);
    expect(ids).not.toContain('badge');
    expect(ids[ids.length - 1]).toBe('look');
  });

  it('keeps every anchor inside the page at every aspect, without a single clamp', () => {
    // The contain ratio is chosen precisely so this holds. If it ever stops
    // holding, the failure surfaces here rather than as a clamped frame.
    const anchors = [
      'top-left', 'top', 'top-right', 'left', 'center', 'right', 'bottom-left', 'bottom', 'bottom-right',
    ] as const;
    const growths = ['proportional', 'fill-width', 'fill-height', 'fill'] as const;
    const spec = singleElementSpec({ x: 8_000, y: 1_000, width: 1_500, height: 1_000 }, 2_000, 1_000);
    for (const anchor of anchors) {
      for (const growth of growths) {
        for (const [width, height] of [[400, 1_000], [4_000, 200], [1_080, 1_920]] as const) {
          const result = reflowDesignSpecV2({
            spec, reflow: reflowRecord([rule('block', anchor, growth)]),
            targetWidth: width, targetHeight: height,
          });
          // A frame may legitimately round away to nothing on an extreme target;
          // what must never happen is a frame that left the page.
          expect([anchor, growth, width, result.code]).not.toContain('reflow-out-of-canvas');
        }
      }
    }
  });

  it('refuses rather than paints a sliver when an element rounds away to nothing', () => {
    const spec = singleElementSpec({ x: 0, y: 0, width: 10_000, height: 20 }, 4_000, 4_000);
    const result = reflowDesignSpecV2({
      spec, reflow: reflowRecord([rule('block', 'top-left', 'proportional')]),
      targetWidth: 4_000, targetHeight: 40_000,
    });
    expect(result).toMatchObject({ code: 'reflow-collapsed', elementId: 'block' });
  });

  it('refuses an invalid target canvas', () => {
    const spec = parsedFixtureSpecV2();
    expect(reflowDesignSpecV2({ spec, reflow: null, targetWidth: 0, targetHeight: 100 }).code)
      .toBe('invalid-target-canvas');
    expect(reflowDesignSpecV2({ spec, reflow: null, targetWidth: 100.5, targetHeight: 100 }).code)
      .toBe('invalid-target-canvas');
  });

  it('drops the source artboard list, because the deliverable set is the board set', () => {
    const spec = parsedFixtureSpecV2(800, 1_000);
    expect(spec.canvas.artboards.length).toBeGreaterThan(0);
    const outcome = reflowOrThrow({ spec, reflow: null, targetWidth: 1_080, targetHeight: 1_920 });
    expect(outcome.spec.canvas.artboards).toEqual([]);
    expect(outcome.spec.canvas.width).toBe(1_080);
  });

  it('carries the design identity forward: same direction, different canvas', () => {
    const spec = parsedFixtureSpecV2(800, 1_000);
    const outcome = reflowOrThrow({ spec, reflow: null, targetWidth: 1_080, targetHeight: 1_920 });
    expect(outcome.spec.directionDigest).toBe(spec.directionDigest);
    expect(outcome.spec.briefDigest).toBe(spec.briefDigest);
    expect(outcome.spec.brandKitDigest).toBe(spec.brandKitDigest);
    expect(outcome.spec.source).toEqual(spec.source);
    expect(outcome.spec.typeScale).toEqual(spec.typeScale);
    expect(outcome.spec.palette).toEqual(spec.palette);
  });

  it('reports the aspect change honestly, and reports no change when there is none', () => {
    const spec = parsedFixtureSpecV2(800, 1_000);
    const same = reflowOrThrow({ spec, reflow: null, targetWidth: 1_600, targetHeight: 2_000 });
    expect(same.aspectChanged).toBe(false);
    expect(same.sourceAspectBp).toBe(same.targetAspectBp);
    const changed = reflowOrThrow({ spec, reflow: null, targetWidth: 1_920, targetHeight: 1_080 });
    expect(changed.aspectChanged).toBe(true);
  });

  it('reports the geometry and type scales separately, and they diverge on an aspect change', () => {
    const spec = parsedFixtureSpecV2(800, 1_000);
    // Pure resize: both scales agree, because there is no aspect change to
    // disagree about.
    const resize = reflowOrThrow({ spec, reflow: null, targetWidth: 1_600, targetHeight: 2_000 });
    expect(resize.geometryScaleBp).toBe(20_000);
    expect(resize.typeScaleBp).toBe(20_000);
    // Portrait to landscape: boxes take the contain ratio 1080/1000, type takes
    // the min-edge ratio 1080/800. The gap is real and is reported, not hidden.
    const landscape = reflowOrThrow({ spec, reflow: null, targetWidth: 1_920, targetHeight: 1_080 });
    expect(landscape.geometryScaleBp).toBe(10_800);
    expect(landscape.typeScaleBp).toBe(13_500);
  });

  it('refuses when every element is dropped', () => {
    const spec = singleElementSpec({ x: 0, y: 0, width: 10_000, height: 10_000 }, 1_000, 1_000);
    const result = reflowDesignSpecV2({
      spec, reflow: reflowRecord([rule('block', 'center', 'fill', { dropBelowAspectBp: 20_000 })]),
      targetWidth: 1_000, targetHeight: 1_000,
    });
    expect(result.code).toBe('reflow-dropped-everything');
  });
});
