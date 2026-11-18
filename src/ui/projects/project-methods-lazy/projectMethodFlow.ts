import { sha256Text } from '@/lib/automation/core/digest';
import { INTERNAL_METHOD_ERROR, reportBrowserMethodError } from '@/lib/automation/generalImage/methodInvocation';
import { listProjectMethods, saveProjectRecipeMethod, deleteProjectMethod, type GeneralImageMethodFence } from '@/lib/automation/generalImage/methodLibrary';
import { deriveClassicalSubject, deriveLocalSubjectEvidence } from '@/lib/automation/generalImage/methodLocalSubject';
import { acceptMethodSampleTrial, createMethodSampleProof, nameMethodSampleProof, methodSampleWitness, runMethodSampleTrial,
  type MethodProofContext, type MethodSampleProof, type MethodSampleTrial, type MethodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import { suggestMethodSamples, type MethodSampleOption } from '@/lib/automation/generalImage/methodSampleSelection';
import { editMethodVersion, methodVersionView } from '@/lib/automation/generalImage/methodVersionModel';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import type { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import type { ProjectMethodExecutionPorts } from '@/lib/automation/project/jobs/projectMethodExecutor';
import { createProjectMethodSubmission } from '@/lib/automation/project/jobs/projectMethodPlan';
import { ProjectMethodSourceError } from '@/lib/automation/project/jobs/projectMethodSourceReader';
import type { AutomationJobItem, AutomationJobSubmission } from '@/lib/automation/project/jobs/types';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { projectMethodReasonText } from './projectMethodsCopy';
import { projectMethodSubjectEvidence } from './projectMethodSamConnection';
import { isBoundedLocalLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import { libraryThumbnailDataUrl } from '@/lib/library/libraryDb';

export type ProjectMethodSourceReader = (project: LibraryProject, documentRefId: string) => Promise<LocalMethodSource>;

/** A stored thumbnail is decoded only as a bounded local data URL; any other string could fetch. */
export async function localThumbnailDataUrl(ref: Pick<LibraryDocumentRef, 'thumbnail'>): Promise<string | null> {
  const value = await libraryThumbnailDataUrl(ref.thumbnail).catch(() => null);
  return isBoundedLocalLibraryThumbnail(value) ? value : null;
}

// ── Samples ─────────────────────────────────────────────────────────────────
export interface ThumbnailPixels { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }
/** The thumbnail supplies grouping and a first estimate for sample suggestions. */
export function projectSampleFeatures(pixels: ThumbnailPixels | null): Pick<MethodSampleOption, 'group' | 'alpha' | 'plainBackground' | 'subjectConfidence' | 'tone' | 'materialRisk'> {
  if (!pixels || pixels.width < 2 || pixels.height < 2 || pixels.data.length !== pixels.width * pixels.height * 4) {
    return { group: 'Unknown', alpha: null, plainBackground: null, subjectConfidence: null, tone: null, materialRisk: null };
  }
  const { width, height, data } = pixels;
  let transparent = 0, luminance = 0;
  for (let i = 0; i < width * height; i++) {
    if (data[i * 4 + 3]! < 250) transparent++;
    luminance += (0.2126 * data[i * 4]! + 0.7152 * data[i * 4 + 1]! + 0.0722 * data[i * 4 + 2]!) / 255;
  }
  const border: number[][] = [[], [], []];
  for (let x = 0; x < width; x++) for (const y of [0, height - 1]) for (let c = 0; c < 3; c++) border[c]!.push(data[(y * width + x) * 4 + c]!);
  for (let y = 1; y < height - 1; y++) for (const x of [0, width - 1]) for (let c = 0; c < 3; c++) border[c]!.push(data[(y * width + x) * 4 + c]!);
  const spread = Math.max(...border.map(values => {
    const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
    return Math.sqrt(values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length);
  }));
  const alpha = transparent / (width * height);
  const plainBackground = Math.max(0, Math.min(1, 1 - spread / 48));
  const { evidence } = deriveClassicalSubject({ width, height, rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) });
  return { group: alpha > 0.01 ? 'Transparent background' : plainBackground >= 0.7 ? 'Plain background' : 'Busy background',
    alpha, plainBackground, subjectConfidence: evidence.confidence, tone: luminance / (width * height), materialRisk: null };
}

export interface ProjectSampleOption extends MethodSampleOption {
  readonly hasPreview: boolean;
  /** Only the original can confirm a subject refusal in the preview. */
  readonly subjectRefusal: { readonly reason: string; readonly route?: string } | null;
}

/** Try still reads and binds its own witness. Neither the thumbnail nor this assessment is proof. */
export async function projectSampleOption(ref: LibraryDocumentRef, thumbnail: string | null, pixels: ThumbnailPixels | null): Promise<ProjectSampleOption> {
  // The digest is over the thumbnail bytes, not the storage reference, so it does not change when a project is reread.
  const digest = await sha256Text(`${ref.id}\n${ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : ref.source.kind}\n${thumbnail ?? ''}`);
  return { sample: { id: ref.id, sourceIdentity: ref.id, revision: 'thumbnail', originalByteDigest: digest, pixelDigest: digest,
    width: Math.max(1, ref.width), height: Math.max(1, ref.height), decoder: 'thumbnail', orientation: 1, profile: 'srgb', originalProfile: null },
  ...projectSampleFeatures(pixels), hasPreview: pixels !== null, subjectRefusal: null };
}
export async function confirmProjectSampleSubject(option: ProjectSampleOption, version: GeneralImageMethodVersion,
  source: LocalMethodSource, signal?: AbortSignal): Promise<ProjectSampleOption> {
  if (version.definition.schema !== 'general-image-method-v6') return option;
  const evidence = await projectMethodSubjectEvidence(version.definition, source, signal, true);
  signal?.throwIfAborted();
  const refusal = evidence?.refusalReason;
  // A missing model leaves an open question. Try can load the model as part of the requested run.
  if (refusal?.split('; ').includes('local-object-model-unavailable')) return { ...option, subjectConfidence: null };
  if (refusal) return { ...option, subjectConfidence: 0, subjectRefusal: { reason: refusal, route: evidence?.route } };
  if (!evidence?.alpha) return { ...option, subjectConfidence: null };
  const anchorClipped = version.definition.artifact.helpers.some(helper => helper.op === 'frame-subject' && helper.edgeClipped === 'anchor-flush');
  const subject = deriveLocalSubjectEvidence(source, {
    alpha: evidence.alpha, confidence: evidence.confidence ?? 0, reason: null, route: evidence.route ?? 'admitted-matte', borderContact: 0,
  }, anchorClipped);
  return { ...option, subjectConfidence: subject.confidence, subjectRefusal: subject.reason ? { reason: subject.reason, route: subject.route } : null };
}

export function suggestProjectSamples(options: readonly MethodSampleOption[]): readonly string[] {
  return suggestMethodSamples(options, Math.min(5, Math.max(3, Math.min(options.length, 3 + Math.floor(options.length / 8))))).selected.map(o => o.sample.id);
}

// ── Proof ───────────────────────────────────────────────────────────────────
export class ProjectMethodStaleSampleError extends Error {}

export interface ProjectSampleTrial {
  readonly refId: string;
  readonly witness: MethodSampleWitness | null;
  readonly trial: MethodSampleTrial | null;
  readonly reason: string | null;
}
/** Runs the version on each sample on this device. Nothing is written, kept or sent. */
export async function tryProjectMethodOnSamples(project: LibraryProject, version: GeneralImageMethodVersion, parameters: MethodProofContext['parameters'],
  refIds: readonly string[], readSource: ProjectMethodSourceReader, onProgress?: (done: number, trial: ProjectSampleTrial) => void,
  signal?: AbortSignal, subjectEvidence?: ProjectMethodExecutionPorts['subjectEvidence']): Promise<ProjectSampleTrial[]> {
  const trials: ProjectSampleTrial[] = [];
  for (const refId of refIds) {
    if (signal?.aborted) break;
    let result: ProjectSampleTrial;
    try {
      const source = await readSource(project, refId);
      if (signal?.aborted) break;
      const witness = await methodSampleWitness(refId, source);
      if (signal?.aborted) break;
      // Samples see the same on-device subject evidence the batch run will, so the proof describes the run.
      const evidence = witness ? await subjectEvidence?.(version.definition, source, signal) : undefined;
      if (signal?.aborted) break;
      const trial = witness ? await runMethodSampleTrial(version, witness, evidence ? { ...source, evidence } : source, parameters) : null;
      result = { refId, witness, trial, reason: !trial ? projectMethodReasonText([]) : trial.result.status === 'needs-check' ? projectMethodReasonText(trial.result.receipt.failures, trial.result.receipt.subject?.route) : null };
    } catch (error) {
      if (signal?.aborted) break;
      const reason = error instanceof ProjectMethodStaleSampleError ? 'stale-sample'
        : error instanceof ProjectMethodSourceError ? error.reason : INTERNAL_METHOD_ERROR;
      if (reason === INTERNAL_METHOD_ERROR) reportBrowserMethodError(error);
      result = { refId, witness: null, trial: null, reason: projectMethodReasonText([reason]) };
    }
    if (signal?.aborted) break;
    trials.push(result);
    onProgress?.(trials.length, result);
    await new Promise<void>(resolve => setTimeout(resolve, 0));
  }
  return trials;
}
export const acceptProjectSample = (trial: ProjectSampleTrial) => trial.trial ? acceptMethodSampleTrial(trial.trial) : Promise.resolve(false);

/** The proof binds the exact context in force when every sample was accepted. */
export async function proveProjectMethod(version: GeneralImageMethodVersion, parameters: MethodProofContext['parameters'], trials: readonly ProjectSampleTrial[], name?: string) {
  if (trials.some(t => !t.trial || !t.witness)) return null;
  const context: MethodProofContext = { version, parameters, samples: trials.map(t => t.witness!) };
  const checked = trials.map(t => t.trial!);
  if (name !== undefined) return nameMethodSampleProof(context, checked, name);
  const proof = await createMethodSampleProof(context, checked);
  return proof ? { context, proof } : null;
}

export type ProjectMethodSaveOutcome = 'saved' | 'stale' | 'quota' | 'failed';
/**
 * Save checks the proof against the context the person sees now. A change after the samples were accepted makes the proof
 * stale and nothing is written.
 */
export async function saveProvenProjectMethod(projectId: string, current: MethodProofContext, proof: MethodSampleProof | null): Promise<ProjectMethodSaveOutcome> {
  const list = await listProjectMethods(projectId);
  if (list.status !== 'ready') return 'failed';
  const view = await methodVersionView(current, proof, list.methods);
  if (view.proofStatus !== 'proven' || !proof) return 'stale';
  if (!view.canSave) return view.saved ? 'saved' : 'quota';
  const saved = await saveProjectRecipeMethod(projectId, list.fence, current, proof, () => true);
  return saved.status === 'saved' || saved.status === 'existing' ? 'saved' : saved.status === 'quota' ? 'quota' : saved.status === 'invalid' ? 'stale' : 'failed';
}

// ── Saved methods ───────────────────────────────────────────────────────────
export interface SavedProjectMethod {
  readonly methodId: string;
  readonly name: string;
  readonly versions: readonly { readonly version: GeneralImageMethodVersion; readonly proof: MethodSampleProof }[];
}
export async function readSavedProjectMethods(projectId: string): Promise<{ readonly methods: readonly SavedProjectMethod[]; readonly fence: GeneralImageMethodFence } | null> {
  const list = await listProjectMethods(projectId);
  if (list.status !== 'ready') return null;
  const groups = new Map<string, SavedProjectMethod['versions'][number][]>();
  for (const version of list.methods) {
    if (version.definition.schema !== 'general-image-method-v6') continue;
    const proof = list.evidence.find(e => e.methodId === version.methodId && e.contentDigest === version.contentDigest)?.summary.sampleProof;
    if (!proof) continue;
    groups.set(version.methodId, [...(groups.get(version.methodId) ?? []), { version, proof }]);
  }
  const methods = [...groups.entries()].map(([methodId, versions]) => {
    const sorted = versions.sort((a, b) => a.version.version - b.version.version);
    return { methodId, name: sorted.at(-1)!.version.definition.name, versions: sorted };
  }).sort((a, b) => a.name.localeCompare(b.name));
  return { methods, fence: list.fence };
}
/** A rename or change makes a successor version; the old version and its proof stay untouched. */
export async function successorProjectMethod(base: GeneralImageMethodVersion, history: readonly GeneralImageMethodVersion[], next: GeneralImageMethodVersion) {
  const edited = await editMethodVersion(base, history, { definition: next.definition });
  return edited && { ...edited, provenance: next.provenance };
}
export async function deleteProjectMethodVersion(projectId: string, version: GeneralImageMethodVersion): Promise<boolean> {
  const list = await listProjectMethods(projectId);
  if (list.status !== 'ready') return false;
  return (await deleteProjectMethod(projectId, list.fence, version.methodId, version.contentDigest)).status === 'deleted';
}

// ── Run ─────────────────────────────────────────────────────────────────────
type ProjectMethodRunStart = { readonly state: 'reading'; readonly done: number; readonly total: number }
  | { readonly state: 'submitted'; readonly jobId: string; readonly unreadable: readonly string[] }
  | { readonly state: 'failed' };
const runStarts = new Map<string, ProjectMethodRunStart>();
const runStartListeners = new Set<() => void>();
export const projectMethodRunStart = (projectId: string) => runStarts.get(projectId) ?? null;
export function subscribeProjectMethodRunStarts(listener: () => void): () => void {
  runStartListeners.add(listener);
  return () => { runStartListeners.delete(listener); };
}
function setRunStart(projectId: string, run: ProjectMethodRunStart | null): void {
  if (run) runStarts.set(projectId, run); else runStarts.delete(projectId);
  for (const listener of runStartListeners) listener();
}
export function consumeProjectMethodRunStart(projectId: string, run: ProjectMethodRunStart): void {
  if (run.state !== 'reading' && runStarts.get(projectId) === run) setRunStart(projectId, null);
}

/** Reading source photos begins with Run Method and continues if the dialog is closed. */
export async function startProjectMethodRun(projectId: string, total: number,
  submit: (progress: (done: number) => void) => Promise<{ readonly jobId: string; readonly unreadable: readonly string[] }>): Promise<void> {
  if (runStarts.get(projectId)?.state === 'reading') return;
  const progress = (done: number) => setRunStart(projectId, { state: 'reading', done, total });
  progress(0);
  try { setRunStart(projectId, { state: 'submitted', ...await submit(progress) }); }
  catch { setRunStart(projectId, { state: 'failed' }); }
}

/**
 * Freezes each target's exact source into a Job. The run stages results detached from the project; nothing reaches a
 * project head or History until the person keeps a result.
 */
export async function projectMethodRunSubmission(project: LibraryProject, version: GeneralImageMethodVersion, proof: MethodSampleProof,
  refIds: readonly string[], readSource: ProjectMethodSourceReader, onProgress?: (done: number) => void): Promise<{ submission: AutomationJobSubmission; unreadable: readonly string[] }> {
  const targets: { documentRefId: string; source: MethodSampleWitness }[] = [];
  const unreadable: string[] = [];
  for (const refId of refIds) {
    try {
      const witness = await methodSampleWitness(refId, await readSource(project, refId));
      if (witness) targets.push({ documentRefId: refId, source: witness }); else unreadable.push(refId);
    } catch { unreadable.push(refId); }
    onProgress?.(targets.length + unreadable.length);
  }
  if (!targets.length) throw new Error('no-readable-targets');
  const submission = await createProjectMethodSubmission({ dedupeKey: `project-method:${project.id}:${version.methodId}:${version.version}:${crypto.randomUUID()}`,
    project, version, proof, targets });
  return { submission, unreadable };
}

// ── Review ──────────────────────────────────────────────────────────────────
export interface ProjectMethodResultRow {
  readonly ordinal: number;
  readonly documentRefId: string;
  readonly state: 'pending' | 'running' | 'changed' | 'needs-check' | 'kept' | 'undone' | 'uncertain';
  readonly reason: string | null;
  readonly missing?: true;
}
export async function projectMethodResultRows(database: AutomationJobsDatabase, jobId: string, options: {
  readonly finishedTargets?: readonly { documentRefId: string }[];
  readonly reconcileUndo?: (item: AutomationJobItem) => Promise<'kept' | 'undone' | 'uncertain'>;
} = {}): Promise<ProjectMethodResultRow[]> {
  const { items } = await database.listItems(jobId);
  const { finishedTargets, reconcileUndo } = options;
  const byOrdinal = new Map(items.map(item => [item.ordinal, item]));
  const review = finishedTargets?.length ? finishedTargets.map((target, ordinal) => ({
    ordinal, documentRefId: target.documentRefId, item: byOrdinal.get(ordinal),
  })) : items.map(item => ({ ordinal: item.ordinal, documentRefId: item.documentRefId, item }));
  const rows: ProjectMethodResultRow[] = [];
  for (const { ordinal, documentRefId, item } of review) {
    if (!item || item.documentRefId !== documentRefId || finishedTargets?.length && item.status === 'succeeded' && !item.methodResult) {
      rows.push({ ordinal, documentRefId, state: 'needs-check', reason: null, missing: true });
      continue;
    }
    const keep = item.methodKeep?.state === 'undo-intent' && reconcileUndo ? await reconcileUndo(item) : item.methodKeep?.state;
    let failures: string[] = [];
    let subjectRoute: string | undefined;
    try {
      const receipt: unknown = item.methodFailureJson ? JSON.parse(item.methodFailureJson) : null;
      const summary = receipt as { failures?: unknown; subject?: { route?: unknown } } | null;
      const recorded = summary?.failures;
      if (typeof summary?.subject?.route === 'string') subjectRoute = summary.subject.route;
      if (Array.isArray(recorded)) failures = recorded.filter((reason): reason is string => typeof reason === 'string');
    } catch { /* Missing failure details leave the original skip reason available. */ }
    const state: ProjectMethodResultRow['state'] = keep === 'kept' ? 'kept' : keep === 'undone' ? 'undone' : keep ? 'uncertain'
      : item.status === 'succeeded' ? 'changed' : item.status === 'skipped' ? 'needs-check' : item.status === 'running' ? 'running'
        : item.status === 'uncertain' ? 'uncertain' : 'pending';
    rows.push({ ordinal, documentRefId, state,
      reason: state === 'needs-check' ? (failures.length ? projectMethodReasonText(failures, subjectRoute) : item.skipReason) : null });
  }
  return rows;
}
/** Keep All Ready names only the results that the Keep journal still allows the person to keep. */
export function passingOrdinals(rows: readonly ProjectMethodResultRow[]): number[] {
  return rows.filter(row => row.state === 'changed').map(row => row.ordinal);
}
