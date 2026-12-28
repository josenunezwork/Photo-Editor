import { assertFullResolutionReady } from '@/lib/image/fullResolution';
import type { TonePolicy } from '@/lib/automation/recipe/tonePolicySchema';
import type { ToneReport } from '@/lib/automation/agent/creativePartner/tonePolicy';
import type { AutomationCreateAndRunRecipeJsonPayload, AutomationCreateAndRunRecipeJsonVariantsPayload, AutomationCreateBlankDocumentPayload, AutomationOpenImageDataUrlPayload } from '@/lib/automation/recipe/commands';
import { aiTreatmentPlanLookPresetSnapshots, type AiTreatmentPlanArtifact } from '@/lib/automation/project/aiTreatmentPlan';
import type { AiTreatmentPlanReplayProvenance, AutomationReportSource } from '@/lib/automation/recipe/reports';
import { parseAutomationCommand, type AutomationPanelCommand } from '@/lib/automation/recipe/commands';
import type {
  AutomationEditorCommand,
  AutomationEditorCommandRunRequest,
  EditorCommandOutcomeV1,
  EditorCommandSource,
} from '@/lib/automation/recipe/editorCommands';
import { withSynchronouslyOwnedEditorExecutionGate } from '@/lib/automation/recipe/executionGate';
import { isReceiptBesideDocument } from '@/lib/automation/recipe/chooseLayerHint';
import {
  EditorCommandRefusalError,
  executePreparedEditorCommand,
  isNothingDone,
  prepareEditorCommandExecution,
} from '@/lib/automation/recipe/editorCommandExecution';
import { type AutomationRunResult, type AutomationRuntime, type AutomationRuntimeSession, type AutomationVariantRunResult, withAutomationRuntimeSession } from '@/lib/automation/recipe/runtime';
import { type AutomationRecipe, type AutomationRecipeVariables, type AutomationVariantJob } from '@/lib/automation/recipe/recipeTypes';
import { parseAutomationRecipeJson } from '@/lib/automation/recipe/recipeValidation';
import type { AutomationEditorStatus } from '@/lib/automation/recipe/status';
import type { AutomationToolCallAdapterResult } from '@/lib/automation/recipe/toolCalls';
import { untouchedAdjustmentReason } from '@/lib/automation/recipe/commandValues/adjustments';
import { isRecord } from '@/lib/guards';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { activeLayerOf } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { PixelBuffer } from '@/tools/select/fuzzy';
import { pictureChange, type PictureChange } from '@/automationRuntime/pictureChange';
import { openToolStateSnapshot } from './openToolStateSnapshot';

/**
 * The sole editor-mutation entry point for the browser bridge. Public methods
 * acquire the runtime session; `*InSession` methods are deliberately separate
 * so a multi-round mock can keep one atomic editor boundary without deadlock.
 */
export interface AutomationMutationExecutorDeps {
  assertDocumentTransitionIdle: () => void;
  createBlankDocument: (payload: AutomationCreateBlankDocumentPayload) => AutomationEditorStatus | Promise<AutomationEditorStatus>;
  getEditorCommands: () => readonly EditorCommandSource[];
  getRecipeById: (id: string) => AutomationRecipe | undefined;
  getStatus: () => AutomationEditorStatus;
  openImageDataUrl: (payload: AutomationOpenImageDataUrlPayload) => Promise<AutomationEditorStatus>;
  openProjectDocument: (projectId: string, documentId: string) => Promise<AutomationEditorStatus>;
  publishReport: {
    (kind: 'run', result: AutomationRunResult, source: AutomationReportSource, provenance?: AiTreatmentPlanReplayProvenance): void;
    (kind: 'variants', result: AutomationVariantRunResult, source: AutomationReportSource): void;
  };
  /**
   * Reads the open photo small, so that `runEditorCommand` can say how much a command changed it. `runEditorCommandInSession`
   * leaves it out: its answer may go on to an online provider, and a recipe has no use for it.
   */
  readPicture?: () => Promise<PixelBuffer | null>;
  runtime: AutomationRuntime;
  runTaskPack: (id: string, session: AutomationRuntimeSession, source: AutomationReportSource) => Promise<AutomationRunResult | AutomationVariantRunResult>;
}

/** The adjustment that is chosen in the Adjust panel; one just added is. */
function chosenAdjustment(): AdjustmentNode | undefined {
  const { document, selectedEffectId } = useEditorStore.getState();
  return activeLayerOf(document)?.effects.find(({ id }) => id === selectedEffectId);
}

export interface EditorCommandAutomationResult {
  command: AutomationEditorCommand;
  outcome: EditorCommandOutcomeV1;
  /** How much the finished command changed the picture; missing when it changed only the selection, or the photo's size. */
  picture?: PictureChange;
  /** Why nothing changed, in the words the person reads on the screen; with `completed`, why the photo looks as before although a step was added. */
  reason?: string;
  receipt: unknown;
  status: AutomationEditorStatus;
  statusBefore: AutomationEditorStatus;
}

