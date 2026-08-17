/**
 * Creative Studio V1 is a closed, zero-authority design workspace contract.
 * These DTOs are intentionally data-only: no document handles, paths, provider
 * transcripts, credentials, or live consent tokens may cross this boundary.
 */
import {
  AUTOMATION_CORE_BUDGETS,
  canonicalStableJson,
  digestCanonicalJson,
  readDenseDataArray,
  readExactDataRecord,
  type Sha256Hex,
} from '../core';

export const CREATIVE_STUDIO_V1 = 'creative-studio-v1' as const;
export const CREATIVE_STUDIO_BUDGETS_V1 = Object.freeze({
  maxBriefStrings: 12,
  maxReferences: 24,
  maxDirections: 4,
  maxCandidates: 4,
  maxCritiques: 12,
  maxTasks: 16,
  maxDecisions: 24,
  maxString: 1_024,
  maxSummary: 4_096,
  maxCoordinate: 100_000,
  maxPreviewBytes: 1_048_576,
  maxPreviewEdge: 2_048,
  activationLifetimeMs: 15 * 60_000,
});

export type StudioDigest = Sha256Hex;
export type StudioRoleV1 = 'art-director' | 'layout-type' | 'image-color' | 'brand-accessibility' | 'production';
export type StudioReferenceRoleV1 = 'mood' | 'composition' | 'typography' | 'palette' | 'image-treatment' | 'avoid';
export type StudioSessionPhaseV1 = 'briefing' | 'directions' | 'rendering' | 'review' | 'selected' | 'published' | 'cancelled' | 'failed';
export type StudioTaskStatusV1 = 'pending' | 'running' | 'completed' | 'blocked' | 'cancelled';
export type StudioCritiqueDispositionV1 = 'support' | 'concern' | 'blocker';

export interface StudioSourceBindingV1 {
  readonly sourceDigest: StudioDigest;
  readonly sourceRevision: number;
}

export interface CreativeStudioBriefV1 {
  readonly version: typeof CREATIVE_STUDIO_V1;
  readonly kind: 'creative-studio-brief';
  readonly objective: string;
  readonly audience: string;
  readonly deliverable: string;
  readonly hierarchy: readonly string[];
  readonly requiredCopy: readonly string[];
  readonly constraints: readonly string[];
  readonly acceptanceCriteria: readonly string[];
}

export interface BrandPolicyV1 {
  readonly version: typeof CREATIVE_STUDIO_V1;
  readonly kind: 'brand-policy';
  readonly summary: string;
  readonly allowedColors: readonly string[];
  readonly allowedFontFamilies: readonly string[];
  readonly rules: readonly string[];
}

export interface ReferenceBoardItemV1 {
  readonly digest: StudioDigest;
  readonly role: StudioReferenceRoleV1;
  readonly summary: string;
  readonly width: number;
  readonly height: number;
}

export interface ReferenceBoardV1 {
  readonly version: typeof CREATIVE_STUDIO_V1;
  readonly kind: 'reference-board';
  readonly references: readonly ReferenceBoardItemV1[];
}

export interface CreativeDirectionV1 {
  readonly version: typeof CREATIVE_STUDIO_V1;
  readonly kind: 'creative-direction';
  readonly direction: string;
  readonly rationale: string;
  readonly hierarchy: readonly string[];
  readonly referenceDigests: readonly StudioDigest[];
}

export interface StudioDesignValueV1 {
  readonly name: string;
  readonly value: string | number;
}

export interface StudioDesignElementV1 {
  readonly role: 'headline' | 'body' | 'image' | 'shape' | 'treatment';
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly values: readonly StudioDesignValueV1[];
}

/** A renderable proposal only; it has no mutation or publication power. */
export interface DesignCandidateSpecV1 {
  readonly version: typeof CREATIVE_STUDIO_V1;
  readonly kind: 'design-candidate-spec';
  readonly briefDigest: StudioDigest;
  readonly brandPolicyDigest: StudioDigest | null;
  readonly referenceBoardDigest: StudioDigest;
  readonly source: StudioSourceBindingV1;
  readonly directionDigest: StudioDigest;
  readonly canvasWidth: number;
  readonly canvasHeight: number;
  readonly elements: readonly StudioDesignElementV1[];
}

