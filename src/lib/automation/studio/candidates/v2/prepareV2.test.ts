// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

/**
 * The node battery has no font stack, so text measurement is stubbed with a
 * deterministic monospace-ish model: one line per `boxWidth / (size / 2)`
 * characters, each line `size × lineHeight` tall. That is enough to pin
 * everything this module owns — line counting, the clip, the vertical-alignment
 * offset and the overflow arithmetic — without pretending to test the shipped
 * wrapper, which has its own battery and its own browser canaries.
 */
vi.mock('@/lib/text/text', () => {
  const fragmentFontShorthand = (style: { fontSize: number; fontFamily: string }) => `${style.fontSize}px ${style.fontFamily}`;
  const renderTextToPixels = (_content: unknown, width: number, height: number) => {
    const pixels = new Uint8Array(Math.max(1, width) * Math.max(1, height) * 4);
    pixels.fill(255);
    return pixels;
  };
  const resolveTextEditingLayout = (text: {
    content: string; fontSize: number; lineHeight: number;
    boxWidth?: number; boxHeight?: number; overflow?: string; x: number; y: number;
  }) => {
    const size = text.fontSize;
    const lineHeight = size * text.lineHeight;
    const perLine = text.boxWidth ? Math.max(1, Math.floor(text.boxWidth / (size / 2))) : Number.MAX_SAFE_INTEGER;
    const lines: string[] = [];
    for (const paragraph of text.content.split('\n')) {
      for (let index = 0; index < Math.max(1, Math.ceil(paragraph.length / perLine)); index += 1) {
        lines.push(paragraph.slice(index * perLine, (index + 1) * perLine));
      }
    }
    const editingLines = lines.map((value, index) => ({
      start: 0, end: value.length, paintEnd: value.length, text: value, caretStops: [], fragments: [],
      width: (value.length * size) / 2, top: index * lineHeight, height: lineHeight,
      ascent: size * 0.8, descent: size * 0.2, baseline: index * lineHeight + size * 0.8, uniform: true,
    }));
    const maxLines = text.boxHeight && text.overflow !== 'visible'
      ? Math.max(1, Math.floor(text.boxHeight / lineHeight))
      : lines.length;
    return {
      effectiveFontSize: size, lineHeight, lines, maxLines, anchorX: text.x, anchorY: text.y,
      clipped: Boolean(text.boxWidth && text.boxHeight && text.overflow !== 'visible'),
      editingLines, uniform: true,
    };
  };
  return { fragmentFontShorthand, renderTextToPixels, resolveTextEditingLayout };
});

vi.mock('@/lib/vector/vector', () => ({
  renderVectorToPixels: (_content: unknown, width: number, height: number) => {
    const pixels = new Uint8ClampedArray(Math.max(1, width) * Math.max(1, height) * 4);
    pixels.fill(255);
    return pixels;
  },
}));

import { createDesignResolutionContextV2, type DesignResolutionContextV2 } from '@/lib/automation/studio/grammar/designResolutionV2';
import type { StudioDigestV2 } from '@/lib/automation/studio/grammar/designSpecV2';
import { compileDesignCandidateV2, type DesignMaterializationPlanV2 } from './compilerV2';
import { prepareDesignCandidateV2, type DesignTextMeasurerV2, type PreparedDesignCandidateV2 } from './prepareV2';
import {
  FIXTURE_BRAND_KIT_V2,
  FIXTURE_BRIEF_V2,
  FIXTURE_REFERENCE_DIGEST_V2,
  fixtureDesignSpecV2,
  fixtureReferenceFactsV2,
  fixtureRgba8V2,
} from './__fixtures__/designSpecV2';

const digest = FIXTURE_REFERENCE_DIGEST_V2 as StudioDigestV2;

/** The stub never measures, but the contract requires one to be supplied. */
const measurer: DesignTextMeasurerV2 = {
  measure: { measureText: (() => ({ width: 0 })) as unknown as CanvasRenderingContext2D['measureText'] },
  applyStyle: () => {},
};

