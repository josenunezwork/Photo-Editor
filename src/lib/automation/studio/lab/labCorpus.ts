/**
 * The offline design-eval corpus (DT8).
 *
 * Thirty-two candidates across eight boards, six deliverable classes, and five
 * awkward cases that are in the corpus **on purpose**: very long copy, a
 * one-colour brand, a reference set that contradicts itself, a brief with no
 * image, and required copy that cannot fit. An eval set made only of the cases a
 * system handles is a set that cannot tell you when the system got worse.
 *
 * ## What a "case" is here, and what it is not
 *
 * A case is a `{ brief, brand kit, reference facts, specification }` tuple. The
 * specification is authored in this file rather than produced by DT2's council,
 * for one stated reason: DT2 is a live lane, and a corpus that imported it would
 * make this gate's verdict depend on another lane's in-flight code and on
 * cassette fixtures that do not exist yet. `labCouncilSeam.ts` is where that
 * plugs in, and the seam is designed so nothing in the scorecard, the baseline
 * or the blind-review export changes when it does.
 *
 * So the scorecard measures the **compiler and the evaluators over a fixed set
 * of designs**, which is exactly the regression surface DT8 was asked to track.
 * It does not measure whether a model proposes good designs. The scorecard
 * header says so.
 *
 * ## Determinism
 *
 * Every digest is `labDigestV1(label)`; every reference raster is a closed-form
 * function of its coordinates. No `Math.random`, no clock, no network, no
 * filesystem. The corpus is a value.
 *
 * Pure: no capability, no I/O, no clock.
 */
import type { BrandKitFactsV1 } from '@/lib/automation/studio/evaluators/evaluatorPort';
import type { DesignCopySourceV2 } from '@/lib/automation/studio/grammar/designResolutionV2';
import type { DesignTextRoleV2 } from '@/lib/automation/studio/grammar/designSpecV2';
import type { ReferenceFactsV1 } from '@/lib/automation/studio/references/referenceFacts';
import type { StudioRgba8PixelsV1 } from '@/lib/automation/studio/coverCrop';
import { labDigestV1 } from './labSeed';

export const DESIGN_LAB_CORPUS_V1 = 'design-lab-corpus-v1' as const;

/**
 * The deliverable classes the corpus spans.
 *
 * `CreativeStudioBriefV1.deliverable` is a free string — the shipped brief has
 * no class vocabulary — so this enum is the lab's, declared here and nowhere
 * else. It exists to answer one question the scorecard has to answer: how many
 * candidates fail the rules of the thing they claim to be?
 */
export type LabDeliverableClassV1 =
  | 'poster'
  | 'social-square'
  | 'social-story'
  | 'web-banner'
  | 'editorial-spread'
  | 'presentation-slide';

/** The awkward cases the corpus carries deliberately. */
export type LabAwkwardnessIdV1 =
  | 'very-long-copy'
  | 'one-colour-brand'
  | 'contradictory-references'
  | 'no-image'
  | 'copy-cannot-fit'
  | 'tiny-body-size'
  | 'unmodelled-brand-font';

export const LAB_AWKWARDNESS_IDS_V1: readonly LabAwkwardnessIdV1[] = Object.freeze([
  'very-long-copy', 'one-colour-brand', 'contradictory-references',
  'no-image', 'copy-cannot-fit', 'tiny-body-size', 'unmodelled-brand-font',
]);

/**
 * What a candidate must satisfy to be a plausible instance of its class.
 *
 * Every rule below is computed from the specification or from measured
 * findings — none is a label somebody typed next to a case. `maxBlockers` is the
 * only measured one; the rest are structural, and they are the rules a designer
 * would apply before looking at a single pixel: a poster with no headline is not
 * a poster, and a banner whose type runs into the trim is not deliverable.
 */
export interface LabDeliverableRuleV1 {
  readonly canvasWidth: number;
  readonly canvasHeight: number;
  /** Roles the class requires. A class instance missing one has failed it. */
  readonly requiredRoles: readonly DesignTextRoleV2[];
  /** Measured blocker findings this class tolerates. */
  readonly maxBlockers: number;
  /** Minimum share of the canvas covered by text frames, in bp of canvas area. */
  readonly minTypeAreaBp: number;
  /**
   * Every TEXT frame must sit inside this permille inset from each edge.
   *
   * Type only, deliberately. A safe area is where the words have to live so a
   * platform's chrome or a trim cut cannot eat them; a full-bleed photograph
   * running off all four edges is not a safe-area violation, it is the point of
   * a full-bleed photograph. Applying this to every element would report a
   * failure for good work and make the metric useless.
   */
  readonly safeAreaPm: number;
}

