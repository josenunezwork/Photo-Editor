/**
 * Local-only Creative Council V1.
 *
 * The council is deliberately a planning and critique surface, never an
 * editor executor. It builds three preset-backed directions from immutable,
 * role-scoped projections; reads candidate previews only through the existing
 * critique port; and returns advisory ranks with dissent. A human selection
 * and the separately reviewed publication activation remain required.
 */
import {
  CREATIVE_STUDIO_BUDGETS_V1,
  CREATIVE_STUDIO_V1,
  digestCreativeStudioArtifactV1,
  parseCreativeDirectionV1,
  parseDesignCandidateArtifactV1,
  parseDesignCandidateSpecV1,
  parseDesignCritiqueV1,
  parseStudioTaskGraphV1,
  type BrandPolicyV1,
  type CreativeDirectionV1,
  type CreativeStudioBriefV1,
  type DesignCandidateArtifactV1,
  type DesignCandidateSpecV1,
  type DesignCritiqueV1,
  type ReferenceBoardItemV1,
  type ReferenceBoardV1,
  type StudioDigest,
  type StudioReadOnlyRoleCritiquePortV1,
  type StudioRoleV1,
  type StudioTaskGraphV1,
} from '../contracts';

const freeze = <T,>(value: T): T => Object.freeze(value);

export const CREATIVE_COUNCIL_V1 = 'creative-council-v1' as const;
export const CREATIVE_COUNCIL_ROLES_V1 = freeze([
  'art-director',
  'layout-type',
  'image-color',
  'brand-accessibility',
  'production',
] as const satisfies readonly StudioRoleV1[]);

/** Immutable, shipped local presets—not model-authored direction ids. */
export const CREATIVE_COUNCIL_PRESET_IDS_V1 = freeze([
  'editorial-focus',
  'bold-poster',
  'quiet-utility',
] as const);
export type CreativeCouncilPresetIdV1 = typeof CREATIVE_COUNCIL_PRESET_IDS_V1[number];

export const CREATIVE_COUNCIL_BUDGETS_V1 = freeze({
  maxCandidates: 3,
  maxCritiqueRounds: 2,
  /** The Studio V1 contract caps retained critiques at twelve. */
  maxCritiques: CREATIVE_STUDIO_BUDGETS_V1.maxCritiques,
  maxTaskNodes: CREATIVE_STUDIO_BUDGETS_V1.maxTasks,
  maxDirectionRationaleChars: 768,
  maxArtifacts: 3,
});

export interface CreativeCouncilCognitionBudgetV1 {
  readonly maxCandidates: number;
  readonly maxCritiqueRounds: number;
  readonly maxCritiques: number;
}

export const CREATIVE_COUNCIL_DEFAULT_COGNITION_BUDGET_V1: Readonly<CreativeCouncilCognitionBudgetV1> = freeze({
  maxCandidates: CREATIVE_COUNCIL_BUDGETS_V1.maxCandidates,
  maxCritiqueRounds: CREATIVE_COUNCIL_BUDGETS_V1.maxCritiqueRounds,
  maxCritiques: CREATIVE_COUNCIL_BUDGETS_V1.maxCritiques,
});

export type CreativeCouncilBriefClauseV1 =
  | 'brief.objective'
  | 'brief.audience'
  | 'brief.deliverable'
  | 'brief.hierarchy'
  | 'brief.required-copy'
  | 'brief.constraints'
  | 'brief.acceptance-criteria'
  | 'brand.summary'
  | 'brand.rules';

export type CreativeCouncilConfidenceV1 = 'low' | 'medium' | 'high';