/** Preview metadata is safe to persist; image bytes and branch objects are not. */
export interface DesignCandidateArtifactV1 {
  readonly version: typeof CREATIVE_STUDIO_V1;
  readonly kind: 'design-candidate-artifact';
  readonly candidateDigest: StudioDigest;
  readonly source: StudioSourceBindingV1;
  readonly previewDigest: StudioDigest;
  readonly previewWidth: number;
  readonly previewHeight: number;
  readonly previewByteLength: number;
}

export interface DesignCritiqueV1 {
  readonly version: typeof CREATIVE_STUDIO_V1;
  readonly kind: 'design-critique';
  readonly role: StudioRoleV1;
  readonly candidateDigest: StudioDigest;
  readonly disposition: StudioCritiqueDispositionV1;
  readonly rationale: string;
  readonly evidence: readonly string[];
}

export interface StudioTaskV1 {
  readonly task: 'draft-direction' | 'render-candidate' | 'critique-candidate' | 'publish-candidate';
  readonly status: StudioTaskStatusV1;
  readonly subjectDigest: StudioDigest;
  readonly dependsOn: readonly StudioDigest[];
}

export interface StudioTaskGraphV1 {
  readonly version: typeof CREATIVE_STUDIO_V1;
  readonly kind: 'studio-task-graph';
  readonly tasks: readonly StudioTaskV1[];
}

export interface StudioDecisionV1 {
  readonly version: typeof CREATIVE_STUDIO_V1;
  readonly kind: 'studio-decision';
  readonly candidateDigest: StudioDigest;
  readonly rationale: string;
  readonly accepted: boolean;
}

export interface StudioReceiptV1 {
  readonly version: typeof CREATIVE_STUDIO_V1;
  readonly kind: 'studio-receipt';
  readonly briefDigest: StudioDigest;
  readonly source: StudioSourceBindingV1;
  readonly candidateDigest: StudioDigest;
  readonly previewDigest: StudioDigest;
  readonly decisionDigest: StudioDigest;
  readonly outcome: 'selected' | 'published' | 'cancelled' | 'failed';
}

export interface CreativeStudioSessionV1 {
  readonly version: typeof CREATIVE_STUDIO_V1;
  readonly kind: 'creative-studio-session';
  readonly phase: StudioSessionPhaseV1;
  readonly briefDigest: StudioDigest;
  readonly source: StudioSourceBindingV1;
  readonly candidateDigests: readonly StudioDigest[];
  readonly selectedCandidateDigest: StudioDigest | null;
  readonly publishedReceiptDigest: StudioDigest | null;
}

const DIGEST = /^[a-f0-9]{64}$/u;
const COLOR = /^#[a-f0-9]{6}$/u;
const ROLES: readonly StudioRoleV1[] = ['art-director', 'layout-type', 'image-color', 'brand-accessibility', 'production'];
const REFERENCE_ROLES: readonly StudioReferenceRoleV1[] = ['mood', 'composition', 'typography', 'palette', 'image-treatment', 'avoid'];
const PHASES: readonly StudioSessionPhaseV1[] = ['briefing', 'directions', 'rendering', 'review', 'selected', 'published', 'cancelled', 'failed'];
const TASKS: readonly StudioTaskV1['task'][] = ['draft-direction', 'render-candidate', 'critique-candidate', 'publish-candidate'];
const TASK_STATUSES: readonly StudioTaskStatusV1[] = ['pending', 'running', 'completed', 'blocked', 'cancelled'];
const DISPOSITIONS: readonly StudioCritiqueDispositionV1[] = ['support', 'concern', 'blocker'];
const ELEMENT_ROLES: readonly StudioDesignElementV1['role'][] = ['headline', 'body', 'image', 'shape', 'treatment'];

