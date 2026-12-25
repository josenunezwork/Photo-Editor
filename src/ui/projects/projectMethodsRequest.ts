import type { ProjectLookProposalHandoff } from '@/ui/projects/catalogue-flow/useProjectLookAuthoring';
/**
 * Ask offers "Make These Consistent" as a starting point; the project page owns the flow. This entry-safe channel
 * carries only the project id across that boundary.
 */
export const PROJECT_METHODS_LAUNCH = 'Make These Consistent';
/**
 * The project header's way into the same dialog. The suggested look on the page is the usual way to a first look, so the
 * header names what the dialog holds beyond it: saved looks, and a look made step by step.
 */
export const PROJECT_LOOKS_LAUNCH = 'Looks…';
export const PROJECT_METHODS_LAUNCH_HINT = 'Your saved looks, or make one on a few photos and apply it to the rest. Nothing changes until you keep it.';
export const APPLY_PROJECT_LOOK_LABEL = 'Apply a Look to This Photo…';
export const APPLY_PROJECT_LOOK_UNSAVED = 'Save this photo to the project first.';

const importGuards = new Map<string, () => boolean>();

export function registerProjectMethodImportGuard(projectId: string, isImporting: () => boolean): () => void {
  importGuards.set(projectId, isImporting);
  return () => { if (importGuards.get(projectId) === isImporting) importGuards.delete(projectId); };
}

export function projectMethodImportBusy(projectId: string): boolean {
  return importGuards.get(projectId)?.() ?? false;
}

export interface ProjectMethodsRequestOptions {
  readonly repeatGoal?: string;
  readonly targetPhotoIds?: readonly string[];
  /** Open the dialog the way the project header's Looks… does, rather than as Make These Consistent. */
  readonly looks?: true;
}

let pending: ({ readonly projectId: string } & ProjectMethodsRequestOptions) | null = null;
const listeners = new Set<() => void>();

export function requestProjectMethods(projectId: string, options?: string | ProjectMethodsRequestOptions): void {
  const normalized: ProjectMethodsRequestOptions = typeof options === 'string'
    ? { repeatGoal: options }
    : {
      ...(options?.repeatGoal ? { repeatGoal: options.repeatGoal } : {}),
      ...(options?.targetPhotoIds?.length ? { targetPhotoIds: [...options.targetPhotoIds] } : {}),
      ...(options?.looks ? { looks: true as const } : {}),
    };
  // A one-photo Look request from the editor takes precedence over a queued Review return from Open in Editor.
  if (normalized.targetPhotoIds?.length) {
    if (pendingReview?.projectId === projectId) pendingReview = null;
    reviewReturns.delete(projectId);
  }
  pending = { projectId, ...normalized };
  for (const listener of listeners) listener();
}
export function takeProjectMethodsRequest(projectId: string): ProjectMethodsRequestOptions | null {
  if (pending?.projectId !== projectId) return null;
  const request = pending;
  pending = null;
  return request;
}
/**
 * Keeping a result borrows the photo in a transient tab, which can remount the project page. The open flow, and the
 * run it is reviewing, survive that remount here for the rest of the session.
 */
export interface ProjectMethodNewPhotoScope {
  readonly methodId?: string;
  readonly photoIds: readonly string[];
  readonly waitingToTry?: true;
}
export type ProjectMethodReviewSection = 'progress' | 'ready' | 'stopped' | 'checks';

/** A look another project owns, or a brand kit's, that this project was started with. */
export type ProjectStartLook =
  | { readonly kind: 'project'; readonly projectId: string; readonly projectCreatedAt: number; readonly methodId: string }
  | { readonly kind: 'brand-kit'; readonly kitId: string };