export interface CreativeCouncilRoleInputV1 {
  readonly version: typeof CREATIVE_COUNCIL_V1;
  readonly kind: 'creative-council-role-input';
  readonly role: StudioRoleV1;
  readonly brief: Readonly<{
    readonly objective: string;
    readonly audience: string;
    readonly deliverable: string;
    readonly hierarchy: readonly string[];
    readonly requiredCopy: readonly string[];
    readonly constraints: readonly string[];
    readonly acceptanceCriteria: readonly string[];
  }>;
  readonly brand: Readonly<{
    readonly summary: string;
    readonly allowedColors: readonly string[];
    readonly allowedFontFamilies: readonly string[];
    readonly rules: readonly string[];
  }> | null;
  /** Metadata-only reference projections. No image bytes, paths, or handles. */
  readonly references: readonly Readonly<Pick<ReferenceBoardItemV1, 'digest' | 'role' | 'summary' | 'width' | 'height'>>[];
}

export interface CreativeCouncilDirectionV1 {
  readonly version: typeof CREATIVE_COUNCIL_V1;
  readonly kind: 'creative-council-direction';
  readonly presetId: CreativeCouncilPresetIdV1;
  readonly authoredBy: 'local-system-preset';
  readonly direction: CreativeDirectionV1;
  readonly directionDigest: StudioDigest;
  readonly evidence: readonly CreativeCouncilBriefClauseV1[];
}

export interface CreativeCouncilCritiqueV1 {
  readonly version: typeof CREATIVE_COUNCIL_V1;
  readonly kind: 'creative-council-critique';
  readonly round: 1 | 2;
  readonly role: StudioRoleV1;
  readonly critique: DesignCritiqueV1;
  readonly confidence: CreativeCouncilConfidenceV1;
  /** Structured evidence is intentionally bounded to brief/brand clauses. */
  readonly evidence: readonly CreativeCouncilBriefClauseV1[];
}

export interface CreativeCouncilAdvisoryRankV1 {
  readonly candidateDigest: StudioDigest;
  readonly rank: number;
  readonly supportCount: number;
  readonly concernCount: number;
  readonly blockerCount: number;
}

export interface CreativeCouncilDissentV1 {
  readonly candidateDigest: StudioDigest;
  readonly supportingRoles: readonly StudioRoleV1[];
  readonly opposingRoles: readonly StudioRoleV1[];
}

export interface CreativeCouncilSynthesisV1 {
  readonly version: typeof CREATIVE_COUNCIL_V1;
  readonly kind: 'creative-council-synthesis';
  readonly advisoryRanks: readonly CreativeCouncilAdvisoryRankV1[];
  readonly dissent: readonly CreativeCouncilDissentV1[];
  /** A rank is advisory evidence only; it never chooses a publication target. */
  readonly selection: null;
  readonly requiresHumanSelection: true;
}

export interface CreativeCouncilTaskPlanV1 {
  readonly graph: StudioTaskGraphV1;
  readonly directionDigests: readonly StudioDigest[];
}

export type CreativeCouncilCritiqueResultV1 =
  | Readonly<{ readonly code: 'completed'; readonly critiques: readonly CreativeCouncilCritiqueV1[] }>
  | Readonly<{ readonly code: 'cancelled'; readonly critiques: readonly CreativeCouncilCritiqueV1[] }>
  | Readonly<{ readonly code: 'budget-exhausted'; readonly critiques: readonly CreativeCouncilCritiqueV1[] }>
  | Readonly<{ readonly code: 'invalid-input'; readonly critiques: readonly CreativeCouncilCritiqueV1[] }>;

function copyStrings(values: readonly string[]): readonly string[] {
  return freeze([...values]);
}

function copyReferences(values: readonly ReferenceBoardItemV1[]): readonly Readonly<Pick<ReferenceBoardItemV1, 'digest' | 'role' | 'summary' | 'width' | 'height'>>[] {
  return freeze(values.map((reference) => freeze({
    digest: reference.digest,
    role: reference.role,
    summary: reference.summary,
    width: reference.width,
    height: reference.height,
  })));
}

