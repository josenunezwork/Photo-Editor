/**
 * Cassette material for the DT2 council tests.
 *
 * Three specification bodies whose STRUCTURE differs — where the image sits,
 * where the block sits, where the type sits — because that is what
 * `measureDesignDistanceV2` actually measures. A fourth body recolours the first
 * without moving anything, which is the "Editorial / Warm / Quiet, all the same
 * skeleton" failure the whole lane exists to refuse; it is here so the collapse
 * path is exercised by a real collapse rather than by a stubbed verdict.
 *
 * No network, no transport, no provider. Every reply in these tests is a string
 * this file produced.
 */
import type { DesignFindingV1 } from '@/lib/automation/studio/evaluators/evaluatorPort';
import type {
  BrandPolicyV1,
  CreativeStudioBriefV1,
  ReferenceBoardV1,
} from '@/lib/automation/studio/contracts';
import type { ReferenceFactsV1 } from '@/lib/automation/studio/references/referenceFacts';
import { DESIGN_COUNCIL_V2, type DesignCouncilKitViewV2 } from '@/lib/automation/studio/council/designCouncilRoles';
import type { DesignCouncilBindingsV2 } from '@/lib/automation/studio/council/designCouncilReply';

export const COUNCIL_BRIEF_DIGEST = '1'.repeat(64);
export const COUNCIL_KIT_DIGEST = '2'.repeat(64);
export const COUNCIL_BOARD_DIGEST = '3'.repeat(64);
export const COUNCIL_SOURCE_DIGEST = '4'.repeat(64);
export const COUNCIL_REFERENCE_DIGEST = '5'.repeat(64);
export const COUNCIL_PREVIEW_DIGEST = '6'.repeat(64);

export const COUNCIL_BINDINGS: DesignCouncilBindingsV2 = Object.freeze({
  brandKitDigest: COUNCIL_KIT_DIGEST,
  briefDigest: COUNCIL_BRIEF_DIGEST,
  referenceBoardDigest: COUNCIL_BOARD_DIGEST,
  source: Object.freeze({ sourceDigest: COUNCIL_SOURCE_DIGEST, sourceRevision: 2 }),
});

export function councilBrief(): CreativeStudioBriefV1 {
  return {
    version: 'creative-studio-v1',
    kind: 'creative-studio-brief',
    objective: 'Open the archive to members',
    audience: 'Lapsed members who once printed here',
    deliverable: 'A2 poster',
    hierarchy: ['Twenty years of work', 'Members only, from March'],
    requiredCopy: ['Every negative, scanned and searchable.', 'Members only, from March.'],
    constraints: ['No stock photography', 'Type must survive a 30 cm read'],
    acceptanceCriteria: ['A member can name the date from across a room'],
  } as CreativeStudioBriefV1;
}

export function councilBrandPolicy(): BrandPolicyV1 {
  return {
    version: 'creative-studio-v1',
    kind: 'brand-policy',
    summary: 'Archive house style',
    allowedColors: ['#1c1d21', '#f6f6f8'],
    allowedFontFamilies: ['Inter'],
    rules: ['Never set the wordmark below 12 mm'],
  } as BrandPolicyV1;
}

export function councilReferenceBoard(): ReferenceBoardV1 {
  return {
    version: 'creative-studio-v1',
    kind: 'reference-board',
    references: [
      { digest: COUNCIL_REFERENCE_DIGEST, role: 'palette', summary: 'Warm contact sheet', width: 1200, height: 800 },
      { digest: 'a'.repeat(64), role: 'typography', summary: 'Grotesk masthead', width: 900, height: 1200 },
      { digest: 'b'.repeat(64), role: 'composition', summary: 'Two-column spread', width: 1600, height: 1000 },
    ],
  } as ReferenceBoardV1;
}

/**
 * A kit as the council reads one.
 *
 * `version`, `kind` and `name` are deliberately absent: the council takes a
 * read-only view, and a fixture that carried the writer's own record would let
 * this test pass while the boundary it stands on quietly moved.
 */