function context(overrides: Partial<Parameters<typeof createDesignResolutionContextV2>[0]> = {}): DesignResolutionContextV2 {
  return createDesignResolutionContextV2({
    kit: FIXTURE_BRAND_KIT_V2,
    referenceFacts: [[digest, fixtureReferenceFactsV2()]],
    referencePixels: [[digest, fixtureRgba8V2(24, 16, 4)]],
    ...overrides,
  });
}

async function planFor(spec: unknown = fixtureDesignSpecV2()): Promise<DesignMaterializationPlanV2> {
  const result = await compileDesignCandidateV2({ spec, brief: FIXTURE_BRIEF_V2, context: context(), hasDocumentSource: true });
  if (result.code !== 'compiled') throw new Error(`expected a compile, got ${result.code}`);
  return result.plan;
}

async function prepared(spec: unknown = fixtureDesignSpecV2()): Promise<PreparedDesignCandidateV2> {
  const result = prepareDesignCandidateV2({
    plan: await planFor(spec),
    context: context(),
    documentSource: fixtureRgba8V2(96, 64, 2),
    textMeasurer: measurer,
  });
  if (result.code !== 'prepared') throw new Error(`expected a preparation, got ${result.code}`);
  return result.prepared;
}

/**
 * The two defects an adversarial read of this lane found, pinned so they cannot
 * come back. Both were the same class of failure: a number that reported
 * success about text that was visibly being dropped. DT3's copy-fit evaluator
 * consumes exactly these fields, so a lying record here becomes a lying
 * "measured" verdict downstream.
 */
/** The fixture is deliberately untyped data; this is the one typed view of it. */
type FixtureTextElementV2 = {
  kind: 'text'; id: string; maxLines: number | null; wrap: string;
  frame: { x: number; y: number; width: number; height: number };
  runs: Array<Record<string, unknown>>;
};
function fixtureTextElement(spec: Record<string, unknown>): FixtureTextElementV2 {
  const elements = spec.elements as Array<Record<string, unknown>>;
  const found = elements.find((element) => element.kind === 'text') as FixtureTextElementV2 | undefined;
  if (!found) throw new Error('fixture must carry a text element');
  return found;
}

describe('Design Spec V2 measured text record', () => {
  /**
   * The compiler's box, tested through the PLAN rather than the render record,
   * so this assertion cannot be rescued by the record reporting something else.
   *
   * The fixture canvas is 128x160, so the `display` step (1200pm of the 128px
   * min edge, 1.05 leading) gives a 16.128px line box. Three of those is
   * 48.384px: `Math.round` yields 48, one line box short once the renderer
   * floor-divides, so "at most 3 lines" paints 2 and calls the third a clip.
   * `Math.ceil` yields 49, which holds all three.
   */
  it('gives a maxLines element room for every line it allows', async () => {
    const spec = fixtureDesignSpecV2();
    const text = fixtureTextElement(spec);
    text.maxLines = 3;
    text.wrap = 'box';
    // A frame tall enough that the frame clamp is not what decides the box. The
    // clamp is correct behaviour — an authored frame is a hard bound — so it has
    // to be out of the way for this to be about rounding rather than clamping.
    text.frame = { ...text.frame, y: 0, height: 4_000 };

    const plan = await planFor(spec);
    const planned = plan.elements.find((element) => element.kind === 'text' && element.id === text.id);
    if (!planned || planned.kind !== 'text') throw new Error('expected the text element to compile');
    const lineBoxPx = planned.fontSizePx * planned.lineHeight;
    // Guard the guard: if the line box were a whole number, rounding and
    // ceiling would agree and this test would prove nothing.
    expect(lineBoxPx % 1).toBeGreaterThan(0);
    expect(planned.boxHeightPx).not.toBeNull();
    expect(planned.boxHeightPx!).toBeGreaterThanOrEqual(3 * lineBoxPx);
    expect(Math.floor(planned.boxHeightPx! / lineBoxPx)).toBe(3);
  });

  /**
   * The record must describe the box the text was laid out and clipped to. For
   * a `maxLines` element that box is SHORTER than the authored frame — one line
   * box of 16.128px inside a 28.8px frame — and reporting the frame made
   * `overflowYPx` read 0 while lines were being dropped.
   */
  it('reports the layout box, not the frame, and measures overflow against it', async () => {
    const spec = fixtureDesignSpecV2();
    const text = fixtureTextElement(spec);
    text.maxLines = 1;
    text.wrap = 'box';
    text.runs = [{ ...text.runs[0]!, textSource: 'authored', authoredText: 'x'.repeat(240) }];

    const value = await prepared(spec);
    const record = value.textRenders.find((entry) => entry.elementId === text.id);
    expect(record).toBeDefined();
    // Clipping is happening...
    expect(record!.clippedLineCount).toBeGreaterThan(0);
    expect(record!.overflow).toBe(true);
    // ...so the reported box must be the one-line box the lines were fitted
    // into, not the taller frame that would make the overflow look smaller.
    expect(record!.boxHeightPx).toBeLessThanOrEqual(Math.ceil(record!.lineHeightPx));
    expect(record!.overflowYPx).toBe(record!.measuredHeightPx - record!.boxHeightPx);
    expect(record!.overflowYPx).toBeGreaterThan(0);
  });
});

