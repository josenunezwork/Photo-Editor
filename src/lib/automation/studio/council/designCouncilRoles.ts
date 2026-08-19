/**
 * The five council roles, their mandates, and the slice of the brief each one
 * sees (DT2).
 *
 * This module is the reason the council's directions can be *independent*
 * rather than three samples of one prompt. If every role received the same
 * brief, the same references and the same instruction, the only source of
 * variation left would be sampling temperature — and three samples of one
 * prompt is precisely the "Editorial / Warm / Quiet, all the same skeleton"
 * failure the Designer Team program exists to delete.
 *
 * Two rules hold the slicing together:
 *
 * 1. **A role sees clause TEXT only for the clauses it owns, and slot COUNTS
 *    for everything else.** That is enough to author a complete specification,
 *    because V2 copy is a *reference* (`textSource: 'brief-required-copy-2'`)
 *    and never a literal — a role can place the second required-copy slot
 *    without ever reading it. So the slices can genuinely differ without any
 *    role being unable to do its job.
 * 2. **Reference scoping is one table, shared with V1.**
 *    `COUNCIL_REFERENCE_ROLE_SCOPE_V2` is imported by `creativeCouncil.ts`'s
 *    `scopedReferences`, so the V1 board filter and the V2 facts filter cannot
 *    drift apart. The V1 filter had no consumer that varied by role until now.
 *
 * Nothing here is model-writable and nothing here parses provider output.
 */
import type { ReferenceFactsV1, ReferenceRoleV1 } from '../references/referenceFacts';
import type { CreativeStudioBriefV1, StudioRoleV1 } from '../contracts';

export const DESIGN_COUNCIL_V2 = 'design-council-v2' as const;

export const DESIGN_COUNCIL_ROLES_V2 = Object.freeze(
  ['art-director', 'layout-type', 'image-color', 'brand-accessibility', 'production'] as const,
) satisfies readonly StudioRoleV1[];

export const DESIGN_COUNCIL_BUDGETS_V2 = Object.freeze({
  /** The north star's council size: default 3, never more than 5. */
  defaultDirections: 3,
  maxDirections: 5,
  minDirections: 1,
  /** Critique rounds, per the declared V1 port and ADR 0041. */
  maxRounds: 2,
  /**
   * Critique turns across every round, matching V1's `maxCritiques`. Five roles
   * reviewing five directions and never themselves is twenty turns, so the cap
   * binds before the fan-out does — which is the point: a council that could
   * spend unboundedly on opinions would be buying authority with budget, and
   * budgets are cost, never authority (ADR 0025).
   */
  maxCritiques: 12,
  maxRevisionItems: 6,
  maxTitleChars: 64,
  /** One corrective re-ask per role, never a second (structuredOutcome's rule). */
  maxAttemptsPerCall: 2,
  maxReplyBytes: 128 * 1024,
});

/**
 * The clause vocabulary a role slice is expressed in. It is deliberately the
 * brief's own field names rather than free-form prose keys, so a projection can
 * be checked field by field in a test.
 */
export type CouncilBriefClauseIdV2 =
  | 'objective' | 'audience' | 'deliverable' | 'hierarchy'
  | 'required-copy' | 'constraints' | 'acceptance-criteria';

export const COUNCIL_BRIEF_CLAUSE_IDS_V2: readonly CouncilBriefClauseIdV2[] = Object.freeze([
  'objective', 'audience', 'deliverable', 'hierarchy',
  'required-copy', 'constraints', 'acceptance-criteria',
]);

/**
 * The read-only view of a brand kit this lane takes.
 *
 * It is declared structurally rather than imported from `brand/brandKit`, and
 * that is a boundary, not a style choice: ADR 0042 says a kit is written by
 * human action only, and `brandAuthorityBoundary.test.ts` enforces it as a
 * property of the import graph — no module a provider response flows through may
 * reach the writer. A brand kit is assignable to this view, so a caller hands
 * one over unchanged; the council simply never holds the type that can also
 * create one.
 */
