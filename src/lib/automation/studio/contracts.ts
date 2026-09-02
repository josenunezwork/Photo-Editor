/**
 * Creative Studio V1 is a closed, zero-authority data grammar.  It deliberately
 * carries no ports, handles, object identities, paths, preview bytes, provider
 * material, consent, or publication capability.
 */
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { digestCanonicalJson, type Sha256Hex } from '@/lib/automation/core/digest';
import { AUTOMATION_CORE_BUDGETS } from '@/lib/automation/core/budgets';

export const CREATIVE_STUDIO_V1 = 'creative-studio-v1' as const;
/** Closed Canvas materializer identity; a receipt never grants access to it. */
export const CREATIVE_STUDIO_CANVAS_MATERIALIZER_V1 = 'creative-studio-materializer-v1' as const;
/** Closed compiler role-to-step mapping paired with the Canvas materializer. */
export const CREATIVE_STUDIO_MATERIALIZATION_MAPPING_V1 = 'creative-studio-materialization-mapping-v1' as const;
export const CREATIVE_STUDIO_BUDGETS_V1 = Object.freeze({
  maxBriefStrings: 8, maxReferences: 24, maxDirections: 4, maxCandidates: 4,
  maxCritiques: 12, maxTasks: 16, maxDecisions: 24, maxString: 256,
  maxSummary: 512, maxCoordinate: 100_000, maxPreviewBytes: 1_048_576,
  maxPreviewEdge: 2_048,
});

export type StudioDigest = Sha256Hex;
export type StudioRoleV1 = 'art-director' | 'layout-type' | 'image-color' | 'brand-accessibility' | 'production';
export type StudioReferenceRoleV1 = 'mood' | 'composition' | 'typography' | 'palette' | 'image-treatment' | 'avoid';
export type StudioSessionPhaseV1 = 'briefing' | 'directions' | 'rendering' | 'review' | 'selected' | 'published' | 'cancelled' | 'failed';
export type StudioTaskStatusV1 = 'pending' | 'running' | 'completed' | 'blocked' | 'cancelled';
export type StudioCritiqueDispositionV1 = 'support' | 'concern' | 'blocker';

/** Read-only runtime metadata only; this is neither parsed nor persistable. */
export interface StudioRuntimeSourceV1 {
  readonly sourceObject: object;
  /** Opaque in-memory identity, never persisted or exposed in a receipt. */
  readonly sourceHistoryObject: object;
  readonly source: StudioSourceBindingV1;
  readonly generation: number;
  /** Increments whenever the source document instance is replaced. */
  readonly documentReplacementEpoch: number;
}
export interface StudioRuntimeSourceBindingV1 extends StudioRuntimeSourceV1 {
  readonly readCurrentSource: () => StudioRuntimeSourceV1 | null;
}
export interface StudioSourceBindingV1 { readonly sourceDigest: StudioDigest; readonly sourceRevision: number; }
export interface CreativeStudioBriefV1 { readonly version: typeof CREATIVE_STUDIO_V1; readonly kind: 'creative-studio-brief'; readonly objective: string; readonly audience: string; readonly deliverable: string; readonly hierarchy: readonly string[]; readonly requiredCopy: readonly string[]; readonly constraints: readonly string[]; readonly acceptanceCriteria: readonly string[]; }
export interface BrandPolicyV1 { readonly version: typeof CREATIVE_STUDIO_V1; readonly kind: 'brand-policy'; readonly summary: string; readonly allowedColors: readonly string[]; readonly allowedFontFamilies: readonly string[]; readonly rules: readonly string[]; }
export interface ReferenceBoardItemV1 { readonly digest: StudioDigest; readonly role: StudioReferenceRoleV1; readonly summary: string; readonly width: number; readonly height: number; }
export interface ReferenceBoardV1 { readonly version: typeof CREATIVE_STUDIO_V1; readonly kind: 'reference-board'; readonly references: readonly ReferenceBoardItemV1[]; }
export interface CreativeDirectionV1 { readonly version: typeof CREATIVE_STUDIO_V1; readonly kind: 'creative-direction'; readonly direction: string; readonly rationale: string; readonly hierarchy: readonly string[]; readonly referenceDigests: readonly StudioDigest[]; }
export interface StudioDesignElementV1 { readonly role: 'headline' | 'body' | 'image' | 'shape' | 'treatment'; readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly textSource: 'none' | 'brief-objective' | 'brief-required-copy-1' | 'brief-required-copy-2'; readonly palette: 'brand-primary' | 'brand-secondary' | 'neutral-light' | 'neutral-dark'; readonly emphasis: 'normal' | 'strong' | 'muted'; readonly preset: 'editorial' | 'minimal' | 'bold' | 'soft-photo' | 'high-contrast'; }
/** Authored layout geometry lives in a canvas-independent permille space. */
export const CREATIVE_STUDIO_LAYOUT_UNITS_V1 = 10_000 as const;
/** Coordinate quantum (0.1%); it keeps the digest space small and kills jitter. */
export const CREATIVE_STUDIO_LAYOUT_QUANTUM_V1 = 10 as const;
export type StudioLayoutLookV1 = 'editorial-contrast' | 'warm-asymmetric' | 'quiet-monochrome';
/** One authored frame: the nine element fields plus the two role-shape fields. */
export interface CreativeStudioLayoutFrameV1 extends StudioDesignElementV1 { readonly fit: 'cover' | null; readonly shape: 'rectangle' | null; }
/**
 * An authored layout. It says where things sit and which system look the
 * treatment frame carries; it can name no document, layer, path, port, or
 * command, and being parsed grants it no authority to run anything.
 */