export const LAB_DELIVERABLE_RULES_V1: Readonly<Record<LabDeliverableClassV1, LabDeliverableRuleV1>> = Object.freeze({
  poster: Object.freeze({
    canvasWidth: 640, canvasHeight: 800,
    requiredRoles: Object.freeze<DesignTextRoleV2[]>(['headline', 'body']),
    maxBlockers: 0, minTypeAreaBp: 600, safeAreaPm: 200,
  }),
  'social-square': Object.freeze({
    canvasWidth: 600, canvasHeight: 600,
    requiredRoles: Object.freeze<DesignTextRoleV2[]>(['headline']),
    maxBlockers: 0, minTypeAreaBp: 500, safeAreaPm: 0,
  }),
  'social-story': Object.freeze({
    canvasWidth: 540, canvasHeight: 960,
    requiredRoles: Object.freeze<DesignTextRoleV2[]>(['headline', 'body']),
    // A story is overlaid by platform chrome top and bottom; the inset is the
    // reason this class exists separately from a square.
    maxBlockers: 0, minTypeAreaBp: 500, safeAreaPm: 400,
  }),
  'web-banner': Object.freeze({
    canvasWidth: 960, canvasHeight: 320,
    requiredRoles: Object.freeze<DesignTextRoleV2[]>(['headline', 'cta']),
    maxBlockers: 0, minTypeAreaBp: 800, safeAreaPm: 0,
  }),
  'editorial-spread': Object.freeze({
    canvasWidth: 1_000, canvasHeight: 700,
    requiredRoles: Object.freeze<DesignTextRoleV2[]>(['headline', 'body', 'caption']),
    maxBlockers: 0, minTypeAreaBp: 900, safeAreaPm: 300,
  }),
  'presentation-slide': Object.freeze({
    canvasWidth: 960, canvasHeight: 540,
    requiredRoles: Object.freeze<DesignTextRoleV2[]>(['headline', 'sub']),
    maxBlockers: 0, minTypeAreaBp: 700, safeAreaPm: 200,
  }),
});

export const LAB_DELIVERABLE_CLASSES_V1: readonly LabDeliverableClassV1[] = Object.freeze(
  Object.keys(LAB_DELIVERABLE_RULES_V1).sort() as LabDeliverableClassV1[],
);

export interface LabCaseV1 {
  /** Stable, printed in the scorecard, and the join key for a baseline. */
  readonly id: string;
  readonly boardId: string;
  readonly deliverable: LabDeliverableClassV1;
  readonly awkwardness: readonly LabAwkwardnessIdV1[];
  /** Raw record: the shipped parser is what decides whether it is a spec. */
  readonly spec: Record<string, unknown>;
}

export interface LabBoardV1 {
  readonly id: string;
  readonly deliverable: LabDeliverableClassV1;
  readonly awkwardness: readonly LabAwkwardnessIdV1[];
  readonly brief: DesignCopySourceV2;
  readonly kit: BrandKitFactsV1 | null;
  readonly referenceFacts: readonly ReferenceFactsV1[];
  readonly referencePixels: readonly (readonly [string, StudioRgba8PixelsV1])[];
  readonly documentSource: StudioRgba8PixelsV1 | null;
  /** Four candidates per board: the size DT1's compare board actually shows. */
  readonly cases: readonly LabCaseV1[];
}

// ---------------------------------------------------------------------------
// Deterministic raster sources
// ---------------------------------------------------------------------------

/**
 * A closed-form raster. `busy` decides whether it carries photographic-looking
 * structure or a calm gradient, which is the difference DT3's
 * `image-subject-conflict` proxy measures — so the corpus needs both, and a
 * single flat source would make that evaluator report the same thing forever.
 */
function labRasterV1(width: number, height: number, seed: number, busy: boolean): StudioRgba8PixelsV1 {
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      if (busy) {
        // Interference of three incommensurable ripples: high edge density and
        // a wide luminance spread, with no randomness anywhere.
        const a = Math.sin((x + seed) * 0.31) * Math.cos((y - seed) * 0.27);
        const b = Math.sin((x * 0.11 + y * 0.17) + seed);
        const c = Math.cos((x * 0.07 - y * 0.05) * 1.7);
        pixels[index] = Math.round(128 + 110 * a);
        pixels[index + 1] = Math.round(128 + 110 * b);
        pixels[index + 2] = Math.round(128 + 110 * c);
      } else {
        const t = (x / Math.max(1, width - 1) + y / Math.max(1, height - 1)) / 2;
        pixels[index] = Math.round(60 + 40 * t + seed % 17);
        pixels[index + 1] = Math.round(70 + 45 * t + seed % 13);
        pixels[index + 2] = Math.round(85 + 50 * t + seed % 11);
      }
      pixels[index + 3] = 255;
    }
  }
  return { width, height, pixels };
}

function labReferenceFactsV1(input: Readonly<{
  readonly digest: string;
  readonly role: ReferenceFactsV1['role'];
  readonly palette: readonly string[];
  readonly contrastClass: ReferenceFactsV1['contrastClass'];
  readonly meanLuminanceBp: number;
  readonly warmthBp: number;
}>): ReferenceFactsV1 {
  return Object.freeze({
    version: 'reference-facts-v1',
    kind: 'reference-facts',
    digest: input.digest,
    role: input.role,
    width: 96,
    height: 64,
    aspectBp: 15_000,
    palette: Object.freeze(input.palette.map((hex, rank) => Object.freeze({
      rank, hex, coverageBp: Math.max(200, 4_000 - rank * 900),
    }))),
    luminance: Object.freeze({
      meanBp: input.meanLuminanceBp,
      p05Bp: Math.max(0, input.meanLuminanceBp - 3_000),
      p50Bp: input.meanLuminanceBp,
      p95Bp: Math.min(10_000, input.meanLuminanceBp + 3_000),
    }),
    contrastClass: input.contrastClass,
    warmthBp: input.warmthBp,
    saturation: Object.freeze({ meanChromaBp: 2_400, p95ChromaBp: 5_200 }),
    saliency: Object.freeze({ x: 2_000, y: 1_500, width: 5_500, height: 6_000 }),
  }) as ReferenceFactsV1;
}

// ---------------------------------------------------------------------------
// Specification construction
// ---------------------------------------------------------------------------

/**
 * The four structural layouts a board's candidates are drawn from.
 *
 * They are four genuinely different compositions, not four palettes of one:
 * `measureDesignDistanceV2` confers distinctness on shape placement, image
 * framing and type zoning, so four recolourings of one grid would collapse into
 * a single direction — and the scorecard would then report a distinctness rate
 * that says the compare board is doing something it is not.
 */
