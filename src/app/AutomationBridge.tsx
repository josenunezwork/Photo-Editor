import { useEffect } from 'react';

import {
  AUTOMATION_LLM_TOOL_MANIFEST,
  AUTOMATION_DESIGNER_LOOP_TASK_PACKS,
  BUILT_IN_AUTOMATION_RECIPES,
  automationDesignerLoopTaskPackCommandJson,
  automationLlmPrompt,
  automationRecipeWithUniqueId,
  loadCustomAutomationRecipes,
  parseAutomationRecipeJson,
  persistCustomAutomationRecipes,
  validateAutomationRecipe,
  type AutomationRecipe,
  type AutomationRecipeVariables,
  type AutomationDesignerLoopTaskPack,
  type AutomationVariantJob,
  type AutomationValidationResult,
} from '@/lib/automation/recipe/recipes';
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
import { OPENAI_AUTOMATION_DEFAULT_MODEL, type OpenAiAutomationRunResult } from '@/lib/automation/provider/responsesProtocol';
import {
  dispatchOpenAiAutomationBrowserRunEvent,
  runOpenAiAutomationBrowserMockEdit,
  runOpenAiAutomationBrowserMockSmoke,
} from '@/lib/automation/provider/openaiBrowser';
import {
  openAiAutomationMockSourceImagePayload,
  openAiAutomationSmokeInstruction,
} from '@/lib/automation/provider/openaiSmoke';
import { automationCreativeBriefExample, type AutomationCreativeBrief } from '@/lib/automation/recipe/briefs';
import {
  automationCreativeBriefAgentPlanFromUnknown,
  type AutomationCreativeBriefAgentPlan,
} from '@/lib/automation/recipe/creativeBriefPlan';
import { automationEditorStatus, type AutomationEditorStatus } from '@/lib/automation/recipe/status';
import { automationExecutionGate } from '@/lib/automation/recipe/executionGate';
import {
  findAutomationEditorCommand,
  listAutomationEditorCommands,
  type AutomationEditorCommand,
  type AutomationEditorCommandCatalog,
  type AutomationEditorCommandListRequest,
  type AutomationEditorCommandRequest,
  type AutomationEditorCommandRunRequest,
} from '@/lib/automation/recipe/editorCommands';
import {
  automationSourceImageFileFromDataUrl,
  automationSourceImageFileName,
  automationSourceImageMimeType,
} from '@/lib/automation/recipe/sourceImage';
import { errorMessage } from '@/lib/errors';
import {
  AUTOMATION_COMMAND_EVENT,
  AUTOMATION_MANIFEST_ELEMENT_ID,
  AUTOMATION_READY_ATTRIBUTE,
  AUTOMATION_REPORT_EVENT,
  AUTOMATION_RESULT_EVENT,
} from '@/lib/automation/recipe/bridge';
import { automationReportDetail, type AiTreatmentPlanReplayProvenance, type AutomationReportSource } from '@/lib/automation/recipe/reports';
import { materializeProjectDocuments, type AutomationBatchRunResult, type AutomationRunResult, type AutomationVariantRunResult, type AutomationRuntimeSession, withAutomationRuntimeSession } from '@/lib/automation/recipe/runtime';
import { loadRecentFiles, type RecentFileKind } from '@/lib/recent';
import { projectRollup } from '@/lib/library/projectStats';
import { snapshotBytesForRefs } from '@/lib/library/projectDocuments';
import { useLibraryStore } from '@/state/libraryStore';
import {
  AUTOMATION_PROJECT_COLOR_TAGS,
  isProjectColorTag,
  toLibraryProjectSummary,
  type AutomationLibraryDocumentSummary,
  type AutomationLibraryProjectSummary,
} from '@/ui/automation/librarySummaries';
import { createBlankDocument } from '@/model/Document';
import { initializeBlankDocumentResources, useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { useEditorCommandRegistry } from '@/ui/automation/EditorCommandRegistry';
import { useAutomationRuntime } from '@/app/useAutomationRuntime';
import { useAutomationJobCoordinator } from '@/app/AutomationJobCoordinatorProvider';
import { projectAutomationSubmission, validateProjectAutomationPlan, type ProjectAutomationJobReceipt } from '@/ui/automation/projectAutomationModel';
import { AutomationMutationExecutor } from '@/ui/automation/automationMutationExecutor';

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

export interface GimpshopAutomationApi {
  version: string;
  createAndRunRecipeJson: (payload: AutomationCreateAndRunRecipeJsonPayload) => Promise<AutomationRunResult>;
  createAndRunRecipeJsonVariants: (payload: AutomationCreateAndRunRecipeJsonVariantsPayload) => Promise<AutomationVariantRunResult>;
  createBlankDocument: (payload: AutomationCreateBlankDocumentPayload) => Promise<AutomationEditorStatus>;
  /** Create + persist a new empty Library project; returns its serializable summary. */
  createProject: (name: string) => Promise<AutomationLibraryProjectSummary>;
  deleteCustomRecipe: (id: string) => { deleted: boolean; ok: boolean };
  getManifest: () => typeof AUTOMATION_LLM_TOOL_MANIFEST;
  listEditorCommands: (request?: AutomationEditorCommandListRequest) => AutomationEditorCommandCatalog;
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
  runEditorCommand: (request: AutomationEditorCommandRunRequest) => Promise<{
    command: AutomationEditorCommand;
    outcome: 'completed' | 'invoked' | 'opened-ui';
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
  runOpenAiMockEdit: (payload: AutomationRunOpenAiEditPayload) => Promise<OpenAiAutomationRunResult>;
  runOpenAiMockSmoke: () => Promise<OpenAiAutomationRunResult>;
  runOpenAiMockSourceImageSmoke: () => Promise<OpenAiAutomationRunResult>;
  runRecipeById: (id: string, variables?: AutomationRecipeVariables) => Promise<AutomationRunResult>;
  runRecipeJson: (json: string, variables?: AutomationRecipeVariables) => Promise<AutomationRunResult>;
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
    savedProjectName: state.savedProjectName,
    showGuides: state.showGuides,
    snapToGuides: state.snapToGuides,
    viewport: state.viewport,
  });
}