export interface CreativeLayoutV1 { readonly version: typeof CREATIVE_STUDIO_V1; readonly kind: 'creative-layout'; readonly look: StudioLayoutLookV1; readonly frames: readonly CreativeStudioLayoutFrameV1[]; }
export interface DesignCandidateSpecV1 { readonly version: typeof CREATIVE_STUDIO_V1; readonly kind: 'design-candidate-spec'; readonly briefDigest: StudioDigest; readonly brandPolicyDigest: StudioDigest | null; readonly referenceBoardDigest: StudioDigest; readonly source: StudioSourceBindingV1; readonly directionDigest: StudioDigest; readonly canvasWidth: number; readonly canvasHeight: number; readonly layout: CreativeLayoutV1; readonly elements: readonly StudioDesignElementV1[]; }
export interface DesignCandidateArtifactV1 { readonly version: typeof CREATIVE_STUDIO_V1; readonly kind: 'design-candidate-artifact'; readonly candidateDigest: StudioDigest; readonly materializationDigest: StudioDigest; readonly source: StudioSourceBindingV1; readonly previewDigest: StudioDigest; readonly previewWidth: number; readonly previewHeight: number; readonly previewByteLength: number; }
export interface DesignCritiqueV1 { readonly version: typeof CREATIVE_STUDIO_V1; readonly kind: 'design-critique'; readonly role: StudioRoleV1; readonly candidateDigest: StudioDigest; readonly disposition: StudioCritiqueDispositionV1; readonly rationale: string; readonly evidence: readonly string[]; }
export interface StudioTaskV1 { readonly task: 'draft-direction' | 'render-candidate' | 'critique-candidate' | 'publish-candidate'; readonly status: StudioTaskStatusV1; readonly subjectDigest: StudioDigest; readonly dependsOn: readonly StudioDigest[]; }
export interface StudioTaskGraphV1 { readonly version: typeof CREATIVE_STUDIO_V1; readonly kind: 'studio-task-graph'; readonly tasks: readonly StudioTaskV1[]; }
/** Accepted decisions are bound to the exact preview, evidence and executable plan. */
export interface StudioDecisionV1 { readonly version: typeof CREATIVE_STUDIO_V1; readonly kind: 'studio-decision'; readonly candidateDigest: StudioDigest; readonly materializationDigest: StudioDigest; readonly previewDigest: StudioDigest; readonly evidenceDigest: StudioDigest; readonly rationale: string; readonly accepted: boolean; }
/** A deliberately capability-free publication fact. It contains no document/tab ids, paths or handles. */
export interface StudioReceiptV1 { readonly version: typeof CREATIVE_STUDIO_V1; readonly kind: 'studio-receipt'; readonly briefDigest: StudioDigest; readonly source: StudioSourceBindingV1; readonly generation: number; readonly candidateDigest: StudioDigest; readonly materializationDigest: StudioDigest; readonly previewDigest: StudioDigest; readonly evidenceDigest: StudioDigest; readonly decisionDigest: StudioDigest; readonly materializerVersion: typeof CREATIVE_STUDIO_CANVAS_MATERIALIZER_V1; readonly mappingVersion: typeof CREATIVE_STUDIO_MATERIALIZATION_MAPPING_V1; readonly publicationKind: 'new-unsaved-editable-tab'; readonly revision: 1; readonly outcome: 'selected' | 'published' | 'cancelled' | 'failed'; }
export interface CreativeStudioSessionV1 { readonly version: typeof CREATIVE_STUDIO_V1; readonly kind: 'creative-studio-session'; readonly phase: StudioSessionPhaseV1; readonly briefDigest: StudioDigest; readonly source: StudioSourceBindingV1; readonly generation: number; readonly candidateDigests: readonly StudioDigest[]; readonly selectedCandidateDigest: StudioDigest | null; readonly publishedReceiptDigest: StudioDigest | null; }
export type StudioPersistableArtifactV1 = CreativeStudioBriefV1 | BrandPolicyV1 | ReferenceBoardV1 | CreativeDirectionV1 | DesignCandidateSpecV1 | DesignCandidateArtifactV1 | DesignCritiqueV1 | StudioTaskGraphV1 | StudioDecisionV1 | StudioReceiptV1 | CreativeStudioSessionV1;