export class AutomationMutationExecutor {
  constructor(private readonly deps: AutomationMutationExecutorDeps) {}

  private assertMutationReady(): void {
    this.deps.assertDocumentTransitionIdle();
    // Refusing releases the session instead of holding its lock over the decode.
    assertFullResolutionReady(this.deps.getStatus().document?.id);
  }

  /** Use only for a composite caller (for example a mock multi-round run). */
  withSession<T>(work: (session: AutomationRuntimeSession) => Promise<T> | T): Promise<T> {
    return withAutomationRuntimeSession(work);
  }

  createBlankDocument(payload: AutomationCreateBlankDocumentPayload): Promise<AutomationEditorStatus> {
    return withAutomationRuntimeSession((session) => this.createBlankDocumentInSession(session, payload));
  }

  createAndRunRecipeJson(payload: AutomationCreateAndRunRecipeJsonPayload): Promise<AutomationRunResult> {
    return withAutomationRuntimeSession((session) => this.createAndRunRecipeJsonInSession(session, payload));
  }

  createAndRunRecipeJsonVariants(payload: AutomationCreateAndRunRecipeJsonVariantsPayload): Promise<AutomationVariantRunResult> {
    return withAutomationRuntimeSession((session) => this.createAndRunRecipeJsonVariantsInSession(session, payload));
  }

  openImageDataUrl(payload: AutomationOpenImageDataUrlPayload): Promise<AutomationEditorStatus> {
    return withAutomationRuntimeSession((session) => this.openImageDataUrlInSession(session, payload));
  }

  openProjectDocument(projectId: string, documentId: string): Promise<AutomationEditorStatus> {
    return withAutomationRuntimeSession((session) => this.openProjectDocumentInSession(session, projectId, documentId));
  }

  correctPhotoTone(policy: TonePolicy): Promise<ToneReport> {
    return withAutomationRuntimeSession(() => this.correctPhotoToneInSession(policy));
  }

  runEditorCommand(request: AutomationEditorCommandRunRequest): Promise<EditorCommandAutomationResult> {
    return withAutomationRuntimeSession((session) => this.runEditorCommandInSession(session, request, this.deps.readPicture));
  }

  runRecipe(recipe: AutomationRecipe, variables: AutomationRecipeVariables = {}): Promise<AutomationRunResult> {
    return withAutomationRuntimeSession((session) => this.runRecipeInSession(session, recipe, variables));
  }

  runAiTreatmentArtifact(artifact: AiTreatmentPlanArtifact): Promise<AutomationRunResult> {
    return withAutomationRuntimeSession((session) => this.runAiTreatmentArtifactInSession(session, artifact));
  }

  runRecipeVariants(recipe: AutomationRecipe, jobs: AutomationVariantJob[]): Promise<AutomationVariantRunResult> {
    return withAutomationRuntimeSession((session) => this.runRecipeVariantsInSession(session, recipe, jobs));
  }

  runTaskPack(id: string): Promise<AutomationRunResult | AutomationVariantRunResult> {
    return withAutomationRuntimeSession((session) => this.runTaskPackInSession(session, id));
  }

  async createBlankDocumentInSession(_session: AutomationRuntimeSession, payload: AutomationCreateBlankDocumentPayload): Promise<AutomationEditorStatus> {
    this.assertMutationReady();
    return this.deps.createBlankDocument(payload);
  }

  async createAndRunRecipeJsonInSession(
    session: AutomationRuntimeSession,
    payload: AutomationCreateAndRunRecipeJsonPayload,
    reportSource: AutomationReportSource = 'browser-api',
  ): Promise<AutomationRunResult> {
    const recipe = this.parseRecipe(payload.json);
    await this.createBlankDocumentInSession(session, payload.document);
    return this.runRecipeInSession(session, recipe, payload.variables ?? {}, reportSource);
  }

  async createAndRunRecipeJsonVariantsInSession(
    session: AutomationRuntimeSession,
    payload: AutomationCreateAndRunRecipeJsonVariantsPayload,
    reportSource: AutomationReportSource = 'browser-api',
  ): Promise<AutomationVariantRunResult> {
    const recipe = this.parseRecipe(payload.json);
    await this.createBlankDocumentInSession(session, payload.document);
    return this.runRecipeVariantsInSession(session, recipe, payload.jobs, reportSource);
  }

  async openImageDataUrlInSession(_session: AutomationRuntimeSession, payload: AutomationOpenImageDataUrlPayload): Promise<AutomationEditorStatus> {
    this.assertMutationReady();
    return this.deps.openImageDataUrl(payload);
  }

