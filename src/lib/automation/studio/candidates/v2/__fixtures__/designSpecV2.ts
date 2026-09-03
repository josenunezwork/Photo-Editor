/**
 * The DT1 golden fixture: one V2 specification that exercises every element kind
 * and every substrate gap at once.
 *
 * It exists so the compiler and the preparer are pinned against a *composition*
 * rather than against a handful of isolated records. Every isolated test can
 * pass while the whole never assembles — the z-order is wrong, the byte budget
 * double-counts, two elements claim the same layer id — and only a fixture that
 * carries a background, two images with two fits, four shapes with two gradients
 * and two stroke styles, three text elements with three wrap modes, a treatment,
 * a grid and an adaptation artboard can catch that.
 *
 * Everything is a plain, alias-free data literal: `parseDesignCandidateSpecV2`
 * reads exact own-key records and canonical JSON rejects shared object
 * identities, so a fixture built out of shared sub-objects would fail for a
 * reason that has nothing to do with the test.
 */
import type { ReferenceFactsV1 } from '@/lib/automation/studio/references/referenceFacts';
import type { StudioRgba8PixelsV1 } from '@/lib/automation/studio/coverCrop';
import type { BrandKitFactsV1 } from '@/lib/automation/studio/evaluators/evaluatorPort';
import type { DesignCopySourceV2 } from '@/lib/automation/studio/grammar/designResolutionV2';

export const FIXTURE_REFERENCE_DIGEST_V2 = 'a'.repeat(64);
export const FIXTURE_BRIEF_DIGEST_V2 = 'b'.repeat(64);
export const FIXTURE_BOARD_DIGEST_V2 = 'c'.repeat(64);
export const FIXTURE_SOURCE_DIGEST_V2 = 'd'.repeat(64);
export const FIXTURE_DIRECTION_DIGEST_V2 = 'e'.repeat(64);
export const FIXTURE_KIT_DIGEST_V2 = 'f'.repeat(64);

/** The brand kit the fixture's `brand` slots resolve against. */
export const FIXTURE_BRAND_KIT_V2: BrandKitFactsV1 = Object.freeze({
  colors: Object.freeze(['#ff6b35', '#123456']),
  fontFamilies: Object.freeze(['"Brand Sans", system-ui, sans-serif']),
});

export const FIXTURE_BRIEF_V2: DesignCopySourceV2 = Object.freeze({
  objective: 'Open the archive',
  hierarchy: Object.freeze(['Twenty years of work']),
  requiredCopy: Object.freeze(['Every negative, scanned and searchable.', 'Members only, from March.']),
});

/** A reference whose extracted palette the fixture's `accent` token indexes. */
export function fixtureReferenceFactsV2(): ReferenceFactsV1 {
  return {
    version: 'reference-facts-v1',
    kind: 'reference-facts',
    digest: FIXTURE_REFERENCE_DIGEST_V2,
    role: 'palette',
    width: 64,
    height: 40,
    aspectBp: 16_000,
    palette: [
      { rank: 0, hex: '#7a3b2e', coverageBp: 4_200 },
      { rank: 1, hex: '#d8c3a2', coverageBp: 3_100 },
      { rank: 2, hex: '#20303a', coverageBp: 1_400 },
    ],
    luminance: { meanBp: 4_200, p05Bp: 900, p50Bp: 4_000, p95Bp: 8_800 },
    contrastClass: 'medium',
    warmthBp: 1_800,
    saturation: { meanChromaBp: 2_600, p95ChromaBp: 5_400 },
    saliency: { x: 2_000, y: 1_500, width: 5_000, height: 6_000 },
  } as ReferenceFactsV1;
}

/** A deterministic non-uniform RGBA source; uniform bytes hide resampling bugs. */
export function fixtureRgba8V2(width: number, height: number, seed = 1): StudioRgba8PixelsV1 {
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = ((y * width) + x) * 4;
      pixels[index] = (x * 7 + seed * 13) % 256;
      pixels[index + 1] = (y * 11 + seed * 29) % 256;
      pixels[index + 2] = ((x + y) * 5 + seed * 3) % 256;
      pixels[index + 3] = 255;
    }
  }
  return { width, height, pixels };
}