const DIGEST = /^[a-f0-9]{64}$/u;
const COLOR = /^#[a-f0-9]{6}$/u;
const ROLES = ['art-director', 'layout-type', 'image-color', 'brand-accessibility', 'production'] as const;
const REFERENCE_ROLES = ['mood', 'composition', 'typography', 'palette', 'image-treatment', 'avoid'] as const;
const PHASES = ['briefing', 'directions', 'rendering', 'review', 'selected', 'published', 'cancelled', 'failed'] as const;
const TASKS = ['draft-direction', 'render-candidate', 'critique-candidate', 'publish-candidate'] as const;
const TASK_STATUSES = ['pending', 'running', 'completed', 'blocked', 'cancelled'] as const;
const DISPOSITIONS = ['support', 'concern', 'blocker'] as const;
const ELEMENT_ROLES = ['headline', 'body', 'image', 'shape', 'treatment'] as const;
const TEXT_SOURCES = ['none', 'brief-objective', 'brief-required-copy-1', 'brief-required-copy-2'] as const;
const PALETTES = ['brand-primary', 'brand-secondary', 'neutral-light', 'neutral-dark'] as const;
const EMPHASES = ['normal', 'strong', 'muted'] as const;
const PRESETS = ['editorial', 'minimal', 'bold', 'soft-photo', 'high-contrast'] as const;
const LOOKS = ['editorial-contrast', 'warm-asymmetric', 'quiet-monochrome'] as const;
/** Canonical stacking order; the parser pins it so nothing authored is silently reordered. */
const LAYOUT_FRAME_ORDER = ['image', 'shape', 'headline', 'body', 'treatment'] as const;
const OWN = Object.prototype.hasOwnProperty;

function oneOf<T extends string>(value: unknown, values: readonly T[]): value is T { return typeof value === 'string' && values.includes(value as T); }
function digest(value: unknown): value is StudioDigest { return typeof value === 'string' && DIGEST.test(value); }
function text(value: unknown, maximum: number = CREATIVE_STUDIO_BUDGETS_V1.maxString): value is string { return typeof value === 'string' && value.length > 0 && value.length <= maximum && !/[\u0000-\u001f\u007f]/u.test(value); }
function integer(value: unknown, minimum: number, maximum: number): value is number { return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value <= maximum; }
function frozen<T extends object>(value: T): Readonly<T> { return Object.freeze(value); }
/** Own-defined slots avoid inherited numeric setters while retaining normal readonly-array ergonomics. */
function denseOutput<T>(): T[] { return []; }
function defineDense<T>(output: T[], index: number, value: T): void { Object.defineProperty(output, String(index), { value, enumerable: true, writable: false, configurable: false }); }
function freezeDense<T>(output: T[]): readonly T[] { return Object.freeze(output); }
function base(value: unknown, kind: string, required: readonly string[], optional: readonly string[] = []) { const record = readExactDataRecord(value, { required: ['version', 'kind', ...required], optional }); return record && record.version === CREATIVE_STUDIO_V1 && record.kind === kind ? record : null; }
function strings(value: unknown, maximum: number, itemMaximum: number = CREATIVE_STUDIO_BUDGETS_V1.maxString): readonly string[] | null { const values = readDenseDataArray(value, maximum); if (!values) return null; const result = denseOutput<string>(); for (let index = 0; index < values.length; index += 1) { const entry = values[index]; if (!text(entry, itemMaximum)) return null; defineDense(result, index, entry); } return freezeDense(result); }
function digests(value: unknown, maximum: number): readonly StudioDigest[] | null { const values = readDenseDataArray(value, maximum); if (!values) return null; const result = denseOutput<StudioDigest>(); for (let index = 0; index < values.length; index += 1) { const entry = values[index]; if (!digest(entry) || Array.prototype.includes.call(result, entry)) return null; defineDense(result, index, entry); } return freezeDense(result); }
function source(value: unknown): StudioSourceBindingV1 | null { const record = readExactDataRecord(value, { required: ['sourceDigest', 'sourceRevision'] }); return record && digest(record.sourceDigest) && integer(record.sourceRevision, 0, Number.MAX_SAFE_INTEGER) ? frozen({ sourceDigest: record.sourceDigest, sourceRevision: record.sourceRevision }) : null; }