describe('Design Spec V2 preparation', () => {
  it('builds the whole stack bottom to top, with a ground under it', async () => {
    const value = await prepared();
    // The background is the layer V1 has no way to express, and it is why a V2
    // composition does not need a full-bleed photograph to avoid publishing a
    // partly transparent document.
    expect(value.layers.map((item) => item.elementId)).toEqual([
      null, 'hero-photo', 'panel', 'inset-shot', 'accent-blob', 'rule', 'badge', 'headline', 'body-copy', 'caption', 'look',
    ]);
    expect(value.document.layers.map((layer) => layer.id)).toEqual(value.layers.map((item) => item.layer.id));
    expect(value.document).toMatchObject({ width: 128, height: 160, name: 'Design Studio Composition' });
  });

  it('names layers after the authored element ids, so findings and the panel agree', async () => {
    const value = await prepared();
    expect(value.layers.map((item) => item.layer.name)).toEqual([
      'Background', 'hero-photo', 'panel', 'inset-shot', 'accent-blob', 'rule', 'badge',
      'headline', 'body-copy', 'caption', 'Treatment: editorial-contrast',
    ]);
  });

  it('places every element at its mapped frame, with its own opacity and blend', async () => {
    const value = await prepared();
    const geometry = value.layers.map((item) => [item.layer.name, item.layer.offset.x, item.layer.offset.y, item.width, item.height]);
    expect(geometry).toEqual([
      ['Background', 0, 0, 128, 160],
      ['hero-photo', 0, 0, 128, 80],
      ['panel', 0, 80, 128, 80],
      ['inset-shot', 77, 83, 46, 32],
      ['accent-blob', 5, 86, 26, 32],
      ['rule', 5, 122, 118, 1],
      ['badge', 100, 131, 20, 23],
      ['headline', 8, 86, 76, 29],
      ['body-copy', 8, 125, 71, 22],
      ['caption', 8, 150, 51, 7],
      ['Treatment: editorial-contrast', 0, 0, 128, 160],
    ]);
    const badge = value.layers.find((item) => item.elementId === 'badge')!;
    expect(badge.layer).toMatchObject({ blendMode: 'multiply', opacity: 0.9 });
  });

  it('spends exactly the bytes the compiler planned', async () => {
    // The two budgets are computed independently — one from mapped frames, one
    // from allocated buffers — so their agreement is a real invariant rather
    // than one number read twice.
    const value = await prepared();
    expect(value.preparedBytes).toBe(value.plan.plannedBytes);
    expect(value.preparedBytes).toBe(191_860);
  });

  it('carries the treatment as a document-wide adjustment layer that allocates nothing', async () => {
    const value = await prepared();
    const treatment = value.layers.find((item) => item.elementId === 'look')!;
    expect(treatment.pixels).toBeNull();
    expect(treatment.layer).toMatchObject({ type: 'adjustment', opacity: 0.8, adjustmentScope: 'backdrop' });
    expect(treatment.layer.effects.length).toBeGreaterThan(0);
    expect(treatment.layer.effects.map((node) => node.type)).toEqual(['brightness-contrast', 'vibrance', 'sharpen', 'vignette']);
  });

  it('materializes the grid as guide metadata that paints nothing', async () => {
    const value = await prepared();
    expect(value.document.layoutFrames).toHaveLength(1);
    expect(value.document.layoutFrames[0]).toMatchObject({
      name: 'Design grid', x: 0, y: 0, width: 128, height: 160,
      columns: 6, gutter: 3, margin: { top: 10, right: 8, bottom: 10, left: 8 },
    });
  });

  it('omits layout frames entirely when the specification declares no grid', async () => {
    const value = await prepared(((): unknown => { const spec = fixtureDesignSpecV2(); spec.grid = null; return spec; })());
    expect(value.document.layoutFrames).toEqual([]);
  });
});