const PALETTE = [
  { id: 'primary', from: { source: 'system', id: 'system-ink-blue' }, alphaBp: 10_000 },
  { id: 'secondary', from: { source: 'system', id: 'system-deep-teal' }, alphaBp: 10_000 },
  { id: 'accent', from: { source: 'reference', digest: FIXTURE_REFERENCE_DIGEST_V2, rank: 0 }, alphaBp: 10_000 },
  { id: 'surface', from: { source: 'system', id: 'system-near-white' }, alphaBp: 10_000 },
  { id: 'ink', from: { source: 'system', id: 'system-near-black' }, alphaBp: 10_000 },
  { id: 'muted', from: { source: 'system', id: 'system-mid-grey' }, alphaBp: 6_000 },
  { id: 'inverse', from: { source: 'system', id: 'system-white' }, alphaBp: 10_000 },
  { id: 'highlight', from: { source: 'brand', index: 0 }, alphaBp: 10_000 },
] as const;

const TYPE_SCALE = [
  { id: 'display', sizePm: 1_200, lineHeightBp: 10_500, trackingBp: -200, weight: 800, font: { source: 'catalog', id: 'impact' } },
  { id: 'headline', sizePm: 800, lineHeightBp: 11_000, trackingBp: -100, weight: 700, font: { source: 'catalog', id: 'inter' } },
  { id: 'subhead', sizePm: 560, lineHeightBp: 12_000, trackingBp: 0, weight: 600, font: { source: 'catalog', id: 'inter' } },
  { id: 'body', sizePm: 360, lineHeightBp: 14_000, trackingBp: 0, weight: 400, font: { source: 'catalog', id: 'georgia' } },
  { id: 'caption', sizePm: 260, lineHeightBp: 13_000, trackingBp: 100, weight: 400, font: { source: 'catalog', id: 'inter' } },
  { id: 'label', sizePm: 220, lineHeightBp: 12_000, trackingBp: 400, weight: 500, font: { source: 'brand', index: 0 } },
] as const;

/** Deep value copy; the parser and canonical JSON both reject shared identities. */
function detach<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * The whole fixture, at a caller-chosen canvas.
 *
 * The canvas is a parameter because the tests want a small one (a text render at
 * 800 × 1000 costs nothing in truth and a great deal in a battery of 9 600), and
 * because the geometry is permille — the composition is the same at every size,
 * which is exactly the property the permille space exists to give.
 */