export function parseCreativeStudioBriefV1(value: unknown): CreativeStudioBriefV1 | null { const r = base(value, 'creative-studio-brief', ['objective', 'audience', 'deliverable', 'hierarchy', 'requiredCopy', 'constraints', 'acceptanceCriteria']); const hierarchy = r && strings(r.hierarchy, 8); const requiredCopy = r && strings(r.requiredCopy, 8); const constraints = r && strings(r.constraints, 8); const acceptanceCriteria = r && strings(r.acceptanceCriteria, 8); return r && text(r.objective, 512) && text(r.audience) && text(r.deliverable) && hierarchy && requiredCopy && constraints && acceptanceCriteria ? frozen({ version: CREATIVE_STUDIO_V1, kind: 'creative-studio-brief', objective: r.objective, audience: r.audience, deliverable: r.deliverable, hierarchy, requiredCopy, constraints, acceptanceCriteria }) : null; }
export function parseBrandPolicyV1(value: unknown): BrandPolicyV1 | null { const r = base(value, 'brand-policy', ['summary', 'allowedColors', 'allowedFontFamilies', 'rules']); const colors = r && strings(r.allowedColors, 8, 7); const fonts = r && strings(r.allowedFontFamilies, 8); const rules = r && strings(r.rules, 8); return r && text(r.summary, 512) && colors && Array.prototype.every.call(colors, (color: string) => COLOR.test(color)) && fonts && rules ? frozen({ version: CREATIVE_STUDIO_V1, kind: 'brand-policy', summary: r.summary, allowedColors: colors, allowedFontFamilies: fonts, rules }) : null; }
function reference(value: unknown): ReferenceBoardItemV1 | null { const r = readExactDataRecord(value, { required: ['digest', 'role', 'summary', 'width', 'height'] }); return r && digest(r.digest) && oneOf(r.role, REFERENCE_ROLES) && text(r.summary) && integer(r.width, 1, 2048) && integer(r.height, 1, 2048) ? frozen({ digest: r.digest, role: r.role, summary: r.summary, width: r.width, height: r.height }) : null; }
export function parseReferenceBoardV1(value: unknown): ReferenceBoardV1 | null { const r = base(value, 'reference-board', ['references']); const items = r && readDenseDataArray(r.references, 24); if (!r || !items) return null; const references = denseOutput<ReferenceBoardItemV1>(); for (let index = 0; index < items.length; index += 1) { const parsed = reference(items[index]); if (!parsed || Array.prototype.some.call(references, (current: ReferenceBoardItemV1) => current.digest === parsed.digest)) return null; defineDense(references, index, parsed); } return frozen({ version: CREATIVE_STUDIO_V1, kind: 'reference-board', references: freezeDense(references) }); }
export function parseCreativeDirectionV1(value: unknown): CreativeDirectionV1 | null { const r = base(value, 'creative-direction', ['direction', 'rationale', 'hierarchy', 'referenceDigests']); const hierarchy = r && strings(r.hierarchy, 8); const referenceDigests = r && digests(r.referenceDigests, 24); return r && text(r.direction) && text(r.rationale, 512) && hierarchy && referenceDigests ? frozen({ version: CREATIVE_STUDIO_V1, kind: 'creative-direction', direction: r.direction, rationale: r.rationale, hierarchy, referenceDigests }) : null; }
function element(value: unknown): StudioDesignElementV1 | null { const r = readExactDataRecord(value, { required: ['role', 'x', 'y', 'width', 'height', 'textSource', 'palette', 'emphasis', 'preset'] }); if (!r || !oneOf(r.role, ELEMENT_ROLES) || !integer(r.x, -100_000, 100_000) || !integer(r.y, -100_000, 100_000) || !integer(r.width, 1, 100_000) || !integer(r.height, 1, 100_000) || !oneOf(r.textSource, TEXT_SOURCES) || !oneOf(r.palette, PALETTES) || !oneOf(r.emphasis, EMPHASES) || !oneOf(r.preset, PRESETS) || ((r.role === 'headline' || r.role === 'body') === (r.textSource === 'none'))) return null; return frozen({ role: r.role, x: r.x, y: r.y, width: r.width, height: r.height, textSource: r.textSource, palette: r.palette, emphasis: r.emphasis, preset: r.preset }); }
/** Permille coordinate: bounded, quantized, and never repaired toward a bound. */
function layoutUnit(value: unknown, minimum: number): value is number { return integer(value, minimum, CREATIVE_STUDIO_LAYOUT_UNITS_V1) && value % CREATIVE_STUDIO_LAYOUT_QUANTUM_V1 === 0; }
/**
 * One authored frame. Containment is enforced here rather than left to the
 * mapper, so out-of-bounds authored geometry is refused instead of silently
 * clamped into range. `mapStudioFrameToPixelsV1`'s edge clamp then only ever
 * acts as the one-pixel floor of the destination grid, never as a repair of
 * geometry the parser admitted.
 */
