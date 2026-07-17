import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';

import { Bot, CheckCircle2, CircleStop, Clipboard, Download, FileJson, Files, FileText, KeyRound, Play, Radio, Save, SendHorizontal, Trash2, Upload, WandSparkles } from 'lucide-react';

import {
  AUTOMATION_LLM_TOOL_MANIFEST,
  AUTOMATION_DESIGNER_LOOP_TASK_PACKS,
  BUILT_IN_AUTOMATION_RECIPES,
  CUSTOM_AUTOMATION_RECIPES_CHANGED_EVENT,
  automationRecipeDefaultVariables,
  automationAgentPlaybookMarkdown,
  automationDesignerLoopTaskPackCommandJson,
  automationLlmPrompt,
  automationRecipeParameterIds,
  automationRecipeJson,
  automationRecipeMarkdown,
  automationRecipeStats,
  automationRecipeStepLabel,
  automationRecipeWithUniqueId,
  loadCustomAutomationRecipes,
  parseAutomationRecipeJson,
  parseAutomationVariantQueueJson,
  parseAutomationVariablesJson,
  persistCustomAutomationRecipes,
  validateAutomationRecipe,
  type AutomationRecipe,
  type AutomationRecipeVariables,
  type AutomationDesignerLoopTaskPack,
} from '@/lib/automation/recipes';
import {
  automationCreativeBriefExample,
} from '@/lib/automation/briefs';
import { automationCommandExample, parseAutomationCommandJson, type AutomationCreateBlankDocumentPayload } from '@/lib/automation/commands';
import {
  OPENAI_AUTOMATION_API_KEY_SESSION_STORAGE_KEY,
  OPENAI_AUTOMATION_DEFAULT_MODEL,
  OPENAI_AUTOMATION_MODEL_STORAGE_KEY,
  openAiAutomationRunVerificationState,
  openAiAutomationRunSummaryText,
} from '@/lib/automation/openaiHarness';
import { openAiAutomationReadiness } from '@/lib/automation/openaiReadiness';
import {
  OPENAI_AUTOMATION_BROWSER_RUN_EVENT,
  isOpenAiAutomationBrowserRunEventDetail,
  runOpenAiAutomationBrowserEdit,
  runOpenAiAutomationBrowserMockEdit,
  runOpenAiAutomationBrowserMockSmoke,
  type OpenAiAutomationBrowserRunEventDetail,
} from '@/lib/automation/openaiBrowser';
import {
  openAiAutomationMockSourceImagePayload,
  openAiAutomationSmokeInstruction,
} from '@/lib/automation/openaiSmoke';
import {
  automationCreativeBriefAgentPlanFromUnknown,
  type AutomationCreativeBriefAgentPlan,
} from '@/lib/automation/creativeBriefPlan';
import { automationSourceImageFileFromDataUrl } from '@/lib/automation/sourceImage';
import { automationEditorStatus } from '@/lib/automation/status';
import { errorMessage } from '@/lib/errors';
import {
  findAutomationEditorCommand,
  executePreparedEditorCommand,
  listAutomationEditorCommands,
  prepareEditorCommandExecution,
} from '@/lib/automation/editorCommands';
import {
  AUTOMATION_BRIDGE_SELF_TEST_RECIPE,
  AUTOMATION_BROWSER_API_METHODS,
  AUTOMATION_EVENT_COMMANDS,
  AUTOMATION_REPORT_EVENT,
  automationBridgeHealth,
} from '@/lib/automation/bridge';
import {
  isAutomationReportEventDetail,
  openAiAutomationErrorLines,
  openAiAutomationPanelReportMarkdown,
  openAiAutomationVerificationText,
  type AutomationReportEventDetail,
  type OpenAiAutomationPanelReportMetadata,
  type OpenAiAutomationReportSource,
  type OpenAiAutomationVerificationState,
} from '@/lib/automation/reports';
import {
  automationBatchReportMarkdown,
  automationRunReportMarkdown,
  automationVariantReportMarkdown,
  runAutomationBatch,
  runAutomationProjectBatch,
  runAutomationRecipe,
  runAutomationVariantQueue,
  type AutomationRuntime,
} from '@/lib/automation/runtime';
import { clipboardErrorMessage, copyTextToClipboard } from '@/lib/clipboardText';
import { saveTextFile } from '@/lib/export/encode';
import { createBlankDocument } from '@/model/Document';
import { initializeBlankDocumentResources, useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { useEditorCommandRegistry } from '@/ui/automation/EditorCommandRegistry';
import { TooltipIconButton } from '@/ui/primitives';

interface AutomationReportView {
  exportCount: number;
  fileName: string;
  noteCount: number;
  sourceCount: number;
  text: string;
  title: string;
}

function reportFileName(recipeId: string, suffix: string): string {
  const base = recipeId.trim().replace(/[^a-z0-9._-]+/gi, '-').replace(/^-+|-+$/g, '') || 'automation';

  return base + '-' + suffix + '-report.md';
}

function parameterEditorText(recipe: AutomationRecipe): string {
  const variables: AutomationRecipeVariables = {};
  const defaults = automationRecipeDefaultVariables(recipe);

  recipe.parameters?.forEach((parameter) => {
    variables[parameter.id] = defaults[parameter.id] ?? '';
  });

  return JSON.stringify(variables, null, 2);
}

function variantQueueEditorText(recipe: AutomationRecipe): string {
  const variables = automationRecipeDefaultVariables(recipe);
  const first = { name: 'Variant 1', variables };
  const secondVariables = { ...variables };

  return JSON.stringify([first, { name: 'Variant 2', variables: secondVariables }], null, 2);
}

function reportViewFromDetail(detail: AutomationReportEventDetail): AutomationReportView {
  if (detail.kind === 'run') {
    return {
      exportCount: detail.result.exportFiles.length,
      fileName: reportFileName(detail.result.recipeId, 'agent-run'),
      noteCount: detail.result.notes.length,
      sourceCount: 1,
      text: automationRunReportMarkdown(detail.result),
      title: detail.result.recipeName + ' Agent Run',
    };
  }

  if (detail.kind === 'batch') {
    return {
      exportCount: detail.result.exportFiles.length,
      fileName: reportFileName(detail.result.recipeId, 'agent-batch'),
      noteCount: detail.result.notes.length,
      sourceCount: detail.result.processedFileCount,
      text: automationBatchReportMarkdown(detail.result),
      title: detail.result.recipeName + ' Agent Batch',
    };
  }

  return {
    exportCount: detail.result.exportFiles.length,
    fileName: reportFileName(detail.result.recipeId, 'agent-variants'),
    noteCount: detail.result.notes.length,
    sourceCount: detail.result.processedVariantCount,
    text: automationVariantReportMarkdown(detail.result),
    title: detail.result.recipeName + ' Agent Variants',
  };
}

function agentCommandResultText(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value, null, 2);
}

function automationCreativeBriefExampleText(): string {
  return JSON.stringify(automationCreativeBriefExample(), null, 2);
}

function defaultAiEditInstruction(): string {
  return 'Make the active image feel more polished for a social post, add an editable headline layer, and export a proof.';
}