export interface DesignCouncilKitViewV2 {
  readonly colors: readonly Readonly<{ slot: string; hex: string }>[];
  readonly fonts: readonly Readonly<{ slot: string; family: string }>[];
  readonly typeScale: readonly Readonly<{
    id: string; sizePm: number; lineHeightBp: number; trackingBp: number; weight: number;
  }>[];
  readonly spacingScale: readonly Readonly<{ id: string; pm: number }>[];
  readonly voice: readonly string[];
  readonly doNot: readonly string[];
}

/** Which parts of a brand kit a role is shown. A kit section it cannot use is not sent. */
export type CouncilKitSectionIdV2 = 'colors' | 'fonts' | 'type-scale' | 'spacing' | 'voice' | 'do-not';

export const COUNCIL_KIT_SECTION_IDS_V2: readonly CouncilKitSectionIdV2[] = Object.freeze([
  'colors', 'fonts', 'type-scale', 'spacing', 'voice', 'do-not',
]);

/**
 * The role → reference-role allowlist, moved here from `creativeCouncil.ts:61`
 * so exactly one table exists. V1's `scopedReferences` now imports it.
 */
export const COUNCIL_REFERENCE_ROLE_SCOPE_V2: Readonly<Record<StudioRoleV1, readonly ReferenceRoleV1[]>> = Object.freeze({
  'art-director': Object.freeze(['mood', 'composition', 'image-treatment', 'avoid'] as const),
  'brand-accessibility': Object.freeze(['palette', 'typography', 'avoid'] as const),
  'image-color': Object.freeze(['mood', 'palette', 'image-treatment', 'avoid'] as const),
  'layout-type': Object.freeze(['composition', 'typography', 'avoid'] as const),
  production: Object.freeze(['composition', 'typography', 'palette', 'avoid'] as const),
});

export interface DesignCouncilRoleMandateV2 {
  readonly role: StudioRoleV1;
  /**
   * The harness-authored instruction for this role. A fixed string: it is the
   * only "voice" in the prompt that is not either brief text the operator typed
   * or a measured number, and letting it vary per run would make two councils
   * incomparable for DT8.
   */
  readonly mandate: string;
  readonly briefClauses: readonly CouncilBriefClauseIdV2[];
  readonly kitSections: readonly CouncilKitSectionIdV2[];
  readonly referenceRoles: readonly ReferenceRoleV1[];
  /** Whether this role is shown DT3's measured findings when they exist. */
  readonly seesFindings: boolean;
}