function oneOf<T extends string>(value: unknown, values: readonly T[]): value is T { return typeof value === 'string' && values.includes(value as T); }
function digest(value: unknown): value is StudioDigest { return typeof value === 'string' && DIGEST.test(value); }
function text(value: unknown, max: number = CREATIVE_STUDIO_BUDGETS_V1.maxString): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max && !/[\u0000-\u001f\u007f]/u.test(value);
}
function number(value: unknown, minimum: number, maximum: number): value is number { return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= maximum; }
function strings(value: unknown, max: number, itemMax: number = CREATIVE_STUDIO_BUDGETS_V1.maxString): readonly string[] | null {
  const array = readDenseDataArray(value, max); if (!array) return null;
  const out: string[] = [];
  for (const item of array) { if (!text(item, itemMax)) return null; out.push(item); }
  return Object.freeze(out);
}
function digests(value: unknown, max: number): readonly StudioDigest[] | null {
  const array = readDenseDataArray(value, max); if (!array) return null;
  const out: StudioDigest[] = [];
  for (const item of array) { if (!digest(item) || out.includes(item)) return null; out.push(item); }
  return Object.freeze(out);
}
function source(value: unknown): StudioSourceBindingV1 | null {
  const record = readExactDataRecord(value, { required: ['sourceDigest', 'sourceRevision'] });
  return record && digest(record.sourceDigest) && number(record.sourceRevision, 0, Number.MAX_SAFE_INTEGER)
    ? Object.freeze({ sourceDigest: record.sourceDigest, sourceRevision: record.sourceRevision }) : null;
}
function base(value: unknown, kind: string, required: readonly string[], optional: readonly string[] = []) {
  const record = readExactDataRecord(value, { required: ['version', 'kind', ...required], optional });
  return record && record.version === CREATIVE_STUDIO_V1 && record.kind === kind ? record : null;
}
function frozen<T extends object>(value: T): Readonly<T> { return Object.freeze(value); }

export function parseCreativeStudioBriefV1(value: unknown): CreativeStudioBriefV1 | null {
  const r = base(value, 'creative-studio-brief', ['objective', 'audience', 'deliverable', 'hierarchy', 'requiredCopy', 'constraints', 'acceptanceCriteria']);
  const hierarchy = r && strings(r.hierarchy, CREATIVE_STUDIO_BUDGETS_V1.maxBriefStrings);
  const requiredCopy = r && strings(r.requiredCopy, CREATIVE_STUDIO_BUDGETS_V1.maxBriefStrings);
  const constraints = r && strings(r.constraints, CREATIVE_STUDIO_BUDGETS_V1.maxBriefStrings);
  const acceptanceCriteria = r && strings(r.acceptanceCriteria, CREATIVE_STUDIO_BUDGETS_V1.maxBriefStrings);
  return r && text(r.objective, CREATIVE_STUDIO_BUDGETS_V1.maxSummary) && text(r.audience) && text(r.deliverable) && hierarchy && requiredCopy && constraints && acceptanceCriteria
    ? frozen({ version: CREATIVE_STUDIO_V1, kind: 'creative-studio-brief', objective: r.objective, audience: r.audience, deliverable: r.deliverable, hierarchy, requiredCopy, constraints, acceptanceCriteria }) : null;
}

export function parseBrandPolicyV1(value: unknown): BrandPolicyV1 | null {
  const r = base(value, 'brand-policy', ['summary', 'allowedColors', 'allowedFontFamilies', 'rules']);
  const colors = r && strings(r.allowedColors, CREATIVE_STUDIO_BUDGETS_V1.maxBriefStrings, 7);
  const fonts = r && strings(r.allowedFontFamilies, CREATIVE_STUDIO_BUDGETS_V1.maxBriefStrings);
  const rules = r && strings(r.rules, CREATIVE_STUDIO_BUDGETS_V1.maxBriefStrings);
  return r && text(r.summary, CREATIVE_STUDIO_BUDGETS_V1.maxSummary) && colors && colors.every((color) => COLOR.test(color)) && fonts && rules
    ? frozen({ version: CREATIVE_STUDIO_V1, kind: 'brand-policy', summary: r.summary, allowedColors: colors, allowedFontFamilies: fonts, rules }) : null;
}