  async openProjectDocumentInSession(_session: AutomationRuntimeSession, projectId: string, documentId: string): Promise<AutomationEditorStatus> {
    this.assertMutationReady();
    return this.deps.openProjectDocument(projectId, documentId);
  }

  async correctPhotoToneInSession(policy: TonePolicy): Promise<ToneReport> {
    this.assertMutationReady();
    const { correctPhotoTone } = await import('./correctPhotoTone');
    this.assertMutationReady();
    return correctPhotoTone(policy);
  }

  async runEditorCommandInSession(
    _session: AutomationRuntimeSession,
    request: AutomationEditorCommandRunRequest,
    readPicture?: AutomationMutationExecutorDeps['readPicture'],
  ): Promise<EditorCommandAutomationResult> {
    this.assertMutationReady();
    const before = readPicture ? await this.readPictureBefore(request, readPicture) : null;
    // Preparation intentionally happens after acquisition: enabled/disabled state
    // may have changed while this command waited in the queue.
    const prepared = prepareEditorCommandExecution(this.deps.getEditorCommands(), request);
    const statusBefore = this.deps.getStatus();
    const toolStateBefore = openToolStateSnapshot();
    let declined: string | undefined;
    const stopListening = useEditorStore.subscribe(({ documentByteAdmissionWarning: said }, { documentByteAdmissionWarning: before }) => {
      if (said && said !== before) declined = said.message.trim();
    });
    const execution = await withSynchronouslyOwnedEditorExecutionGate(() => executePreparedEditorCommand(prepared)).finally(stopListening);
    if (!prepared.descriptor) throw new Error('Editor command descriptor is unavailable.');
    const status = this.deps.getStatus();
    const documentChanged = status.document?.id !== statusBefore.document?.id
      || status.document?.revision !== statusBefore.document?.revision
      || status.document?.width !== statusBefore.document?.width
      || status.document?.height !== statusBefore.document?.height;
    const receipt = execution.result;
    const nothingDone = isNothingDone(receipt) && !documentChanged;
    if (prepared.parameters !== null && !nothingDone && !isReceiptBesideDocument(prepared.descriptor.sideEffect, receipt) && (!documentChanged
      || !isRecord(receipt)
      || receipt.documentRevisionBefore !== statusBefore.document?.revision
      || receipt.documentRevisionAfter !== status.document?.revision
      || statusBefore.document?.id !== status.document?.id)) {
      throw new EditorCommandRefusalError('run-result-unverified', prepared.descriptor.title + ' did not publish the requested document change.');
    }
    const openedUi = prepared.descriptor.requiresInput && prepared.parameters === null;
    const changed = JSON.stringify(statusBefore) !== JSON.stringify(status)
      || toolStateBefore !== openToolStateSnapshot();
    const mutationExpected = prepared.descriptor.sideEffect === 'reversible-edit' || prepared.descriptor.sideEffect === 'destructive';
    const outcome: EditorCommandOutcomeV1 = openedUi ? 'opened-ui'
      : nothingDone ? 'unverified'
      : prepared.parameters !== null || documentChanged ? 'completed'
        : changed && !mutationExpected ? execution.awaited ? 'completed' : 'invoked'
          : 'unverified';
    const reason = outcome === 'unverified' ? declined
      : outcome === 'completed' && prepared.parameters === null ? untouchedAdjustmentReason(prepared.descriptor.id, chosenAdjustment()) : null;
    const picture = outcome === 'completed' && documentChanged ? await this.changeSince(before, readPicture) : null;
    return { command: prepared.descriptor, outcome, ...(picture ? { picture } : {}), ...(reason ? { reason } : {}), receipt: execution.result, status, statusBefore };
  }

  /** The photo as it is, for a command that may change how it looks. A command that cannot run is refused here already. */
  private async readPictureBefore(request: AutomationEditorCommandRunRequest, readPicture: () => Promise<PixelBuffer | null>) {
    const { descriptor, parameters } = prepareEditorCommandExecution(this.deps.getEditorCommands(), request);
    if (!descriptor || (descriptor.requiresInput && parameters === null)
      || (descriptor.sideEffect !== 'reversible-edit' && descriptor.sideEffect !== 'destructive')) return null;
    const { document } = useEditorStore.getState();
    const pixels = document && await readPicture().catch(() => null);
    this.assertMutationReady();
    return pixels ? { document, pixels } : null;
  }

  private async changeSince(
    before: Awaited<ReturnType<AutomationMutationExecutor['readPictureBefore']>>,
    readPicture: AutomationMutationExecutorDeps['readPicture'],
  ): Promise<PictureChange | null> {
    const { document } = useEditorStore.getState();
    if (!before || !readPicture || !document || document.id !== before.document.id || document.layers === before.document.layers
      || document.width !== before.document.width || document.height !== before.document.height) return null;
    const pixels = await readPicture().catch(() => null);
    return pixels && pictureChange(before.pixels, pixels);
  }

