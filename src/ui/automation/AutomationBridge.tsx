import { useEffect, useMemo } from 'react';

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
} from '@/lib/automation/recipes';
import {
  parseAutomationCommand,
  type AutomationCreateAndRunRecipeJsonPayload,
  type AutomationCreateAndRunRecipeJsonVariantsPayload,
  type AutomationCreateBlankDocumentPayload,
  type AutomationOpenImageDataUrlPayload,
  type AutomationRunOpenAiEditPayload,
} from '@/lib/automation/commands';
import {
  OPENAI_AUTOMATION_API_KEY_SESSION_STORAGE_KEY,
  OPENAI_AUTOMATION_DEFAULT_MODEL,
  OPENAI_AUTOMATION_MODEL_STORAGE_KEY,
  type OpenAiAutomationRunResult,
} from '@/lib/automation/openaiHarness';
import {
  dispatchOpenAiAutomationBrowserRunEvent,
  runOpenAiAutomationBrowserEdit,
  runOpenAiAutomationBrowserMockEdit,
  runOpenAiAutomationBrowserMockSmoke,
} from '@/lib/automation/openaiBrowser';
import {
  openAiAutomationMockSourceImagePayload,
  openAiAutomationSmokeInstruction,
} from '@/lib/automation/openaiSmoke';
import { automationCreativeBriefExample, type AutomationCreativeBrief } from '@/lib/automation/briefs';
import {
  automationCreativeBriefAgentPlanFromUnknown,
  type AutomationCreativeBriefAgentPlan,
} from '@/lib/automation/creativeBriefPlan';
import { openAiAutomationReadiness, type OpenAiAutomationReadiness } from '@/lib/automation/openaiReadiness';
import { automationEditorStatus, type AutomationEditorStatus } from '@/lib/automation/status';
import {
  findAutomationEditorCommand,
  executePreparedEditorCommand,
  listAutomationEditorCommands,
  prepareEditorCommandExecution,
  type AutomationEditorCommand,
  type AutomationEditorCommandCatalog,
  type AutomationEditorCommandListRequest,
  type AutomationEditorCommandRequest,
  type AutomationEditorCommandRunRequest,
} from '@/lib/automation/editorCommands';
import {
  automationSourceImageFileFromDataUrl,
  automationSourceImageFileName,
  automationSourceImageMimeType,
} from '@/lib/automation/sourceImage';
import { errorMessage } from '@/lib/errors';
import {
  AUTOMATION_COMMAND_EVENT,
  AUTOMATION_MANIFEST_ELEMENT_ID,
  AUTOMATION_READY_ATTRIBUTE,
  AUTOMATION_REPORT_EVENT,
  AUTOMATION_RESULT_EVENT,
} from '@/lib/automation/bridge';
import { automationReportDetail, type AutomationReportSource } from '@/lib/automation/reports';
import { materializeProjectDocuments, runAutomationRecipe, runAutomationVariantQueue, type AutomationRunResult, type AutomationRuntime, type AutomationVariantRunResult } from '@/lib/automation/runtime';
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
  createBlankDocument: (payload: AutomationCreateBlankDocumentPayload) => AutomationEditorStatus;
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
  getOpenAiEditStatus: () => OpenAiAutomationReadiness;
  getPrompt: () => string;
  getStatus: () => AutomationEditorStatus;
  getCreativeBriefExample: () => AutomationCreativeBrief;
  getTaskPackCommand: (id: string) => { commandJson: string; ok: true; taskPack: AutomationDesignerLoopTaskPack };
  importRecipeJson: (json: string) => { errors: string[]; ok: false } | { ok: true; recipe: AutomationRecipe };
  listRecipes: () => AutomationRecipe[];
  listTaskPacks: () => AutomationDesignerLoopTaskPack[];
  openImageDataUrl: (payload: AutomationOpenImageDataUrlPayload) => Promise<AutomationEditorStatus>;
  planCreativeBrief: (briefOrJson: unknown) => AutomationCreativeBriefAgentPlan;
  runOpenAiEdit: (payload: AutomationRunOpenAiEditPayload) => Promise<OpenAiAutomationRunResult>;
  runOpenAiMockEdit: (payload: AutomationRunOpenAiEditPayload) => Promise<OpenAiAutomationRunResult>;
  runOpenAiLiveSmoke: () => Promise<OpenAiAutomationRunResult>;
  runOpenAiMockSmoke: () => Promise<OpenAiAutomationRunResult>;
  runOpenAiMockSourceImageSmoke: () => Promise<OpenAiAutomationRunResult>;
  runRecipeById: (id: string, variables?: AutomationRecipeVariables) => Promise<AutomationRunResult>;
  runRecipeJson: (json: string, variables?: AutomationRecipeVariables) => Promise<AutomationRunResult>;
  runRecipeJsonVariants: (json: string, jobs: AutomationVariantJob[]) => Promise<AutomationVariantRunResult>;
  runRecipeVariantsById: (id: string, jobs: AutomationVariantJob[]) => Promise<AutomationVariantRunResult>;
  runTaskPackById: (id: string) => Promise<AutomationRunResult | AutomationVariantRunResult>;
  validateRecipe: (recipeOrJson: AutomationRecipe | string) => AutomationValidationResult;
}

