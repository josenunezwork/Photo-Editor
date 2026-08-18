import { describe, expect, it } from 'vitest';
import { CREATIVE_STUDIO_V2, parseDesignCandidateSpecV2 } from './designSpecV2';

const d = (letter: string) => letter.repeat(64);
const head = {
  version: CREATIVE_STUDIO_V2,
  kind: 'design-candidate-spec-v2',
  briefDigest: d('a'),
  brandKitDigest: d('b'),
  referenceBoardDigest: d('c'),
  source: { sourceDigest: d('d'), sourceRevision: 1 },
  directionDigest: d('e'),
};

/**
 * Three realistic briefs a senior designer would actually be handed, authored by
 * hand in the grammar.
 *
 * The unit tests next door prove the parser refuses what it should. This file
 * asks the opposite and more important question: can the grammar SAY what a real
 * design needs? A grammar that refuses everything invalid and also cannot
 * express a gig poster is not a design grammar, and the only way to find that
 * out is to sit down and try to write one.
 *
 * What authoring these actually surfaced, recorded rather than silently fixed
 * (see the Designer Team north star's follow-up list):
 *   - no linked/threaded text frames, so the editorial spread's two columns are
 *     two elements pulling two copy slots rather than one story flowing;
 *   - no per-element rotation, so a tilted badge or sticker is inexpressible;
 *   - no shape-masked image (only a corner radius);
 *   - `line` is a thin rect rather than two points plus a width.
 * Everything else these three briefs needed, the grammar said.
 */

// 1. Gig poster: full-bleed photo, dark scrim, big display type, date/venue block, ticket CTA.
const gigPoster = {
  ...head,
  canvas: { width: 2550, height: 3300, artboards: [] },
  grid: { columns: 6, gutterPm: 150, marginPm: 600, baselinePm: 30 },
  palette: {
    tokens: [
      { id: 'ink', from: { source: 'system', id: 'system-white' }, alphaBp: 10_000 },
      { id: 'surface', from: { source: 'system', id: 'system-near-black' }, alphaBp: 10_000 },
      { id: 'accent', from: { source: 'reference', digest: d('f'), rank: 1 }, alphaBp: 10_000 },
      { id: 'muted', from: { source: 'system', id: 'system-mid-grey' }, alphaBp: 10_000 },
    ],
  },
  typeScale: {
    steps: [
      { id: 'display', sizePm: 1_800, lineHeightBp: 9_200, trackingBp: -300, weight: 900, font: { source: 'catalog', id: 'arial-black' } },
      { id: 'subhead', sizePm: 460, lineHeightBp: 12_000, trackingBp: 400, weight: 600, font: { source: 'brand', index: 0 } },
      { id: 'body', sizePm: 260, lineHeightBp: 14_000, trackingBp: 0, weight: 400, font: { source: 'brand', index: 1 } },
      { id: 'label', sizePm: 200, lineHeightBp: 12_000, trackingBp: 900, weight: 700, font: { source: 'catalog', id: 'jetbrains-mono' } },
    ],
  },
  background: { kind: 'color', token: 'surface' },
  elements: [
    { id: 'photo', kind: 'image', ref: { source: 'document' }, frame: { x: 0, y: 0, width: 10_000, height: 10_000 }, fit: 'cover', focalPm: { x: 5_000, y: 3_000 }, radiusPm: 0, opacityBp: 10_000, blend: 'normal' },
    // The scrim that makes type legible over a photo — a bottom-up gradient.
    { id: 'scrim', kind: 'shape', geometry: 'rect', sides: null, frame: { x: 0, y: 4_000, width: 10_000, height: 6_000 }, radiusPm: 0, fill: { kind: 'linear-gradient', fromToken: 'surface', toToken: 'ink', angleDeg: 90, alphaBp: 8_000 }, stroke: null, opacityBp: 10_000, blend: 'multiply' },
    { id: 'artist', kind: 'text', role: 'headline', frame: { x: 600, y: 5_200, width: 8_800, height: 2_400 }, align: 'left', valign: 'bottom', wrap: 'box', maxLines: 2, runs: [{ textSource: 'brief-objective', authoredText: null, step: 'display', token: 'ink', weightDelta: 0, italic: false }], opacityBp: 10_000 },
    { id: 'support', kind: 'text', role: 'sub', frame: { x: 600, y: 7_700, width: 8_800, height: 400 }, align: 'left', valign: 'top', wrap: 'box', maxLines: 1, runs: [{ textSource: 'brief-required-copy-1', authoredText: null, step: 'subhead', token: 'accent', weightDelta: 0, italic: false }], opacityBp: 10_000 },
    // Mixed styling inside one line: bold date, regular venue — the ADR 0039 run case.
    { id: 'when', kind: 'text', role: 'body', frame: { x: 600, y: 8_300, width: 8_800, height: 500 }, align: 'left', valign: 'top', wrap: 'box', maxLines: 2, runs: [
      { textSource: 'brief-required-copy-2', authoredText: null, step: 'body', token: 'ink', weightDelta: 300, italic: false },
      { textSource: 'brief-required-copy-3', authoredText: null, step: 'body', token: 'muted', weightDelta: 0, italic: false },
    ], opacityBp: 10_000 },
    { id: 'cta', kind: 'text', role: 'cta', frame: { x: 600, y: 9_000, width: 4_000, height: 400 }, align: 'left', valign: 'middle', wrap: 'clip', maxLines: 1, runs: [{ textSource: 'brief-required-copy-4', authoredText: null, step: 'label', token: 'accent', weightDelta: 0, italic: false }], opacityBp: 10_000 },
    { id: 'grade', kind: 'treatment', look: 'editorial-contrast', opacityBp: 10_000 },
  ],
  rationale: { direction: 'Full-bleed portrait, weight in the lower third', hierarchy: ['artist', 'support', 'when', 'cta'], risks: ['low-contrast-risk', 'text-over-subject'] },
};