function createAutomationDocument(payload: AutomationCreateBlankDocumentPayload): AutomationEditorStatus {
  const document = createBlankDocument(payload.width, payload.height, payload.name ?? 'Untitled', payload.dpi);
  const state = useEditorStore.getState();

  initializeBlankDocumentResources(document, state.resourceBridge);

  state.setDocument(document, {
    dirty: true,
    savedProjectName: null,
    startContext: 'blank-canvas',
  });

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

  await actions.openImageFile(file, payload.mode ?? 'open', {
    confirmDiscard: false,
    executionGateAlreadyOwned: true,
  });

  return currentAutomationStatus();
}

function planCreativeBriefOrThrow(briefOrJson: unknown): AutomationCreativeBriefAgentPlan {
  const parsed = automationCreativeBriefAgentPlanFromUnknown(briefOrJson);

  if (!parsed.result) {
    throw new Error(parsed.errors.join('\n'));
  }

  return parsed.result;
}

/** Hydrate the Library cache from IndexedDB once (idempotent) before reading it. */
async function ensureLibraryHydrated(): Promise<void> {
  if (!useLibraryStore.getState().hydrated) {
    await useLibraryStore.getState().hydrateLibrary();
  }
}

/** Reads the ephemeral sync busy label for a project (drives the summary syncState). */
function projectBusyLabel(projectId: string): string | undefined {
  return useLibraryStore.getState().syncBusy[projectId];
}

/** Maps a project to its serializable summary, threading its current busy label. */
function projectSummary(project: Parameters<typeof toLibraryProjectSummary>[0]): AutomationLibraryProjectSummary {
  return toLibraryProjectSummary(project, projectBusyLabel(project.id));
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
  document.getElementById(AUTOMATION_MANIFEST_ELEMENT_ID)?.remove();
}

