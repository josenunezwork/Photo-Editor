import { describe, expect, it } from 'vitest';
import { createDesignResolutionContextV2, type DesignCopySourceV2, type DesignResolutionContextV2 } from '@/lib/automation/studio/grammar/designResolutionV2';
import { DESIGN_SYSTEM_COLORS_V2, type StudioDigestV2 } from '@/lib/automation/studio/grammar/designSpecV2';
import { compileDesignCandidateV2, type CompileDesignCandidateResultV2, type DesignMaterializationPlanV2 } from './compilerV2';
import {
  FIXTURE_BRAND_KIT_V2,
  FIXTURE_BRIEF_V2,
  FIXTURE_REFERENCE_DIGEST_V2,
  fixtureDesignSpecV2,
  fixtureReferenceFactsV2,
  fixtureRgba8V2,
} from './__fixtures__/designSpecV2';

const digest = FIXTURE_REFERENCE_DIGEST_V2 as StudioDigestV2;

function context(overrides: Partial<Parameters<typeof createDesignResolutionContextV2>[0]> = {}): DesignResolutionContextV2 {
  return createDesignResolutionContextV2({
    kit: FIXTURE_BRAND_KIT_V2,
    referenceFacts: [[digest, fixtureReferenceFactsV2()]],
    referencePixels: [[digest, fixtureRgba8V2(24, 16, 4)]],
    ...overrides,
  });
}

type SpecRecord = Record<string, unknown>;
type Element = Record<string, unknown>;

/** Deep value copy of the fixture with one mutation applied. */
function withSpec(mutate: (spec: SpecRecord) => void, canvasWidth = 128, canvasHeight = 160): SpecRecord {
  const spec = fixtureDesignSpecV2(canvasWidth, canvasHeight);
  mutate(spec);
  return spec;
}

function elementById(spec: SpecRecord, id: string): Element {
  return (spec.elements as Element[]).find((element) => element.id === id)!;
}

async function compile(spec: unknown, overrides: Partial<Parameters<typeof compileDesignCandidateV2>[0]> = {}): Promise<CompileDesignCandidateResultV2> {
  return compileDesignCandidateV2({ spec, brief: FIXTURE_BRIEF_V2, context: context(), hasDocumentSource: true, ...overrides });
}

async function compiledPlan(spec: unknown): Promise<DesignMaterializationPlanV2> {
  const result = await compile(spec);
  if (result.code !== 'compiled') throw new Error(`expected a compile, got ${result.code}`);
  return result.plan;
}

