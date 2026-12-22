import { PROJECT_RECIPE_OUTPUT_COPY } from './projectRecipeOutputCopy';
import { assertFullResolutionReady } from '@/lib/image/fullResolution';
import type { AutomationCanvasActions, AutomationDocumentLease, AutomationDocumentMutationAuthority, AutomationExecutionAuthority, AutomationTransientDocumentLease, CanvasActionOutcome, CanvasMutationOptions, CompositeSnapshot, CompositeSnapshotRequest, ExportRequest, SizeRequest } from '@/lib/automation/agent/canvasPort';
import type { AgentImageInspectionV1 } from '@/lib/automation/agent/agentImageInspection';
import type { AgentCheckpointDiffResultV1 } from '@/lib/automation/agent/agentObservationContractV2';

import { TextureLimitError } from '@/lib/platform/gpuTextureLimits';
import { errorMessage } from '@/lib/platform/errors';
import { exportExtension } from '@/lib/export/encode';
import { ensureReadPermission } from '@/lib/platform/fsAccess';
import { projectDocumentToFile } from '@/lib/library/projectDocuments';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { OpPreset } from '@/engine/ops/presets';

import { automationRecipeStepLabel } from './recipeStats';
import { AUTOMATION_PHOTO_ACTIONS, type AutomationPhotoActionId, type AutomationPhotoActionMethod, type AutomationRecipe, type AutomationRecipeStep, type AutomationRecipeVariables, type AutomationTextLayerStep, type AutomationVariantJob } from './recipeTypes';
import { bindAutomationRecipeParameters } from './recipeVariables';
import { builtInStyleScale, fitBuiltInRecipe } from './builtInRecipeFit';
import { AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE, automationExecutionGate } from './executionGate';
import { assertMintedStepReplayAuthority, executeMintedRecipeStep, STEP_DOES_NOT_FIT_COPY, StepDoesNotFitPhotoError } from './mintedSteps';
import { historyRecipeDigestV1 } from './historyRecipeDigest';
import { isAutomationMintedRecipeStep } from './recipeValidation';
import type {
  ProjectLookExecutableRecipeV1,
  ProjectLookTargetBindingV1,
  ProjectLookVersionCommitV1,
  ProjectLookVersionPreparationV1,
} from './libraryVersionOutput';
import {
  isSourceFileContentWitness,
  sourceFileContentWitnessMatches,
  sourceFileWitnessMatches,
  type SourceFileWitness,
} from '@/lib/automation/core/sourceFileWitness';
import {
  assertLookPresetSnapshotCoverage,
  digestLookPresetSnapshotV1,
  materializeLookPresetSnapshotV1,
  type LookPresetSnapshotV1,
} from '@/lib/automation/project/lookPresetSnapshots';
import { countNoun } from '@/lib/shell/copyFormat';

export interface AutomationEditorAdapter {
  addTextLayer: (request: AutomationTextLayerStep, authority?: AutomationDocumentMutationAuthority) => void;
  /** `scale` multiplies the preset's pixel sizes; omitted: as the preset states them. */
  applyLayerStylePreset: (presetId: string, authority?: AutomationDocumentMutationAuthority, scale?: number) => void;
  applyLookPreset: (presetId: string, authority?: AutomationDocumentMutationAuthority) => void;
  /** Applies an immutable job snapshot without resolving a mutable preset ID. */
  applyCapturedLookPreset?: (preset: OpPreset, authority?: AutomationDocumentMutationAuthority) => void;
  applyTextStylePreset: (presetId: string, authority?: AutomationDocumentMutationAuthority) => void;
  getDocumentName: () => string | null;
  /** Canvas pixels, for sizing a built-in recipe's text to the photo. */
  getDocumentSize?: () => { width: number; height: number } | null;
  /** Stable identity plus revision for proving synchronous store mutations. */
  getDocumentWitness?: () => { documentId: string; revision: number } | null;
  hasDocument: () => boolean;
  setBackgroundColor: (color: string) => void;
  setForegroundColor: (color: string) => void;
  /** Closed local adaptive surface; never provider-backed or recipe-string driven. */
  measureAdaptiveTarget?: () => Readonly<Record<string, number>> | null;
  applyAdaptiveDecision?: (decision: ReadonlyArray<{ operation: 'set-layer-opacity' | 'set-layer-visibility' | 'set-effect-enabled'; params: Readonly<Record<string, number>> }>, authority?: AutomationDocumentMutationAuthority, executionAuthority?: AutomationExecutionAuthority) => boolean | Promise<boolean>;
}

type AutomationPhotoActionAdapter = Partial<Pick<AutomationCanvasActions, AutomationPhotoActionMethod>>;

/**
 * CR8 — an opaque, one-use handle on a captured before-state.
 *
 * It is deliberately unforgeable, non-serialisable, and bound to the exact
 * document, revision, and transient lease it was minted for: a token cannot
 * be written to a job record, replayed across targets, or consumed by a
 * concurrent Agent Run observation.
 */
declare const AUTOMATION_CRITIC_EVIDENCE_TOKEN_BRAND: unique symbol;
export interface AutomationCriticEvidenceTokenV1 {
  readonly [AUTOMATION_CRITIC_EVIDENCE_TOKEN_BRAND]: true;
}

export interface AutomationCriticEvidenceIdentityV1 {
  readonly documentId: string;
  readonly documentRevision: number;
  readonly leaseId: string;
  /**
   * The inspection metric groups the critics read, supplied by the caller
   * that holds the dynamically imported evaluator. Naming them here rather
   * than importing the evaluator's exported group constant keeps every
   * runtime edge to `agent-learn-lazy` dynamic.
   */
  readonly metrics: readonly string[];
}

export interface AutomationCriticEvidenceResultV1 {
  readonly before: AgentImageInspectionV1;
  readonly after: AgentImageInspectionV1;
  readonly diff: AgentCheckpointDiffResultV1 | null;
}

/**
 * CR8 — the optional local evidence port for a durable batch target.
 *
 * Purely observational: it reads bounded numeric inspections and never
 * mutates, exports, settles, or grants. A host that cannot serve it simply
 * omits it, and every critic then reports "not measured".
 */
export interface AutomationCriticEvidencePortV1 {
  begin(input: AutomationCriticEvidenceIdentityV1): Promise<AutomationCriticEvidenceTokenV1 | null>;
  finish(
    token: AutomationCriticEvidenceTokenV1,
    input: AutomationCriticEvidenceIdentityV1,
  ): Promise<AutomationCriticEvidenceResultV1 | null>;
  revoke(token: AutomationCriticEvidenceTokenV1): void;
}

/**
 * CR8 — advisory observation points inside the ONE transient lease a durable
 * target already opens. Neither hook may mutate, and neither may fail the
 * target: the collector that supplies them owns their error handling.
 */
export interface AutomationTransientLeaseObserverV1 {
  readonly onOpened?: (lease: AutomationTransientDocumentLease) => Promise<void>;
  readonly onBeforeClose?: (lease: AutomationTransientDocumentLease) => Promise<void>;
}

export interface AutomationActionsAdapter extends AutomationPhotoActionAdapter {
  isolateSubject?: AutomationCanvasActions['isolateSubject'];
  exportComposite: (request: ExportRequest) => Promise<void>;
  fitToWindow: () => void;
  /** @deprecated Batch execution uses withTransientImageDocument. */
  openImageFile?: (file: File, mode?: 'open' | 'place') => Promise<void>;
  /** A promise when the resize finishes later: the next step waits for it. */
  resizeCanvas: (request: SizeRequest, options?: CanvasMutationOptions) => void | Promise<unknown>;
  showToast?: AutomationCanvasActions['showToast'];
  withRevertedDocumentState?: <T>(callback: (lease: AutomationDocumentLease) => Promise<T>) => Promise<T>;
  withTransientImageDocument?: AutomationCanvasActions['withTransientImageDocument'];
  /**
   * CR9 § 3A — the exact editable transient lease. Optional so every existing
   * runtime fixture stays assignable; a host that cannot serve it makes every
   * snapshot target refuse rather than falling back to a flattened `File`.
   */
  withTransientLibrarySnapshotDocument?: AutomationCanvasActions['withTransientLibrarySnapshotDocument'];
  /** Local-only composite evidence; no capture or export capability follows it. */
  snapshotComposite?: (request?: CompositeSnapshotRequest) => Promise<CompositeSnapshot | null>;
  /** CR8 — optional local pixel-check evidence. Existing fixtures stay assignable. */
  criticEvidence?: AutomationCriticEvidencePortV1;
}

