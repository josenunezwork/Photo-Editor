/** Local-only Creative Council V1: no execution, publication, provider, storage, or render capability. */
import {
  CREATIVE_STUDIO_BUDGETS_V1, CREATIVE_STUDIO_V1, digestCreativeStudioArtifactV1,
  parseBrandPolicyV1, parseCreativeDirectionV1, parseCreativeStudioBriefV1, parseCreativeStudioSessionV1,
  parseDesignCandidateArtifactV1, parseDesignCandidateSpecV1, parseDesignCritiqueV1, parseReferenceBoardV1, parseStudioTaskGraphV1,
  type BrandPolicyV1, type CreativeDirectionV1, type CreativeStudioBriefV1,
  type DesignCandidateArtifactV1, type DesignCandidateSpecV1, type DesignCritiqueV1,
  type CreativeStudioSessionV1, type ReferenceBoardItemV1, type ReferenceBoardV1, type StudioDigest, type StudioRoleV1, type StudioRuntimeSourceBindingV1, type StudioRuntimeSourceV1, type StudioTaskGraphV1,
} from '@/lib/automation/studio/contracts';
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { projectedCreativeLayoutV1 } from '@/lib/automation/studio/layoutProjection';
import { digestCanonicalJson } from '@/lib/automation/core/digest';
import { AUTOMATION_CORE_BUDGETS } from '@/lib/automation/core/budgets';
import {
  CREATIVE_STUDIO_SYSTEM_PRESETS_V1,
  CREATIVE_STUDIO_SYSTEM_PRESET_IDS_V1,
  type CreativeStudioSystemPresetIdV1,
} from '@/lib/automation/studio/presets';
import { COUNCIL_REFERENCE_ROLE_SCOPE_V2 } from './designCouncilRoles';

const freeze = <T,>(value: T): T => Object.freeze(value);
export const CREATIVE_COUNCIL_V1 = 'creative-council-v1' as const;
export const CREATIVE_COUNCIL_ROLES_V1 = freeze(['art-director', 'layout-type', 'image-color', 'brand-accessibility', 'production'] as const satisfies readonly StudioRoleV1[]);
export const CREATIVE_COUNCIL_PRESET_IDS_V1 = CREATIVE_STUDIO_SYSTEM_PRESET_IDS_V1;
export type CreativeCouncilPresetIdV1 = CreativeStudioSystemPresetIdV1;
export const CREATIVE_COUNCIL_BUDGETS_V1 = freeze({ maxCandidates: 3, maxCritiqueRounds: 2, maxCritiques: CREATIVE_STUDIO_BUDGETS_V1.maxCritiques, maxTaskNodes: CREATIVE_STUDIO_BUDGETS_V1.maxTasks, maxArtifacts: 3, maxLiveSessionsPerSource: 8, maxDirectionRationaleChars: 768, critiqueTimeoutMs: 5_000 });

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
/** Closed provenance union; CS4b adds an arm rather than weakening this one. */
export type CreativeCouncilAuthorshipV1 = 'local-system-preset';
export interface CreativeCouncilDirectionV1 { readonly version: typeof CREATIVE_COUNCIL_V1; readonly kind: 'creative-council-direction'; readonly presetId: CreativeCouncilPresetIdV1; readonly authoredBy: CreativeCouncilAuthorshipV1; /** The exact layout this direction proposes; a candidate may carry no other. */ readonly layoutDigest: StudioDigest; readonly direction: CreativeDirectionV1; readonly directionDigest: StudioDigest; readonly evidence: readonly CreativeCouncilBriefClauseV1[]; }
export interface CreativeCouncilCritiqueV1 { readonly version: typeof CREATIVE_COUNCIL_V1; readonly kind: 'creative-council-critique'; readonly round: 1 | 2; readonly role: StudioRoleV1; readonly critique: DesignCritiqueV1; readonly confidence: CreativeCouncilConfidenceV1; /** Only recognised clauses supplied by the critique are retained. */ readonly evidence: readonly CreativeCouncilBriefClauseV1[]; }
export interface CreativeCouncilAdvisoryRankV1 { readonly candidateDigest: StudioDigest; /** Null means tied, uncertain, or blocked—not a fake deterministic order. */ readonly rank: number | null; readonly state: CreativeCouncilAdvisoryStateV1; readonly supportCount: number; readonly concernCount: number; readonly blockerCount: number; }
export interface CreativeCouncilDissentV1 { readonly candidateDigest: StudioDigest; readonly supportingRoles: readonly StudioRoleV1[]; readonly opposingRoles: readonly StudioRoleV1[]; /** Sticky blockers remain provenance, not a second current opinion. */ readonly stickyBlockerRoles: readonly StudioRoleV1[]; }
export interface CreativeCouncilSynthesisV1 { readonly version: typeof CREATIVE_COUNCIL_V1; readonly kind: 'creative-council-synthesis'; readonly advisoryRanks: readonly CreativeCouncilAdvisoryRankV1[]; readonly dissent: readonly CreativeCouncilDissentV1[]; readonly selection: null; readonly requiresHumanSelection: true; }
export interface CreativeCouncilTaskPlanV1 { readonly graph: StudioTaskGraphV1; readonly directionDigests: readonly StudioDigest[]; }
export interface CreativeCouncilSessionLedgerV1 { readonly __creativeCouncilSessionLedger: unique symbol; }
/** Host-injected, process-local capability for the current exact canvas/source session. */
export interface CreativeCouncilLiveSessionCapabilityV1 { readonly __creativeCouncilLiveSessionCapability: unique symbol; }
/** Existing contract implementations may ignore the signal; calls are still raced and bounded locally. */
export interface CreativeCouncilReadOnlyCritiquePortV1 { critique(input: Readonly<{ role: StudioRoleV1; brief: CreativeStudioBriefV1; candidate: DesignCandidateSpecV1; artifact: DesignCandidateArtifactV1; signal: AbortSignal }>): Promise<DesignCritiqueV1 | null>; }
export type CreativeCouncilCritiqueResultV1 = Readonly<{ readonly code: 'completed' | 'cancelled' | 'failed' | 'budget-exhausted' | 'invalid-input'; readonly critiques: readonly CreativeCouncilCritiqueV1[] }>;