export function fixtureDesignSpecV2(canvasWidth = 128, canvasHeight = 160): Record<string, unknown> {
  return detach({
    version: 'creative-studio-v2',
    kind: 'design-candidate-spec-v2',
    briefDigest: FIXTURE_BRIEF_DIGEST_V2,
    brandKitDigest: FIXTURE_KIT_DIGEST_V2,
    referenceBoardDigest: FIXTURE_BOARD_DIGEST_V2,
    source: { sourceDigest: FIXTURE_SOURCE_DIGEST_V2, sourceRevision: 3 },
    directionDigest: FIXTURE_DIRECTION_DIGEST_V2,
    canvas: {
      width: canvasWidth,
      height: canvasHeight,
      artboards: [
        { id: 'poster', role: 'primary', width: canvasWidth, height: canvasHeight },
        { id: 'story', role: 'adaptation', width: 108, height: 192 },
      ],
    },
    grid: { columns: 6, gutterPm: 200, marginPm: 600, baselinePm: 100 },
    palette: { tokens: PALETTE },
    typeScale: { steps: TYPE_SCALE },
    background: { kind: 'color', token: 'surface' },
    elements: [
      {
        id: 'hero-photo', kind: 'image', ref: { source: 'document' },
        frame: { x: 0, y: 0, width: 10_000, height: 5_000 },
        fit: 'cover', focalPm: { x: 5_000, y: 3_000 }, radiusPm: 0, opacityBp: 10_000, blend: 'normal',
      },
      {
        id: 'panel', kind: 'shape', geometry: 'rect', sides: null,
        frame: { x: 0, y: 5_000, width: 10_000, height: 5_000 },
        radiusPm: 0, fill: { kind: 'solid', token: 'surface', alphaBp: 10_000 },
        stroke: null, opacityBp: 10_000, blend: 'normal',
      },
      {
        id: 'inset-shot', kind: 'image', ref: { source: 'reference', digest: FIXTURE_REFERENCE_DIGEST_V2 },
        frame: { x: 6_000, y: 5_200, width: 3_600, height: 2_000 },
        fit: 'contain', focalPm: null, radiusPm: 2_000, opacityBp: 10_000, blend: 'normal',
      },
      {
        id: 'accent-blob', kind: 'shape', geometry: 'ellipse', sides: null,
        frame: { x: 400, y: 5_400, width: 2_000, height: 2_000 },
        radiusPm: 0,
        fill: { kind: 'linear-gradient', fromToken: 'primary', toToken: 'accent', angleDeg: 45, alphaBp: 10_000 },
        stroke: { token: 'ink', alphaBp: 10_000, widthPm: 100, align: 'center', dash: 'solid' },
        opacityBp: 10_000, blend: 'normal',
      },
      {
        id: 'rule', kind: 'shape', geometry: 'line', sides: null,
        frame: { x: 400, y: 7_600, width: 9_200, height: 20 },
        radiusPm: 0, fill: { kind: 'solid', token: 'ink', alphaBp: 10_000 },
        stroke: { token: 'ink', alphaBp: 10_000, widthPm: 100, align: 'inside', dash: 'dashed' },
        opacityBp: 10_000, blend: 'normal',
      },
      {
        id: 'badge', kind: 'shape', geometry: 'polygon', sides: 6,
        frame: { x: 7_800, y: 8_200, width: 1_600, height: 1_400 },
        radiusPm: 0,
        fill: { kind: 'radial-gradient', fromToken: 'accent', toToken: 'secondary', alphaBp: 9_000 },
        stroke: null, opacityBp: 9_000, blend: 'multiply',
      },
      {
        id: 'headline', kind: 'text', role: 'headline',
        frame: { x: 600, y: 5_400, width: 6_000, height: 1_800 },
        align: 'left', valign: 'top', wrap: 'box', maxLines: 3, opacityBp: 10_000,
        runs: [
          { textSource: 'brief-objective', authoredText: null, step: 'display', token: 'ink', weightDelta: 0, italic: false },
          { textSource: 'authored', authoredText: ' — ', step: 'display', token: 'muted', weightDelta: -100, italic: true },
          { textSource: 'brief-hierarchy-1', authoredText: null, step: 'headline', token: 'primary', weightDelta: 0, italic: false },
        ],
      },
      {
        id: 'body-copy', kind: 'text', role: 'body',
        frame: { x: 600, y: 7_800, width: 5_600, height: 1_400 },
        align: 'left', valign: 'middle', wrap: 'autofit', maxLines: null, opacityBp: 10_000,
        runs: [{ textSource: 'brief-required-copy-1', authoredText: null, step: 'body', token: 'ink', weightDelta: 0, italic: false }],
      },
      {
        id: 'caption', kind: 'text', role: 'caption',
        frame: { x: 600, y: 9_400, width: 4_000, height: 400 },
        align: 'left', valign: 'bottom', wrap: 'clip', maxLines: null, opacityBp: 10_000,
        runs: [{ textSource: 'brief-required-copy-2', authoredText: null, step: 'caption', token: 'muted', weightDelta: 0, italic: false }],
      },
      { id: 'look', kind: 'treatment', look: 'editorial-contrast', opacityBp: 8_000 },
    ],
    rationale: {
      direction: 'Archive opened: a wide hero over a quiet ground, with the date set as a rule.',
      hierarchy: ['headline', 'body-copy', 'caption'],
      risks: ['authored-copy', 'reference-derived-colour'],
    },
  });
}