export function councilBrandKit(): DesignCouncilKitViewV2 {
  return {
    colors: [{ slot: 'primary', hex: '#1c1d21' }, { slot: 'surface', hex: '#f6f6f8' }],
    fonts: [{ slot: 'display', family: 'Inter' }],
    typeScale: [{ id: 'headline', sizePm: 800, lineHeightBp: 11_000, trackingBp: -100, weight: 700 }],
    spacingScale: [{ id: 'md', pm: 400 }],
    voice: ['plain-language'],
    doNot: ['no-drop-shadows'],
  };
}

export function councilReferenceFacts(): readonly ReferenceFactsV1[] {
  const base = {
    version: 'reference-facts-v1',
    kind: 'reference-facts',
    width: 1200,
    height: 800,
    aspectBp: 15_000,
    palette: [{ rank: 0, hex: '#7a3b2e', coverageBp: 4_200 }],
    luminance: { meanBp: 4_200, p05Bp: 900, p50Bp: 4_000, p95Bp: 8_800 },
    contrastClass: 'medium',
    warmthBp: 1_800,
    saturation: { meanChromaBp: 2_600, p95ChromaBp: 5_400 },
    saliency: null,
  };
  return Object.freeze([
    { ...base, digest: COUNCIL_REFERENCE_DIGEST, role: 'palette' },
    { ...base, digest: 'a'.repeat(64), role: 'typography' },
    { ...base, digest: 'b'.repeat(64), role: 'composition' },
  ] as unknown as ReferenceFactsV1[]);
}