function scopedReferences(role: StudioRoleV1, board: ReferenceBoardV1): readonly ReferenceBoardItemV1[] {
  const allowed: Readonly<Record<StudioRoleV1, readonly ReferenceBoardItemV1['role'][]>> = {
    'art-director': ['mood', 'composition', 'image-treatment', 'avoid'],
    'layout-type': ['composition', 'typography', 'avoid'],
    'image-color': ['mood', 'palette', 'image-treatment', 'avoid'],
    'brand-accessibility': ['palette', 'typography', 'avoid'],
    production: ['composition', 'typography', 'palette', 'avoid'],
  };
  return board.references.filter((reference) => allowed[role].includes(reference.role));
}

/**
 * Creates a detached role-safe projection. It has no source binding, preview
 * pixels, candidate branch, provider material, execution port, or authority.
 */
export function createCreativeCouncilRoleInputV1(input: Readonly<{
  role: StudioRoleV1;
  brief: CreativeStudioBriefV1;
  brandPolicy: BrandPolicyV1 | null;
  references: ReferenceBoardV1;
}>): CreativeCouncilRoleInputV1 {
  const { brief, brandPolicy, role, references } = input;
  const brand = brandPolicy === null ? null : freeze({
    summary: brandPolicy.summary,
    allowedColors: copyStrings(brandPolicy.allowedColors),
    allowedFontFamilies: copyStrings(brandPolicy.allowedFontFamilies),
    rules: copyStrings(brandPolicy.rules),
  });
  return freeze({
    version: CREATIVE_COUNCIL_V1,
    kind: 'creative-council-role-input',
    role,
    brief: freeze({
      objective: brief.objective,
      audience: brief.audience,
      deliverable: brief.deliverable,
      hierarchy: copyStrings(brief.hierarchy),
      requiredCopy: copyStrings(brief.requiredCopy),
      constraints: copyStrings(brief.constraints),
      acceptanceCriteria: copyStrings(brief.acceptanceCriteria),
    }),
    brand,
    references: copyReferences(scopedReferences(role, references)),
  });
}

function directionTemplate(
  presetId: CreativeCouncilPresetIdV1,
  input: CreativeCouncilRoleInputV1,
): Readonly<{ direction: string; rationale: string; evidence: readonly CreativeCouncilBriefClauseV1[] }> {
  const primary = input.brief.hierarchy[0] ?? input.brief.objective;
  const secondary = input.brief.hierarchy[1] ?? input.brief.audience;
  switch (presetId) {
    case 'editorial-focus':
      return freeze({
        direction: 'Editorial Focus',
        rationale: `Use a disciplined reading path from “${primary}” to “${secondary}”, with restrained supporting treatment for ${input.brief.deliverable}.`,
        evidence: freeze(['brief.objective', 'brief.audience', 'brief.hierarchy', 'brief.deliverable']),
      });
    case 'bold-poster':
      return freeze({
        direction: 'Bold Poster',
        rationale: `Build a high-contrast focal statement around “${primary}”, then compress supporting information into a confident poster hierarchy for ${input.brief.audience}.`,
        evidence: freeze(['brief.objective', 'brief.audience', 'brief.hierarchy', 'brief.acceptance-criteria']),
      });
    case 'quiet-utility':
      return freeze({
        direction: 'Quiet Utility',
        rationale: `Prioritize calm scanning, legible required copy, and reliable delivery constraints so “${primary}” stays useful across the stated output.`,
        evidence: freeze(['brief.required-copy', 'brief.constraints', 'brief.acceptance-criteria', 'brief.deliverable']),
      });
  }
}

/**
 * Produces exactly three intentionally different, immutable directions. Each
 * template sees only its Art Director projection—not other directions—so a
 * direction cannot be shaped by peer output before the review phase.
 */