export function AutomationBridge() {
  const actions = useCanvasActions();
  const editorCommandRegistry = useEditorCommandRegistry();
  const runtime = useAutomationRuntime();
  const { submitProjectBatch } = useAutomationJobCoordinator();

  useEffect(() => {
    if (typeof window === 'undefined') {
      return undefined;
    }

    // A prior build stored this legacy browser credential. Never read it; remove
    // only this known key while installing the browser automation boundary.
    try {
      window.sessionStorage.removeItem('gimpshop:openaiAutomationApiKey');
    } catch {
      // Storage may be unavailable in private browsing.
    }

    let executor: AutomationMutationExecutor;
    executor = new AutomationMutationExecutor({
      assertDocumentTransitionIdle: () => {
        useEditorStore.getState().assertDocumentTransitionIdle();
      },
      createBlankDocument: createAutomationDocument,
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
        const materialization = await materializeProjectDocuments([ref]);
        if (materialization.files.length === 0) throw new Error(materialization.errors[0]?.message ?? 'Could not open "' + ref.title + '".');
        await actions.openFileList(materialization.files, { executionGateAlreadyOwned: true });
        return currentAutomationStatus();
      },
      publishReport: publishExecutorReport,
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
    ): Promise<OpenAiAutomationRunResult> => withAutomationRuntimeSession(async (session) => {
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
      const run = await runOpenAiAutomationBrowserMockEdit({
        createDocument: () => void executor.createBlankDocumentInSession(session, {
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

      dispatchOpenAiAutomationBrowserRunEvent({
        ...run,
        instruction,
        model: run.result.model,
        source: 'mock',
        sourceImageName,
      }, window);

      return run.result;
    });

    const api: GimpshopAutomationApi = {
      version: AUTOMATION_LLM_TOOL_MANIFEST.version,
      createAndRunRecipeJson: async (payload) => {
        return executor.createAndRunRecipeJson(payload);
      },
      createAndRunRecipeJsonVariants: async (payload) => {
        return executor.createAndRunRecipeJsonVariants(payload);
      },
      createBlankDocument: (payload) => executor.createBlankDocument(payload),
      createProject: async (name) => {
        await ensureLibraryHydrated();

        const project = await useLibraryStore.getState().createProject(name);

        return projectSummary(project);
      },
      deleteCustomRecipe: (id) => {
        const customRecipes = loadCustomAutomationRecipes();
        const nextCustomRecipes = customRecipes.filter((recipe) => recipe.id !== id);

        if (nextCustomRecipes.length === customRecipes.length) {
          return { deleted: false, ok: true };
        }

        persistCustomAutomationRecipes(nextCustomRecipes);

        return { deleted: true, ok: true };
      },
      getManifest: () => AUTOMATION_LLM_TOOL_MANIFEST,
      listEditorCommands: (request = {}) => listAutomationEditorCommands(editorCommandRegistry.getCommands(), request),
      listProjects: async () => {
        await ensureLibraryHydrated();

        return useLibraryStore.getState().projects.map(projectSummary);
      },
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
      // updateProjectMetadata / getProjectAnalytics follow the NARROW library-method
      // pattern deliberately: like listProjects/createProject they are wired only here
      // (no bridge.ts AUTOMATION_* command nor recipes.ts prose registration). TODO
      // consolidate the library surface into a documented command group later.
      updateProjectMetadata: async (projectId, patch) => {
        await ensureLibraryHydrated();

        const store = useLibraryStore.getState();
        const project = store.projects.find((candidate) => candidate.id === projectId);

        if (!project) {
          throw new Error('Library project "' + projectId + '" was not found.');
        }

        if (patch.colorTag !== undefined) {
          if (patch.colorTag !== null && !isProjectColorTag(patch.colorTag)) {
            throw new Error(
              'Invalid project color tag "' + patch.colorTag + '". Expected null or one of: '
                + AUTOMATION_PROJECT_COLOR_TAGS.join(', ') + '.',
            );
          }

          await store.setProjectColor(projectId, patch.colorTag);
        }

        if (patch.notes !== undefined) {
          await store.setProjectNotes(projectId, patch.notes);
        }

        const updated = useLibraryStore.getState().projects.find((candidate) => candidate.id === projectId);

        if (!updated) {
          throw new Error('Library project "' + projectId + '" was not found after the metadata update.');
        }

        return projectSummary(updated);
      },
      getProjectAnalytics: async (projectId) => {
        await ensureLibraryHydrated();

        const project = useLibraryStore.getState().projects.find((candidate) => candidate.id === projectId);

        if (!project) {
          throw new Error('Library project "' + projectId + '" was not found.');
        }

        const rollup = projectRollup(project);
        const snapshotBytes = await snapshotBytesForRefs(project.documents);

        return {
          documentCount: rollup.documentCount,
          layerCount: rollup.layerCount,
          totalPixels: rollup.totalPixels,
          metadataBytes: rollup.metadataBytes,
          snapshotBytes,
          lastOpenedAt: rollup.lastOpenedAt,
          openCount: rollup.openCount,
        };
      },
      previewEditorCommand: (request) => {
        const found = findAutomationEditorCommand(editorCommandRegistry.getCommands(), request.id);

        if (!found) {
          throw new Error('Editor command "' + request.id + '" was not found. List commands before previewing.');
        }

        return { command: found.descriptor, status: currentAutomationStatus() };
      },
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

        persistCustomAutomationRecipes(nextCustomRecipes);

        return { ok: true, recipe: cloneRecipe(recipe) };
      },
      listRecipes: allRecipes,
      listTaskPacks: allTaskPacks,
      openImageDataUrl: (payload) => executor.openImageDataUrl(payload),
      planCreativeBrief: planCreativeBriefOrThrow,
      runOpenAiMockEdit: (payload) => runOpenAiMockEdit(payload, 'browser-api'),
      runOpenAiMockSmoke: async () => withAutomationRuntimeSession(async (session) => {
        const instruction = openAiAutomationSmokeInstruction('denoise');
        const run = await runOpenAiAutomationBrowserMockSmoke({
          createDocument: () => void executor.createBlankDocumentInSession(session, {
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

        dispatchOpenAiAutomationBrowserRunEvent({
          ...run,
          instruction,
          model: run.result.model,
          source: 'mock',
        }, window);

        return run.result;
      }),
      runOpenAiMockSourceImageSmoke: async () => withAutomationRuntimeSession(async (session) => {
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

        dispatchOpenAiAutomationBrowserRunEvent({
          ...run,
          instruction,
          model: run.result.model,
          source: 'mock',
          sourceImageName,
        }, window);

        return run.result;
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

    window.gimpshopAutomation = api;
    installManifestElement();

    // One handler per manifest entry whose dispatch route is `bridge-handler`.
    // The mapped type is keyed by the manifest, so a new bridge-handler command
    // does not compile until it has a handler here, and a handler for a command
    // the manifest does not declare does not compile either.
    const bridgeHandlers: AutomationBridgeCommandHandlers = {
      'delete-custom-recipe': (command) => api.deleteCustomRecipe(command.id),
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
      'run-project-batch': (command) => api.runProjectBatch(command),
      'validate-recipe': (command) => api.validateRecipe(command.json),
    };

    const handleCommand = (event: Event) => {
      if (!(event instanceof CustomEvent) || !isAutomationCommandDetail(event.detail)) {
        return;
      }

      const detail = event.detail;

      void (async () => {
        try {
          let result: unknown;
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
              result = await withAutomationRuntimeSession((session) => executor.executeParsedCommandInSession(session, detail, 'dom-event'));
              break;
            case 'bridge-handler': {
              // Keep synchronous handlers synchronous: read-only commands
              // dispatched their result event in the same task before the table
              // existed, and an unconditional await would defer that.
              const handled = runAutomationBridgeHandler(bridgeHandlers, command);

              result = handled instanceof Promise ? await handled : handled;
              break;
            }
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

    window.addEventListener(AUTOMATION_COMMAND_EVENT, handleCommand);

    return () => {
      window.removeEventListener(AUTOMATION_COMMAND_EVENT, handleCommand);
      uninstallManifestElement();

      if (window.gimpshopAutomation === api) {
        delete window.gimpshopAutomation;
      }
    };
  }, [editorCommandRegistry, runtime]);

  return null;
}