type CouncilRoundState = 'idle' | 'in-flight' | 'completed' | 'cancelled';
interface LiveSessionState { readonly sessionDigest: StudioDigest; readonly generation: number; readonly sourceDigest: StudioDigest; readonly sourceRevision: number; readonly candidateSetDigest: StudioDigest; readonly sourceObject: object; readonly sourceHistoryObject: object; readonly documentReplacementEpoch: number; }
interface LedgerState extends LiveSessionState { readonly votes: Set<string>; readonly rounds: Map<1 | 2, CouncilRoundState>; readonly controllers: Set<AbortController>; spent: number; closed: boolean; }
const ledgerStates = new WeakMap<CreativeCouncilSessionLedgerV1, LedgerState>();
const liveSessionStates = new WeakMap<CreativeCouncilLiveSessionCapabilityV1, LiveSessionState>();
const liveSessionsBySource = new WeakMap<object, Map<string, CreativeCouncilLiveSessionCapabilityV1>>();
const ledgersByLiveSession = new WeakMap<CreativeCouncilLiveSessionCapabilityV1, CreativeCouncilSessionLedgerV1>();
function copyStrings(values: readonly string[]): readonly string[] { return freeze([...values]); }
function copyReferences(values: readonly ReferenceBoardItemV1[]): readonly Readonly<Pick<ReferenceBoardItemV1, 'digest' | 'role' | 'summary' | 'width' | 'height'>>[] { return freeze(values.map((reference) => freeze({ digest: reference.digest, role: reference.role, summary: reference.summary, width: reference.width, height: reference.height }))); }
/**
 * The allowlist lives in `designCouncilRoles.ts` (DT2) so exactly one table
 * exists. Until DT2 there was no consumer that varied by role, and a second copy
 * would have been free to drift the moment one of the two grew a role.
 */