export async function planCreativeCouncilDirectionsV1(input: Readonly<{
  brief: CreativeStudioBriefV1;
  brandPolicy: BrandPolicyV1 | null;
  references: ReferenceBoardV1;
  budget?: CreativeCouncilCognitionBudgetV1;
  signal?: AbortSignal;
}>): Promise<readonly CreativeCouncilDirectionV1[] | null> {
  const budget = input.budget ?? CREATIVE_COUNCIL_DEFAULT_COGNITION_BUDGET_V1;
  if (!validBudget(budget) || budget.maxCandidates < CREATIVE_COUNCIL_BUDGETS_V1.maxCandidates || input.signal?.aborted) return null;
  const projection = createCreativeCouncilRoleInputV1({ role: 'art-director', brief: input.brief, brandPolicy: input.brandPolicy, references: input.references });
  const referenceDigests = projection.references.map((reference) => reference.digest);
  const directions: CreativeCouncilDirectionV1[] = [];
  for (const presetId of CREATIVE_COUNCIL_PRESET_IDS_V1) {
    if (input.signal?.aborted) return null;
    const template = directionTemplate(presetId, projection);
    const direction = parseCreativeDirectionV1({
      version: CREATIVE_STUDIO_V1,
      kind: 'creative-direction',
      direction: template.direction,
      rationale: template.rationale,
      hierarchy: input.brief.hierarchy,
      referenceDigests,
    });
    if (!direction) return null;
    directions.push(freeze({
      version: CREATIVE_COUNCIL_V1,
      kind: 'creative-council-direction',
      presetId,
      authoredBy: 'local-system-preset',
      direction,
      directionDigest: await digestCreativeStudioArtifactV1(direction),
      evidence: template.evidence,
    }));
  }
  return freeze(directions);
}

function validBudget(budget: CreativeCouncilCognitionBudgetV1): boolean {
  return Number.isSafeInteger(budget.maxCandidates)
    && Number.isSafeInteger(budget.maxCritiqueRounds)
    && Number.isSafeInteger(budget.maxCritiques)
    && budget.maxCandidates === CREATIVE_COUNCIL_BUDGETS_V1.maxCandidates
    && budget.maxCritiqueRounds >= 1
    && budget.maxCritiqueRounds <= CREATIVE_COUNCIL_BUDGETS_V1.maxCritiqueRounds
    && budget.maxCritiques >= 1
    && budget.maxCritiques <= CREATIVE_COUNCIL_BUDGETS_V1.maxCritiques;
}

/** A compact 3 draft + 3 render + 3 review DAG stays under the V1 task cap. */
export async function createCreativeCouncilTaskPlanV1(input: Readonly<{
  directions: readonly CreativeCouncilDirectionV1[];
  candidateDigests: readonly StudioDigest[];
}>): Promise<CreativeCouncilTaskPlanV1 | null> {
  if (input.directions.length !== CREATIVE_COUNCIL_BUDGETS_V1.maxCandidates || input.candidateDigests.length !== CREATIVE_COUNCIL_BUDGETS_V1.maxCandidates) return null;
  if (new Set(input.candidateDigests).size !== input.candidateDigests.length) return null;
  const directionDigests = input.directions.map((direction) => direction.directionDigest);
  if (new Set(directionDigests).size !== directionDigests.length) return null;
  const tasks = input.directions.flatMap((direction, index) => {
    const candidateDigest = input.candidateDigests[index]!;
    return [
      { task: 'draft-direction', status: 'pending', subjectDigest: direction.directionDigest, dependsOn: [] },
      { task: 'render-candidate', status: 'pending', subjectDigest: candidateDigest, dependsOn: [direction.directionDigest] },
      { task: 'critique-candidate', status: 'pending', subjectDigest: awaitableDigest(candidateDigest, index), dependsOn: [candidateDigest] },
    ];
  });
  // Critique task subjects must be unique from candidate render task subjects;
  // task contracts use digests, so derive a canonical zero-authority task id.
  const resolved = await Promise.all(tasks.map(async (task) => ({ ...task, subjectDigest: await task.subjectDigest })));
  const graph = parseStudioTaskGraphV1({ version: CREATIVE_STUDIO_V1, kind: 'studio-task-graph', tasks: resolved });
  return graph ? freeze({ graph, directionDigests: freeze([...directionDigests]) }) : null;
}

