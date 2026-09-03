import { describe, expect, it } from 'vitest';
import { DESIGN_PIXEL_EVALUATORS_V1 } from './designPixelEvaluators';
import type {
  BrandKitFactsV1, DesignEvaluatorIdV1, DesignFindingV1, DesignRenderSampleV1,
} from './evaluatorPort';
import type { DesignCandidateSpecV2 } from '@/lib/automation/studio/grammar/designSpecV2';
import {
  buildDesignSpecV2, createRenderFixtureV1, frame, imageElement, textElement, textRun,
} from './__fixtures__/designEvaluatorFixtures';

const HEADLINE_FRAME = frame(1_000, 1_000, 8_000, 2_000);

function evaluate(
  id: DesignEvaluatorIdV1,
  spec: DesignCandidateSpecV2,
  render: DesignRenderSampleV1,
  kit: BrandKitFactsV1 | null = null,
): readonly DesignFindingV1[] {
  const registration = DESIGN_PIXEL_EVALUATORS_V1.find((entry) => entry.id === id);
  if (!registration) throw new Error(`Evaluator ${id} is not registered.`);
  return registration.evaluate({ spec, render, kit });
}

function metric(findings: readonly DesignFindingV1[], name: string, elementId: string | null = null) {
  return findings.find((finding) => finding.metric === name && finding.elementId === elementId);
}

/**
 * A body-sized headline (`sizePm` 200 on a 1000px canvas is 20px, below WCAG's
 * 24px large-text threshold) so the strict 4.5:1 body target applies.
 */
const bodySpec = () => buildDesignSpecV2({
  elements: [textElement('headline', HEADLINE_FRAME, { runs: [textRun({ step: 'body' })] })],
});

/** The same frame at `sizePm` 1200 — 120px — which is large-scale text at 3:1. */
const displaySpec = () => buildDesignSpecV2();

/** Paint `inkRows` rows of ink inside the headline frame over a solid ground. */
function paintedRender(groundHex: string, inkHex: string, inkRows = 10): DesignRenderSampleV1 {
  const fixture = createRenderFixtureV1(200, 200, groundHex);
  fixture.paintFrameRows(HEADLINE_FRAME, inkHex, inkRows);
  return fixture.sample();
}