function browserStorageValue(storageName: 'localStorage' | 'sessionStorage', key: string, fallback = ''): string {
  if (typeof window === 'undefined') {
    return fallback;
  }

  try {
    const storage = storageName === 'localStorage' ? window.localStorage : window.sessionStorage;

    return storage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

function writeBrowserStorageValue(storageName: 'localStorage' | 'sessionStorage', key: string, value: string): void {
  if (typeof window === 'undefined') {
    return;
  }

  try {
    const storage = storageName === 'localStorage' ? window.localStorage : window.sessionStorage;

    if (value.length === 0) {
      storage.removeItem(key);
      return;
    }

    storage.setItem(key, value);
  } catch {
    // Storage can be disabled in private windows; the in-memory React state still works.
  }
}

function safeAutomationFileStem(value: string): string {
  return value.trim().replace(/[^a-z0-9._-]+/gi, '-').replace(/^-+|-+$/g, '') || 'automation';
}

type AiVerificationBadgeState = OpenAiAutomationVerificationState;
type AiHarnessRunSource = OpenAiAutomationReportSource;

function aiVerificationBadgeClass(state: AiVerificationBadgeState): string {
  if (state === 'verified') {
    return 'text-accent';
  }

  if (state === 'failed') {
    return 'text-danger';
  }

  if (state === 'running') {
    return 'text-primary';
  }

  return 'text-secondary';
}

function creativeBriefPlanSummary(result: AutomationCreativeBriefAgentPlan): string {
  return result.summary.jobCount.toString()
    + ' jobs / '
    + result.summary.bundleCount.toString()
    + ' bundles'
    + (result.summary.warningCount > 0 ? ' / ' + result.summary.warningCount.toString() + ' warning' + (result.summary.warningCount === 1 ? '' : 's') : '');
}

function createAutomationDocument(payload: AutomationCreateBlankDocumentPayload) {
  const document = createBlankDocument(payload.width, payload.height, payload.name ?? 'Untitled', payload.dpi);
  const state = useEditorStore.getState();

  initializeBlankDocumentResources(document, state.resourceBridge);

  state.setDocument(document, {
    dirty: true,
    savedProjectName: null,
    startContext: 'blank-canvas',
  });
}

export function AutomationPanel() {
  const editorCommandRegistry = useEditorCommandRegistry();
  const actions = useCanvasActions();
  const document = useEditorStore((state) => state.document);
  const applyPreset = useEditorStore((state) => state.applyPreset);
  const applyLayerStylePreset = useEditorStore((state) => state.applyLayerStylePreset);
  const applyTextStylePreset = useEditorStore((state) => state.applyTextStylePreset);
  const addTextLayer = useEditorStore((state) => state.addTextLayer);
  const setForegroundColor = useEditorStore((state) => state.setForegroundColor);
  const setBackgroundColor = useEditorStore((state) => state.setBackgroundColor);
  const [selectedRecipeId, setSelectedRecipeId] = useState(BUILT_IN_AUTOMATION_RECIPES[0]?.id ?? '');
  const [running, setRunning] = useState(false);
  const [runningAiEdit, setRunningAiEdit] = useState(false);
  const [runningAiMockEdit, setRunningAiMockEdit] = useState(false);
  const [runningAiLiveSmoke, setRunningAiLiveSmoke] = useState(false);
  const [runningAiSmoke, setRunningAiSmoke] = useState(false);
  const experienceMode = useEditorStore((state) => state.experienceMode);
  const libraryProjects = useLibraryStore((state) => state.projects);
  const libraryHydrated = useLibraryStore((state) => state.hydrated);
  const hydrateLibrary = useLibraryStore((state) => state.hydrateLibrary);
  const isPro = experienceMode === 'pro';
  const [batchFiles, setBatchFiles] = useState<File[]>([]);
  const [batchSource, setBatchSource] = useState<'picked' | 'project'>('picked');
  const [batchProjectId, setBatchProjectId] = useState('');
  const [customRecipes, setCustomRecipes] = useState<AutomationRecipe[]>(() => loadCustomAutomationRecipes());
  const [importText, setImportText] = useState('');
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [parameterText, setParameterText] = useState('{}');
  const [parameterErrors, setParameterErrors] = useState<string[]>([]);
  const [variantQueueText, setVariantQueueText] = useState('[]');
  const [variantQueueErrors, setVariantQueueErrors] = useState<string[]>([]);
  const [creativeBriefText, setCreativeBriefText] = useState(() => automationCreativeBriefExampleText());
  const [creativeBriefErrors, setCreativeBriefErrors] = useState<string[]>([]);
  const [creativeBriefResult, setCreativeBriefResult] = useState('');
  const [creativeBriefSummary, setCreativeBriefSummary] = useState('');
  const [agentCommandText, setAgentCommandText] = useState(() => automationCommandExample());
  const [agentCommandErrors, setAgentCommandErrors] = useState<string[]>([]);
  const [agentCommandResult, setAgentCommandResult] = useState('');
  const [aiInstructionText, setAiInstructionText] = useState(() => defaultAiEditInstruction());
  const [openAiApiKey, setOpenAiApiKey] = useState(() => browserStorageValue('sessionStorage', OPENAI_AUTOMATION_API_KEY_SESSION_STORAGE_KEY));
  const [openAiModel, setOpenAiModel] = useState(() => browserStorageValue('localStorage', OPENAI_AUTOMATION_MODEL_STORAGE_KEY, OPENAI_AUTOMATION_DEFAULT_MODEL));
  const [aiHarnessErrors, setAiHarnessErrors] = useState<string[]>([]);
  const [aiHarnessMetadata, setAiHarnessMetadata] = useState<OpenAiAutomationPanelReportMetadata | null>(null);
  const [aiHarnessResult, setAiHarnessResult] = useState('');
  const [aiHarnessRunSource, setAiHarnessRunSource] = useState<AiHarnessRunSource>('');
  const [aiHarnessRunInstruction, setAiHarnessRunInstruction] = useState('');
  const [aiSourceImageFile, setAiSourceImageFile] = useState<File | null>(null);
  const [aiRunSourceImageLabel, setAiRunSourceImageLabel] = useState('');
  const [aiSnapshotLabel, setAiSnapshotLabel] = useState('');
  const [aiLiveVerification, setAiLiveVerification] = useState<AiVerificationBadgeState>(() => (
    openAiApiKey.trim().length > 0 ? 'unverified' : 'key-needed'
  ));
  const [aiMockVerification, setAiMockVerification] = useState<AiVerificationBadgeState>('ready');
  const [bridgeSelfTestResult, setBridgeSelfTestResult] = useState('');
  const [latestReport, setLatestReport] = useState<AutomationReportView | null>(null);
  const aiAbortControllerRef = useRef<AbortController | null>(null);
  const aiSourceInputRef = useRef<HTMLInputElement | null>(null);
  const batchInputRef = useRef<HTMLInputElement | null>(null);
  const recipes = useMemo(() => [...BUILT_IN_AUTOMATION_RECIPES, ...customRecipes], [customRecipes]);
  const customRecipeIds = useMemo(() => new Set(customRecipes.map((recipe) => recipe.id)), [customRecipes]);
  const selectedRecipe = useMemo(
    () => recipes.find((recipe) => recipe.id === selectedRecipeId) ?? recipes[0],
    [recipes, selectedRecipeId],
  );
  const runtime = useMemo<AutomationRuntime>(() => ({
    actions,
    editor: {
      addTextLayer,
      applyLayerStylePreset,
      applyLookPreset: applyPreset,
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
    applyPreset,
    applyTextStylePreset,
    setBackgroundColor,
    setForegroundColor,
  ]);
  const stats = selectedRecipe ? automationRecipeStats(selectedRecipe) : null;
  const parameterIds = selectedRecipe ? automationRecipeParameterIds(selectedRecipe) : [];
  const hasDocument = Boolean(document);
  const selectedBatchProject = useMemo(
    () => libraryProjects.find((project) => project.id === batchProjectId) ?? null,
    [libraryProjects, batchProjectId],
  );
  const batchProjectDocumentCount = selectedBatchProject?.documents.length ?? 0;

  // Hydrate the durable Library cache the first time a Pro operator can reach the
  // "Project documents" batch source. Idempotent, so it is safe alongside any
  // boot-time hydration the Home lane performs.
  useEffect(() => {
    if (isPro && !libraryHydrated) {
      void hydrateLibrary();
    }
  }, [isPro, libraryHydrated, hydrateLibrary]);

  // Essentials never runs a project batch: fall back to picked files whenever the
  // Pro workspace preference is off.
  useEffect(() => {
    if (!isPro && batchSource === 'project') {
      setBatchSource('picked');
    }
  }, [isPro, batchSource]);

  // Keep the selected project valid as the Library changes (deletes, first load).
  useEffect(() => {
    if (batchProjectId && !libraryProjects.some((project) => project.id === batchProjectId)) {
      setBatchProjectId('');
    } else if (!batchProjectId && libraryProjects.length > 0) {
      setBatchProjectId(libraryProjects[0].id);
    }
  }, [libraryProjects, batchProjectId]);
  const hasOpenAiApiKey = openAiApiKey.trim().length > 0;
  const liveRunFailed = aiHarnessErrors.length > 0 && (aiHarnessRunSource === 'live' || aiHarnessRunSource === 'live-smoke');
  const liveVerificationState: AiVerificationBadgeState = liveRunFailed
    ? aiLiveVerification === 'key-needed' && !hasOpenAiApiKey ? 'key-needed' : 'failed'
    : !hasOpenAiApiKey && aiLiveVerification !== 'running'
      ? 'key-needed'
      : aiLiveVerification;
  const aiHarnessReportStatus = aiHarnessErrors.length > 0 ? 'failed' : aiHarnessResult.trim().length > 0 ? 'succeeded' : 'empty';
  const aiHarnessReportText = useMemo(() => (aiHarnessResult.trim().length === 0 && aiHarnessErrors.length === 0
    ? ''
    : openAiAutomationPanelReportMarkdown({
      errors: aiHarnessErrors,
      instruction: aiHarnessRunInstruction || aiInstructionText,
      liveVerification: liveVerificationState,
      metadata: aiHarnessMetadata,
      mockVerification: aiMockVerification,
      model: openAiModel.trim() || OPENAI_AUTOMATION_DEFAULT_MODEL,
      resultText: aiHarnessResult,
      snapshotLabel: aiSnapshotLabel,
      source: aiHarnessRunSource,
      sourceImageLabel: aiRunSourceImageLabel,
    })), [
    aiHarnessErrors,
    aiHarnessMetadata,
    aiHarnessResult,
    aiHarnessRunInstruction,
    aiHarnessRunSource,
    aiInstructionText,
    aiLiveVerification,
    aiMockVerification,
    aiRunSourceImageLabel,
    aiSnapshotLabel,
    liveVerificationState,
    openAiModel,
  ]);
  const bridgeHealth = useMemo(() => automationBridgeHealth({
    apiMethodCount: AUTOMATION_BROWSER_API_METHODS.length,
    builtInRecipeCount: BUILT_IN_AUTOMATION_RECIPES.length,
    customRecipeCount: customRecipes.length,
    eventCommandCount: AUTOMATION_EVENT_COMMANDS.length,
    hasCanvasActions: Boolean(actions),
    hasDocument,
  }), [actions, customRecipes.length, hasDocument]);

  const currentAutomationStatus = () => {
    const state = useEditorStore.getState();

    return automationEditorStatus({
      activeTool: state.activeTool,
      backgroundColor: state.backgroundColor,
      builtInRecipeCount: BUILT_IN_AUTOMATION_RECIPES.length,
      customRecipeCount: customRecipes.length,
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
  };

  const applyAiHarnessRunDetail = useCallback((detail: OpenAiAutomationBrowserRunEventDetail) => {
    const result = detail.result;
    const lastExecution = result.executions[result.executions.length - 1];
    const resultText = openAiAutomationRunSummaryText(result);

    setAiSnapshotLabel(detail.imageContext?.label ?? '');
    setAiRunSourceImageLabel(detail.sourceImageName?.trim() ?? '');
    setAiHarnessMetadata({
      commandCount: result.executions.length,
      imageContextSource: detail.imageContextSource,
      responseIds: result.responseIds,
      rounds: result.rounds,
      toolCallCount: result.toolCallCount,
      toolNames: result.executions.map((execution) => execution.toolCall.name),
    });
    setAiHarnessResult(resultText);
    setAiHarnessRunSource(detail.source);
    setAiHarnessRunInstruction(detail.instruction.trim());
    setAgentCommandErrors([]);
    setAgentCommandResult(resultText);

    const verification = openAiAutomationRunVerificationState(result);

    if (detail.source === 'mock') {
      setAiMockVerification(verification);
    } else {
      setAiLiveVerification(verification);
    }

    if (lastExecution) {
      setAgentCommandText(lastExecution.agentCommandJson);
    }
  }, []);

  const currentOpenAiApiKey = () => (
    openAiApiKey.trim() || browserStorageValue('sessionStorage', OPENAI_AUTOMATION_API_KEY_SESSION_STORAGE_KEY).trim()
  );

  const currentOpenAiEditStatus = () => openAiAutomationReadiness({
    apiKeyPresent: currentOpenAiApiKey().length > 0,
    hasCanvasActions: Boolean(actions),
    model: openAiModel.trim() || OPENAI_AUTOMATION_DEFAULT_MODEL,
    snapshotCompositeAvailable: Boolean(actions?.snapshotComposite),
    status: currentAutomationStatus(),
  });

  const openAiEditStatus = currentOpenAiEditStatus();

  const updateOpenAiApiKey = (value: string) => {
    const hasKey = value.trim().length > 0;

    setOpenAiApiKey(value);
    setAiLiveVerification((state) => {
      if (state === 'running') {
        return 'running';
      }

      return hasKey ? 'unverified' : 'key-needed';
    });
    writeBrowserStorageValue('sessionStorage', OPENAI_AUTOMATION_API_KEY_SESSION_STORAGE_KEY, value.trim());
  };

  const updateOpenAiModel = (value: string) => {
    setOpenAiModel(value);
    setAiLiveVerification((state) => (
      state === 'running' ? 'running' : currentOpenAiApiKey().length > 0 ? 'unverified' : 'key-needed'
    ));
    setAiMockVerification('ready');
    writeBrowserStorageValue('localStorage', OPENAI_AUTOMATION_MODEL_STORAGE_KEY, value.trim());
  };

  useEffect(() => {
    const refreshCustomRecipes = () => setCustomRecipes(loadCustomAutomationRecipes());

    if (typeof window !== 'undefined') {
      window.addEventListener(CUSTOM_AUTOMATION_RECIPES_CHANGED_EVENT, refreshCustomRecipes);
    }

    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener(CUSTOM_AUTOMATION_RECIPES_CHANGED_EVENT, refreshCustomRecipes);
      }
    };
  }, []);

  useEffect(() => {
    const handleAutomationReport = (event: Event) => {
      if (!(event instanceof CustomEvent) || !isAutomationReportEventDetail(event.detail)) {
        return;
      }

      setLatestReport(reportViewFromDetail(event.detail));
    };

    if (typeof window !== 'undefined') {
      window.addEventListener(AUTOMATION_REPORT_EVENT, handleAutomationReport);
    }

    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener(AUTOMATION_REPORT_EVENT, handleAutomationReport);
      }
    };
  }, []);

  useEffect(() => {
    const handleOpenAiAutomationRun = (event: Event) => {
      if (!(event instanceof CustomEvent) || !isOpenAiAutomationBrowserRunEventDetail(event.detail)) {
        return;
      }

      applyAiHarnessRunDetail(event.detail);
    };

    if (typeof window !== 'undefined') {
      window.addEventListener(OPENAI_AUTOMATION_BROWSER_RUN_EVENT, handleOpenAiAutomationRun);
    }

    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener(OPENAI_AUTOMATION_BROWSER_RUN_EVENT, handleOpenAiAutomationRun);
      }
    };
  }, [applyAiHarnessRunDetail]);

  useEffect(() => {
    if (!selectedRecipe) {
      setParameterText('{}');
      setParameterErrors([]);
      return;
    }

    setParameterText(parameterEditorText(selectedRecipe));
    setVariantQueueText(parameterIds.length > 0 ? variantQueueEditorText(selectedRecipe) : '[]');
    setParameterErrors([]);
    setVariantQueueErrors([]);
  }, [parameterIds.length, selectedRecipe]);

  const readVariables = (): AutomationRecipeVariables | null => {
    if (parameterIds.length === 0) {
      return {};
    }

    const parsed = parseAutomationVariablesJson(parameterText);

    if (parsed.errors.length > 0) {
      setParameterErrors(parsed.errors);
      actions?.showToast('Job parameters need valid JSON before running.', 'error');
      return null;
    }

    setParameterErrors([]);

    return parsed.variables;
  };

  const readVariantJobs = () => {
    const parsed = parseAutomationVariantQueueJson(variantQueueText);

    if (parsed.errors.length > 0) {
      setVariantQueueErrors(parsed.errors);
      actions?.showToast('Variant queue needs valid JSON before running.', 'error');
      return null;
    }

    if (parsed.jobs.length === 0) {
      setVariantQueueErrors(['Add at least one variant.']);
      actions?.showToast('Add at least one variant before running a queue.', 'error');
      return null;
    }

    setVariantQueueErrors([]);

    return parsed.jobs;
  };

  const runRecipe = async () => {
    if (!selectedRecipe || running) {
      return;
    }

    if (!hasDocument) {
      actions?.showToast('Open or create a document before running an automation recipe.', 'error');
      return;
    }

    setRunning(true);

    try {
      const variables = readVariables();

      if (variables === null) {
        return;
      }

      const result = await runAutomationRecipe(selectedRecipe, runtime, variables);

      setLatestReport({
        exportCount: result.exportFiles.length,
        fileName: reportFileName(selectedRecipe.id, 'run'),
        noteCount: result.notes.length,
        sourceCount: 1,
        text: automationRunReportMarkdown(result),
        title: selectedRecipe.name + ' Run',
      });
      actions?.showToast('Ran ' + selectedRecipe.name, 'success');
    } catch (error) {
      actions?.showToast(errorMessage(error, 'Automation recipe failed.'), 'error');
    } finally {
      setRunning(false);
    }
  };
  const runBatch = async () => {
    if (!selectedRecipe || running) {
      return;
    }

    if (!actions) {
      return;
    }

    if (batchFiles.length === 0) {
      actions.showToast('Choose batch source images before running a batch.', 'error');
      return;
    }

    setRunning(true);

    try {
      const variables = readVariables();

      if (variables === null) {
        return;
      }

      const result = await runAutomationBatch(selectedRecipe, batchFiles, runtime, variables);

      setLatestReport({
        exportCount: result.exportFiles.length,
        fileName: reportFileName(selectedRecipe.id, 'batch'),
        noteCount: result.notes.length,
        sourceCount: result.processedFileCount,
        text: automationBatchReportMarkdown(result),
        title: selectedRecipe.name + ' Batch',
      });
      actions.showToast('Ran ' + selectedRecipe.name + ' on ' + batchFiles.length.toString() + ' files', 'success');
    } catch (error) {
      actions.showToast(errorMessage(error, 'Batch automation failed.'), 'error');
    } finally {
      setRunning(false);
    }
  };

  const runProjectBatch = async () => {
    if (!selectedRecipe || running) {
      return;
    }

    if (!actions) {
      return;
    }

    if (!selectedBatchProject) {
      actions.showToast('Choose a project before running a project batch.', 'error');
      return;
    }

    if (selectedBatchProject.documents.length === 0) {
      actions.showToast('This project has no documents to batch.', 'error');
      return;
    }

    setRunning(true);

    try {
      const variables = readVariables();

      if (variables === null) {
        return;
      }

      const { result, materialization } = await runAutomationProjectBatch(
        selectedRecipe,
        selectedBatchProject.documents,
        runtime,
        variables,
      );

      setLatestReport({
        exportCount: result.exportFiles.length,
        fileName: reportFileName(selectedRecipe.id, 'project-batch'),
        noteCount: result.notes.length,
        sourceCount: result.processedFileCount,
        text: automationBatchReportMarkdown(result),
        title: selectedRecipe.name + ' Project Batch',
      });

      const skipped = materialization.errors.length;
      const ranMessage = 'Ran ' + selectedRecipe.name + ' on ' + result.processedFileCount.toString()
        + ' of ' + selectedBatchProject.documents.length.toString() + ' documents in ' + selectedBatchProject.name;

      if (skipped > 0) {
        actions.showToast(ranMessage + ' (' + skipped.toString() + ' skipped)', 'info');
      } else {
        actions.showToast(ranMessage, 'success');
      }
    } catch (error) {
      actions.showToast(errorMessage(error, 'Project batch automation failed.'), 'error');
    } finally {
      setRunning(false);
    }
  };

  const runVariants = async () => {
    if (!selectedRecipe || running) {
      return;
    }

    if (!hasDocument) {
      actions?.showToast('Open or create a document before running automation variants.', 'error');
      return;
    }

    setRunning(true);

    try {
      const jobs = readVariantJobs();

      if (jobs === null) {
        return;
      }

      const result = await runAutomationVariantQueue(selectedRecipe, jobs, runtime);

      setLatestReport({
        exportCount: result.exportFiles.length,
        fileName: reportFileName(selectedRecipe.id, 'variants'),
        noteCount: result.notes.length,
        sourceCount: result.processedVariantCount,
        text: automationVariantReportMarkdown(result),
        title: selectedRecipe.name + ' Variants',
      });
      actions?.showToast('Ran ' + result.processedVariantCount.toString() + ' variants for ' + selectedRecipe.name, 'success');
    } catch (error) {
      actions?.showToast(errorMessage(error, 'Variant automation failed.'), 'error');
    } finally {
      setRunning(false);
    }
  };

  const cancelAiEdit = () => {
    aiAbortControllerRef.current?.abort();
  };

  const selectAiSourceImageFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0] ?? null;

    event.currentTarget.value = '';
    setAiSourceImageFile(file);
    setAiHarnessErrors([]);
  };

  const runAiHarnessInstruction = async (request: {
    includeImageContext?: boolean;
    instruction: string;
    maxRounds?: number;
    model?: string;
    signal?: AbortSignal;
  }) => {
    const instruction = request.instruction.trim();
    const apiKey = currentOpenAiApiKey();
    const model = (request.model ?? openAiModel).trim() || OPENAI_AUTOMATION_DEFAULT_MODEL;
    const errors: string[] = [];

    if (instruction.length === 0) {
      errors.push('Enter an edit instruction.');
    }

    if (apiKey.length === 0) {
      errors.push('Paste an OpenAI API key for this browser session.');
    }

    if (errors.length > 0) {
      throw new Error(errors.join('\n'));
    }

    const run = await runOpenAiAutomationBrowserEdit({
      apiKey,
      getStatus: currentAutomationStatus,
      hasDocument: () => useEditorStore.getState().document !== null,
      includeImageContext: request.includeImageContext,
      instruction,
      maxRounds: request.maxRounds,
      model,
      signal: request.signal,
      snapshotComposite: actions?.snapshotComposite,
    });

    return run;
  };

  const runAiEdit = async () => {
    if (running) {
      return;
    }

    const abortController = new AbortController();
    const instruction = aiInstructionText;

    aiAbortControllerRef.current = abortController;
    setRunning(true);
    setRunningAiEdit(true);
    setAiLiveVerification('running');
    setAiHarnessErrors([]);
    setAiHarnessMetadata(null);
    setAiHarnessResult('');
    setAiHarnessRunSource('live');
    setAiHarnessRunInstruction(instruction.trim());
    setAiRunSourceImageLabel(aiSourceImageFile?.name ?? '');
    setAiSnapshotLabel('');

    try {
      const preflightErrors: string[] = [];

      if (instruction.trim().length === 0) {
        preflightErrors.push('Enter an edit instruction.');
      }

      if (currentOpenAiApiKey().length === 0) {
        preflightErrors.push('Paste an OpenAI API key for this browser session.');
      }

      if (aiSourceImageFile && !actions) {
        preflightErrors.push('Canvas actions are not ready for image import.');
      }

      if (preflightErrors.length > 0) {
        throw new Error(preflightErrors.join('\n'));
      }

      if (aiSourceImageFile && actions) {
        await actions.openImageFile(aiSourceImageFile, 'open', { confirmDiscard: false });
      }

      const run = await runAiHarnessInstruction({
        instruction,
        model: openAiModel,
        signal: abortController.signal,
      });
      const result = run.result;

      applyAiHarnessRunDetail({
        ...run,
        instruction,
        model: result.model,
        source: 'live',
        sourceImageName: aiSourceImageFile?.name ?? null,
      });
      actions?.showToast('AI Edit ran ' + result.toolCallCount.toString() + ' tool call' + (result.toolCallCount === 1 ? '' : 's'), 'success');
    } catch (error) {
      if (abortController.signal.aborted) {
        setAiHarnessErrors([]);
        setAiLiveVerification(currentOpenAiApiKey().length > 0 ? 'unverified' : 'key-needed');
        actions?.showToast('AI Edit cancelled.', 'info');
        return;
      }

      const errors = openAiAutomationErrorLines(error, 'AI Edit failed.');

      setAiHarnessErrors(errors);
      setAiLiveVerification(currentOpenAiApiKey().length > 0 ? 'failed' : 'key-needed');
      actions?.showToast(errors[0] ?? 'AI Edit failed.', 'error');
    } finally {
      if (aiAbortControllerRef.current === abortController) {
        aiAbortControllerRef.current = null;
      }

      setRunningAiEdit(false);
      setRunning(false);
    }
  };

  const runAiMockEdit = async () => {
    if (running) {
      return;
    }

    const instruction = aiInstructionText.trim();

    setRunning(true);
    setRunningAiMockEdit(true);
    setAiMockVerification('running');
    setAiHarnessErrors([]);
    setAiHarnessMetadata(null);
    setAiHarnessResult('');
    setAiHarnessRunSource('mock');
    setAiHarnessRunInstruction(instruction);
    setAiRunSourceImageLabel(aiSourceImageFile?.name ?? '');
    setAiSnapshotLabel('');

    try {
      if (instruction.length === 0) {
        throw new Error('Enter an edit instruction.');
      }

      if (aiSourceImageFile && !actions) {
        throw new Error('Canvas actions are not ready for image import.');
      }

      if (aiSourceImageFile && actions) {
        await actions.openImageFile(aiSourceImageFile, 'open', { confirmDiscard: false });
      }

      const model = openAiModel.trim() || OPENAI_AUTOMATION_DEFAULT_MODEL;
      const run = await runOpenAiAutomationBrowserMockEdit({
        createDocument: () => createAutomationDocument({
          dpi: 72,
          height: 1080,
          name: 'OpenAI mock instructed edit',
          width: 1080,
        }),
        getStatus: currentAutomationStatus,
        hasDocument: () => useEditorStore.getState().document !== null,
        instruction,
        model,
        snapshotComposite: actions?.snapshotComposite,
      });
      const result = run.result;

      applyAiHarnessRunDetail({
        ...run,
        instruction,
        model: result.model,
        source: 'mock',
        sourceImageName: aiSourceImageFile?.name ?? null,
      });
      actions?.showToast('Mock AI edit ran ' + result.toolCallCount.toString() + ' tool call' + (result.toolCallCount === 1 ? '' : 's'), 'success');
    } catch (error) {
      const errors = openAiAutomationErrorLines(error, 'Mock AI edit failed.');

      setAiHarnessErrors(errors);
      setAiMockVerification('failed');
      actions?.showToast(errors[0] ?? 'Mock AI edit failed.', 'error');
    } finally {
      setRunningAiMockEdit(false);
      setRunning(false);
    }
  };

  const runAiMockSmoke = async () => {
    if (running) {
      return;
    }

    const instruction = openAiAutomationSmokeInstruction('denoise');
    setRunning(true);
    setRunningAiSmoke(true);
    setAiMockVerification('running');
    setAiHarnessErrors([]);
    setAiHarnessMetadata(null);
    setAiHarnessResult('');
    setAiHarnessRunSource('mock');
    setAiHarnessRunInstruction(instruction);
    setAiRunSourceImageLabel('');
    setAiSnapshotLabel('');

    try {
      const model = openAiModel.trim() || OPENAI_AUTOMATION_DEFAULT_MODEL;
      const run = await runOpenAiAutomationBrowserMockSmoke({
        action: 'denoise',
        createDocument: () => createAutomationDocument({
          dpi: 72,
          height: 128,
          name: 'OpenAI mock smoke',
          width: 128,
        }),
        getStatus: currentAutomationStatus,
        hasDocument: () => useEditorStore.getState().document !== null,
        instruction,
        model,
        snapshotComposite: actions?.snapshotComposite,
      });
      const result = run.result;

      applyAiHarnessRunDetail({
        ...run,
        instruction,
        model: result.model,
        source: 'mock',
        sourceImageName: null,
      });
      actions?.showToast('Mock AI smoke ran ' + result.toolCallCount.toString() + ' tool call' + (result.toolCallCount === 1 ? '' : 's'), 'success');
    } catch (error) {
      const errors = openAiAutomationErrorLines(error, 'Mock AI smoke failed.');

      setAiHarnessErrors(errors);
      setAiMockVerification('failed');
      actions?.showToast(errors[0] ?? 'Mock AI smoke failed.', 'error');
    } finally {
      setRunningAiSmoke(false);
      setRunning(false);
    }
  };

  const runAiMockSourceImageSmoke = async () => {
    if (running) {
      return;
    }

    const instruction = openAiAutomationSmokeInstruction('denoise');
    const sourceImage = openAiAutomationMockSourceImagePayload();

    setRunning(true);
    setRunningAiSmoke(true);
    setAiMockVerification('running');
    setAiHarnessErrors([]);
    setAiHarnessMetadata(null);
    setAiHarnessResult('');
    setAiHarnessRunSource('mock');
    setAiHarnessRunInstruction(instruction);
    setAiRunSourceImageLabel('');
    setAiSnapshotLabel('');

    try {
      if (!actions) {
        throw new Error('Canvas actions are not ready for image import.');
      }

      const file = await automationSourceImageFileFromDataUrl(sourceImage);

      setAiSourceImageFile(file);
      setAiRunSourceImageLabel(file.name);
      await actions.openImageFile(file, 'open', { confirmDiscard: false });

      const model = openAiModel.trim() || OPENAI_AUTOMATION_DEFAULT_MODEL;
      const run = await runOpenAiAutomationBrowserMockSmoke({
        action: 'denoise',
        getStatus: currentAutomationStatus,
        hasDocument: () => useEditorStore.getState().document !== null,
        instruction,
        model,
        snapshotComposite: actions.snapshotComposite,
      });
      const result = run.result;

      applyAiHarnessRunDetail({
        ...run,
        instruction,
        model: result.model,
        source: 'mock',
        sourceImageName: file.name,
      });
      actions.showToast('Mock image AI smoke ran ' + result.toolCallCount.toString() + ' tool call' + (result.toolCallCount === 1 ? '' : 's'), 'success');
    } catch (error) {
      const errors = openAiAutomationErrorLines(error, 'Mock image AI smoke failed.');

      setAiHarnessErrors(errors);
      setAiMockVerification('failed');
      actions?.showToast(errors[0] ?? 'Mock image AI smoke failed.', 'error');
    } finally {
      setRunningAiSmoke(false);
      setRunning(false);
    }
  };

  const runAiLiveSmoke = async () => {
    if (running) {
      return;
    }

    const abortController = new AbortController();
    const instruction = openAiAutomationSmokeInstruction('denoise');

    aiAbortControllerRef.current = abortController;
    setRunning(true);
    setRunningAiLiveSmoke(true);
    setAiLiveVerification('running');
    setAiHarnessErrors([]);
    setAiHarnessMetadata(null);
    setAiHarnessResult('');
    setAiHarnessRunSource('live-smoke');
    setAiHarnessRunInstruction(instruction);
    setAiRunSourceImageLabel('');
    setAiSnapshotLabel('');

    try {
      const apiKey = currentOpenAiApiKey();

      if (apiKey.length === 0) {
        throw new Error('Paste an OpenAI API key for this browser session.');
      }

      if (useEditorStore.getState().document === null) {
        createAutomationDocument({
          dpi: 72,
          height: 128,
          name: 'OpenAI live smoke',
          width: 128,
        });
      }

      const model = openAiModel.trim() || OPENAI_AUTOMATION_DEFAULT_MODEL;
      const run = await runOpenAiAutomationBrowserEdit({
        apiKey,
        getStatus: currentAutomationStatus,
        hasDocument: () => useEditorStore.getState().document !== null,
        instruction,
        maxRounds: 4,
        model,
        signal: abortController.signal,
        snapshotComposite: actions?.snapshotComposite,
      });
      const result = run.result;

      applyAiHarnessRunDetail({
        ...run,
        instruction,
        model: result.model,
        source: 'live-smoke',
        sourceImageName: null,
      });
      actions?.showToast('Live OpenAI smoke ran ' + result.toolCallCount.toString() + ' tool call' + (result.toolCallCount === 1 ? '' : 's'), 'success');
    } catch (error) {
      if (abortController.signal.aborted) {
        setAiHarnessErrors([]);
        setAiLiveVerification(openAiApiKey.trim().length > 0 ? 'unverified' : 'key-needed');
        actions?.showToast('Live OpenAI smoke cancelled.', 'info');
        return;
      }

      const errors = openAiAutomationErrorLines(error, 'Live OpenAI smoke failed.');

      setAiHarnessErrors(errors);
      setAiLiveVerification(openAiApiKey.trim().length > 0 ? 'failed' : 'key-needed');
      actions?.showToast(errors[0] ?? 'Live OpenAI smoke failed.', 'error');
    } finally {
      if (aiAbortControllerRef.current === abortController) {
        aiAbortControllerRef.current = null;
      }

      setRunningAiLiveSmoke(false);
      setRunning(false);
    }
  };

  const copyAiHarnessReport = async () => {
    if (aiHarnessReportText.length === 0) {
      return;
    }

    try {
      await copyTextToClipboard(aiHarnessReportText);
      actions?.showToast('Copied AI Edit report.', 'success');
    } catch (error) {
      actions?.showToast(clipboardErrorMessage(error, 'Could not copy AI Edit report.'), 'error');
    }
  };

  const downloadAiHarnessReport = () => {
    if (aiHarnessReportText.length === 0) {
      return;
    }

    const source = aiHarnessRunSource || 'run';

    saveTextFile(
      'openai-ai-edit-' + safeAutomationFileStem(source) + '-report.md',
      aiHarnessReportText,
      'text/markdown;charset=utf-8',
    );
    actions?.showToast('Downloaded AI Edit report.', 'success');
  };

  const runAgentCommand = async () => {
    if (running) {
      return;
    }

    const parsed = parseAutomationCommandJson(agentCommandText);

    setAgentCommandResult('');

    if (!parsed.command) {
      setAgentCommandErrors(parsed.errors);
      actions?.showToast('Agent command JSON needs fixes before it can run.', 'error');
      return;
    }
    const command = parsed.command;

    setAgentCommandErrors([]);

    if (command.command === 'list-recipes') {
      setAgentCommandResult(agentCommandResultText(recipes));
      actions?.showToast('Listed automation recipes for Agent Command', 'success');
      return;
    }

    if (command.command === 'list-task-packs') {
      setAgentCommandResult(agentCommandResultText(AUTOMATION_DESIGNER_LOOP_TASK_PACKS));
      actions?.showToast('Listed designer loop task packs for Agent Command', 'success');
      return;
    }

    if (command.command === 'get-manifest') {
      setAgentCommandResult(agentCommandResultText(AUTOMATION_LLM_TOOL_MANIFEST));
      actions?.showToast('Loaded automation manifest for Agent Command', 'success');
      return;
    }

    if (command.command === 'get-prompt') {
      setAgentCommandResult(automationLlmPrompt());
      actions?.showToast('Loaded LLM prompt for Agent Command', 'success');
      return;
    }

    if (command.command === 'get-status') {
      setAgentCommandResult(agentCommandResultText(currentAutomationStatus()));
      actions?.showToast('Loaded editor status for Agent Command', 'success');
      return;
    }

    if (command.command === 'list-editor-commands') {
      setAgentCommandResult(agentCommandResultText(listAutomationEditorCommands(editorCommandRegistry.getCommands(), command.request)));
      actions?.showToast('Listed live editor commands for Agent Command', 'success');
      return;
    }

    if (command.command === 'preview-editor-command') {
      const found = findAutomationEditorCommand(editorCommandRegistry.getCommands(), command.request.id);

      if (!found) {
        setAgentCommandErrors(['Editor command "' + command.request.id + '" was not found. List commands before previewing.']);
        actions?.showToast('Editor command was not found.', 'error');
        return;
      }

      setAgentCommandResult(agentCommandResultText({ command: found.descriptor, status: currentAutomationStatus() }));
      actions?.showToast('Previewed editor command without running it', 'success');
      return;
    }

    if (command.command === 'run-editor-command') {
      const prepared = prepareEditorCommandExecution(editorCommandRegistry.getCommands(), command.request);

      if (!prepared.command || !prepared.descriptor) {
        setAgentCommandErrors(prepared.errors);
        actions?.showToast(prepared.errors[0] ?? 'Editor command cannot run.', 'error');
        return;
      }

      try {
        const statusBefore = currentAutomationStatus();
        const execution = await executePreparedEditorCommand(prepared);
        const outcome = prepared.descriptor.requiresInput ? 'opened-ui' : execution.awaited ? 'completed' : 'invoked';
        setAgentCommandResult(agentCommandResultText({
          command: prepared.descriptor,
          outcome,
          receipt: execution.result,
          status: currentAutomationStatus(),
          statusBefore,
        }));
        const outcomeLabel = outcome === 'completed' ? 'Completed' : outcome === 'opened-ui' ? 'Opened UI for' : 'Invoked';
        actions?.showToast(outcomeLabel + ' editor command: ' + prepared.descriptor.title, 'success');
      } catch (error) {
        const message = errorMessage(error, 'Editor command failed.');

        setAgentCommandErrors([message]);
        actions?.showToast(message, 'error');
      }
      return;
    }

    if (command.command === 'get-openai-edit-status') {
      setAgentCommandResult(agentCommandResultText(currentOpenAiEditStatus()));
      actions?.showToast('Loaded OpenAI AI Edit status for Agent Command', 'success');
      return;
    }

    if (command.command === 'get-creative-brief-example') {
      setAgentCommandResult(agentCommandResultText(automationCreativeBriefExample()));
      actions?.showToast('Loaded creative brief example for Agent Command', 'success');
      return;
    }

    if (command.command === 'plan-creative-brief') {
      const result = automationCreativeBriefAgentPlanFromUnknown(command.brief);

      if (!result.result) {
        setAgentCommandErrors(result.errors);
        actions?.showToast('Agent command creative brief needs fixes.', 'error');
        return;
      }

      setCreativeBriefText(JSON.stringify(result.result.brief, null, 2));
      setCreativeBriefErrors([]);
      setCreativeBriefResult(result.result.jobSheetJson);
      setCreativeBriefSummary(creativeBriefPlanSummary(result.result));
      setAgentCommandResult(agentCommandResultText(result.result));
      actions?.showToast('Planned creative brief from Agent Command', 'success');
      return;
    }

    if (command.command === 'get-task-pack-command') {
      const pack = AUTOMATION_DESIGNER_LOOP_TASK_PACKS.find((candidate) => candidate.id === command.id);

      if (!pack) {
        setAgentCommandErrors(['Automation task pack "' + command.id + '" was not found.']);
        actions?.showToast('Agent command task pack id was not found.', 'error');
        return;
      }

      setAgentCommandResult(agentCommandResultText({
        commandJson: automationDesignerLoopTaskPackCommandJson(pack),
        ok: true,
        taskPack: pack,
      }));
      actions?.showToast('Loaded task pack command for Agent Command', 'success');
      return;
    }

    if (command.command === 'create-blank-document') {
      createAutomationDocument(command.document);
      setAgentCommandResult(agentCommandResultText(currentAutomationStatus()));
      actions?.showToast('Created a blank document from Agent Command', 'success');
      return;
    }

    if (command.command === 'validate-recipe') {
      const validation = parseAutomationRecipeJson(command.json);

      if (!validation.recipe) {
        setAgentCommandErrors(validation.errors);
        actions?.showToast('Agent command recipe needs fixes.', 'error');
        return;
      }

      setAgentCommandResult(agentCommandResultText({ ok: true, recipe: validation.recipe }));
      actions?.showToast('Agent command recipe is valid.', 'success');
      return;
    }

    if (command.command === 'import-recipe-json') {
      const validation = parseAutomationRecipeJson(command.json);

      if (!validation.recipe) {
        setAgentCommandErrors(validation.errors);
        actions?.showToast('Agent command recipe needs fixes.', 'error');
        return;
      }

      const recipe = automationRecipeWithUniqueId(validation.recipe, recipes);
      const nextCustomRecipes = [...customRecipes, recipe];

      persistCustomAutomationRecipes(nextCustomRecipes);
      setCustomRecipes(nextCustomRecipes);
      setSelectedRecipeId(recipe.id);
      setAgentCommandResult(agentCommandResultText({ imported: recipe, ok: true }));
      actions?.showToast('Imported ' + recipe.name + ' from Agent Command', 'success');
      return;
    }

    if (command.command === 'delete-custom-recipe') {
      const nextCustomRecipes = customRecipes.filter((recipe) => recipe.id !== command.id);
      const deleted = nextCustomRecipes.length !== customRecipes.length;

      if (deleted) {
        persistCustomAutomationRecipes(nextCustomRecipes);
        setCustomRecipes(nextCustomRecipes);
        if (selectedRecipeId === command.id) {
          setSelectedRecipeId(BUILT_IN_AUTOMATION_RECIPES[0]?.id ?? nextCustomRecipes[0]?.id ?? '');
        }
      }

      setAgentCommandResult(agentCommandResultText({ deleted, id: command.id, ok: true }));
      actions?.showToast(deleted ? 'Deleted custom recipe from Agent Command' : 'No custom recipe matched Agent Command', deleted ? 'success' : 'error');
      return;
    }

    const commandCreatesDocument = command.command === 'create-and-run-recipe-json'
      || command.command === 'create-and-run-recipe-json-variants'
      || command.command === 'open-image-data-url'
      || command.command === 'run-task-pack-by-id'
      || command.command === 'run-openai-mock-edit'
      || command.command === 'run-openai-edit';

    if (!hasDocument && !commandCreatesDocument) {
      actions?.showToast('Open or create a document before running an agent command.', 'error');
      return;
    }

    setRunning(true);

    try {
      if (command.command === 'run-openai-mock-edit') {
        setRunningAiMockEdit(true);
        setAiMockVerification('running');
        setAiInstructionText(command.instruction);

        let commandSourceImageName = '';

        if (command.sourceImage) {
          if (!actions) {
            throw new Error('Canvas actions are not ready for image import.');
          }

          if (command.document && command.sourceImage.mode === 'place') {
            createAutomationDocument(command.document);
          }

          const file = await automationSourceImageFileFromDataUrl(command.sourceImage);

          commandSourceImageName = file.name;
          setAiSourceImageFile(file);
          await actions.openImageFile(file, command.sourceImage.mode ?? 'open', { confirmDiscard: false });
        } else if (command.document) {
          setAiSourceImageFile(null);
          createAutomationDocument(command.document);
        } else {
          setAiSourceImageFile(null);
        }

        if (command.model) {
          updateOpenAiModel(command.model);
        }

        setAiHarnessErrors([]);
        setAiHarnessMetadata(null);
        setAiHarnessResult('');
        setAiHarnessRunSource('mock');
        setAiHarnessRunInstruction(command.instruction.trim());
        setAiRunSourceImageLabel(commandSourceImageName);
        setAiSnapshotLabel('');

        try {
          const model = (command.model ?? openAiModel).trim() || OPENAI_AUTOMATION_DEFAULT_MODEL;
          const run = await runOpenAiAutomationBrowserMockEdit({
            createDocument: () => createAutomationDocument(command.document ?? {
              dpi: 72,
              height: 1080,
              name: 'OpenAI mock instructed edit',
              width: 1080,
            }),
            getStatus: currentAutomationStatus,
            hasDocument: () => useEditorStore.getState().document !== null,
            includeImageContext: command.includeImageContext,
            instruction: command.instruction,
            maxRounds: command.maxRounds,
            model,
            snapshotComposite: actions?.snapshotComposite,
          });
          const result = run.result;

          applyAiHarnessRunDetail({
            ...run,
            instruction: command.instruction,
            model: result.model,
            source: 'mock',
            sourceImageName: commandSourceImageName || null,
          });
          actions?.showToast('Ran mock OpenAI AI edit from Agent Command', 'success');
        } catch (error) {
          const nextErrors = openAiAutomationErrorLines(error, 'Mock AI Edit failed.');

          setAiHarnessErrors(nextErrors);
          setAgentCommandErrors(nextErrors);
          setAiMockVerification('failed');
          actions?.showToast(nextErrors[0] ?? 'Mock AI Edit failed.', 'error');
        } finally {
          setRunningAiMockEdit(false);
        }

        return;
      }

      if (command.command === 'run-openai-edit') {
        const abortController = new AbortController();

        aiAbortControllerRef.current = abortController;
        setRunningAiEdit(true);
        setAiLiveVerification('running');
        setAiInstructionText(command.instruction);

        let commandSourceImageName = '';

        if (command.sourceImage) {
          if (!actions) {
            throw new Error('Canvas actions are not ready for image import.');
          }

          if (command.document && command.sourceImage.mode === 'place') {
            createAutomationDocument(command.document);
          }

          const file = await automationSourceImageFileFromDataUrl(command.sourceImage);

          commandSourceImageName = file.name;
          setAiSourceImageFile(file);
          await actions.openImageFile(file, command.sourceImage.mode ?? 'open', { confirmDiscard: false });
        } else if (command.document) {
          setAiSourceImageFile(null);
          createAutomationDocument(command.document);
        } else {
          setAiSourceImageFile(null);
        }
        if (command.model) {
          updateOpenAiModel(command.model);
        }
        setAiHarnessErrors([]);
        setAiHarnessMetadata(null);
        setAiHarnessResult('');
        setAiHarnessRunSource('live');
        setAiHarnessRunInstruction(command.instruction.trim());
        setAiRunSourceImageLabel(commandSourceImageName);
        setAiSnapshotLabel('');

        try {
          const run = await runAiHarnessInstruction({
            includeImageContext: command.includeImageContext,
            instruction: command.instruction,
            maxRounds: command.maxRounds,
            model: command.model,
            signal: abortController.signal,
          });
          const result = run.result;

          applyAiHarnessRunDetail({
            ...run,
            instruction: command.instruction,
            model: result.model,
            source: 'live',
            sourceImageName: commandSourceImageName || null,
          });
          actions?.showToast('Ran OpenAI AI edit from Agent Command', 'success');
        } catch (error) {
          if (abortController.signal.aborted) {
            setAiHarnessErrors([]);
            setAgentCommandErrors([]);
            setAiLiveVerification(openAiApiKey.trim().length > 0 ? 'unverified' : 'key-needed');
            actions?.showToast('AI Edit cancelled.', 'info');
            return;
          }

          const nextErrors = openAiAutomationErrorLines(error, 'AI Edit failed.');

          setAiHarnessErrors(nextErrors);
          setAgentCommandErrors(nextErrors);
          setAiLiveVerification(openAiApiKey.trim().length > 0 ? 'failed' : 'key-needed');
          actions?.showToast(nextErrors[0] ?? 'AI Edit failed.', 'error');
        } finally {
          if (aiAbortControllerRef.current === abortController) {
            aiAbortControllerRef.current = null;
          }

          setRunningAiEdit(false);
        }

        return;
      }

      if (command.command === 'open-image-data-url') {
        if (!actions) {
          throw new Error('Canvas actions are not ready for image import.');
        }

        const file = await automationSourceImageFileFromDataUrl(command.image);

        await actions.openImageFile(file, command.image.mode ?? 'open', { confirmDiscard: false });
        setAgentCommandResult(agentCommandResultText(currentAutomationStatus()));
        actions.showToast('Opened image from Agent Command', 'success');
        return;
      }

      if (command.command === 'create-and-run-recipe-json' || command.command === 'create-and-run-recipe-json-variants') {
        const recipeParse = parseAutomationRecipeJson(command.json);

        if (!recipeParse.recipe) {
          setAgentCommandErrors(recipeParse.errors);
          actions?.showToast('Agent command recipe needs fixes.', 'error');
          return;
        }

        createAutomationDocument(command.document);

        if (command.command === 'create-and-run-recipe-json') {
          const result = await runAutomationRecipe(recipeParse.recipe, runtime, command.variables);

          setLatestReport({
            exportCount: result.exportFiles.length,
            fileName: reportFileName(result.recipeId, 'agent-command-run'),
            noteCount: result.notes.length,
            sourceCount: 1,
            text: automationRunReportMarkdown(result),
            title: result.recipeName + ' Agent Command',
          });
          setAgentCommandResult(agentCommandResultText(result));
          actions?.showToast('Created a document and ran agent command: ' + result.recipeName, 'success');
        } else {
          const result = await runAutomationVariantQueue(recipeParse.recipe, command.jobs, runtime);

          setLatestReport({
            exportCount: result.exportFiles.length,
            fileName: reportFileName(result.recipeId, 'agent-command-variants'),
            noteCount: result.notes.length,
            sourceCount: result.processedVariantCount,
            text: automationVariantReportMarkdown(result),
            title: result.recipeName + ' Agent Command Variants',
          });
          setAgentCommandResult(agentCommandResultText(result));
          actions?.showToast('Created a document and ran ' + result.processedVariantCount.toString() + ' agent command variants', 'success');
        }

        return;
      }

      if (command.command === 'run-task-pack-by-id') {
        const pack = AUTOMATION_DESIGNER_LOOP_TASK_PACKS.find((candidate) => candidate.id === command.id);

        if (!pack) {
          setAgentCommandErrors(['Automation task pack "' + command.id + '" was not found.']);
          actions?.showToast('Agent command task pack id was not found.', 'error');
          return;
        }

        await executeTaskPack(pack);
        return;
      }

      if (command.command === 'run-recipe-by-id') {
        const recipe = recipes.find((candidate) => candidate.id === command.id);

        if (!recipe) {
          setAgentCommandErrors(['Automation recipe "' + command.id + '" was not found.']);
          actions?.showToast('Agent command recipe id was not found.', 'error');
          return;
        }

        const result = await runAutomationRecipe(recipe, runtime, command.variables);

        setLatestReport({
          exportCount: result.exportFiles.length,
          fileName: reportFileName(result.recipeId, 'agent-command-run'),
          noteCount: result.notes.length,
          sourceCount: 1,
          text: automationRunReportMarkdown(result),
          title: result.recipeName + ' Agent Command',
        });
        setAgentCommandResult(agentCommandResultText(result));
        actions?.showToast('Ran agent command: ' + result.recipeName, 'success');
        return;
      }

      if (command.command === 'run-recipe-variants-by-id') {
        const recipe = recipes.find((candidate) => candidate.id === command.id);

        if (!recipe) {
          setAgentCommandErrors(['Automation recipe "' + command.id + '" was not found.']);
          actions?.showToast('Agent command recipe id was not found.', 'error');
          return;
        }

        const result = await runAutomationVariantQueue(recipe, command.jobs, runtime);

        setLatestReport({
          exportCount: result.exportFiles.length,
          fileName: reportFileName(result.recipeId, 'agent-command-variants'),
          noteCount: result.notes.length,
          sourceCount: result.processedVariantCount,
          text: automationVariantReportMarkdown(result),
          title: result.recipeName + ' Agent Command Variants',
        });
        setAgentCommandResult(agentCommandResultText(result));
        actions?.showToast('Ran ' + result.processedVariantCount.toString() + ' agent command variants', 'success');
        return;
      }

      const recipeParse = parseAutomationRecipeJson(command.json);

      if (!recipeParse.recipe) {
        setAgentCommandErrors(recipeParse.errors);
        actions?.showToast('Agent command recipe needs fixes.', 'error');
        return;
      }

      if (command.command === 'run-recipe-json') {
        const result = await runAutomationRecipe(recipeParse.recipe, runtime, command.variables);

        setLatestReport({
          exportCount: result.exportFiles.length,
          fileName: reportFileName(result.recipeId, 'agent-command-run'),
          noteCount: result.notes.length,
          sourceCount: 1,
          text: automationRunReportMarkdown(result),
          title: result.recipeName + ' Agent Command',
        });
        setAgentCommandResult(agentCommandResultText(result));
        actions?.showToast('Ran agent command: ' + result.recipeName, 'success');
      } else {
        const result = await runAutomationVariantQueue(recipeParse.recipe, command.jobs, runtime);

        setLatestReport({
          exportCount: result.exportFiles.length,
          fileName: reportFileName(result.recipeId, 'agent-command-variants'),
          noteCount: result.notes.length,
          sourceCount: result.processedVariantCount,
          text: automationVariantReportMarkdown(result),
          title: result.recipeName + ' Agent Command Variants',
        });
        setAgentCommandResult(agentCommandResultText(result));
        actions?.showToast('Ran ' + result.processedVariantCount.toString() + ' agent command variants', 'success');
      }
    } catch (error) {
      const message = errorMessage(error, 'Agent command failed.');

      setAgentCommandErrors([message]);
      actions?.showToast(message, 'error');
    } finally {
      setRunning(false);
    }
  };

  const copyRecipeJson = () => {
    if (!selectedRecipe) {
      return;
    }

    void copyTextToClipboard(automationRecipeJson(selectedRecipe))
      .then(() => actions?.showToast('Copied recipe JSON', 'success'))
      .catch((error: unknown) => actions?.showToast(clipboardErrorMessage(error, 'Could not copy recipe JSON.'), 'error'));
  };

  const copyLlmPrompt = () => {
    void copyTextToClipboard(automationLlmPrompt() + '\n\n' + JSON.stringify(AUTOMATION_LLM_TOOL_MANIFEST, null, 2))
      .then(() => actions?.showToast('Copied LLM automation prompt', 'success'))
      .catch((error: unknown) => actions?.showToast(clipboardErrorMessage(error, 'Could not copy LLM automation prompt.'), 'error'));
  };

  const copyAgentPlaybook = () => {
    void copyTextToClipboard(automationAgentPlaybookMarkdown())
      .then(() => actions?.showToast('Copied automation agent playbook', 'success'))
      .catch((error: unknown) => actions?.showToast(clipboardErrorMessage(error, 'Could not copy automation agent playbook.'), 'error'));
  };
  const loadTaskPackCommand = (pack: AutomationDesignerLoopTaskPack) => {
    setAgentCommandText(automationDesignerLoopTaskPackCommandJson(pack));
    setAgentCommandErrors([]);
    setAgentCommandResult('');
    actions?.showToast('Loaded ' + pack.title + ' agent command', 'success');
  };
  const copyTaskPackCommand = (pack: AutomationDesignerLoopTaskPack) => {
    void copyTextToClipboard(automationDesignerLoopTaskPackCommandJson(pack))
      .then(() => actions?.showToast('Copied ' + pack.title + ' agent command', 'success'))
      .catch((error: unknown) => actions?.showToast(clipboardErrorMessage(error, 'Could not copy task pack command.'), 'error'));
  };
  const executeTaskPack = async (pack: AutomationDesignerLoopTaskPack) => {
    createAutomationDocument(pack.command.payload.document);

    if (pack.command.command === 'create-and-run-recipe-json') {
      const result = await runAutomationRecipe(pack.command.payload.json, runtime, pack.command.payload.variables ?? {});

      setLatestReport({
        exportCount: result.exportFiles.length,
        fileName: reportFileName(result.recipeId, 'task-pack-run'),
        noteCount: result.notes.length,
        sourceCount: 1,
        text: automationRunReportMarkdown(result),
        title: result.recipeName + ' Task Pack',
      });
      setAgentCommandResult(agentCommandResultText(result));
      actions?.showToast('Ran task pack: ' + pack.title, 'success');

      return result;
    }

    const result = await runAutomationVariantQueue(pack.command.payload.json, pack.command.payload.jobs, runtime);

    setLatestReport({
      exportCount: result.exportFiles.length,
      fileName: reportFileName(result.recipeId, 'task-pack-variants'),
      noteCount: result.notes.length,
      sourceCount: result.processedVariantCount,
      text: automationVariantReportMarkdown(result),
      title: result.recipeName + ' Task Pack Variants',
    });
    setAgentCommandResult(agentCommandResultText(result));
    actions?.showToast('Ran task pack variants: ' + pack.title, 'success');

    return result;
  };
  const runTaskPack = async (pack: AutomationDesignerLoopTaskPack) => {
    if (running) {
      return;
    }

    setAgentCommandErrors([]);
    setRunning(true);

    try {
      await executeTaskPack(pack);
    } catch (error) {
      actions?.showToast(errorMessage(error, 'Task pack failed.'), 'error');
    } finally {
      setRunning(false);
    }
  };

  const buildCreativeBriefJobSheet = (toast = true): string | null => {
    let parsedJson: unknown;

    try {
      parsedJson = JSON.parse(creativeBriefText);
    } catch (error) {
      const message = errorMessage(error, 'Creative brief JSON could not be parsed.');

      setCreativeBriefErrors([message]);
      setCreativeBriefResult('');
      setCreativeBriefSummary('');
      actions?.showToast('Creative brief JSON needs fixes before planning.', 'error');
      return null;
    }

    const parsed = automationCreativeBriefAgentPlanFromUnknown(parsedJson);

    if (!parsed.result) {
      setCreativeBriefErrors(parsed.errors);
      setCreativeBriefResult('');
      setCreativeBriefSummary('');
      actions?.showToast('Creative brief needs fixes before planning.', 'error');
      return null;
    }

    const text = parsed.result.jobSheetJson;
    const summary = creativeBriefPlanSummary(parsed.result);

    setCreativeBriefErrors([]);
    setCreativeBriefResult(text);
    setCreativeBriefSummary(summary);

    if (toast) {
      actions?.showToast('Planned creative brief into ' + parsed.result.summary.jobCount.toString() + ' jobs', 'success');
    }

    return text;
  };

  const loadCreativeBriefExample = () => {
    setCreativeBriefText(automationCreativeBriefExampleText());
    setCreativeBriefErrors([]);
    setCreativeBriefResult('');
    setCreativeBriefSummary('');
    actions?.showToast('Loaded example creative brief', 'success');
  };

  const copyCreativeBriefJobSheet = () => {
    const text = creativeBriefResult || buildCreativeBriefJobSheet(false);

    if (!text) {
      return;
    }

    void copyTextToClipboard(text)
      .then(() => actions?.showToast('Copied planned job sheet', 'success'))
      .catch((error: unknown) => actions?.showToast(clipboardErrorMessage(error, 'Could not copy planned job sheet.'), 'error'));
  };

  const downloadCreativeBriefJobSheet = () => {
    const text = creativeBriefResult || buildCreativeBriefJobSheet(false);

    if (!text) {
      return;
    }

    try {
      const parsed = JSON.parse(text) as { title?: string };

      saveTextFile(safeAutomationFileStem(parsed.title ?? 'automation-job-sheet') + '.automation-job-sheet.json', text, 'application/json;charset=utf-8');
    } catch {
      saveTextFile('automation-job-sheet.json', text, 'application/json;charset=utf-8');
    }
    actions?.showToast('Downloaded planned job sheet', 'success');
  };

  const loadCreativeBriefFirstCommand = () => {
    let parsedJson: unknown;

    try {
      parsedJson = JSON.parse(creativeBriefText);
    } catch (error) {
      const message = errorMessage(error, 'Creative brief JSON could not be parsed.');

      setCreativeBriefErrors([message]);
      actions?.showToast('Creative brief JSON needs fixes before loading a command.', 'error');
      return;
    }

    const parsed = automationCreativeBriefAgentPlanFromUnknown(parsedJson);

    if (!parsed.result) {
      setCreativeBriefErrors(parsed.errors);
      actions?.showToast('Creative brief needs fixes before loading a command.', 'error');
      return;
    }

    if (!parsed.result.firstCommandJson) {
      setCreativeBriefErrors(['Creative brief did not produce an Agent Command.']);
      actions?.showToast('Creative brief did not produce an Agent Command.', 'error');
      return;
    }

    setCreativeBriefErrors([]);
    setCreativeBriefResult(parsed.result.jobSheetJson);
    setCreativeBriefSummary(creativeBriefPlanSummary(parsed.result));
    setAgentCommandText(parsed.result.firstCommandJson);
    setAgentCommandErrors([]);
    setAgentCommandResult('');
    actions?.showToast('Loaded first brief job into Agent Command', 'success');
  };

  const downloadRecipe = () => {
    if (!selectedRecipe) {
      return;
    }

    saveTextFile(selectedRecipe.id + '.gimpshop-recipe.json', automationRecipeJson(selectedRecipe), 'application/json;charset=utf-8');
    actions?.showToast('Downloaded recipe JSON', 'success');
  };

  const downloadLlmManifest = () => {
    saveTextFile('gimpshop-llm-tools.json', JSON.stringify(AUTOMATION_LLM_TOOL_MANIFEST, null, 2), 'application/json;charset=utf-8');
    actions?.showToast('Downloaded LLM tool manifest', 'success');
  };
  const downloadAgentPlaybook = () => {
    saveTextFile('gimpshop-automation-agent-playbook.md', automationAgentPlaybookMarkdown());
    actions?.showToast('Downloaded automation agent playbook', 'success');
  };
  const copyLatestReport = () => {
    if (!latestReport) {
      return;
    }

    void copyTextToClipboard(latestReport.text)
      .then(() => actions?.showToast('Copied automation run report', 'success'))
      .catch((error: unknown) => actions?.showToast(clipboardErrorMessage(error, 'Could not copy automation run report.'), 'error'));
  };
  const downloadLatestReport = () => {
    if (!latestReport) {
      return;
    }

    saveTextFile(latestReport.fileName, latestReport.text);
    actions?.showToast('Downloaded automation run report', 'success');
  };
  const saveImportedRecipe = () => {
    const parsed = parseAutomationRecipeJson(importText);

    if (!parsed.recipe) {
      setImportErrors(parsed.errors);
      actions?.showToast('Recipe JSON needs fixes before it can be saved.', 'error');
      return;
    }

    const recipe = automationRecipeWithUniqueId(parsed.recipe, recipes);
    const nextCustomRecipes = [...customRecipes, recipe];

    persistCustomAutomationRecipes(nextCustomRecipes);
    setCustomRecipes(nextCustomRecipes);
    setSelectedRecipeId(recipe.id);
    setImportText('');
    setImportErrors([]);
    actions?.showToast('Saved ' + recipe.name, 'success');
  };
  const deleteSelectedCustomRecipe = () => {
    if (!selectedRecipe || !customRecipeIds.has(selectedRecipe.id)) {
      return;
    }

    const nextCustomRecipes = customRecipes.filter((recipe) => recipe.id !== selectedRecipe.id);

    persistCustomAutomationRecipes(nextCustomRecipes);
    setCustomRecipes(nextCustomRecipes);
    setSelectedRecipeId(BUILT_IN_AUTOMATION_RECIPES[0]?.id ?? nextCustomRecipes[0]?.id ?? '');
    actions?.showToast('Deleted ' + selectedRecipe.name, 'success');
  };
  const runBridgeSelfTest = () => {
    const validation = validateAutomationRecipe(AUTOMATION_BRIDGE_SELF_TEST_RECIPE);
    const missingRequiredChecks = bridgeHealth.checks.filter((check) => check.required && !check.ok);

    if (!validation.ok) {
      const message = 'Self-test recipe failed validation.';

      setBridgeSelfTestResult(message);
      actions?.showToast(message, 'error');
      return;
    }

    if (missingRequiredChecks.length > 0) {
      const message = 'Self-test needs ' + missingRequiredChecks.map((check) => check.label).join(', ') + '.';

      setBridgeSelfTestResult(message);
      actions?.showToast(message, 'error');
      return;
    }

    const message = 'Self-test passed: '
      + AUTOMATION_BROWSER_API_METHODS.length.toString()
      + ' methods, '
      + AUTOMATION_EVENT_COMMANDS.length.toString()
      + ' commands, '
      + recipes.length.toString()
      + ' recipes.';

    setBridgeSelfTestResult(message);
    actions?.showToast('Automation bridge self-test passed', 'success');
  };

  if (!selectedRecipe || !stats) {
    return (
      <div className="p-3 text-[12px] text-secondary">
        No automation recipes available.
      </div>
    );
  }

  return (
    <div className="space-y-3 p-3 text-[12px] text-secondary">
      <div className="grid gap-2">
        {recipes.map((recipe) => {
          const recipeStats = automationRecipeStats(recipe);
          const selected = recipe.id === selectedRecipe.id;
          const custom = customRecipeIds.has(recipe.id);

          return (
            <button
              aria-pressed={selected}
              className={[
                'focus-ring rounded border px-2.5 py-2 text-left transition-colors duration-150 ease-pro',
                selected ? 'border-accent-muted bg-active text-primary' : 'border-border bg-input text-secondary hover:bg-hover hover:text-primary',
              ].join(' ')}
              key={recipe.id}
              onClick={() => setSelectedRecipeId(recipe.id)}
              type="button"
            >
              <span className="flex items-center justify-between gap-2">
                <span className="truncate font-medium">{recipe.name}</span>
                <span className="flex shrink-0 items-center gap-1">
                  {custom ? (
                    <span className="rounded border border-accent-muted bg-accent-muted/50 px-1.5 py-0.5 text-[10px] text-primary">Custom</span>
                  ) : null}
                  <span className="numeric rounded border border-border bg-panel px-1.5 py-0.5 text-[10px] text-muted">
                    {recipeStats.totalStepCount}
                  </span>
                </span>
              </span>
              <span className="mt-1 block text-[11px] leading-4 text-muted">{recipe.description}</span>
            </button>
          );
        })}
      </div>

      <div className="rounded border border-border bg-input p-2">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="truncate text-[12px] font-medium text-primary">{selectedRecipe.name}</div>
            <div className="numeric mt-0.5 text-[11px] text-muted">
              {stats.editableStepCount} editable / {stats.exportStepCount} export / {stats.noteCount} notes / {stats.parameterCount} params
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {customRecipeIds.has(selectedRecipe.id) ? (
              <TooltipIconButton label="Delete custom recipe" onClick={deleteSelectedCustomRecipe} size="sm" tooltip="Delete custom recipe">
                <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
              </TooltipIconButton>
            ) : null}
            <WandSparkles aria-hidden="true" className="h-4 w-4 text-accent" />
          </div>
        </div>

        <ol className="space-y-1.5">
          {selectedRecipe.steps.map((step, index) => (
            <li className="flex gap-2 text-[11px] leading-4" key={index}>
              <span className="numeric text-muted">{index + 1}</span>
              <span className="min-w-0 text-secondary">{automationRecipeStepLabel(step)}</span>
            </li>
          ))}
        </ol>
      </div>

      {parameterIds.length > 0 ? (
        <div
          className="rounded border border-border bg-input p-2"
          data-automation-parameters="ready"
          data-automation-parameter-count={parameterIds.length}
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="truncate text-[12px] font-medium text-primary">Job Parameters</div>
              <div className="numeric mt-0.5 text-[11px] text-muted">{parameterIds.join(', ')}</div>
            </div>
            <Bot aria-hidden="true" className="h-4 w-4 shrink-0 text-accent" />
          </div>
          <textarea
            aria-label="Automation job parameters"
            className="h-24 w-full resize-none rounded border border-border bg-panel p-2 text-[11px] leading-4 focus-ring text-secondary outline-none placeholder:text-muted"
            onChange={(event) => {
              setParameterText(event.currentTarget.value);
              setParameterErrors([]);
            }}
            value={parameterText}
          />
          {parameterErrors.length > 0 ? (
            <div className="mt-2 rounded border border-danger/50 bg-danger/10 p-2 text-[11px] leading-4 text-primary">
              {parameterErrors.slice(0, 3).map((error) => (
                <div key={error}>{error}</div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {parameterIds.length > 0 ? (
        <div
          className="rounded border border-border bg-input p-2"
          data-automation-variant-queue="ready"
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="truncate text-[12px] font-medium text-primary">Variant Queue</div>
              <div className="mt-0.5 text-[11px] text-muted">Run one recipe across multiple parameter sets</div>
            </div>
            <Files aria-hidden="true" className="h-4 w-4 shrink-0 text-accent" />
          </div>
          <textarea
            aria-label="Automation variant queue"
            className="h-28 w-full resize-none rounded border border-border bg-panel p-2 text-[11px] leading-4 focus-ring text-secondary outline-none placeholder:text-muted"
            onChange={(event) => {
              setVariantQueueText(event.currentTarget.value);
              setVariantQueueErrors([]);
            }}
            value={variantQueueText}
          />
          {variantQueueErrors.length > 0 ? (
            <div className="mt-2 rounded border border-danger/50 bg-danger/10 p-2 text-[11px] leading-4 text-primary">
              {variantQueueErrors.slice(0, 3).map((error) => (
                <div key={error}>{error}</div>
              ))}
            </div>
          ) : null}
          <button
            className="focus-ring mt-1.5 inline-flex h-8 w-full items-center justify-center gap-1.5 rounded border border-border bg-panel px-2 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-45"
            disabled={!hasDocument || running}
            onClick={() => void runVariants()}
            type="button"
          >
            <Play aria-hidden="true" className="h-3.5 w-3.5" />
            <span className="truncate">Run Variants</span>
          </button>
        </div>
      ) : null}

      <div className="grid grid-cols-[1fr_auto_auto_auto_auto] gap-1.5">
        <button
          className="focus-ring inline-flex h-8 min-w-0 items-center justify-center gap-1.5 rounded border border-accent-muted bg-accent-muted px-2 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-accent hover:text-white disabled:cursor-not-allowed disabled:opacity-45"
          disabled={!hasDocument || running}
          onClick={() => void runRecipe()}
          type="button"
        >
          <Play aria-hidden="true" className="h-3.5 w-3.5" />
          <span className="truncate">{running ? 'Running' : 'Run'}</span>
        </button>
        <TooltipIconButton label="Copy recipe JSON" onClick={copyRecipeJson} size="sm" tooltip="Copy recipe JSON">
          <Clipboard aria-hidden="true" className="h-3.5 w-3.5" />
        </TooltipIconButton>
        <TooltipIconButton label="Download recipe JSON" onClick={downloadRecipe} size="sm" tooltip="Download recipe JSON">
          <FileJson aria-hidden="true" className="h-3.5 w-3.5" />
        </TooltipIconButton>
        <TooltipIconButton label="Download LLM tool manifest" onClick={downloadLlmManifest} size="sm" tooltip="Download LLM tool manifest">
          <Download aria-hidden="true" className="h-3.5 w-3.5" />
        </TooltipIconButton>
        <TooltipIconButton label="Download agent playbook" onClick={downloadAgentPlaybook} size="sm" tooltip="Download agent playbook">
          <FileText aria-hidden="true" className="h-3.5 w-3.5" />
        </TooltipIconButton>
      </div>

      <div
        className="rounded border border-border bg-input p-2"
        data-automation-batch="ready"
        data-automation-batch-project={batchSource === 'project' && selectedBatchProject ? selectedBatchProject.id : ''}
        data-automation-batch-project-count={batchProjectDocumentCount}
        data-automation-batch-source={batchSource}
      >
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="truncate text-[12px] font-medium text-primary">Batch</div>
            <div className="numeric mt-0.5 text-[11px] text-muted">
              {batchSource === 'project'
                ? (selectedBatchProject
                  ? batchProjectDocumentCount.toString() + ' project document' + (batchProjectDocumentCount === 1 ? '' : 's')
                  : 'No project selected')
                : (batchFiles.length === 0 ? 'No source files' : batchFiles.length.toString() + ' source files')}
            </div>
          </div>
          <Files aria-hidden="true" className="h-4 w-4 shrink-0 text-accent" />
        </div>
        {isPro ? (
          <div className="mb-2 grid grid-cols-2 gap-1.5" role="group" aria-label="Batch source">
            {(['picked', 'project'] as const).map((source) => (
              <button
                aria-pressed={batchSource === source}
                className={
                  'focus-ring inline-flex h-7 min-w-0 items-center justify-center rounded border px-2 text-[11px] transition-colors duration-150 ease-pro '
                  + (batchSource === source
                    ? 'border-accent bg-hover text-primary'
                    : 'border-border bg-panel text-secondary hover:bg-hover hover:text-primary')
                }
                data-automation-batch-source-option={source}
                key={source}
                onClick={() => setBatchSource(source)}
                type="button"
              >
                <span className="truncate">{source === 'picked' ? 'Picked files' : 'Project documents'}</span>
              </button>
            ))}
          </div>
        ) : null}
        <input
          accept="image/png,image/jpeg,image/webp"
          className="hidden"
          multiple
          onChange={(event) => setBatchFiles(Array.from(event.currentTarget.files ?? []))}
          ref={batchInputRef}
          type="file"
        />
        {batchSource === 'project' ? (
          <>
            <select
              aria-label="Batch project"
              className="focus-ring mb-1.5 h-8 w-full min-w-0 rounded border border-border bg-panel px-2 text-[12px] text-secondary outline-none"
              data-automation-batch-project-select="ready"
              onChange={(event) => setBatchProjectId(event.currentTarget.value)}
              value={batchProjectId}
            >
              {libraryProjects.length === 0 ? (
                <option value="">No saved projects</option>
              ) : (
                libraryProjects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name + ' (' + project.documents.length.toString() + ')'}
                  </option>
                ))
              )}
            </select>
            <div className="mb-1.5 text-[11px] leading-4 text-muted">
              Snapshot documents run as flattened PNGs; file-handle documents re-open losslessly.
            </div>
            <button
              className="focus-ring inline-flex h-8 w-full min-w-0 items-center justify-center gap-1.5 rounded border border-border bg-panel px-2 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-45"
              data-automation-batch-run-project="ready"
              disabled={batchProjectDocumentCount === 0 || running}
              onClick={() => void runProjectBatch()}
              type="button"
            >
              <Play aria-hidden="true" className="h-3.5 w-3.5" />
              <span className="truncate">Run Project Batch</span>
            </button>
          </>
        ) : (
          <div className="grid grid-cols-2 gap-1.5">
            <button
              className="focus-ring inline-flex h-8 min-w-0 items-center justify-center gap-1.5 rounded border border-border bg-panel px-2 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
              onClick={() => batchInputRef.current?.click()}
              type="button"
            >
              <Upload aria-hidden="true" className="h-3.5 w-3.5" />
              <span className="truncate">Choose</span>
            </button>
            <button
              className="focus-ring inline-flex h-8 min-w-0 items-center justify-center gap-1.5 rounded border border-border bg-panel px-2 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-45"
              data-automation-batch-run-picked="ready"
              disabled={batchFiles.length === 0 || running}
              onClick={() => void runBatch()}
              type="button"
            >
              <Play aria-hidden="true" className="h-3.5 w-3.5" />
              <span className="truncate">Run Batch</span>
            </button>
          </div>
        )}
      </div>

      <div className="rounded border border-border bg-input p-2">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="truncate text-[12px] font-medium text-primary">Import Recipe</div>
            <div className="numeric mt-0.5 text-[11px] text-muted">
              {customRecipes.length === 0 ? 'No custom recipes' : customRecipes.length.toString() + ' custom recipes'}
            </div>
          </div>
          <Bot aria-hidden="true" className="h-4 w-4 shrink-0 text-accent" />
        </div>
        <textarea
          className="h-24 w-full resize-none rounded border border-border bg-panel p-2 text-[11px] leading-4 focus-ring text-secondary outline-none placeholder:text-muted"
          onChange={(event) => {
            setImportText(event.currentTarget.value);
            setImportErrors([]);
          }}
          placeholder="{ &quot;id&quot;: &quot;client-launch-square&quot;, &quot;name&quot;: &quot;Client Launch Square&quot;, ... }"
          value={importText}
        />
        {importErrors.length > 0 ? (
          <div className="mt-2 rounded border border-danger/50 bg-danger/10 p-2 text-[11px] leading-4 text-primary">
            {importErrors.slice(0, 3).map((error) => (
              <div key={error}>{error}</div>
            ))}
          </div>
        ) : null}
        <button
          className="focus-ring mt-1.5 inline-flex h-8 w-full items-center justify-center gap-1.5 rounded border border-border bg-panel px-2 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-45"
          disabled={importText.trim().length === 0}
          onClick={saveImportedRecipe}
          type="button"
        >
          <Save aria-hidden="true" className="h-3.5 w-3.5" />
          <span>Validate and Save</span>
        </button>
      </div>

      <div
        className="rounded border border-border bg-input p-2"
        data-automation-creative-brief="ready"
      >
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="truncate text-[12px] font-medium text-primary">Creative Brief Planner</div>
            <div className="mt-0.5 text-[11px] text-muted">Plan client or campaign intake into a validated job sheet</div>
          </div>
          <FileText aria-hidden="true" className="h-4 w-4 shrink-0 text-accent" />
        </div>
        <textarea
          aria-label="Automation creative brief"
          className="h-32 w-full resize-none rounded border border-border bg-panel p-2 text-[11px] leading-4 focus-ring text-secondary outline-none placeholder:text-muted"
          onChange={(event) => {
            setCreativeBriefText(event.currentTarget.value);
            setCreativeBriefErrors([]);
          }}
          value={creativeBriefText}
        />
        {creativeBriefErrors.length > 0 ? (
          <div className="mt-2 rounded border border-danger/50 bg-danger/10 p-2 text-[11px] leading-4 text-primary">
            {creativeBriefErrors.slice(0, 3).map((error) => (
              <div key={error}>{error}</div>
            ))}
          </div>
        ) : null}
        <div className="mt-1.5 grid grid-cols-2 gap-1.5">
          <button
            className="focus-ring inline-flex h-8 min-w-0 items-center justify-center gap-1.5 rounded border border-border bg-panel px-2 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
            onClick={loadCreativeBriefExample}
            type="button"
          >
            <FileJson aria-hidden="true" className="h-3.5 w-3.5" />
            <span className="truncate">Example</span>
          </button>
          <button
            className="focus-ring inline-flex h-8 min-w-0 items-center justify-center gap-1.5 rounded border border-accent-muted bg-accent-muted px-2 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-accent hover:text-white"
            onClick={() => buildCreativeBriefJobSheet()}
            type="button"
          >
            <WandSparkles aria-hidden="true" className="h-3.5 w-3.5" />
            <span className="truncate">Plan</span>
          </button>
          <button
            className="focus-ring inline-flex h-8 min-w-0 items-center justify-center gap-1.5 rounded border border-border bg-panel px-2 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
            onClick={copyCreativeBriefJobSheet}
            type="button"
          >
            <Clipboard aria-hidden="true" className="h-3.5 w-3.5" />
            <span className="truncate">Copy Sheet</span>
          </button>
          <button
            className="focus-ring inline-flex h-8 min-w-0 items-center justify-center gap-1.5 rounded border border-border bg-panel px-2 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
            onClick={downloadCreativeBriefJobSheet}
            type="button"
          >
            <Download aria-hidden="true" className="h-3.5 w-3.5" />
            <span className="truncate">Download</span>
          </button>
        </div>
        <button
          className="focus-ring mt-1.5 inline-flex h-8 w-full items-center justify-center gap-1.5 rounded border border-border bg-panel px-2 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
          onClick={loadCreativeBriefFirstCommand}
          type="button"
        >
          <Bot aria-hidden="true" className="h-3.5 w-3.5" />
          <span className="truncate">Load First Job Into Agent Command</span>
        </button>
        {creativeBriefResult ? (
          <>
            {creativeBriefSummary ? (
              <div
                className="numeric mt-1.5 rounded border border-border bg-panel px-2 py-1.5 text-[11px] text-muted"
                data-automation-creative-brief-summary={creativeBriefSummary}
              >
                {creativeBriefSummary}
              </div>
            ) : null}
            <textarea
              aria-label="Automation planned job sheet"
              className="mt-1.5 h-28 w-full resize-none rounded border border-border bg-panel p-2 text-[11px] leading-4 focus-ring text-secondary outline-none"
              data-automation-creative-brief-result="ready"
              readOnly
              value={creativeBriefResult}
            />
          </>
        ) : null}
      </div>

      <div
        className="rounded border border-border bg-input p-2"
        data-automation-task-pack-count={AUTOMATION_DESIGNER_LOOP_TASK_PACKS.length}
        data-automation-task-packs="ready"
      >
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="truncate text-[12px] font-medium text-primary">Designer Loop Packs</div>
            <div className="numeric mt-0.5 text-[11px] text-muted">
              {AUTOMATION_DESIGNER_LOOP_TASK_PACKS.length} ready agent commands
            </div>
          </div>
          <WandSparkles aria-hidden="true" className="h-4 w-4 shrink-0 text-accent" />
        </div>
        <div className="grid gap-1.5">
          {AUTOMATION_DESIGNER_LOOP_TASK_PACKS.map((pack) => (
            <div
              className="rounded border border-border bg-panel p-2"
              data-automation-task-pack-id={pack.id}
              data-automation-task-pack-loop={pack.loop}
              key={pack.id}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-[12px] font-medium text-primary">{pack.title}</div>
                  <div className="mt-0.5 text-[11px] leading-4 text-muted">{pack.task}</div>
                </div>
                <span className="numeric shrink-0 rounded border border-border bg-input px-1.5 py-0.5 text-[10px] text-muted">
                  {pack.command.command === 'create-and-run-recipe-json-variants' ? pack.command.payload.jobs.length.toString() + ' jobs' : '1 job'}
                </span>
              </div>
              <div className="mt-1.5 grid grid-cols-3 gap-1.5">
                <button
                  className="focus-ring inline-flex h-8 min-w-0 items-center justify-center gap-1.5 rounded border border-accent-muted bg-accent-muted px-2 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-accent hover:text-white disabled:cursor-not-allowed disabled:opacity-45"
                  disabled={running}
                  onClick={() => void runTaskPack(pack)}
                  type="button"
                >
                  <Play aria-hidden="true" className="h-3.5 w-3.5" />
                  <span className="truncate">Run</span>
                </button>
                <button
                  className="focus-ring inline-flex h-8 min-w-0 items-center justify-center gap-1.5 rounded border border-border bg-input px-2 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                  onClick={() => loadTaskPackCommand(pack)}
                  type="button"
                >
                  <FileJson aria-hidden="true" className="h-3.5 w-3.5" />
                  <span className="truncate">Load</span>
                </button>
                <button
                  className="focus-ring inline-flex h-8 min-w-0 items-center justify-center gap-1.5 rounded border border-border bg-input px-2 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                  onClick={() => copyTaskPackCommand(pack)}
                  type="button"
                >
                  <Clipboard aria-hidden="true" className="h-3.5 w-3.5" />
                  <span className="truncate">Copy</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div
        className="rounded border border-border bg-input p-2"
        data-automation-bridge-methods={AUTOMATION_BROWSER_API_METHODS.length}
        data-automation-bridge-status={bridgeHealth.status}
        data-automation-event-commands={AUTOMATION_EVENT_COMMANDS.length}
      >
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="truncate text-[12px] font-medium text-primary">Agent Bridge</div>
            <div className="mt-0.5 text-[11px] text-muted">{bridgeHealth.summary}</div>
          </div>
          <span
            className={[
              'numeric shrink-0 rounded border px-1.5 py-0.5 text-[10px]',
              bridgeHealth.status === 'offline'
                ? 'border-danger/60 bg-danger/10 text-primary'
                : 'border-accent-muted bg-accent-muted/45 text-primary',
            ].join(' ')}
          >
            {bridgeHealth.status}
          </span>
        </div>

        <div className="grid gap-1">
          {bridgeHealth.checks.map((check) => (
            <div className="flex items-center justify-between gap-2 rounded border border-border bg-panel px-2 py-1.5 text-[11px]" key={check.id}>
              <span className="flex min-w-0 items-center gap-1.5">
                {check.ok ? (
                  <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-accent" />
                ) : (
                  <Radio aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted" />
                )}
                <span className="truncate text-secondary">{check.label}</span>
              </span>
              <span className="numeric truncate text-right text-muted">{check.detail}</span>
            </div>
          ))}
        </div>

        <button
          className="focus-ring mt-1.5 inline-flex h-8 w-full items-center justify-center gap-1.5 rounded border border-border bg-panel px-2 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
          onClick={runBridgeSelfTest}
          type="button"
        >
          <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5" />
          <span>Run Self-Test</span>
        </button>
        {bridgeSelfTestResult ? (
          <div className="mt-1.5 rounded border border-border bg-panel px-2 py-1.5 text-[11px] leading-4 text-secondary">
            {bridgeSelfTestResult}
          </div>
        ) : null}
      </div>

      <div
        className="rounded border border-border bg-input p-2"
        data-automation-openai-harness="ready"
        data-automation-openai-key={openAiEditStatus.apiKeyPresent ? 'set' : 'missing'}
        data-automation-openai-image-context={openAiEditStatus.imageContext.status}
        data-automation-openai-live-verification={liveVerificationState}
        data-automation-openai-model={openAiModel.trim() || OPENAI_AUTOMATION_DEFAULT_MODEL}
        data-automation-openai-mock-verification={aiMockVerification}
        data-automation-openai-readiness={openAiEditStatus.status}
        data-automation-openai-report-status={aiHarnessReportStatus}
        data-automation-openai-run-source-image-name={aiRunSourceImageLabel}
        data-automation-openai-snapshot={aiSnapshotLabel ? 'attached' : hasDocument ? 'available' : 'none'}
        data-automation-openai-source-file={aiSourceImageFile ? 'selected' : 'none'}
        data-automation-openai-source-file-name={aiSourceImageFile?.name ?? ''}
        data-automation-openai-source-image={openAiEditStatus.sourceImage.status}
      >
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="truncate text-[12px] font-medium text-primary">AI Edit</div>
            <div className="mt-0.5 text-[11px] text-muted">OpenAI tool calls through the visible bridge</div>
          </div>
          <WandSparkles aria-hidden="true" className="h-4 w-4 shrink-0 text-accent" />
        </div>
        <textarea
          aria-label="AI edit instruction"
          className="h-24 w-full resize-none rounded border border-border bg-panel p-2 text-[11px] leading-4 focus-ring text-secondary outline-none placeholder:text-muted"
          onChange={(event) => {
            setAiInstructionText(event.currentTarget.value);
            setAiHarnessErrors([]);
          }}
          value={aiInstructionText}
        />
        <input
          accept="image/png,image/jpeg,image/webp"
          className="hidden"
          data-automation-openai-source-file-input="ready"
          onChange={selectAiSourceImageFile}
          ref={aiSourceInputRef}
          type="file"
        />
        <div
          className="mt-1.5 grid grid-cols-[minmax(0,1fr)_88px_32px] gap-1.5"
          data-automation-openai-source-file={aiSourceImageFile ? 'selected' : 'none'}
        >
          <div className="flex min-w-0 items-center gap-1 rounded border border-border bg-panel px-2 py-1.5 text-[11px] leading-5 text-secondary">
            <span className="shrink-0 text-muted">Source</span>
            <span className="min-w-0 truncate text-secondary">
              {aiSourceImageFile ? aiSourceImageFile.name : 'Current document'}
            </span>
          </div>
          <button
            aria-label="Choose OpenAI source image"
            className="focus-ring inline-flex h-8 min-w-0 items-center justify-center gap-1.5 rounded border border-border bg-panel px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-45"
            data-automation-openai-source-file-button="ready"
            disabled={running}
            onClick={() => aiSourceInputRef.current?.click()}
            type="button"
          >
            <Upload aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Choose</span>
          </button>
          <button
            aria-label="Clear OpenAI source image"
            className="focus-ring inline-flex h-8 min-w-0 items-center justify-center rounded border border-border bg-panel px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-45"
            data-automation-openai-source-file-clear="ready"
            disabled={running || !aiSourceImageFile}
            onClick={() => setAiSourceImageFile(null)}
            type="button"
          >
            <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
          </button>
        </div>
        <div className="mt-1.5 grid grid-cols-[minmax(0,1fr)_104px] gap-1.5">
          <div className="relative min-w-0">
            <KeyRound aria-hidden="true" className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
            <input
              aria-label="OpenAI API key"
              autoComplete="off"
              className="h-8 w-full rounded border border-border bg-panel py-1.5 pl-7 pr-2 text-[11px] leading-none text-secondary outline-none transition-colors duration-150 ease-pro focus-ring placeholder:text-muted"
              onChange={(event) => {
                updateOpenAiApiKey(event.currentTarget.value);
                setAiHarnessErrors([]);
              }}
              placeholder="sk-..."
              type="password"
              value={openAiApiKey}
            />
          </div>
          <input
            aria-label="OpenAI model"
            className="h-8 w-full rounded border border-border bg-panel px-2 py-1.5 text-[11px] leading-none text-secondary outline-none transition-colors duration-150 ease-pro focus-ring placeholder:text-muted"
            onChange={(event) => updateOpenAiModel(event.currentTarget.value)}
            placeholder={OPENAI_AUTOMATION_DEFAULT_MODEL}
            value={openAiModel}
          />
        </div>
        <div
          className="mt-2 grid grid-cols-2 gap-3 border-y border-border py-1.5 text-[10px] leading-4"
          data-automation-openai-verification="ready"
        >
          <div className="min-w-0">
            <span className="text-muted">Mock</span>
            <span className={'ml-1 font-medium ' + aiVerificationBadgeClass(aiMockVerification)}>
              {openAiAutomationVerificationText(aiMockVerification)}
            </span>
          </div>
          <div className="min-w-0">
            <span className="text-muted">Live</span>
            <span className={'ml-1 font-medium ' + aiVerificationBadgeClass(liveVerificationState)}>
              {openAiAutomationVerificationText(liveVerificationState)}
            </span>
          </div>
        </div>
        {aiHarnessErrors.length > 0 ? (
          <div className="mt-2 rounded border border-danger/50 bg-danger/10 p-2 text-[11px] leading-4 text-primary">
            {aiHarnessErrors.slice(0, 3).map((error) => (
              <div key={error}>{error}</div>
            ))}
          </div>
        ) : null}
        <button
          className={
            'focus-ring mt-1.5 inline-flex h-8 w-full items-center justify-center gap-1.5 rounded border px-2 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:text-white disabled:cursor-not-allowed disabled:opacity-45 ' +
            (runningAiEdit
              ? 'border-danger/60 bg-danger/20 hover:bg-danger'
              : 'border-accent-muted bg-accent-muted hover:bg-accent')
          }
          disabled={!runningAiEdit && (running || aiInstructionText.trim().length === 0 || openAiApiKey.trim().length === 0)}
          onClick={() => {
            if (runningAiEdit) {
              cancelAiEdit();
              return;
            }

            void runAiEdit();
          }}
          type="button"
        >
          {runningAiEdit ? (
            <CircleStop aria-hidden="true" className="h-3.5 w-3.5" />
          ) : (
            <SendHorizontal aria-hidden="true" className="h-3.5 w-3.5" />
          )}
          <span className="truncate">{runningAiEdit ? 'Cancel AI Edit' : 'Run AI Edit'}</span>
        </button>
        <div className="mt-1.5 grid grid-cols-4 gap-1.5">
          <button
            aria-label="Run OpenAI mock edit"
            className="focus-ring inline-flex h-8 min-w-0 items-center justify-center gap-1.5 rounded border border-border bg-panel px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-45"
            data-automation-openai-mock-edit="ready"
            data-automation-openai-mock-edit-state={runningAiMockEdit ? 'running' : 'idle'}
            disabled={running || aiInstructionText.trim().length === 0}
            onClick={() => {
              void runAiMockEdit();
            }}
            type="button"
          >
            <Bot aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{runningAiMockEdit ? 'Running' : 'Mock Run'}</span>
          </button>
          <button
            aria-label="Run OpenAI mock smoke"
            className="focus-ring inline-flex h-8 min-w-0 items-center justify-center gap-1.5 rounded border border-border bg-panel px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-45"
            data-automation-openai-mock-smoke="ready"
            data-automation-openai-mock-smoke-state={runningAiSmoke ? 'running' : 'idle'}
            disabled={running}
            onClick={() => {
              void runAiMockSmoke();
            }}
            type="button"
          >
            <Radio aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{runningAiSmoke ? 'Running Mock' : 'Mock Smoke'}</span>
          </button>
          <button
            aria-label="Run OpenAI mock source image smoke"
            className="focus-ring inline-flex h-8 min-w-0 items-center justify-center gap-1.5 rounded border border-border bg-panel px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-45"
            data-automation-openai-mock-source-smoke="ready"
            data-automation-openai-mock-source-smoke-state={runningAiSmoke ? 'running' : 'idle'}
            disabled={running}
            onClick={() => {
              void runAiMockSourceImageSmoke();
            }}
            type="button"
          >
            <Upload aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{runningAiSmoke ? 'Running Image' : 'Mock Image'}</span>
          </button>
          <button
            aria-label="Run OpenAI live smoke"
            className="focus-ring inline-flex h-8 min-w-0 items-center justify-center gap-1.5 rounded border border-border bg-panel px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-45"
            data-automation-openai-live-smoke="ready"
            data-automation-openai-live-smoke-state={openAiApiKey.trim().length === 0 ? 'key-needed' : runningAiLiveSmoke ? 'running' : 'idle'}
            disabled={!runningAiLiveSmoke && (running || openAiApiKey.trim().length === 0)}
            onClick={() => {
              if (runningAiLiveSmoke) {
                cancelAiEdit();
                return;
              }

              void runAiLiveSmoke();
            }}
            type="button"
          >
            {runningAiLiveSmoke ? (
              <CircleStop aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            )}
            <span className="truncate">{runningAiLiveSmoke ? 'Cancel Live' : 'Live Smoke'}</span>
          </button>
        </div>
        {aiHarnessResult ? (
          <textarea
            aria-label="AI edit harness result"
            className="mt-1.5 h-28 w-full resize-none rounded border border-border bg-panel p-2 text-[11px] leading-4 focus-ring text-secondary outline-none"
            data-automation-openai-harness-result="ready"
            readOnly
            value={aiHarnessResult}
          />
        ) : null}
        {aiHarnessReportText ? (
          <>
            <div className="mt-1.5 grid grid-cols-2 gap-1.5">
              <button
                aria-label="Copy AI edit report"
                className="focus-ring inline-flex h-8 min-w-0 items-center justify-center gap-1.5 rounded border border-border bg-panel px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-45"
                data-automation-openai-report-copy="ready"
                disabled={aiHarnessReportText.length === 0}
                onClick={() => {
                  void copyAiHarnessReport();
                }}
                type="button"
              >
                <Clipboard aria-hidden="true" className="h-3.5 w-3.5" />
                <span className="truncate">Copy Report</span>
              </button>
              <button
                aria-label="Download AI edit report"
                className="focus-ring inline-flex h-8 min-w-0 items-center justify-center gap-1.5 rounded border border-border bg-panel px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-45"
                data-automation-openai-report-download="ready"
                disabled={aiHarnessReportText.length === 0}
                onClick={downloadAiHarnessReport}
                type="button"
              >
                <Download aria-hidden="true" className="h-3.5 w-3.5" />
                <span className="truncate">Download Report</span>
              </button>
            </div>
            <textarea
              aria-hidden="true"
              className="sr-only"
              data-automation-openai-report-text="ready"
              readOnly
              tabIndex={-1}
              value={aiHarnessReportText}
            />
          </>
        ) : null}
      </div>

      <div
        className="rounded border border-border bg-input p-2"
        data-automation-agent-command="ready"
      >
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="truncate text-[12px] font-medium text-primary">Agent Command</div>
            <div className="mt-0.5 text-[11px] text-muted">Paste a bridge-compatible command JSON and run it visibly</div>
          </div>
          <Bot aria-hidden="true" className="h-4 w-4 shrink-0 text-accent" />
        </div>
        <textarea
          aria-label="Automation agent command"
          className="h-32 w-full resize-none rounded border border-border bg-panel p-2 text-[11px] leading-4 focus-ring text-secondary outline-none placeholder:text-muted"
          onChange={(event) => {
            setAgentCommandText(event.currentTarget.value);
            setAgentCommandErrors([]);
            setAgentCommandResult('');
          }}
          value={agentCommandText}
        />
        {agentCommandErrors.length > 0 ? (
          <div
            className="mt-2 rounded border border-danger/50 bg-danger/10 p-2 text-[11px] leading-4 text-primary"
            data-automation-agent-command-errors="ready"
          >
            {agentCommandErrors.slice(0, 3).map((error) => (
              <div key={error}>{error}</div>
            ))}
          </div>
        ) : null}
        <button
          className="focus-ring mt-1.5 inline-flex h-8 w-full items-center justify-center gap-1.5 rounded border border-border bg-panel px-2 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-45"
          disabled={running}
          onClick={() => void runAgentCommand()}
          type="button"
        >
          <Play aria-hidden="true" className="h-3.5 w-3.5" />
          <span className="truncate">Run Agent Command</span>
        </button>
        {agentCommandResult ? (
          <textarea
            aria-label="Automation agent command result"
            className="mt-1.5 h-24 w-full resize-none rounded border border-border bg-panel p-2 text-[11px] leading-4 focus-ring text-secondary outline-none"
            data-automation-agent-command-result="ready"
            readOnly
            value={agentCommandResult}
          />
        ) : null}
      </div>

      {latestReport ? (
        <div
          className="rounded border border-border bg-input p-2"
          data-automation-run-report="ready"
          data-automation-run-report-exports={latestReport.exportCount}
          data-automation-run-report-sources={latestReport.sourceCount}
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="truncate text-[12px] font-medium text-primary">{latestReport.title}</div>
              <div className="numeric mt-0.5 text-[11px] text-muted">
                {latestReport.sourceCount} source / {latestReport.exportCount} export / {latestReport.noteCount} notes
              </div>
            </div>
            <FileText aria-hidden="true" className="h-4 w-4 shrink-0 text-accent" />
          </div>
          <div className="mb-1.5 grid grid-cols-2 gap-1.5">
            <button
              className="focus-ring inline-flex h-8 min-w-0 items-center justify-center gap-1.5 rounded border border-border bg-panel px-2 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
              onClick={copyLatestReport}
              type="button"
            >
              <Clipboard aria-hidden="true" className="h-3.5 w-3.5" />
              <span className="truncate">Copy Report</span>
            </button>
            <button
              className="focus-ring inline-flex h-8 min-w-0 items-center justify-center gap-1.5 rounded border border-border bg-panel px-2 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
              onClick={downloadLatestReport}
              type="button"
            >
              <Download aria-hidden="true" className="h-3.5 w-3.5" />
              <span className="truncate">Download</span>
            </button>
          </div>
          <textarea
            aria-label="Automation run report"
            className="h-24 w-full resize-none rounded border border-border bg-panel p-2 text-[11px] leading-4 focus-ring text-secondary outline-none"
            readOnly
            value={latestReport.text}
          />
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-1.5" data-automation-agent-playbook="ready">
        <button
          className="focus-ring flex h-8 min-w-0 items-center justify-center gap-1.5 rounded border border-border bg-input px-2 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
          onClick={copyLlmPrompt}
          type="button"
        >
          <Bot aria-hidden="true" className="h-3.5 w-3.5" />
          <span className="truncate">Copy LLM Prompt</span>
        </button>
        <button
          className="focus-ring flex h-8 min-w-0 items-center justify-center gap-1.5 rounded border border-border bg-input px-2 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
          onClick={copyAgentPlaybook}
          type="button"
        >
          <FileText aria-hidden="true" className="h-3.5 w-3.5" />
          <span className="truncate">Copy Agent Playbook</span>
        </button>
      </div>

      <textarea
        className="h-28 w-full resize-none rounded border border-border bg-panel p-2 text-[11px] leading-4 focus-ring text-secondary outline-none"
        readOnly
        value={automationRecipeMarkdown(selectedRecipe)}
      />
    </div>
  );
}