async function awaitableDigest(candidateDigest: StudioDigest, index: number): Promise<StudioDigest> {
  // Candidate ids cannot be reused as critique ids under the closed graph
  // grammar. This digest is a local task token, never an editor target.
  return digestCreativeStudioArtifactV1({
    version: CREATIVE_STUDIO_V1,
    kind: 'studio-decision',
    candidateDigest,
    rationale: `council-critique-task-${index + 1}`,
    accepted: false,
  });
}

function scheduledRoles(round: 1 | 2, candidateIndex: number): readonly StudioRoleV1[] {
  // Two rounds have six opportunities each. Across the whole plan every role
  // participates without retaining more than twelve critiques.
  const schedule: readonly (readonly StudioRoleV1[])[] = round === 1
    ? [
        ['art-director', 'layout-type'],
        ['art-director', 'image-color'],
        ['layout-type', 'brand-accessibility'],
      ]
    : [
        ['production', 'image-color'],
        ['production', 'brand-accessibility'],
        ['art-director', 'layout-type'],
      ];
  return schedule[candidateIndex] ?? [];
}

function structuredEvidence(brief: CreativeStudioBriefV1, critique: DesignCritiqueV1): readonly CreativeCouncilBriefClauseV1[] {
  const has = (needle: string): boolean => critique.evidence.some((item) => item === needle);
  const evidence: CreativeCouncilBriefClauseV1[] = ['brief.acceptance-criteria'];
  if (brief.constraints.length > 0 || has('constraints')) evidence.push('brief.constraints');
  if (brief.hierarchy.length > 0 || has('hierarchy')) evidence.push('brief.hierarchy');
  return freeze([...new Set(evidence)]);
}

/**
 * Calls the existing read-only critique port. It has no render, storage,
 * publication, provider, document, or activation capability. The port sees
 * candidates only after independent direction planning has completed.
 */
export async function runCreativeCouncilCritiqueRoundV1(input: Readonly<{
  round: 1 | 2;
  brief: CreativeStudioBriefV1;
  candidates: readonly DesignCandidateSpecV1[];
  artifacts: readonly DesignCandidateArtifactV1[];
  critiquePort: StudioReadOnlyRoleCritiquePortV1;
  priorCritiques?: readonly CreativeCouncilCritiqueV1[];
  budget?: CreativeCouncilCognitionBudgetV1;
  signal?: AbortSignal;
}>): Promise<CreativeCouncilCritiqueResultV1> {
  const prior = input.priorCritiques ?? [];
  if (!validBudget(input.budget ?? CREATIVE_COUNCIL_DEFAULT_COGNITION_BUDGET_V1) || input.candidates.length !== CREATIVE_COUNCIL_BUDGETS_V1.maxCandidates || input.artifacts.length !== input.candidates.length) return freeze({ code: 'invalid-input', critiques: freeze([]) });
  const budget = input.budget ?? CREATIVE_COUNCIL_DEFAULT_COGNITION_BUDGET_V1;
  if (input.round > budget.maxCritiqueRounds) return freeze({ code: 'budget-exhausted', critiques: freeze([]) });
  const parsedCandidates = input.candidates.map((candidate) => parseDesignCandidateSpecV1(candidate));
  const parsedArtifacts = input.artifacts.map((artifact) => parseDesignCandidateArtifactV1(artifact));
  if (parsedCandidates.some((candidate) => candidate === null) || parsedArtifacts.some((artifact) => artifact === null)) return freeze({ code: 'invalid-input', critiques: freeze([]) });
  const candidates = parsedCandidates as DesignCandidateSpecV1[];
  const artifacts = parsedArtifacts as DesignCandidateArtifactV1[];
  const known = await Promise.all(candidates.map((candidate) => digestCreativeStudioArtifactV1(candidate)));
  if (artifacts.some((artifact, index) => artifact.candidateDigest !== known[index]
    || artifact.source.sourceDigest !== candidates[index]!.source.sourceDigest
    || artifact.source.sourceRevision !== candidates[index]!.source.sourceRevision)) return freeze({ code: 'invalid-input', critiques: freeze([]) });
  const remaining = budget.maxCritiques - prior.length;
  if (remaining <= 0) return freeze({ code: 'budget-exhausted', critiques: freeze([]) });
  const completed: CreativeCouncilCritiqueV1[] = [];
  for (let index = 0; index < candidates.length; index += 1) {
    for (const role of scheduledRoles(input.round, index)) {
      if (input.signal?.aborted) return freeze({ code: 'cancelled', critiques: freeze(completed) });
      if (completed.length >= remaining) return freeze({ code: 'budget-exhausted', critiques: freeze(completed) });
      const critique = await input.critiquePort.critique({ role, brief: input.brief, candidate: candidates[index]!, artifact: artifacts[index]! });
      if (input.signal?.aborted) return freeze({ code: 'cancelled', critiques: freeze(completed) });
      const parsed = parseDesignCritiqueV1(critique);
      if (!parsed || parsed.role !== role || parsed.candidateDigest !== known[index]) continue;
      completed.push(freeze({
        version: CREATIVE_COUNCIL_V1,
        kind: 'creative-council-critique',
        round: input.round,
        role,
        critique: parsed,
        confidence: parsed.disposition === 'blocker' ? 'high' : 'medium',
        evidence: structuredEvidence(input.brief, parsed),
      }));
    }
  }
  return freeze({ code: 'completed', critiques: freeze(completed) });
}