export type LabLayoutIdV1 = 'hero-band' | 'quiet-stack' | 'split-panel' | 'corner-plate';

export const LAB_LAYOUT_IDS_V1: readonly LabLayoutIdV1[] = Object.freeze([
  'hero-band', 'quiet-stack', 'split-panel', 'corner-plate',
]);

type Raw = Record<string, unknown>;

interface LabSpecParamsV1 {
  readonly layout: LabLayoutIdV1;
  readonly deliverable: LabDeliverableClassV1;
  readonly boardId: string;
  readonly caseId: string;
  /** null renders the layout's image slot as a solid shape instead. */
  readonly imageRef: Raw | null;
  readonly headlineAlign: 'left' | 'center' | 'right';
  readonly headlineSource: string;
  readonly bodySource: string;
  readonly captionSource: string | null;
  readonly subSource: string | null;
  readonly ctaSource: string | null;
  readonly accentFrom: Raw;
  readonly inkFrom: Raw;
  readonly surfaceFrom: Raw;
  readonly displayFont: Raw;
  readonly bodyFont: Raw;
  readonly displaySizePm: number;
  readonly bodySizePm: number;
  readonly captionSizePm: number;
  readonly bodyMaxLines: number | null;
  readonly bodyWrap: 'box' | 'autofit' | 'clip';
  readonly bodyFrame: Readonly<{ x: number; y: number; width: number; height: number }> | null;
  readonly look: 'editorial-contrast' | 'warm-asymmetric' | 'quiet-monochrome' | null;
  readonly grid: Raw | null;
  readonly direction: string;
  readonly risks: readonly string[];
}

function textRun(source: string, step: string, token: string, weightDelta = 0, italic = false): Raw {
  return { textSource: source, authoredText: null, step, token, weightDelta, italic };
}

function textElement(input: Readonly<{
  id: string; role: DesignTextRoleV2;
  frame: Readonly<{ x: number; y: number; width: number; height: number }>;
  align: 'left' | 'center' | 'right'; valign: 'top' | 'middle' | 'bottom';
  wrap: 'box' | 'autofit' | 'clip'; maxLines: number | null; runs: readonly Raw[];
}>): Raw {
  return {
    id: input.id, kind: 'text', role: input.role,
    frame: { ...input.frame }, align: input.align, valign: input.valign,
    wrap: input.wrap, maxLines: input.maxLines, runs: input.runs.map((run) => ({ ...run })),
    opacityBp: 10_000,
  };
}

function shapeElement(input: Readonly<{
  id: string; geometry: 'rect' | 'ellipse' | 'line' | 'polygon'; sides?: number;
  frame: Readonly<{ x: number; y: number; width: number; height: number }>;
  radiusPm?: number; fill: Raw; stroke?: Raw | null; opacityBp?: number;
}>): Raw {
  return {
    id: input.id, kind: 'shape', geometry: input.geometry,
    sides: input.geometry === 'polygon' ? (input.sides ?? 6) : null,
    frame: { ...input.frame }, radiusPm: input.radiusPm ?? 0,
    fill: { ...input.fill }, stroke: input.stroke ? { ...input.stroke } : null,
    opacityBp: input.opacityBp ?? 10_000,
    // The lab rasterizer implements only the four sRGB-space blend modes; the
    // corpus therefore authors `normal` and never asks it to guess.
    blend: 'normal',
  };
}

function imageElement(input: Readonly<{
  id: string; ref: Raw;
  frame: Readonly<{ x: number; y: number; width: number; height: number }>;
  fit: 'cover' | 'contain'; focalPm?: Raw | null; radiusPm?: number;
}>): Raw {
  return {
    id: input.id, kind: 'image', ref: { ...input.ref }, frame: { ...input.frame },
    fit: input.fit, focalPm: input.focalPm ? { ...input.focalPm } : null,
    radiusPm: input.radiusPm ?? 0, opacityBp: 10_000, blend: 'normal',
  };
}

/**
 * Geometry per layout, in permille. Every coordinate is a multiple of the
 * grammar's 10-permille quantum, because the parser refuses anything else
 * outright rather than snapping it — which is the behaviour a corpus should be
 * exercising, not working around.
 */