function scopedReferences(role: StudioRoleV1, board: ReferenceBoardV1): readonly ReferenceBoardItemV1[] {
  const allowed = COUNCIL_REFERENCE_ROLE_SCOPE_V2[role];
  return board.references.filter((reference) => allowed.includes(reference.role));
}
export function createCreativeCouncilRoleInputV1(input: Readonly<{ role: StudioRoleV1; brief: CreativeStudioBriefV1; brandPolicy: BrandPolicyV1 | null; references: ReferenceBoardV1 }>): CreativeCouncilRoleInputV1 {
  const brand = input.brandPolicy === null ? null : freeze({ summary: input.brandPolicy.summary, allowedColors: copyStrings(input.brandPolicy.allowedColors), allowedFontFamilies: copyStrings(input.brandPolicy.allowedFontFamilies), rules: copyStrings(input.brandPolicy.rules) });
  return freeze({ version: CREATIVE_COUNCIL_V1, kind: 'creative-council-role-input', role: input.role, brief: freeze({ objective: input.brief.objective, audience: input.brief.audience, deliverable: input.brief.deliverable, hierarchy: copyStrings(input.brief.hierarchy), requiredCopy: copyStrings(input.brief.requiredCopy), constraints: copyStrings(input.brief.constraints), acceptanceCriteria: copyStrings(input.brief.acceptanceCriteria) }), brand, references: copyReferences(scopedReferences(input.role, input.references)) });
}
function directionTemplate(presetId: CreativeCouncilPresetIdV1, brief: Pick<CreativeStudioBriefV1, 'objective' | 'audience' | 'deliverable' | 'hierarchy' | 'requiredCopy' | 'constraints' | 'acceptanceCriteria'>): Readonly<{ direction: string; rationale: string; evidence: readonly CreativeCouncilBriefClauseV1[] }> {
  const primary = brief.hierarchy[0] ?? brief.objective; const secondary = brief.hierarchy[1] ?? brief.audience;
  switch (presetId) {
    case 'editorial-hero': return freeze({ direction: 'Editorial Signal', rationale: `Use a disciplined reading path from “${primary}” to “${secondary}” for ${brief.deliverable}.`, evidence: freeze(['brief.objective', 'brief.audience', 'brief.hierarchy', 'brief.deliverable']) });
    case 'asymmetric-poster': return freeze({ direction: 'Expressive Color', rationale: `Build a high-contrast focal statement around “${primary}”, then compress supporting information for ${brief.audience}.`, evidence: freeze(['brief.objective', 'brief.audience', 'brief.hierarchy', 'brief.acceptance-criteria']) });
    case 'minimal-quote': return freeze({ direction: 'Quiet Precision', rationale: `Prioritize calm scanning and legible required copy so “${primary}” stays useful across the stated output.`, evidence: freeze(['brief.required-copy', 'brief.constraints', 'brief.acceptance-criteria', 'brief.deliverable']) });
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
    if (!direction || template.rationale.length > CREATIVE_COUNCIL_BUDGETS_V1.maxDirectionRationaleChars) return null;
    const layoutDigest = await digestCreativeStudioArtifactV1(CREATIVE_STUDIO_SYSTEM_PRESETS_V1[presetId].layout);
    output.push(freeze({ version: CREATIVE_COUNCIL_V1, kind: 'creative-council-direction', presetId, authoredBy: 'local-system-preset', layoutDigest, direction, directionDigest: await digestCreativeStudioArtifactV1(direction), evidence: template.evidence }));
  }
  return freeze(output);
}
/**
 * Anti-forgery binding between a direction and its candidate.
 *
 * This replaces the former per-direction allowlist over the element look-token
 * vocabulary. That allowlist could not survive authored layouts — it pinned the
 * admissible tokens to a built-in preset id, so any layout that was not one of
 * the three was refused here even after the compiler admitted it. What it was
 * really buying is preserved and strengthened: a candidate must carry exactly
 * the layout its direction proposed, checked by digest over parsed data, so a
 * layout cannot be swapped in behind a direction's rationale.
 */
function candidateBindsDirectionLayout(direction: CreativeCouncilDirectionV1, candidateLayoutDigest: StudioDigest): boolean {
  return typeof direction.layoutDigest === 'string' && direction.layoutDigest === candidateLayoutDigest;
}
/**
 * The other half of that binding: the candidate's pixel elements must be the
 * exact projection of the layout it carries.
 *
 * Binding the layout by digest alone leaves `spec.elements` unconstrained here,
 * and the council gates paths — live session, ledger, critique rounds — that
 * have no compiler behind them and that hand `material.candidates[index]`,
 * elements included, to an external critique port. So the same projection rule
 * the compiler verifies is applied here, from the one shared definition.
 */
function candidateElementsProjectItsLayout(candidate: DesignCandidateSpecV1): boolean {
  return projectedCreativeLayoutV1(candidate) !== null;
}
/**
 * Refuses a forged direction set.
 *
 * Verification is per provenance arm. Exactly one arm exists today —
 * `local-system-preset` — and it is regenerable by construction, so the arm
 * verifies by regenerating the set locally and requiring exact equality,
 * including the proposed `layoutDigest`. Widening this gate is CS4b's job and
 * needs a second, independently validated arm; loosening it here would remove
 * the only thing standing between a caller-supplied direction and the board.
 */