function reference(value: unknown): ReferenceBoardItemV1 | null {
  const r = readExactDataRecord(value, { required: ['digest', 'role', 'summary', 'width', 'height'] });
  return r && digest(r.digest) && oneOf(r.role, REFERENCE_ROLES) && text(r.summary) && number(r.width, 1, CREATIVE_STUDIO_BUDGETS_V1.maxPreviewEdge) && number(r.height, 1, CREATIVE_STUDIO_BUDGETS_V1.maxPreviewEdge)
    ? frozen({ digest: r.digest, role: r.role, summary: r.summary, width: r.width, height: r.height }) : null;
}
export function parseReferenceBoardV1(value: unknown): ReferenceBoardV1 | null {
  const r = base(value, 'reference-board', ['references']); const items = r && readDenseDataArray(r.references, CREATIVE_STUDIO_BUDGETS_V1.maxReferences);
  if (!r || !items) return null; const references: ReferenceBoardItemV1[] = [];
  for (const item of items) { const parsed = reference(item); if (!parsed || references.some((current) => current.digest === parsed.digest)) return null; references.push(parsed); }
  return frozen({ version: CREATIVE_STUDIO_V1, kind: 'reference-board', references: Object.freeze(references) });
}

export function parseCreativeDirectionV1(value: unknown): CreativeDirectionV1 | null {
  const r = base(value, 'creative-direction', ['direction', 'rationale', 'hierarchy', 'referenceDigests']);
  const hierarchy = r && strings(r.hierarchy, CREATIVE_STUDIO_BUDGETS_V1.maxBriefStrings); const references = r && digests(r.referenceDigests, CREATIVE_STUDIO_BUDGETS_V1.maxReferences);
  return r && text(r.direction) && text(r.rationale, CREATIVE_STUDIO_BUDGETS_V1.maxSummary) && hierarchy && references
    ? frozen({ version: CREATIVE_STUDIO_V1, kind: 'creative-direction', direction: r.direction, rationale: r.rationale, hierarchy, referenceDigests: references }) : null;
}

function designValue(value: unknown): StudioDesignValueV1 | null {
  const r = readExactDataRecord(value, { required: ['name', 'value'] });
  return r && text(r.name, 64) && ((typeof r.value === 'string' && text(r.value, 256)) || (typeof r.value === 'number' && Number.isFinite(r.value) && Math.abs(r.value) <= CREATIVE_STUDIO_BUDGETS_V1.maxCoordinate))
    ? frozen({ name: r.name, value: r.value }) : null;
}
function element(value: unknown): StudioDesignElementV1 | null {
  const r = readExactDataRecord(value, { required: ['role', 'x', 'y', 'width', 'height', 'values'] }); const values = r && readDenseDataArray(r.values, CREATIVE_STUDIO_BUDGETS_V1.maxBriefStrings);
  if (!r || !oneOf(r.role, ELEMENT_ROLES) || !number(r.x, -CREATIVE_STUDIO_BUDGETS_V1.maxCoordinate, CREATIVE_STUDIO_BUDGETS_V1.maxCoordinate) || !number(r.y, -CREATIVE_STUDIO_BUDGETS_V1.maxCoordinate, CREATIVE_STUDIO_BUDGETS_V1.maxCoordinate) || !number(r.width, 1, CREATIVE_STUDIO_BUDGETS_V1.maxCoordinate) || !number(r.height, 1, CREATIVE_STUDIO_BUDGETS_V1.maxCoordinate) || !values) return null;
  const parsed: StudioDesignValueV1[] = []; for (const item of values) { const next = designValue(item); if (!next || parsed.some((current) => current.name === next.name)) return null; parsed.push(next); }
  return frozen({ role: r.role, x: r.x, y: r.y, width: r.width, height: r.height, values: Object.freeze(parsed) });
}
export function parseDesignCandidateSpecV1(value: unknown): DesignCandidateSpecV1 | null {
  const r = base(value, 'design-candidate-spec', ['briefDigest', 'brandPolicyDigest', 'referenceBoardDigest', 'source', 'directionDigest', 'canvasWidth', 'canvasHeight', 'elements']);
  const sourceBinding = r && source(r.source); const elements = r && readDenseDataArray(r.elements, CREATIVE_STUDIO_BUDGETS_V1.maxCandidates * 8);
  if (!r || !digest(r.briefDigest) || !(r.brandPolicyDigest === null || digest(r.brandPolicyDigest)) || !digest(r.referenceBoardDigest) || !sourceBinding || !digest(r.directionDigest) || !number(r.canvasWidth, 1, CREATIVE_STUDIO_BUDGETS_V1.maxCoordinate) || !number(r.canvasHeight, 1, CREATIVE_STUDIO_BUDGETS_V1.maxCoordinate) || !elements) return null;
  const parsed: StudioDesignElementV1[] = []; for (const item of elements) { const next = element(item); if (!next) return null; parsed.push(next); }
  return frozen({ version: CREATIVE_STUDIO_V1, kind: 'design-candidate-spec', briefDigest: r.briefDigest, brandPolicyDigest: r.brandPolicyDigest, referenceBoardDigest: r.referenceBoardDigest, source: sourceBinding, directionDigest: r.directionDigest, canvasWidth: r.canvasWidth, canvasHeight: r.canvasHeight, elements: Object.freeze(parsed) });
}