function layoutFrames(layout: LabLayoutIdV1): Readonly<{
  readonly figure: Readonly<{ x: number; y: number; width: number; height: number }>;
  /**
   * Where the colour field goes when the brief has no image.
   *
   * Separate from `figure` for one measured reason: with no image element,
   * `measureDesignDistanceV2`'s image-framing axis is dead by construction, so a
   * no-image board can only earn distinctness on shape placement and type
   * zoning. Reusing a full-bleed `figure` frame as the colour field made every
   * no-image layout's shape union cover the whole canvas, which collapsed those
   * boards into one direction — a real finding about the corpus, fixed in the
   * corpus rather than by loosening the metric.
   */
  readonly noImageFigure: Readonly<{ x: number; y: number; width: number; height: number }>;
  readonly plate: Readonly<{ x: number; y: number; width: number; height: number }>;
  readonly headline: Readonly<{ x: number; y: number; width: number; height: number }>;
  readonly body: Readonly<{ x: number; y: number; width: number; height: number }>;
  readonly foot: Readonly<{ x: number; y: number; width: number; height: number }>;
}> {
  // Column geometry, once: margin 600pm, gutter 200pm, six columns over a
  // 8800pm measure gives a 1300pm column. Starts 600/2100/3600/5100/6600/8100;
  // ends 1900/3400/4900/6400/7900/9400. Every frame below except the deliberate
  // full-bleed ones lands on a pair of those, so `grid-conformance` is measuring
  // a layout that is genuinely on its own grid rather than reporting the same
  // failure for every case forever.
  //
  // Vertical gaps between successive non-overlapping frames are uniform inside a
  // layout, which is what `spacing-rhythm` measures. `corner-plate` deliberately
  // is not: a corpus in which every candidate satisfies every metric cannot tell
  // an improvement from a change.
  if (layout === 'hero-band') {
    return Object.freeze({
      figure: Object.freeze({ x: 0, y: 0, width: 10_000, height: 4_400 }),
      noImageFigure: Object.freeze({ x: 0, y: 0, width: 10_000, height: 4_400 }),
      plate: Object.freeze({ x: 600, y: 4_600, width: 8_800, height: 5_200 }),
      headline: Object.freeze({ x: 600, y: 4_800, width: 8_800, height: 2_400 }),
      body: Object.freeze({ x: 600, y: 7_400, width: 5_800, height: 1_200 }),
      foot: Object.freeze({ x: 600, y: 8_800, width: 8_800, height: 600 }),
    });
  }
  if (layout === 'quiet-stack') {
    return Object.freeze({
      figure: Object.freeze({ x: 2_100, y: 700, width: 5_800, height: 2_400 }),
      noImageFigure: Object.freeze({ x: 2_100, y: 700, width: 5_800, height: 2_400 }),
      plate: Object.freeze({ x: 2_100, y: 3_400, width: 5_800, height: 40 }),
      headline: Object.freeze({ x: 600, y: 3_740, width: 8_800, height: 2_400 }),
      body: Object.freeze({ x: 2_100, y: 6_440, width: 5_800, height: 1_600 }),
      foot: Object.freeze({ x: 600, y: 8_340, width: 8_800, height: 600 }),
    });
  }
  if (layout === 'split-panel') {
    return Object.freeze({
      figure: Object.freeze({ x: 0, y: 0, width: 4_400, height: 10_000 }),
      noImageFigure: Object.freeze({ x: 0, y: 0, width: 4_400, height: 10_000 }),
      plate: Object.freeze({ x: 5_100, y: 0, width: 4_300, height: 10_000 }),
      headline: Object.freeze({ x: 5_100, y: 1_000, width: 4_300, height: 3_000 }),
      body: Object.freeze({ x: 5_100, y: 4_400, width: 4_300, height: 2_800 }),
      foot: Object.freeze({ x: 5_100, y: 8_400, width: 4_300, height: 700 }),
    });
  }
  return Object.freeze({
    figure: Object.freeze({ x: 0, y: 0, width: 10_000, height: 10_000 }),
    noImageFigure: Object.freeze({ x: 600, y: 600, width: 4_300, height: 3_600 }),
    plate: Object.freeze({ x: 5_100, y: 4_800, width: 4_300, height: 5_000 }),
    headline: Object.freeze({ x: 5_100, y: 5_200, width: 4_300, height: 2_400 }),
    body: Object.freeze({ x: 5_100, y: 7_800, width: 4_300, height: 1_000 }),
    foot: Object.freeze({ x: 5_100, y: 8_900, width: 4_300, height: 500 }),
  });
}

/**
 * Build one candidate specification.
 *
 * Deliberately parameterised rather than thirty-two hand-typed literals: the
 * parameters are the axes the corpus varies on purpose (layout, palette source,
 * type family, copy length, fit), and a literal per case would hide which axis a
 * regression moved along behind three hundred lines of near-identical JSON.
 */