function layoutFrame(value: unknown): CreativeStudioLayoutFrameV1 | null {
  const r = readExactDataRecord(value, { required: ['role', 'x', 'y', 'width', 'height', 'textSource', 'palette', 'emphasis', 'preset', 'fit', 'shape'] });
  if (!r || !oneOf(r.role, ELEMENT_ROLES) || !layoutUnit(r.x, 0) || !layoutUnit(r.y, 0) || !layoutUnit(r.width, CREATIVE_STUDIO_LAYOUT_QUANTUM_V1) || !layoutUnit(r.height, CREATIVE_STUDIO_LAYOUT_QUANTUM_V1) || !oneOf(r.textSource, TEXT_SOURCES) || !oneOf(r.palette, PALETTES) || !oneOf(r.emphasis, EMPHASES) || !oneOf(r.preset, PRESETS)) return null;
  if (r.x + r.width > CREATIVE_STUDIO_LAYOUT_UNITS_V1 || r.y + r.height > CREATIVE_STUDIO_LAYOUT_UNITS_V1) return null;
  if ((r.role === 'headline' || r.role === 'body') === (r.textSource === 'none')) return null;
  const fit = r.role === 'image' ? 'cover' : null;
  const shape = r.role === 'shape' ? 'rectangle' : null;
  if (r.fit !== fit || r.shape !== shape) return null;
  if (r.role === 'treatment' && (r.x !== 0 || r.y !== 0 || r.width !== CREATIVE_STUDIO_LAYOUT_UNITS_V1 || r.height !== CREATIVE_STUDIO_LAYOUT_UNITS_V1)) return null;
  return frozen({ role: r.role, x: r.x, y: r.y, width: r.width, height: r.height, textSource: r.textSource, palette: r.palette, emphasis: r.emphasis, preset: r.preset, fit, shape });
}
/**
 * A layout is admitted only when it is coherent for the closed materializer:
 * exactly one image (cover), headline, body and treatment frame, at most one
 * rectangle panel, and the canonical stacking order. Incoherent input is
 * refused whole — never reordered, deduplicated, clamped, or defaulted.
 *
 * Coherent is not the same as tasteful, and this parser deliberately does not
 * police composition. The canonical order is a stacking order, so a panel sits
 * over the image and a full-canvas panel hides the photograph entirely; that is
 * an authored choice the grammar has no standing to refuse. What *is* bounded
 * elsewhere: `candidates/compiler.ts` refuses a layout whose frames exceed the
 * preparer's byte budget at the requested canvas, and `candidates/distinctness`
 * refuses a set of layouts that is one composition repeated.
 */
