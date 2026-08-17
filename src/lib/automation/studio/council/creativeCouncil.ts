/** Local-only Creative Council V1: no execution, publication, provider, storage, or render capability. */
import {
  CREATIVE_STUDIO_BUDGETS_V1, CREATIVE_STUDIO_V1, digestCreativeStudioArtifactV1,
  parseCreativeDirectionV1, parseDesignCandidateArtifactV1, parseDesignCandidateSpecV1,
  parseDesignCritiqueV1, parseStudioTaskGraphV1,
  type BrandPolicyV1, type CreativeDirectionV1, type CreativeStudioBriefV1,
  type DesignCandidateArtifactV1, type DesignCandidateSpecV1, type DesignCritiqueV1,
  type ReferenceBoardItemV1, type ReferenceBoardV1, type StudioDigest, type StudioRoleV1, type StudioTaskGraphV1,
} from '../contracts';

const freeze = <T,>(value: T): T => Object.freeze(value);
export const CREATIVE_COUNCIL_V1 = 'creative-council-v1' as const;
export const CREATIVE_COUNCIL_ROLES_V1 = freeze(['art-director', 'layout-type', 'image-color', 'brand-accessibility', 'production'] as const satisfies readonly StudioRoleV1[]);
export const CREATIVE_COUNCIL_PRESET_IDS_V1 = freeze(['editorial-focus', 'bold-poster', 'quiet-utility'] as const);
export type CreativeCouncilPresetIdV1 = typeof CREATIVE_COUNCIL_PRESET_IDS_V1[number];
export const CREATIVE_COUNCIL_BUDGETS_V1 = freeze({ maxCandidates: 3, maxCritiqueRounds: 2, maxCritiques: CREATIVE_STUDIO_BUDGETS_V1.maxCritiques, maxTaskNodes: CREATIVE_STUDIO_BUDGETS_V1.maxTasks, maxArtifacts: 3, critiqueTimeoutMs: 5_000 });

export type CreativeCouncilBriefClauseV1 = 'brief.objective' | 'brief.audience' | 'brief.deliverable' | 'brief.hierarchy' | 'brief.required-copy' | 'brief.constraints' | 'brief.acceptance-criteria' | 'brand.summary' | 'brand.rules';
export type CreativeCouncilConfidenceV1 = 'low' | 'medium' | 'high';
export type CreativeCouncilAdvisoryStateV1 = 'ranked' | 'tied' | 'uncertain' | 'blocked';
export interface CreativeCouncilRoleInputV1 {
  readonly version: typeof CREATIVE_COUNCIL_V1; readonly kind: 'creative-council-role-input'; readonly role: StudioRoleV1;
  readonly brief: Readonly<{ readonly objective: string; readonly audience: string; readonly deliverable: string; readonly hierarchy: readonly string[]; readonly requiredCopy: readonly string[]; readonly constraints: readonly string[]; readonly acceptanceCriteria: readonly string[] }>;
  readonly brand: Readonly<{ readonly summary: string; readonly allowedColors: readonly string[]; readonly allowedFontFamilies: readonly string[]; readonly rules: readonly string[] }> | null;
  /** Metadata only: no pixels, branch, source, path, or handle. */
  readonly references: readonly Readonly<Pick<ReferenceBoardItemV1, 'digest' | 'role' | 'summary' | 'width' | 'height'>>[];
}
export interface CreativeCouncilDirectionV1 { readonly version: typeof CREATIVE_COUNCIL_V1; readonly kind: 'creative-council-direction'; readonly presetId: CreativeCouncilPresetIdV1; readonly authoredBy: 'local-system-preset'; readonly direction: CreativeDirectionV1; readonly directionDigest: StudioDigest; readonly evidence: readonly CreativeCouncilBriefClauseV1[]; }
export interface CreativeCouncilCritiqueV1 { readonly version: typeof CREATIVE_COUNCIL_V1; readonly kind: 'creative-council-critique'; readonly round: 1 | 2; readonly role: StudioRoleV1; readonly critique: DesignCritiqueV1; readonly confidence: CreativeCouncilConfidenceV1; /** Only recognised clauses supplied by the critique are retained. */ readonly evidence: readonly CreativeCouncilBriefClauseV1[]; }
export interface CreativeCouncilAdvisoryRankV1 { readonly candidateDigest: StudioDigest; /** Null means tied, uncertain, or blocked—not a fake deterministic order. */ readonly rank: number | null; readonly state: CreativeCouncilAdvisoryStateV1; readonly supportCount: number; readonly concernCount: number; readonly blockerCount: number; }
export interface CreativeCouncilDissentV1 { readonly candidateDigest: StudioDigest; readonly supportingRoles: readonly StudioRoleV1[]; readonly opposingRoles: readonly StudioRoleV1[]; }
export interface CreativeCouncilSynthesisV1 { readonly version: typeof CREATIVE_COUNCIL_V1; readonly kind: 'creative-council-synthesis'; readonly advisoryRanks: readonly CreativeCouncilAdvisoryRankV1[]; readonly dissent: readonly CreativeCouncilDissentV1[]; readonly selection: null; readonly requiresHumanSelection: true; }
export interface CreativeCouncilTaskPlanV1 { readonly graph: StudioTaskGraphV1; readonly directionDigests: readonly StudioDigest[]; }
export interface CreativeCouncilSessionLedgerV1 { readonly __creativeCouncilSessionLedger: unique symbol; }
/** Existing contract implementations may ignore the signal; calls are still raced and bounded locally. */
export interface CreativeCouncilReadOnlyCritiquePortV1 { critique(input: Readonly<{ role: StudioRoleV1; brief: CreativeStudioBriefV1; candidate: DesignCandidateSpecV1; artifact: DesignCandidateArtifactV1; signal: AbortSignal }>): Promise<DesignCritiqueV1 | null>; }
export type CreativeCouncilCritiqueResultV1 = Readonly<{ readonly code: 'completed' | 'cancelled' | 'budget-exhausted' | 'invalid-input'; readonly critiques: readonly CreativeCouncilCritiqueV1[] }>;