describe('contrast', () => {
  it('reports the hand-computed 4.54:1 and Lc 71.57 for #767676 on white', () => {
    // Y(#767676) = ((0x76/255 + 0.055) / 1.055)^2.4 = 0.181164
    // WCAG  = 1.05 / (0.181164 + 0.05)                      = 4.542237 -> 454
    // APCA  = ((1^0.56 - 0.157334^0.57) * 1.14 - 0.027) * 100 = 71.5728 -> 7157
    const findings = evaluate('contrast', bodySpec(), paintedRender('#ffffff', '#767676'));
    expect(metric(findings, 'wcag-contrast-ratio', 'headline')).toMatchObject({
      observedBp: 454, targetLoBp: 450, severity: 'pass', unit: 'contrast-ratio-bp',
    });
    expect(metric(findings, 'apca-lightness-contrast', 'headline')).toMatchObject({
      observedBp: 7_157, targetLoBp: 6_000, severity: 'pass', unit: 'apca-lc-bp',
    });
  });

  it('measures the rendered ground, not the declared token', () => {
    // The specification says ink (#1c1d21) on surface (#ffffff) — nominally 17:1.
    // The render says the type is sitting on a light grey. The render wins,
    // which is the entire reason this evaluator samples pixels.
    const findings = evaluate('contrast', bodySpec(), paintedRender('#bbbbbb', '#ffffff'));
    // Y(#bbbbbb) = 0.496933; 1.05 / 0.546933 = 1.919799 -> 192
    expect(metric(findings, 'wcag-contrast-ratio', 'headline')).toMatchObject({
      observedBp: 192, severity: 'blocker',
    });
  });

  it('holds large-scale text to 3:1 and body text to 4.5:1', () => {
    const render = paintedRender('#ffffff', '#8e8e8e');
    const body = metric(evaluate('contrast', bodySpec(), render), 'wcag-contrast-ratio', 'headline');
    const display = metric(evaluate('contrast', displaySpec(), render), 'wcag-contrast-ratio', 'headline');
    expect(body?.observedBp).toBe(display?.observedBp);
    expect(body).toMatchObject({ targetLoBp: 450, severity: 'concern' });
    expect(display).toMatchObject({ targetLoBp: 300, severity: 'pass' });
  });

  it('never lets an APCA shortfall exceed advisory, because APCA is a draft', () => {
    const findings = evaluate('contrast', bodySpec(), paintedRender('#ffffff', '#bbbbbb'));
    expect(metric(findings, 'apca-lightness-contrast', 'headline')?.severity).toBe('advisory');
  });

  /**
   * The composition-wide finding must describe ONE element.
   *
   * It previously paired the minimum observed ratio with the strictest target
   * across all elements, which lets the two numbers come from different pieces
   * of text: a large headline at 454 reported against a body element's 450
   * threshold. Here that happened to read as a pass; with a large element at
   * 320 it reads as `pass` next to a window showing a 130bp shortfall — a
   * finding that contradicts its own verdict. Both numbers now come from the
   * element with the smallest margin against the target IT was held to, and the
   * finding is grounded on that element's id.
   */
  it('reports one element whole on the composition-wide minimum', () => {
    const subFrame = frame(1_000, 5_000, 8_000, 2_000);
    const spec = buildDesignSpecV2({
      elements: [
        textElement('headline', HEADLINE_FRAME),
        textElement('sub', subFrame, { runs: [textRun({ step: 'body' })] }),
      ],
      rationale: { direction: 'Display over body', hierarchy: ['headline', 'sub'], risks: [] },
    });
    const fixture = createRenderFixtureV1(200, 200, '#ffffff');
    // Large display type, grey on white: 4.54:1 against ITS target of 3:1.
    fixture.paintFrameRows(HEADLINE_FRAME, '#767676', 10);
    // Body copy, black on white: 21:1 against its target of 4.5:1.
    fixture.paintFrameRows(subFrame, '#000000', 10);
    const findings = evaluate('contrast', spec, fixture.sample());

    const composite = metric(findings, 'min-text-contrast', 'headline');
    // The headline has the smaller margin (154bp vs 1650bp), so it is the
    // subject — reported against 300, the threshold large type actually has.
    expect(composite).toMatchObject({ observedBp: 454, targetLoBp: 300, severity: 'pass' });
    // The invariant the old shape could break: a `pass` never shows a shortfall.
    expect(composite!.observedBp).toBeGreaterThanOrEqual(composite!.targetLoBp!);
    // And it matches the per-element finding for that same element exactly.
    expect(metric(findings, 'wcag-contrast-ratio', 'headline')).toMatchObject({
      observedBp: composite!.observedBp, targetLoBp: composite!.targetLoBp,
    });
  });

  it('makes the worst element the subject even when another is held to more', () => {
    const subFrame = frame(1_000, 5_000, 8_000, 2_000);
    const spec = buildDesignSpecV2({
      elements: [
        textElement('headline', HEADLINE_FRAME),
        textElement('sub', subFrame, { runs: [textRun({ step: 'body' })] }),
      ],
      rationale: { direction: 'Display over body', hierarchy: ['headline', 'sub'], risks: [] },
    });
    const fixture = createRenderFixtureV1(200, 200, '#ffffff');
    // Large type that only just clears its own 3:1 bar.
    fixture.paintFrameRows(HEADLINE_FRAME, '#949494', 10);
    fixture.paintFrameRows(subFrame, '#000000', 10);
    const findings = evaluate('contrast', spec, fixture.sample());
    const composite = findings.find((finding) => finding.metric === 'min-text-contrast');
    expect(composite?.elementId).toBe('headline');
    expect(composite!.observedBp).toBeGreaterThanOrEqual(composite!.targetLoBp!);
  });

  it('measures nothing for a frame it cannot separate into ink and ground', () => {
    const flat = createRenderFixtureV1(200, 200, '#ffffff');
    expect(evaluate('contrast', bodySpec(), flat.sample())).toHaveLength(0);
  });
});