export interface AutomationProjectResultReceipt {
  readonly tileDocumentId: string;
  readonly projectUpdatedAt: number;
}

export interface AutomationRuntime {
  /** Host-owned local save, called only after a reviewed project target finishes. */
  retainProjectResult?: (projectId: string, ref: LibraryDocumentRef, lease: AutomationTransientDocumentLease, guard?: AutomationRunGuard) => Promise<AutomationProjectResultReceipt>;
  actions: AutomationActionsAdapter | null;
  editor: AutomationEditorAdapter;
}

export interface AutomationExportArtifact {
  preset?: ExportRequest['preset'];
  resize?: ExportRequest['resize'];
  metadataPolicy?: ExportRequest['metadataPolicy'];
  background?: ExportRequest['background'];
  fileName: string;
  format: ExportRequest['format'];
  quality: number;
  scale: number;
}

export interface AutomationStepRunResult {
  needsCheck?: string;
  documentWitnessAfter?: AutomationDocumentWitness | null;
  documentWitnessBefore?: AutomationDocumentWitness | null;
  artifact?: AutomationExportArtifact;
  index: number;
  label: string;
  note?: string;
  outcome?: CanvasActionOutcome;
  status: 'ran' | 'noted';
  type: AutomationRecipeStep['type'];
}

export interface AutomationDocumentWitness {
  documentId: string;
  revision: number;
}

export interface AutomationRunResult {
  needsCheck?: string;
  /** `needsCheck` only says why this photo was skipped untouched; nothing waits on the person. */
  leftAlone?: true;
  documentName: string | null;
  exportFiles: string[];
  notes: string[];
  parameters: Record<string, string>;
  recipeId: string;
  recipeName: string;
  steps: AutomationStepRunResult[];
}

export interface AutomationBatchRunResult {
  exportFiles: string[];
  files: Array<{ name: string; result: AutomationRunResult }>;
  notes: string[];
  processedFileCount: number;
  recipeId: string;
  recipeName: string;
}

/** Awaited after each fully completed transient file; carries no pixels. */
export interface AutomationBatchFileCompleted {
  file: File;
  index: number;
  result: AutomationRunResult;
}
export type AutomationBatchObserver = (completed: AutomationBatchFileCompleted) => Promise<void> | void;

/** Awaited immediately after a recipe step completes, before the next step. */
export interface AutomationBatchStepCompleted {
  file: File;
  index: number;
  step: AutomationStepRunResult;
}
export type AutomationBatchStepObserver = (completed: AutomationBatchStepCompleted) => Promise<void> | void;

export interface AutomationRunCheckpointOptions {
  /**
   * A browser-visible external effect has already completed. Renew before its
   * receipt is emitted, but defer a newly observed cancellation until the
   * observer records that receipt. No later recipe step may start.
   */
  afterExternalSideEffect?: boolean;
}

export interface AutomationVariantRunResult {
  exportFiles: string[];
  notes: string[];
  processedVariantCount: number;
  recipeId: string;
  recipeName: string;
  variants: Array<{ name: string; result: AutomationRunResult; variables: Record<string, string> }>;
}

/** Cooperative cancellation/lease boundary for automation execution. */
export interface AutomationRunGuard {
  assertActive: () => void;
  /** Propagated to canvas mutations so Stop wins while deferred work is queued. */
  readonly signal?: AbortSignal;
  readonly onCheckedDocumentSuccessor?: (successor: import('@/model/Document').Document) => void;
  /** Awaited at mutation boundaries to re-establish a durable job fence. */
  checkpoint?: (options?: AutomationRunCheckpointOptions) => Promise<void>;
}

/**
 * An exclusive, short-lived capability for running more than one automation
 * operation without releasing the automation execution gate between them.
 * Obtain one with {@link withAutomationRuntimeSession}; methods reject once
 * the callback that received the session has settled.
 */
export class AutomationRuntimeSession {
  private active = true;

  // The token prevents callers from manufacturing an active session outside
  // withAutomationRuntimeSession while keeping the capability's type public.
  constructor(token: symbol) {
    if (token !== automationRuntimeSessionToken) {
      throw new Error('Automation runtime sessions must be created by withAutomationRuntimeSession.');
    }
  }

  async runRecipe(
    recipe: AutomationRecipe,
    runtime: AutomationRuntime,
    variables: AutomationRecipeVariables = {},
    guard?: AutomationRunGuard,
    lookPresetSnapshots?: readonly LookPresetSnapshotV1[],
    mutationAuthority?: AutomationDocumentMutationAuthority,
  ): Promise<AutomationRunResult> {
    const capturedLookPresets = capturedLookPresetMap(recipe, lookPresetSnapshots);
    return runAutomationRecipeUnlocked(recipe, runtime, variables, this.combineGuard(guard), undefined, capturedLookPresets, false, mutationAuthority);
  }

  async runBatch(
    recipe: AutomationRecipe,
    files: readonly File[],
    runtime: AutomationRuntime,
    variables: AutomationRecipeVariables = {},
    guard?: AutomationRunGuard,
    observer?: AutomationBatchObserver,
    stepObserver?: AutomationBatchStepObserver,
  ): Promise<AutomationBatchRunResult> {
    return runAutomationBatchUnlocked(recipe, files, runtime, variables, this.combineGuard(guard), observer, stepObserver);
  }

  async runProjectBatch(
    recipe: AutomationRecipe,
    documents: readonly LibraryDocumentRef[],
    runtime: AutomationRuntime,
    variables: AutomationRecipeVariables = {},
    deps: ProjectDocumentMaterializationDeps = {},
    guard?: AutomationRunGuard,
    observer?: (completed: AutomationBatchFileCompleted & { documentId: string; title: string }) => Promise<void> | void,
    stepObserver?: (completed: AutomationBatchStepCompleted & { documentId: string; title: string }) => Promise<void> | void,
    lookPresetSnapshots?: readonly LookPresetSnapshotV1[],
  ): Promise<AutomationProjectBatchRunResult> {
    return runAutomationProjectBatchUnlocked(
      recipe,
      documents,
      runtime,
      variables,
      deps,
      this.combineGuard(guard),
      observer,
      stepObserver,
      lookPresetSnapshots,
    );
  }

  async runVariantQueue(
    recipe: AutomationRecipe,
    jobs: readonly AutomationVariantJob[],
    runtime: AutomationRuntime,
  ): Promise<AutomationVariantRunResult> {
    this.assertActive();
    return runAutomationVariantQueueUnlocked(recipe, jobs, runtime, this.activeGuard());
  }

  /** @internal Called only after the owning session callback has settled. */
  close(): void {
    this.active = false;
  }

  private activeGuard(): AutomationRunGuard {
    return {
      assertActive: () => this.assertActive(),
      checkpoint: async () => this.assertActive(),
    };
  }

  private combineGuard(guard?: AutomationRunGuard): AutomationRunGuard {
    this.assertActive();
    return combineAutomationRunGuards(this.activeGuard(), guard) as AutomationRunGuard;
  }

  private assertActive(): void {
    if (!this.active) {
      throw new Error('Automation runtime session is no longer active.');
    }
  }
}