export const DESIGN_COUNCIL_MANDATES_V2: Readonly<Record<StudioRoleV1, DesignCouncilRoleMandateV2>> = Object.freeze({
  'art-director': Object.freeze({
    role: 'art-director',
    mandate: 'Own the idea and the reading order. Decide what the viewer sees first, second and third,'
      + ' and make the composition say the objective before any word is read.',
    briefClauses: Object.freeze(['objective', 'audience', 'deliverable', 'hierarchy', 'required-copy', 'constraints', 'acceptance-criteria'] as const),
    kitSections: Object.freeze(['colors', 'fonts', 'voice', 'do-not'] as const),
    referenceRoles: COUNCIL_REFERENCE_ROLE_SCOPE_V2['art-director'],
    seesFindings: true,
  }),
  'brand-accessibility': Object.freeze({
    role: 'brand-accessibility',
    mandate: 'Own conformance and legibility. Keep every colour and family inside the kit, keep text'
      + ' readable at the stated size, and prefer a duller composition that can be read over a striking one that cannot.',
    briefClauses: Object.freeze(['deliverable', 'constraints', 'acceptance-criteria'] as const),
    kitSections: Object.freeze(['colors', 'fonts', 'type-scale', 'voice', 'do-not'] as const),
    referenceRoles: COUNCIL_REFERENCE_ROLE_SCOPE_V2['brand-accessibility'],
    seesFindings: true,
  }),
  'image-color': Object.freeze({
    role: 'image-color',
    mandate: 'Own palette, treatment and image framing. Build the direction out of colour relationships'
      + ' and how the photograph is cropped, not out of where the text sits.',
    briefClauses: Object.freeze(['objective', 'audience'] as const),
    kitSections: Object.freeze(['colors', 'do-not'] as const),
    referenceRoles: COUNCIL_REFERENCE_ROLE_SCOPE_V2['image-color'],
    seesFindings: true,
  }),
  'layout-type': Object.freeze({
    role: 'layout-type',
    mandate: 'Own grid, measure, type scale and vertical rhythm. Decide the structure first and let the'
      + ' imagery sit inside it, rather than fitting type around a photograph.',
    briefClauses: Object.freeze(['hierarchy', 'required-copy', 'constraints'] as const),
    kitSections: Object.freeze(['fonts', 'type-scale', 'spacing', 'do-not'] as const),
    referenceRoles: COUNCIL_REFERENCE_ROLE_SCOPE_V2['layout-type'],
    seesFindings: true,
  }),
  production: Object.freeze({
    role: 'production',
    mandate: 'Own deliverable fitness. Respect safe areas and the output size, keep the smallest type'
      + ' usable at the stated deliverable, and refuse detail that will not survive the medium.',
    briefClauses: Object.freeze(['deliverable', 'constraints', 'acceptance-criteria'] as const),
    kitSections: Object.freeze(['type-scale', 'spacing', 'do-not'] as const),
    referenceRoles: COUNCIL_REFERENCE_ROLE_SCOPE_V2.production,
    seesFindings: true,
  }),
});

/**
 * The text a role is allowed to read, plus the counts it needs to address the
 * slots it cannot read.
 *
 * `hierarchySlotCount` and `requiredCopySlotCount` are always present, for every
 * role, even when the matching clause text is withheld: a `textSource` names a
 * slot by ordinal, so a role that does not know how many slots exist would
 * author references that cannot resolve. A count is not the copy.
 */
export interface DesignCouncilRoleBriefV2 {
  readonly version: typeof DESIGN_COUNCIL_V2;
  readonly kind: 'design-council-role-brief';
  readonly role: StudioRoleV1;
  readonly mandate: string;
  readonly clauses: readonly CouncilBriefClauseIdV2[];
  readonly objective: string | null;
  readonly audience: string | null;
  readonly deliverable: string | null;
  readonly hierarchy: readonly string[] | null;
  readonly requiredCopy: readonly string[] | null;
  readonly constraints: readonly string[] | null;
  readonly acceptanceCriteria: readonly string[] | null;
  readonly hierarchySlotCount: number;
  readonly requiredCopySlotCount: number;
  readonly kitSections: readonly CouncilKitSectionIdV2[];
  readonly referenceFacts: readonly ReferenceFactsV1[];
}

function textOrNull(clauses: readonly CouncilBriefClauseIdV2[], clause: CouncilBriefClauseIdV2, value: string): string | null {
  return clauses.includes(clause) ? value : null;
}

function listOrNull(
  clauses: readonly CouncilBriefClauseIdV2[],
  clause: CouncilBriefClauseIdV2,
  values: readonly string[],
): readonly string[] | null {
  return clauses.includes(clause) ? Object.freeze([...values]) : null;
}

/**
 * Project one role's view of the brief.
 *
 * Reference facts are filtered by the shared allowlist, so `image-color` never
 * sees a typography reference and `layout-type` never sees a palette one. The
 * filter runs over FACTS (locally measured text), never over pixels.
 */