function buildLabSpecV1(params: LabSpecParamsV1): Record<string, unknown> {
  const rule = LAB_DELIVERABLE_RULES_V1[params.deliverable];
  const frames = layoutFrames(params.layout);
  const elements: Raw[] = [];
  const hierarchy: string[] = [];

  if (params.imageRef) {
    elements.push(imageElement({
      id: 'figure', ref: params.imageRef, frame: frames.figure,
      fit: params.layout === 'quiet-stack' ? 'contain' : 'cover',
      focalPm: params.layout === 'corner-plate' ? { x: 3_000, y: 3_000 } : null,
      radiusPm: params.layout === 'quiet-stack' ? 400 : 0,
    }));
  } else {
    // A brief with no image is not a brief with a hole in it: the figure slot
    // becomes a field of colour, which is what a designer would actually do.
    elements.push(shapeElement({
      id: 'figure', geometry: params.layout === 'quiet-stack' ? 'ellipse' : 'rect',
      frame: frames.noImageFigure, fill: { kind: 'solid', token: 'secondary', alphaBp: 10_000 },
    }));
  }

  elements.push(shapeElement({
    id: 'plate',
    geometry: params.layout === 'quiet-stack' ? 'line' : 'rect',
    frame: frames.plate,
    fill: { kind: 'solid', token: 'surface', alphaBp: 10_000 },
    stroke: params.layout === 'quiet-stack'
      ? { token: 'ink', alphaBp: 10_000, widthPm: 20, align: 'center', dash: 'solid' }
      : null,
    opacityBp: params.layout === 'corner-plate' ? 9_500 : 10_000,
  }));

  if (params.layout === 'corner-plate') {
    elements.push(shapeElement({
      id: 'mark', geometry: 'polygon', sides: 6,
      frame: { x: 600, y: 600, width: 1_300, height: 1_200 },
      fill: { kind: 'solid', token: 'accent', alphaBp: 10_000 },
    }));
  }
  if (params.layout === 'split-panel') {
    elements.push(shapeElement({
      id: 'mark', geometry: 'rect',
      frame: { x: 5_100, y: 7_600, width: 1_300, height: 400 },
      radiusPm: 1_000,
      fill: { kind: 'solid', token: 'accent', alphaBp: 10_000 },
    }));
  }

  elements.push(textElement({
    id: 'headline', role: 'headline', frame: frames.headline,
    align: params.headlineAlign, valign: 'top', wrap: 'box', maxLines: 2,
    runs: [textRun(params.headlineSource, 'display', 'ink')],
  }));
  hierarchy.push('headline');

  if (params.subSource) {
    elements.push(textElement({
      id: 'subhead', role: 'sub', frame: frames.body,
      align: params.headlineAlign, valign: 'top', wrap: 'box', maxLines: 2,
      runs: [textRun(params.subSource, 'subhead', 'primary')],
    }));
    hierarchy.push('subhead');
  } else {
    elements.push(textElement({
      id: 'body-copy', role: 'body', frame: params.bodyFrame ?? frames.body,
      align: params.headlineAlign, valign: 'top',
      wrap: params.bodyWrap, maxLines: params.bodyMaxLines,
      runs: [textRun(params.bodySource, 'body', 'ink')],
    }));
    hierarchy.push('body-copy');
  }

  if (params.ctaSource) {
    elements.push(textElement({
      id: 'cta', role: 'cta', frame: frames.foot,
      align: params.headlineAlign, valign: 'middle', wrap: 'box', maxLines: 1,
      runs: [textRun(params.ctaSource, 'label', 'primary')],
    }));
    hierarchy.push('cta');
  } else if (params.captionSource) {
    elements.push(textElement({
      id: 'caption', role: 'caption', frame: frames.foot,
      align: params.headlineAlign, valign: 'bottom', wrap: 'box', maxLines: 1,
      runs: [textRun(params.captionSource, 'caption', 'muted')],
    }));
    hierarchy.push('caption');
  }

  if (params.look) elements.push({ id: 'look', kind: 'treatment', look: params.look, opacityBp: 7_000 });

  return {
    version: 'creative-studio-v2',
    kind: 'design-candidate-spec-v2',
    briefDigest: labDigestV1(`brief:${params.boardId}`),
    brandKitDigest: labDigestV1(`kit:${params.boardId}`),
    referenceBoardDigest: labDigestV1(`board:${params.boardId}`),
    source: { sourceDigest: labDigestV1(`source:${params.boardId}`), sourceRevision: 1 },
    directionDigest: labDigestV1(`direction:${params.caseId}`),
    canvas: {
      width: rule.canvasWidth,
      height: rule.canvasHeight,
      artboards: [{ id: 'primary-board', role: 'primary', width: rule.canvasWidth, height: rule.canvasHeight }],
    },
    grid: params.grid ? { ...params.grid } : null,
    palette: {
      tokens: [
        { id: 'primary', from: { ...params.accentFrom }, alphaBp: 10_000 },
        { id: 'secondary', from: { source: 'system', id: 'system-deep-teal' }, alphaBp: 10_000 },
        { id: 'accent', from: { ...params.accentFrom }, alphaBp: 10_000 },
        { id: 'surface', from: { ...params.surfaceFrom }, alphaBp: 10_000 },
        { id: 'ink', from: { ...params.inkFrom }, alphaBp: 10_000 },
        { id: 'muted', from: { source: 'system', id: 'system-dark-grey' }, alphaBp: 10_000 },
      ],
    },
    typeScale: {
      steps: [
        { id: 'display', sizePm: params.displaySizePm, lineHeightBp: 10_800, trackingBp: -150, weight: 700, font: { ...params.displayFont } },
        { id: 'subhead', sizePm: Math.max(10, Math.round(params.displaySizePm * 0.5 / 10) * 10), lineHeightBp: 12_000, trackingBp: 0, weight: 600, font: { ...params.bodyFont } },
        { id: 'body', sizePm: params.bodySizePm, lineHeightBp: 14_000, trackingBp: 0, weight: 400, font: { ...params.bodyFont } },
        { id: 'caption', sizePm: params.captionSizePm, lineHeightBp: 13_000, trackingBp: 100, weight: 400, font: { ...params.bodyFont } },
        { id: 'label', sizePm: Math.max(10, Math.round(params.bodySizePm * 0.9 / 10) * 10), lineHeightBp: 12_000, trackingBp: 400, weight: 600, font: { ...params.bodyFont } },
      ],
    },
    background: { kind: 'color', token: 'surface' },
    elements,
    rationale: {
      direction: params.direction,
      hierarchy,
      risks: [...params.risks],
    },
  };
}

// ---------------------------------------------------------------------------
// The boards
// ---------------------------------------------------------------------------

const CALM_REFERENCE = labDigestV1('reference:calm-coast');
const BUSY_REFERENCE = labDigestV1('reference:crowd-floor');
const COOL_REFERENCE = labDigestV1('reference:cold-archive');

const SYSTEM_INK: Raw = { source: 'system', id: 'system-near-black' };
const SYSTEM_PAPER: Raw = { source: 'system', id: 'system-near-white' };
const CATALOG = (id: string): Raw => ({ source: 'catalog', id });
const BRAND_COLOR = (index: number): Raw => ({ source: 'brand', index });
const BRAND_FONT = (index: number): Raw => ({ source: 'brand', index });
const REFERENCE_COLOR = (digest: string, rank: number): Raw => ({ source: 'reference', digest, rank });