/**
 * Detach and validate a reviewed look collection before the first await. A
 * supplied collection is an authority boundary: even an empty collection
 * means this run must never resolve a mutable live preset.
 */
function capturedLookPresetMap(
  recipe: Pick<AutomationRecipe, 'steps'>,
  lookPresetSnapshots: readonly LookPresetSnapshotV1[] | undefined,
): ReadonlyMap<string, LookPresetSnapshotV1> | undefined {
  if (lookPresetSnapshots === undefined) return undefined;

  const snapshots = assertLookPresetSnapshotCoverage(recipe, lookPresetSnapshots);
  const materialized = snapshots.map((snapshot) => materializeLookPresetSnapshotV1(snapshot));
  return new Map(materialized.map((snapshot) => [snapshot.id, snapshot] as const));
}

const automationRuntimeSessionToken = Symbol('automation-runtime-session');

/**
 * Hold the shared automation execution gate for the complete callback. This
 * intentionally does not infer lock ownership from async state: only the
 * capability passed to `work` may use the unlocked runtime helpers.
 */
export function withAutomationRuntimeSession<T>(
  work: (session: AutomationRuntimeSession) => Promise<T> | T,
  options: { readonly signal?: AbortSignal } = {},
): Promise<T> {
  return automationExecutionGate.runExclusive(async () => {
    const session = new AutomationRuntimeSession(automationRuntimeSessionToken);

    try {
      return await work(session);
    } finally {
      session.close();
    }
  }, { signal: options.signal });
}

function combineAutomationRunGuards(
  ...guards: Array<AutomationRunGuard | undefined>
): AutomationRunGuard | undefined {
  const activeGuards = guards.filter((guard): guard is AutomationRunGuard => guard !== undefined);

  if (activeGuards.length === 0) return undefined;

  return {
    assertActive: () => {
      activeGuards.forEach((guard) => guard.assertActive());
    },
    checkpoint: async (options) => {
      for (const guard of activeGuards) await guard.checkpoint?.(options);
      if (!options?.afterExternalSideEffect) activeGuards.forEach((guard) => guard.assertActive());
    },
    signal: activeGuards.find((guard) => guard.signal !== undefined)?.signal,
    onCheckedDocumentSuccessor: (successor) => {
      for (const guard of activeGuards) {
        try { guard.onCheckedDocumentSuccessor?.(successor); } catch { /* a proven commit remains proven */ }
      }
    },
  };
}

function automationPhotoActionDefinition(actionId: AutomationPhotoActionId): (typeof AUTOMATION_PHOTO_ACTIONS)[number] {
  const action = AUTOMATION_PHOTO_ACTIONS.find((candidate) => candidate.id === actionId);

  if (!action) {
    throw new Error('Unsupported photo action: ' + actionId);
  }

  return action;
}

async function runAutomationPhotoAction(
  actionId: AutomationPhotoActionId,
  runtime: AutomationRuntime,
  guard?: AutomationRunGuard,
  mutationAuthority?: AutomationDocumentMutationAuthority,
): Promise<CanvasActionOutcome> {
  if (!runtime.actions) {
    throw new Error('Canvas actions are not ready.');
  }

  const action = automationPhotoActionDefinition(actionId);
  const runAction = runtime.actions[action.method];

  if (typeof runAction !== 'function') {
    throw new Error('Photo action is not ready: ' + action.label);
  }

  guard?.assertActive();
  // Keep the historical adapter payload byte-for-byte compatible when no
  // run guard is supplied; Agent Run adds its liveness proof explicitly.
  const options: CanvasMutationOptions = {
    ...(mutationAuthority ? { mutationAuthority } : {}),
    ...(guard ? { assertActive: guard.assertActive } : {}),
    ...(guard?.signal ? { signal: guard.signal } : {}),
    ...(guard?.onCheckedDocumentSuccessor ? { onCheckedDocumentSuccessor: guard.onCheckedDocumentSuccessor } : {}),
  };
  const outcome = await runAction(options);
  guard?.assertActive();

  const revisionDidNotChange = outcome.sideEffect === 'document'
    && typeof outcome.documentRevisionBefore === 'number'
    && typeof outcome.documentRevisionAfter === 'number'
    && outcome.documentRevisionBefore === outcome.documentRevisionAfter;

  if (outcome.status !== 'applied' || revisionDidNotChange) {
    throw new Error(outcome.reason ?? (action.label + ' did not change the editor.'));
  }

  return outcome;
}

/**
 * Observe a Canvas-owned mutation so the recipe receives its native document witness.
 */
function observeCanvasOwnedMutation(
  runtime: AutomationRuntime,
  historyLabel: string,
  mutate: () => void,
): CanvasActionOutcome | undefined {
  const before = runtime.editor.getDocumentWitness?.();
  // General automation retains its historical adapter compatibility. AI
  // Treatment rejects this missing proof in its stricter canary boundary.
  if (!before) {
    mutate();
    return undefined;
  }
  mutate();
  return canvasMutationOutcome(runtime, historyLabel, before);
}

function canvasMutationOutcome(runtime: AutomationRuntime, historyLabel: string, before: AutomationDocumentWitness): CanvasActionOutcome {
  const after = runtime.editor.getDocumentWitness?.();
  if (!after || after.documentId !== before.documentId) {
    return { documentRevisionAfter: after?.revision ?? null, documentRevisionBefore: before.revision, historyLabel, reason: 'Treatment mutation changed the active document.', sideEffect: 'document', status: 'no-op' };
  }
  if (after.revision === before.revision) {
    return { documentRevisionAfter: after.revision, documentRevisionBefore: before.revision, historyLabel, reason: historyLabel + ' did not change the editor.', sideEffect: 'document', status: 'no-op' };
  }
  return { documentRevisionAfter: after.revision, documentRevisionBefore: before.revision, historyLabel, sideEffect: 'document', status: 'applied' };
}

export function automationExportFileName(documentName: string, suffix: string, format: string): string {
  const base = documentName.trim().replace(/\.(?:png|jpe?g|webp|gimpshop)$/i, '') || 'Untitled';
  const cleanSuffix = suffix.trim().replace(/[^a-z0-9._-]+/gi, '-').replace(/^-+|-+$/g, '') || 'automation';

  return base + '-' + cleanSuffix + '.' + format;
}