async function verifyDirections(directions: readonly CreativeCouncilDirectionV1[], brief: CreativeStudioBriefV1, brandPolicy: BrandPolicyV1 | null, references: ReferenceBoardV1): Promise<readonly StudioDigest[] | null> {
  const expected = await planCreativeCouncilDirectionsV1({ brief, brandPolicy, references });
  if (!expected || directions.length !== 3 || expected.length !== directions.length) return null;
  for (let index = 0; index < expected.length; index += 1) {
    const actual = directions[index]!; const local = expected[index]!;
    const wrapper = readExactDataRecord(actual, { required: ['version', 'kind', 'presetId', 'authoredBy', 'layoutDigest', 'direction', 'directionDigest', 'evidence'] });
    if (!wrapper || actual.version !== CREATIVE_COUNCIL_V1 || actual.kind !== 'creative-council-direction') return null;
    switch (actual.authoredBy) {
      case 'local-system-preset':
        if (actual.presetId !== local.presetId || actual.layoutDigest !== local.layoutDigest || actual.directionDigest !== local.directionDigest || JSON.stringify(actual.direction) !== JSON.stringify(local.direction) || JSON.stringify(actual.evidence) !== JSON.stringify(local.evidence) || await digestCreativeStudioArtifactV1(actual.direction) !== local.directionDigest) return null;
        break;
      default: return null;
    }
  }
  return freeze(expected.map((direction) => direction.directionDigest));
}
async function candidateSetDigestV1(candidateDigests: readonly StudioDigest[]): Promise<StudioDigest> {
  return digestCanonicalJson({ version: CREATIVE_COUNCIL_V1, kind: 'creative-council-candidate-set', candidateDigests }, AUTOMATION_CORE_BUDGETS.parser, { domain: CREATIVE_COUNCIL_V1 });
}
async function councilTaskSubjectDigestV1(candidateDigest: StudioDigest, task: 'critique-candidate'): Promise<StudioDigest> {
  return digestCanonicalJson({ version: CREATIVE_COUNCIL_V1, kind: 'creative-council-task-subject', task, candidateDigest }, AUTOMATION_CORE_BUDGETS.parser, { domain: CREATIVE_COUNCIL_V1 });
}
interface ValidatedCouncilMaterialV1 { readonly session: CreativeStudioSessionV1; readonly brief: CreativeStudioBriefV1; readonly brand: BrandPolicyV1 | null; readonly references: ReferenceBoardV1; readonly directions: readonly CreativeCouncilDirectionV1[]; readonly candidates: readonly DesignCandidateSpecV1[]; readonly candidateDigests: readonly StudioDigest[]; readonly candidateSetDigest: StudioDigest; readonly sessionDigest: StudioDigest; }
async function validateCouncilMaterialV1(input: Readonly<{ session: CreativeStudioSessionV1; brief: CreativeStudioBriefV1; brandPolicy: BrandPolicyV1 | null; references: ReferenceBoardV1; directions: readonly CreativeCouncilDirectionV1[]; candidates: readonly DesignCandidateSpecV1[] }>): Promise<ValidatedCouncilMaterialV1 | null> {
  const session = parseCreativeStudioSessionV1(input.session);
  const brief = parseCreativeStudioBriefV1(input.brief); const brand = input.brandPolicy === null ? null : parseBrandPolicyV1(input.brandPolicy); const references = parseReferenceBoardV1(input.references);
  if (!session || !brief || !references || (input.brandPolicy !== null && brand === null) || session.phase !== 'review' || input.candidates.length !== 3) return null;
  const directionDigests = await verifyDirections(input.directions, brief, brand, references); if (!directionDigests) return null;
  const candidates = input.candidates.map((candidate) => parseDesignCandidateSpecV1(candidate));
  if (candidates.some((candidate) => candidate === null)) return null;
  const parsed = candidates as DesignCandidateSpecV1[]; const candidateDigests = await Promise.all(parsed.map((candidate) => digestCreativeStudioArtifactV1(candidate))); const layoutDigests = await Promise.all(parsed.map((candidate) => digestCreativeStudioArtifactV1(candidate.layout))); const briefDigest = await digestCreativeStudioArtifactV1(brief); const brandDigest = brand === null ? null : await digestCreativeStudioArtifactV1(brand); const referenceDigest = await digestCreativeStudioArtifactV1(references);
  if (session.briefDigest !== briefDigest || candidateDigests.some((digest, index) => digest !== session.candidateDigests[index]) || parsed.some((candidate, index) => candidate.briefDigest !== briefDigest || candidate.brandPolicyDigest !== brandDigest || candidate.referenceBoardDigest !== referenceDigest || candidate.source.sourceDigest !== session.source.sourceDigest || candidate.source.sourceRevision !== session.source.sourceRevision || candidate.directionDigest !== directionDigests[index] || !candidateBindsDirectionLayout(input.directions[index]!, layoutDigests[index]!) || !candidateElementsProjectItsLayout(candidate))) return null;
  return freeze({ session, brief, brand, references, directions: freeze([...input.directions]), candidates: freeze(parsed), candidateDigests: freeze(candidateDigests), candidateSetDigest: await candidateSetDigestV1(candidateDigests), sessionDigest: await digestCreativeStudioArtifactV1(session) });
}
/** Registers the host's exact live source capability. No public token constructor exists. */
function runtimeMatchesSession(runtime: StudioRuntimeSourceV1 | null, session: CreativeStudioSessionV1): runtime is StudioRuntimeSourceV1 {
  return runtime !== null && runtime.source.sourceDigest === session.source.sourceDigest && runtime.source.sourceRevision === session.source.sourceRevision && runtime.generation === session.generation;
}
function sameRuntimeWitness(left: StudioRuntimeSourceV1, right: StudioRuntimeSourceV1): boolean {
  return left.sourceObject === right.sourceObject && left.sourceHistoryObject === right.sourceHistoryObject && left.documentReplacementEpoch === right.documentReplacementEpoch;
}
function stateMatchesRuntimeWitness(state: LiveSessionState, runtime: StudioRuntimeSourceV1): boolean {
  return state.sourceObject === runtime.sourceObject && state.sourceHistoryObject === runtime.sourceHistoryObject && state.documentReplacementEpoch === runtime.documentReplacementEpoch;
}
export async function registerCreativeCouncilLiveSessionV1(input: Readonly<{ runtime: StudioRuntimeSourceBindingV1; session: CreativeStudioSessionV1; brief: CreativeStudioBriefV1; brandPolicy: BrandPolicyV1 | null; references: ReferenceBoardV1; directions: readonly CreativeCouncilDirectionV1[]; candidates: readonly DesignCandidateSpecV1[] }>): Promise<CreativeCouncilLiveSessionCapabilityV1 | null> {
  const material = await validateCouncilMaterialV1(input); if (!material) return null;
  const current = input.runtime.readCurrentSource(); if (!runtimeMatchesSession(input.runtime, material.session) || !runtimeMatchesSession(current, material.session) || !sameRuntimeWitness(current, input.runtime)) return null;
  let registry = liveSessionsBySource.get(input.runtime.sourceObject); if (!registry) { registry = new Map(); liveSessionsBySource.set(input.runtime.sourceObject, registry); }
  const key = `${material.session.source.sourceDigest}:${material.session.source.sourceRevision}:${material.candidateSetDigest}`;
  const existing = registry.get(key); if (existing) { const state = liveSessionStates.get(existing); return state && stateMatchesRuntimeWitness(state, input.runtime) && stateMatchesRuntimeWitness(state, current) ? existing : null; }
  if (registry.size >= CREATIVE_COUNCIL_BUDGETS_V1.maxLiveSessionsPerSource) return null;
  const capability = freeze({}) as CreativeCouncilLiveSessionCapabilityV1;
  liveSessionStates.set(capability, { sessionDigest: material.sessionDigest, generation: material.session.generation, sourceDigest: material.session.source.sourceDigest, sourceRevision: material.session.source.sourceRevision, candidateSetDigest: material.candidateSetDigest, sourceObject: input.runtime.sourceObject, sourceHistoryObject: input.runtime.sourceHistoryObject, documentReplacementEpoch: input.runtime.documentReplacementEpoch }); registry.set(key, capability); return capability;
}
/** Opens one ledger only from a registered exact live-session capability. */
export async function openCreativeCouncilSessionLedgerV1(input: Readonly<{ runtime: StudioRuntimeSourceBindingV1; liveSession: CreativeCouncilLiveSessionCapabilityV1; session: CreativeStudioSessionV1; brief: CreativeStudioBriefV1; brandPolicy: BrandPolicyV1 | null; references: ReferenceBoardV1; directions: readonly CreativeCouncilDirectionV1[]; candidates: readonly DesignCandidateSpecV1[] }>): Promise<CreativeCouncilSessionLedgerV1 | null> {
  const material = await validateCouncilMaterialV1(input); const live = liveSessionStates.get(input.liveSession);
  const current = input.runtime.readCurrentSource();
  if (!material || !live || !runtimeMatchesSession(input.runtime, material.session) || !runtimeMatchesSession(current, material.session) || !sameRuntimeWitness(current, input.runtime) || !stateMatchesRuntimeWitness(live, input.runtime) || !stateMatchesRuntimeWitness(live, current) || live.sessionDigest !== material.sessionDigest || live.generation !== material.session.generation || live.sourceDigest !== material.session.source.sourceDigest || live.sourceRevision !== material.session.source.sourceRevision || live.candidateSetDigest !== material.candidateSetDigest) return null;
  const existing = ledgersByLiveSession.get(input.liveSession); if (existing) { const state = ledgerStates.get(existing); return state && stateMatchesRuntimeWitness(state, input.runtime) && stateMatchesRuntimeWitness(state, current) ? existing : null; }
  const ledger = freeze({}) as CreativeCouncilSessionLedgerV1;
  ledgerStates.set(ledger, { ...live, votes: new Set(), rounds: new Map([[1, 'idle'], [2, 'idle']]), controllers: new Set(), spent: 0, closed: false }); ledgersByLiveSession.set(input.liveSession, ledger); return ledger;
}
/** Terminal tombstone: it cancels any in-flight round but never deletes budget state. */
export function closeCreativeCouncilSessionLedgerV1(ledger: CreativeCouncilSessionLedgerV1): boolean {
  const state = ledgerStates.get(ledger); if (!state || state.closed) return false;
  state.closed = true; for (const controller of state.controllers) controller.abort(); for (const round of [1, 2] as const) if (state.rounds.get(round) === 'in-flight') state.rounds.set(round, 'cancelled'); return true;
}
export async function createCreativeCouncilTaskPlanV1(input: Readonly<{ directions: readonly CreativeCouncilDirectionV1[]; candidates: readonly DesignCandidateSpecV1[]; brief: CreativeStudioBriefV1; brandPolicy: BrandPolicyV1 | null; references: ReferenceBoardV1 }>): Promise<CreativeCouncilTaskPlanV1 | null> {
  const brief = parseCreativeStudioBriefV1(input.brief); const brand = input.brandPolicy === null ? null : parseBrandPolicyV1(input.brandPolicy); const references = parseReferenceBoardV1(input.references);
  const directionDigests = brief && references ? await verifyDirections(input.directions, brief, brand, references) : null;
  const candidates = input.candidates.map((candidate) => parseDesignCandidateSpecV1(candidate)); const briefDigest = brief ? await digestCreativeStudioArtifactV1(brief) : null; const brandDigest = brand === null ? null : await digestCreativeStudioArtifactV1(brand); const referenceDigest = references ? await digestCreativeStudioArtifactV1(references) : null;
  if (!directionDigests || !briefDigest || !referenceDigest || (input.brandPolicy !== null && brand === null) || candidates.some((candidate) => candidate === null)) return null;
  const parsedCandidates = candidates as DesignCandidateSpecV1[]; const candidateDigests = await Promise.all(parsedCandidates.map((candidate) => digestCreativeStudioArtifactV1(candidate))); const planLayoutDigests = await Promise.all(parsedCandidates.map((candidate) => digestCreativeStudioArtifactV1(candidate.layout)));
  if (new Set(candidateDigests).size !== 3 || parsedCandidates.some((candidate, index) => candidate.briefDigest !== briefDigest || candidate.brandPolicyDigest !== brandDigest || candidate.referenceBoardDigest !== referenceDigest || candidate.directionDigest !== directionDigests[index] || !candidateBindsDirectionLayout(input.directions[index]!, planLayoutDigests[index]!) || !candidateElementsProjectItsLayout(candidate))) return null;
  const taskRows = await Promise.all(input.directions.flatMap((direction, index) => [
    Promise.resolve({ task: 'draft-direction' as const, status: 'pending' as const, subjectDigest: direction.directionDigest, dependsOn: [] as StudioDigest[] }),
    Promise.resolve({ task: 'render-candidate' as const, status: 'pending' as const, subjectDigest: candidateDigests[index]!, dependsOn: [direction.directionDigest] }),
    councilTaskSubjectDigestV1(candidateDigests[index]!, 'critique-candidate').then((subjectDigest) => ({ task: 'critique-candidate' as const, status: 'pending' as const, subjectDigest, dependsOn: [candidateDigests[index]!] })),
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
function canonicalStableEvidence(evidence: readonly CreativeCouncilBriefClauseV1[]): readonly CreativeCouncilBriefClauseV1[] { return freeze([...evidence].sort()); }
function voteKey(round: 1 | 2, role: StudioRoleV1, candidateDigest: StudioDigest): string { return `${round}:${role}:${candidateDigest}`; }
async function raceCritique(input: Readonly<{ port: CreativeCouncilReadOnlyCritiquePortV1; role: StudioRoleV1; brief: CreativeStudioBriefV1; candidate: DesignCandidateSpecV1; artifact: DesignCandidateArtifactV1; controllers: Set<AbortController>; signal?: AbortSignal }>): Promise<Readonly<{ cancelled: boolean; failed: boolean; critique: DesignCritiqueV1 | null }>> {
  const controller = new AbortController(); input.controllers.add(controller); const abort = () => controller.abort(); input.signal?.addEventListener('abort', abort, { once: true }); const timer = setTimeout(abort, CREATIVE_COUNCIL_BUDGETS_V1.critiqueTimeoutMs);
  try {
    const cancelled = new Promise<Readonly<{ cancelled: true; failed: false; critique: null }>>((resolve) => controller.signal.addEventListener('abort', () => resolve(freeze({ cancelled: true, failed: false, critique: null })), { once: true }));
    const complete = Promise.resolve().then(() => input.port.critique({ role: input.role, brief: input.brief, candidate: input.candidate, artifact: input.artifact, signal: controller.signal })).then((critique) => freeze({ cancelled: false, failed: false, critique }), () => freeze({ cancelled: false, failed: true, critique: null }));
    return await Promise.race([cancelled, complete]);
  } finally { clearTimeout(timer); input.signal?.removeEventListener('abort', abort); input.controllers.delete(controller); }
}
/** The opaque local ledger, not caller data, remembers exact session rounds and votes. */
export async function runCreativeCouncilCritiqueRoundV1(input: Readonly<{ round: 1 | 2; runtime: StudioRuntimeSourceBindingV1; ledger: CreativeCouncilSessionLedgerV1; liveSession: CreativeCouncilLiveSessionCapabilityV1; session: CreativeStudioSessionV1; brief: CreativeStudioBriefV1; brandPolicy: BrandPolicyV1 | null; references: ReferenceBoardV1; directions: readonly CreativeCouncilDirectionV1[]; candidates: readonly DesignCandidateSpecV1[]; artifacts: readonly DesignCandidateArtifactV1[]; critiquePort: CreativeCouncilReadOnlyCritiquePortV1; signal?: AbortSignal }>): Promise<CreativeCouncilCritiqueResultV1> {
  const state = ledgerStates.get(input.ledger); const live = liveSessionStates.get(input.liveSession); const material = await validateCouncilMaterialV1(input); const artifacts = input.artifacts.map((artifact) => parseDesignCandidateArtifactV1(artifact));
  if (!state || !live || !material || artifacts.some((artifact) => artifact === null) || input.artifacts.length !== 3) return freeze({ code: 'invalid-input', critiques: freeze([]) });
  const parsedArtifacts = artifacts as DesignCandidateArtifactV1[];
  const current = input.runtime.readCurrentSource();
  if (!runtimeMatchesSession(input.runtime, material.session) || !runtimeMatchesSession(current, material.session) || !sameRuntimeWitness(current, input.runtime) || !stateMatchesRuntimeWitness(state, input.runtime) || !stateMatchesRuntimeWitness(state, current) || !stateMatchesRuntimeWitness(live, input.runtime) || !stateMatchesRuntimeWitness(live, current) || state.sessionDigest !== material.sessionDigest || state.generation !== material.session.generation || state.candidateSetDigest !== material.candidateSetDigest || live.sessionDigest !== material.sessionDigest || live.generation !== material.session.generation || live.candidateSetDigest !== material.candidateSetDigest || material.candidates.some((candidate, index) => parsedArtifacts[index]!.candidateDigest !== material.candidateDigests[index] || parsedArtifacts[index]!.source.sourceDigest !== candidate.source.sourceDigest || parsedArtifacts[index]!.source.sourceRevision !== candidate.source.sourceRevision)) return freeze({ code: 'invalid-input', critiques: freeze([]) });
  if (state.closed) return freeze({ code: 'budget-exhausted', critiques: freeze([]) });
  if (input.signal?.aborted) return freeze({ code: 'cancelled', critiques: freeze([]) });
  const roundState = state.rounds.get(input.round); const priorState = state.rounds.get(1); const slots = material.candidateDigests.flatMap((candidateDigest, index) => scheduledRoles(input.round, index).map((role) => voteKey(input.round, role, candidateDigest)));
  // Reservation is synchronous and happens before the first await/port dispatch.
  if (roundState !== 'idle' || (input.round === 2 && priorState !== 'completed' && priorState !== 'cancelled') || state.spent + slots.length > CREATIVE_COUNCIL_BUDGETS_V1.maxCritiques || slots.some((slot) => state.votes.has(slot))) return freeze({ code: 'budget-exhausted', critiques: freeze([]) });
  state.rounds.set(input.round, 'in-flight'); for (const slot of slots) state.votes.add(slot); state.spent += slots.length;
  const completed: CreativeCouncilCritiqueV1[] = [];
  for (let index = 0; index < 3; index += 1) for (const role of scheduledRoles(input.round, index)) {
    const result = await raceCritique({ port: input.critiquePort, role, brief: material.brief, candidate: material.candidates[index]!, artifact: parsedArtifacts[index]!, controllers: state.controllers, signal: input.signal });
    const after = input.runtime.readCurrentSource();
    if (!runtimeMatchesSession(input.runtime, material.session) || !runtimeMatchesSession(after, material.session) || !sameRuntimeWitness(after, input.runtime) || !stateMatchesRuntimeWitness(state, input.runtime) || !stateMatchesRuntimeWitness(state, after) || !stateMatchesRuntimeWitness(live, input.runtime) || !stateMatchesRuntimeWitness(live, after)) { for (const controller of state.controllers) controller.abort(); state.rounds.set(input.round, 'cancelled'); return freeze({ code: 'failed', critiques: freeze(completed) }); }
    if (state.closed || state.rounds.get(input.round) !== 'in-flight') return freeze({ code: 'cancelled', critiques: freeze(completed) });
    if (result.cancelled) { state.rounds.set(input.round, 'cancelled'); return freeze({ code: 'cancelled', critiques: freeze(completed) }); }
    if (result.failed) { state.rounds.set(input.round, 'cancelled'); return freeze({ code: 'failed', critiques: freeze(completed) }); }
    const critique = parseDesignCritiqueV1(result.critique); if (!critique || critique.role !== role || critique.candidateDigest !== material.candidateDigests[index]!) continue;
    const evidence = structuredEvidence(critique); const sanitized = freeze({ ...critique, evidence });
    completed.push(freeze({ version: CREATIVE_COUNCIL_V1, kind: 'creative-council-critique', round: input.round, role, critique: sanitized, confidence: sanitized.disposition === 'blocker' ? 'high' : 'medium', evidence }));
  }
  state.rounds.set(input.round, 'completed'); return freeze({ code: 'completed', critiques: freeze(completed) });
}
/** Advisory synthesis preserves ties, uncertainty, blockers, and dissent. */
export function synthesizeCreativeCouncilV1(input: Readonly<{ candidateDigests: readonly StudioDigest[]; critiques: readonly CreativeCouncilCritiqueV1[] }>): CreativeCouncilSynthesisV1 | null {
  if (input.candidateDigests.length !== 3 || new Set(input.candidateDigests).size !== 3 || input.critiques.length > CREATIVE_COUNCIL_BUDGETS_V1.maxCritiques) return null;
  for (const critique of input.critiques) {
    const outer = readExactDataRecord(critique, { required: ['version', 'kind', 'round', 'role', 'critique', 'confidence', 'evidence'] });
    if (!outer) return null;
    const nested = parseDesignCritiqueV1(outer.critique); if (!nested) return null;
    const index = input.candidateDigests.indexOf(nested.candidateDigest);
    if (critique.version !== CREATIVE_COUNCIL_V1 || critique.kind !== 'creative-council-critique' || (critique.round !== 1 && critique.round !== 2) || critique.role !== nested.role || index < 0 || !scheduledRoles(critique.round, index).includes(critique.role) || critique.confidence !== (nested.disposition === 'blocker' ? 'high' : 'medium') || canonicalStableEvidence(critique.evidence).join(',') !== canonicalStableEvidence(structuredEvidence(nested)).join(',')) return null;
  }
  const duplicate = new Set<string>(); for (const critique of input.critiques) { const key = voteKey(critique.round, critique.role, critique.critique.candidateDigest); if (duplicate.has(key)) return null; duplicate.add(key); }
  const latest = input.critiques.filter((critique) => !input.critiques.some((other) => other.critique.candidateDigest === critique.critique.candidateDigest && other.role === critique.role && other.round > critique.round));
  const rows = input.candidateDigests.map((candidateDigest) => { const critiques = latest.filter((critique) => critique.critique.candidateDigest === candidateDigest); const stickyBlockerRoles = new Set(input.critiques.filter((critique) => critique.critique.candidateDigest === candidateDigest && critique.critique.disposition === 'blocker').map((critique) => critique.role)); const supportCount = critiques.filter((critique) => critique.critique.disposition === 'support' && !stickyBlockerRoles.has(critique.role)).length; const concernCount = critiques.filter((critique) => critique.critique.disposition === 'concern').length; const blockerCount = stickyBlockerRoles.size; return { candidateDigest, supportCount, concernCount, blockerCount, score: supportCount - concernCount }; });
  const eligible = rows.filter((row) => row.blockerCount === 0 && row.supportCount + row.concernCount > 0); const mayRank = eligible.length > 0 && new Set(eligible.map((row) => row.score)).size === eligible.length; const ordered = mayRank ? [...eligible].sort((left, right) => right.score - left.score) : [];
  const advisoryRanks = freeze(rows.map((row) => { const state: CreativeCouncilAdvisoryStateV1 = row.blockerCount > 0 ? 'blocked' : row.supportCount + row.concernCount === 0 ? 'uncertain' : mayRank ? 'ranked' : 'tied'; return freeze({ candidateDigest: row.candidateDigest, rank: state === 'ranked' ? ordered.findIndex((candidate) => candidate.candidateDigest === row.candidateDigest) + 1 : null, state, supportCount: row.supportCount, concernCount: row.concernCount, blockerCount: row.blockerCount }); }));
  const dissent = freeze(rows.flatMap((row) => { const critiques = latest.filter((critique) => critique.critique.candidateDigest === row.candidateDigest); const stickyBlockerRoles = freeze([...new Set(input.critiques.filter((critique) => critique.critique.candidateDigest === row.candidateDigest && critique.critique.disposition === 'blocker').map((critique) => critique.role))]); const supportingRoles = freeze([...new Set(critiques.filter((critique) => critique.critique.disposition === 'support' && !stickyBlockerRoles.includes(critique.role)).map((critique) => critique.role))]); const opposingRoles = freeze([...new Set(critiques.filter((critique) => critique.critique.disposition !== 'support').map((critique) => critique.role))]); return supportingRoles.length > 0 || opposingRoles.length > 0 || stickyBlockerRoles.length > 0 ? [freeze({ candidateDigest: row.candidateDigest, supportingRoles, opposingRoles, stickyBlockerRoles })] : []; }));
  return freeze({ version: CREATIVE_COUNCIL_V1, kind: 'creative-council-synthesis', advisoryRanks, dissent, selection: null, requiresHumanSelection: true });
}