/** The copy the boards draw on; long strings are long on purpose. */
const LONG_PARAGRAPH = 'The programme opens with four late commissions and a room of working drawings, '
  + 'shown together for the first time since the studio closed, alongside correspondence, contact sheets, '
  + 'plate proofs and the unfinished sequence that the archive spent eleven years reassembling from '
  + 'fragments held in three separate collections across two countries.';

const UNFITTABLE_LINE = 'Registration closes at midnight on the last Friday before the season opens, and late entries cannot be accepted under any circumstances';

interface BoardSeedV1 {
  readonly id: string;
  readonly deliverable: LabDeliverableClassV1;
  readonly awkwardness: readonly LabAwkwardnessIdV1[];
  readonly brief: DesignCopySourceV2;
  readonly kit: BrandKitFactsV1 | null;
  readonly references: readonly ReferenceFactsV1[];
  readonly busyReference: boolean;
  readonly withDocumentSource: boolean;
  readonly variants: readonly Partial<LabSpecParamsV1>[];
}

function baseParams(seed: BoardSeedV1, layout: LabLayoutIdV1, caseId: string): LabSpecParamsV1 {
  const rule = LAB_DELIVERABLE_RULES_V1[seed.deliverable];
  const banner = seed.deliverable === 'web-banner';
  const slide = seed.deliverable === 'presentation-slide';
  return {
    layout,
    deliverable: seed.deliverable,
    boardId: seed.id,
    caseId,
    imageRef: seed.withDocumentSource ? { source: 'document' } : null,
    headlineAlign: 'left',
    headlineSource: 'brief-hierarchy-1',
    bodySource: 'brief-required-copy-1',
    captionSource: 'brief-required-copy-2',
    subSource: slide ? 'brief-hierarchy-2' : null,
    ctaSource: banner ? 'brief-required-copy-2' : null,
    // A board that has a brand kit uses it by default. Leaving every default on
    // a system colour would make `brand-palette` report the same concern for
    // almost every candidate, which is a metric that has stopped discriminating.
    accentFrom: seed.kit ? BRAND_COLOR(0) : { source: 'system', id: 'system-ink-blue' },
    inkFrom: SYSTEM_INK,
    surfaceFrom: SYSTEM_PAPER,
    displayFont: CATALOG('inter'),
    bodyFont: CATALOG('georgia'),
    displaySizePm: banner ? 900 : 1_100,
    bodySizePm: banner ? 380 : 340,
    captionSizePm: 260,
    bodyMaxLines: null,
    bodyWrap: 'box',
    bodyFrame: null,
    look: null,
    grid: { columns: 6, gutterPm: 200, marginPm: 600, baselinePm: null },
    direction: `${seed.id} ${layout}: a stated reading path from the primary line to the required copy.`,
    risks: rule.safeAreaPm > 0 ? ['tight-safe-area'] : [],
  };
}