async function runAutomationStep(
  step: AutomationRecipeStep,
  index: number,
  runtime: AutomationRuntime,
  parentRecipe?: Readonly<{ readonly id: string; readonly digest: string }>,
  capturedLookPresets?: ReadonlyMap<string, LookPresetSnapshotV1>,
  failClosedOnWitnessedMutationNoop = false,
  guard?: AutomationRunGuard,
  mutationAuthority?: AutomationDocumentMutationAuthority,
  styleScale = 1,
): Promise<AutomationStepRunResult> {
  let outcome: CanvasActionOutcome | undefined;
  const mutationStep = step.type === 'isolate-subject' || step.type === 'apply-look-preset' || step.type === 'apply-photo-action' || step.type === 'add-text-layer' || step.type === 'resize-canvas' || isAutomationMintedRecipeStep(step);
  const documentWitnessBefore = mutationStep ? runtime.editor.getDocumentWitness?.() : undefined;
  if (step.type !== 'operator-note' && step.type !== 'fit-to-window'
    && step.type !== 'set-foreground-color' && step.type !== 'set-background-color') {
    assertFullResolutionReady(runtime.editor.getDocumentWitness?.()?.documentId);
  }

  if (step.type === 'isolate-subject') {
    const result = await runtime.actions?.isolateSubject?.({ mutationAuthority, assertActive: guard?.assertActive, signal: guard?.signal, onCheckedDocumentSuccessor: guard?.onCheckedDocumentSuccessor }, AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE);
    if (!result || result.status === 'needs-check') {
      const reason = result?.reason ?? 'Needs a check: subject cutout is unavailable on this device.';
      return { index, type: step.type, label: automationRecipeStepLabel(step), status: 'noted', note: reason, needsCheck: reason };
    }
    outcome = result.outcome;
  } else if (step.type === 'apply-look-preset') {
    const historySnapshot = step.snapshot ? materializeLookPresetSnapshotV1(step.snapshot) : undefined;
    if (historySnapshot && (historySnapshot.id !== step.presetId || !step.snapshotDigest || await digestLookPresetSnapshotV1(historySnapshot) !== step.snapshotDigest)) {
      throw new Error('Recorded look snapshot no longer matches its semantic digest.');
    }
    const captured = historySnapshot ?? capturedLookPresets?.get(step.presetId);
    if (capturedLookPresets && !captured) {
      throw new Error(`Captured look preset “${step.presetId}” is missing from this automation run.`);
    }
    outcome = observeCanvasOwnedMutation(runtime, 'Apply look preset', () => {
      if (captured) {
        if (!runtime.editor.applyCapturedLookPreset) {
          throw new Error('This automation runtime cannot apply the captured look preset definition.');
        }
        // The snapshot was materialized before execution and contains every
        // effective parameter, so applying it cannot depend on registry
        // defaults or mutable preset semantics.
        runtime.editor.applyCapturedLookPreset(captured, mutationAuthority);
      } else {
        runtime.editor.applyLookPreset(step.presetId, mutationAuthority);
      }
    });
  } else if (step.type === 'apply-photo-action') {
    outcome = await runAutomationPhotoAction(step.action, runtime, guard, mutationAuthority);
  } else if (step.type === 'apply-layer-style-preset') {
    if (styleScale === 1) runtime.editor.applyLayerStylePreset(step.presetId, mutationAuthority);
    else runtime.editor.applyLayerStylePreset(step.presetId, mutationAuthority, styleScale);
  } else if (step.type === 'apply-text-style-preset') {
    runtime.editor.applyTextStylePreset(step.presetId, mutationAuthority);
  } else if (step.type === 'add-text-layer') {
    outcome = observeCanvasOwnedMutation(runtime, 'Add text layer', () => runtime.editor.addTextLayer({
      align: step.text.align,
      bold: step.text.bold,
      color: step.text.color,
      content: step.text.content,
      fontSize: step.text.fontSize,
      italic: step.text.italic,
      name: step.text.name,
      position: step.text.position,
    }, mutationAuthority));
  } else if (step.type === 'set-foreground-color') {
    runtime.editor.setForegroundColor(step.color);
  } else if (step.type === 'set-background-color') {
    runtime.editor.setBackgroundColor(step.color);
  } else if (step.type === 'resize-canvas') {
    if (!runtime.actions) {
      throw new Error('Canvas actions are not ready.');
    }
    let pending = undefined as void | Promise<unknown>;
    outcome = observeCanvasOwnedMutation(runtime, 'Resize canvas', () => {
      pending = runtime.actions?.resizeCanvas({ width: step.width, height: step.height, anchor: step.anchor }, { mutationAuthority });
    });
    if (pending) {
      // The open photo's resize finishes later. A step run before then changes the document, and the resize refuses.
      await pending;
      guard?.assertActive();
      const size = runtime.editor.getDocumentSize?.();
      if (size && (size.width !== step.width || size.height !== step.height)) throw new Error('The canvas size couldn’t be changed, so the recipe stopped.');
      if (documentWitnessBefore) outcome = canvasMutationOutcome(runtime, 'Resize canvas', documentWitnessBefore);
    }
  } else if (isAutomationMintedRecipeStep(step)) {
    // ADR 0030: minted steps replay frozen reviewed values through the same
    // exact store command path the agent lane uses; the runtime already holds
    // the automation execution gate here.
    outcome = await executeMintedRecipeStep(step, {
      ...(mutationAuthority ? { mutationAuthority } : {}),
      ...(guard ? { assertActive: guard.assertActive } : {}),
      ...(guard?.signal ? { signal: guard.signal } : {}),
      ...(parentRecipe ? { recipeLineage: { parentRecipeDigest: parentRecipe.digest, parentRecipeId: parentRecipe.id, stepIndex: index } } : {}),
    });
    guard?.assertActive();
  } else if (step.type === 'fit-to-window') {
    if (!runtime.actions) {
      throw new Error('Canvas actions are not ready.');
    }
    runtime.actions.fitToWindow();
  } else if (step.type === 'export') {
    if (!runtime.actions) {
      throw new Error('Canvas actions are not ready.');
    }

    const documentName = runtime.editor.getDocumentName();

    if (!documentName) {
      throw new Error('Open or create a document before running export steps.');
    }

    const format = step.export.format;

    const artifact: AutomationExportArtifact = {
      ...(step.export.resize ? { resize: step.export.resize } : {}),
      ...(step.export.preset ? { preset: step.export.preset } : {}),
      ...(step.export.metadataPolicy ? { metadataPolicy: step.export.metadataPolicy } : {}),
      background: step.export.background,
      fileName: automationExportFileName(documentName, step.export.fileSuffix, exportExtension(format)),
      format,
      quality: step.export.quality ?? (step.export.preset === 'web' ? .82 : step.export.preset === 'full-quality' ? 1 : .92),
      scale: step.export.scale ?? 1,
    };

    await runtime.actions.exportComposite({
      ...(step.export.resize ? { resize: step.export.resize } : {}),
      ...(step.export.preset ? { preset: step.export.preset } : {}),
      ...(step.export.metadataPolicy ? { metadataPolicy: step.export.metadataPolicy } : {}),
      background: step.export.background,
      fileName: artifact.fileName,
      format,
      quality: artifact.quality,
      scale: step.export.preset === 'web' && step.export.scale === undefined ? undefined : artifact.scale,
      // This callback is capability-owned by the executor, never recipe data.
      beforeDownload: guard?.checkpoint,
    });

    return {
      artifact,
      index,
      label: automationRecipeStepLabel(step),
      status: 'ran',
      type: step.type,
    };
  } else {
    runtime.actions?.showToast?.(step.note, 'info');

    return {
      index,
      label: automationRecipeStepLabel(step),
      note: step.note,
      status: 'noted',
      type: step.type,
    };
  }

  const documentWitnessAfter = mutationStep ? runtime.editor.getDocumentWitness?.() : undefined;
  if (failClosedOnWitnessedMutationNoop && outcome?.status === 'no-op' && step.type !== 'resize-canvas') {
    const reason = outcome.reason ?? `${outcome.historyLabel} did not change the editor before export.`;
    throw isAutomationMintedRecipeStep(step) ? new StepDoesNotFitPhotoError(reason, STEP_DOES_NOT_FIT_COPY.already) : new Error(reason);
  }
  return {
    ...(mutationStep ? { documentWitnessAfter, documentWitnessBefore } : {}),
    index,
    label: automationRecipeStepLabel(step),
    ...(outcome ? { outcome } : {}),
    status: 'ran',
    type: step.type,
  };
}

export async function runAutomationRecipe(
  recipe: AutomationRecipe,
  runtime: AutomationRuntime,
  variables: AutomationRecipeVariables = {},
  guard?: AutomationRunGuard,
  lookPresetSnapshots?: readonly LookPresetSnapshotV1[],
): Promise<AutomationRunResult> {
  return withAutomationRuntimeSession(
    (session) => session.runRecipe(recipe, runtime, variables, guard, lookPresetSnapshots),
    { signal: guard?.signal },
  );
}