export function parseDesignCandidateArtifactV1(value: unknown): DesignCandidateArtifactV1 | null {
  const r = base(value, 'design-candidate-artifact', ['candidateDigest', 'source', 'previewDigest', 'previewWidth', 'previewHeight', 'previewByteLength']); const sourceBinding = r && source(r.source);
  return r && digest(r.candidateDigest) && sourceBinding && digest(r.previewDigest) && number(r.previewWidth, 1, CREATIVE_STUDIO_BUDGETS_V1.maxPreviewEdge) && number(r.previewHeight, 1, CREATIVE_STUDIO_BUDGETS_V1.maxPreviewEdge) && number(r.previewByteLength, 1, CREATIVE_STUDIO_BUDGETS_V1.maxPreviewBytes)
    ? frozen({ version: CREATIVE_STUDIO_V1, kind: 'design-candidate-artifact', candidateDigest: r.candidateDigest, source: sourceBinding, previewDigest: r.previewDigest, previewWidth: r.previewWidth, previewHeight: r.previewHeight, previewByteLength: r.previewByteLength }) : null;
}

export function parseDesignCritiqueV1(value: unknown): DesignCritiqueV1 | null {
  const r = base(value, 'design-critique', ['role', 'candidateDigest', 'disposition', 'rationale', 'evidence']); const evidence = r && strings(r.evidence, CREATIVE_STUDIO_BUDGETS_V1.maxBriefStrings);
  return r && oneOf(r.role, ROLES) && digest(r.candidateDigest) && oneOf(r.disposition, DISPOSITIONS) && text(r.rationale, CREATIVE_STUDIO_BUDGETS_V1.maxSummary) && evidence
    ? frozen({ version: CREATIVE_STUDIO_V1, kind: 'design-critique', role: r.role, candidateDigest: r.candidateDigest, disposition: r.disposition, rationale: r.rationale, evidence }) : null;
}