interface LedgerState { readonly sessionDigest: StudioDigest; candidateSetDigest: StudioDigest | null; completedRounds: Set<1 | 2>; votes: Set<string>; retained: number; }
const ledgerStates = new WeakMap<CreativeCouncilSessionLedgerV1, LedgerState>();
const ledgersBySession = new Map<StudioDigest, CreativeCouncilSessionLedgerV1>();
function copyStrings(values: readonly string[]): readonly string[] { return freeze([...values]); }
function copyReferences(values: readonly ReferenceBoardItemV1[]): readonly Readonly<Pick<ReferenceBoardItemV1, 'digest' | 'role' | 'summary' | 'width' | 'height'>>[] { return freeze(values.map((reference) => freeze({ digest: reference.digest, role: reference.role, summary: reference.summary, width: reference.width, height: reference.height }))); }
function scopedReferences(role: StudioRoleV1, board: ReferenceBoardV1): readonly ReferenceBoardItemV1[] {
  const allowed: Readonly<Record<StudioRoleV1, readonly ReferenceBoardItemV1['role'][]>> = {
    'art-director': ['mood', 'composition', 'image-treatment', 'avoid'], 'layout-type': ['composition', 'typography', 'avoid'], 'image-color': ['mood', 'palette', 'image-treatment', 'avoid'], 'brand-accessibility': ['palette', 'typography', 'avoid'], production: ['composition', 'typography', 'palette', 'avoid'],
  };
  return board.references.filter((reference) => allowed[role].includes(reference.role));
}
export function createCreativeCouncilRoleInputV1(input: Readonly<{ role: StudioRoleV1; brief: CreativeStudioBriefV1; brandPolicy: BrandPolicyV1 | null; references: ReferenceBoardV1 }>): CreativeCouncilRoleInputV1 {
  const brand = input.brandPolicy === null ? null : freeze({ summary: input.brandPolicy.summary, allowedColors: copyStrings(input.brandPolicy.allowedColors), allowedFontFamilies: copyStrings(input.brandPolicy.allowedFontFamilies), rules: copyStrings(input.brandPolicy.rules) });
  return freeze({ version: CREATIVE_COUNCIL_V1, kind: 'creative-council-role-input', role: input.role, brief: freeze({ objective: input.brief.objective, audience: input.brief.audience, deliverable: input.brief.deliverable, hierarchy: copyStrings(input.brief.hierarchy), requiredCopy: copyStrings(input.brief.requiredCopy), constraints: copyStrings(input.brief.constraints), acceptanceCriteria: copyStrings(input.brief.acceptanceCriteria) }), brand, references: copyReferences(scopedReferences(input.role, input.references)) });
}
function directionTemplate(presetId: CreativeCouncilPresetIdV1, brief: Pick<CreativeStudioBriefV1, 'objective' | 'audience' | 'deliverable' | 'hierarchy' | 'requiredCopy' | 'constraints' | 'acceptanceCriteria'>): Readonly<{ direction: string; rationale: string; evidence: readonly CreativeCouncilBriefClauseV1[] }> {
  const primary = brief.hierarchy[0] ?? brief.objective; const secondary = brief.hierarchy[1] ?? brief.audience;
  switch (presetId) {
    case 'editorial-focus': return freeze({ direction: 'Editorial Focus', rationale: `Use a disciplined reading path from “${primary}” to “${secondary}” for ${brief.deliverable}.`, evidence: freeze(['brief.objective', 'brief.audience', 'brief.hierarchy', 'brief.deliverable']) });
    case 'bold-poster': return freeze({ direction: 'Bold Poster', rationale: `Build a high-contrast focal statement around “${primary}”, then compress supporting information for ${brief.audience}.`, evidence: freeze(['brief.objective', 'brief.audience', 'brief.hierarchy', 'brief.acceptance-criteria']) });
    case 'quiet-utility': return freeze({ direction: 'Quiet Utility', rationale: `Prioritize calm scanning and legible required copy so “${primary}” stays useful across the stated output.`, evidence: freeze(['brief.required-copy', 'brief.constraints', 'brief.acceptance-criteria', 'brief.deliverable']) });
  }
}
/** Exactly three independent local directions. No direction receives peer output. */
export async function planCreativeCouncilDirectionsV1(input: Readonly<{ brief: CreativeStudioBriefV1; brandPolicy: BrandPolicyV1 | null; references: ReferenceBoardV1; signal?: AbortSignal }>): Promise<readonly CreativeCouncilDirectionV1[] | null> {
  if (input.signal?.aborted) return null;
  const projection = createCreativeCouncilRoleInputV1({ role: 'art-director', brief: input.brief, brandPolicy: input.brandPolicy, references: input.references });
  const output: CreativeCouncilDirectionV1[] = [];
  for (const presetId of CREATIVE_COUNCIL_PRESET_IDS_V1) {
    if (input.signal?.aborted) return null;
    const template = directionTemplate(presetId, input.brief);
    const direction = parseCreativeDirectionV1({ version: CREATIVE_STUDIO_V1, kind: 'creative-direction', direction: template.direction, rationale: template.rationale, hierarchy: projection.brief.hierarchy, referenceDigests: projection.references.map((reference) => reference.digest) });
    if (!direction) return null;
    output.push(freeze({ version: CREATIVE_COUNCIL_V1, kind: 'creative-council-direction', presetId, authoredBy: 'local-system-preset', direction, directionDigest: await digestCreativeStudioArtifactV1(direction), evidence: template.evidence }));
  }
  return freeze(output);
}
function expectedElementPreset(direction: CreativeCouncilDirectionV1): DesignCandidateSpecV1['elements'][number]['preset'] { return direction.presetId === 'editorial-focus' ? 'editorial' : direction.presetId === 'bold-poster' ? 'bold' : 'minimal'; }
async function verifyDirections(directions: readonly CreativeCouncilDirectionV1[]): Promise<readonly StudioDigest[] | null> {
  if (directions.length !== 3 || new Set(directions.map((direction) => direction.presetId)).size !== 3) return null;
  const digests: StudioDigest[] = [];
  for (const direction of directions) {
    const parsed = parseCreativeDirectionV1(direction.direction);
    if (!parsed || direction.authoredBy !== 'local-system-preset' || direction.directionDigest !== await digestCreativeStudioArtifactV1(parsed) || parsed.direction !== directionTemplate(direction.presetId, { objective: '', audience: '', deliverable: '', hierarchy: [], requiredCopy: [], constraints: [], acceptanceCriteria: [] }).direction) return null;
    digests.push(direction.directionDigest);
  }
  return freeze(digests);
}
/** Opens (or returns) the one local ledger for this exact safe session digest. */
export function openCreativeCouncilSessionLedgerV1(sessionDigest: StudioDigest): CreativeCouncilSessionLedgerV1 {
  const existing = ledgersBySession.get(sessionDigest); if (existing) return existing;
  const ledger = freeze({}) as CreativeCouncilSessionLedgerV1;
  ledgerStates.set(ledger, { sessionDigest, candidateSetDigest: null, completedRounds: new Set(), votes: new Set(), retained: 0 }); ledgersBySession.set(sessionDigest, ledger); return ledger;
}
export async function createCreativeCouncilTaskPlanV1(input: Readonly<{ directions: readonly CreativeCouncilDirectionV1[]; candidateDigests: readonly StudioDigest[] }>): Promise<CreativeCouncilTaskPlanV1 | null> {
  const directionDigests = await verifyDirections(input.directions);
  if (!directionDigests || input.candidateDigests.length !== 3 || new Set(input.candidateDigests).size !== 3) return null;
  const taskRows = await Promise.all(input.directions.flatMap((direction, index) => [
    Promise.resolve({ task: 'draft-direction' as const, status: 'pending' as const, subjectDigest: direction.directionDigest, dependsOn: [] as StudioDigest[] }),
    Promise.resolve({ task: 'render-candidate' as const, status: 'pending' as const, subjectDigest: input.candidateDigests[index]!, dependsOn: [direction.directionDigest] }),
    digestCreativeStudioArtifactV1({ version: CREATIVE_STUDIO_V1, kind: 'studio-decision', candidateDigest: input.candidateDigests[index]!, rationale: `council-critique-task-${index + 1}`, accepted: false }).then((subjectDigest) => ({ task: 'critique-candidate' as const, status: 'pending' as const, subjectDigest, dependsOn: [input.candidateDigests[index]!] })),
  ]));
  const graph = parseStudioTaskGraphV1({ version: CREATIVE_STUDIO_V1, kind: 'studio-task-graph', tasks: taskRows }); return graph ? freeze({ graph, directionDigests }) : null;
}
function scheduledRoles(round: 1 | 2, candidateIndex: number): readonly StudioRoleV1[] {
  const roundOne: readonly (readonly StudioRoleV1[])[] = [['art-director', 'layout-type'], ['art-director', 'image-color'], ['layout-type', 'brand-accessibility']];
  const roundTwo: readonly (readonly StudioRoleV1[])[] = [['production', 'image-color'], ['production', 'brand-accessibility'], ['art-director', 'layout-type']];
  return (round === 1 ? roundOne : roundTwo)[candidateIndex] ?? [];
}
function isClause(value: string): value is CreativeCouncilBriefClauseV1 { return ['brief.objective', 'brief.audience', 'brief.deliverable', 'brief.hierarchy', 'brief.required-copy', 'brief.constraints', 'brief.acceptance-criteria', 'brand.summary', 'brand.rules'].includes(value); }
function structuredEvidence(critique: DesignCritiqueV1): readonly CreativeCouncilBriefClauseV1[] { return freeze([...new Set(critique.evidence.filter(isClause))]); }
function voteKey(round: 1 | 2, role: StudioRoleV1, candidateDigest: StudioDigest): string { return `${round}:${role}:${candidateDigest}`; }
async function raceCritique(input: Readonly<{ port: CreativeCouncilReadOnlyCritiquePortV1; role: StudioRoleV1; brief: CreativeStudioBriefV1; candidate: DesignCandidateSpecV1; artifact: DesignCandidateArtifactV1; signal?: AbortSignal }>): Promise<Readonly<{ cancelled: boolean; critique: DesignCritiqueV1 | null }>> {
  const controller = new AbortController(); const abort = () => controller.abort(); input.signal?.addEventListener('abort', abort, { once: true }); const timer = setTimeout(abort, CREATIVE_COUNCIL_BUDGETS_V1.critiqueTimeoutMs);
  try {
    const cancelled = new Promise<Readonly<{ cancelled: true; critique: null }>>((resolve) => controller.signal.addEventListener('abort', () => resolve(freeze({ cancelled: true, critique: null })), { once: true }));
    const complete = input.port.critique({ role: input.role, brief: input.brief, candidate: input.candidate, artifact: input.artifact, signal: controller.signal }).then((critique) => freeze({ cancelled: false, critique }));
    return await Promise.race([cancelled, complete]);
  } finally { clearTimeout(timer); input.signal?.removeEventListener('abort', abort); }
}
/** The opaque local ledger, not caller data, remembers exact session rounds and votes. */
export async function runCreativeCouncilCritiqueRoundV1(input: Readonly<{ round: 1 | 2; ledger: CreativeCouncilSessionLedgerV1; brief: CreativeStudioBriefV1; directions: readonly CreativeCouncilDirectionV1[]; candidates: readonly DesignCandidateSpecV1[]; artifacts: readonly DesignCandidateArtifactV1[]; critiquePort: CreativeCouncilReadOnlyCritiquePortV1; signal?: AbortSignal }>): Promise<CreativeCouncilCritiqueResultV1> {
  const state = ledgerStates.get(input.ledger); const directionDigests = await verifyDirections(input.directions);
  if (!state || !directionDigests || input.candidates.length !== 3 || input.artifacts.length !== 3) return freeze({ code: 'invalid-input', critiques: freeze([]) });
  if (input.signal?.aborted) return freeze({ code: 'cancelled', critiques: freeze([]) });
  if (state.completedRounds.has(input.round) || (input.round === 2 && !state.completedRounds.has(1)) || state.retained >= 12) return freeze({ code: 'budget-exhausted', critiques: freeze([]) });
  const candidates = input.candidates.map((candidate) => parseDesignCandidateSpecV1(candidate)); const artifacts = input.artifacts.map((artifact) => parseDesignCandidateArtifactV1(artifact));
  if (candidates.some((candidate) => candidate === null) || artifacts.some((artifact) => artifact === null)) return freeze({ code: 'invalid-input', critiques: freeze([]) });
  const parsedCandidates = candidates as DesignCandidateSpecV1[]; const parsedArtifacts = artifacts as DesignCandidateArtifactV1[]; const candidateDigests = await Promise.all(parsedCandidates.map((candidate) => digestCreativeStudioArtifactV1(candidate)));
  const candidateSetDigest = await digestCreativeStudioArtifactV1({ version: CREATIVE_STUDIO_V1, kind: 'studio-decision', candidateDigest: candidateDigests[0]!, rationale: candidateDigests.join(','), accepted: false });
  if (state.candidateSetDigest !== null && state.candidateSetDigest !== candidateSetDigest) return freeze({ code: 'invalid-input', critiques: freeze([]) });
  if (parsedCandidates.some((candidate, index) => candidate.directionDigest !== directionDigests[index] || candidate.elements.some((element) => element.preset !== expectedElementPreset(input.directions[index]!)) || parsedArtifacts[index]!.candidateDigest !== candidateDigests[index] || parsedArtifacts[index]!.source.sourceDigest !== candidate.source.sourceDigest || parsedArtifacts[index]!.source.sourceRevision !== candidate.source.sourceRevision)) return freeze({ code: 'invalid-input', critiques: freeze([]) });
  state.candidateSetDigest = candidateSetDigest; const completed: CreativeCouncilCritiqueV1[] = [];
  for (let index = 0; index < 3; index += 1) for (const role of scheduledRoles(input.round, index)) {
    const key = voteKey(input.round, role, candidateDigests[index]!); if (state.votes.has(key) || state.retained >= 12) return freeze({ code: 'budget-exhausted', critiques: freeze(completed) });
    const result = await raceCritique({ port: input.critiquePort, role, brief: input.brief, candidate: parsedCandidates[index]!, artifact: parsedArtifacts[index]!, signal: input.signal }); if (result.cancelled) return freeze({ code: 'cancelled', critiques: freeze(completed) });
    const critique = parseDesignCritiqueV1(result.critique); if (!critique || critique.role !== role || critique.candidateDigest !== candidateDigests[index]!) continue;
    state.votes.add(key); state.retained += 1; completed.push(freeze({ version: CREATIVE_COUNCIL_V1, kind: 'creative-council-critique', round: input.round, role, critique, confidence: critique.disposition === 'blocker' ? 'high' : 'medium', evidence: structuredEvidence(critique) }));
  }
  state.completedRounds.add(input.round); return freeze({ code: 'completed', critiques: freeze(completed) });
}
/** Advisory synthesis preserves ties, uncertainty, blockers, and dissent. */
export function synthesizeCreativeCouncilV1(input: Readonly<{ candidateDigests: readonly StudioDigest[]; critiques: readonly CreativeCouncilCritiqueV1[] }>): CreativeCouncilSynthesisV1 | null {
  if (input.candidateDigests.length !== 3 || new Set(input.candidateDigests).size !== 3 || input.critiques.length > 12 || input.critiques.some((critique) => !input.candidateDigests.includes(critique.critique.candidateDigest))) return null;
  const duplicate = new Set<string>(); for (const critique of input.critiques) { const key = voteKey(critique.round, critique.role, critique.critique.candidateDigest); if (duplicate.has(key)) return null; duplicate.add(key); }
  const rows = input.candidateDigests.map((candidateDigest) => { const critiques = input.critiques.filter((critique) => critique.critique.candidateDigest === candidateDigest); const supportCount = critiques.filter((critique) => critique.critique.disposition === 'support').length; const concernCount = critiques.filter((critique) => critique.critique.disposition === 'concern').length; const blockerCount = critiques.filter((critique) => critique.critique.disposition === 'blocker').length; return { candidateDigest, supportCount, concernCount, blockerCount, score: supportCount - concernCount }; });
  const eligible = rows.filter((row) => row.blockerCount === 0 && row.supportCount + row.concernCount > 0); const mayRank = eligible.length > 0 && new Set(eligible.map((row) => row.score)).size === eligible.length; const ordered = mayRank ? [...eligible].sort((left, right) => right.score - left.score) : [];
  const advisoryRanks = freeze(rows.map((row) => { const state: CreativeCouncilAdvisoryStateV1 = row.blockerCount > 0 ? 'blocked' : row.supportCount + row.concernCount === 0 ? 'uncertain' : mayRank ? 'ranked' : 'tied'; return freeze({ candidateDigest: row.candidateDigest, rank: state === 'ranked' ? ordered.findIndex((candidate) => candidate.candidateDigest === row.candidateDigest) + 1 : null, state, supportCount: row.supportCount, concernCount: row.concernCount, blockerCount: row.blockerCount }); }));
  const dissent = freeze(rows.flatMap((row) => { const critiques = input.critiques.filter((critique) => critique.critique.candidateDigest === row.candidateDigest); const supportingRoles = freeze([...new Set(critiques.filter((critique) => critique.critique.disposition === 'support').map((critique) => critique.role))]); const opposingRoles = freeze([...new Set(critiques.filter((critique) => critique.critique.disposition !== 'support').map((critique) => critique.role))]); return supportingRoles.length > 0 && opposingRoles.length > 0 ? [freeze({ candidateDigest: row.candidateDigest, supportingRoles, opposingRoles })] : []; }));
  return freeze({ version: CREATIVE_COUNCIL_V1, kind: 'creative-council-synthesis', advisoryRanks, dissent, selection: null, requiresHumanSelection: true });
}