/** @internal Executes inside an already-owned Jobs/Web-Lock and transient lease. */
export function runAutomationRecipeWhileExclusive(
  recipe: AutomationRecipe,
  runtime: AutomationRuntime,
  variables: AutomationRecipeVariables = {},
  guard?: AutomationRunGuard,
  lookPresetSnapshots?: readonly LookPresetSnapshotV1[],
  stepObserver?: (step: AutomationStepRunResult) => Promise<void> | void,
  mutationAuthority?: AutomationDocumentMutationAuthority,
): Promise<AutomationRunResult> {
  const captured = capturedLookPresetMap(recipe, lookPresetSnapshots);
  return runAutomationRecipeUnlocked(recipe, runtime, variables, guard, stepObserver, captured, true, mutationAuthority);
}

async function runAutomationRecipeUnlocked(
  recipe: AutomationRecipe,
  runtime: AutomationRuntime,
  variables: AutomationRecipeVariables = {},
  guard?: AutomationRunGuard,
  stepObserver?: (step: AutomationStepRunResult) => Promise<void> | void,
  capturedLookPresets?: ReadonlyMap<string, LookPresetSnapshotV1>,
  failClosedOnWitnessedMutationNoop = false,
  mutationAuthority?: AutomationDocumentMutationAuthority,
): Promise<AutomationRunResult> {
  const binding = bindAutomationRecipeParameters(recipe, variables);
  const runnableRecipe = fitBuiltInRecipe(binding.recipe, runtime.editor.getDocumentSize?.());
  const styleScale = builtInStyleScale(binding.recipe, runnableRecipe);
  // Ordinary recipes must remain usable in runtimes without WebCrypto. The
  // digest is provenance for a replayed minted step only, so defer it until a
  // recipe actually contains one.
  const runnableRecipeDigest = runnableRecipe.steps.some(isAutomationMintedRecipeStep)
    ? await historyRecipeDigestV1(runnableRecipe)
    : null;

  // ADR 0030 belt: minted steps replay only under the closed mint provenance
  // tag, independent of the validator that enforced it inside the binding.
  assertMintedStepReplayAuthority(runnableRecipe);

  if (capturedLookPresets && runnableRecipe.steps.some((step) => step.type === 'apply-look-preset')
    && !runtime.editor.applyCapturedLookPreset) {
    throw new Error('This automation runtime cannot apply the captured look preset definition.');
  }

  if (!runtime.editor.hasDocument()) {
    throw new Error('Open or create a document before running an automation recipe.');
  }

  const documentName = runtime.editor.getDocumentName();
  const steps: AutomationStepRunResult[] = [];
  const assertChangedMutation = () => {
    const witnessedMutations = steps.filter((step) => step.outcome?.sideEffect === 'document');
    if (witnessedMutations.length > 0 && !witnessedMutations.some((step) => step.outcome?.status === 'applied'
      && step.outcome.documentRevisionBefore !== step.outcome.documentRevisionAfter)) {
      throw new Error('Automation did not produce a changed document revision before export.');
    }
  };

  for (const [index, step] of runnableRecipe.steps.entries()) {
    guard?.assertActive();
    if (step.type === 'export') await guard?.checkpoint?.();
    if (failClosedOnWitnessedMutationNoop && step.type === 'export') assertChangedMutation();
    mutationAuthority?.assertActive();
    const completed = await runAutomationStep(step, index, runtime, runnableRecipeDigest === null ? undefined : { id: runnableRecipe.id, digest: runnableRecipeDigest }, capturedLookPresets, failClosedOnWitnessedMutationNoop, guard, mutationAuthority, styleScale);
    steps.push(completed);
    // Always renew after a possibly long operation before publishing its
    // result. For exports, the download may already be committed: allow the
    // observer to persist its receipt before a newly observed cancellation is
    // surfaced by the following assertActive call.
    await guard?.checkpoint?.(step.type === 'export' ? { afterExternalSideEffect: true } : undefined);
    await stepObserver?.(completed);
    guard?.assertActive();
    if (completed.needsCheck) break;
  }

  if (failClosedOnWitnessedMutationNoop && !steps.some((step) => step.needsCheck)) {
    assertChangedMutation();
  }

  const needsCheck = steps.find((step) => step.needsCheck)?.needsCheck;
  return {
    ...(needsCheck ? { needsCheck } : {}),
    documentName,
    exportFiles: steps.flatMap((step) => step.artifact ? [step.artifact.fileName] : []),
    notes: steps.flatMap((step) => step.note ? [step.note] : []),
    parameters: binding.variables,
    recipeId: runnableRecipe.id,
    recipeName: runnableRecipe.name,
    steps,
  };
}

/*
 * CR9 § 3A — the one durable output that is not a download.
 *
 * The `export` arm above is this file's only other terminal output, and it
 * ends in a browser download the person can see land. A rollout's output is a
 * Library head replacement instead: same "the work is now durable" moment, no
 * file dialog, no disk, and a way back that already exists because the
 * reservation ran first.
 *
 * It is a separate entry point rather than a new arm inside `runAutomationStep`
 * on purpose. Nothing that parses an `AutomationRecipeStep` can reach it, so a
 * provider plan, an imported file, or a custom-library record cannot name it
 * even by accident; and the ordinary recipe loop keeps exactly the step union,
 * checkpoint semantics and export accounting it has today.
 */

/**
 * The Library side effect, injected. The runtime knows the ORDER — reserve,
 * mutate, prove, commit — and nothing about IndexedDB, tiles, or the store.
 */
export interface LibraryVersionOutputCapabilityV1 {
  readonly target: ProjectLookTargetBindingV1;
  commitPreparedHead(input: Readonly<{
    document: AutomationDocumentWitness;
    lease: AutomationTransientDocumentLease;
    preparation: ProjectLookVersionPreparationV1;
  }>): Promise<ProjectLookVersionCommitV1>;
}

export interface ProjectLookExecutionResultV1 {
  readonly run: AutomationRunResult;
  /** Metadata only: version/head ids and the project chain. Never a raster. */
  readonly libraryVersion: ProjectLookVersionCommitV1;
}

/**
 * Runs one target's closed look and installs its edited head.
 *
 * Every guard here is ordered around one claim: a head is replaced only after
 * this exact document actually changed, under the exact reservation minted for
 * it, inside the exact lease it was edited in.
 */
export async function runProjectLookExecutableRecipeV1(
  executable: ProjectLookExecutableRecipeV1,
  runtime: AutomationRuntime,
  lease: AutomationTransientDocumentLease,
  preparation: ProjectLookVersionPreparationV1,
  capability: LibraryVersionOutputCapabilityV1,
  guard?: AutomationRunGuard,
  stepObserver?: (step: AutomationStepRunResult) => Promise<void> | void,
): Promise<ProjectLookExecutionResultV1> {
  // 1. The sink, the reservation and the lease must all name one document.
  //    Three separate stores agreeing is the only thing that makes the commit
  //    below attributable to this run. (The recipe's own digest is proved by
  //    the caller, before the transient document opens, so the closed compiler
  //    stays out of this precached module's graph.)
  if (
    capability.target.projectId !== preparation.projectId
    || capability.target.documentRefId !== preparation.documentRefId
    || preparation.state !== 'prepared'
  ) {
    throw new Error('This rollout target does not match its prepared Library version.');
  }
  guard?.assertActive();
  lease.mutationAuthority.assertActive();

  // 3. The mutations, through the ordinary loop, with the ordinary
  //    fail-closed-on-witnessed-no-op rule.
  const run = await runAutomationRecipeWhileExclusive(
    executable.recipe,
    runtime,
    {},
    guard,
    undefined,
    stepObserver,
    lease.mutationAuthority,
  );

  // 4. The sink's own checkpoint, in the same position the export arm's is:
  //    before the external side effect, so a Stop observed while the recipe
  //    was running cannot be overtaken by a durable write.
  await guard?.checkpoint?.();
  guard?.assertActive();
  lease.mutationAuthority.assertActive();

  // 5. A head replacement must correspond to a real change. Without this, a
  //    recipe whose every step no-opped would still install a "new" head and
  //    spend the person's version slot on nothing.
  const changed = run.steps.some((step) => step.outcome?.sideEffect === 'document'
    && step.outcome.status === 'applied'
    && step.outcome.documentRevisionBefore !== step.outcome.documentRevisionAfter);
  if (!changed) {
    throw new Error('This rollout target produced no changed document revision, so no Library version was installed.');
  }

  const witness = runtime.editor.getDocumentWitness?.();
  if (!witness || witness.documentId !== lease.documentId) {
    throw new Error('This rollout lost its leased document before the Library version was installed.');
  }

  const libraryVersion = await capability.commitPreparedHead({ document: witness, lease, preparation });

  // 6. The Library write may already be durable, so renew the fence the way
  //    the export arm does after a committed download: a cancellation observed
  //    now must not be reported as "nothing happened".
  await guard?.checkpoint?.({ afterExternalSideEffect: true });

  if (
    libraryVersion.state !== 'committed'
    || libraryVersion.versionId !== preparation.versionId
    || libraryVersion.priorTileId !== preparation.priorTileId
    || libraryVersion.documentRefId !== preparation.documentRefId
    || libraryVersion.projectId !== preparation.projectId
  ) {
    throw new Error('The Library commit receipt does not match this target’s prepared version.');
  }
  return { run, libraryVersion };
}

