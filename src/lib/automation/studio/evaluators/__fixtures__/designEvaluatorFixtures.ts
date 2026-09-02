/**
 * Golden fixtures for the DT3 evaluator suites.
 *
 * Two builders, both deliberately strict:
 *
 * - `buildDesignSpecV2` runs its input through the real V2 parser and throws if
 *   it is refused, so a fixture can never drift into a shape the grammar would
 *   reject. A test that measures an impossible spec proves nothing.
 * - `createRenderFixtureV1` paints through the same permille→pixel mapping the
 *   sampler uses, so "paint this colour under that frame" means exactly what the
 *   evaluator will read back.
 */
import {
  parseDesignCandidateSpecV2, type DesignCandidateSpecV2, type DesignFrameV2,
} from '@/lib/automation/studio/grammar/designSpecV2';
import type { DesignRenderSampleV1 } from '@/lib/automation/studio/evaluators/evaluatorPort';
import { designFramePixelRectV1 } from '@/lib/automation/studio/evaluators/designRenderSampling';
import { parseDesignHexColorV1 } from '@/lib/automation/studio/evaluators/designColorMetrics';

export const FIXTURE_DIGESTS = Object.freeze({
  brief: 'a'.repeat(64),
  brandKit: 'b'.repeat(64),
  referenceBoard: 'c'.repeat(64),
  source: 'd'.repeat(64),
  direction: 'e'.repeat(64),
});

export const frame = (x: number, y: number, width: number, height: number): DesignFrameV2 =>
  Object.freeze({ x, y, width, height });

export const textRun = (overrides: Record<string, unknown> = {}) => ({
  textSource: 'brief-objective', authoredText: null, step: 'display',
  token: 'ink', weightDelta: 0, italic: false, ...overrides,
});

export const textElement = (id: string, box: DesignFrameV2, overrides: Record<string, unknown> = {}) => ({
  id, kind: 'text', role: 'headline', frame: box, align: 'left', valign: 'top',
  wrap: 'box', maxLines: null, runs: [textRun()], opacityBp: 10_000, ...overrides,
});

export const shapeElement = (id: string, box: DesignFrameV2, overrides: Record<string, unknown> = {}) => ({
  id, kind: 'shape', geometry: 'rect', sides: null, frame: box, radiusPm: 0,
  fill: { kind: 'solid', token: 'surface', alphaBp: 10_000 }, stroke: null,
  opacityBp: 10_000, blend: 'normal', ...overrides,
});

export const imageElement = (id: string, box: DesignFrameV2, overrides: Record<string, unknown> = {}) => ({
  id, kind: 'image', ref: { source: 'document' }, frame: box, fit: 'cover',
  focalPm: null, radiusPm: 0, opacityBp: 10_000, blend: 'normal', ...overrides,
});

/**
 * A 1000x1000 canvas so `sizePm` reads as tenths of a pixel: a `sizePm` of 1200
 * is 120px (large-scale text), a `sizePm` of 200 is 20px (body). That keeps the
 * WCAG large-text branch selectable by a single obvious number in each test.
 */
export function designSpecInputV2(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    version: 'creative-studio-v2',
    kind: 'design-candidate-spec-v2',
    briefDigest: FIXTURE_DIGESTS.brief,
    brandKitDigest: FIXTURE_DIGESTS.brandKit,
    referenceBoardDigest: FIXTURE_DIGESTS.referenceBoard,
    source: { sourceDigest: FIXTURE_DIGESTS.source, sourceRevision: 1 },
    directionDigest: FIXTURE_DIGESTS.direction,
    canvas: { width: 1_000, height: 1_000, artboards: [] },
    grid: null,
    palette: {
      tokens: [
        { id: 'ink', from: { source: 'system', id: 'system-near-black' }, alphaBp: 10_000 },
        { id: 'surface', from: { source: 'system', id: 'system-white' }, alphaBp: 10_000 },
      ],
    },
    typeScale: {
      steps: [
        { id: 'display', sizePm: 1_200, lineHeightBp: 10_500, trackingBp: 0, weight: 700, font: { source: 'catalog', id: 'inter' } },
        { id: 'body', sizePm: 200, lineHeightBp: 14_000, trackingBp: 0, weight: 400, font: { source: 'catalog', id: 'inter' } },
      ],
    },
    background: { kind: 'color', token: 'surface' },
    elements: [textElement('headline', frame(1_000, 1_000, 8_000, 2_000))],
    rationale: { direction: 'A fixture direction', hierarchy: ['headline'], risks: [] },
    ...overrides,
  };
}