function task(value: unknown): StudioTaskV1 | null {
  const r = readExactDataRecord(value, { required: ['task', 'status', 'subjectDigest', 'dependsOn'] }); const dependsOn = r && digests(r.dependsOn, CREATIVE_STUDIO_BUDGETS_V1.maxTasks);
  return r && oneOf(r.task, TASKS) && oneOf(r.status, TASK_STATUSES) && digest(r.subjectDigest) && dependsOn && !dependsOn.includes(r.subjectDigest)
    ? frozen({ task: r.task, status: r.status, subjectDigest: r.subjectDigest, dependsOn }) : null;
}
export function parseStudioTaskGraphV1(value: unknown): StudioTaskGraphV1 | null {
  const r = base(value, 'studio-task-graph', ['tasks']); const values = r && readDenseDataArray(r.tasks, CREATIVE_STUDIO_BUDGETS_V1.maxTasks); if (!r || !values) return null;
  const tasks: StudioTaskV1[] = []; for (const value of values) { const parsed = task(value); if (!parsed || tasks.some((current) => current.subjectDigest === parsed.subjectDigest)) return null; tasks.push(parsed); }
  const known = new Set(tasks.map((item) => item.subjectDigest)); if (tasks.some((item) => item.dependsOn.some((dependency) => !known.has(dependency)))) return null;
  const visiting = new Set<StudioDigest>(); const visited = new Set<StudioDigest>();
  const hasCycle = (subject: StudioDigest): boolean => {
    if (visiting.has(subject)) return true; if (visited.has(subject)) return false;
    visiting.add(subject); const current = tasks.find((item) => item.subjectDigest === subject)!;
    for (const dependency of current.dependsOn) if (hasCycle(dependency)) return true;
    visiting.delete(subject); visited.add(subject); return false;
  };
  if (tasks.some((item) => hasCycle(item.subjectDigest))) return null;
  return frozen({ version: CREATIVE_STUDIO_V1, kind: 'studio-task-graph', tasks: Object.freeze(tasks) });
}

export function parseStudioDecisionV1(value: unknown): StudioDecisionV1 | null {
  const r = base(value, 'studio-decision', ['candidateDigest', 'rationale', 'accepted']);
  return r && digest(r.candidateDigest) && text(r.rationale, CREATIVE_STUDIO_BUDGETS_V1.maxSummary) && typeof r.accepted === 'boolean'
    ? frozen({ version: CREATIVE_STUDIO_V1, kind: 'studio-decision', candidateDigest: r.candidateDigest, rationale: r.rationale, accepted: r.accepted }) : null;
}
export function parseStudioReceiptV1(value: unknown): StudioReceiptV1 | null {
  const r = base(value, 'studio-receipt', ['briefDigest', 'source', 'candidateDigest', 'previewDigest', 'decisionDigest', 'outcome']); const sourceBinding = r && source(r.source);
  return r && digest(r.briefDigest) && sourceBinding && digest(r.candidateDigest) && digest(r.previewDigest) && digest(r.decisionDigest) && oneOf(r.outcome, ['selected', 'published', 'cancelled', 'failed'] as const)
    ? frozen({ version: CREATIVE_STUDIO_V1, kind: 'studio-receipt', briefDigest: r.briefDigest, source: sourceBinding, candidateDigest: r.candidateDigest, previewDigest: r.previewDigest, decisionDigest: r.decisionDigest, outcome: r.outcome }) : null;
}
export function parseCreativeStudioSessionV1(value: unknown): CreativeStudioSessionV1 | null {
  const r = base(value, 'creative-studio-session', ['phase', 'briefDigest', 'source', 'candidateDigests', 'selectedCandidateDigest', 'publishedReceiptDigest']); const sourceBinding = r && source(r.source); const candidates = r && digests(r.candidateDigests, CREATIVE_STUDIO_BUDGETS_V1.maxCandidates);
  if (!r || !oneOf(r.phase, PHASES) || !digest(r.briefDigest) || !sourceBinding || !candidates || !(r.selectedCandidateDigest === null || digest(r.selectedCandidateDigest)) || !(r.publishedReceiptDigest === null || digest(r.publishedReceiptDigest))) return null;
  if (r.selectedCandidateDigest !== null && !candidates.includes(r.selectedCandidateDigest)) return null;
  if ((r.phase === 'selected' || r.phase === 'published') && r.selectedCandidateDigest === null) return null;
  if (r.phase === 'published' && r.publishedReceiptDigest === null) return null;
  return frozen({ version: CREATIVE_STUDIO_V1, kind: 'creative-studio-session', phase: r.phase, briefDigest: r.briefDigest, source: sourceBinding, candidateDigests: candidates, selectedCandidateDigest: r.selectedCandidateDigest, publishedReceiptDigest: r.publishedReceiptDigest });
}