export function parseCreativeLayoutV1(value: unknown): CreativeLayoutV1 | null {
  const r = base(value, 'creative-layout', ['look', 'frames']);
  const values = r && readDenseDataArray(r.frames, LAYOUT_FRAME_ORDER.length);
  if (!r || !oneOf(r.look, LOOKS) || !values || values.length < LAYOUT_FRAME_ORDER.length - 1) return null;
  const frames = denseOutput<CreativeStudioLayoutFrameV1>();
  const seen = new Set<CreativeStudioLayoutFrameV1['role']>();
  let previous = -1;
  for (let index = 0; index < values.length; index += 1) {
    const parsed = layoutFrame(values[index]);
    if (!parsed) return null;
    const rank = LAYOUT_FRAME_ORDER.indexOf(parsed.role);
    // Strictly increasing rank pins the canonical order and caps every role at one.
    if (rank <= previous) return null;
    previous = rank;
    seen.add(parsed.role);
    defineDense(frames, index, parsed);
  }
  if (!seen.has('image') || !seen.has('headline') || !seen.has('body') || !seen.has('treatment')) return null;
  return frozen({ version: CREATIVE_STUDIO_V1, kind: 'creative-layout', look: r.look, frames: freezeDense(frames) });
}
export function parseDesignCandidateSpecV1(value: unknown): DesignCandidateSpecV1 | null { const r = base(value, 'design-candidate-spec', ['briefDigest', 'brandPolicyDigest', 'referenceBoardDigest', 'source', 'directionDigest', 'canvasWidth', 'canvasHeight', 'layout', 'elements']); const binding = r && source(r.source); const layout = r && parseCreativeLayoutV1(r.layout); const items = r && readDenseDataArray(r.elements, 32); if (!r || !digest(r.briefDigest) || !(r.brandPolicyDigest === null || digest(r.brandPolicyDigest)) || !digest(r.referenceBoardDigest) || !binding || !digest(r.directionDigest) || !integer(r.canvasWidth, 1, 100_000) || !integer(r.canvasHeight, 1, 100_000) || !layout || !items) return null; const elements = denseOutput<StudioDesignElementV1>(); for (let index = 0; index < items.length; index += 1) { const parsed = element(items[index]); if (!parsed) return null; defineDense(elements, index, parsed); } return frozen({ version: CREATIVE_STUDIO_V1, kind: 'design-candidate-spec', briefDigest: r.briefDigest, brandPolicyDigest: r.brandPolicyDigest, referenceBoardDigest: r.referenceBoardDigest, source: binding, directionDigest: r.directionDigest, canvasWidth: r.canvasWidth, canvasHeight: r.canvasHeight, layout, elements: freezeDense(elements) }); }
export function parseDesignCandidateArtifactV1(value: unknown): DesignCandidateArtifactV1 | null { const r = base(value, 'design-candidate-artifact', ['candidateDigest', 'materializationDigest', 'source', 'previewDigest', 'previewWidth', 'previewHeight', 'previewByteLength']); const binding = r && source(r.source); return r && digest(r.candidateDigest) && digest(r.materializationDigest) && binding && digest(r.previewDigest) && integer(r.previewWidth, 1, 2048) && integer(r.previewHeight, 1, 2048) && integer(r.previewByteLength, 1, 1_048_576) ? frozen({ version: CREATIVE_STUDIO_V1, kind: 'design-candidate-artifact', candidateDigest: r.candidateDigest, materializationDigest: r.materializationDigest, source: binding, previewDigest: r.previewDigest, previewWidth: r.previewWidth, previewHeight: r.previewHeight, previewByteLength: r.previewByteLength }) : null; }
export function parseDesignCritiqueV1(value: unknown): DesignCritiqueV1 | null { const r = base(value, 'design-critique', ['role', 'candidateDigest', 'disposition', 'rationale', 'evidence']); const evidence = r && strings(r.evidence, 8); return r && oneOf(r.role, ROLES) && digest(r.candidateDigest) && oneOf(r.disposition, DISPOSITIONS) && text(r.rationale, 512) && evidence ? frozen({ version: CREATIVE_STUDIO_V1, kind: 'design-critique', role: r.role, candidateDigest: r.candidateDigest, disposition: r.disposition, rationale: r.rationale, evidence }) : null; }
function task(value: unknown): StudioTaskV1 | null { const r = readExactDataRecord(value, { required: ['task', 'status', 'subjectDigest', 'dependsOn'] }); const dependsOn = r && digests(r.dependsOn, 16); return r && oneOf(r.task, TASKS) && oneOf(r.status, TASK_STATUSES) && digest(r.subjectDigest) && dependsOn && !Array.prototype.includes.call(dependsOn, r.subjectDigest) ? frozen({ task: r.task, status: r.status, subjectDigest: r.subjectDigest, dependsOn }) : null; }
export function parseStudioTaskGraphV1(value: unknown): StudioTaskGraphV1 | null { const r = base(value, 'studio-task-graph', ['tasks']); const values = r && readDenseDataArray(r.tasks, 16); if (!r || !values) return null; const tasks: StudioTaskV1[] = []; for (const value of values) { const parsed = task(value); if (!parsed || tasks.some((current) => current.subjectDigest === parsed.subjectDigest)) return null; tasks.push(parsed); } const bySubject = new Map(tasks.map((item) => [item.subjectDigest, item])); const visiting = new Set<StudioDigest>(); const visited = new Set<StudioDigest>(); const cycle = (subject: StudioDigest): boolean => { if (visiting.has(subject)) return true; if (visited.has(subject)) return false; const item = bySubject.get(subject); if (!item) return true; visiting.add(subject); for (let index = 0; index < item.dependsOn.length; index += 1) if (cycle(item.dependsOn[index]!)) return true; visiting.delete(subject); visited.add(subject); return false; }; return tasks.some((item) => cycle(item.subjectDigest)) ? null : frozen({ version: CREATIVE_STUDIO_V1, kind: 'studio-task-graph', tasks: Object.freeze(tasks) }); }
export function parseStudioDecisionV1(value: unknown): StudioDecisionV1 | null { const r = base(value, 'studio-decision', ['candidateDigest', 'materializationDigest', 'previewDigest', 'evidenceDigest', 'rationale', 'accepted']); return r && digest(r.candidateDigest) && digest(r.materializationDigest) && digest(r.previewDigest) && digest(r.evidenceDigest) && text(r.rationale, 512) && typeof r.accepted === 'boolean' ? frozen({ version: CREATIVE_STUDIO_V1, kind: 'studio-decision', candidateDigest: r.candidateDigest, materializationDigest: r.materializationDigest, previewDigest: r.previewDigest, evidenceDigest: r.evidenceDigest, rationale: r.rationale, accepted: r.accepted }) : null; }
/** Exact artifact binding check for both human acceptance and rejection. */
export function decisionMatchesCandidateArtifactV1(decisionValue: unknown, artifactValue: unknown): boolean { const decision = parseStudioDecisionV1(decisionValue); const artifact = parseDesignCandidateArtifactV1(artifactValue); return decision !== null && artifact !== null && decision.candidateDigest === artifact.candidateDigest && decision.materializationDigest === artifact.materializationDigest && decision.previewDigest === artifact.previewDigest; }
export function parseStudioReceiptV1(value: unknown): StudioReceiptV1 | null { const r = base(value, 'studio-receipt', ['briefDigest', 'source', 'generation', 'candidateDigest', 'materializationDigest', 'previewDigest', 'evidenceDigest', 'decisionDigest', 'materializerVersion', 'mappingVersion', 'publicationKind', 'revision', 'outcome']); const binding = r && source(r.source); return r && digest(r.briefDigest) && binding && integer(r.generation, 0, Number.MAX_SAFE_INTEGER) && digest(r.candidateDigest) && digest(r.materializationDigest) && digest(r.previewDigest) && digest(r.evidenceDigest) && digest(r.decisionDigest) && r.materializerVersion === CREATIVE_STUDIO_CANVAS_MATERIALIZER_V1 && r.mappingVersion === CREATIVE_STUDIO_MATERIALIZATION_MAPPING_V1 && r.publicationKind === 'new-unsaved-editable-tab' && r.revision === 1 && oneOf(r.outcome, ['selected', 'published', 'cancelled', 'failed'] as const) ? frozen({ version: CREATIVE_STUDIO_V1, kind: 'studio-receipt', briefDigest: r.briefDigest, source: binding, generation: r.generation, candidateDigest: r.candidateDigest, materializationDigest: r.materializationDigest, previewDigest: r.previewDigest, evidenceDigest: r.evidenceDigest, decisionDigest: r.decisionDigest, materializerVersion: CREATIVE_STUDIO_CANVAS_MATERIALIZER_V1, mappingVersion: CREATIVE_STUDIO_MATERIALIZATION_MAPPING_V1, publicationKind: 'new-unsaved-editable-tab', revision: 1, outcome: r.outcome }) : null; }
export function parseCreativeStudioSessionV1(value: unknown): CreativeStudioSessionV1 | null { const r = base(value, 'creative-studio-session', ['phase', 'briefDigest', 'source', 'generation', 'candidateDigests', 'selectedCandidateDigest', 'publishedReceiptDigest']); const binding = r && source(r.source); const candidates = r && digests(r.candidateDigests, 4); if (!r || !oneOf(r.phase, PHASES) || !digest(r.briefDigest) || !binding || !integer(r.generation, 0, Number.MAX_SAFE_INTEGER) || !candidates || !(r.selectedCandidateDigest === null || digest(r.selectedCandidateDigest)) || !(r.publishedReceiptDigest === null || digest(r.publishedReceiptDigest))) return null; const selectedDigest = r.selectedCandidateDigest; const receiptDigest = r.publishedReceiptDigest; const selected = selectedDigest !== null; const receipt = receiptDigest !== null; if (selectedDigest !== null && !Array.prototype.includes.call(candidates, selectedDigest)) return null; if ((r.phase === 'briefing' || r.phase === 'directions') && (candidates.length || selected || receipt)) return null; if (r.phase === 'rendering' && (selected || receipt)) return null; if (r.phase === 'review' && (!candidates.length || selected || receipt)) return null; if (r.phase === 'selected' && (!candidates.length || !selected || receipt)) return null; if (r.phase === 'published' && (!candidates.length || !selected || !receipt)) return null; if ((r.phase === 'cancelled' || r.phase === 'failed') && (selected || receipt)) return null; return frozen({ version: CREATIVE_STUDIO_V1, kind: 'creative-studio-session', phase: r.phase, briefDigest: r.briefDigest, source: binding, generation: r.generation, candidateDigests: candidates, selectedCandidateDigest: selectedDigest, publishedReceiptDigest: receiptDigest }); }