export function projectDesignCouncilRoleBriefV2(input: Readonly<{
  readonly role: StudioRoleV1;
  readonly brief: CreativeStudioBriefV1;
  readonly referenceFacts: readonly ReferenceFactsV1[];
}>): DesignCouncilRoleBriefV2 {
  const mandate = DESIGN_COUNCIL_MANDATES_V2[input.role];
  const clauses = mandate.briefClauses;
  const allowed = COUNCIL_REFERENCE_ROLE_SCOPE_V2[input.role];
  return Object.freeze({
    version: DESIGN_COUNCIL_V2,
    kind: 'design-council-role-brief' as const,
    role: input.role,
    mandate: mandate.mandate,
    clauses,
    objective: textOrNull(clauses, 'objective', input.brief.objective),
    audience: textOrNull(clauses, 'audience', input.brief.audience),
    deliverable: textOrNull(clauses, 'deliverable', input.brief.deliverable),
    hierarchy: listOrNull(clauses, 'hierarchy', input.brief.hierarchy),
    requiredCopy: listOrNull(clauses, 'required-copy', input.brief.requiredCopy),
    constraints: listOrNull(clauses, 'constraints', input.brief.constraints),
    acceptanceCriteria: listOrNull(clauses, 'acceptance-criteria', input.brief.acceptanceCriteria),
    hierarchySlotCount: input.brief.hierarchy.length,
    requiredCopySlotCount: input.brief.requiredCopy.length,
    kitSections: mandate.kitSections,
    referenceFacts: Object.freeze(input.referenceFacts.filter((facts) => allowed.includes(facts.role))),
  });
}

/**
 * The kit sections a role may read, rendered as text.
 *
 * This is a projection of `describeBrandKitV1`'s content, not a second copy of
 * it: the sections are built from the same kit fields, and a role that may not
 * see fonts genuinely receives no family names. Indices are stated because an
 * index is what `DesignColorSourceV2` and `DesignFontRefV2` name.
 */
export function describeCouncilKitSlicesV2(
  kit: DesignCouncilKitViewV2,
  sections: readonly CouncilKitSectionIdV2[],
): readonly string[] {
  const lines: string[] = [];
  if (sections.includes('colors')) {
    lines.push(`colors: ${kit.colors.map((entry, index) => `index ${index} = ${entry.slot} ${entry.hex}`).join('; ') || 'none'}`);
  }
  if (sections.includes('fonts')) {
    lines.push(`fonts: ${kit.fonts.map((entry, index) => `index ${index} = ${entry.slot} ${entry.family}`).join('; ') || 'none'}`);
  }
  if (sections.includes('type-scale')) {
    lines.push(`type scale: ${kit.typeScale.map((step) => `${step.id} size ${step.sizePm}pm line ${step.lineHeightBp}bp weight ${step.weight} tracking ${step.trackingBp}bp`).join('; ') || 'none'}`);
  }
  if (sections.includes('spacing')) {
    lines.push(`spacing: ${kit.spacingScale.map((step) => `${step.id} = ${step.pm}pm`).join('; ') || 'none'}`);
  }
  if (sections.includes('voice')) lines.push(`voice: ${kit.voice.join(', ') || 'none'}`);
  if (sections.includes('do-not')) lines.push(`do not: ${kit.doNot.join(', ') || 'none'}`);
  return Object.freeze(lines);
}

/**
 * The council roles for a requested size, in a fixed order.
 *
 * Order is by declaration, not by any notion of importance, and it is stable so
 * a two-role council and a three-role council share their first two roles —
 * otherwise a smaller budget would silently change *which* designers were
 * consulted as well as how many.
 */
export function selectDesignCouncilRolesV2(count: number): readonly StudioRoleV1[] | null {
  if (!Number.isSafeInteger(count)
    || count < DESIGN_COUNCIL_BUDGETS_V2.minDirections
    || count > DESIGN_COUNCIL_BUDGETS_V2.maxDirections) return null;
  return Object.freeze(DESIGN_COUNCIL_ROLES_V2.slice(0, count));
}