interface Box { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

/**
 * The four compositions, as geometry.
 *
 * `variation` is `wide` with a different treatment and a different accent token
 * and IDENTICAL frames, so every structural axis reads zero against `wide` and
 * the pair collapses — the point being that the collapse is measured, not
 * declared by the fixture.
 */
const COMPOSITIONS: Readonly<Record<'wide' | 'left' | 'stack' | 'variation', Readonly<{
  image: Box; panel: Box; text: Box; look: 'editorial-contrast' | 'warm-asymmetric' | 'quiet-monochrome';
  accent: 'system-ink-blue' | 'system-deep-teal' | 'system-signal-red';
}>>> = Object.freeze({
  left: Object.freeze({
    accent: 'system-deep-teal',
    image: Object.freeze({ height: 10_000, width: 5_000, x: 0, y: 0 }),
    look: 'warm-asymmetric',
    panel: Object.freeze({ height: 4_000, width: 5_000, x: 5_000, y: 0 }),
    text: Object.freeze({ height: 3_000, width: 4_000, x: 5_300, y: 5_000 }),
  }),
  stack: Object.freeze({
    accent: 'system-signal-red',
    image: Object.freeze({ height: 4_000, width: 10_000, x: 0, y: 6_000 }),
    look: 'quiet-monochrome',
    panel: Object.freeze({ height: 2_000, width: 10_000, x: 0, y: 0 }),
    text: Object.freeze({ height: 3_000, width: 9_000, x: 500, y: 2_500 }),
  }),
  variation: Object.freeze({
    accent: 'system-signal-red',
    image: Object.freeze({ height: 5_000, width: 10_000, x: 0, y: 0 }),
    look: 'quiet-monochrome',
    panel: Object.freeze({ height: 3_000, width: 10_000, x: 0, y: 5_000 }),
    text: Object.freeze({ height: 1_200, width: 6_000, x: 500, y: 8_200 }),
  }),
  wide: Object.freeze({
    accent: 'system-ink-blue',
    image: Object.freeze({ height: 5_000, width: 10_000, x: 0, y: 0 }),
    look: 'editorial-contrast',
    panel: Object.freeze({ height: 3_000, width: 10_000, x: 0, y: 5_000 }),
    text: Object.freeze({ height: 1_200, width: 6_000, x: 500, y: 8_200 }),
  }),
});

export type CouncilCompositionIdV2 = keyof typeof COMPOSITIONS;

/** The seven author-owned specification fields, and not one binding field. */
export function councilSpecBody(composition: CouncilCompositionIdV2): Record<string, unknown> {
  const layout = COMPOSITIONS[composition];
  return JSON.parse(JSON.stringify({
    canvas: { width: 1_200, height: 1_697, artboards: [] },
    grid: null,
    palette: {
      tokens: [
        { id: 'primary', from: { source: 'system', id: layout.accent }, alphaBp: 10_000 },
        { id: 'ink', from: { source: 'system', id: 'system-near-black' }, alphaBp: 10_000 },
        { id: 'surface', from: { source: 'system', id: 'system-near-white' }, alphaBp: 10_000 },
      ],
    },
    typeScale: {
      steps: [
        { id: 'headline', sizePm: 800, lineHeightBp: 11_000, trackingBp: -100, weight: 700, font: { source: 'catalog', id: 'inter' } },
      ],
    },
    background: { kind: 'color', token: 'surface' },
    elements: [
      {
        id: 'hero', kind: 'image', ref: { source: 'document' }, frame: layout.image,
        fit: 'cover', focalPm: null, radiusPm: 0, opacityBp: 10_000, blend: 'normal',
      },
      {
        id: 'panel', kind: 'shape', geometry: 'rect', sides: null, frame: layout.panel,
        radiusPm: 0, fill: { kind: 'solid', token: 'primary', alphaBp: 10_000 },
        stroke: null, opacityBp: 10_000, blend: 'normal',
      },
      {
        id: 'hed', kind: 'text', role: 'headline', frame: layout.text,
        align: 'left', valign: 'top', wrap: 'box', maxLines: 3, opacityBp: 10_000,
        runs: [{ textSource: 'brief-hierarchy-1', authoredText: null, step: 'headline', token: 'ink', weightDelta: 0, italic: false }],
      },
      { id: 'look', kind: 'treatment', look: layout.look, opacityBp: 8_000 },
    ],
    rationale: {
      direction: `A ${composition} composition for the archive opening.`,
      hierarchy: ['hed'],
      risks: [],
    },
  })) as Record<string, unknown>;
}

/** One well-formed reply, as the JSON text a transport would return. */
export function councilReplyText(input: Readonly<{
  role: string;
  title: string;
  composition: CouncilCompositionIdV2;
}>): string {
  return JSON.stringify({
    version: DESIGN_COUNCIL_V2,
    kind: 'design-council-reply',
    role: input.role,
    title: input.title,
    spec: councilSpecBody(input.composition),
  });
}

/**
 * Harness-computed findings for one candidate.
 *
 * Two are on `hed`, one is on the whole composition. That mix is what makes the
 * citation rule testable in both directions: a metric measured on `hed` cannot
 * be cited against `panel`, and a composition-level metric can be cited against
 * either.
 */
export function councilFindings(): readonly DesignFindingV1[] {
  return Object.freeze([
    Object.freeze({
      evaluator: 'contrast', metric: 'wcag-contrast-ratio', elementId: 'hed',
      severity: 'concern', observedBp: 310, targetLoBp: 450, targetHiBp: null, unit: 'contrast-ratio-bp',
    }),
    Object.freeze({
      evaluator: 'small-size-legibility', metric: 'body-size-on-min-edge', elementId: 'hed',
      severity: 'advisory', observedBp: 180, targetLoBp: 220, targetHiBp: null, unit: 'permille',
    }),
    Object.freeze({
      evaluator: 'layout-alignment', metric: 'optical-balance-offset', elementId: null,
      severity: 'advisory', observedBp: 900, targetLoBp: null, targetHiBp: 500, unit: 'permille',
    }),
  ] as unknown as DesignFindingV1[]);
}

export function councilRevisionReplyText(input: Readonly<{
  role: string;
  round: 1 | 2;
  candidateDigest: string;
  disposition: 'support' | 'concern' | 'blocker';
  items: readonly Readonly<{ elementId: string; code: string; evidenceMetric: string | null }>[];
}>): string {
  return JSON.stringify({
    version: DESIGN_COUNCIL_V2,
    kind: 'design-council-revision-request',
    round: input.round,
    role: input.role,
    candidateDigest: input.candidateDigest,
    disposition: input.disposition,
    items: input.items.map((item) => ({ ...item })),
  });
}