const PARSERS = [parseCreativeStudioBriefV1, parseBrandPolicyV1, parseReferenceBoardV1, parseCreativeDirectionV1, parseCreativeLayoutV1, parseDesignCandidateSpecV1, parseDesignCandidateArtifactV1, parseDesignCritiqueV1, parseStudioTaskGraphV1, parseStudioDecisionV1, parseStudioReceiptV1, parseCreativeStudioSessionV1] as const;
export function canonicalCreativeStudioArtifactV1(value: unknown): string { for (const parse of PARSERS) { const parsed = parse(value); if (parsed) return canonicalStableJson(parsed, AUTOMATION_CORE_BUDGETS.parser); } throw new TypeError('Invalid Creative Studio V1 artifact.'); }
export async function digestCreativeStudioArtifactV1(value: unknown): Promise<StudioDigest> { return digestCanonicalJson(JSON.parse(canonicalCreativeStudioArtifactV1(value)), AUTOMATION_CORE_BUDGETS.parser, { domain: CREATIVE_STUDIO_V1 }); }

type SessionUpdate = Readonly<{ candidateDigests?: readonly StudioDigest[]; selectedCandidateDigest?: StudioDigest | null; publishedReceiptDigest?: StudioDigest | null; publicationReceipt?: unknown; }>;
const TRANSITIONS: Readonly<Record<StudioSessionPhaseV1, readonly StudioSessionPhaseV1[]>> = Object.freeze({ briefing: ['directions', 'cancelled', 'failed'], directions: ['rendering', 'cancelled', 'failed'], rendering: ['review', 'cancelled', 'failed'], review: ['rendering', 'selected', 'cancelled', 'failed'], selected: ['published', 'cancelled', 'failed'], published: [], cancelled: [], failed: [] });
function safeSessionUpdate(value: unknown): SessionUpdate | null { const record = readExactDataRecord(value, { required: [], optional: ['candidateDigests', 'selectedCandidateDigest', 'publishedReceiptDigest', 'publicationReceipt'] }); if (!record) return null; if (OWN.call(record, 'candidateDigests') && !digests(record.candidateDigests, 4)) return null; if (OWN.call(record, 'selectedCandidateDigest') && record.selectedCandidateDigest !== null && !digest(record.selectedCandidateDigest)) return null; if (OWN.call(record, 'publishedReceiptDigest') && record.publishedReceiptDigest !== null && !digest(record.publishedReceiptDigest)) return null; if (OWN.call(record, 'publicationReceipt') && !parseStudioReceiptV1(record.publicationReceipt)) return null; return record; }
/**
 * Publication is the sole terminal forward transition. The receipt object and
 * its caller-computed canonical digest are lineage witnesses only; this parser
 * neither persists them nor grants mutation or storage authority.
 */