describe('Design Spec V2 golden compile', () => {
  it('compiles the whole fixture: background, two images, four shapes, three texts, a treatment', async () => {
    const plan = await compiledPlan(fixtureDesignSpecV2());
    expect(plan.kind).toBe('design-materialization-plan-v2');
    expect(plan.canvasWidth).toBe(128);
    expect(plan.canvasHeight).toBe(160);
    // Array order IS z-order, bottom to top, and the compiler must not reorder.
    expect(plan.elements.map((element) => element.id)).toEqual([
      'hero-photo', 'panel', 'inset-shot', 'accent-blob', 'rule', 'badge', 'headline', 'body-copy', 'caption', 'look',
    ]);
    expect(plan.elements.map((element) => element.kind)).toEqual([
      'image', 'shape', 'image', 'shape', 'shape', 'shape', 'text', 'text', 'text', 'treatment',
    ]);
  });

  it('resolves every declared token to a literal, including the ones no element uses', async () => {
    // Unused tokens still resolve: they are part of what this plan IS, they
    // reach DT3's palette conformance, and a spec that names a slot the kit does
    // not hold is refused whether or not an element happens to paint with it.
    const plan = await compiledPlan(fixtureDesignSpecV2());
    expect(plan.palette.map((entry) => entry.id)).toEqual([
      'primary', 'secondary', 'accent', 'surface', 'ink', 'muted', 'inverse', 'highlight',
    ]);
    const byId = new Map(plan.palette.map((entry) => [entry.id, entry.color] as const));
    expect(byId.get('primary')).toEqual({ hex: DESIGN_SYSTEM_COLORS_V2['system-ink-blue'], alphaBp: 10_000 });
    expect(byId.get('accent')).toEqual({ hex: '#7a3b2e', alphaBp: 10_000 });
    expect(byId.get('highlight')).toEqual({ hex: '#ff6b35', alphaBp: 10_000 });
    expect(byId.get('muted')).toEqual({ hex: '#9a9ca5', alphaBp: 6_000 });
  });

  it('gives the composition a ground, which V1 has no way to express at all', async () => {
    const plan = await compiledPlan(fixtureDesignSpecV2());
    expect(plan.background).toEqual({ kind: 'color', token: 'surface', color: { hex: '#f6f6f8', alphaBp: 10_000 } });
    // The ground is a full-canvas layer, so it is the first thing the byte
    // budget pays for.
    expect(plan.plannedBytes).toBeGreaterThanOrEqual(128 * 160 * 4);
  });

  it('materializes the grid in pixels and refuses nothing about it', async () => {
    const plan = await compiledPlan(fixtureDesignSpecV2());
    expect(plan.grid).toEqual({ columns: 6, gutterPx: 3, marginXPx: 8, marginYPx: 10 });
  });

  it('sizes type off the canvas min edge and carries per-run styling through', async () => {
    const plan = await compiledPlan(fixtureDesignSpecV2());
    const headline = plan.elements.find((element) => element.id === 'headline')!;
    if (headline.kind !== 'text') throw new Error('headline is not text');
    expect(headline.runs).toHaveLength(3);
    expect(headline.runs[0]).toMatchObject({ text: 'Open the archive', fontSizePx: 15, fontWeight: 800, italic: false });
    // Authored copy is carried and flagged, never promoted: the badge in the UI
    // is downstream of this boolean.
    expect(headline.runs[1]).toMatchObject({ text: ' — ', authored: true, fontWeight: 700, italic: true });
    expect(headline.runs[2]).toMatchObject({ text: 'Twenty years of work', fontSizePx: 10, authored: false });
    // A 6000-permille-wide box on a 128 px canvas, `display` at 1200 permille of
    // the 128 px min edge: 15 px, leading 1.05.
    expect(headline).toMatchObject({ fontSizePx: 15, lineHeight: 1.05, boxWidthPx: 76, overflow: 'clip' });
    // `muted` is a 6000 bp token, so its run carries an eight-digit colour.
    expect(headline.runs[1]!.color).toBe('#9a9ca599');
    expect(headline.runs[0]!.color).toBe('#1c1d21');
  });

  it('maps the three wrap modes onto three genuinely different substrate states', async () => {
    const plan = await compiledPlan(fixtureDesignSpecV2());
    const text = (id: string) => {
      const element = plan.elements.find((entry) => entry.id === id)!;
      if (element.kind !== 'text') throw new Error(`${id} is not text`);
      return element;
    };
    // `box` clips, `autofit` shrinks, `clip` is point text that does not reflow.
    expect(text('headline')).toMatchObject({ overflow: 'clip', boxWidthPx: 76 });
    expect(text('body-copy')).toMatchObject({ overflow: 'auto-fit', boxWidthPx: 71 });
    expect(text('caption')).toMatchObject({ overflow: 'visible', boxWidthPx: null, boxHeightPx: null, xPx: 0 });
    // `maxLines: 3` becomes a box exactly three line boxes tall, capped by the
    // frame — here the frame is the shorter of the two.
    expect(text('headline').boxHeightPx).toBe(29);
  });

  it('renders a gradient as its linear-light mean and says so, rather than dropping it', async () => {
    const plan = await compiledPlan(fixtureDesignSpecV2());
    const blob = plan.elements.find((element) => element.id === 'accent-blob')!;
    if (blob.kind !== 'shape') throw new Error('accent-blob is not a shape');
    if (blob.fill.kind !== 'gradient') throw new Error('accent-blob fill is not a gradient');
    expect(blob.fill).toMatchObject({ gradient: 'linear', angleDeg: 45 });
    expect(blob.fill.from.hex).toBe('#245fc7');
    expect(blob.fill.to.hex).toBe('#7a3b2e');
    expect(blob.fill.rendered.hex).toMatch(/^#[0-9a-f]{6}$/u);
    expect(blob.fill.rendered.hex).not.toBe(blob.fill.from.hex);
  });

  it('names every substrate gap, with the element it belongs to and the fallback taken', async () => {
    const plan = await compiledPlan(fixtureDesignSpecV2());
    expect(plan.substratePending).toEqual([
      { elementId: null, gap: 'adaptation-artboards', fallback: 'primary-artboard-only' },
      { elementId: null, gap: 'baseline-grid', fallback: 'no-baseline-grid' },
      { elementId: 'accent-blob', gap: 'gradient-fill', fallback: 'solid-gradient-mean' },
      { elementId: 'rule', gap: 'stroke-align', fallback: 'centre-aligned-stroke' },
      { elementId: 'rule', gap: 'stroke-dash', fallback: 'solid-stroke' },
      { elementId: 'badge', gap: 'gradient-fill', fallback: 'solid-gradient-mean' },
      { elementId: 'headline', gap: 'per-run-line-height', fallback: 'first-step-line-height' },
    ]);
  });

  it('binds the plan to both the specification and the values it resolved to', async () => {
    // Two plans that share a spec digest and differ in the resolution digest
    // differ in their palette, their fonts or their references — which is
    // exactly the "same spec, other brand kit" case ADR 0040 refuses to let
    // happen silently.
    const first = await compiledPlan(fixtureDesignSpecV2());
    const second = await compiledPlan(fixtureDesignSpecV2());
    expect(first.specDigest).toBe(second.specDigest);
    expect(first.resolutionDigest).toBe(second.resolutionDigest);

    const other = await compileDesignCandidateV2({
      spec: fixtureDesignSpecV2(),
      brief: FIXTURE_BRIEF_V2,
      context: context({ kit: { colors: ['#00ff00'], fontFamilies: ['"Other Sans", sans-serif'] } }),
      hasDocumentSource: true,
    });
    if (other.code !== 'compiled') throw new Error(other.code);
    expect(other.plan.specDigest).toBe(first.specDigest);
    expect(other.plan.resolutionDigest).not.toBe(first.resolutionDigest);
  });

  it('is stable across canvases, because the geometry is permille', async () => {
    const small = await compiledPlan(fixtureDesignSpecV2(128, 160));
    const large = await compiledPlan(fixtureDesignSpecV2(640, 800));
    expect(large.elements.map((element) => element.id)).toEqual(small.elements.map((element) => element.id));
    expect(large.plannedBytes).toBeGreaterThan(small.plannedBytes);
    const largeHeadline = large.elements.find((element) => element.id === 'headline')!;
    if (largeHeadline.kind !== 'text') throw new Error('headline is not text');
    expect(largeHeadline.fontSizePx).toBe(77);
  });
});

describe('Design Spec V2 compile, one element kind at a time', () => {
  const only = (id: string) => withSpec((spec) => {
    const keep = new Set([id, 'look']);
    spec.elements = (spec.elements as Element[]).filter((element) => keep.has(element.id as string));
    (spec.rationale as Record<string, unknown>).hierarchy = id === 'headline' ? ['headline'] : [];
  });

  it.each([
    ['hero-photo', 'image'],
    ['inset-shot', 'image'],
    ['panel', 'shape'],
    ['accent-blob', 'shape'],
    ['rule', 'shape'],
    ['badge', 'shape'],
    ['headline', 'text'],
    ['body-copy', 'text'],
    ['caption', 'text'],
  ])('compiles %s in isolation as a %s', async (id, kind) => {
    const plan = await compiledPlan(only(id));
    expect(plan.elements.map((element) => element.id)).toEqual([id, 'look']);
    expect(plan.elements[0]!.kind).toBe(kind);
  });

  it('compiles a treatment on its own and gives it the authored opacity', async () => {
    const plan = await compiledPlan(withSpec((spec) => {
      spec.elements = (spec.elements as Element[]).filter((element) => element.id === 'panel' || element.id === 'look');
      (spec.rationale as Record<string, unknown>).hierarchy = [];
    }));
    expect(plan.elements[1]).toEqual({ kind: 'treatment', id: 'look', look: 'editorial-contrast', opacity: 0.8 });
  });
});

describe('Design Spec V2 compile refusals', () => {
  it('refuses a value that does not resolve against THIS context, rather than defaulting it', async () => {
    // The single most important behaviour in the lane. A brand slot with no kit
    // is not grey; a reference rank with no reference is not black.
    await expect(compile(fixtureDesignSpecV2(), { context: context({ kit: null }) }))
      .resolves.toMatchObject({ code: 'unresolvable-color' });
    await expect(compile(fixtureDesignSpecV2(), { context: context({ kit: { colors: ['#ff6b35'], fontFamilies: [] } }) }))
      .resolves.toMatchObject({ code: 'unresolvable-font' });
    await expect(compile(fixtureDesignSpecV2(), { context: context({ referenceFacts: [] }) }))
      .resolves.toMatchObject({ code: 'unresolvable-color' });
  });

  it('refuses copy the brief does not carry instead of shortening the composition', async () => {
    const short: DesignCopySourceV2 = { objective: 'Open the archive', hierarchy: ['Twenty years of work'], requiredCopy: ['Only one line'] };
    await expect(compile(fixtureDesignSpecV2(), { brief: short }))
      .resolves.toMatchObject({ code: 'unresolvable-copy', elementId: 'caption' });
  });

  it('refuses an image whose pixels are not here, and names which one', async () => {
    await expect(compile(fixtureDesignSpecV2(), { hasDocumentSource: false }))
      .resolves.toMatchObject({ code: 'missing-document-image', elementId: 'hero-photo' });
    await expect(compile(fixtureDesignSpecV2(), { context: context({ referencePixels: [] }) }))
      .resolves.toMatchObject({ code: 'missing-reference-image', elementId: 'inset-shot' });
  });

  it('refuses a specification, a brief or a canvas it cannot serve', async () => {
    await expect(compile({})).resolves.toMatchObject({ code: 'invalid-spec', elementId: null });
    await expect(compile(null)).resolves.toMatchObject({ code: 'invalid-spec' });
    await expect(compile(fixtureDesignSpecV2(), { brief: null })).resolves.toMatchObject({ code: 'invalid-brief' });
    await expect(compile(fixtureDesignSpecV2(4_096, 4_096))).resolves.toMatchObject({ code: 'canvas-over-limit' });
  });

  it('refuses an artboard that disagrees with the canvas rather than picking one', async () => {
    const spec = withSpec((value) => {
      (value.canvas as { artboards: Element[] }).artboards[0]!.width = 200;
    });
    await expect(compile(spec)).resolves.toMatchObject({ code: 'unsupported-artboard', elementId: 'poster' });
  });

  it('refuses a grid the document would silently renormalize', async () => {
    // `normalizeLayoutFrames` clamps a gutter to what the columns leave. A grid
    // quietly renormalized on the way in is a grid the designer never drew.
    const wide = withSpec((spec) => { spec.grid = { columns: 12, gutterPm: 2_000, marginPm: 3_000, baselinePm: null }; });
    await expect(compile(wide)).resolves.toMatchObject({ code: 'unsupported-grid' });
    const oneColumn = withSpec((spec) => { spec.grid = { columns: 1, gutterPm: 500, marginPm: 600, baselinePm: null }; });
    await expect(compile(oneColumn)).resolves.toMatchObject({ code: 'unsupported-grid' });
    const fine = withSpec((spec) => { spec.grid = { columns: 1, gutterPm: 0, marginPm: 600, baselinePm: null }; });
    await expect(compile(fine)).resolves.toMatchObject({ code: 'compiled' });
  });

  it('refuses a type step this canvas rounds away and a weight that leaves the ladder', async () => {
    const tiny = withSpec((spec) => {
      (spec.typeScale as { steps: Element[] }).steps[4]!.sizePm = 10;
    });
    await expect(compile(tiny)).resolves.toMatchObject({ code: 'unsupported-type-size' });
    const heavy = withSpec((spec) => {
      (elementById(spec, 'headline').runs as Element[])[0]!.weightDelta = 300;
    });
    await expect(compile(heavy)).resolves.toMatchObject({ code: 'unsupported-type-weight', elementId: 'headline' });
  });

  it('refuses max-lines on point text, which has no box to shorten', async () => {
    const spec = withSpec((value) => { elementById(value, 'caption').maxLines = 2; });
    await expect(compile(spec)).resolves.toMatchObject({ code: 'unsupported-max-lines', elementId: 'caption' });
  });

  it('refuses an element that would paint nothing, whichever way it got there', async () => {
    const transparent = withSpec((spec) => { elementById(spec, 'panel').opacityBp = 0; });
    await expect(compile(transparent)).resolves.toMatchObject({ code: 'invisible-element', elementId: 'panel' });

    const emptyFill = withSpec((spec) => {
      elementById(spec, 'panel').fill = { kind: 'solid', token: 'surface', alphaBp: 0 };
    });
    await expect(compile(emptyFill)).resolves.toMatchObject({ code: 'invisible-element', elementId: 'panel' });

    // A line has no interior, so a line without a stroke is invisible by
    // construction rather than by an unlucky alpha.
    const strokelessLine = withSpec((spec) => { elementById(spec, 'rule').stroke = null; });
    await expect(compile(strokelessLine)).resolves.toMatchObject({ code: 'invisible-element', elementId: 'rule' });

    // A stroke that rounds to zero pixels at this canvas is the same fact.
    const hairline = withSpec((spec) => {
      elementById(spec, 'rule').fill = { kind: 'solid', token: 'ink', alphaBp: 0 };
      (elementById(spec, 'rule').stroke as Element).widthPm = 10;
    });
    await expect(compile(hairline)).resolves.toMatchObject({ code: 'invisible-element', elementId: 'rule' });

    const ghostGround = withSpec((spec) => {
      (spec.palette as { tokens: Element[] }).tokens[3]!.alphaBp = 0;
    });
    await expect(compile(ghostGround)).resolves.toMatchObject({ code: 'invisible-element', elementId: null });
  });

  it('refuses a valid specification larger than the canonical-JSON node budget, as its own code', async () => {
    // DT0 bounds a specification at 1024 canonical nodes, and a text-heavy V2
    // spec the parser happily admits can exceed it — sixteen elements of eight
    // runs is about 1180. A caller told "over the digest budget" can shorten the
    // spec; one told "invalid" cannot, so this gets a code of its own rather
    // than being thrown out of the compile or folded into `invalid-spec`.
    const textElement = (index: number, runs: number) => ({
      id: `t-${index}`, kind: 'text', role: 'body',
      frame: { x: 0, y: index * 600, width: 10_000, height: 590 },
      align: 'left', valign: 'top', wrap: 'box', maxLines: null, opacityBp: 10_000,
      runs: Array.from({ length: runs }, () => ({
        textSource: 'brief-objective', authoredText: null, step: 'body', token: 'ink', weightDelta: 0, italic: false,
      })),
    });
    const bulk = (count: number, runs: number) => withSpec((spec) => {
      spec.canvas = { width: 128, height: 160, artboards: [] };
      spec.grid = null;
      spec.background = { kind: 'none' };
      spec.palette = { tokens: [{ id: 'ink', from: { source: 'system', id: 'system-near-black' }, alphaBp: 10_000 }] };
      spec.typeScale = {
        steps: [{ id: 'body', sizePm: 360, lineHeightBp: 14_000, trackingBp: 0, weight: 400, font: { source: 'catalog', id: 'inter' } }],
      };
      spec.elements = Array.from({ length: count }, (_, index) => textElement(index, runs));
      spec.rationale = { direction: 'Bulk copy', hierarchy: [], risks: [] };
    });
    await expect(compile(bulk(4, 8))).resolves.toMatchObject({ code: 'compiled' });
    await expect(compile(bulk(16, 8))).resolves.toMatchObject({ code: 'spec-digest-over-budget', elementId: null });
  });

  it('refuses a composition the preparer could not allocate, before a byte is spent', async () => {
    // Seven full-canvas layers at the 2048 ceiling is 117 MB against a 96 MB
    // preparation budget. Catching it here is the whole reason the compiler
    // carries the budget at all: the caller hears "not supported", not "the
    // render failed".
    const spec = withSpec((value) => {
      const panel = elementById(value, 'panel');
      value.elements = [
        ...[0, 1, 2, 3, 4, 5].map((index) => ({
          ...JSON.parse(JSON.stringify(panel)) as Element,
          id: `fill-${index}`,
          frame: { x: 0, y: 0, width: 10_000, height: 10_000 },
        })),
        { id: 'look', kind: 'treatment', look: 'editorial-contrast', opacityBp: 8_000 },
      ];
      (value.rationale as Record<string, unknown>).hierarchy = [];
    }, 2_048, 2_048);
    await expect(compile(spec)).resolves.toMatchObject({ code: 'over-byte-budget' });
  });
});