describe('colour-vision', () => {
  it('passes an achromatic pair, which every deficiency preserves', () => {
    const findings = evaluate('colour-vision', bodySpec(), paintedRender('#ffffff', '#767676'));
    expect(metric(findings, 'colour-vision-delta', 'headline')).toMatchObject({
      severity: 'pass', unit: 'delta-e-bp',
    });
  });

  it('reports the separation a dichromat loses on a red/green pair', () => {
    const findings = evaluate('colour-vision', bodySpec(), paintedRender('#1fa01f', '#d21f1f'));
    const finding = metric(findings, 'colour-vision-delta', 'headline');
    // Red on green is the textbook failure: normal vision separates the two
    // easily, and the simulated worst case does not.
    expect(finding?.severity).not.toBe('pass');
    expect(finding!.observedBp).toBeLessThan(1_000);
  });
});

describe('small-size-legibility', () => {
  it('passes wide bands that survive both thumbnail scales', () => {
    const fixture = createRenderFixtureV1(200, 200, '#ffffff');
    fixture.paintFrameBands(HEADLINE_FRAME, '#000000', '#ffffff', 40);
    const finding = metric(
      evaluate('small-size-legibility', bodySpec(), fixture.sample()),
      'small-size-stroke-survival', 'headline',
    );
    // 40px bands are still 5px wide after the 8x reduction: nothing is lost.
    expect(finding).toMatchObject({ observedBp: 10_000, severity: 'pass', unit: 'bp-fraction' });
  });

  it('reports a measured zero when one-pixel strokes dissolve, rather than staying silent', () => {
    const fixture = createRenderFixtureV1(200, 200, '#ffffff');
    fixture.paintFrameBands(HEADLINE_FRAME, '#000000', '#ffffff', 1);
    const finding = metric(
      evaluate('small-size-legibility', bodySpec(), fixture.sample()),
      'small-size-stroke-survival', 'headline',
    );
    // A 4x box average of alternating single pixels is a flat grey: the type is
    // gone. Silence here would exonerate the worst case this evaluator exists for.
    expect(finding).toMatchObject({ observedBp: 0, severity: 'concern' });
  });

  it('measures nothing when the frame carries no contrast to lose', () => {
    const flat = createRenderFixtureV1(200, 200, '#ffffff');
    expect(evaluate('small-size-legibility', bodySpec(), flat.sample())).toHaveLength(0);
  });
});

