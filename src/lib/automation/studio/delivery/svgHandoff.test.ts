import { describe, expect, it } from 'vitest';
import { compileDesignCandidateV2, type DesignMaterializationPlanV2 } from '@/lib/automation/studio/candidates/v2/compilerV2';
import { writeDeliverySvgV1, vectorPathToSvgPathDataV1 } from './svgHandoff';
import { FIXTURE_BRIEF_V2, deliveryContextV2, fixtureDesignSpecV2 } from './__fixtures__/deliveryFixtures';

const IMAGE_HREF = 'data:image/png;base64,AAAA';

async function planFixture(width = 400, height = 500): Promise<DesignMaterializationPlanV2> {
  const result = await compileDesignCandidateV2({
    spec: fixtureDesignSpecV2(width, height),
    brief: FIXTURE_BRIEF_V2,
    context: deliveryContextV2(),
    hasDocumentSource: true,
  });
  if (result.code !== 'compiled') throw new Error(`expected a compile, got ${result.code}`);
  return result.plan;
}

function written(result: ReturnType<typeof writeDeliverySvgV1>) {
  if (result.code !== 'written') throw new Error(`expected an SVG, got ${result.code}`);
  return result;
}

describe('SVG deliverable handoff', () => {
  it('writes one self-contained document at the deliverable size', async () => {
    const plan = await planFixture();
    const result = written(writeDeliverySvgV1(plan, () => IMAGE_HREF));
    expect(result.svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(result.svg).toContain('width="400" height="500" viewBox="0 0 400 500"');
    expect(result.svg.endsWith('</svg>')).toBe(true);
    // Self-contained: no stylesheet link, no script, no remote reference.
    expect(result.svg).not.toContain('<script');
    expect(result.svg).not.toContain('http://www.w3.org/1999/xlink');
    expect(result.svg).not.toMatch(/href="https?:/u);
  });

  it('reports the four text divergences the raster path applies and this writer does not', async () => {
    const plan = await planFixture();
    const result = written(writeDeliverySvgV1(plan, () => IMAGE_HREF));
    const forElement = (id: string) => result.divergences
      .filter((divergence) => divergence.elementId === id)
      .map((divergence) => divergence.id)
      .sort();
    // The fixture's headline has a box, a 3-line limit and top alignment.
    expect(forElement('headline')).toEqual(['text-max-lines-not-clipped', 'text-not-wrapped']);
    // body-copy is valign middle and autofit: both are things the SVG does not do.
    expect(forElement('body-copy')).toEqual(
      ['text-autofit-not-applied', 'text-not-wrapped', 'text-valign-top-anchored'],
    );
    // caption is valign bottom and wrap clip — clipping needs no wrap report.
    expect(forElement('caption')).toEqual(['text-valign-top-anchored']);
    // These are derived from the plan, not from a list typed here.
    const planned = plan.elements.filter((element) => element.kind === 'text');
    expect(planned.some((element) => element.valign !== 'top')).toBe(true);
    expect(planned.some((element) => element.maxLines !== null)).toBe(true);
  });

  it('places each element at its planned frame origin on the planned ground', async () => {
    const plan = await planFixture();
    const result = written(writeDeliverySvgV1(plan, () => IMAGE_HREF));
    if (plan.background.kind !== 'color') throw new Error('expected a colour ground');
    // A transparent ground and every element stacked at the origin would satisfy
    // an ids-and-z-order test; it would not be the poster.
    expect(result.svg).toContain(
      `<rect x="0" y="0" width="400" height="500" fill="${plan.background.color.hex}"`,
    );
    for (const element of plan.elements) {
      if (!('frame' in element)) continue;
      if (element.frame.x === 0 && element.frame.y === 0) continue;
      expect(result.svg).toContain(
        `<g id="${element.id}" transform="translate(${element.frame.x.toString()} ${element.frame.y.toString()})"`,
      );
    }
    // At least one element is genuinely offset, or the loop above proves nothing.
    expect(plan.elements.some((element) => 'frame' in element && (element.frame.x !== 0 || element.frame.y !== 0)))
      .toBe(true);
  });

  it('sets the first baseline one line box down, derived from the plan', async () => {
    const plan = await planFixture();
    const result = written(writeDeliverySvgV1(plan, () => IMAGE_HREF));
    const headline = plan.elements.find((element) => element.id === 'headline');
    if (!headline || headline.kind !== 'text') throw new Error('expected the headline');
    // Rounded the way the writer rounds every coordinate, not to a typed literal.
    const baseline = Math.round(headline.fontSizePx * headline.lineHeight * 10_000) / 10_000;
    expect(baseline).toBeGreaterThan(0);
    expect(result.svg).toContain(`y="${baseline.toString()}"`);
    // A zero baseline would put the first line's feet on the frame top.
    expect(result.svg).not.toContain('<text x="0" y="0"');
  });

  it('carries every framed element as its own group, in z-order', async () => {
    const plan = await planFixture();
    const result = written(writeDeliverySvgV1(plan, () => IMAGE_HREF));
    const ids = [...result.svg.matchAll(/<g id="([a-z0-9-]+)"/gu)].map((match) => match[1]);
    expect(ids).toEqual(['hero-photo', 'panel', 'inset-shot', 'accent-blob', 'rule', 'badge', 'headline', 'body-copy', 'caption']);
  });

  it('writes real text with a tspan per run, not a picture of text', async () => {
    const plan = await planFixture();
    const result = written(writeDeliverySvgV1(plan, () => IMAGE_HREF));
    expect(result.svg).toContain('<text ');
    expect(result.svg).toContain('Open the archive');
    // The headline's three runs each keep their own style.
    const headline = result.svg.slice(result.svg.indexOf('<g id="headline"'));
    const spans = headline.slice(0, headline.indexOf('</text>')).match(/<tspan /gu) ?? [];
    expect(spans).toHaveLength(3);
    expect(headline).toContain('font-style="italic"');
  });

  it('escapes copy rather than letting it close a tag', async () => {
    const spec = fixtureDesignSpecV2(400, 500);
    const result = await compileDesignCandidateV2({
      spec,
      brief: { objective: '<script>alert(1)</script>', hierarchy: ['A & B'], requiredCopy: ['x', 'y'] },
      context: deliveryContextV2(),
      hasDocumentSource: true,
    });
    if (result.code !== 'compiled') throw new Error('expected a compile');
    const svg = written(writeDeliverySvgV1(result.plan, () => IMAGE_HREF)).svg;
    expect(svg).not.toContain('<script>alert');
    expect(svg).toContain('&lt;script&gt;');
    expect(svg).toContain('A &amp; B');
  });

  it('draws the authored gradient AND reports that the raster shows a flat colour', async () => {
    const plan = await planFixture();
    const result = written(writeDeliverySvgV1(plan, () => IMAGE_HREF));
    expect(result.svg).toContain('<linearGradient id="grad-accent-blob"');
    expect(result.svg).toContain('<radialGradient id="grad-badge"');
    const gradientNotes = result.divergences.filter((note) => note.id === 'gradient-drawn-as-vector');
    expect(gradientNotes.map((note) => note.elementId)).toEqual(['accent-blob', 'badge']);
  });

  it('reports the stroke divergences the raster path cannot express', async () => {
    const plan = await planFixture();
    const result = written(writeDeliverySvgV1(plan, () => IMAGE_HREF));
    // The fixture's `rule` carries an inside-aligned dashed stroke.
    expect(result.divergences).toContainEqual({ elementId: 'rule', id: 'stroke-align-centred' });
    expect(result.divergences).toContainEqual({ elementId: 'rule', id: 'stroke-dash-solid' });
    expect(result.svg).toContain('stroke-dasharray=');
  });

  it('reports the treatment as omitted rather than drawing something that is not there', async () => {
    const plan = await planFixture();
    const result = written(writeDeliverySvgV1(plan, () => IMAGE_HREF));
    expect(result.divergences).toContainEqual({ elementId: 'look', id: 'treatment-omitted' });
    expect(result.svg).not.toContain('id="look"');
  });

  it('refuses when an image has no bytes rather than drawing a hole', async () => {
    const plan = await planFixture();
    const result = writeDeliverySvgV1(plan, (id) => (id === 'inset-shot' ? null : IMAGE_HREF));
    expect(result).toMatchObject({ code: 'missing-image', elementId: 'inset-shot' });
  });

  it('takes its geometry from the shipped vector builder, so a polygon has the polygon path', async () => {
    const plan = await planFixture();
    const result = written(writeDeliverySvgV1(plan, () => IMAGE_HREF));
    const badge = result.svg.slice(result.svg.indexOf('<g id="badge"'));
    const path = /<path d="([^"]+)"/u.exec(badge)?.[1] ?? '';
    // A hexagon: one move, six segments, one close.
    expect((path.match(/C /gu) ?? []).length).toBe(6);
    expect(path.startsWith('M ')).toBe(true);
    expect(path.endsWith('Z')).toBe(true);

    // ...and an ellipse is a four-arc bezier, not the same six-sided path.
    const blob = result.svg.slice(result.svg.indexOf('<g id="accent-blob"'));
    const blobPath = /<path d="([^"]+)"/u.exec(blob)?.[1] ?? '';
    expect((blobPath.match(/C /gu) ?? []).length).toBe(4);
  });

  it('is deterministic', async () => {
    const plan = await planFixture();
    const a = written(writeDeliverySvgV1(plan, () => IMAGE_HREF));
    const b = written(writeDeliverySvgV1(plan, () => IMAGE_HREF));
    expect(a.svg).toBe(b.svg);
  });

  it('renders an absent bezier handle as a straight segment', () => {
    const data = vectorPathToSvgPathDataV1({
      subpaths: [{ closed: false, anchors: [{ x: 0, y: 0 }, { x: 10, y: 0 }] }],
    });
    expect(data).toBe('M 0 0 C 0 0 10 0 10 0');
  });

  it('escapes SVG gradient IDs, colors, and blend modes against attribute and script injection', async () => {
    const base = await planFixture();
    const gradientShape = base.elements.find((element) => element.kind === 'shape' && element.fill.kind === 'gradient');
    const solidShape = base.elements.find((element) => element.kind === 'shape' && element.fill.kind === 'solid');
    const textElement = base.elements.find((element) => element.kind === 'text');
    const imageElement = base.elements.find((element) => element.kind === 'image');
    if (!gradientShape || gradientShape.kind !== 'shape' || gradientShape.fill.kind !== 'gradient') {
      throw new Error('expected gradient shape');
    }
    if (!solidShape || solidShape.kind !== 'shape' || solidShape.fill.kind !== 'solid') {
      throw new Error('expected solid shape');
    }
    if (!textElement || textElement.kind !== 'text') {
      throw new Error('expected text element');
    }
    if (!imageElement || imageElement.kind !== 'image') {
      throw new Error('expected image element');
    }

    if (base.background.kind !== 'color') {
      throw new Error('expected color background');
    }

    const hostilePlan: DesignMaterializationPlanV2 = {
      ...base,
      background: {
        ...base.background,
        color: { hex: '#fff"><script>alert(0)</script>', alphaBp: 10_000 },
      },
      elements: [
        {
          ...gradientShape,
          id: 'evil"><script>alert(1)</script>',
          blend: 'multiply"><script>alert(2)</script>' as typeof gradientShape.blend,
          fill: {
            ...gradientShape.fill,
            from: { hex: '#111"><script>alert(3)</script>', alphaBp: 10_000 },
            to: { hex: 'red; background:url(https://evil.example)', alphaBp: 10_000 },
          },
        },
        {
          ...solidShape,
          id: 'solid-ok',
          blend: 'multiply',
          fill: { kind: 'solid', color: { hex: '#222" onclick="alert(4)', alphaBp: 10_000 } },
          stroke: solidShape.stroke
            ? { ...solidShape.stroke, color: { hex: '#333"><svg/onload=alert(5)>', alphaBp: 10_000 } }
            : null,
        },
        {
          ...textElement,
          runs: textElement.runs.map((run, index) => (
            index === 0 ? { ...run, color: '#444"><script>alert(6)</script>' } : run
          )),
        },
        {
          ...imageElement,
          id: 'img"><script>alert(7)</script>',
          radiusPx: 12,
        },
      ],
    };

    const svg = written(writeDeliverySvgV1(hostilePlan, () => IMAGE_HREF)).svg;
    expect(svg).not.toContain('<script>');
    expect(svg).not.toContain('onclick=');
    expect(svg).not.toContain('onload=');
    expect(svg).not.toContain('background:url');
    // Gradient id and fill="url(#...)" must use the exact same escaped safe token.
    const gradId = /<(?:linear|radial)Gradient id="([^"]+)"/.exec(svg)?.[1];
    expect(gradId).toBeDefined();
    expect(gradId).toMatch(/^grad-[A-Za-z0-9_.-]+$/);
    expect(svg).toContain(`fill="url(#${gradId})"`);
    // Image clipPath id and clip-path="url(#...)" must use the exact same escaped safe token.
    const clipId = /<clipPath id="([^"]+)"/.exec(svg)?.[1];
    expect(clipId).toBeDefined();
    expect(clipId).toMatch(/^clip-[A-Za-z0-9_.-]+$/);
    expect(svg).toContain(`clip-path="url(#${clipId})"`);
    // Legitimate blend mode is preserved while hostile blend mode is dropped.
    expect(svg).toContain('<g id="solid-ok"');
    expect(svg).toContain('style="mix-blend-mode:multiply"');
    expect(svg).not.toContain('mix-blend-mode:multiply&quot;');
  });
});
