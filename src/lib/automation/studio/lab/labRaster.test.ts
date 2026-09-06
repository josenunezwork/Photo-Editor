import { describe, expect, it } from 'vitest';

import { compileDesignCandidateV2 } from '@/lib/automation/studio/candidates/v2/compilerV2';
import { createDesignResolutionContextV2 } from '@/lib/automation/studio/grammar/designResolutionV2';
import { assertDesignRenderSampleV1 } from '@/lib/automation/studio/evaluators/designRenderSampling';
import { splitDesignRegionByOtsuV1, extractDesignRegionV1, designFramePixelRectV1 } from '@/lib/automation/studio/evaluators/designRenderSampling';
import { buildDesignLabCorpusV1 } from './labCorpus';
import { LAB_PAPER_COLOR_V1, LAB_SUPPORTED_BLEND_MODES_V1, rasterizeDesignPlanV1 } from './labRaster';
import { createLabRandomV1, labDigestV1, labSeedFromStringV1 } from './labSeed';
import { labAdvancePxV1, labFontClassForStackV1, labInkBandPxV1 } from './labTextMetrics';

async function compileFirstCase() {
  const board = buildDesignLabCorpusV1()[0]!;
  const entry = board.cases[0]!;
  const compiled = await compileDesignCandidateV2({
    spec: entry.spec,
    brief: board.brief,
    context: createDesignResolutionContextV2({
      kit: board.kit,
      referenceFacts: board.referenceFacts.map((facts) => [facts.digest, facts] as const),
      referencePixels: board.referencePixels,
    }),
    hasDocumentSource: board.documentSource !== null,
  });
  if (compiled.code !== 'compiled') throw new Error(`corpus case did not compile: ${compiled.code}`);
  return { board, plan: compiled.plan };
}