interface AutomationCommandDetail {
  command: string;
  id: string;
  payload?: unknown;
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

  await actions.openImageFile(file, payload.mode ?? 'open', { confirmDiscard: false });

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

function browserStorageValue(storage: () => Storage, key: string): string {
  try {
    return storage().getItem(key)?.trim() ?? '';
  } catch {
    return '';
  }
}

function currentOpenAiEditStatus(actions: ReturnType<typeof useCanvasActions>): OpenAiAutomationReadiness {
  return openAiAutomationReadiness({
    apiKeyPresent: browserStorageValue(() => window.sessionStorage, OPENAI_AUTOMATION_API_KEY_SESSION_STORAGE_KEY).length > 0,
    hasCanvasActions: Boolean(actions),
    model: browserStorageValue(() => window.localStorage, OPENAI_AUTOMATION_MODEL_STORAGE_KEY) || OPENAI_AUTOMATION_DEFAULT_MODEL,
    snapshotCompositeAvailable: Boolean(actions?.snapshotComposite),
    status: currentAutomationStatus(),
  });
}

function automationSourceImageName(payload: AutomationOpenImageDataUrlPayload): string {
  return automationSourceImageFileName(payload, automationSourceImageMimeType(payload.dataUrl));
}

function publishAutomationReport(kind: 'run', result: AutomationRunResult, source: AutomationReportSource): void;
function publishAutomationReport(kind: 'variants', result: AutomationVariantRunResult, source: AutomationReportSource): void;
function publishAutomationReport(kind: 'run' | 'variants', result: AutomationRunResult | AutomationVariantRunResult, source: AutomationReportSource): void {
  window.dispatchEvent(new CustomEvent(AUTOMATION_REPORT_EVENT, {
    detail: automationReportDetail(kind, result, source),
  }));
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
  const applyLookPreset = useEditorStore((state) => state.applyPreset);
  const applyLayerStylePreset = useEditorStore((state) => state.applyLayerStylePreset);
  const applyTextStylePreset = useEditorStore((state) => state.applyTextStylePreset);
  const addTextLayer = useEditorStore((state) => state.addTextLayer);
  const setForegroundColor = useEditorStore((state) => state.setForegroundColor);
  const setBackgroundColor = useEditorStore((state) => state.setBackgroundColor);

  const runtime = useMemo<AutomationRuntime>(() => ({
    actions,
    editor: {
      addTextLayer,
      applyLayerStylePreset,
      applyLookPreset,
      applyTextStylePreset,
      getDocumentName: () => useEditorStore.getState().document?.name ?? null,
      hasDocument: () => useEditorStore.getState().document !== null,
      setBackgroundColor,
      setForegroundColor,
    },
  }), [
    actions,
    addTextLayer,
    applyLayerStylePreset,
    applyLookPreset,
    applyTextStylePreset,
    setBackgroundColor,
    setForegroundColor,
  ]);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return undefined;
    }