/** Pure advisory synthesis. It ranks evidence but never selects a candidate. */
export function synthesizeCreativeCouncilV1(input: Readonly<{
  candidateDigests: readonly StudioDigest[];
  critiques: readonly CreativeCouncilCritiqueV1[];
}>): CreativeCouncilSynthesisV1 | null {
  if (input.candidateDigests.length !== CREATIVE_COUNCIL_BUDGETS_V1.maxCandidates || new Set(input.candidateDigests).size !== input.candidateDigests.length || input.critiques.length > CREATIVE_COUNCIL_BUDGETS_V1.maxCritiques) return null;
  if (input.critiques.some((critique) => !input.candidateDigests.includes(critique.critique.candidateDigest))) return null;
  const rows = input.candidateDigests.map((candidateDigest) => {
    const critiques = input.critiques.filter((critique) => critique.critique.candidateDigest === candidateDigest);
    const supportCount = critiques.filter((critique) => critique.critique.disposition === 'support').length;
    const concernCount = critiques.filter((critique) => critique.critique.disposition === 'concern').length;
    const blockerCount = critiques.filter((critique) => critique.critique.disposition === 'blocker').length;
    return { candidateDigest, supportCount, concernCount, blockerCount, score: supportCount * 2 - concernCount * 2 - blockerCount * 5 };
  }).sort((left, right) => right.score - left.score || left.candidateDigest.localeCompare(right.candidateDigest));
  const advisoryRanks = freeze(rows.map((row, index) => freeze({ candidateDigest: row.candidateDigest, rank: index + 1, supportCount: row.supportCount, concernCount: row.concernCount, blockerCount: row.blockerCount })));
  const dissent = freeze(input.candidateDigests.flatMap((candidateDigest) => {
    const critiques = input.critiques.filter((critique) => critique.critique.candidateDigest === candidateDigest);
    const supportingRoles = freeze(critiques.filter((critique) => critique.critique.disposition === 'support').map((critique) => critique.role));
    const opposingRoles = freeze(critiques.filter((critique) => critique.critique.disposition !== 'support').map((critique) => critique.role));
    return supportingRoles.length > 0 && opposingRoles.length > 0 ? [freeze({ candidateDigest, supportingRoles, opposingRoles })] : [];
  }));
  return freeze({ version: CREATIVE_COUNCIL_V1, kind: 'creative-council-synthesis', advisoryRanks, dissent, selection: null, requiresHumanSelection: true });
}