describe('image-subject-conflict', () => {
  const overImage = () => buildDesignSpecV2({
    elements: [
      imageElement('photo', frame(0, 0, 10_000, 5_000)),
      textElement('headline', HEADLINE_FRAME),
    ],
    rationale: { direction: 'Type over the photograph', hierarchy: ['headline'], risks: [] },
  });

  it('stays silent when the specification has no imagery to conflict with', () => {
    expect(evaluate('image-subject-conflict', bodySpec(), paintedRender('#ffffff', '#000000')))
      .toHaveLength(0);
  });

  it('reports full overlap as a concern over a busy image', () => {
    const fixture = createRenderFixtureV1(200, 200, '#ffffff');
    fixture.paintFrameBands(frame(0, 0, 10_000, 5_000), '#000000', '#ffffff', 16);
    const finding = metric(
      evaluate('image-subject-conflict', overImage(), fixture.sample()),
      'text-over-subject-area', 'headline',
    );
    expect(finding).toMatchObject({ observedBp: 10_000, severity: 'concern', unit: 'bp-fraction' });
  });

  it('reports full overlap as only advisory over a calm image', () => {
    const fixture = createRenderFixtureV1(200, 200, '#ffffff');
    fixture.paintFrame(frame(0, 0, 10_000, 5_000), '#7f7f7f');
    const finding = metric(
      evaluate('image-subject-conflict', overImage(), fixture.sample()),
      'text-over-subject-area', 'headline',
    );
    expect(finding).toMatchObject({ observedBp: 10_000, severity: 'advisory' });
  });

  it('passes text that clears the image entirely', () => {
    const spec = buildDesignSpecV2({
      elements: [
        imageElement('photo', frame(0, 0, 10_000, 4_000)),
        textElement('headline', frame(1_000, 6_000, 8_000, 2_000)),
      ],
      rationale: { direction: 'Type below the photograph', hierarchy: ['headline'], risks: [] },
    });
    const fixture = createRenderFixtureV1(200, 200, '#ffffff');
    fixture.paintFrameBands(frame(0, 0, 10_000, 4_000), '#000000', '#ffffff', 16);
    const finding = metric(
      evaluate('image-subject-conflict', spec, fixture.sample()),
      'text-over-subject-area', 'headline',
    );
    expect(finding).toMatchObject({ observedBp: 0, severity: 'pass' });
  });

  /**
   * The sliver case, and the reason this evaluator measures exact geometry
   * rather than coverage cells.
   *
   * The text frame overlaps the photograph by 10 permille — a tenth of one
   * cell of the 1%-resolution coverage grid. The grid saw nothing, the finding
   * rounded to zero, and zero was reported as `pass`: text sitting on an image
   * graded as "no conflict" because the instrument could not resolve it. A
   * `pass` must mean "we looked and it is clear", never "we could not see it".
   */
  it('does not report a sub-cell overlap as no overlap', () => {
    const spec = buildDesignSpecV2({
      elements: [
        imageElement('photo', frame(0, 0, 10_000, 4_000)),
        // Starts 10 permille above the photograph's bottom edge: real overlap,
        // far below what a 100x100 coverage grid can resolve.
        textElement('headline', frame(1_000, 3_990, 8_000, 2_000)),
      ],
      rationale: { direction: 'Type kissing the photograph', hierarchy: ['headline'], risks: [] },
    });
    const fixture = createRenderFixtureV1(200, 200, '#ffffff');
    fixture.paintFrameBands(frame(0, 0, 10_000, 4_000), '#000000', '#ffffff', 16);
    const finding = metric(
      evaluate('image-subject-conflict', spec, fixture.sample()),
      'text-over-subject-area', 'headline',
    );
    // The quantity may honestly round to a very small number; the VERDICT may
    // not say the text is clear of the image, because it is not.
    expect(finding?.severity).not.toBe('pass');
    expect(finding?.observedBp).toBeLessThan(100);
  });
});

describe('pixel evaluator discipline', () => {
  it('refuses an inconsistent render sample', () => {
    const broken = { width: 4, height: 4, rgba: new Uint8ClampedArray(8) } as DesignRenderSampleV1;
    for (const registration of DESIGN_PIXEL_EVALUATORS_V1) {
      expect(() => registration.evaluate({ spec: bodySpec(), render: broken, kit: null }))
        .toThrow(TypeError);
    }
  });

  it('never writes to the caller buffer', () => {
    const render = paintedRender('#ffffff', '#767676');
    const before = Uint8ClampedArray.from(render.rgba);
    for (const registration of DESIGN_PIXEL_EVALUATORS_V1) {
      registration.evaluate({ spec: bodySpec(), render, kit: null });
    }
    expect(Array.from(render.rgba)).toEqual(Array.from(before));
  });

  it('emits integers inside the port bounds under its declared metric', () => {
    const render = paintedRender('#ffffff', '#767676');
    for (const registration of DESIGN_PIXEL_EVALUATORS_V1) {
      for (const finding of registration.evaluate({ spec: bodySpec(), render, kit: null })) {
        expect(Number.isSafeInteger(finding.observedBp)).toBe(true);
        expect(Math.abs(finding.observedBp)).toBeLessThanOrEqual(1_000_000);
        expect(finding.evaluator).toBe(registration.id);
        expect(registration.metrics).toContain(finding.metric);
      }
    }
  });
});