// 2. Social ad set: one primary board plus two adaptations, product on a colour field.
const socialSet = {
  ...head,
  canvas: { width: 1080, height: 1080, artboards: [
    { id: 'square', role: 'primary', width: 1080, height: 1080 },
    { id: 'story', role: 'adaptation', width: 1080, height: 1920 },
    { id: 'banner', role: 'adaptation', width: 1200, height: 628 },
  ] },
  grid: { columns: 4, gutterPm: 200, marginPm: 800, baselinePm: null },
  palette: {
    tokens: [
      { id: 'primary', from: { source: 'brand', index: 0 }, alphaBp: 10_000 },
      { id: 'ink', from: { source: 'brand', index: 1 }, alphaBp: 10_000 },
      { id: 'surface', from: { source: 'system', id: 'system-near-white' }, alphaBp: 10_000 },
    ],
  },
  typeScale: { steps: [
    { id: 'headline', sizePm: 900, lineHeightBp: 10_000, trackingBp: -150, weight: 700, font: { source: 'brand', index: 0 } },
    { id: 'caption', sizePm: 240, lineHeightBp: 13_000, trackingBp: 0, weight: 400, font: { source: 'brand', index: 0 } },
  ] },
  background: { kind: 'color', token: 'primary' },
  elements: [
    // A soft radial behind the product — depth without an image.
    { id: 'glow', kind: 'shape', geometry: 'ellipse', sides: null, frame: { x: 1_000, y: 1_000, width: 8_000, height: 8_000 }, radiusPm: 0, fill: { kind: 'radial-gradient', fromToken: 'surface', toToken: 'primary', alphaBp: 5_000 }, stroke: null, opacityBp: 10_000, blend: 'screen' },
    { id: 'product', kind: 'image', ref: { source: 'reference', digest: d('f') }, frame: { x: 2_000, y: 1_500, width: 6_000, height: 6_000 }, fit: 'contain', focalPm: null, radiusPm: 200, opacityBp: 10_000, blend: 'normal' },
    { id: 'claim', kind: 'text', role: 'headline', frame: { x: 800, y: 7_800, width: 8_400, height: 1_200 }, align: 'center', valign: 'middle', wrap: 'autofit', maxLines: 2, runs: [{ textSource: 'brief-objective', authoredText: null, step: 'headline', token: 'ink', weightDelta: 0, italic: false }], opacityBp: 10_000 },
    { id: 'legal', kind: 'text', role: 'caption', frame: { x: 800, y: 9_200, width: 8_400, height: 400 }, align: 'center', valign: 'top', wrap: 'box', maxLines: 2, runs: [{ textSource: 'brief-required-copy-1', authoredText: null, step: 'caption', token: 'ink', weightDelta: 0, italic: true }], opacityBp: 7_000 },
  ],
  rationale: { direction: 'Product floating on brand colour, claim centred beneath', hierarchy: ['claim', 'legal'], risks: ['brand-palette-partial'] },
};