const BOARD_SEEDS: readonly BoardSeedV1[] = Object.freeze([
  {
    id: 'archive-poster',
    deliverable: 'poster',
    awkwardness: Object.freeze([]),
    brief: Object.freeze({
      objective: 'Open the archive to the public',
      hierarchy: Object.freeze(['Twenty years of work', 'Members preview from March']),
      requiredCopy: Object.freeze(['Every negative, scanned and searchable.', 'Free entry, Thursdays late.']),
    }),
    kit: Object.freeze({
      colors: Object.freeze(['#8c2f1d', '#f6f6f8', '#1c1d21', '#4c4e57', '#12595c']),
      fontFamilies: Object.freeze(['Inter']),
    }),
    references: Object.freeze([labReferenceFactsV1({
      digest: CALM_REFERENCE, role: 'palette',
      palette: Object.freeze(['#7a3b2e', '#d8c3a2', '#20303a']),
      contrastClass: 'medium', meanLuminanceBp: 4_200, warmthBp: 1_800,
    })]),
    busyReference: false,
    withDocumentSource: true,
    variants: Object.freeze([
      {},
      { accentFrom: BRAND_COLOR(0), displayFont: CATALOG('impact'), headlineAlign: 'center' as const },
      { accentFrom: REFERENCE_COLOR(CALM_REFERENCE, 0), inkFrom: { source: 'system', id: 'system-black' }, bodyFont: CATALOG('jetbrains-mono') },
      { look: 'editorial-contrast' as const, surfaceFrom: { source: 'system', id: 'system-warm-sand' }, displayFont: CATALOG('garamond') },
    ]),
  },
  {
    id: 'festival-story',
    deliverable: 'social-story',
    awkwardness: Object.freeze(['very-long-copy' as const]),
    brief: Object.freeze({
      objective: 'Sell the late-season pass',
      hierarchy: Object.freeze(['Eleven nights, one pass']),
      requiredCopy: Object.freeze([LONG_PARAGRAPH, 'Passes on sale now.']),
    }),
    kit: Object.freeze({
      colors: Object.freeze(['#c0392b', '#f6f6f8', '#1c1d21', '#4c4e57', '#12595c']),
      fontFamilies: Object.freeze(['Verdana']),
    }),
    references: Object.freeze([labReferenceFactsV1({
      digest: BUSY_REFERENCE, role: 'image-treatment',
      palette: Object.freeze(['#2c3540', '#b8583c', '#e6dcc8']),
      contrastClass: 'high', meanLuminanceBp: 5_100, warmthBp: 900,
    })]),
    busyReference: true,
    withDocumentSource: true,
    variants: Object.freeze([
      {},
      { bodyWrap: 'autofit' as const, headlineAlign: 'center' as const },
      { bodyMaxLines: 3, accentFrom: BRAND_COLOR(0), displayFont: CATALOG('arial-black') },
      { imageRef: { source: 'reference', digest: BUSY_REFERENCE }, bodyFont: CATALOG('verdana'), look: 'warm-asymmetric' as const },
    ]),
  },
  {
    id: 'bank-square',
    deliverable: 'social-square',
    awkwardness: Object.freeze(['one-colour-brand' as const]),
    brief: Object.freeze({
      objective: 'Announce the rate change',
      hierarchy: Object.freeze(['Your savings rate goes up']),
      requiredCopy: Object.freeze(['From 6 April, on every instant-access account.', 'No action needed.']),
    }),
    // One colour and one family. Half this board's variants ask for a second
    // slot on purpose: the compiler must refuse them, and the refusal rate is
    // the number that says so.
    kit: Object.freeze({ colors: Object.freeze(['#0b3d2e']), fontFamilies: Object.freeze(['Brand Grotesk, system-ui, sans-serif']) }),
    references: Object.freeze([]),
    busyReference: false,
    withDocumentSource: false,
    variants: Object.freeze([
      { accentFrom: BRAND_COLOR(0), displayFont: BRAND_FONT(0) },
      { accentFrom: BRAND_COLOR(1), displayFont: BRAND_FONT(0) },
      { accentFrom: BRAND_COLOR(0), displayFont: BRAND_FONT(1), headlineAlign: 'center' as const },
      { accentFrom: BRAND_COLOR(0), inkFrom: { source: 'system', id: 'system-near-black' }, surfaceFrom: { source: 'system', id: 'system-white' } },
    ]),
  },
  {
    id: 'clinic-banner',
    deliverable: 'web-banner',
    awkwardness: Object.freeze(['copy-cannot-fit' as const]),
    brief: Object.freeze({
      objective: 'Drive winter vaccination bookings',
      hierarchy: Object.freeze(['Book your winter jab']),
      requiredCopy: Object.freeze([UNFITTABLE_LINE, 'Book now']),
    }),
    kit: Object.freeze({
      colors: Object.freeze(['#12595c', '#f4a261', '#f6f6f8', '#1c1d21', '#4c4e57']),
      fontFamilies: Object.freeze(['Trebuchet MS']),
    }),
    references: Object.freeze([]),
    busyReference: false,
    withDocumentSource: false,
    variants: Object.freeze([
      { bodyMaxLines: 1, bodyFrame: Object.freeze({ x: 600, y: 7_400, width: 3_000, height: 800 }) },
      { bodyMaxLines: 1, bodyWrap: 'clip' as const, headlineAlign: 'right' as const },
      { bodyMaxLines: 2, bodyWrap: 'autofit' as const, accentFrom: BRAND_COLOR(1) },
      { bodyMaxLines: 1, displayFont: CATALOG('helvetica-neue'), bodyFont: CATALOG('courier-new') },
    ]),
  },
  {
    id: 'atlas-spread',
    deliverable: 'editorial-spread',
    awkwardness: Object.freeze(['contradictory-references' as const]),
    brief: Object.freeze({
      objective: 'Open the coastal survey feature',
      hierarchy: Object.freeze(['The line that keeps moving']),
      requiredCopy: Object.freeze([
        'Eleven surveys, forty years, and a shoreline that refuses to agree with any of them.',
        'Photographs by the survey team.',
      ]),
    }),
    kit: Object.freeze({
      colors: Object.freeze(['#1b2b3a', '#d8c3a2', '#f6f6f8', '#1c1d21', '#4c4e57']),
      fontFamilies: Object.freeze(['Palatino']),
    }),
    // Two references that disagree: a warm, low-contrast palette board and a
    // cold, high-contrast one. A candidate drawing colour from both is drawing
    // from a brief that contradicts itself, which is the case.
    references: Object.freeze([
      labReferenceFactsV1({
        digest: CALM_REFERENCE, role: 'palette',
        palette: Object.freeze(['#d8c3a2', '#e8ddc8', '#c9b89a']),
        contrastClass: 'low', meanLuminanceBp: 7_800, warmthBp: 2_600,
      }),
      labReferenceFactsV1({
        digest: COOL_REFERENCE, role: 'palette',
        palette: Object.freeze(['#10202c', '#1b2b3a', '#0a1218']),
        contrastClass: 'high', meanLuminanceBp: 900, warmthBp: -2_400,
      }),
    ]),
    busyReference: false,
    withDocumentSource: true,
    variants: Object.freeze([
      { accentFrom: REFERENCE_COLOR(CALM_REFERENCE, 0), inkFrom: REFERENCE_COLOR(CALM_REFERENCE, 1) },
      { accentFrom: REFERENCE_COLOR(COOL_REFERENCE, 0), surfaceFrom: REFERENCE_COLOR(COOL_REFERENCE, 1), inkFrom: { source: 'system', id: 'system-white' } },
      { accentFrom: REFERENCE_COLOR(COOL_REFERENCE, 0), inkFrom: REFERENCE_COLOR(CALM_REFERENCE, 0), displayFont: CATALOG('palatino') },
      { accentFrom: REFERENCE_COLOR(CALM_REFERENCE, 2), inkFrom: REFERENCE_COLOR(CALM_REFERENCE, 1), headlineAlign: 'center' as const },
    ]),
  },
  {
    id: 'summit-slide',
    deliverable: 'presentation-slide',
    awkwardness: Object.freeze(['no-image' as const]),
    brief: Object.freeze({
      objective: 'Frame the operating review',
      hierarchy: Object.freeze(['Where the quarter actually went', 'Three lines and one decision']),
      requiredCopy: Object.freeze(['Cost per unit fell; volume did not follow.', 'Decision required this week.']),
    }),
    kit: Object.freeze({
      colors: Object.freeze(['#245fc7', '#f6f6f8', '#1c1d21', '#4c4e57', '#12595c']),
      fontFamilies: Object.freeze(['Helvetica Neue']),
    }),
    references: Object.freeze([]),
    busyReference: false,
    withDocumentSource: false,
    variants: Object.freeze([
      {},
      { headlineAlign: 'center' as const, displayFont: CATALOG('arial') },
      { accentFrom: BRAND_COLOR(0), surfaceFrom: { source: 'system', id: 'system-near-black' }, inkFrom: { source: 'system', id: 'system-white' } },
      { displayFont: CATALOG('times'), bodyFont: CATALOG('times'), grid: null },
    ]),
  },
  {
    id: 'museum-poster',
    deliverable: 'poster',
    awkwardness: Object.freeze([]),
    brief: Object.freeze({
      objective: 'Announce the late-opening season',
      hierarchy: Object.freeze(['Open until ten, every Thursday']),
      requiredCopy: Object.freeze(['Galleries, cafe and shop, all late.', 'Last entry 21:15.']),
    }),
    // No kit at all: a spec naming a brand slot here must be refused, and the
    // system palette must carry the whole board.
    kit: null,
    references: Object.freeze([labReferenceFactsV1({
      digest: BUSY_REFERENCE, role: 'composition',
      palette: Object.freeze(['#2f5d3a', '#9a9ca5']),
      contrastClass: 'medium', meanLuminanceBp: 3_600, warmthBp: -600,
    })]),
    busyReference: true,
    withDocumentSource: true,
    variants: Object.freeze([
      { imageRef: { source: 'reference', digest: BUSY_REFERENCE } },
      { accentFrom: BRAND_COLOR(0) },
      { accentFrom: { source: 'system', id: 'system-forest' }, displayFont: CATALOG('trebuchet') },
      { accentFrom: { source: 'system', id: 'system-signal-red' }, surfaceFrom: { source: 'system', id: 'system-light-grey' }, look: 'quiet-monochrome' as const },
    ]),
  },
  {
    id: 'ferry-square',
    deliverable: 'social-square',
    awkwardness: Object.freeze(['tiny-body-size' as const, 'unmodelled-brand-font' as const]),
    brief: Object.freeze({
      objective: 'Publish the winter timetable change',
      hierarchy: Object.freeze(['Winter sailings start 2 November']),
      requiredCopy: Object.freeze(['Two crossings a day, weather permitting.', 'Check before you travel.']),
    }),
    kit: Object.freeze({
      colors: Object.freeze(['#0f4c81', '#e2e8ef']),
      fontFamilies: Object.freeze(['Harbour Display, Georgia, serif', 'Harbour Text, system-ui, sans-serif']),
    }),
    references: Object.freeze([]),
    busyReference: false,
    withDocumentSource: false,
    variants: Object.freeze([
      { bodySizePm: 120, captionSizePm: 100, displayFont: BRAND_FONT(0), bodyFont: BRAND_FONT(1) },
      { bodySizePm: 140, displayFont: BRAND_FONT(0), accentFrom: BRAND_COLOR(0) },
      { bodySizePm: 340, displayFont: BRAND_FONT(1), bodyFont: BRAND_FONT(1), headlineAlign: 'center' as const },
      { bodySizePm: 100, captionSizePm: 100, accentFrom: BRAND_COLOR(0), surfaceFrom: BRAND_COLOR(1), inkFrom: { source: 'system', id: 'system-black' } },
    ]),
  },
]);