export function buildDesignSpecV2(overrides: Record<string, unknown> = {}): DesignCandidateSpecV2 {
  const parsed = parseDesignCandidateSpecV2(designSpecInputV2(overrides));
  if (!parsed) throw new Error('Fixture specification was refused by the V2 parser.');
  return parsed;
}

export interface DesignRenderFixtureV1 {
  /** Paint a solid colour over the pixels a permille frame maps to. */
  readonly paintFrame: (box: DesignFrameV2, hex: string) => void;
  /** Paint the first `count` rows of a frame — the "ink" stripe in a text box. */
  readonly paintFrameRows: (box: DesignFrameV2, hex: string, count: number) => void;
  /**
   * Paint alternating vertical bands `bandPx` wide. Band width is what makes a
   * legibility fixture mean something: 1px bands dissolve under a 4x downsample
   * (strokes die), 40px bands survive an 8x one (strokes hold).
   */
  readonly paintFrameBands: (box: DesignFrameV2, first: string, second: string, bandPx: number) => void;
  readonly sample: () => DesignRenderSampleV1;
}

export function createRenderFixtureV1(
  width: number,
  height: number,
  backgroundHex: string,
): DesignRenderFixtureV1 {
  const rgba = new Uint8ClampedArray(width * height * 4);
  const background = parseDesignHexColorV1(backgroundHex);
  for (let index = 0; index < width * height; index += 1) {
    rgba[index * 4] = background.r;
    rgba[index * 4 + 1] = background.g;
    rgba[index * 4 + 2] = background.b;
    rgba[index * 4 + 3] = 255;
  }
  const paintRows = (box: DesignFrameV2, hex: string, rows: number | null) => {
    const rect = designFramePixelRectV1(box, width, height);
    if (!rect) throw new Error('Fixture frame maps to no pixels in this render sample.');
    const color = parseDesignHexColorV1(hex);
    const limit = rows === null ? rect.height : Math.min(rows, rect.height);
    for (let row = 0; row < limit; row += 1) {
      for (let column = 0; column < rect.width; column += 1) {
        const offset = ((rect.y + row) * width + (rect.x + column)) * 4;
        rgba[offset] = color.r;
        rgba[offset + 1] = color.g;
        rgba[offset + 2] = color.b;
        rgba[offset + 3] = 255;
      }
    }
  };
  const paintBands = (box: DesignFrameV2, first: string, second: string, bandPx: number) => {
    const rect = designFramePixelRectV1(box, width, height);
    if (!rect) throw new Error('Fixture frame maps to no pixels in this render sample.');
    const colors = [parseDesignHexColorV1(first), parseDesignHexColorV1(second)];
    for (let row = 0; row < rect.height; row += 1) {
      for (let column = 0; column < rect.width; column += 1) {
        const color = colors[Math.floor(column / bandPx) % 2]!;
        const offset = ((rect.y + row) * width + (rect.x + column)) * 4;
        rgba[offset] = color.r;
        rgba[offset + 1] = color.g;
        rgba[offset + 2] = color.b;
        rgba[offset + 3] = 255;
      }
    }
  };
  const fixture: DesignRenderFixtureV1 = {
    paintFrame: (box: DesignFrameV2, hex: string) => paintRows(box, hex, null),
    paintFrameRows: (box: DesignFrameV2, hex: string, count: number) => paintRows(box, hex, count),
    paintFrameBands: paintBands,
    sample: () => Object.freeze({ width, height, rgba }),
  };
  return Object.freeze(fixture);
}