  async runRecipeInSession(
    session: AutomationRuntimeSession,
    recipe: AutomationRecipe,
    variables: AutomationRecipeVariables = {},
    reportSource: AutomationReportSource = 'browser-api',
  ): Promise<AutomationRunResult> {
    this.assertMutationReady();
    const result = await session.runRecipe(recipe, this.deps.runtime, variables);
    this.deps.publishReport('run', result, reportSource);
    return result;
  }

  async runAiTreatmentArtifactInSession(
    session: AutomationRuntimeSession,
    artifact: AiTreatmentPlanArtifact,
    reportSource: AutomationReportSource = 'browser-api',
  ): Promise<AutomationRunResult> {
    this.assertMutationReady();
    const result = await session.runRecipe(artifact.recipeSnapshot, this.deps.runtime, {}, undefined, aiTreatmentPlanLookPresetSnapshots(artifact));
    this.deps.publishReport('run', result, reportSource, {
      kind: 'ai-treatment-plan-replay',
      planFingerprint: artifact.planFingerprint,
    });
    return result;
  }

  async runRecipeVariantsInSession(
    session: AutomationRuntimeSession,
    recipe: AutomationRecipe,
    jobs: AutomationVariantJob[],
    reportSource: AutomationReportSource = 'browser-api',
  ): Promise<AutomationVariantRunResult> {
    this.assertMutationReady();
    const result = await session.runVariantQueue(recipe, jobs, this.deps.runtime);
    this.deps.publishReport('variants', result, reportSource);
    return result;
  }

  runTaskPackInSession(
    session: AutomationRuntimeSession,
    id: string,
    reportSource: AutomationReportSource = 'browser-api',
  ): Promise<AutomationRunResult | AutomationVariantRunResult> {
    this.assertMutationReady();
    return this.deps.runTaskPack(id, session, reportSource);
  }

  /** Shared parsed command router for DOM events and direct mock tool calls. */
  async executeParsedCommandInSession(
    session: AutomationRuntimeSession,
    input: unknown,
    reportSource: AutomationReportSource = 'browser-api',
  ): Promise<unknown> {
    const parsed = parseAutomationCommand(input);
    if (!parsed.command) throw new Error(parsed.errors.join('\n'));
    const command: AutomationPanelCommand = parsed.command;
    switch (command.command) {
      case 'create-blank-document': return this.createBlankDocumentInSession(session, command.document);
      case 'create-and-run-recipe-json': return this.createAndRunRecipeJsonInSession(session, command, reportSource);
      case 'create-and-run-recipe-json-variants': return this.createAndRunRecipeJsonVariantsInSession(session, command, reportSource);
      case 'open-image-data-url': return this.openImageDataUrlInSession(session, command.image);
      case 'correct-photo-tone': return this.correctPhotoToneInSession(command.policy);
      case 'run-editor-command': return this.runEditorCommandInSession(session, command.request);
      case 'run-recipe-by-id': return this.runRecipeInSession(session, this.recipeById(command.id), command.variables, reportSource);
      case 'run-recipe-json': return this.runRecipeInSession(session, this.parseRecipe(command.json), command.variables, reportSource);
      case 'run-ai-treatment-artifact': return this.runAiTreatmentArtifactInSession(session, command.artifact, reportSource);
      case 'run-recipe-variants-by-id': return this.runRecipeVariantsInSession(session, this.recipeById(command.id), command.jobs, reportSource);
      case 'run-recipe-json-variants': return this.runRecipeVariantsInSession(session, this.parseRecipe(command.json), command.jobs, reportSource);
      case 'run-task-pack-by-id': return this.runTaskPackInSession(session, command.id, reportSource);
      default: throw new Error('Command "' + command.command + '" is not an editor mutation.');
    }
  }

  executeToolCallInSession(
    session: AutomationRuntimeSession,
    toolCall: AutomationToolCallAdapterResult,
    reportSource: AutomationReportSource = 'browser-api',
  ): Promise<unknown> {
    if (!toolCall.validation.ok) throw new Error(toolCall.validation.errors.join('\n'));
    return this.executeParsedCommandInSession(session, toolCall.agentCommand, reportSource);
  }

  private parseRecipe(json: string): AutomationRecipe {
    const parsed = parseAutomationRecipeJson(json);
    if (!parsed.recipe) throw new Error(parsed.errors.join('\n'));
    return parsed.recipe;
  }

  private recipeById(id: string): AutomationRecipe {
    const recipe = this.deps.getRecipeById(id);
    if (!recipe) throw new Error('Automation recipe "' + id + '" was not found.');
    return recipe;
  }
}