export async function transitionCreativeStudioSessionV1(session: CreativeStudioSessionV1, next: StudioSessionPhaseV1, update: SessionUpdate): Promise<CreativeStudioSessionV1 | null> { const current = parseCreativeStudioSessionV1(session); const safeUpdate = safeSessionUpdate(update); if (!current || !safeUpdate || !oneOf(next, PHASES) || !TRANSITIONS[current.phase].includes(next)) return null; const candidates = (OWN.call(safeUpdate, 'candidateDigests') ? safeUpdate.candidateDigests : current.candidateDigests) ?? current.candidateDigests; const selected = (OWN.call(safeUpdate, 'selectedCandidateDigest') ? safeUpdate.selectedCandidateDigest : current.selectedCandidateDigest) ?? null; const receipt = (OWN.call(safeUpdate, 'publishedReceiptDigest') ? safeUpdate.publishedReceiptDigest : current.publishedReceiptDigest) ?? null; if (next === 'published') { const publication = OWN.call(safeUpdate, 'publicationReceipt') ? parseStudioReceiptV1(safeUpdate.publicationReceipt) : null; const sameCandidates = candidates.length === current.candidateDigests.length && Array.prototype.every.call(candidates, (candidate: StudioDigest, index: number) => candidate === current.candidateDigests[index]); if (!publication || !receipt || !sameCandidates || selected !== current.selectedCandidateDigest || publication.outcome !== 'published' || publication.briefDigest !== current.briefDigest || publication.generation !== current.generation || publication.source.sourceDigest !== current.source.sourceDigest || publication.source.sourceRevision !== current.source.sourceRevision || publication.candidateDigest !== current.selectedCandidateDigest || !Array.prototype.includes.call(candidates, publication.candidateDigest) || await digestCreativeStudioArtifactV1(publication) !== receipt) return null; }
  return parseCreativeStudioSessionV1({ version: CREATIVE_STUDIO_V1, kind: 'creative-studio-session', phase: next, briefDigest: current.briefDigest, source: current.source, generation: current.generation, candidateDigests: candidates, selectedCandidateDigest: selected, publishedReceiptDigest: receipt }); }