export async function runAutomationBatch(
  recipe: AutomationRecipe,
  files: readonly File[],
  runtime: AutomationRuntime,
  variables: AutomationRecipeVariables = {},
  guard?: AutomationRunGuard,
  observer?: AutomationBatchObserver,
  stepObserver?: AutomationBatchStepObserver,
): Promise<AutomationBatchRunResult> {
  return withAutomationRuntimeSession(
    (session) => session.runBatch(recipe, files, runtime, variables, guard, observer, stepObserver),
    { signal: guard?.signal },
  );
}

async function runAutomationBatchUnlocked(
  recipe: AutomationRecipe,
  files: readonly File[],
  runtime: AutomationRuntime,
  variables: AutomationRecipeVariables = {},
  guard?: AutomationRunGuard,
  observer?: AutomationBatchObserver,
  stepObserver?: AutomationBatchStepObserver,
  capturedLookPresets?: ReadonlyMap<string, LookPresetSnapshotV1>,
  projectTarget?: {
    transientLeaseObserver?: AutomationTransientLeaseObserverV1;
    retainResult?: (lease: AutomationTransientDocumentLease) => Promise<void>;
  },
): Promise<AutomationBatchRunResult> {
  if (!runtime.actions) {
    throw new Error('Canvas actions are not ready.');
  }

  if (!runtime.actions.withTransientImageDocument) {
    throw new Error('Automation batch lifecycle is not ready.');
  }

  const withTransientImageDocument = runtime.actions.withTransientImageDocument;
  // Project recipes borrow the canvas without taking down the project page.
  const openOptions = projectTarget ? { isolateDocument: true, preserveHubOnOpen: true } : { isolateDocument: true };

  if (files.length === 0) {
    throw new Error('Choose batch source images before running a batch.');
  }

  const results: AutomationBatchRunResult['files'] = [];
  // The saved copy is this run's one output, so a photo with nothing to save must not be reported as done.
  const savesOnly = Boolean(projectTarget?.retainResult) && !recipe.steps.some(step => step.type === 'export');

  for (const [index, file] of files.entries()) {
    guard?.assertActive();
    let downloaded = false;
    const result = await withTransientImageDocument(file, async (lease): Promise<AutomationRunResult> => {
      const mutationAuthority = lease.mutationAuthority;
      if (!mutationAuthority) {
        throw new Error('Automation transient mutation authority is unavailable.');
      }
      mutationAuthority.assertActive();
      const recipeGuard = combineAutomationRunGuards(guard, lease);
      recipeGuard?.assertActive();
      // CR8 — the advisory before-state is read inside this lease, before any
      // recipe step runs, and the after-state before the lease closes. Both
      // hooks are total by contract; neither may fail the target.
      await projectTarget?.transientLeaseObserver?.onOpened?.(lease);
      recipeGuard?.assertActive();
      const witnessBefore = runtime.editor.getDocumentWitness?.();
      const recipeResult = await runAutomationRecipeUnlocked(recipe, runtime, variables, recipeGuard, async (step) => {
        if (step.artifact) downloaded = true;
        await stepObserver?.({ file, index, step });
      }, capturedLookPresets, projectTarget !== undefined, mutationAuthority);
      await projectTarget?.transientLeaseObserver?.onBeforeClose?.(lease);
      recipeGuard?.assertActive();
      // A needs-check result is discarded with its lease, even if an earlier
      // step changed it. Versions retain only completed, witnessed edits.
      // Layer and text style steps report no outcome; only the document's own revision shows their change.
      const witnessAfter = runtime.editor.getDocumentWitness?.();
      const changed = (witnessBefore && witnessAfter && witnessBefore.documentId === witnessAfter.documentId
        && witnessBefore.revision !== witnessAfter.revision) || recipeResult.steps.some(step => step.outcome?.sideEffect === 'document'
        && step.outcome.status === 'applied'
        && typeof step.outcome.documentRevisionBefore === 'number'
        && typeof step.outcome.documentRevisionAfter === 'number'
        && step.outcome.documentRevisionBefore !== step.outcome.documentRevisionAfter);
      if (!recipeResult.needsCheck && changed) await projectTarget?.retainResult?.(lease);
      if (savesOnly && !recipeResult.needsCheck && !changed) return { ...recipeResult, needsCheck: STEP_DOES_NOT_FIT_COPY.unchanged, leftAlone: true };
      return recipeResult;
    }, openOptions).catch((error: unknown): AutomationRunResult => {
      // Skippable only while the photo's edited copy is the run's one output; a file may already have been downloaded otherwise.
      const leftAlone = error instanceof StepDoesNotFitPhotoError && savesOnly;
      const skipReason = leftAlone ? error.skipReason : error instanceof TextureLimitError && !downloaded ? error.message : null;
      if (skipReason === null) throw error;
      guard?.assertActive();
      return { needsCheck: skipReason, ...(leftAlone ? { leftAlone } : {}), documentName: file.name, exportFiles: [], notes: [skipReason],
        parameters: {}, recipeId: recipe.id, recipeName: recipe.name, steps: [] };
    });
    guard?.assertActive();
    results.push({ name: file.name, result });
    await observer?.({ file, index, result });
    guard?.assertActive();
  }

  return {
    exportFiles: results.flatMap((file) => file.result.exportFiles),
    files: results,
    notes: results.flatMap((file) => file.result.notes),
    processedFileCount: results.length,
    recipeId: recipe.id,
    recipeName: recipe.name,
  };
}

/**
 * One project document ref that could not be turned into a batch input, paired
 * with a human-readable reason. Collected per-ref (never thrown mid-loop) so a
 * project batch can still run over the documents that *did* materialize while
 * surfacing exactly what was skipped.
 */
export interface ProjectDocumentMaterializationError {
  documentId: string;
  message: string;
  title: string;
}

export interface ProjectDocumentMaterialization {
  errors: ProjectDocumentMaterializationError[];
  files: File[];
  entries: Array<{ documentId: string; title: string; file: File }>;
}

/**
 * Injectable seams so the browser-only handle re-grant and snapshot PNG
 * reconstruction can be exercised in the Node vitest env. Both default to the
 * real File System Access ({@link ensureReadPermission}) and library
 * ({@link projectDocumentToFile}) implementations.
 */