    const api: GimpshopAutomationApi = {
      version: AUTOMATION_LLM_TOOL_MANIFEST.version,
      createAndRunRecipeJson: async (payload) => {
        const parsed = parseAutomationRecipeJson(payload.json);

        if (!parsed.recipe) {
          throw new Error(parsed.errors.join('\n'));
        }

        createAutomationDocument(payload.document);

        const result = await runAutomationRecipe(parsed.recipe, runtime, payload.variables ?? {});

        publishAutomationReport('run', result, 'browser-api');

        return result;
      },
      createAndRunRecipeJsonVariants: async (payload) => {
        const parsed = parseAutomationRecipeJson(payload.json);

        if (!parsed.recipe) {
          throw new Error(parsed.errors.join('\n'));
        }

        createAutomationDocument(payload.document);

        const result = await runAutomationVariantQueue(parsed.recipe, payload.jobs, runtime);

        publishAutomationReport('variants', result, 'browser-api');

        return result;
      },
      createBlankDocument: createAutomationDocument,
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
      openProjectDocument: async (projectId, documentId) => {
        if (!actions) {
          throw new Error('Canvas actions are not ready to open a project document.');
        }

        await ensureLibraryHydrated();

        const project = useLibraryStore.getState().projects.find((candidate) => candidate.id === projectId);

        if (!project) {
          throw new Error('Library project "' + projectId + '" was not found.');
        }

        const ref = project.documents.find((candidate) => candidate.id === documentId);

        if (!ref) {
          throw new Error('Document "' + documentId + '" was not found in project "' + project.name + '".');
        }

        if (ref.source.kind === 'placeholder') {
          throw new Error('Cannot open "' + ref.title + '": the document is not on this device. Download its cloud backup first.');
        }

        const materialization = await materializeProjectDocuments([ref]);

        if (materialization.files.length === 0) {
          throw new Error(materialization.errors[0]?.message ?? 'Could not open "' + ref.title + '".');
        }

        await actions.openFileList(materialization.files);

        return currentAutomationStatus();
      },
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
      runEditorCommand: async (request) => {
        const prepared = prepareEditorCommandExecution(editorCommandRegistry.getCommands(), request);

        if (!prepared.command || !prepared.descriptor) {
          throw new Error(prepared.errors.join('\n'));
        }

        const statusBefore = currentAutomationStatus();
        const execution = await executePreparedEditorCommand(prepared);

        return {
          command: prepared.descriptor,
          outcome: prepared.descriptor.requiresInput ? 'opened-ui' : execution.awaited ? 'completed' : 'invoked',
          receipt: execution.result,
          status: currentAutomationStatus(),
          statusBefore,
        };
      },
      getOpenAiEditStatus: () => currentOpenAiEditStatus(actions),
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
      openImageDataUrl: async (payload) => openAutomationImageDataUrl(actions, payload),
      planCreativeBrief: planCreativeBriefOrThrow,
      runOpenAiEdit: async (payload) => {
        const apiKey = browserStorageValue(() => window.sessionStorage, OPENAI_AUTOMATION_API_KEY_SESSION_STORAGE_KEY);

        if (apiKey.length === 0) {
          throw new Error('OpenAI API key is not set. Paste a key into the AI Edit panel for this browser session.');
        }

        let sourceImageName: string | null = null;

        if (payload.sourceImage) {
          sourceImageName = automationSourceImageName(payload.sourceImage);

          if (payload.document && payload.sourceImage.mode === 'place') {
            createAutomationDocument(payload.document);
          }

          await openAutomationImageDataUrl(actions, payload.sourceImage);
        } else if (payload.document) {
          createAutomationDocument(payload.document);
        }

        const model = (payload.model ?? browserStorageValue(() => window.localStorage, OPENAI_AUTOMATION_MODEL_STORAGE_KEY))
          || OPENAI_AUTOMATION_DEFAULT_MODEL;
        const run = await runOpenAiAutomationBrowserEdit({
          apiKey,
          getStatus: currentAutomationStatus,
          hasDocument: () => useEditorStore.getState().document !== null,
          includeImageContext: payload.includeImageContext,
          instruction: payload.instruction,
          maxRounds: payload.maxRounds,
          model,
          snapshotComposite: actions?.snapshotComposite,
          windowRef: window,
        });

        dispatchOpenAiAutomationBrowserRunEvent({
          ...run,
          instruction: payload.instruction,
          model: run.result.model,
          source: 'live',
          sourceImageName,
        }, window);

        return run.result;
      },
      runOpenAiMockEdit: async (payload) => {
        const instruction = payload.instruction.trim();

        if (instruction.length === 0) {
          throw new Error('OpenAI mock edit requires a non-empty instruction.');
        }

        let sourceImageName: string | null = null;

        if (payload.sourceImage) {
          sourceImageName = automationSourceImageName(payload.sourceImage);

          if (payload.document && payload.sourceImage.mode === 'place') {
            createAutomationDocument(payload.document);
          }

          await openAutomationImageDataUrl(actions, payload.sourceImage);
        } else if (payload.document) {
          createAutomationDocument(payload.document);
        }

        const model = (payload.model ?? browserStorageValue(() => window.localStorage, OPENAI_AUTOMATION_MODEL_STORAGE_KEY))
          || OPENAI_AUTOMATION_DEFAULT_MODEL;
        const run = await runOpenAiAutomationBrowserMockEdit({
          createDocument: () => createAutomationDocument({
            dpi: 72,
            height: 1080,
            name: 'OpenAI mock instructed edit',
            width: 1080,
          }),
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
      },
      runOpenAiLiveSmoke: async () => {
        const apiKey = browserStorageValue(() => window.sessionStorage, OPENAI_AUTOMATION_API_KEY_SESSION_STORAGE_KEY);

        if (apiKey.length === 0) {
          throw new Error('OpenAI API key is not set. Paste a key into the AI Edit panel for this browser session.');
        }

        if (useEditorStore.getState().document === null) {
          createAutomationDocument({
            dpi: 72,
            height: 128,
            name: 'OpenAI live smoke',
            width: 128,
          });
        }

        const instruction = openAiAutomationSmokeInstruction('denoise');
        const model = browserStorageValue(() => window.localStorage, OPENAI_AUTOMATION_MODEL_STORAGE_KEY)
          || OPENAI_AUTOMATION_DEFAULT_MODEL;
        const run = await runOpenAiAutomationBrowserEdit({
          apiKey,
          getStatus: currentAutomationStatus,
          hasDocument: () => useEditorStore.getState().document !== null,
          instruction,
          maxRounds: 4,
          model,
          snapshotComposite: actions?.snapshotComposite,
          windowRef: window,
        });

        dispatchOpenAiAutomationBrowserRunEvent({
          ...run,
          instruction,
          model: run.result.model,
          source: 'live-smoke',
        }, window);

        return run.result;
      },
      runOpenAiMockSmoke: async () => {
        const instruction = openAiAutomationSmokeInstruction('denoise');
        const run = await runOpenAiAutomationBrowserMockSmoke({
          createDocument: () => createAutomationDocument({
            dpi: 72,
            height: 128,
            name: 'OpenAI mock smoke',
            width: 128,
          }),
          getStatus: currentAutomationStatus,
          hasDocument: () => useEditorStore.getState().document !== null,
          instruction,
          model: browserStorageValue(() => window.localStorage, OPENAI_AUTOMATION_MODEL_STORAGE_KEY)
            || OPENAI_AUTOMATION_DEFAULT_MODEL,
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
      },
      runOpenAiMockSourceImageSmoke: async () => {
        const instruction = openAiAutomationSmokeInstruction('denoise');
        const sourceImage = openAiAutomationMockSourceImagePayload();
        const sourceImageName = automationSourceImageName(sourceImage);

        await openAutomationImageDataUrl(actions, sourceImage);

        const run = await runOpenAiAutomationBrowserMockSmoke({
          getStatus: currentAutomationStatus,
          hasDocument: () => useEditorStore.getState().document !== null,
          instruction,
          model: browserStorageValue(() => window.localStorage, OPENAI_AUTOMATION_MODEL_STORAGE_KEY)
            || OPENAI_AUTOMATION_DEFAULT_MODEL,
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
      },
      runRecipeById: async (id, variables = {}) => {
        const recipe = allRecipes().find((candidate) => candidate.id === id);

        if (!recipe) {
          throw new Error('Automation recipe "' + id + '" was not found.');
        }

        const result = await runAutomationRecipe(recipe, runtime, variables);

        publishAutomationReport('run', result, 'browser-api');

        return result;
      },
      runRecipeJson: async (json, variables = {}) => {
        const parsed = parseAutomationRecipeJson(json);

        if (!parsed.recipe) {
          throw new Error(parsed.errors.join('\n'));
        }

        const result = await runAutomationRecipe(parsed.recipe, runtime, variables);

        publishAutomationReport('run', result, 'browser-api');

        return result;
      },
      runRecipeJsonVariants: async (json, jobs) => {
        const parsed = parseAutomationRecipeJson(json);

        if (!parsed.recipe) {
          throw new Error(parsed.errors.join('\n'));
        }

        const result = await runAutomationVariantQueue(parsed.recipe, jobs, runtime);

        publishAutomationReport('variants', result, 'browser-api');

        return result;
      },
      runRecipeVariantsById: async (id, jobs) => {
        const recipe = allRecipes().find((candidate) => candidate.id === id);

        if (!recipe) {
          throw new Error('Automation recipe "' + id + '" was not found.');
        }

        const result = await runAutomationVariantQueue(recipe, jobs, runtime);

        publishAutomationReport('variants', result, 'browser-api');

        return result;
      },
      runTaskPackById: async (id) => {
        const taskPack = findTaskPack(id);

        if (taskPack.command.command === 'create-and-run-recipe-json') {
          createAutomationDocument(taskPack.command.payload.document);

          const result = await runAutomationRecipe(
            taskPack.command.payload.json,
            runtime,
            taskPack.command.payload.variables ?? {},
          );

          publishAutomationReport('run', result, 'browser-api');

          return result;
        }

        createAutomationDocument(taskPack.command.payload.document);

        const result = await runAutomationVariantQueue(
          taskPack.command.payload.json,
          taskPack.command.payload.jobs,
          runtime,
        );

        publishAutomationReport('variants', result, 'browser-api');

        return result;
      },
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

          if (command.command === 'list-recipes') {
            result = api.listRecipes();
          } else if (command.command === 'list-task-packs') {
            result = api.listTaskPacks();
          } else if (command.command === 'open-image-data-url') {
            result = await api.openImageDataUrl(command.image);
          } else if (command.command === 'get-manifest') {
            result = api.getManifest();
          } else if (command.command === 'get-prompt') {
            result = api.getPrompt();
          } else if (command.command === 'get-status') {
            result = api.getStatus();
          } else if (command.command === 'list-editor-commands') {
            result = api.listEditorCommands(command.request);
          } else if (command.command === 'preview-editor-command') {
            result = api.previewEditorCommand(command.request);
          } else if (command.command === 'run-editor-command') {
            result = await api.runEditorCommand(command.request);
          } else if (command.command === 'get-openai-edit-status') {
            result = api.getOpenAiEditStatus();
          } else if (command.command === 'get-creative-brief-example') {
            result = api.getCreativeBriefExample();
          } else if (command.command === 'plan-creative-brief') {
            result = api.planCreativeBrief(command.brief);
          } else if (command.command === 'run-openai-mock-edit') {
            result = await api.runOpenAiMockEdit(command);
          } else if (command.command === 'run-openai-edit') {
            result = await api.runOpenAiEdit(command);
          } else if (command.command === 'get-task-pack-command') {
            result = api.getTaskPackCommand(command.id);
          } else if (command.command === 'create-blank-document') {
            result = api.createBlankDocument(command.document);
          } else if (command.command === 'create-and-run-recipe-json') {
            result = await api.createAndRunRecipeJson(command);
          } else if (command.command === 'create-and-run-recipe-json-variants') {
            result = await api.createAndRunRecipeJsonVariants(command);
          } else if (command.command === 'validate-recipe') {
            result = api.validateRecipe(command.json);
          } else if (command.command === 'import-recipe-json') {
            result = api.importRecipeJson(command.json);
          } else if (command.command === 'delete-custom-recipe') {
            result = api.deleteCustomRecipe(command.id);
          } else if (command.command === 'run-recipe-by-id') {
            result = await api.runRecipeById(command.id, command.variables);
          } else if (command.command === 'run-recipe-json') {
            result = await api.runRecipeJson(command.json, command.variables);
          } else if (command.command === 'run-recipe-variants-by-id') {
            result = await api.runRecipeVariantsById(command.id, command.jobs);
          } else if (command.command === 'run-task-pack-by-id') {
            result = await api.runTaskPackById(command.id);
          } else {
            result = await api.runRecipeJsonVariants(command.json, command.jobs);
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
