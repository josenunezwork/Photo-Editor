import type { AutomationLocalMethodRequest } from '@/lib/automation/recipe/localMethodCommand';
import type { AutomationCompileLayerProgramRequest, AutomationRunLayerProgramRequest } from '@/lib/automation/recipe/layerProgramCommand';
import type { runAutomationLocalMethod } from '@/lib/automation/generalImage/methodAutomation';
import type { compileAutomationLayerProgram, runAutomationLayerProgram } from '@/lib/automation/generalImage/layerProgramAutomation';
import { parseProjectManagementRequest, type ProjectLookCommandResults, type ProjectManagementRequests } from '@/lib/automation/recipe/projectManagement';
import type { ProjectManagementResult } from '@/ui/automation/shared/automationProjectManagement';
import { projectDocumentLink, rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import type { TonePolicy } from '@/lib/automation/recipe/tonePolicySchema';
import type { ToneReport } from '@/lib/automation/agent/creativePartner/tonePolicy';
import { useEffect, useRef } from 'react';

import { BUILT_IN_AUTOMATION_RECIPES } from '@/lib/automation/recipe/builtInRecipes';
import { AUTOMATION_DESIGNER_LOOP_TASK_PACKS, automationDesignerLoopTaskPackCommandJson } from '@/lib/automation/recipe/designerLoopTaskPacks';
import { AUTOMATION_LLM_TOOL_MANIFEST, automationLlmPrompt } from '@/lib/automation/recipe/llmToolManifest';
import { loadCustomAutomationRecipes, persistCustomAutomationRecipesResult } from '@/lib/automation/recipe/recipeStorage';
import { type AutomationDesignerLoopTaskPack, type AutomationRecipe, type AutomationRecipeVariables, type AutomationValidationResult, type AutomationVariantJob } from '@/lib/automation/recipe/recipeTypes';
import { parseAutomationRecipeJson, validateAutomationRecipe } from '@/lib/automation/recipe/recipeValidation';
import { automationRecipeWithUniqueId } from '@/lib/automation/recipe/uniqueRecipeId';
import {
  automationCommandDescriptor,
  type AutomationBridgeHandlerCommand,
} from '@/lib/automation/recipe/commandManifest';
import {
  parseAutomationCommand,
  type AutomationPanelCommand,
  type AutomationCreateAndRunRecipeJsonPayload,
  type AutomationCreateAndRunRecipeJsonVariantsPayload,
  type AutomationCreateBlankDocumentPayload,
  type AutomationOpenImageDataUrlPayload,
  type AutomationRunProjectBatchPayload,
  type AutomationRunOpenAiEditPayload,
} from '@/lib/automation/recipe/commands';
import { OPENAI_AUTOMATION_DEFAULT_MODEL } from '@/lib/automation/provider/providerDefaults';
import type { OpenAiAutomationBrowserApiResult } from '@/lib/automation/provider/openaiBrowserApiResult';
import { automationCreativeBriefExample, type AutomationCreativeBrief } from '@/lib/automation/recipe/briefs';
import {
  automationCreativeBriefAgentPlanFromUnknown,
  type AutomationCreativeBriefAgentPlan,
} from '@/lib/automation/recipe/creativeBriefPlan';
import { automationEditorStatus, type AutomationEditorStatus } from '@/lib/automation/recipe/status';
import { automationExecutionGate } from '@/lib/automation/recipe/executionGate';
import type {
  AutomationEditorCommand,
  AutomationEditorCommandCatalog,
  AutomationEditorCommandListRequest,
  AutomationEditorCommandRequest,
  AutomationEditorCommandRunRequest,
} from '@/lib/automation/recipe/editorCommands';
import { findAutomationEditorCommand, listAutomationEditorCommands } from '@/lib/automation/recipe/editorCommandExecution';
import {
  automationSourceImageFileFromDataUrl,
  requireAutomationImagePublication,
  automationSourceImageFileName,
  automationSourceImageMimeType,
} from '@/lib/automation/recipe/sourceImage';
import { errorMessage } from '@/lib/platform/errors';
import {
  AUTOMATION_COMMAND_EVENT,
  AUTOMATION_MANIFEST_ELEMENT_ID,
  AUTOMATION_READY_ATTRIBUTE,
  AUTOMATION_REPORT_EVENT,
  AUTOMATION_RESULT_EVENT,
} from '@/lib/automation/recipe/bridge';
import { automationReportDetail, type AiTreatmentPlanReplayProvenance, type AutomationReportSource } from '@/lib/automation/recipe/reports';
import { materializeProjectDocuments, type AutomationBatchRunResult, type AutomationRunResult, type AutomationRuntime, type AutomationVariantRunResult, type AutomationRuntimeSession, withAutomationRuntimeSession } from '@/lib/automation/recipe/runtime';
import { loadRecentFiles, type RecentFileKind } from '@/lib/recent/recentFiles';
import { useLibraryStore } from '@/state/libraryStore';
import {
  automationCreateProject,
  automationListProjects,
  automationProjectAnalytics,
  automationProjectPhotoMeasurements,
  automationUpdateProjectMetadata,
  ensureLibraryHydrated,
} from '@/ui/automation/shared/automationProjectCommands';
import type {
  AutomationLibraryDocumentSummary,
  AutomationLibraryProjectSummary,
} from '@/ui/automation/shared/librarySummaries';
import { createAutomationBlankDocument } from '@/lib/shell/automationBlankDocument';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { settleReleasedStroke, useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import {
  useEditorCommandRegistry,
  type EditorCommandCatalogState,
  type EditorCommandRegistryValue,
  type EditorCommandSurfaceScope,
} from '@/ui/automation/shared/EditorCommandRegistry';
import { useAutomationRuntime } from '@/automationRuntime/useAutomationRuntime';
import { useAutomationJobCoordinator } from '@/automationRuntime/AutomationJobCoordinatorProvider';
import { APP_SHORT_NAME } from '@/lib/brand';
import { projectAutomationSubmission, validateProjectAutomationPlan, type ProjectAutomationJobReceipt } from '@/ui/automation/applyRecordedSteps/projectAutomationModel';
import { AutomationMutationExecutor } from '@/ui/automation/shared/automationMutationExecutor';
import { readPictureSmall } from '@/automationRuntime/pictureChange';
/**
 * The three doors onto the on-demand provider seat (`agent-provider-lazy/`,
 * north-star §11.38). This bridge is install-precached, so it may not statically
 * import any of them; each browser-API method fetches what it needs at its own
 * `await`, and the browser keeps the chunk afterwards.
 *
 * Every caller below is already an `async` browser-API method whose contract is
 * a promise, so no synchronous surface waits on these.
 */
const loadOpenAiAutomationBrowser = () => import('@/lib/automation/provider/openaiBrowser');
const loadOpenAiAutomationSmoke = () => import('@/lib/automation/provider/openaiSmoke');
const loadOpenAiAutomationBrowserApiResult = () => import('@/lib/automation/provider/openaiBrowserApiResult');


/**
 * Document-agnostic, serializable view of a localStorage MRU recent entry
 * enriched with the two library-store facts a Home recents card cares about.
 * `hasHandle`/`hasThumbnail` are booleans only — the re-grantable
 * `FileSystemFileHandle` and heavy data URL never cross the automation bridge.
 */
export interface AutomationRecentFileSummary {
  id: string;
  name: string;
  kind: RecentFileKind;
  timestamp: number;
  hasThumbnail: boolean;
  hasHandle: boolean;
}

// The serializable Library summary types and their pure mappers now live in
// `./librarySummaries` (node-env unit-testable). Re-exported here so existing
// importers of these type names from the bridge keep resolving.
export type { AutomationLibraryDocumentSummary, AutomationLibraryProjectSummary };

/**
 * Additive lifecycle facts on the command catalog. The bridge installs long
 * before `MenuBar` registers the palette, so without these an empty `commands`
 * array is indistinguishable from "this document genuinely has no commands".
 *
 * `surfaceScope` reports which product surface the registered list describes.
 * It does **not** change what is listed: the Project Hub deliberately keeps the
 * full command list registered — with only the visible File/Help actions
 * enabled and a `disabledReason` on everything else — so search, shortcuts, and
 * automation describe the product consistently.
 */
export interface AutomationEditorCommandCatalogReport extends AutomationEditorCommandCatalog {
  readonly catalogState: EditorCommandCatalogState;
  readonly surfaceScope: EditorCommandSurfaceScope | null;
}

/**
 * Closed readiness ladder for the installed bridge.
 *
 * - `detached`: the React bridge unmounted while a caller still held the facade.
 * - `awaiting-canvas-actions`: installed, but `CanvasView` has not registered
 *   its actions yet. Calls that need them still throw the long-standing
 *   "Canvas actions are not ready." family of errors; this state exists so the
 *   condition is pollable instead of only discoverable by failing.
 * - `ready`: installed with canvas actions available.
 */
export type AutomationBridgeReadinessState = 'detached' | 'awaiting-canvas-actions' | 'ready';

export interface AutomationBridgeReadinessReport {
  readonly canvasActions: 'pending' | 'ready';
  readonly commandCatalog: EditorCommandCatalogState;
  readonly state: AutomationBridgeReadinessState;
  readonly surfaceScope: EditorCommandSurfaceScope | null;
}

export interface GimpshopAutomationApi {
  version: string;
  /**
   * Live readiness, additive to the declared method surface. Deliberately a
   * value getter rather than a method: `automationInstalledBrowserApiMethods`
   * treats every callable property as declared window-API surface, and the
   * manifest does not declare a readiness call.
   */
  readonly readiness: AutomationBridgeReadinessReport;
  createAndRunRecipeJson: (payload: AutomationCreateAndRunRecipeJsonPayload) => Promise<AutomationRunResult>;
  createAndRunRecipeJsonVariants: (payload: AutomationCreateAndRunRecipeJsonVariantsPayload) => Promise<AutomationVariantRunResult>;
  createBlankDocument: (payload: AutomationCreateBlankDocumentPayload) => Promise<AutomationEditorStatus>;
  /** Create + persist a new empty Library project; returns its serializable summary. */
  listProjectLooks: (request: ProjectManagementRequests['list-project-looks']) => Promise<ProjectLookCommandResults['list-project-looks']>;
  getProjectLookResults: (request: ProjectManagementRequests['get-project-look-results']) => Promise<ProjectLookCommandResults['get-project-look-results']>;
  listProjectPhotoMeasurements: (request: ProjectManagementRequests['list-project-photo-measurements']) => Promise<ProjectLookCommandResults['list-project-photo-measurements']>;
  runProjectLook: (request: ProjectManagementRequests['run-project-look']) => Promise<ProjectLookCommandResults['run-project-look']>;
  listProjectDocuments: (request: ProjectManagementRequests['list-project-documents']) => Promise<ProjectManagementResult>;
  addPhotosToProject: (request: ProjectManagementRequests['add-photos-to-project']) => Promise<ProjectManagementResult>;
  renameDocuments: (request: ProjectManagementRequests['rename-documents']) => Promise<ProjectManagementResult>;
  saveDocumentVersion: (request: ProjectManagementRequests['save-document-version']) => Promise<ProjectManagementResult>;
  exportDocuments: (request: ProjectManagementRequests['export-documents']) => Promise<ProjectManagementResult>;
  deleteProject: (request: ProjectManagementRequests['delete-project']) => Promise<ProjectManagementResult>;
  setProjectBrief: (request: ProjectManagementRequests['set-project-brief']) => Promise<ProjectManagementResult>;
  queryProjectDocuments: (request: ProjectManagementRequests['query-project-documents']) => Promise<ProjectManagementResult>;
  setDocumentRating: (request: ProjectManagementRequests['set-document-rating']) => Promise<ProjectManagementResult>;
  setDocumentFlag: (request: ProjectManagementRequests['set-document-flag']) => Promise<ProjectManagementResult>;
  undoRenameDocuments: (request: ProjectManagementRequests['undo-rename-documents']) => Promise<ProjectManagementResult>;
  listVersions: (request: ProjectManagementRequests['list-versions']) => Promise<ProjectManagementResult>;
  restoreVersion: (request: ProjectManagementRequests['restore-version']) => Promise<ProjectManagementResult>;
  archiveProject: (request: ProjectManagementRequests['archive-project']) => Promise<ProjectManagementResult>;
  unarchiveProject: (request: ProjectManagementRequests['unarchive-project']) => Promise<ProjectManagementResult>;
  restoreProject: (request: ProjectManagementRequests['restore-project']) => Promise<ProjectManagementResult>;
  getProjectBrief: (request: ProjectManagementRequests['get-project-brief']) => Promise<ProjectManagementResult>;
  renameProject: (request: ProjectManagementRequests['rename-project']) => Promise<ProjectManagementResult>;
  runProjectSelection: (request: ProjectManagementRequests['run-project-selection']) => Promise<ProjectAutomationJobReceipt>;
  getProjectBatchStatus: (request: ProjectManagementRequests['get-project-batch-status']) => Promise<ProjectManagementResult>;
  createProject: (name: string) => Promise<AutomationLibraryProjectSummary>;
  deleteCustomRecipe: (id: string) => { deleted: boolean; ok: boolean };
  getManifest: () => typeof AUTOMATION_LLM_TOOL_MANIFEST;
  listEditorCommands: (request?: AutomationEditorCommandListRequest) => AutomationEditorCommandCatalogReport;
  /** Durable Library projects, newest-updated first, as serializable summaries. */
  listProjects: () => Promise<AutomationLibraryProjectSummary[]>;
  /** localStorage MRU recents enriched with library thumbnail/handle presence flags. */
  listRecentFiles: () => Promise<AutomationRecentFileSummary[]>;
  /** Open a project document into its own tab (handle re-grant or snapshot PNG). */
  openProjectDocument: (projectId: string, documentId: string) => Promise<AutomationEditorStatus>;
  /**
   * Sets a project's notes and/or color tag (validated against the 8-value set;
   * `null` clears the color). Returns the fresh serializable project summary.
   */
  updateProjectMetadata: (
    projectId: string,
    patch: { notes?: string; colorTag?: string | null },
  ) => Promise<AutomationLibraryProjectSummary>;
  /** Cached on-device photo measurements for a project (never uploaded). */
  getProjectPhotoMeasurements: (projectId: string) => ReturnType<typeof automationProjectPhotoMeasurements>;
  /** Honest, device-local rollup analytics for a project (never uploaded). */
  getProjectAnalytics: (projectId: string) => Promise<{
    documentCount: number;
    layerCount: number;
    totalPixels: number;
    metadataBytes: number;
    snapshotBytes: number | null;
    lastOpenedAt: number | null;
    openCount: number;
  }>;
  previewEditorCommand: (request: AutomationEditorCommandRequest) => { command: AutomationEditorCommand; status: AutomationEditorStatus };
  correctPhotoTone: (policy: TonePolicy) => Promise<ToneReport>;
  runEditorCommand: (request: AutomationEditorCommandRunRequest) => Promise<{
    command: AutomationEditorCommand;
    outcome: import('@/lib/automation/recipe/editorCommands').EditorCommandOutcomeV1;
    reason?: string;
    receipt: unknown;
    status: AutomationEditorStatus;
    statusBefore: AutomationEditorStatus;
  }>;
  getPrompt: () => string;
  getStatus: () => AutomationEditorStatus;
  getCreativeBriefExample: () => AutomationCreativeBrief;
  getTaskPackCommand: (id: string) => { commandJson: string; ok: true; taskPack: AutomationDesignerLoopTaskPack };
  importRecipeJson: (json: string) => { errors: string[]; ok: false } | { ok: true; recipe: AutomationRecipe };
  listRecipes: () => AutomationRecipe[];
  listTaskPacks: () => AutomationDesignerLoopTaskPack[];
  openImageDataUrl: (payload: AutomationOpenImageDataUrlPayload) => Promise<AutomationEditorStatus>;
  planCreativeBrief: (briefOrJson: unknown) => AutomationCreativeBriefAgentPlan;
  // These resolve with the run result plus an additive `browserRun` block, so a
  // caller never has to scrape the Automation panel for the source-image name,
  // image-context source, or mock verification verdict.
  runOpenAiMockEdit: (payload: AutomationRunOpenAiEditPayload) => Promise<OpenAiAutomationBrowserApiResult>;
  runOpenAiMockSmoke: () => Promise<OpenAiAutomationBrowserApiResult>;
  runOpenAiMockSourceImageSmoke: () => Promise<OpenAiAutomationBrowserApiResult>;
  runRecipeById: (id: string, variables?: AutomationRecipeVariables) => Promise<AutomationRunResult>;
  runRecipeJson: (json: string, variables?: AutomationRecipeVariables) => Promise<AutomationRunResult>;
  runLocalMethod: (request: AutomationLocalMethodRequest) => ReturnType<typeof runAutomationLocalMethod>;
  compileLayerProgram: (request: AutomationCompileLayerProgramRequest) => ReturnType<typeof compileAutomationLayerProgram>;
  runLayerProgram: (request: AutomationRunLayerProgramRequest) => ReturnType<typeof runAutomationLayerProgram>;
  runAiTreatmentArtifact: (artifactJson: string) => Promise<AutomationRunResult>;
  runRecipeJsonVariants: (json: string, jobs: AutomationVariantJob[]) => Promise<AutomationVariantRunResult>;
  /** Enqueues durable work; receipt is not a completion or export report. */
  runProjectBatch: (payload: AutomationRunProjectBatchPayload) => Promise<ProjectAutomationJobReceipt>;
  runRecipeVariantsById: (id: string, jobs: AutomationVariantJob[]) => Promise<AutomationVariantRunResult>;
  runTaskPackById: (id: string) => Promise<AutomationRunResult | AutomationVariantRunResult>;
  validateRecipe: (recipeOrJson: AutomationRecipe | string) => AutomationValidationResult;
}

interface AutomationCommandDetail {
  command: string;
  id: string;
  payload?: unknown;
}

/**
 * Handler table for every manifest entry routed to `bridge-handler`. Keyed by
 * the manifest, so the DOM-event gateway can no longer drift from the declared
 * command surface: a missing or extra key is a compile error.
 */
type AutomationBridgeCommandHandlers = {
  [Command in AutomationBridgeHandlerCommand]: (
    command: Extract<AutomationPanelCommand, { command: Command }>,
  ) => unknown;
};

/**
 * Table lookup that replaced the runtime `if/else` chain. The cast is confined
 * here: the mapped type above already proves the key set matches the manifest,
 * and the descriptor lookup in `handleCommand` proves the key is present.
 */
function runAutomationBridgeHandler(
  handlers: AutomationBridgeCommandHandlers,
  command: AutomationPanelCommand,
): unknown {
  const handler = (handlers as Record<string, ((value: AutomationPanelCommand) => unknown) | undefined>)[command.command];

  if (!handler) {
    throw new Error('Unsupported automation command.');
  }

  return handler(command);
}

declare global {
  interface Window {
    gimpshopAutomation?: GimpshopAutomationApi;
  }
}

function cloneRecipe(recipe: AutomationRecipe): AutomationRecipe {
  return JSON.parse(JSON.stringify(recipe)) as AutomationRecipe;
}

function cloneTaskPack(pack: AutomationDesignerLoopTaskPack): AutomationDesignerLoopTaskPack {
  return JSON.parse(JSON.stringify(pack)) as AutomationDesignerLoopTaskPack;
}

function allRecipes(): AutomationRecipe[] {
  return [...BUILT_IN_AUTOMATION_RECIPES, ...loadCustomAutomationRecipes()].map(cloneRecipe);
}

function allTaskPacks(): AutomationDesignerLoopTaskPack[] {
  return AUTOMATION_DESIGNER_LOOP_TASK_PACKS.map(cloneTaskPack);
}

function findTaskPack(id: string): AutomationDesignerLoopTaskPack {
  const pack = AUTOMATION_DESIGNER_LOOP_TASK_PACKS.find((candidate) => candidate.id === id);

  if (!pack) {
    throw new Error('Automation task pack "' + id + '" was not found.');
  }

  return cloneTaskPack(pack);
}

function currentAutomationStatus(): AutomationEditorStatus {
  const state = useEditorStore.getState();
  const customRecipeCount = loadCustomAutomationRecipes().length;
  const { activeTabId, tabs } = useDocumentTabsStore.getState();

  return automationEditorStatus({
    activeTool: state.activeTool,
    backgroundColor: state.backgroundColor,
    builtInRecipeCount: BUILT_IN_AUTOMATION_RECIPES.length,
    customRecipeCount,
    compareEffectsEnabled: state.compareEffectsEnabled,
    compareEffectsPeek: state.compareEffectsPeek,
    compareEffectsSplit: state.compareEffectsSplit,
    dirty: state.dirty,
    document: state.document,
    experienceMode: state.experienceMode,
    foregroundColor: state.foregroundColor,
    history: state.history,
    openPhotos: tabs,
    inFrontId: activeTabId,
    savedProjectName: state.savedProjectName,
    selectedLayerIds: state.selectedLayerIds,
    showGuides: state.showGuides,
    snapToGuides: state.snapToGuides,
    viewport: state.viewport,
  });
}

async function createAutomationDocument(payload: AutomationCreateBlankDocumentPayload, actions: ReturnType<typeof useCanvasActions>): Promise<AutomationEditorStatus> {
  await createAutomationBlankDocument(payload, actions?.ensureRendererReady);

  return currentAutomationStatus();
}

async function openAutomationImageDataUrl(
  actions: ReturnType<typeof useCanvasActions>,
  payload: AutomationOpenImageDataUrlPayload,
): Promise<AutomationEditorStatus> {
  if (!actions) {
    throw new Error('Canvas actions are not ready for image import.');
  }

  const file = await automationSourceImageFileFromDataUrl(payload);

  const opened = await actions.openImageFile(file, payload.mode ?? 'open', {
    confirmDiscard: false,
    executionGateAlreadyOwned: true,
  });
  requireAutomationImagePublication(opened);

  return currentAutomationStatus();
}

function planCreativeBriefOrThrow(briefOrJson: unknown): AutomationCreativeBriefAgentPlan {
  const parsed = automationCreativeBriefAgentPlanFromUnknown(briefOrJson);

  if (!parsed.result) {
    throw new Error(parsed.errors.join('\n'));
  }

  return parsed.result;
}

function isAutomationCommandDetail(value: unknown): value is AutomationCommandDetail {
  return Boolean(value)
    && typeof value === 'object'
    && !Array.isArray(value)
    && typeof (value as { command?: unknown }).command === 'string'
    && typeof (value as { id?: unknown }).id === 'string';
}

function automationSourceImageName(payload: AutomationOpenImageDataUrlPayload): string {
  return automationSourceImageFileName(payload, automationSourceImageMimeType(payload.dataUrl));
}

function publishAutomationReport(kind: 'run', result: AutomationRunResult, source: AutomationReportSource, provenance?: AiTreatmentPlanReplayProvenance): void;
function publishAutomationReport(kind: 'batch', result: AutomationBatchRunResult, source: AutomationReportSource): void;
function publishAutomationReport(kind: 'variants', result: AutomationVariantRunResult, source: AutomationReportSource): void;
function publishAutomationReport(kind: 'batch' | 'run' | 'variants', result: AutomationBatchRunResult | AutomationRunResult | AutomationVariantRunResult, source: AutomationReportSource, provenance?: AiTreatmentPlanReplayProvenance): void {
  window.dispatchEvent(new CustomEvent(AUTOMATION_REPORT_EVENT, {
    detail: kind === 'run'
      ? automationReportDetail('run', result as AutomationRunResult, source, provenance)
      : kind === 'batch'
        ? automationReportDetail('batch', result as AutomationBatchRunResult, source)
        : automationReportDetail('variants', result as AutomationVariantRunResult, source),
  }));
}

function publishExecutorReport(kind: 'run', result: AutomationRunResult, source: AutomationReportSource, provenance?: AiTreatmentPlanReplayProvenance): void;
function publishExecutorReport(kind: 'variants', result: AutomationVariantRunResult, source: AutomationReportSource): void;
function publishExecutorReport(
  kind: 'run' | 'variants',
  result: AutomationRunResult | AutomationVariantRunResult,
  source: AutomationReportSource,
  provenance?: AiTreatmentPlanReplayProvenance,
): void {
  if (kind === 'run') {
    publishAutomationReport('run', result as AutomationRunResult, source, provenance);
    return;
  }

  publishAutomationReport('variants', result as AutomationVariantRunResult, source);
}

/**
 * Companion to `AUTOMATION_READY_ATTRIBUTE` for isolated-world automation tools
 * that cannot see `window.gimpshopAutomation`. The ready attribute means "the
 * bridge is installed" and is written exactly once; this one carries the live
 * readiness state and is *updated* — never removed and re-added — as canvas
 * actions arrive. Deliberately not published in the tool manifest, so it adds
 * no generated-artifact churn.
 */
export const AUTOMATION_READINESS_ATTRIBUTE = 'data-gimpshop-automation-readiness';

function publishReadinessAttribute(state: AutomationBridgeReadinessState): void {
  if (typeof document === 'undefined') {
    return;
  }

  document.documentElement.setAttribute(AUTOMATION_READINESS_ATTRIBUTE, state);
}

function installManifestElement(): void {
  const existingElement = document.getElementById(AUTOMATION_MANIFEST_ELEMENT_ID);
  const manifestText = JSON.stringify(AUTOMATION_LLM_TOOL_MANIFEST, null, 2);

  document.documentElement.setAttribute(AUTOMATION_READY_ATTRIBUTE, 'ready');

  if (existingElement instanceof HTMLScriptElement) {
    existingElement.textContent = manifestText;
    return;
  }

  const element = document.createElement('script');

  element.id = AUTOMATION_MANIFEST_ELEMENT_ID;
  element.type = 'application/json';
  element.textContent = manifestText;
  document.head.appendChild(element);
}

function uninstallManifestElement(): void {
  document.documentElement.removeAttribute(AUTOMATION_READY_ATTRIBUTE);
  document.documentElement.removeAttribute(AUTOMATION_READINESS_ATTRIBUTE);
  document.getElementById(AUTOMATION_MANIFEST_ELEMENT_ID)?.remove();
}

/**
 * Everything the installed bridge reads from React. Every field is a value the
 * built instance closes over, so the build effect's dependency array is exactly
 * this shape — no captured-but-undeclared value can hide in the closure.
 */
interface AutomationBridgeDependencies {
  readonly actions: ReturnType<typeof useCanvasActions>;
  readonly editorCommandRegistry: EditorCommandRegistryValue;
  readonly runtime: AutomationRuntime;
  readonly submitProjectMethod: ReturnType<typeof useAutomationJobCoordinator>['submitProjectMethod'];
  readonly submitProjectBatch: ReturnType<typeof useAutomationJobCoordinator>['submitProjectBatch'];
}

interface AutomationBridgeInstance {
  readonly api: GimpshopAutomationApi;
  /**
   * Deliberately not `async`. Read-only commands dispatch their result event in
   * the same task as the incoming `CustomEvent`, and an `async` wrapper would
   * defer that by a microtask. The caller awaits only when the returned value
   * is a Promise.
   */
  readonly dispatchDomCommand: (detail: AutomationCommandDetail) => unknown;
}

/**
 * Builds the whole bridge implementation from an explicit dependency record.
 * Kept at module scope so the React component holds no logic beyond lifecycle:
 * the component swaps instances behind a stable facade, and this function never
 * touches `window`, the manifest element, or the event listener.
 */
function createAutomationBridgeInstance({
  actions,
  editorCommandRegistry,
  runtime,
  submitProjectBatch,
  submitProjectMethod,
}: AutomationBridgeDependencies): AutomationBridgeInstance {
  // The annotation is required, not decorative: the callbacks below close over
  // `executor`, so without it the initializer would reference its own inferred type.
  const executor: AutomationMutationExecutor = new AutomationMutationExecutor({
    assertDocumentTransitionIdle: () => {
      useEditorStore.getState().assertDocumentTransitionIdle();
    },
    createBlankDocument: (payload) => createAutomationDocument(payload, actions),
    getEditorCommands: () => editorCommandRegistry.getCommands(),
    getRecipeById: (id) => allRecipes().find((recipe) => recipe.id === id),
    getStatus: currentAutomationStatus,
    openImageDataUrl: (payload) => openAutomationImageDataUrl(actions, payload),
    openProjectDocument: async (projectId, documentId) => {
      if (!actions) throw new Error('Canvas actions are not ready to open a project document.');
      await ensureLibraryHydrated();
      const project = useLibraryStore.getState().projects.find((candidate) => candidate.id === projectId);
      if (!project) throw new Error('Library project "' + projectId + '" was not found.');
      const ref = project.documents.find((candidate) => candidate.id === documentId);
      if (!ref) throw new Error('Document "' + documentId + '" was not found in project "' + project.name + '".');
      if (ref.source.kind === 'placeholder') throw new Error('Cannot open "' + ref.title + '": the document is not on this device. Download its cloud backup first.');
      if (project.deletedAt !== undefined) throw new Error('Restore the project from Recently deleted before opening its photos.');
      if (ref.source.kind === 'snapshot') {
        const outcome = await actions.openLibrarySnapshotInTab(ref.source.tileDocumentId, ref.title, { executionGateAlreadyOwned: true });
        requireAutomationImagePublication(outcome.opened);
        const opened = useEditorStore.getState().document;
        if (opened) rememberProjectDocumentLink(opened.id, projectDocumentLink(projectId, ref, opened.revision, project.createdAt));
        return currentAutomationStatus();
      }
      const materialization = await materializeProjectDocuments([ref], { ensureReadPermission: async handle => !handle.queryPermission || (await handle.queryPermission({ mode: 'read' })) === 'granted' });
      if (materialization.files.length === 0) throw new Error(materialization.errors[0]?.message ?? 'Could not open "' + ref.title + '".');
      const outcome = await actions.openFileByMode(materialization.files[0], 'open', { executionGateAlreadyOwned: true });
      requireAutomationImagePublication(outcome.opened);
      const opened = useEditorStore.getState().document;
      if (opened) rememberProjectDocumentLink(opened.id, projectDocumentLink(projectId, ref, opened.revision, project.createdAt));
      return currentAutomationStatus();
    },
    publishReport: publishExecutorReport,
    readPicture: readPictureSmall,
    runtime,
    runTaskPack: async (
      id,
      session: AutomationRuntimeSession,
      reportSource: AutomationReportSource,
    ): Promise<AutomationRunResult | AutomationVariantRunResult> => {
      const taskPack = findTaskPack(id);
      await executor.createBlankDocumentInSession(session, taskPack.command.payload.document);
      if (taskPack.command.command === 'create-and-run-recipe-json') {
        return executor.runRecipeInSession(session, taskPack.command.payload.json, taskPack.command.payload.variables ?? {}, reportSource);
      }
      return executor.runRecipeVariantsInSession(session, taskPack.command.payload.json, taskPack.command.payload.jobs, reportSource);
    },
  });

  const runOpenAiMockEdit = async (
    payload: AutomationRunOpenAiEditPayload,
    reportSource: AutomationReportSource,
  ): Promise<OpenAiAutomationBrowserApiResult> => withAutomationRuntimeSession(async (session) => {
    const instruction = payload.instruction.trim();

    if (instruction.length === 0) {
      throw new Error('OpenAI mock edit requires a non-empty instruction.');
    }

    let sourceImageName: string | null = null;

    if (payload.sourceImage) {
      sourceImageName = automationSourceImageName(payload.sourceImage);

      if (payload.document && payload.sourceImage.mode === 'place') {
        await executor.createBlankDocumentInSession(session, payload.document);
      }

      await executor.openImageDataUrlInSession(session, payload.sourceImage);
    } else if (payload.document) {
      await executor.createBlankDocumentInSession(session, payload.document);
    }

    const model = payload.model ?? OPENAI_AUTOMATION_DEFAULT_MODEL;
    const { dispatchOpenAiAutomationBrowserRunEvent, runOpenAiAutomationBrowserMockEdit } =
      await loadOpenAiAutomationBrowser();
    const run = await runOpenAiAutomationBrowserMockEdit({
      createDocument: () => executor.createBlankDocumentInSession(session, {
        dpi: 72,
        height: 1080,
        name: 'OpenAI mock instructed edit',
        width: 1080,
      }),
      executeToolCall: (toolCall) => executor.executeToolCallInSession(session, toolCall, reportSource),
      getStatus: currentAutomationStatus,
      hasDocument: () => useEditorStore.getState().document !== null,
      includeImageContext: payload.includeImageContext,
      instruction,
      maxRounds: payload.maxRounds,
      model,
      snapshotComposite: actions?.snapshotComposite,
      windowRef: window,
    });

    const detail = {
      ...run,
      instruction,
      model: run.result.model,
      source: 'mock' as const,
      sourceImageName,
    };

    dispatchOpenAiAutomationBrowserRunEvent(detail, window);

    const { openAiAutomationBrowserApiResult } = await loadOpenAiAutomationBrowserApiResult();

    return openAiAutomationBrowserApiResult(detail);
  });

  // Canvas readiness is fixed for this instance (a change rebuilds it), but the
  // catalog is registered by `MenuBar` without re-rendering the bridge, so the
  // registry is read per call.
  const readinessReport = (): AutomationBridgeReadinessReport => {
    const snapshot = editorCommandRegistry.getSnapshot();

    return {
      canvasActions: actions ? 'ready' : 'pending',
      commandCatalog: snapshot.state,
      state: actions ? 'ready' : 'awaiting-canvas-actions',
      surfaceScope: snapshot.surfaceScope,
    };
  };

  const projectManagement = async <K extends keyof ProjectManagementRequests>(command: K, request: ProjectManagementRequests[K]) => {
    const captured = parseProjectManagementRequest(command, request);
    const module = await import('@/ui/automation/shared/automationProjectManagement');
    return module.automationProjectManagement(command, captured, actions, submitProjectMethod);
  };

  const api: GimpshopAutomationApi = {
    version: AUTOMATION_LLM_TOOL_MANIFEST.version,
    get readiness() {
      return readinessReport();
    },
    createAndRunRecipeJson: async (payload) => {
      return executor.createAndRunRecipeJson(payload);
    },
    createAndRunRecipeJsonVariants: async (payload) => {
      return executor.createAndRunRecipeJsonVariants(payload);
    },
    createBlankDocument: (payload) => executor.createBlankDocument(payload),
    listProjectLooks: (request) => projectManagement('list-project-looks', request),
    getProjectLookResults: (request) => projectManagement('get-project-look-results', request),
    listProjectPhotoMeasurements: (request) => projectManagement('list-project-photo-measurements', request),
    runProjectLook: (request) => projectManagement('run-project-look', request),
    listProjectDocuments: (request) => projectManagement('list-project-documents', request),
    addPhotosToProject: (request) => projectManagement('add-photos-to-project', request),
    renameDocuments: (request) => projectManagement('rename-documents', request),
    saveDocumentVersion: (request) => projectManagement('save-document-version', request),
    exportDocuments: (request) => projectManagement('export-documents', request),
    deleteProject: (request) => projectManagement('delete-project', request),
    setProjectBrief: (request) => projectManagement('set-project-brief', request),
    queryProjectDocuments: (request) => projectManagement('query-project-documents', request),
    setDocumentRating: (request) => projectManagement('set-document-rating', request),
    setDocumentFlag: (request) => projectManagement('set-document-flag', request),
    undoRenameDocuments: (request) => projectManagement('undo-rename-documents', request),
    listVersions: (request) => projectManagement('list-versions', request),
    restoreVersion: (request) => projectManagement('restore-version', request),
    archiveProject: (request) => projectManagement('archive-project', request),
    unarchiveProject: (request) => projectManagement('unarchive-project', request),
    restoreProject: (request) => projectManagement('restore-project', request),
    getProjectBrief: (request) => projectManagement('get-project-brief', request),
    renameProject: (request) => projectManagement('rename-project', request),
    runProjectSelection: async (request) => {
      const captured = parseProjectManagementRequest('run-project-selection', request);
      const module = await import('@/ui/automation/shared/automationProjectManagement');
      return module.automationProjectSelection(captured, submitProjectBatch);
    },
    getProjectBatchStatus: (request) => projectManagement('get-project-batch-status', request),
    createProject: (name) => automationCreateProject(name),
    deleteCustomRecipe: (id) => {
      const customRecipes = loadCustomAutomationRecipes();
      const nextCustomRecipes = customRecipes.filter((recipe) => recipe.id !== id);

      if (nextCustomRecipes.length === customRecipes.length) {
        return { deleted: false, ok: true };
      }

      if (persistCustomAutomationRecipesResult(nextCustomRecipes).status !== 'saved') {
        return { deleted: false, ok: false };
      }

      return { deleted: true, ok: true };
    },
    getManifest: () => AUTOMATION_LLM_TOOL_MANIFEST,
    listEditorCommands: (request = {}) => {
      // Additive only: every field `listAutomationEditorCommands` produces is
      // unchanged, plus the two lifecycle facts that tell an unpopulated
      // catalog apart from an empty one and name the surface it describes.
      const snapshot = editorCommandRegistry.getSnapshot();

      return {
        ...listAutomationEditorCommands(snapshot.commands, request),
        catalogState: snapshot.state,
        surfaceScope: snapshot.surfaceScope,
      };
    },
    listProjects: () => automationListProjects(),
    listRecentFiles: async () => {
      await ensureLibraryHydrated();

      const { recentAssets } = useLibraryStore.getState();

      return loadRecentFiles().map((entry) => {
        const asset = recentAssets[entry.id];

        return {
          id: entry.id,
          name: entry.name,
          kind: entry.kind,
          timestamp: entry.timestamp,
          hasThumbnail: Boolean(asset?.thumbnail),
          hasHandle: Boolean(asset?.handle),
        };
      });
    },
    openProjectDocument: (projectId, documentId) => executor.openProjectDocument(projectId, documentId),
    updateProjectMetadata: (projectId, patch) => automationUpdateProjectMetadata(projectId, patch),
    getProjectAnalytics: (projectId) => automationProjectAnalytics(projectId),
    getProjectPhotoMeasurements: (projectId) => automationProjectPhotoMeasurements(projectId),
    previewEditorCommand: (request) => {
      const found = findAutomationEditorCommand(editorCommandRegistry.getCommands(), request.id);

      if (!found) {
        throw new Error('Editor command "' + request.id + '" was not found. List commands before previewing.');
      }

      return { command: found.descriptor, status: currentAutomationStatus() };
    },
    correctPhotoTone: (policy) => executor.correctPhotoTone(policy),
    runEditorCommand: (request) => executor.runEditorCommand(request),
    getPrompt: () => automationLlmPrompt(),
    getStatus: currentAutomationStatus,
    getCreativeBriefExample: () => automationCreativeBriefExample(),
    getTaskPackCommand: (id) => {
      const taskPack = findTaskPack(id);

      return {
        commandJson: automationDesignerLoopTaskPackCommandJson(taskPack),
        ok: true,
        taskPack,
      };
    },
    importRecipeJson: (json) => {
      const parsed = parseAutomationRecipeJson(json);

      if (!parsed.recipe) {
        return { errors: parsed.errors, ok: false };
      }

      const customRecipes = loadCustomAutomationRecipes();
      const recipe = automationRecipeWithUniqueId(parsed.recipe, [...BUILT_IN_AUTOMATION_RECIPES, ...customRecipes]);
      const nextCustomRecipes = [...customRecipes, recipe];

      if (persistCustomAutomationRecipesResult(nextCustomRecipes).status !== 'saved') {
        // Inline rather than from automationPanelCopy, which would pull the panel chunk into the bridge.
        return { errors: [`Couldn’t save “${recipe.name}”. The browser refused to store the change, so storage may be full or turned off.`], ok: false };
      }

      return { ok: true, recipe: cloneRecipe(recipe) };
    },
    listRecipes: allRecipes,
    listTaskPacks: allTaskPacks,
    openImageDataUrl: (payload) => executor.openImageDataUrl(payload),
    planCreativeBrief: planCreativeBriefOrThrow,
    runOpenAiMockEdit: (payload) => runOpenAiMockEdit(payload, 'browser-api'),
    runOpenAiMockSmoke: async () => withAutomationRuntimeSession(async (session) => {
      const { openAiAutomationSmokeInstruction } = await loadOpenAiAutomationSmoke();
      const { dispatchOpenAiAutomationBrowserRunEvent, runOpenAiAutomationBrowserMockSmoke } =
        await loadOpenAiAutomationBrowser();
      const instruction = openAiAutomationSmokeInstruction('denoise');
      const run = await runOpenAiAutomationBrowserMockSmoke({
        createDocument: () => executor.createBlankDocumentInSession(session, {
          dpi: 72,
          height: 128,
          name: 'OpenAI mock smoke',
          width: 128,
        }),
        executeToolCall: (toolCall) => executor.executeToolCallInSession(session, toolCall),
        getStatus: currentAutomationStatus,
        hasDocument: () => useEditorStore.getState().document !== null,
        instruction,
        model: OPENAI_AUTOMATION_DEFAULT_MODEL,
        snapshotComposite: actions?.snapshotComposite,
        windowRef: window,
      });

      const detail = {
        ...run,
        instruction,
        model: run.result.model,
        source: 'mock' as const,
        sourceImageName: null,
      };

      dispatchOpenAiAutomationBrowserRunEvent(detail, window);

      const { openAiAutomationBrowserApiResult } = await loadOpenAiAutomationBrowserApiResult();

      return openAiAutomationBrowserApiResult(detail);
    }),
    runOpenAiMockSourceImageSmoke: async () => withAutomationRuntimeSession(async (session) => {
      const { openAiAutomationMockSourceImagePayload, openAiAutomationSmokeInstruction } =
        await loadOpenAiAutomationSmoke();
      const { dispatchOpenAiAutomationBrowserRunEvent, runOpenAiAutomationBrowserMockSmoke } =
        await loadOpenAiAutomationBrowser();
      const instruction = openAiAutomationSmokeInstruction('denoise');
      const sourceImage = openAiAutomationMockSourceImagePayload();
      const sourceImageName = automationSourceImageName(sourceImage);

      await executor.openImageDataUrlInSession(session, sourceImage);

      const run = await runOpenAiAutomationBrowserMockSmoke({
        getStatus: currentAutomationStatus,
        hasDocument: () => useEditorStore.getState().document !== null,
        instruction,
        model: OPENAI_AUTOMATION_DEFAULT_MODEL,
        snapshotComposite: actions?.snapshotComposite,
        windowRef: window,
        executeToolCall: (toolCall) => executor.executeToolCallInSession(session, toolCall),
      });

      const detail = {
        ...run,
        instruction,
        model: run.result.model,
        source: 'mock' as const,
        sourceImageName,
      };

      dispatchOpenAiAutomationBrowserRunEvent(detail, window);

      const { openAiAutomationBrowserApiResult } = await loadOpenAiAutomationBrowserApiResult();

      return openAiAutomationBrowserApiResult(detail);
    }),
    runRecipeById: async (id, variables = {}) => {
      const recipe = allRecipes().find((candidate) => candidate.id === id);

      if (!recipe) {
        throw new Error('Automation recipe "' + id + '" was not found.');
      }

      return executor.runRecipe(recipe, variables);
    },
    runRecipeJson: async (json, variables = {}) => {
      const parsed = parseAutomationRecipeJson(json);

      if (!parsed.recipe) {
        throw new Error(parsed.errors.join('\n'));
      }

      return executor.runRecipe(parsed.recipe, variables);
    },
    runLocalMethod: async (request) => {
      const { runAutomationLocalMethod } = await import('@/lib/automation/generalImage/methodAutomation');
      return runAutomationLocalMethod(request);
    },
    compileLayerProgram: async (request) => {
      const { compileAutomationLayerProgram } = await import('@/lib/automation/generalImage/layerProgramAutomation');
      return compileAutomationLayerProgram(request);
    },
    runLayerProgram: async (request) => {
      const { runAutomationLayerProgram } = await import('@/lib/automation/generalImage/layerProgramAutomation');
      return runAutomationLayerProgram(request);
    },
    runAiTreatmentArtifact: async (artifactJson) => {
      const parsed = parseAutomationCommand({
        command: 'run-ai-treatment-artifact',
        payload: { artifact: artifactJson },
      });

      if (!parsed.command || parsed.command.command !== 'run-ai-treatment-artifact') {
        throw new Error(parsed.errors.join('\n'));
      }

      return executor.runAiTreatmentArtifact(parsed.command.artifact);
    },
    runRecipeJsonVariants: async (json, jobs) => {
      const parsed = parseAutomationRecipeJson(json);

      if (!parsed.recipe) {
        throw new Error(parsed.errors.join('\n'));
      }

      return executor.runRecipeVariants(parsed.recipe, jobs);
    },
    runProjectBatch: async (payload) => {
      // Queueing is an automation mutation. Fail before querying the Library
      // so browser/API callers receive the gate's stable typed error.
      automationExecutionGate.assertAvailable();
      await ensureLibraryHydrated();

      const project = useLibraryStore.getState().projects.find((candidate) => candidate.id === payload.projectId);

      if (!project) {
        throw new Error('Library project "' + payload.projectId + '" was not found.');
      }

      const parsed = parseAutomationRecipeJson(payload.recipe);

      if (!parsed.recipe) {
        throw new Error(parsed.errors.join('\n'));
      }

      const validation = validateProjectAutomationPlan(project, parsed.recipe, payload.variables);
      if (!validation.plan) throw new Error(validation.errors.join('\n'));

      // Browser/DOM/tool callers can be invoked after async agent work, where
      // requestPermission() would violate transient-user-activation rules.
      return submitProjectBatch(projectAutomationSubmission(validation.plan, payload.idempotencyKey), {
        requestHandlePermission: false,
      });
    },
    runRecipeVariantsById: async (id, jobs) => {
      const recipe = allRecipes().find((candidate) => candidate.id === id);

      if (!recipe) {
        throw new Error('Automation recipe "' + id + '" was not found.');
      }

      return executor.runRecipeVariants(recipe, jobs);
    },
    runTaskPackById: (id) => executor.runTaskPack(id),
    validateRecipe: (recipeOrJson) => {
      if (typeof recipeOrJson === 'string') {
        const parsed = parseAutomationRecipeJson(recipeOrJson);

        return { errors: parsed.errors, ok: parsed.recipe !== null };
      }

      return validateAutomationRecipe(recipeOrJson);
    },
  };

  // One handler per manifest entry whose dispatch route is `bridge-handler`.
  // The mapped type is keyed by the manifest, so a new bridge-handler command
  // does not compile until it has a handler here, and a handler for a command
  // the manifest does not declare does not compile either.
  const bridgeHandlers: AutomationBridgeCommandHandlers = {
    'list-project-looks': (command) => api.listProjectLooks(command.request),
    'get-project-look-results': (command) => api.getProjectLookResults(command.request),
    'list-project-photo-measurements': (command) => api.listProjectPhotoMeasurements(command.request),
    'run-project-look': (command) => api.runProjectLook(command.request),
    'list-project-documents': (command) => api.listProjectDocuments(command.request),
    'add-photos-to-project': (command) => api.addPhotosToProject(command.request),
    'rename-documents': (command) => api.renameDocuments(command.request),
    'save-document-version': (command) => api.saveDocumentVersion(command.request),
    'export-documents': (command) => api.exportDocuments(command.request),
    'delete-project': (command) => api.deleteProject(command.request),
    'set-project-brief': (command) => api.setProjectBrief(command.request),
    'query-project-documents': (command) => api.queryProjectDocuments(command.request),
    'set-document-rating': (command) => api.setDocumentRating(command.request),
    'set-document-flag': (command) => api.setDocumentFlag(command.request),
    'undo-rename-documents': (command) => api.undoRenameDocuments(command.request),
    'list-versions': (command) => api.listVersions(command.request),
    'restore-version': (command) => api.restoreVersion(command.request),
    'archive-project': (command) => api.archiveProject(command.request),
    'unarchive-project': (command) => api.unarchiveProject(command.request),
    'restore-project': (command) => api.restoreProject(command.request),
    'get-project-brief': (command) => api.getProjectBrief(command.request),
    'rename-project': (command) => api.renameProject(command.request),
    'run-project-selection': (command) => api.runProjectSelection(command.request),
    'get-project-batch-status': (command) => api.getProjectBatchStatus(command.request),
    'create-project': (command) => api.createProject(command.name),
    'delete-custom-recipe': (command) => api.deleteCustomRecipe(command.id),
    'get-project-analytics': (command) => api.getProjectAnalytics(command.projectId),
    'get-project-photo-measurements': (command) => api.getProjectPhotoMeasurements(command.projectId),
    'list-projects': () => api.listProjects(),
    'update-project-metadata': (command) => api.updateProjectMetadata(command.projectId, {
      ...(command.colorTag === undefined ? {} : { colorTag: command.colorTag }),
      ...(command.notes === undefined ? {} : { notes: command.notes }),
    }),
    'get-creative-brief-example': () => api.getCreativeBriefExample(),
    'get-manifest': () => api.getManifest(),
    'get-prompt': () => api.getPrompt(),
    'get-status': () => api.getStatus(),
    'get-task-pack-command': (command) => api.getTaskPackCommand(command.id),
    'import-recipe-json': (command) => api.importRecipeJson(command.json),
    'list-editor-commands': (command) => api.listEditorCommands(command.request),
    'list-recipes': () => api.listRecipes(),
    'list-task-packs': () => api.listTaskPacks(),
    'plan-creative-brief': (command) => api.planCreativeBrief(command.brief),
    'preview-editor-command': (command) => api.previewEditorCommand(command.request),
    'run-openai-mock-edit': (command) => runOpenAiMockEdit(command, 'dom-event'),
    'run-local-method': (command) => api.runLocalMethod(command.request),
    'compile-layer-program': (command) => api.compileLayerProgram(command.request),
    'run-layer-program': (command) => api.runLayerProgram(command.request),
    'run-project-batch': (command) => api.runProjectBatch(command),
    'validate-recipe': (command) => api.validateRecipe(command.json),
  };

  const dispatchDomCommand = (detail: AutomationCommandDetail): unknown => {
    const parsed = parseAutomationCommand(detail);

    if (!parsed.command) {
      throw new Error(parsed.errors.join('\n'));
    }
    const command = parsed.command;
    const descriptor = automationCommandDescriptor(command.command);

    // Fail closed: a parsed command with no manifest descriptor has no
    // declared transport and must not reach any executor.
    if (!descriptor) {
      throw new Error('Unsupported automation command.');
    }

    switch (descriptor.dispatch) {
      case 'removed-provider':
        throw new Error('Browser provider commands were removed. Use deterministic mock automation or the external Node CLI handoff.');
      case 'runtime-session':
        return withAutomationRuntimeSession((session) => executor.executeParsedCommandInSession(session, detail, 'dom-event'));
      case 'bridge-handler':
        // Keep synchronous handlers synchronous: read-only commands dispatch
        // their result event in the same task, and an unconditional await would
        // defer that. The caller awaits only a Promise return.
        return runAutomationBridgeHandler(bridgeHandlers, command);
      case 'window-api-only':
        // Declared without a DOM-event name, so the gateway never serves it.
        throw new Error('Unsupported automation command.');
      default: {
        // Closed-enum guard: a new manifest dispatch route must add a case.
        const unhandled: never = descriptor;

        void unhandled;

        throw new Error('Unsupported automation command.');
      }
    }
  };

  return { api, dispatchDomCommand };
}

const DETACHED_BRIDGE_READINESS: AutomationBridgeReadinessReport = {
  canvasActions: 'pending',
  commandCatalog: 'unpopulated',
  state: 'detached',
  surfaceScope: null,
};

const DETACHED_BRIDGE_MESSAGE = `The ${APP_SHORT_NAME} automation bridge is not installed.`;

/**
 * The one object ever assigned to `window.gimpshopAutomation`.
 *
 * Installation is deliberately NOT part of the effect that builds the
 * implementation. If it were, every dependency change would delete the global,
 * tear down the manifest `<script>` and remove/re-add the ready attribute — a
 * readiness race for anything polling the attribute or holding the API object.
 * The facade has a stable identity for the lifetime of the mounted component;
 * the implementation behind it is swapped instead.
 *
 * Annotating the literal as `GimpshopAutomationApi` makes this table
 * exhaustively checked: a new API method that is not delegated here — or a
 * delegate for a method the interface does not declare — is a compile error.
 */
function createAutomationBridgeFacade(
  getInstance: () => AutomationBridgeInstance | null,
): GimpshopAutomationApi {
  const api = (): GimpshopAutomationApi => {
    const instance = getInstance();

    if (!instance) {
      throw new Error(DETACHED_BRIDGE_MESSAGE);
    }

    settleReleasedStroke();
    return instance.api;
  };

  return {
    version: AUTOMATION_LLM_TOOL_MANIFEST.version,
    get readiness() {
      return getInstance()?.api.readiness ?? DETACHED_BRIDGE_READINESS;
    },
    createAndRunRecipeJson: (payload) => api().createAndRunRecipeJson(payload),
    createAndRunRecipeJsonVariants: (payload) => api().createAndRunRecipeJsonVariants(payload),
    createBlankDocument: (payload) => api().createBlankDocument(payload),
    listProjectLooks: (request) => api().listProjectLooks(request),
    getProjectLookResults: (request) => api().getProjectLookResults(request),
    listProjectPhotoMeasurements: (request) => api().listProjectPhotoMeasurements(request),
    runProjectLook: (request) => api().runProjectLook(request),
    listProjectDocuments: (request) => api().listProjectDocuments(request),
    addPhotosToProject: (request) => api().addPhotosToProject(request),
    renameDocuments: (request) => api().renameDocuments(request),
    saveDocumentVersion: (request) => api().saveDocumentVersion(request),
    exportDocuments: (request) => api().exportDocuments(request),
    deleteProject: (request) => api().deleteProject(request),
    setProjectBrief: (request) => api().setProjectBrief(request),
    queryProjectDocuments: (request) => api().queryProjectDocuments(request),
    setDocumentRating: (request) => api().setDocumentRating(request),
    setDocumentFlag: (request) => api().setDocumentFlag(request),
    undoRenameDocuments: (request) => api().undoRenameDocuments(request),
    listVersions: (request) => api().listVersions(request),
    restoreVersion: (request) => api().restoreVersion(request),
    archiveProject: (request) => api().archiveProject(request),
    unarchiveProject: (request) => api().unarchiveProject(request),
    restoreProject: (request) => api().restoreProject(request),
    getProjectBrief: (request) => api().getProjectBrief(request),
    renameProject: (request) => api().renameProject(request),
    runProjectSelection: (request) => api().runProjectSelection(request),
    getProjectBatchStatus: (request) => api().getProjectBatchStatus(request),
    createProject: (name) => api().createProject(name),
    deleteCustomRecipe: (id) => api().deleteCustomRecipe(id),
    getManifest: () => api().getManifest(),
    listEditorCommands: (request) => api().listEditorCommands(request),
    listProjects: () => api().listProjects(),
    listRecentFiles: () => api().listRecentFiles(),
    openProjectDocument: (projectId, documentId) => api().openProjectDocument(projectId, documentId),
    updateProjectMetadata: (projectId, patch) => api().updateProjectMetadata(projectId, patch),
    getProjectAnalytics: (projectId) => api().getProjectAnalytics(projectId),
    getProjectPhotoMeasurements: (projectId) => api().getProjectPhotoMeasurements(projectId),
    previewEditorCommand: (request) => api().previewEditorCommand(request),
    correctPhotoTone: (policy) => api().correctPhotoTone(policy),
    runEditorCommand: (request) => api().runEditorCommand(request),
    getPrompt: () => api().getPrompt(),
    getStatus: () => api().getStatus(),
    getCreativeBriefExample: () => api().getCreativeBriefExample(),
    getTaskPackCommand: (id) => api().getTaskPackCommand(id),
    importRecipeJson: (json) => api().importRecipeJson(json),
    listRecipes: () => api().listRecipes(),
    listTaskPacks: () => api().listTaskPacks(),
    openImageDataUrl: (payload) => api().openImageDataUrl(payload),
    planCreativeBrief: (briefOrJson) => api().planCreativeBrief(briefOrJson),
    runOpenAiMockEdit: (payload) => api().runOpenAiMockEdit(payload),
    runOpenAiMockSmoke: () => api().runOpenAiMockSmoke(),
    runOpenAiMockSourceImageSmoke: () => api().runOpenAiMockSourceImageSmoke(),
    runRecipeById: (id, variables) => api().runRecipeById(id, variables),
    runRecipeJson: (json, variables) => api().runRecipeJson(json, variables),
    runLocalMethod: (request) => api().runLocalMethod(request),
    compileLayerProgram: (request) => api().compileLayerProgram(request),
    runLayerProgram: (request) => api().runLayerProgram(request),
    runAiTreatmentArtifact: (artifactJson) => api().runAiTreatmentArtifact(artifactJson),
    runRecipeJsonVariants: (json, jobs) => api().runRecipeJsonVariants(json, jobs),
    runProjectBatch: (payload) => api().runProjectBatch(payload),
    runRecipeVariantsById: (id, jobs) => api().runRecipeVariantsById(id, jobs),
    runTaskPackById: (id) => api().runTaskPackById(id),
    validateRecipe: (recipeOrJson) => api().validateRecipe(recipeOrJson),
  };
}

export function AutomationBridge() {
  const actions = useCanvasActions();
  const editorCommandRegistry = useEditorCommandRegistry();
  const runtime = useAutomationRuntime();
  const { submitProjectBatch, submitProjectMethod } = useAutomationJobCoordinator();
  const instanceRef = useRef<AutomationBridgeInstance | null>(null);
  const facadeRef = useRef<GimpshopAutomationApi | null>(null);

  if (!facadeRef.current) {
    facadeRef.current = createAutomationBridgeFacade(() => instanceRef.current);
  }

  // Rebuild the implementation whenever any captured value changes. The
  // dependency array is `AutomationBridgeDependencies` field-for-field, so
  // nothing can be captured-but-undeclared. Relying on a value re-running
  // because another hook's memo happens to list it is a latent stale closure,
  // not coverage.
  useEffect(() => {
    const instance = createAutomationBridgeInstance({
      actions,
      editorCommandRegistry,
      runtime,
      submitProjectBatch,
      submitProjectMethod,
    });

    instanceRef.current = instance;
    publishReadinessAttribute(instance.api.readiness.state);
  }, [actions, editorCommandRegistry, runtime, submitProjectBatch, submitProjectMethod]);

  // Install once. The global, the manifest element, the ready attribute, and
  // the DOM-event listener are created on mount and removed on unmount — never
  // churned by a dependency change. Both refs are stable, so this effect
  // genuinely has no dependencies.
  useEffect(() => {
    if (typeof window === 'undefined') {
      return undefined;
    }

    const facade = facadeRef.current;

    if (!facade) {
      return undefined;
    }

    // A prior build stored this legacy browser credential. Never read it; remove
    // only this known key while installing the browser automation boundary.
    try {
      window.sessionStorage.removeItem('gimpshop:openaiAutomationApiKey');
    } catch {
      // Storage may be unavailable in private browsing.
    }

    const handleCommand = (event: Event) => {
      if (!(event instanceof CustomEvent) || !isAutomationCommandDetail(event.detail)) {
        return;
      }

      const detail = event.detail;
      // Read the live instance per event rather than closing over one, so the
      // gateway can never serve a torn-down implementation.
      const instance = instanceRef.current;

      void (async () => {
        try {
          if (!instance) {
            throw new Error(DETACHED_BRIDGE_MESSAGE);
          }

          const dispatched = instance.dispatchDomCommand(detail);
          const result = dispatched instanceof Promise ? await dispatched : dispatched;

          window.dispatchEvent(new CustomEvent(AUTOMATION_RESULT_EVENT, {
            detail: { id: detail.id, ok: true, result },
          }));
        } catch (error) {
          window.dispatchEvent(new CustomEvent(AUTOMATION_RESULT_EVENT, {
            detail: { error: errorMessage(error, 'Automation command failed.'), id: detail.id, ok: false },
          }));
        }
      })();
    };

    window.gimpshopAutomation = facade;
    installManifestElement();
    window.addEventListener(AUTOMATION_COMMAND_EVENT, handleCommand);

    return () => {
      window.removeEventListener(AUTOMATION_COMMAND_EVENT, handleCommand);
      uninstallManifestElement();

      if (window.gimpshopAutomation === facade) {
        delete window.gimpshopAutomation;
      }

      // Anything still holding the facade now reports `detached` instead of
      // reaching an implementation whose React tree is gone.
      instanceRef.current = null;
    };
  }, []);

  return null;
}