describe('Design Spec V2 text layers', () => {
  it('gives a single-run element no runs key at all, so it is an ordinary text layer', async () => {
    const value = await prepared();
    const body = value.layers.find((item) => item.elementId === 'body-copy')!;
    expect(body.layer.text).toBeDefined();
    expect(body.layer.text!.runs).toBeUndefined();
    expect(body.layer.text).toMatchObject({
      content: 'Every negative, scanned and searchable.',
      fontSize: 5, lineHeight: 1.4, align: 'left', overflow: 'auto-fit', boxWidth: 71, boxHeight: 22,
    });
  });

  it('carries a mixed element as ADR 0039 runs over one concatenated string', async () => {
    const value = await prepared();
    const headline = value.layers.find((item) => item.elementId === 'headline')!;
    const text = headline.layer.text!;
    expect(text.content).toBe('Open the archive — Twenty years of work');
    expect(text.runs).toBeDefined();
    expect(text.runs!.map((run) => [run.start, run.end])).toEqual([[16, 19], [19, 39]]);
    // The layer default is the first run's style, so run 0 needs no override and
    // normalization drops it — which is what keeps the layer indistinguishable
    // from a hand-typed one where it can be.
    expect(text).toMatchObject({ fontSize: 15, fontWeight: 800, color: '#1c1d21', italic: false });
    expect(text.runs![0]!.style).toMatchObject({ color: '#9a9ca599', italic: true, fontWeight: 700 });
    expect(text.runs![1]!.style).toMatchObject({ color: '#245fc7', fontSize: 10, fontWeight: 700 });
  });

  it('reports a measured render per text element, which is what DT3 is blocked on', async () => {
    const value = await prepared();
    expect(value.textRenders.map((render) => render.elementId)).toEqual(['headline', 'body-copy', 'caption']);
    for (const render of value.textRenders) {
      expect(Number.isFinite(render.measuredWidthPx)).toBe(true);
      expect(render.lineCount).toBeGreaterThan(0);
      expect(render.renderedLineCount).toBeLessThanOrEqual(render.lineCount);
      expect(render.clippedLineCount).toBe(render.lineCount - render.renderedLineCount);
    }
  });

  it('reports overflow as a quantity rather than hiding it behind an auto-fit', async () => {
    // The headline box is 76 x 29 at 15 px with 1.05 leading: one line box is
    // 15.75 px, so two lines fit and the rest is clipped and counted.
    const value = await prepared();
    const headline = value.textRenders.find((render) => render.elementId === 'headline')!;
    expect(headline).toMatchObject({ wrap: 'box', requestedFontSizePx: 15, effectiveFontSizePx: 15, boxWidthPx: 76, boxHeightPx: 29 });
    expect(headline.lineCount).toBeGreaterThan(headline.renderedLineCount);
    expect(headline.clippedLineCount).toBeGreaterThan(0);
    expect(headline.overflow).toBe(true);
    expect(headline.overflowYPx).toBeGreaterThan(0);
  });

  it('centres and bottom-aligns by measuring first, and never pushes a stack off the top', async () => {
    const value = await prepared();
    const byId = new Map(value.textRenders.map((render) => [render.elementId, render] as const));
    // `headline` is top-aligned and overflowing, so the offset is zero and the
    // overflow stays measurable instead of being shifted out of view.
    expect(byId.get('headline')!.valignOffsetPx).toBe(0);
    // `caption` is bottom-aligned point text in a 7 px frame.
    const caption = byId.get('caption')!;
    expect(caption.valignOffsetPx).toBe(Math.round(Math.max(0, 7 - caption.paintedHeightPx)));
    expect(caption.valignOffsetPx).toBeGreaterThan(0);
    const layerFor = (id: string) => value.layers.find((item) => item.elementId === id)!.layer.text!;
    expect(layerFor('caption').y).toBe(caption.valignOffsetPx);
    expect(layerFor('body-copy').y).toBe(byId.get('body-copy')!.valignOffsetPx);
  });

  it('anchors point text by its alignment, since it has no box to derive one from', async () => {
    const value = await prepared(((): unknown => {
      const spec = fixtureDesignSpecV2();
      (spec.elements as Record<string, unknown>[]).find((element) => element.id === 'caption')!.align = 'center';
      return spec;
    })());
    const caption = value.layers.find((item) => item.elementId === 'caption')!;
    expect(caption.layer.text).toMatchObject({ align: 'center', x: 51 / 2 });
    expect(caption.layer.text!.boxWidth).toBeUndefined();
  });
});