export interface ProjectDocumentMaterializationDeps {
  ensureReadPermission?: (handle: FileSystemFileHandle) => Promise<boolean>;
  loadSnapshotFile?: (ref: LibraryDocumentRef) => Promise<File | null>;
  /** Optional source bindings used only by durable project jobs. */
  handleWitnesses?: Readonly<Record<string, SourceFileWitness>>;
  /** A durable job must never open a handle that was queued without a witness. */
  requireHandleWitness?: boolean;
  /** Abort before mutations when these reviewed refs cannot be materialized. */
  requiredDocumentIds?: readonly string[];
}

/**
 * Materialize a project's document refs into batch-ready {@link File}s, in the
 * project's own document order. Handle-backed refs re-open losslessly via
 * `getFile()` (after a read-permission re-grant); snapshot-backed refs are
 * reconstructed as flattened PNGs via {@link projectDocumentToFile}. Any ref
 * that cannot be opened — revoked handle, evicted snapshot — is collected into
 * `errors` rather than aborting the whole batch.
 */
export async function materializeProjectDocuments(
  documents: readonly LibraryDocumentRef[],
  deps: ProjectDocumentMaterializationDeps = {},
  guard?: AutomationRunGuard,
): Promise<ProjectDocumentMaterialization> {
  const ensurePermission = deps.ensureReadPermission ?? ensureReadPermission;
  const loadSnapshot = deps.loadSnapshotFile ?? projectDocumentToFile;
  const files: File[] = [];
  const entries: ProjectDocumentMaterialization['entries'] = [];
  const errors: ProjectDocumentMaterializationError[] = [];

  for (const ref of documents) {
    guard?.assertActive();

    try {
      if (ref.source.kind === 'handle') {
        const granted = await ensurePermission(ref.source.handle);

        if (!granted) {
          errors.push({ documentId: ref.id, message: 'Read permission was denied for "' + ref.title + '".', title: ref.title });
        } else {
          const file = await ref.source.handle.getFile();
          const witness = deps.handleWitnesses?.[ref.id];
          // Durable automation is byte-bound. Metadata v1 remains accepted by
          // spatial/legacy readers, but must never authorize reopening an
          // on-disk source for a queued mutation.
          const witnessMatches = witness
            && (deps.requireHandleWitness
              ? isSourceFileContentWitness(witness) && await sourceFileContentWitnessMatches(file, witness)
              : sourceFileWitnessMatches(file, witness));
          if ((deps.requireHandleWitness && !isSourceFileContentWitness(witness)) || (witness && !witnessMatches)) {
            errors.push({ documentId: ref.id, message: 'The original file changed after this automation was reviewed and was skipped.', title: ref.title });
          } else {
            // This same File instance is passed to the runner after the final
            // witness check, closing the check/use race for this read.
            files.push(file); entries.push({ documentId: ref.id, title: ref.title, file });
          }
        }
      } else {
        const file = await loadSnapshot(ref);

        if (!file) {
          errors.push({ documentId: ref.id, message: 'Could not reconstruct the saved snapshot for "' + ref.title + '".', title: ref.title });
        } else {
          files.push(file); entries.push({ documentId: ref.id, title: ref.title, file });
        }
      }
    } catch (error) {
      errors.push({ documentId: ref.id, message: errorMessage(error, 'Could not open "' + ref.title + '".'), title: ref.title });
    }

    guard?.assertActive();
  }

  return { errors, files, entries };
}

export interface AutomationProjectBatchRunResult {
  materialization: ProjectDocumentMaterialization;
  result: AutomationBatchRunResult;
}

/**
 * @internal A capability reserved for the durable one-target job runner. The
 * public project-batch API intentionally continues to throw when every source
 * is unavailable, because callers outside the item ledger have no durable
 * place to record a skip reason.
 */
export interface AutomationProjectTargetExecutionOptions {
  /** Return an empty result for one unavailable, non-required durable target. */
  allowEmptyMaterializationResult?: boolean;
  /**
   * CR8 — advisory observation of the single transient lease this target
   * opens. Used only by the durable Jobs coordinator; public batch callers
   * leave it unset and observe nothing.
   */
  transientLeaseObserver?: AutomationTransientLeaseObserverV1;
  /** Required local publication before a durable target can be reported as successful. */
  retainResult?: (lease: AutomationTransientDocumentLease) => Promise<void>;
}

/**
 * Materialize a project's documents (see {@link materializeProjectDocuments})
 * and run one recipe across them through the UNCHANGED {@link runAutomationBatch}
 * path. Throws when nothing could be materialized so callers can surface the
 * first skip reason; otherwise returns the batch report alongside the per-ref
 * skip list. This is the shared handler behind both the AutomationPanel
 * "Project documents" batch source and the `gimpshop.run_project_batch` agent
 * tool.
 */
export async function runAutomationProjectBatch(
  recipe: AutomationRecipe,
  documents: readonly LibraryDocumentRef[],
  runtime: AutomationRuntime,
  variables: AutomationRecipeVariables = {},
  deps: ProjectDocumentMaterializationDeps = {},
  guard?: AutomationRunGuard,
  observer?: (completed: AutomationBatchFileCompleted & { documentId: string; title: string }) => Promise<void> | void,
  stepObserver?: (completed: AutomationBatchStepCompleted & { documentId: string; title: string }) => Promise<void> | void,
  lookPresetSnapshots?: readonly LookPresetSnapshotV1[],
): Promise<AutomationProjectBatchRunResult> {
  return withAutomationRuntimeSession(
    (session) => session.runProjectBatch(recipe, documents, runtime, variables, deps, guard, observer, stepObserver, lookPresetSnapshots),
    { signal: guard?.signal },
  );
}

/**
 * @internal The durable Jobs coordinator calls this only while it already owns
 * the origin-wide execution Web Lock. Keeping that lock over recovery and the
 * run prevents a suspended owner’s short IndexedDB lease from being mistaken
 * for a crash; public callers must use {@link runAutomationProjectBatch}.
 */
export function runAutomationProjectBatchWhileExclusive(
  recipe: AutomationRecipe,
  documents: readonly LibraryDocumentRef[],
  runtime: AutomationRuntime,
  variables: AutomationRecipeVariables = {},
  deps: ProjectDocumentMaterializationDeps = {},
  guard?: AutomationRunGuard,
  observer?: (completed: AutomationBatchFileCompleted & { documentId: string; title: string }) => Promise<void> | void,
  stepObserver?: (completed: AutomationBatchStepCompleted & { documentId: string; title: string }) => Promise<void> | void,
  lookPresetSnapshots?: readonly LookPresetSnapshotV1[],
  options?: AutomationProjectTargetExecutionOptions,
): Promise<AutomationProjectBatchRunResult> {
  return runAutomationProjectBatchUnlocked(recipe, documents, runtime, variables, deps, guard, observer, stepObserver, lookPresetSnapshots, options);
}