export function canonicalCreativeStudioArtifactV1(value: unknown): string {
  const parsers = [parseCreativeStudioBriefV1, parseBrandPolicyV1, parseReferenceBoardV1, parseCreativeDirectionV1, parseDesignCandidateSpecV1, parseDesignCandidateArtifactV1, parseDesignCritiqueV1, parseStudioTaskGraphV1, parseStudioDecisionV1, parseStudioReceiptV1, parseCreativeStudioSessionV1];
  for (const parse of parsers) { const parsed = parse(value); if (parsed) return canonicalStableJson(parsed, AUTOMATION_CORE_BUDGETS.parser); }
  throw new TypeError('Invalid Creative Studio V1 artifact.');
}
export async function digestCreativeStudioArtifactV1(value: unknown): Promise<StudioDigest> {
  return digestCanonicalJson(JSON.parse(canonicalCreativeStudioArtifactV1(value)), AUTOMATION_CORE_BUDGETS.parser, { domain: CREATIVE_STUDIO_V1 });
}

export interface StudioEvidenceCapturePortV1 {
  capture(input: Readonly<{ source: StudioSourceBindingV1; maxEdge: number; maxBytes: number }>): Promise<Readonly<{ digest: StudioDigest; width: number; height: number; byteLength: number }> | null>;
}
export interface StudioIsolatedRenderPortV1 {
  render(input: Readonly<{ spec: DesignCandidateSpecV1; expectedSource: StudioSourceBindingV1; maxPreviewEdge: number; maxPreviewBytes: number }>): Promise<DesignCandidateArtifactV1 | null>;
}
export interface StudioPublishPortV1 {
  /** Must publish only as a new editable document. The caller owns fresh execution/revision checks. */
  publishAsNewEditableDocument(input: Readonly<{ candidate: DesignCandidateSpecV1; artifact: DesignCandidateArtifactV1; activationDigest: StudioDigest }>): Promise<Readonly<{ receiptDigest: StudioDigest }> | null>;
}
export interface StudioStoragePortV1 { load(digest: StudioDigest): Promise<unknown | null>; save(artifact: unknown): Promise<StudioDigest | null>; }
export interface StudioReadOnlyRoleCritiquePortV1 { critique(input: Readonly<{ role: StudioRoleV1; brief: CreativeStudioBriefV1; candidate: DesignCandidateSpecV1; artifact: DesignCandidateArtifactV1 }>): Promise<DesignCritiqueV1 | null>; }

export function transitionCreativeStudioSessionV1(session: CreativeStudioSessionV1, next: StudioSessionPhaseV1, update: Readonly<{ candidateDigests?: readonly StudioDigest[]; selectedCandidateDigest?: StudioDigest | null; publishedReceiptDigest?: StudioDigest | null }>): CreativeStudioSessionV1 | null {
  const allowed: Readonly<Record<StudioSessionPhaseV1, readonly StudioSessionPhaseV1[]>> = { briefing: ['directions', 'cancelled', 'failed'], directions: ['rendering', 'cancelled', 'failed'], rendering: ['review', 'cancelled', 'failed'], review: ['rendering', 'selected', 'cancelled', 'failed'], selected: ['published', 'cancelled', 'failed'], published: [], cancelled: [], failed: [] };
  if (!allowed[session.phase].includes(next)) return null;
  return parseCreativeStudioSessionV1({ ...session, phase: next, candidateDigests: update.candidateDigests ?? session.candidateDigests, selectedCandidateDigest: update.selectedCandidateDigest ?? session.selectedCandidateDigest, publishedReceiptDigest: update.publishedReceiptDigest ?? session.publishedReceiptDigest });
}