/**
 * Build the corpus.
 *
 * A function rather than a frozen constant because every case carries a fresh
 * mutable `Record<string, unknown>`: `parseDesignCandidateSpecV2` reads exact
 * own-key records and canonical JSON rejects shared object identities, so a
 * shared literal would fail for a reason with nothing to do with the design.
 */
export function buildDesignLabCorpusV1(): readonly LabBoardV1[] {
  return Object.freeze(BOARD_SEEDS.map((seed) => {
    const rule = LAB_DELIVERABLE_RULES_V1[seed.deliverable];
    const referencePixels: (readonly [string, StudioRgba8PixelsV1])[] = seed.references.map((facts, index) =>
      Object.freeze([facts.digest, labRasterV1(96, 64, index * 37 + 5, seed.busyReference)] as const));
    const cases = LAB_LAYOUT_IDS_V1.map((layout, index) => {
      const caseId = `${seed.id}-${layout}`;
      const overrides = seed.variants[index] ?? {};
      const params: LabSpecParamsV1 = { ...baseParams(seed, layout, caseId), ...overrides };
      return Object.freeze({
        id: caseId,
        boardId: seed.id,
        deliverable: seed.deliverable,
        awkwardness: seed.awkwardness,
        spec: buildLabSpecV1(params),
      });
    });
    return Object.freeze({
      id: seed.id,
      deliverable: seed.deliverable,
      awkwardness: seed.awkwardness,
      brief: seed.brief,
      kit: seed.kit,
      referenceFacts: seed.references,
      referencePixels: Object.freeze(referencePixels),
      documentSource: seed.withDocumentSource
        ? labRasterV1(Math.round(rule.canvasWidth / 2), Math.round(rule.canvasHeight / 2), 11, seed.busyReference)
        : null,
      cases: Object.freeze(cases),
    });
  }));
}

/** Every case, flattened, in board then layout order. */
export function designLabCasesV1(boards: readonly LabBoardV1[]): readonly LabCaseV1[] {
  return Object.freeze(boards.flatMap((board) => [...board.cases]));
}