async function runAutomationProjectBatchUnlocked(
  recipe: AutomationRecipe,
  documents: readonly LibraryDocumentRef[],
  runtime: AutomationRuntime,
  variables: AutomationRecipeVariables = {},
  deps: ProjectDocumentMaterializationDeps = {},
  guard?: AutomationRunGuard,
  observer?: (completed: AutomationBatchFileCompleted & { documentId: string; title: string }) => Promise<void> | void,
  stepObserver?: (completed: AutomationBatchStepCompleted & { documentId: string; title: string }) => Promise<void> | void,
  lookPresetSnapshots?: readonly LookPresetSnapshotV1[],
  options?: AutomationProjectTargetExecutionOptions,
): Promise<AutomationProjectBatchRunResult> {
  // A run needs somewhere to put its result: a saved version per photo (retainResult) or an export step.
  if (!options?.retainResult && !recipe.steps.some(step => step.type === 'export')) throw new Error(PROJECT_RECIPE_OUTPUT_COPY.required);
  // Validate/materialize before source I/O so a stale, tampered, or
  // incompatible reviewed snapshot cannot open a transient editor document.
  const capturedLookPresets = capturedLookPresetMap(recipe, lookPresetSnapshots);
  if (capturedLookPresets && recipe.steps.some((step) => step.type === 'apply-look-preset')
    && !runtime.editor.applyCapturedLookPreset) {
    throw new Error('This automation runtime cannot apply the captured look preset definition.');
  }
  const materialization = await materializeProjectDocuments(documents, deps, guard);
  // Decoding/reconstructing source bytes can stall longer than a job lease.
  // Re-establish it before a materialized File can open a transient editor
  // document, even when the result will later be reported as an empty/required
  // materialization outcome.
  await guard?.checkpoint?.();
  guard?.assertActive();

  const requiredFailure = materialization.errors.find((entry) => deps.requiredDocumentIds?.includes(entry.documentId));
  if (requiredFailure) throw new Error(requiredFailure.message);

  if (materialization.files.length === 0) {
    // The durable target executor records this exact materialization error as
    // a ledger skip. Keep this opt-in and single-target only: public batch
    // callers must still receive the original hard failure.
    if (options?.allowEmptyMaterializationResult && documents.length === 1) {
      return {
        materialization,
        result: {
          exportFiles: [],
          files: [],
          notes: [],
          processedFileCount: 0,
          recipeId: recipe.id,
          recipeName: recipe.name,
        },
      };
    }
    throw new Error(
      materialization.errors[0]?.message ?? 'This project has no documents to run a batch over.',
    );
  }

  const result = await runAutomationBatchUnlocked(recipe, materialization.files, runtime, variables, guard, async (completed) => {
    const entry = materialization.entries[completed.index];
    if (!entry) throw new Error('Project batch source attribution was lost.');
    await observer?.({ ...completed, documentId: entry.documentId, title: entry.title });
  }, async (completed) => {
    const entry = materialization.entries[completed.index];
    if (!entry) throw new Error('Project batch source attribution was lost.');
    await stepObserver?.({ ...completed, documentId: entry.documentId, title: entry.title });
  }, capturedLookPresets, options ?? {});

  return { materialization, result };
}

export async function runAutomationVariantQueue(
  recipe: AutomationRecipe,
  jobs: readonly AutomationVariantJob[],
  runtime: AutomationRuntime,
): Promise<AutomationVariantRunResult> {
  return withAutomationRuntimeSession((session) => session.runVariantQueue(recipe, jobs, runtime));
}

async function runAutomationVariantQueueUnlocked(
  recipe: AutomationRecipe,
  jobs: readonly AutomationVariantJob[],
  runtime: AutomationRuntime,
  guard?: AutomationRunGuard,
): Promise<AutomationVariantRunResult> {
  if (jobs.length === 0) {
    throw new Error('Add at least one variant before running a variant queue.');
  }

  const variants: AutomationVariantRunResult['variants'] = [];

  for (const [index, job] of jobs.entries()) {
    guard?.assertActive();

    if (!runtime.actions || !runtime.actions.withRevertedDocumentState) {
      throw new Error('Canvas actions are not ready.');
    }

    const withRevertedDocumentState = runtime.actions.withRevertedDocumentState;
    const result = await withRevertedDocumentState(async (lease) => {
      const recipeGuard = combineAutomationRunGuards(guard, lease);
      recipeGuard?.assertActive();
      // The open photo's own resize can't start inside a variant's isolation; the lease's authority resizes within it.
      return runAutomationRecipeUnlocked(recipe, runtime, job.variables, recipeGuard, undefined, undefined, false, lease.mutationAuthority);
    });
    guard?.assertActive();
    const name = job.name ?? 'Variant ' + (index + 1).toString();

    variants.push({ name, result, variables: result.parameters });
  }

  return {
    exportFiles: variants.flatMap((variant) => variant.result.exportFiles),
    notes: variants.flatMap((variant) => variant.result.notes),
    processedVariantCount: variants.length,
    recipeId: recipe.id,
    recipeName: recipe.name,
    variants,
  };
}

export function automationRunReportMarkdown(result: AutomationRunResult): string {
  const parameters = Object.entries(result.parameters);
  const lines = [
    '# Automation Run: ' + result.recipeName,
    '',
    '- Recipe id: ' + result.recipeId,
    '- Document: ' + (result.documentName ?? 'Untitled'),
    ...(result.needsCheck ? ['- Result: ' + result.needsCheck] : []),
    '- Steps: ' + result.steps.length.toString(),
    '- Exports: ' + result.exportFiles.length.toString(),
    '- Notes: ' + result.notes.length.toString(),
    '',
    '## Steps',
    '',
  ];

  result.steps.forEach((step) => {
    lines.push((step.index + 1).toString() + '. ' + step.label);
  });

  if (parameters.length > 0) {
    lines.push('', '## Parameters', '');
    parameters.forEach(([key, value]) => lines.push('- ' + key + ': ' + value));
  }

  if (result.exportFiles.length > 0) {
    lines.push('', '## Exports', '');
    result.exportFiles.forEach((fileName) => lines.push('- ' + fileName));
  }

  if (result.notes.length > 0) {
    lines.push('', '## Operator Notes', '');
    result.notes.forEach((note) => lines.push('- ' + note));
  }

  return lines.join('\n');
}

export function automationBatchReportMarkdown(result: AutomationBatchRunResult): string {
  const parameters = result.files[0] ? Object.entries(result.files[0].result.parameters) : [];
  const lines = [
    '# Automation Batch: ' + result.recipeName,
    '',
    '- Recipe id: ' + result.recipeId,
    '- Source files: ' + result.processedFileCount.toString(),
    '- Exports: ' + result.exportFiles.length.toString(),
    '- Notes: ' + result.notes.length.toString(),
    '',
    '## Files',
    '',
  ];

  result.files.forEach((file) => {
    lines.push('- ' + file.name + ': ' + (file.result.needsCheck ? file.result.needsCheck + ' · ' : '') + countNoun(file.result.steps.length, 'step') + ', ' + countNoun(file.result.exportFiles.length, 'export'));
  });

  if (parameters.length > 0) {
    lines.push('', '## Parameters', '');
    parameters.forEach(([key, value]) => lines.push('- ' + key + ': ' + value));
  }

  if (result.exportFiles.length > 0) {
    lines.push('', '## Exports', '');
    result.exportFiles.forEach((fileName) => lines.push('- ' + fileName));
  }

  if (result.notes.length > 0) {
    lines.push('', '## Operator Notes', '');
    result.notes.forEach((note) => lines.push('- ' + note));
  }

  return lines.join('\n');
}

export function automationVariantReportMarkdown(result: AutomationVariantRunResult): string {
  const lines = [
    '# Automation Variants: ' + result.recipeName,
    '',
    '- Recipe id: ' + result.recipeId,
    '- Variants: ' + result.processedVariantCount.toString(),
    '- Exports: ' + result.exportFiles.length.toString(),
    '- Notes: ' + result.notes.length.toString(),
    '',
    '## Variants',
    '',
  ];

  result.variants.forEach((variant) => {
    lines.push('- ' + variant.name + ': ' + countNoun(variant.result.steps.length, 'step') + ', ' + countNoun(variant.result.exportFiles.length, 'export'));
  });

  lines.push('', '## Parameters', '');
  result.variants.forEach((variant) => {
    lines.push('### ' + variant.name);
    Object.entries(variant.variables).forEach(([key, value]) => lines.push('- ' + key + ': ' + value));
    lines.push('');
  });

  if (result.exportFiles.length > 0) {
    lines.push('## Exports', '');
    result.exportFiles.forEach((fileName) => lines.push('- ' + fileName));
  }

  if (result.notes.length > 0) {
    lines.push('', '## Operator Notes', '');
    result.variants.forEach((variant) => {
      variant.result.notes.forEach((note) => lines.push('- ' + variant.name + ': ' + note));
    });
  }

  return lines.join('\n').trimEnd();
}