// 3. Editorial spread: rule lines, a pull quote, a caption, two columns of body.
const editorial = {
  ...head,
  canvas: { width: 3300, height: 2550, artboards: [] },
  grid: { columns: 12, gutterPm: 120, marginPm: 700, baselinePm: 20 },
  palette: {
    tokens: [
      { id: 'ink', from: { source: 'system', id: 'system-near-black' }, alphaBp: 10_000 },
      { id: 'surface', from: { source: 'system', id: 'system-white' }, alphaBp: 10_000 },
      { id: 'accent', from: { source: 'system', id: 'system-signal-red' }, alphaBp: 10_000 },
      { id: 'muted', from: { source: 'system', id: 'system-mid-grey' }, alphaBp: 10_000 },
    ],
  },
  typeScale: { steps: [
    { id: 'display', sizePm: 1_100, lineHeightBp: 9_500, trackingBp: -200, weight: 700, font: { source: 'catalog', id: 'garamond' } },
    { id: 'subhead', sizePm: 340, lineHeightBp: 13_000, trackingBp: 0, weight: 400, font: { source: 'catalog', id: 'garamond' } },
    { id: 'body', sizePm: 190, lineHeightBp: 15_000, trackingBp: 0, weight: 400, font: { source: 'catalog', id: 'georgia' } },
    { id: 'caption', sizePm: 150, lineHeightBp: 13_000, trackingBp: 300, weight: 600, font: { source: 'catalog', id: 'inter' } },
  ] },
  background: { kind: 'color', token: 'surface' },
  elements: [
    { id: 'rule-top', kind: 'shape', geometry: 'line', sides: null, frame: { x: 700, y: 900, width: 8_600, height: 10 }, radiusPm: 0, fill: { kind: 'solid', token: 'ink', alphaBp: 10_000 }, stroke: null, opacityBp: 10_000, blend: 'normal' },
    { id: 'kicker', kind: 'text', role: 'caption', frame: { x: 700, y: 700, width: 4_000, height: 180 }, align: 'left', valign: 'bottom', wrap: 'clip', maxLines: 1, runs: [{ textSource: 'brief-hierarchy-1', authoredText: null, step: 'caption', token: 'accent', weightDelta: 0, italic: false }], opacityBp: 10_000 },
    { id: 'title', kind: 'text', role: 'headline', frame: { x: 700, y: 1_100, width: 8_600, height: 1_600 }, align: 'left', valign: 'top', wrap: 'box', maxLines: 3, runs: [{ textSource: 'brief-objective', authoredText: null, step: 'display', token: 'ink', weightDelta: 0, italic: false }], opacityBp: 10_000 },
    { id: 'photo', kind: 'image', ref: { source: 'document' }, frame: { x: 700, y: 2_900, width: 4_200, height: 4_000 }, fit: 'cover', focalPm: { x: 4_000, y: 3_000 }, radiusPm: 0, opacityBp: 10_000, blend: 'normal' },
    { id: 'caption', kind: 'text', role: 'caption', frame: { x: 700, y: 7_050, width: 4_200, height: 400 }, align: 'left', valign: 'top', wrap: 'box', maxLines: 3, runs: [{ textSource: 'brief-required-copy-1', authoredText: null, step: 'caption', token: 'muted', weightDelta: 0, italic: false }], opacityBp: 10_000 },
    { id: 'col-a', kind: 'text', role: 'body', frame: { x: 5_200, y: 2_900, width: 2_000, height: 5_500 }, align: 'left', valign: 'top', wrap: 'box', maxLines: 40, runs: [{ textSource: 'brief-required-copy-2', authoredText: null, step: 'body', token: 'ink', weightDelta: 0, italic: false }], opacityBp: 10_000 },
    { id: 'col-b', kind: 'text', role: 'body', frame: { x: 7_300, y: 2_900, width: 2_000, height: 5_500 }, align: 'left', valign: 'top', wrap: 'box', maxLines: 40, runs: [{ textSource: 'brief-required-copy-3', authoredText: null, step: 'body', token: 'ink', weightDelta: 0, italic: false }], opacityBp: 10_000 },
    { id: 'pull', kind: 'text', role: 'sub', frame: { x: 5_200, y: 8_600, width: 4_100, height: 800 }, align: 'left', valign: 'middle', wrap: 'box', maxLines: 3, runs: [{ textSource: 'brief-hierarchy-2', authoredText: null, step: 'subhead', token: 'accent', weightDelta: 100, italic: true }], opacityBp: 10_000 },
  ],
  rationale: { direction: 'Classic two-column feature with a red kicker', hierarchy: ['title', 'pull', 'col-a', 'col-b'], risks: ['long-copy-overflow'] },
};

describe('V2 grammar expressiveness against real briefs', () => {
  it.each([
    ['gig poster', gigPoster],
    ['social ad set with adaptations', socialSet],
    ['editorial spread', editorial],
  ])('expresses a %s', (_label, candidate) => {
    const parsed = parseDesignCandidateSpecV2(candidate);
    expect(parsed).not.toBeNull();
  });

  it('carries the poster mixed-weight run inside one text element', () => {
    const parsed = parseDesignCandidateSpecV2(gigPoster);
    const when = parsed?.elements.find((element) => element.id === 'when');
    expect(when?.kind).toBe('text');
    expect(when?.kind === 'text' ? when.runs : []).toHaveLength(2);
  });

  it('carries three artboards with exactly one primary', () => {
    const parsed = parseDesignCandidateSpecV2(socialSet);
    expect(parsed?.canvas.artboards).toHaveLength(3);
    expect(parsed?.canvas.artboards.filter((board) => board.role === 'primary')).toHaveLength(1);
  });
});