export interface OpenProjectMethodsFlow {
  readonly repeatGoal?: string;
  /** Run Automation… chose a recipe-batch recorded automation: its id (names are not unique). */
  readonly recipeAutomationId?: string;
  readonly reviewJobId: string | null;
  readonly reviewSection?: ProjectMethodReviewSection;
  /** With `reviewSection: 'checks'`: Review opens on this photo's card. */
  readonly reviewPhotoId?: string;
  /** Review opens its results in Storefront Grid, Most Different First. */
  readonly reviewTogether?: true;
  readonly newPhotos?: ProjectMethodNewPhotoScope;
  readonly staleLookId?: string;
  readonly targetPhotoIds?: readonly string[];
  /** Change… on the page's suggested look: the dialog opens on its settings step with these samples and settings. */
  readonly lookProposal?: ProjectLookProposalHandoff;
  /** Try Look… on a project started from a template: the dialog opens on its samples with this look's settings. */
  readonly startLook?: ProjectStartLook;
  /** Opened from a Make These Consistent entry (selection, Check Set, a product family, Ask): the dialog is titled so. */
  readonly makeConsistent?: true;
  /** "Run on this project" from a recording: every photo, whatever is selected. */
  readonly wholeProject?: true;
}
const openFlows = new Map<string, OpenProjectMethodsFlow>();
export function openProjectMethodsFlow(projectId: string): OpenProjectMethodsFlow | null { return openFlows.get(projectId) ?? null; }
export function rememberProjectMethodsFlow(projectId: string, value: OpenProjectMethodsFlow | null): void {
  if (value) openFlows.set(projectId, value); else openFlows.delete(projectId);
}
const closedRuns = new Map<string, string>();
export function rememberClosedProjectMethodRun(projectId: string, jobId: string): void { closedRuns.set(projectId, jobId); }
export function takeClosedProjectMethodRun(projectId: string): string | null {
  const jobId = closedRuns.get(projectId) ?? null;
  closedRuns.delete(projectId);
  return jobId;
}
export function subscribeProjectMethodsRequest(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

let pendingReview: { projectId: string; jobId: string } | null = null;
const reviewListeners = new Set<() => void>();
interface ProjectMethodReturn {
  readonly jobId: string;
  readonly afterRefId: string;
}
const reviewReturns = new Map<string, ProjectMethodReturn>();

export function rememberProjectMethodReturn(projectId: string, slot: ProjectMethodReturn): void {
  reviewReturns.set(projectId, slot);
  // ProjectDetail reads this on mount. Notifying now would reopen Review while the editor is opening.
  pendingReview = { projectId, jobId: slot.jobId };
}

/** Remembers where Review should put focus when it reopens on this page, without asking the page to reopen it. */
export function rememberProjectMethodFocusReturn(projectId: string, slot: ProjectMethodReturn): void {
  reviewReturns.set(projectId, slot);
}

export function takeProjectMethodReturn(projectId: string, jobId: string | null): ProjectMethodReturn | null {
  const slot = reviewReturns.get(projectId);
  if (!slot) return null;
  reviewReturns.delete(projectId);
  if (pendingReview?.projectId === projectId && pendingReview.jobId === slot.jobId) pendingReview = null;
  return slot.jobId === jobId ? slot : null;
}

export function requestProjectMethodReview(projectId: string, jobId: string): void {
  pendingReview = { projectId, jobId };
  for (const listener of reviewListeners) listener();
}

export function takeProjectMethodReview(projectId: string): string | null {
  if (pendingReview?.projectId !== projectId) return null;
  const { jobId } = pendingReview;
  pendingReview = null;
  return jobId;
}

export function subscribeProjectMethodReview(listener: () => void): () => void {
  reviewListeners.add(listener);
  return () => { reviewListeners.delete(listener); };
}

let pendingRunAutomation: { projectId: string; automationId: string } | null = null;
const runAutomationListeners = new Set<() => void>();

/** "Run on this project" after a recording is saved: the project page opens on this automation, ready to run. */
export function requestProjectRunAutomation(projectId: string, automationId: string): void {
  pendingRunAutomation = { projectId, automationId };
  for (const listener of runAutomationListeners) listener();
}

export function takeProjectRunAutomation(projectId: string): string | null {
  if (pendingRunAutomation?.projectId !== projectId) return null;
  const { automationId } = pendingRunAutomation;
  pendingRunAutomation = null;
  return automationId;
}

export function subscribeProjectRunAutomation(listener: () => void): () => void {
  runAutomationListeners.add(listener);
  return () => { runAutomationListeners.delete(listener); };
}

let pendingInstructions: string | null = null;
const instructionsListeners = new Set<() => void>();

/** Edit beside Ask's instructions: the project page unfolds Instructions for Ask and brings it into view. */
export function requestProjectInstructions(projectId: string): void {
  pendingInstructions = projectId;
  for (const listener of instructionsListeners) listener();
}

export function takeProjectInstructionsRequest(projectId: string): boolean {
  if (pendingInstructions !== projectId) return false;
  pendingInstructions = null;
  return true;
}

export function subscribeProjectInstructionsRequest(listener: () => void): () => void {
  instructionsListeners.add(listener);
  return () => { instructionsListeners.delete(listener); };
}