describe('Design Spec V2 preparation refusals', () => {
  it('refuses without the pixels an image element names, and says which element', async () => {
    const plan = await planFor();
    expect(prepareDesignCandidateV2({ plan, context: context(), documentSource: null, textMeasurer: measurer }))
      .toMatchObject({ code: 'missing-document-image', elementId: 'hero-photo' });
    expect(prepareDesignCandidateV2({ plan, context: context({ referencePixels: [] }), documentSource: fixtureRgba8V2(8, 8, 1), textMeasurer: measurer }))
      .toMatchObject({ code: 'missing-reference-image', elementId: 'inset-shot' });
  });

  it('refuses a plan it does not recognize rather than guessing at its shape', async () => {
    const plan = await planFor();
    for (const broken of [
      { ...plan, version: 'design-candidate-compiler-v1' },
      { ...plan, kind: 'something-else' },
      { ...plan, canvasWidth: 0 },
      { ...plan, canvasHeight: 9_000 },
      { ...plan, elements: null },
    ]) {
      expect(prepareDesignCandidateV2({
        plan: broken as unknown as DesignMaterializationPlanV2,
        context: context(), documentSource: fixtureRgba8V2(8, 8, 1), textMeasurer: measurer,
      })).toMatchObject({ code: 'invalid-plan' });
    }
  });

  it('refuses to fabricate metrics when no font stack is available', async () => {
    // A context-less canvas is the honest stand-in for a caller with no font
    // stack. Inventing line boxes here would flow straight into DT3's typography
    // findings as if they had been measured. Stubbed rather than left to jsdom's
    // own unimplemented `getContext`, which reports through the virtual console
    // and would make a passing test look like a failing one.
    const plan = await planFor();
    const original = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'getContext')!;
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', { configurable: true, writable: true, value: () => null });
    try {
      expect(prepareDesignCandidateV2({ plan, context: context(), documentSource: fixtureRgba8V2(96, 64, 2), textMeasurer: null }))
        .toMatchObject({ code: 'text-measurement-unavailable', elementId: 'headline' });
    } finally {
      Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', original);
    }
  });
});