describe('lab seed', () => {
  it('is reproducible from a stated seed and never mutates its input', () => {
    const values = Object.freeze(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
    const first = createLabRandomV1('dt8').shuffle(values);
    const second = createLabRandomV1('dt8').shuffle(values);
    expect(first).toEqual(second);
    expect(values).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
    // A shuffle that returns its input in order is a shuffle that is not running.
    expect(first).not.toEqual(values);
  });

  it('gives different seeds different orders', () => {
    const values = Object.freeze([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(createLabRandomV1('one').shuffle(values)).not.toEqual(createLabRandomV1('two').shuffle(values));
    expect(labSeedFromStringV1('one')).not.toBe(labSeedFromStringV1('two'));
  });

  it('expands a label into the digest shape the grammar demands, without collisions', () => {
    const labels = ['brief:a', 'brief:b', 'kit:a', 'board:a', 'source:a', 'direction:a'];
    const digests = labels.map(labDigestV1);
    for (const digest of digests) expect(digest).toMatch(/^[a-f0-9]{64}$/u);
    expect(new Set(digests).size).toBe(labels.length);
    expect(labDigestV1('brief:a')).toBe(digests[0]);
  });
});

describe('lab font model', () => {
  it('separates the metric classes in the direction real faces separate', () => {
    const style = (fontFamily: string) => ({
      fontFamily, fontSize: 40, color: '#000000', bold: false, italic: false,
      fontWeight: 400, fontStretch: 100, letterSpacing: 0,
      // DT6a added these four run-scoped fields to ResolvedRunStyle. The lab
      // models glyph advances only, so it carries the neutral values rather
      // than pretending to measure decoration it never paints.
      baselineShift: 0, underline: false, strikethrough: false, caps: 'none' as const,
    });
    const wide = labAdvancePxV1('n', style('Verdana, sans-serif'));
    const grotesque = labAdvancePxV1('n', style('Inter, sans-serif'));
    const serif = labAdvancePxV1('n', style('Georgia, serif'));
    expect(wide).toBeGreaterThan(grotesque);
    expect(grotesque).toBeGreaterThan(serif);
    expect(labFontClassForStackV1('"Arial Black", sans-serif')).toBe('display');
    expect(labFontClassForStackV1('Arial, sans-serif')).toBe('grotesque');
  });

  it('paints no ink for whitespace and a taller band for capitals', () => {
    const style = {
      fontFamily: 'Inter', fontSize: 40, color: '#000000', bold: false, italic: false,
      fontWeight: 400, fontStretch: 100, letterSpacing: 0,
      // DT6a added these four run-scoped fields to ResolvedRunStyle. The lab
      // models glyph advances only, so it carries the neutral values rather
      // than pretending to measure decoration it never paints.
      baselineShift: 0, underline: false, strikethrough: false, caps: 'none' as const,
    };
    expect(labInkBandPxV1(' ', style)).toBeNull();
    const capital = labInkBandPxV1('N', style)!;
    const lowercase = labInkBandPxV1('n', style)!;
    expect(capital.abovePx).toBeGreaterThan(lowercase.abovePx);
    expect(labInkBandPxV1('p', style)!.belowPx).toBeGreaterThan(0);
    expect(lowercase.belowPx).toBe(0);
  });
});

describe('lab rasterizer', () => {
  it('produces an opaque sample the DT3 sampler accepts', async () => {
    const { board, plan } = await compileFirstCase();
    const rendered = rasterizeDesignPlanV1({
      plan,
      documentSource: board.documentSource,
      referencePixels: new Map(board.referencePixels),
    });
    expect(rendered.code).toBe('rendered');
    if (rendered.code !== 'rendered') return;
    expect(() => assertDesignRenderSampleV1(rendered.sample)).not.toThrow();
    // One transparent pixel anywhere makes every contrast number downstream a
    // measurement against an undefined ground. Counted rather than asserted per
    // pixel: half a million `expect` calls take seconds and say the same thing.
    let translucent = 0;
    for (let index = 3; index < rendered.sample.rgba.length; index += 4) {
      if (rendered.sample.rgba[index] !== 255) translucent += 1;
    }
    expect(translucent).toBe(0);
    expect(rendered.notes.textElements).toBeGreaterThan(0);
    expect(rendered.notes.textInkPixels).toBeGreaterThan(0);
  });

  it('paints ink that Otsu can separate from its ground inside every text frame', async () => {
    const { board, plan } = await compileFirstCase();
    const rendered = rasterizeDesignPlanV1({
      plan, documentSource: board.documentSource, referencePixels: new Map(board.referencePixels),
    });
    if (rendered.code !== 'rendered') throw new Error(rendered.code);
    const texts = plan.elements.filter((element) => element.kind === 'text');
    expect(texts.length).toBeGreaterThan(0);
    for (const element of texts) {
      if (element.kind !== 'text') continue;
      const rect = designFramePixelRectV1({
        x: Math.round((element.frame.x / plan.canvasWidth) * 10_000),
        y: Math.round((element.frame.y / plan.canvasHeight) * 10_000),
        width: Math.round((element.frame.width / plan.canvasWidth) * 10_000),
        height: Math.round((element.frame.height / plan.canvasHeight) * 10_000),
      }, rendered.sample.width, rendered.sample.height)!;
      const split = splitDesignRegionByOtsuV1(extractDesignRegionV1(rendered.sample, rect)!);
      // A frame Otsu cannot split is a frame with no type in it. The rasterizer's
      // own guard refuses that case, so reaching here with a null split would
      // mean the guard is passing something it should have refused.
      expect(split, `${element.id} produced no ink/ground split`).not.toBeNull();
    }
  });

  it('is byte-identical across two renders of the same plan', async () => {
    const { board, plan } = await compileFirstCase();
    const once = rasterizeDesignPlanV1({ plan, documentSource: board.documentSource, referencePixels: new Map(board.referencePixels) });
    const twice = rasterizeDesignPlanV1({ plan, documentSource: board.documentSource, referencePixels: new Map(board.referencePixels) });
    if (once.code !== 'rendered' || twice.code !== 'rendered') throw new Error('render refused');
    expect(twice.sample.width).toBe(once.sample.width);
    expect(twice.sample.height).toBe(once.sample.height);
    const expected = once.sample.rgba;
    const actual = twice.sample.rgba;
    expect(actual.byteLength).toBe(expected.byteLength);
    // Keep both independent renders and inspect every byte. A first mismatch
    // identifies the pixel/channel without boxing two full raster buffers.
    let mismatchCount = 0;
    let firstMismatch: { index: number; expected: number; actual: number } | null = null;
    for (let index = 0; index < expected.length; index += 1) {
      if (actual[index] !== expected[index]) {
        mismatchCount += 1;
        firstMismatch ??= { index, expected: expected[index]!, actual: actual[index]! };
      }
    }
    expect({ mismatchCount, firstMismatch }).toEqual({ mismatchCount: 0, firstMismatch: null });
  });

  it('refuses a blend mode it cannot composite faithfully instead of guessing', async () => {
    const { board, plan } = await compileFirstCase();
    const shape = plan.elements.find((element) => element.kind === 'shape');
    expect(shape).toBeDefined();
    const tampered = {
      ...plan,
      elements: plan.elements.map((element) => (
        element.id === shape!.id ? { ...element, blend: 'soft-light' as const } : element
      )),
    };
    const rendered = rasterizeDesignPlanV1({
      plan: tampered, documentSource: board.documentSource, referencePixels: new Map(board.referencePixels),
    });
    expect(rendered.code).toBe('unsupported-blend-mode');
    expect(LAB_SUPPORTED_BLEND_MODES_V1).not.toContain('soft-light');
  });

  it('refuses a text element whose glyph model painted nothing', async () => {
    const { board, plan } = await compileFirstCase();
    // A zero-width frame produces line boxes and no ink. Without the guard the
    // evaluators would split the ground against itself and report a confident
    // contrast ratio for text that is not on the page.
    const tampered = {
      ...plan,
      elements: plan.elements.map((element) => (
        element.kind === 'text'
          ? { ...element, frame: { ...element.frame, width: 0 }, boxWidthPx: 0 }
          : element
      )),
    };
    const rendered = rasterizeDesignPlanV1({
      plan: tampered, documentSource: board.documentSource, referencePixels: new Map(board.referencePixels),
    });
    expect(rendered.code).toBe('text-ink-not-painted');
  });

  /**
   * The other way to paint no ink: a run that covers pixels with zero alpha.
   *
   * An earlier draft counted every pixel the glyph model VISITED rather than
   * every pixel it painted, so a fully transparent run reported thousands of ink
   * pixels and rendered cleanly — and the evaluators then split the ground
   * against itself and reported a contrast ratio for invisible type. DT1 refuses
   * this upstream today; the guard must not depend on it continuing to.
   */
  it('refuses text whose runs are fully transparent, not just text with no room', async () => {
    const { board, plan } = await compileFirstCase();
    const tampered = {
      ...plan,
      elements: plan.elements.map((element) => (
        element.kind === 'text' ? { ...element, opacity: 0 } : element
      )),
    };
    const rendered = rasterizeDesignPlanV1({
      plan: tampered, documentSource: board.documentSource, referencePixels: new Map(board.referencePixels),
    });
    expect(rendered.code).toBe('text-ink-not-painted');
    // And the untampered plan must still render, or the assertion above would
    // pass for a rasterizer that refuses everything.
    const control = rasterizeDesignPlanV1({
      plan, documentSource: board.documentSource, referencePixels: new Map(board.referencePixels),
    });
    expect(control.code).toBe('rendered');
  });

  it('puts a no-ground plan on the stated lab paper rather than on transparency', async () => {
    const { board, plan } = await compileFirstCase();
    const tampered = { ...plan, background: { kind: 'none' as const } };
    const rendered = rasterizeDesignPlanV1({
      plan: tampered, documentSource: board.documentSource, referencePixels: new Map(board.referencePixels),
    });
    if (rendered.code !== 'rendered') throw new Error(rendered.code);
    expect(rendered.notes.onLabPaper).toBe(true);
    const corner = rendered.sample.rgba;
    const last = corner.length - 4;
    expect([corner[last], corner[last + 1], corner[last + 2], corner[last + 3]])
      .toEqual([LAB_PAPER_COLOR_V1.r, LAB_PAPER_COLOR_V1.g, LAB_PAPER_COLOR_V1.b, 255]);
  });
});
