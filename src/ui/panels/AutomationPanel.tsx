import { recipeRunFeedback, recipeSetFeedback } from '@/lib/automation/recipe/recipeRunFeedback';
import { PROJECT_MANAGEMENT_COPY } from '@/ui/automation/shared/automationProjectManagementCopy';
import { isProjectManagementPanelCommand } from '@/lib/automation/recipe/projectManagement';
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';

import { DIALOG_SUBMIT_BUTTON_CLASS } from '@/ui/primitives/dialogLayout';
import { DIALOG_SECTION_LABEL_CLASS, DialogChecklist, DialogDetails, DialogIconTile } from '@/ui/primitives/dialogParts';
import { Bot, CheckCircle2, Clipboard, Download, FileJson, Files, FileText, Play, Radio, Save, Trash2, Upload, WandSparkles } from 'lucide-react';

import { automationAgentPlaybookMarkdown } from '@/lib/automation/recipe/agentPlaybook';
import { BUILT_IN_AUTOMATION_RECIPES } from '@/lib/automation/recipe/builtInRecipes';
import { AUTOMATION_DESIGNER_LOOP_TASK_PACKS, automationDesignerLoopTaskPackCommandJson } from '@/lib/automation/recipe/designerLoopTaskPacks';
import { AUTOMATION_LLM_TOOL_MANIFEST, automationLlmPrompt } from '@/lib/automation/recipe/llmToolManifest';
import { automationRecipeJson, automationRecipeMarkdown } from '@/lib/automation/recipe/recipeMarkdown';
import { automationRecipeStats, automationRecipeStepLabel } from '@/lib/automation/recipe/recipeStats';
import { CUSTOM_AUTOMATION_RECIPES_CHANGED_EVENT, loadCustomAutomationRecipes, persistCustomAutomationRecipesResult } from '@/lib/automation/recipe/recipeStorage';
import { type AutomationDesignerLoopTaskPack, type AutomationRecipe, type AutomationRecipeVariables } from '@/lib/automation/recipe/recipeTypes';
import { automationRecipeWithUniqueId, parseAutomationRecipeJson, validateAutomationRecipe } from '@/lib/automation/recipe/recipeValidation';
import { automationRecipeDefaultVariables, automationRecipeParameterIds, parseAutomationVariablesJson, parseAutomationVariantQueueJson } from '@/lib/automation/recipe/recipeVariables';
import {
  automationCreativeBriefExample,
} from '@/lib/automation/recipe/briefs';
import { automationCommandExample, parseAutomationCommandJson } from '@/lib/automation/recipe/commands';
import {
  MCP_INBOX_POLL_INTERVAL_MS,
  mcpInboxArrivalViewsV1,
  mcpInboxRunAttributionV1,
  mergeMcpInboxSnapshotV1,
  type McpInboxLoadedArrivalV1,
  type McpInboxOutcomeV1,
  type McpInboxSnapshotEntryV1,
} from '@/lib/automation/agent/mcp/mcpInboxProtocol';
import {
  automationCreateProject,
  automationListProjects,
  automationProjectAnalytics,
  automationProjectPhotoMeasurements,
  automationUpdateProjectMetadata,
} from '@/ui/automation/shared/automationProjectCommands';
// Opening Automation only needs the provider defaults and report types. The
// request implementation loads when someone explicitly starts a provider run.
import { OPENAI_AUTOMATION_DEFAULT_MODEL } from '@/lib/automation/provider/providerDefaults';
import type { OpenAiAutomationBrowserRunEventDetail } from '@/lib/automation/provider/openaiBrowser';
import {
  automationCreativeBriefAgentPlanFromUnknown,
  type AutomationCreativeBriefAgentPlan,
} from '@/lib/automation/recipe/creativeBriefPlan';
import { automationSourceImageFileFromDataUrl, AutomationImageOpenRefusal, requireAutomationImagePublication } from '@/lib/automation/recipe/sourceImage';
import { AUTOMATION_EXECUTION_UNAVAILABLE_MESSAGE, automationEditorStatus } from '@/lib/automation/recipe/status';
import { automationExecutionGate } from '@/lib/automation/recipe/executionGate';
import {
  EditorCommandRefusalError,
  findAutomationEditorCommand,
  listAutomationEditorCommands,
} from '@/lib/automation/recipe/editorCommands';
import {
  AUTOMATION_BRIDGE_SELF_TEST_RECIPE,
  AUTOMATION_BROWSER_API_METHODS,
  AUTOMATION_EVENT_COMMANDS,
  AUTOMATION_REPORT_EVENT,
  OPENAI_AUTOMATION_BROWSER_RUN_EVENT,
  automationBridgeHealth,
  isOpenAiAutomationBrowserRunEventDetail,
} from '@/lib/automation/recipe/bridge';
import {
  aiTreatmentPlanReplayReportMarkdown,
  automationReportEventDetailFromUnknown,
  openAiAutomationPanelReportMarkdown,
  openAiAutomationVerificationText,
  type AutomationReportEventDetail,
  type OpenAiAutomationPanelReportMetadata,
  type OpenAiAutomationReportSource,
  type OpenAiAutomationVerificationState,
} from '@/lib/automation/recipe/reports';
import {
  automationBatchReportMarkdown,
  automationRunReportMarkdown,
  automationVariantReportMarkdown,
  runAutomationBatch,
} from '@/lib/automation/recipe/runtime';
import { clipboardErrorMessage, copyTextToClipboard } from '@/lib/clipboard/clipboardText';
import { saveTextFile } from '@/lib/export/encode';
import { createAutomationBlankDocument } from '@/lib/shell/automationBlankDocument';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { useEditorCommandRegistry } from '@/ui/automation/shared/EditorCommandRegistry';
import { useAutomationRuntime } from '@/automationRuntime/useAutomationRuntime';
import { useAutomationJobCoordinator } from '@/automationRuntime/AutomationJobCoordinatorProvider';
import { projectAutomationSubmission, validateProjectAutomationPlan } from '@/ui/automation/projectMission/projectAutomationModel';
import { AutomationMutationExecutor } from '@/ui/automation/shared/automationMutationExecutor';
import { Select, Tooltip, TooltipIconButton } from '@/ui/primitives';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { openAskEntry } from '@/lib/shell/askEntryRouting';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { countNoun } from '@/lib/shell/copyFormat';
import { AUTOMATION_FAILURE_COPY as FAILURE_COPY, LAYER_PROGRAM_RUN_FAILURE, LOCAL_METHOD_RUN_FAILURE, MATCHING_SAVED_PROJECT_AUTOMATION_JOB_TOAST, customRecipeStorageFailure, editorCommandFeedback, matchingSavedProjectAutomationJobResult } from './automationPanelCopy';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Agent and Companion Boundaries — Lazy Agent Run and MCP entry seams keep optional authority outside the dock bundle.
//   2. Report and Input Helpers       — Report projections, editor text, verification labels, and document creation share panel inputs.
//   3. Automation Panel Closure       — Recipe, batch, brief, mock-edit, command, and export UI share one operator state boundary.
// Search for "── N." to jump. Readers that parse this file as text: AutomationPanel.test.ts.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Agent and Companion Boundaries ─────────────────────────────────────────

/*
 * IMP30 Lane A — Agent Run no longer renders inside this panel.
 *
 * It used to be mounted here, which put the most consequential surface in the
 * app inside a ~330 px dock accordion three levels deep, and made "open Agent
 * Run" mean "switch the whole app to the Pro workspace". It now has its own
 * full-height workspace beside the canvas (`AgentWorkspaceShell`), and this
 * panel keeps the entry point so the surface stays findable from the dock.
 *
 * The opener imports no agent code: it flips one boolean in
 * `@/lib/shell/agentWorkspaceLayout`, and AppShell's lazy boundary fetches the agent
 * segment. Rendering the workspace in two places at once would also mean two
 * live controllers and two `#agent-run-goal` elements, which is why this is a
 * move rather than an addition.
 */
const agentRunAvailable = __AGENT_RUNS__;

/**
 * The MCP external-command inbox client, behind its own compile-time flag so
 * the companion route strings tree-shake out of every build — the same shape
 * the Agent Run workspace uses above. Arrivals are polled only while this panel
 * is mounted; a command nobody opens the panel for expires unseen, by design
 * (docs/adr/0015-mcp-companion-endpoint.md).
 */
const loadMcpInboxCompanion = __LOCAL_MCP_INBOX__
  ? () => import('@/lib/automation/agent/mcp/mcpInboxClient')
  : null;

// ── 2. Report and Input Helpers ────────────────────────────────────────────────

interface AutomationReportView {
  exportCount: number;
  fileName: string;
  noteCount: number;
  sourceCount: number;
  text: string;
  title: string;
}

function AutomationLatestReport({
  onCopy,
  onDownload,
  report,
}: {
  onCopy: () => void;
  onDownload: () => void;
  report: AutomationReportView;
}) {
  return (
    <div className="rounded-floating bg-control-fill p-3" data-automation-run-report="ready" data-automation-run-report-exports={report.exportCount} data-automation-run-report-sources={report.sourceCount}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-[12px] font-medium text-primary">{report.title}</div>
          <div className="numeric mt-0.5 text-[11px] text-muted">{report.sourceCount} source / {report.exportCount} export / {report.noteCount} notes</div>
        </div>
        <FileText aria-hidden="true" className="h-4 w-4 shrink-0 text-accent" />
      </div>
      <div className="mb-1.5 grid grid-cols-2 gap-1.5">
        <button className="focus-ring inline-flex min-h-8 min-w-0 items-center justify-center gap-1.5 rounded bg-inset px-2 py-1 text-center text-[12px] leading-4 text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary" onClick={onCopy} type="button"><Clipboard aria-hidden="true" className="h-3.5 w-3.5" /><span className="truncate">Copy Report</span></button>
        <button className="focus-ring inline-flex min-h-8 min-w-0 items-center justify-center gap-1.5 rounded bg-inset px-2 py-1 text-center text-[12px] leading-4 text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary" onClick={onDownload} type="button"><Download aria-hidden="true" className="h-3.5 w-3.5" /><span className="truncate">Download</span></button>
      </div>
      <textarea aria-label={report.title + ' report'} className="h-24 w-full resize-none rounded bg-inset p-2 text-[11px] leading-4 focus-ring text-secondary outline-none" readOnly value={report.text} />
    </div>
  );
}

/**
 * One-line recipe summary: "3 editable steps · 2 exports". Zero counts are
 * dropped; a recipe with nothing countable reads "No steps".
 */
function automationRecipeStatsLine(stats: {
  editableStepCount: number;
  exportStepCount: number;
  noteCount: number;
  parameterCount: number;
}): string {
  const parts = [
    stats.editableStepCount > 0 ? countNoun(stats.editableStepCount, 'editable step') : '',
    stats.exportStepCount > 0 ? countNoun(stats.exportStepCount, 'export') : '',
    stats.noteCount > 0 ? countNoun(stats.noteCount, 'note') : '',
    stats.parameterCount > 0 ? countNoun(stats.parameterCount, 'parameter') : '',
  ].filter((part) => part !== '');
  return parts.length > 0 ? parts.join(' · ') : 'No steps';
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
    if (detail.provenance?.kind === 'ai-treatment-plan-replay') {
      return {
        exportCount: detail.result.exportFiles.length,
        fileName: reportFileName(detail.result.recipeId, 'ai-treatment-plan-replay'),
        noteCount: detail.result.notes.length,
        sourceCount: 1,
        text: aiTreatmentPlanReplayReportMarkdown(detail.result, detail.provenance),
        title: detail.result.recipeName + ' AI Treatment Plan Replay',
      };
    }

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


function safeAutomationFileStem(value: string): string {
  return value.trim().replace(/[^a-z0-9._-]+/gi, '-').replace(/^-+|-+$/g, '') || 'automation';
}

type AiVerificationBadgeState = OpenAiAutomationVerificationState;
type AiHarnessRunSource = OpenAiAutomationReportSource;

/**
 * The verdict word itself is the carrier here — this badge is a bare inline
 * span with no border or glyph to hang a hue on, and every state renders a
 * different word. So colour is decoration, and it is only spent where the token
 * clears the 4.5:1 text floor: `--success` does on both themes by construction,
 * `--accent` (4.09 / 3.67 / 3.35 on panel / raised / hover) and `--danger`
 * (4.00 / 3.59 / 3.28) do not, and neither may colour a label.
 */
function aiVerificationBadgeClass(state: AiVerificationBadgeState): string {
  if (state === 'verified') {
    return 'text-success';
  }

  if (state === 'failed') {
    return 'text-primary';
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

// ── 3. Automation Panel Closure ────────────────────────────────────────────────


/**
 * The three doors onto the on-demand provider seat (`agent-provider-lazy/`,
 * north-star §11.38). This panel is install-precached, so it may not statically
 * import any of them; each is fetched at the asynchronous call site that needs
 * it and the browser keeps it thereafter.
 *
 * Written as three module-scope thunks rather than inline `import()` at each of
 * the seven call sites so the specifier appears once per module and the
 * `__vitePreload` dependency lists stay identical across them.
 */
const loadOpenAiResponsesProtocol = () => import('@/lib/automation/provider/responsesProtocol');
const loadOpenAiAutomationBrowser = () => import('@/lib/automation/provider/openaiBrowser');
const loadOpenAiAutomationSmoke = () => import('@/lib/automation/provider/openaiSmoke');

/** Radix Select items cannot carry an empty string; used only when libraryProjects is empty, so it cannot collide with a real project id. */
const NO_SAVED_PROJECTS_VALUE = '__no-saved-projects__';

export function AutomationPanel() {
  const legacyRunActive = useAgentWorkspaceStore(state => state.liveRunGuard);
  const editorCommandRegistry = useEditorCommandRegistry();
  const actions = useCanvasActions();
  const { submitProjectBatch, submitProjectMethod } = useAutomationJobCoordinator();
  const document = useEditorStore((state) => state.document);
  const [selectedRecipeId, setSelectedRecipeId] = useState(BUILT_IN_AUTOMATION_RECIPES[0]?.id ?? '');
  const [running, setRunningState] = useState(false);
  // Synchronous busy latch. A double-click or a second Enter lands before React
  // re-renders, so guards read this ref, not the `running` state; `setRunning`
  // keeps both in step and `running` only drives aria-disabled and labels.
  const runningRef = useRef(false);
  const setRunning = useCallback((next: boolean) => {
    runningRef.current = next;
    setRunningState(next);
  }, []);
  const [runningAiMockEdit, setRunningAiMockEdit] = useState(false);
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
  const [agentCommandErrors, setAgentCommandErrorsState] = useState<string[]>([]);
  const [agentCommandResult, setAgentCommandResultState] = useState('');
  // Mirror the result pane synchronously. A run has to read back the outcome it
  // just produced — reading React state after an `await` would read whatever
  // the last render happened to hold, which is exactly how another feature's
  // text gets attributed to an external arrival.
  const agentCommandErrorsRef = useRef<string[]>([]);
  const agentCommandResultRef = useRef('');
  const setAgentCommandErrors = useCallback((next: string[]) => {
    agentCommandErrorsRef.current = next;
    setAgentCommandErrorsState(next);
  }, []);
  const setAgentCommandResult = useCallback((next: string) => {
    agentCommandResultRef.current = next;
    setAgentCommandResultState(next);
  }, []);
  const [mcpArrivals, setMcpArrivals] = useState<readonly McpInboxSnapshotEntryV1[]>([]);
  const [mcpLoadedArrival, setMcpLoadedArrival] = useState<McpInboxLoadedArrivalV1 | null>(null);
  const mcpDismissedRef = useRef<string[]>([]);
  /**
   * Bumped by every gesture that may write the Agent Command result pane. A run
   * reports its outcome to the external inbox only while its own token is still
   * current, so a result produced by a different feature mid-run is never
   * attributed to an arrival.
   */
  const agentCommandGestureRef = useRef(0);
  const [aiInstructionText, setAiInstructionText] = useState(() => defaultAiEditInstruction());
  const [aiHarnessErrors, setAiHarnessErrors] = useState<string[]>([]);
  const [aiHarnessMetadata, setAiHarnessMetadata] = useState<OpenAiAutomationPanelReportMetadata | null>(null);
  const [aiHarnessResult, setAiHarnessResult] = useState('');
  const [aiHarnessRunSource, setAiHarnessRunSource] = useState<AiHarnessRunSource>('');
  const [aiHarnessRunInstruction, setAiHarnessRunInstruction] = useState('');
  const [aiSourceImageFile, setAiSourceImageFile] = useState<File | null>(null);
  const [aiRunSourceImageLabel, setAiRunSourceImageLabel] = useState('');
  const [aiSnapshotLabel, setAiSnapshotLabel] = useState('');
  const [aiMockVerification, setAiMockVerification] = useState<AiVerificationBadgeState>('ready');
  const [bridgeSelfTestResult, setBridgeSelfTestResult] = useState('');
  const [latestReport, setLatestReport] = useState<AutomationReportView | null>(null);
  const aiSourceInputRef = useRef<HTMLInputElement | null>(null);
  const batchInputRef = useRef<HTMLInputElement | null>(null);
  const recipes = useMemo(() => [...BUILT_IN_AUTOMATION_RECIPES, ...customRecipes], [customRecipes]);
  const customRecipeIds = useMemo(() => new Set(customRecipes.map((recipe) => recipe.id)), [customRecipes]);
  const selectedRecipe = useMemo(
    () => recipes.find((recipe) => recipe.id === selectedRecipeId) ?? recipes[0],
    [recipes, selectedRecipeId],
  );
  const runtime = useAutomationRuntime();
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

  /**
   * Poll the dev companion's MCP external-command inbox. Mount-scoped by
   * design: nothing arrives while this panel is closed, and the companion
   * expires unattended work instead of queueing it forever. An arrival is only
   * ever text on screen — it runs through the same Run button, parser, and
   * gates as a hand-pasted command.
   */
  useEffect(() => {
    if (!__LOCAL_MCP_INBOX__ || loadMcpInboxCompanion === null) return;

    const loadCompanion = loadMcpInboxCompanion;
    let cancelled = false;
    const controller = new AbortController();

    const poll = async () => {
      try {
        const companion = await loadCompanion();
        const snapshot = await companion.fetchAgentCompanionInbox({ signal: controller.signal });
        if (cancelled || snapshot === null) return;
        setMcpArrivals((known) => {
          const merged = mergeMcpInboxSnapshotV1(known, snapshot, { dismissed: mcpDismissedRef.current });
          // Keep the previous array when the id set is unchanged, so a 3 s poll
          // does not re-render the panel forever.
          const unchanged = merged.length === known.length
            && merged.every((entry, index) => entry.id === known[index]?.id);
          return unchanged ? known : merged;
        });
      } catch {
        // Fail closed: an unreachable or malformed companion reports nothing.
      }
    };

    void poll();
    const timer = window.setInterval(() => { void poll(); }, MCP_INBOX_POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      controller.abort();
      window.clearInterval(timer);
    };
  }, []);

  /** Drop an arrival locally and tell the companion what the operator did. */
  const reportMcpArrival = useCallback((id: string, outcome: McpInboxOutcomeV1, resultText?: string) => {
    if (!__LOCAL_MCP_INBOX__ || loadMcpInboxCompanion === null) return;

    if (!mcpDismissedRef.current.includes(id)) {
      mcpDismissedRef.current = [...mcpDismissedRef.current, id];
    }
    setMcpArrivals((known) => known.filter((entry) => entry.id !== id));
    void loadMcpInboxCompanion()
      .then((companion) => companion.reportAgentCompanionInboxResult({
        id,
        outcome,
        ...(resultText === undefined ? {} : { resultText }),
      }))
      .catch(() => false);
  }, []);

  /**
   * Forget a loaded arrival the moment it leaves the inbox — expired, cancelled
   * by the external client, or dropped from the snapshot. Nothing may be
   * reported against work that is no longer parked.
   */
  useEffect(() => {
    if (!__LOCAL_MCP_INBOX__ || mcpLoadedArrival === null) return;
    if (mcpArrivals.some((entry) => entry.id === mcpLoadedArrival.id)) return;
    setMcpLoadedArrival(null);
  }, [mcpArrivals, mcpLoadedArrival]);

  const liveVerificationState: AiVerificationBadgeState = 'key-needed';
  const aiHarnessReportStatus = aiHarnessErrors.length > 0 ? 'failed' : aiHarnessResult.trim().length > 0 ? 'succeeded' : 'empty';
  const aiHarnessReportText = useMemo(() => (aiHarnessResult.trim().length === 0 && aiHarnessErrors.length === 0
    ? ''
    : openAiAutomationPanelReportMarkdown({
      errors: aiHarnessErrors,
      instruction: aiHarnessRunInstruction || aiInstructionText,
      liveVerification: liveVerificationState,
      metadata: aiHarnessMetadata,
      mockVerification: aiMockVerification,
      model: OPENAI_AUTOMATION_DEFAULT_MODEL,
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
    aiMockVerification,
    aiRunSourceImageLabel,
    aiSnapshotLabel,
    liveVerificationState,
  ]);
  const bridgeHealth = useMemo(() => automationBridgeHealth({
    apiMethods: AUTOMATION_BROWSER_API_METHODS,
    builtInRecipeCount: BUILT_IN_AUTOMATION_RECIPES.length,
    customRecipeCount: customRecipes.length,
    eventCommands: AUTOMATION_EVENT_COMMANDS,
    hasCanvasActions: Boolean(actions),
    hasDocument,
  }), [actions, customRecipes.length, hasDocument]);
  const automationExecution = automationExecutionGate.getCapability();

  const currentAutomationStatus = useCallback(() => {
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
    // Recipe count is the sole render-scoped input; all editor values are read
    // live from Zustand, so this identity is stable between inventory changes.
  }, [customRecipes.length]);

  // Keep all Panel editor mutations on the same gate as the browser bridge.
  // UI reporting remains local below; the executor owns serialization only.
  const mutationExecutor = useMemo(() => {
    // Annotated (not inferred) because `runTaskPack` below closes over
    // `executor` itself; the annotation is what breaks that circular inference.
    const executor: AutomationMutationExecutor = new AutomationMutationExecutor({
      assertDocumentTransitionIdle: () => {
        useEditorStore.getState().assertDocumentTransitionIdle();
      },
      createBlankDocument: async (payload) => {
        await createAutomationBlankDocument(payload, actions?.ensureRendererReady);
        return currentAutomationStatus();
      },
      getEditorCommands: () => editorCommandRegistry.getCommands(),
      getRecipeById: (id) => recipes.find((recipe) => recipe.id === id),
      getStatus: currentAutomationStatus,
      openImageDataUrl: async (payload) => {
        if (!actions) throw new Error('Canvas actions are not ready for image import.');
        const file = await automationSourceImageFileFromDataUrl(payload);
        const opened = await actions.openImageFile(file, payload.mode ?? 'open', {
          confirmDiscard: false,
          executionGateAlreadyOwned: true,
        });
        requireAutomationImagePublication(opened);
        return currentAutomationStatus();
      },
      openProjectDocument: async () => {
        throw new Error('Project documents open from the Library workspace.');
      },
      publishReport: () => {},
      runtime,
      runTaskPack: async (id, session) => {
        const pack = AUTOMATION_DESIGNER_LOOP_TASK_PACKS.find((candidate) => candidate.id === id);
        if (!pack) throw new Error('Automation task pack "' + id + '" was not found.');
        await executor.createBlankDocumentInSession(session, pack.command.payload.document);
        return pack.command.command === 'create-and-run-recipe-json'
          ? executor.runRecipeInSession(session, pack.command.payload.json, pack.command.payload.variables ?? {})
          : executor.runRecipeVariantsInSession(session, pack.command.payload.json, pack.command.payload.jobs);
      },
    });
    return executor;
  }, [actions, currentAutomationStatus, editorCommandRegistry, recipes, runtime]);

  const applyAiHarnessRunDetail = useCallback(async (detail: OpenAiAutomationBrowserRunEventDetail) => {
    // The two summary helpers live in the on-demand protocol module. Every
    // caller of this callback is already inside an `await`, and the one
    // synchronous caller — the `window` listener below — has already had the
    // detail validated by the precached guard before it gets here, so the
    // fetch only ever resolves from the module cache: the code that dispatched
    // the event had to load this module to produce the detail.
    const { openAiAutomationRunSummaryText, openAiAutomationRunVerificationState } =
      await loadOpenAiResponsesProtocol();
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

    setAiMockVerification(verification);

    if (lastExecution) {
      setAgentCommandText(lastExecution.agentCommandJson);
    }
  }, [
    // Both helpers are useCallback([]) identities over refs and useState
    // setters, so listing them cannot change this event handler's lifetime.
    setAgentCommandErrors,
    setAgentCommandResult,
  ]);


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
      if (!(event instanceof CustomEvent)) {
        return;
      }

      const detail = automationReportEventDetailFromUnknown(event.detail);

      if (detail) {
        setLatestReport(reportViewFromDetail(detail));
      }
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

      // A separate feature is about to write the Agent Command result pane. Bump
      // the gesture token so no in-flight run mistakes that summary — which
      // carries provider response ids, the model name, and document names — for
      // its own outcome and posts it to the external inbox.
      agentCommandGestureRef.current += 1;
      void applyAiHarnessRunDetail(event.detail);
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
    if (!selectedRecipe || runningRef.current) {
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

      const result = await mutationExecutor.runRecipe(selectedRecipe, variables);

      setLatestReport({
        exportCount: result.exportFiles.length,
        fileName: reportFileName(selectedRecipe.id, 'run'),
        noteCount: result.notes.length,
        sourceCount: 1,
        text: automationRunReportMarkdown(result),
        title: selectedRecipe.name + ' Run',
      });
      actions?.showToast(...recipeRunFeedback(result, 'Ran ' + selectedRecipe.name));
    } catch {
      actions?.showToast(FAILURE_COPY.recipe, 'error');
    } finally {
      setRunning(false);
    }
  };
  const runBatch = async () => {
    if (!selectedRecipe || runningRef.current) {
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
      actions.showToast(...recipeSetFeedback(result.files.map(file => file.result), 'Ran ' + selectedRecipe.name + ' on ' + countNoun(batchFiles.length, 'file')));
    } catch {
      actions.showToast(FAILURE_COPY.batch, 'error');
    } finally {
      setRunning(false);
    }
  };

  const runProjectBatch = async () => {
    if (!selectedRecipe || runningRef.current) {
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

      const validation = validateProjectAutomationPlan(selectedBatchProject, selectedRecipe, variables);
      if (!validation.plan) throw new Error(validation.errors.join('\n'));
      const receipt = await submitProjectBatch(projectAutomationSubmission(validation.plan));
      actions.showToast(
        (receipt.status === 'deduped' ? 'Already queued' : 'Queued') + ' “' + selectedRecipe.name + '” for ' + selectedBatchProject.name + '. Open Jobs to track it.',
        'success',
      );
    } catch {
      actions.showToast(FAILURE_COPY.queue, 'error');
    } finally {
      setRunning(false);
    }
  };

  const runVariants = async () => {
    if (!selectedRecipe || runningRef.current) {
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

      const result = await mutationExecutor.runRecipeVariants(selectedRecipe, jobs);

      setLatestReport({
        exportCount: result.exportFiles.length,
        fileName: reportFileName(selectedRecipe.id, 'variants'),
        noteCount: result.notes.length,
        sourceCount: result.processedVariantCount,
        text: automationVariantReportMarkdown(result),
        title: selectedRecipe.name + ' Variants',
      });
      actions?.showToast(...recipeSetFeedback(result.variants.map(variant => variant.result), 'Ran ' + result.processedVariantCount.toString() + ' variants for ' + selectedRecipe.name));
    } catch {
      actions?.showToast(FAILURE_COPY.variants, 'error');
    } finally {
      setRunning(false);
    }
  };

  const selectAiSourceImageFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0] ?? null;

    event.currentTarget.value = '';
    setAiSourceImageFile(file);
    setAiHarnessErrors([]);
  };

  const runAiMockEdit = async () => {
    if (runningRef.current) {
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

      const run = await mutationExecutor.withSession(async (session) => {
        if (aiSourceImageFile && actions) {
          const opened = await actions.openImageFile(aiSourceImageFile, 'open', {
            confirmDiscard: false,
            executionGateAlreadyOwned: true,
          });
          requireAutomationImagePublication(opened);
        }
        const model = OPENAI_AUTOMATION_DEFAULT_MODEL;
        const { runOpenAiAutomationBrowserMockEdit } = await loadOpenAiAutomationBrowser();
        return runOpenAiAutomationBrowserMockEdit({
        createDocument: () => mutationExecutor.createBlankDocumentInSession(session, {
          dpi: 72,
          height: 1080,
          name: 'OpenAI mock instructed edit',
          width: 1080,
        }),
        executeToolCall: (toolCall) => mutationExecutor.executeToolCallInSession(session, toolCall),
        getStatus: currentAutomationStatus,
        hasDocument: () => useEditorStore.getState().document !== null,
        instruction,
        model,
        snapshotComposite: actions?.snapshotComposite,
        });
      });
      const result = run.result;

      await applyAiHarnessRunDetail({
        ...run,
        instruction,
        model: result.model,
        source: 'mock',
        sourceImageName: aiSourceImageFile?.name ?? null,
      });
      actions?.showToast('Mock AI edit ran ' + result.toolCallCount.toString() + ' tool call' + (result.toolCallCount === 1 ? '' : 's'), 'success');
    } catch (error) {
      const errors = [FAILURE_COPY.mockEdit];

      setAiHarnessErrors(errors);
      setAiMockVerification('failed');
      if (!(error instanceof AutomationImageOpenRefusal)) actions?.showToast(FAILURE_COPY.mockEdit, 'error');
    } finally {
      setRunningAiMockEdit(false);
      setRunning(false);
    }
  };

  const runAiMockSmoke = async () => {
    if (runningRef.current) {
      return;
    }

    setRunning(true);
    // Latched before the lazy chunk load so a second press during it is refused.
    const smokeChunk = await loadOpenAiAutomationSmoke().catch((error: unknown) => { setRunning(false); throw error; });
    const instruction = smokeChunk.openAiAutomationSmokeInstruction('denoise');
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
      const run = await mutationExecutor.withSession(async (session) => (await loadOpenAiAutomationBrowser()).runOpenAiAutomationBrowserMockSmoke({
        action: 'denoise',
        createDocument: () => mutationExecutor.createBlankDocumentInSession(session, {
          dpi: 72,
          height: 128,
          name: 'OpenAI mock smoke',
          width: 128,
        }),
        executeToolCall: (toolCall) => mutationExecutor.executeToolCallInSession(session, toolCall),
        getStatus: currentAutomationStatus,
        hasDocument: () => useEditorStore.getState().document !== null,
        instruction,
        model: OPENAI_AUTOMATION_DEFAULT_MODEL,
        snapshotComposite: actions?.snapshotComposite,
      }));
      const result = run.result;

      await applyAiHarnessRunDetail({
        ...run,
        instruction,
        model: result.model,
        source: 'mock',
        sourceImageName: null,
      });
      actions?.showToast('Mock AI smoke ran ' + result.toolCallCount.toString() + ' tool call' + (result.toolCallCount === 1 ? '' : 's'), 'success');
    } catch {
      const errors = [FAILURE_COPY.mockCheck];

      setAiHarnessErrors(errors);
      setAiMockVerification('failed');
      actions?.showToast(FAILURE_COPY.mockCheck, 'error');
    } finally {
      setRunningAiSmoke(false);
      setRunning(false);
    }
  };

  const runAiMockSourceImageSmoke = async () => {
    if (runningRef.current) {
      return;
    }

    setRunning(true);
    // Latched before the lazy chunk load so a second press during it is refused.
    const smokeChunk = await loadOpenAiAutomationSmoke().catch((error: unknown) => { setRunning(false); throw error; });
    const instruction = smokeChunk.openAiAutomationSmokeInstruction('denoise');
    const sourceImage = smokeChunk.openAiAutomationMockSourceImagePayload();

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
      const run = await mutationExecutor.withSession(async (session) => {
      setAiSourceImageFile(file);
      setAiRunSourceImageLabel(file.name);
      const opened = await actions.openImageFile(file, 'open', {
        confirmDiscard: false,
        executionGateAlreadyOwned: true,
      });
      requireAutomationImagePublication(opened);
      const { runOpenAiAutomationBrowserMockSmoke } = await loadOpenAiAutomationBrowser();
      return runOpenAiAutomationBrowserMockSmoke({
        action: 'denoise',
        getStatus: currentAutomationStatus,
        hasDocument: () => useEditorStore.getState().document !== null,
        instruction,
        model: OPENAI_AUTOMATION_DEFAULT_MODEL,
        snapshotComposite: actions.snapshotComposite,
        executeToolCall: (toolCall) => mutationExecutor.executeToolCallInSession(session, toolCall),
      });
      });
      const result = run.result;

      await applyAiHarnessRunDetail({
        ...run,
        instruction,
        model: result.model,
        source: 'mock',
        sourceImageName: file.name,
      });
      actions.showToast('Mock image AI smoke ran ' + result.toolCallCount.toString() + ' tool call' + (result.toolCallCount === 1 ? '' : 's'), 'success');
    } catch (error) {
      const errors = [FAILURE_COPY.mockCheck];

      setAiHarnessErrors(errors);
      setAiMockVerification('failed');
      if (!(error instanceof AutomationImageOpenRefusal)) actions?.showToast(FAILURE_COPY.mockCheck, 'error');
    } finally {
      setRunningAiSmoke(false);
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

  // One latch for every Agent Command: several branches (editor commands,
  // Library project commands, blank documents) await without their own busy
  // state, so a double-click would run them twice. Every return in the body is
  // released by this single `finally`.
  const runAgentCommand = async () => {
    if (runningRef.current) {
      return;
    }

    setRunning(true);
    try {
      await runAgentCommandLatched();
    } finally {
      setRunning(false);
    }
  };

  const runAgentCommandLatched = async () => {
    const parsed = parseAutomationCommandJson(agentCommandText);

    setAgentCommandResult('');

    if (!parsed.command) {
      setAgentCommandErrors(parsed.errors);
      actions?.showToast('Agent command JSON needs fixes before it can run.', 'error');
      return;
    }
    const command = parsed.command;

    if (command.command === 'get-openai-edit-status' || command.command === 'run-openai-edit') {
      const message = 'Browser provider commands were removed. Use deterministic mock automation or the external Node CLI handoff.';

      setAgentCommandErrors([message]);
      actions?.showToast(message, 'error');
      return;
    }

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
      try {
        const result = await mutationExecutor.runEditorCommand(command.request);
        setAgentCommandResult(agentCommandResultText(result));
        const feedback = editorCommandFeedback(result.outcome, result.command.title);
        actions?.showToast(feedback.message, feedback.tone);
      } catch (error) {
        // A refusal is written for the person; anything else may carry internal detail.
        const message = error instanceof EditorCommandRefusalError ? error.reason : FAILURE_COPY.editorCommand;

        setAgentCommandErrors([message]);
        actions?.showToast(message, 'error');
      }
      return;
    }

    if (command.command === 'get-creative-brief-example') {
      setAgentCommandResult(agentCommandResultText(automationCreativeBriefExample()));
      actions?.showToast('Loaded creative brief example for Agent Command', 'success');
      return;
    }

    if (isProjectManagementPanelCommand(command)) {
      try {
        const module = await import('@/ui/automation/shared/automationProjectManagement');
        const result = command.command === 'run-project-selection'
          ? await module.automationProjectSelection(command.request as import('@/lib/automation/recipe/projectManagement').ProjectManagementRequests['run-project-selection'], submitProjectBatch)
          : await module.automationProjectManagement(command.command, command.request, actions, submitProjectMethod);
        setAgentCommandResult(agentCommandResultText(result));
      } catch { setAgentCommandErrors([PROJECT_MANAGEMENT_COPY.commandFailed]); }
      return;
    }

    // Durable Library project group. These run the same shared operations the
    // window API and DOM-event transports use, so the manifest's three-transport
    // declaration for them is real rather than aspirational. They need no open
    // document, so they sit above the hasDocument gate below.
    if (
      command.command === 'list-projects'
      || command.command === 'create-project'
      || command.command === 'update-project-metadata'
      || command.command === 'get-project-analytics'
      || command.command === 'get-project-photo-measurements'
    ) {
      try {
        if (command.command === 'list-projects') {
          setAgentCommandResult(agentCommandResultText(await automationListProjects()));
          actions?.showToast('Listed Library projects for Agent Command', 'success');
          return;
        }

        if (command.command === 'create-project') {
          setAgentCommandResult(agentCommandResultText(await automationCreateProject(command.name)));
          actions?.showToast('Created Library project from Agent Command', 'success');
          return;
        }

        if (command.command === 'update-project-metadata') {
          const summary = await automationUpdateProjectMetadata(command.projectId, {
            ...(command.colorTag === undefined ? {} : { colorTag: command.colorTag }),
            ...(command.notes === undefined ? {} : { notes: command.notes }),
          });

          setAgentCommandResult(agentCommandResultText(summary));
          actions?.showToast('Updated Library project metadata from Agent Command', 'success');
          return;
        }

        if (command.command === 'get-project-photo-measurements') {
          setAgentCommandResult(agentCommandResultText(await automationProjectPhotoMeasurements(command.projectId)));
          return;
        }

        setAgentCommandResult(agentCommandResultText(await automationProjectAnalytics(command.projectId)));
        actions?.showToast('Read Library project analytics for Agent Command', 'success');
      } catch {
        const message = PROJECT_MANAGEMENT_COPY.commandFailed;

        setAgentCommandErrors([message]);
        actions?.showToast(message, 'error');
      }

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
      const status = await mutationExecutor.createBlankDocument(command.document);
      setAgentCommandResult(agentCommandResultText(status));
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

      if (persistCustomAutomationRecipesResult(nextCustomRecipes).status !== 'saved') {
        const message = customRecipeStorageFailure('save', recipe.name);
        setAgentCommandErrors([message]);
        actions?.showToast(message, 'error');
        return;
      }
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
        if (persistCustomAutomationRecipesResult(nextCustomRecipes).status !== 'saved') {
          const message = customRecipeStorageFailure('delete', customRecipes.find((recipe) => recipe.id === command.id)?.name ?? command.id);
          setAgentCommandErrors([message]);
          actions?.showToast(message, 'error');
          return;
        }
        setCustomRecipes(nextCustomRecipes);
        if (selectedRecipeId === command.id) {
          setSelectedRecipeId(BUILT_IN_AUTOMATION_RECIPES[0]?.id ?? nextCustomRecipes[0]?.id ?? '');
        }
      }

      setAgentCommandResult(agentCommandResultText({ deleted, id: command.id, ok: true }));
      actions?.showToast(deleted ? 'Deleted custom recipe from Agent Command' : 'No custom recipe matched Agent Command', deleted ? 'success' : 'error');
      return;
    }

    if (command.command === 'run-local-method') {
      setRunning(true);
      try {
        const { runAutomationLocalMethod } = await import('@/lib/automation/generalImage/methodAutomation');
        setAgentCommandResult(agentCommandResultText(await runAutomationLocalMethod(command.request)));
      } catch { setAgentCommandErrors([LOCAL_METHOD_RUN_FAILURE]); }
      finally { setRunning(false); }
      return;
    }

    if (command.command === 'compile-layer-program' || command.command === 'run-layer-program') {
      setRunning(true);
      try {
        const mod = await import('@/lib/automation/generalImage/layerProgramAutomation');
        const result = command.command === 'compile-layer-program'
          ? await mod.compileAutomationLayerProgram(command.request)
          : await mod.runAutomationLayerProgram(command.request);
        setAgentCommandResult(agentCommandResultText(result));
      } catch { setAgentCommandErrors([LAYER_PROGRAM_RUN_FAILURE]); }
      finally { setRunning(false); }
      return;
    }

    const commandCreatesDocument = command.command === 'create-and-run-recipe-json'
      || command.command === 'create-and-run-recipe-json-variants'
      || command.command === 'open-image-data-url'
      || command.command === 'run-task-pack-by-id'
      || command.command === 'run-openai-mock-edit';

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

        setAiHarnessErrors([]);
        setAiHarnessMetadata(null);
        setAiHarnessResult('');
        setAiHarnessRunSource('mock');
        setAiHarnessRunInstruction(command.instruction.trim());
        setAiRunSourceImageLabel(commandSourceImageName);
        setAiSnapshotLabel('');

        try {
          const run = await mutationExecutor.withSession(async (session) => {
            if (command.sourceImage) {
              if (!actions) throw new Error('Canvas actions are not ready for image import.');
              if (command.document && command.sourceImage.mode === 'place') {
                await mutationExecutor.createBlankDocumentInSession(session, command.document);
              }
              const file = await automationSourceImageFileFromDataUrl(command.sourceImage);
              commandSourceImageName = file.name;
              setAiSourceImageFile(file);
              const opened = await actions.openImageFile(file, command.sourceImage.mode ?? 'open', {
                confirmDiscard: false,
                executionGateAlreadyOwned: true,
              });
              requireAutomationImagePublication(opened);
            } else if (command.document) {
              setAiSourceImageFile(null);
              await mutationExecutor.createBlankDocumentInSession(session, command.document);
            } else {
              setAiSourceImageFile(null);
            }
            const { runOpenAiAutomationBrowserMockEdit } = await loadOpenAiAutomationBrowser();
            return runOpenAiAutomationBrowserMockEdit({
            createDocument: () => mutationExecutor.createBlankDocumentInSession(session, command.document ?? {
              dpi: 72,
              height: 1080,
              name: 'OpenAI mock instructed edit',
              width: 1080,
            }),
            executeToolCall: (toolCall) => mutationExecutor.executeToolCallInSession(session, toolCall),
            getStatus: currentAutomationStatus,
            hasDocument: () => useEditorStore.getState().document !== null,
            includeImageContext: command.includeImageContext,
            instruction: command.instruction,
            maxRounds: command.maxRounds,
            model: command.model ?? OPENAI_AUTOMATION_DEFAULT_MODEL,
            snapshotComposite: actions?.snapshotComposite,
            });
          });
          const result = run.result;

          await applyAiHarnessRunDetail({
            ...run,
            instruction: command.instruction,
            model: result.model,
            source: 'mock',
            sourceImageName: commandSourceImageName || null,
          });
          actions?.showToast('Ran mock OpenAI AI edit from Agent Command', 'success');
        } catch (error) {
          const nextErrors = [FAILURE_COPY.mockEdit];

          setAiHarnessErrors(nextErrors);
          setAgentCommandErrors(nextErrors);
          setAiMockVerification('failed');
          if (!(error instanceof AutomationImageOpenRefusal)) actions?.showToast(FAILURE_COPY.mockEdit, 'error');
        } finally {
          setRunningAiMockEdit(false);
        }

        return;
      }

      if (command.command === 'open-image-data-url') {
        const status = await mutationExecutor.openImageDataUrl(command.image);
        setAgentCommandResult(agentCommandResultText(status));
        actions?.showToast('Opened image from Agent Command', 'success');
        return;
      }

      if (command.command === 'create-and-run-recipe-json' || command.command === 'create-and-run-recipe-json-variants') {
      const recipeParse = parseAutomationRecipeJson(command.json);

        if (!recipeParse.recipe) {
          setAgentCommandErrors(recipeParse.errors);
          actions?.showToast('Agent command recipe needs fixes.', 'error');
          return;
        }

        if (command.command === 'create-and-run-recipe-json') {
          const result = await mutationExecutor.createAndRunRecipeJson(command);

          setLatestReport({
            exportCount: result.exportFiles.length,
            fileName: reportFileName(result.recipeId, 'agent-command-run'),
            noteCount: result.notes.length,
            sourceCount: 1,
            text: automationRunReportMarkdown(result),
            title: result.recipeName + ' Agent Command',
          });
          setAgentCommandResult(agentCommandResultText(result));
          actions?.showToast(...recipeRunFeedback(result, 'Created a document and ran agent command: ' + result.recipeName));
        } else {
          const result = await mutationExecutor.createAndRunRecipeJsonVariants(command);

          setLatestReport({
            exportCount: result.exportFiles.length,
            fileName: reportFileName(result.recipeId, 'agent-command-variants'),
            noteCount: result.notes.length,
            sourceCount: result.processedVariantCount,
            text: automationVariantReportMarkdown(result),
            title: result.recipeName + ' Agent Command Variants',
          });
          setAgentCommandResult(agentCommandResultText(result));
          actions?.showToast(...recipeSetFeedback(result.variants.map(variant => variant.result), 'Created a document and ran ' + result.processedVariantCount.toString() + ' agent command variants'));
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

        const result = await mutationExecutor.runRecipe(recipe, command.variables);

        setLatestReport({
          exportCount: result.exportFiles.length,
          fileName: reportFileName(result.recipeId, 'agent-command-run'),
          noteCount: result.notes.length,
          sourceCount: 1,
          text: automationRunReportMarkdown(result),
          title: result.recipeName + ' Agent Command',
        });
        setAgentCommandResult(agentCommandResultText(result));
        actions?.showToast(...recipeRunFeedback(result, 'Ran agent command: ' + result.recipeName));
        return;
      }

      if (command.command === 'run-recipe-variants-by-id') {
        const recipe = recipes.find((candidate) => candidate.id === command.id);

        if (!recipe) {
          setAgentCommandErrors(['Automation recipe "' + command.id + '" was not found.']);
          actions?.showToast('Agent command recipe id was not found.', 'error');
          return;
        }

        const result = await mutationExecutor.runRecipeVariants(recipe, command.jobs);

        setLatestReport({
          exportCount: result.exportFiles.length,
          fileName: reportFileName(result.recipeId, 'agent-command-variants'),
          noteCount: result.notes.length,
          sourceCount: result.processedVariantCount,
          text: automationVariantReportMarkdown(result),
          title: result.recipeName + ' Agent Command Variants',
        });
        setAgentCommandResult(agentCommandResultText(result));
        actions?.showToast(...recipeSetFeedback(result.variants.map(variant => variant.result), 'Ran ' + result.processedVariantCount.toString() + ' agent command variants'));
        return;
      }

      if (command.command === 'run-project-batch') {
        if (!libraryHydrated) {
          await hydrateLibrary();
        }

        const project = useLibraryStore.getState().projects.find((candidate) => candidate.id === command.projectId);

        if (!project) {
          setAgentCommandErrors(['Library project "' + command.projectId + '" was not found.']);
          actions?.showToast('Agent command project id was not found.', 'error');
          return;
        }

        const recipeParse = parseAutomationRecipeJson(command.recipe);

        if (!recipeParse.recipe) {
          setAgentCommandErrors(recipeParse.errors);
          actions?.showToast('Agent command recipe needs fixes.', 'error');
          return;
        }

        const validation = validateProjectAutomationPlan(project, recipeParse.recipe, command.variables);
        if (!validation.plan) {
          setAgentCommandErrors(validation.errors);
          actions?.showToast('Agent command project plan needs fixes.', 'error');
          return;
        }
        // Pasted agent commands may run after asynchronous AI work. Keep them
        // query-only so they never unexpectedly trigger a native permission UI.
        const receipt = await submitProjectBatch(projectAutomationSubmission(validation.plan, command.idempotencyKey), {
          requestHandlePermission: false,
        });
        setAgentCommandResult(receipt.status === 'deduped'
          ? matchingSavedProjectAutomationJobResult(receipt.jobId)
          : 'Queued project automation job ' + receipt.jobId + '. Open Jobs to track progress and results.');
        actions?.showToast(receipt.status === 'deduped'
          ? MATCHING_SAVED_PROJECT_AUTOMATION_JOB_TOAST
          : 'Queued project automation. Open Jobs to track it.', 'success');
        return;
      }

      if (command.command === 'correct-photo-tone') {
        const result = await mutationExecutor.correctPhotoTone(command.policy);
        setAgentCommandResult(JSON.stringify(result, null, 2));
        return;
      }

      if (command.command === 'run-ai-treatment-artifact') {
        const result = await mutationExecutor.runAiTreatmentArtifact(command.artifact);
        setLatestReport({
          exportCount: result.exportFiles.length,
          fileName: reportFileName(result.recipeId, 'ai-treatment-plan-replay'),
          noteCount: result.notes.length,
          sourceCount: 1,
          text: aiTreatmentPlanReplayReportMarkdown(result, {
            kind: 'ai-treatment-plan-replay',
            planFingerprint: command.artifact.planFingerprint,
          }),
          title: result.recipeName + ' AI Treatment Plan Replay',
        });
        setAgentCommandResult(agentCommandResultText(result));
        actions?.showToast(...recipeRunFeedback(result, 'Replayed AI treatment plan: ' + result.recipeName + '.'));
        return;
      }

      const recipeParse = parseAutomationRecipeJson(command.json);

      if (!recipeParse.recipe) {
        setAgentCommandErrors(recipeParse.errors);
        actions?.showToast('Agent command recipe needs fixes.', 'error');
        return;
      }

      if (command.command === 'run-recipe-json') {
        const result = await mutationExecutor.runRecipe(recipeParse.recipe, command.variables);

        setLatestReport({
          exportCount: result.exportFiles.length,
          fileName: reportFileName(result.recipeId, 'agent-command-run'),
          noteCount: result.notes.length,
          sourceCount: 1,
          text: automationRunReportMarkdown(result),
          title: result.recipeName + ' Agent Command',
        });
        setAgentCommandResult(agentCommandResultText(result));
        actions?.showToast(...recipeRunFeedback(result, 'Ran agent command: ' + result.recipeName));
      } else {
        const result = await mutationExecutor.runRecipeVariants(recipeParse.recipe, command.jobs);

        setLatestReport({
          exportCount: result.exportFiles.length,
          fileName: reportFileName(result.recipeId, 'agent-command-variants'),
          noteCount: result.notes.length,
          sourceCount: result.processedVariantCount,
          text: automationVariantReportMarkdown(result),
          title: result.recipeName + ' Agent Command Variants',
        });
        setAgentCommandResult(agentCommandResultText(result));
        actions?.showToast(...recipeSetFeedback(result.variants.map(variant => variant.result), 'Ran ' + result.processedVariantCount.toString() + ' agent command variants'));
      }
    } catch (error) {
      const message = FAILURE_COPY.agentCommand;

      setAgentCommandErrors([message]);
      if (!(error instanceof AutomationImageOpenRefusal)) actions?.showToast(message, 'error');
    } finally {
      setRunning(false);
    }
  };

  /**
   * The Run gesture, plus the one place an external arrival's outcome may be
   * reported back to the dev companion.
   *
   * Attribution is decided *before* the run, from the arrival that is loaded,
   * still parked, and still verbatim in the textarea — never from a lingering
   * "an arrival was loaded once" flag. It is re-checked after the run: if any
   * other gesture touched the result pane meanwhile, or the run produced no
   * outcome of its own, nothing is reported. The run path itself is untouched:
   * no gesture is synthesized and none is skipped.
   */
  const runAgentCommandGesture = async () => {
    const gesture = (agentCommandGestureRef.current += 1);
    const attribution = __LOCAL_MCP_INBOX__
      ? mcpInboxRunAttributionV1({
        arrivals: mcpArrivals,
        commandText: agentCommandText,
        loaded: mcpLoadedArrival,
      })
      : null;

    await runAgentCommand();

    if (attribution === null || agentCommandGestureRef.current !== gesture) return;

    const resultText = agentCommandResultRef.current.length > 0
      ? agentCommandResultRef.current
      : agentCommandErrorsRef.current.join('\n');
    // A run that produced neither a result nor an error reported nothing to the
    // operator either. Leave the arrival parked rather than inventing an
    // outcome for it.
    if (resultText.length === 0) return;

    setMcpLoadedArrival(null);
    reportMcpArrival(attribution.id, 'completed', resultText);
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
    const result = await mutationExecutor.runTaskPack(pack.id);

    if (pack.command.command === 'create-and-run-recipe-json') {
      const runResult = result as Awaited<ReturnType<typeof mutationExecutor.runRecipe>>;

      setLatestReport({
        exportCount: runResult.exportFiles.length,
        fileName: reportFileName(runResult.recipeId, 'task-pack-run'),
        noteCount: runResult.notes.length,
        sourceCount: 1,
        text: automationRunReportMarkdown(runResult),
        title: runResult.recipeName + ' Task Pack',
      });
      setAgentCommandResult(agentCommandResultText(runResult));
      actions?.showToast(...recipeRunFeedback(runResult, 'Ran task pack: ' + pack.title));

      return result;
    }

    const variantResult = result as Awaited<ReturnType<typeof mutationExecutor.runRecipeVariants>>;

    setLatestReport({
      exportCount: variantResult.exportFiles.length,
      fileName: reportFileName(variantResult.recipeId, 'task-pack-variants'),
      noteCount: variantResult.notes.length,
      sourceCount: variantResult.processedVariantCount,
      text: automationVariantReportMarkdown(variantResult),
      title: variantResult.recipeName + ' Task Pack Variants',
    });
    setAgentCommandResult(agentCommandResultText(variantResult));
    actions?.showToast(...recipeSetFeedback(variantResult.variants.map(variant => variant.result), 'Ran task pack variants: ' + pack.title));

    return result;
  };
  const runTaskPack = async (pack: AutomationDesignerLoopTaskPack) => {
    if (runningRef.current) {
      return;
    }

    setAgentCommandErrors([]);
    setRunning(true);

    try {
      await executeTaskPack(pack);
    } catch {
      actions?.showToast(FAILURE_COPY.taskPack, 'error');
    } finally {
      setRunning(false);
    }
  };

  const buildCreativeBriefJobSheet = (toast = true): string | null => {
    let parsedJson: unknown;

    try {
      parsedJson = JSON.parse(creativeBriefText);
    } catch {
      const message = FAILURE_COPY.brief;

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
    } catch {
      const message = FAILURE_COPY.brief;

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
      .then(() => actions?.showToast('Copied ' + latestReport.title + ' report.', 'success'))
      .catch((error: unknown) => actions?.showToast(clipboardErrorMessage(error, 'Could not copy ' + latestReport.title + ' report.'), 'error'));
  };
  const downloadLatestReport = () => {
    if (!latestReport) {
      return;
    }

    saveTextFile(latestReport.fileName, latestReport.text);
    actions?.showToast('Downloaded ' + latestReport.title + ' report.', 'success');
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

    if (persistCustomAutomationRecipesResult(nextCustomRecipes).status !== 'saved') {
      const message = customRecipeStorageFailure('save', recipe.name);
      setImportErrors([message]);
      actions?.showToast(message, 'error');
      return;
    }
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

    if (persistCustomAutomationRecipesResult(nextCustomRecipes).status !== 'saved') {
      actions?.showToast(customRecipeStorageFailure('delete', selectedRecipe.name), 'error');
      return;
    }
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
      + countNoun(AUTOMATION_BROWSER_API_METHODS.length, 'method')
      + ', '
      + countNoun(AUTOMATION_EVENT_COMMANDS.length, 'command')
      + ', '
      + countNoun(recipes.length, 'recipe')
      + '.';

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
      {agentRunAvailable ? (
        <div>
          <button
            className="focus-ring flex min-h-11 w-full items-center gap-2.5 rounded-floating bg-control-fill p-3 text-left text-[13px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-control-fill-hover disabled:cursor-not-allowed disabled:opacity-50"
            data-agent-run-panel-opener="true"
            onClick={() => { openAskEntry(__AGENT_RUNS__); }}
            disabled={legacyRunActive}
            title={legacyRunActive ? ASK_ENTRY_COPY.legacyBusy : undefined}
            type="button"
          >
            <DialogIconTile icon={Bot} tone="ask" />
            <span className="min-w-0">
              <span className="block">{ASK_ENTRY_COPY.open}</span>
              <span className="block text-[11px] font-normal leading-4 text-muted">
                {ASK_ENTRY_COPY.description}
              </span>
            </span>
          </button>
        </div>
      ) : null}

      <div className="rounded-floating bg-control-fill p-3">
        <span className={'mb-1.5 block ' + DIALOG_SECTION_LABEL_CLASS} id="automation-recipe-select">Recipe</span>
        <Select
          className="h-9 w-full text-[12px] [&>span]:truncate [&>svg]:shrink-0"
          label="Recipe"
          onChange={setSelectedRecipeId}
          options={recipes.map((recipe) => ({
            label: recipe.name + (customRecipeIds.has(recipe.id) ? ' (Custom)' : ''),
            value: recipe.id,
          }))}
          value={selectedRecipe.id}
        />
        <div className="mb-2 mt-2 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="numeric text-[11px] text-muted" data-automation-recipe-stats="ready">
              {automationRecipeStatsLine(stats)}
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

        <div className="flex flex-wrap gap-1 text-[11px] text-muted">
          {selectedRecipe.tags.map((tag) => <span className="rounded-full bg-elevated px-2 py-0.5" key={tag}>{tag}</span>)}
        </div>
        <div className="mt-1.5 text-[11px] leading-4 text-muted">{selectedRecipe.description}</div>
        <div className="mt-2">
          <DialogDetails summary="Review Recipe Steps">
            <DialogChecklist
              facts={selectedRecipe.steps.map((step, index) => ({ label: automationRecipeStepLabel(step), value: (index + 1).toString() }))}
              label="Recipe steps"
            />
          </DialogDetails>
        </div>
      </div>

      {parameterIds.length > 0 ? (
        <div
          className="rounded-floating bg-control-fill p-3"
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
            className="h-24 w-full resize-none rounded bg-inset p-2 text-[11px] leading-4 focus-ring text-secondary outline-none placeholder:text-muted"
            onChange={(event) => {
              setParameterText(event.currentTarget.value);
              setParameterErrors([]);
            }}
            value={parameterText}
          />
          {parameterErrors.length > 0 ? (
            <div aria-live="polite" role="alert" className="mt-2 rounded bg-danger-surface p-2 text-[11px] leading-4 text-primary">
              {parameterErrors.slice(0, 3).map((error) => (
                <div key={error}>{error}</div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {parameterIds.length > 0 ? (
        <div data-automation-variant-queue="ready">
          <DialogDetails summary="Run Multiple Variants">
          <div className="mb-1.5 text-[11px] leading-4 text-muted">Run one recipe across multiple parameter sets</div>
          <textarea
            aria-label="Automation variant queue"
            className="h-28 w-full resize-none rounded bg-inset p-2 text-[11px] leading-4 focus-ring text-secondary outline-none placeholder:text-muted"
            onChange={(event) => {
              setVariantQueueText(event.currentTarget.value);
              setVariantQueueErrors([]);
            }}
            value={variantQueueText}
          />
          {variantQueueErrors.length > 0 ? (
            <div aria-live="polite" role="alert" className="mt-2 rounded bg-danger-surface p-2 text-[11px] leading-4 text-primary">
              {variantQueueErrors.slice(0, 3).map((error) => (
                <div key={error}>{error}</div>
              ))}
            </div>
          ) : null}
          <button
            className="btn btn-quiet focus-ring mo-press mt-1.5 inline-flex h-8 w-full items-center justify-center gap-1.5 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
            aria-describedby={!automationExecution.available ? 'automation-execution-unavailable' : undefined}
            aria-disabled={!automationExecution.available || !hasDocument || running}
            disabled={!automationExecution.available || !hasDocument}
            onClick={() => { if (!runningRef.current) void runVariants(); }}
            type="button"
          >
            <Play aria-hidden="true" className="h-3.5 w-3.5" />
            <span className="truncate">Run Variants</span>
          </button>
          </DialogDetails>
        </div>
      ) : null}

      <div>
        <button
          className={DIALOG_SUBMIT_BUTTON_CLASS + ' inline-flex w-full min-w-0 items-center justify-center gap-1.5'}
          aria-describedby={!automationExecution.available ? 'automation-execution-unavailable' : undefined}
          aria-disabled={!automationExecution.available || !hasDocument || running}
          disabled={!automationExecution.available || !hasDocument}
          onClick={() => { if (!runningRef.current) void runRecipe(); }}
          type="button"
        >
          <Play aria-hidden="true" className="h-3.5 w-3.5" />
          <span className="truncate">{running ? 'Running' : 'Run'}</span>
        </button>
      </div>

      {!automationExecution.available ? <p className="rounded bg-warn-surface p-2 text-[11px] leading-4 text-primary" id="automation-execution-unavailable">{AUTOMATION_EXECUTION_UNAVAILABLE_MESSAGE}</p> : null}

      {latestReport ? <AutomationLatestReport onCopy={copyLatestReport} onDownload={downloadLatestReport} report={latestReport} /> : null}

      <div
        className="rounded-floating bg-control-fill p-3"
        data-automation-batch="ready"
        data-automation-batch-project={batchSource === 'project' && selectedBatchProject ? selectedBatchProject.id : ''}
        data-automation-batch-project-count={batchProjectDocumentCount}
        data-automation-batch-source={batchSource}
      >
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className={'truncate ' + DIALOG_SECTION_LABEL_CLASS}>Batch</div>
            <div className="numeric mt-0.5 text-[11px] text-muted">
              {batchSource === 'project'
                ? (selectedBatchProject
                  ? batchProjectDocumentCount.toString() + ' project document' + (batchProjectDocumentCount === 1 ? '' : 's')
                  : 'No project selected')
                : (batchFiles.length === 0 ? 'No source files' : countNoun(batchFiles.length, 'source file'))}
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
                  'focus-ring inline-flex h-7 min-w-0 items-center justify-center rounded px-2 text-[12px] transition-colors duration-150 ease-pro '
                  + (batchSource === source
                    ? 'bg-accent-surface font-medium text-primary'
                    : 'text-secondary hover:bg-hover hover:text-primary')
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
            <div className="mb-1.5" data-automation-batch-project-select="ready">
              <Select
                className="h-8 w-full text-[12px] text-secondary [&>span]:truncate [&>svg]:shrink-0"
                label="Batch project"
                onChange={(next) => {
                  if (libraryProjects.some((project) => project.id === next)) setBatchProjectId(next);
                }}
                options={libraryProjects.length === 0
                  ? [{ label: 'No saved projects', value: NO_SAVED_PROJECTS_VALUE }]
                  : libraryProjects.map((project) => ({
                      label: project.name + ' (' + project.documents.length.toString() + ')',
                      value: project.id,
                    }))}
                value={libraryProjects.length === 0 ? NO_SAVED_PROJECTS_VALUE : batchProjectId}
              />
            </div>
            <div className="mb-1.5 text-[11px] leading-4 text-muted">
              Project runs continue locally in Jobs. Snapshot documents run as flattened PNGs; file-handle documents re-open losslessly.
            </div>
            <button
              className="btn btn-quiet focus-ring mo-press inline-flex h-8 w-full min-w-0 items-center justify-center gap-1.5 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
              data-automation-batch-run-project="ready"
              aria-describedby={!automationExecution.available ? 'automation-execution-unavailable' : undefined}
              aria-disabled={!automationExecution.available || batchProjectDocumentCount === 0 || running}
              disabled={!automationExecution.available || batchProjectDocumentCount === 0}
              onClick={() => { if (!runningRef.current) void runProjectBatch(); }}
              type="button"
            >
              <Play aria-hidden="true" className="h-3.5 w-3.5" />
              <span className="truncate">Queue Project Batch</span>
            </button>
          </>
        ) : (
          <div className="grid grid-cols-2 gap-1.5">
            <button
              className="btn btn-quiet focus-ring mo-press inline-flex min-h-8 min-w-0 items-center justify-center gap-1.5 rounded bg-button-fill px-2.5 py-1 text-center text-[12px] font-medium leading-4 text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
              onClick={() => batchInputRef.current?.click()}
              type="button"
            >
              <Upload aria-hidden="true" className="h-3.5 w-3.5" />
              <span className="truncate">Choose</span>
            </button>
            <button
              className="btn btn-quiet focus-ring mo-press inline-flex min-h-8 min-w-0 items-center justify-center gap-1.5 rounded bg-button-fill px-2.5 py-1 text-center text-[12px] font-medium leading-4 text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
              data-automation-batch-run-picked="ready"
              aria-describedby={!automationExecution.available ? 'automation-execution-unavailable' : undefined}
              aria-disabled={!automationExecution.available || batchFiles.length === 0 || running}
              disabled={!automationExecution.available || batchFiles.length === 0}
              onClick={() => { if (!runningRef.current) void runBatch(); }}
              type="button"
            >
              <Play aria-hidden="true" className="h-3.5 w-3.5" />
              <span className="truncate">Run Batch</span>
            </button>
          </div>
        )}
      </div>

      <div data-automation-developer-integrations="ready">
        <DialogDetails summary="Developer &amp; Agent Integrations">
        <div className="space-y-3">
      <div className={DIALOG_SECTION_LABEL_CLASS} data-automation-integrations-section="recipe-files">Recipe files</div>
      <div className="grid grid-cols-1 gap-1.5" data-automation-agent-playbook="ready">
        <Tooltip content="Copy recipe JSON" side="top">
          <button
            className="focus-ring inline-flex min-h-8 w-full min-w-0 items-center justify-start gap-2 rounded bg-inset px-2.5 py-1 text-left text-[12px] leading-4 text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
            data-automation-recipe-file="copy-json"
            onClick={copyRecipeJson}
            type="button"
          >
            <Clipboard aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0 truncate whitespace-nowrap">Copy JSON</span>
          </button>
        </Tooltip>
        <Tooltip content="Download recipe JSON" side="top">
          <button
            className="focus-ring inline-flex min-h-8 w-full min-w-0 items-center justify-start gap-2 rounded bg-inset px-2.5 py-1 text-left text-[12px] leading-4 text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
            data-automation-recipe-file="recipe-file"
            onClick={downloadRecipe}
            type="button"
          >
            <FileJson aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0 truncate whitespace-nowrap">Download JSON</span>
          </button>
        </Tooltip>
        <Tooltip content="Download LLM tool manifest" side="top">
          <button
            className="focus-ring inline-flex min-h-8 w-full min-w-0 items-center justify-start gap-2 rounded bg-inset px-2.5 py-1 text-left text-[12px] leading-4 text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
            data-automation-recipe-file="tool-manifest"
            onClick={downloadLlmManifest}
            type="button"
          >
            <Download aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0 truncate whitespace-nowrap">Download manifest</span>
          </button>
        </Tooltip>
        <Tooltip content="Download agent playbook" side="top">
          <button
            className="focus-ring inline-flex min-h-8 w-full min-w-0 items-center justify-start gap-2 rounded bg-inset px-2.5 py-1 text-left text-[12px] leading-4 text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
            data-automation-recipe-file="playbook"
            onClick={downloadAgentPlaybook}
            type="button"
          >
            <FileText aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0 truncate whitespace-nowrap">Download playbook</span>
          </button>
        </Tooltip>
      </div>
      <div className="rounded-floating bg-control-fill p-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="truncate text-[12px] font-medium text-primary">Import Recipe</div>
            <div className="numeric mt-0.5 text-[11px] text-muted">
              {customRecipes.length === 0 ? 'No custom recipes' : countNoun(customRecipes.length, 'custom recipe')}
            </div>
          </div>
          <Bot aria-hidden="true" className="h-4 w-4 shrink-0 text-accent" />
        </div>
        <textarea
          aria-label="Import recipe JSON"
          className="h-24 w-full resize-none rounded bg-inset p-2 text-[11px] leading-4 focus-ring text-secondary outline-none placeholder:text-muted"
          onChange={(event) => {
            setImportText(event.currentTarget.value);
            setImportErrors([]);
          }}
          placeholder="{ &quot;id&quot;: &quot;client-launch-square&quot;, &quot;name&quot;: &quot;Client Launch Square&quot;, … }"
          value={importText}
        />
        {importErrors.length > 0 ? (
          <div aria-live="polite" role="alert" className="mt-2 rounded bg-danger-surface p-2 text-[11px] leading-4 text-primary">
            {importErrors.slice(0, 3).map((error) => (
              <div key={error}>{error}</div>
            ))}
          </div>
        ) : null}
        <button
          className="btn btn-quiet focus-ring mo-press mt-1.5 inline-flex h-8 w-full items-center justify-center gap-1.5 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
          disabled={importText.trim().length === 0}
          onClick={saveImportedRecipe}
          type="button"
        >
          <Save aria-hidden="true" className="h-3.5 w-3.5" />
          <span>Validate and Save</span>
        </button>
      </div>

      <div className={DIALOG_SECTION_LABEL_CLASS} data-automation-integrations-section="plan-jobs">Plan jobs</div>
      <div
        className="rounded-floating bg-control-fill p-3"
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
          className="h-32 w-full resize-none rounded bg-inset p-2 text-[11px] leading-4 focus-ring text-secondary outline-none placeholder:text-muted"
          onChange={(event) => {
            setCreativeBriefText(event.currentTarget.value);
            setCreativeBriefErrors([]);
          }}
          value={creativeBriefText}
        />
        {creativeBriefErrors.length > 0 ? (
          <div className="mt-2 rounded bg-danger-surface p-2 text-[11px] leading-4 text-primary">
            {creativeBriefErrors.slice(0, 3).map((error) => (
              <div key={error}>{error}</div>
            ))}
          </div>
        ) : null}
        <div className="mt-1.5 grid grid-cols-2 gap-1.5">
          <button
            className="focus-ring inline-flex min-h-8 min-w-0 items-center justify-center gap-1.5 rounded bg-inset px-2 py-1 text-center text-[12px] leading-4 text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
            onClick={loadCreativeBriefExample}
            type="button"
          >
            <FileJson aria-hidden="true" className="h-3.5 w-3.5" />
            <span className="truncate">Example</span>
          </button>
          <button
            className="focus-ring inline-flex min-h-8 min-w-0 items-center justify-center gap-1.5 rounded bg-inset px-2 py-1 text-center text-[12px] leading-4 text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-45 aria-disabled:cursor-not-allowed aria-disabled:opacity-45"
            onClick={() => buildCreativeBriefJobSheet()}
            type="button"
          >
            <WandSparkles aria-hidden="true" className="h-3.5 w-3.5" />
            <span className="truncate">Plan</span>
          </button>
          <button
            className="focus-ring inline-flex min-h-8 min-w-0 items-center justify-center gap-1.5 rounded bg-inset px-2 py-1 text-center text-[12px] leading-4 text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
            onClick={copyCreativeBriefJobSheet}
            type="button"
          >
            <Clipboard aria-hidden="true" className="h-3.5 w-3.5" />
            <span className="truncate">Copy Sheet</span>
          </button>
          <button
            className="focus-ring inline-flex min-h-8 min-w-0 items-center justify-center gap-1.5 rounded bg-inset px-2 py-1 text-center text-[12px] leading-4 text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
            onClick={downloadCreativeBriefJobSheet}
            type="button"
          >
            <Download aria-hidden="true" className="h-3.5 w-3.5" />
            <span className="truncate">Download</span>
          </button>
        </div>
        <button
          className="focus-ring mt-1.5 inline-flex h-8 w-full items-center justify-center gap-1.5 rounded bg-inset px-2 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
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
                className="numeric mt-1.5 rounded bg-inset px-2 py-1.5 text-[11px] text-muted"
                data-automation-creative-brief-summary={creativeBriefSummary}
              >
                {creativeBriefSummary}
              </div>
            ) : null}
            <textarea
              aria-label="Automation planned job sheet"
              className="mt-1.5 h-28 w-full resize-none rounded bg-inset p-2 text-[11px] leading-4 focus-ring text-secondary outline-none"
              data-automation-creative-brief-result="ready"
              readOnly
              value={creativeBriefResult}
            />
          </>
        ) : null}
      </div>

      <div
        className="rounded-floating bg-control-fill p-3"
        data-automation-task-pack-count={AUTOMATION_DESIGNER_LOOP_TASK_PACKS.length}
        data-automation-task-packs="ready"
      >
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="truncate text-[12px] font-medium text-primary">Designer Loop Packs</div>
            <div className="numeric mt-0.5 text-[11px] text-muted">
              {countNoun(AUTOMATION_DESIGNER_LOOP_TASK_PACKS.length, 'ready agent command')}
            </div>
          </div>
          <WandSparkles aria-hidden="true" className="h-4 w-4 shrink-0 text-accent" />
        </div>
        <div className="grid gap-1.5">
          {AUTOMATION_DESIGNER_LOOP_TASK_PACKS.map((pack) => (
            <div
              className="rounded bg-inset p-2"
              data-automation-task-pack-id={pack.id}
              data-automation-task-pack-loop={pack.loop}
              key={pack.id}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-[12px] font-medium text-primary">{pack.title}</div>
                  <div className="mt-0.5 text-[11px] leading-4 text-muted">{pack.task}</div>
                </div>
                <span className="numeric shrink-0 rounded-full bg-elevated px-2 py-0.5 text-[11px] text-muted">
                  {pack.command.command === 'create-and-run-recipe-json-variants' ? pack.command.payload.jobs.length.toString() + ' jobs' : '1 job'}
                </span>
              </div>
              <div className="mt-1.5 grid grid-cols-3 gap-1.5">
                <button
                  className="btn btn-quiet focus-ring mo-press inline-flex min-h-8 min-w-0 items-center justify-center gap-1.5 rounded bg-button-fill px-2.5 py-1 text-center text-[12px] font-medium leading-4 text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
                  aria-disabled={running}
                  onClick={() => { if (!runningRef.current) void runTaskPack(pack); }}
                  type="button"
                >
                  <Play aria-hidden="true" className="h-3.5 w-3.5" />
                  <span className="truncate">Run</span>
                </button>
                <button
                  className="btn btn-quiet focus-ring mo-press inline-flex min-h-8 min-w-0 items-center justify-center gap-1.5 rounded bg-button-fill px-2.5 py-1 text-center text-[12px] font-medium leading-4 text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
                  onClick={() => loadTaskPackCommand(pack)}
                  type="button"
                >
                  <FileJson aria-hidden="true" className="h-3.5 w-3.5" />
                  <span className="truncate">Load</span>
                </button>
                <button
                  className="btn btn-quiet focus-ring mo-press inline-flex min-h-8 min-w-0 items-center justify-center gap-1.5 rounded bg-button-fill px-2.5 py-1 text-center text-[12px] font-medium leading-4 text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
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

      <div className={DIALOG_SECTION_LABEL_CLASS} data-automation-integrations-section="test-and-bridge">Test and bridge</div>
      <div
        className="rounded-floating bg-control-fill p-3"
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
              'numeric inline-flex h-6 shrink-0 items-center rounded-full px-2.5 text-[12px] font-medium',
              bridgeHealth.status === 'offline'
                ? 'bg-danger-surface text-danger'
                : 'bg-accent-surface text-primary',
            ].join(' ')}
          >
            {bridgeHealth.status}
          </span>
        </div>

        <div className="grid gap-1">
          {bridgeHealth.checks.map((check) => (
            <div className="flex items-center justify-between gap-2 rounded bg-inset px-2 py-1.5 text-[11px]" key={check.id}>
              <span className="flex min-w-0 items-center gap-1.5">
                {check.ok ? (
                  <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-accent" />
                ) : (
                  <Radio aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted" />
                )}
                <span className="min-w-0 leading-4 text-secondary">{check.label}</span>
              </span>
              <span className="numeric min-w-0 break-words text-right text-muted">{check.detail}</span>
            </div>
          ))}
        </div>

        <button
          className="focus-ring mt-1.5 inline-flex h-8 w-full items-center justify-center gap-1.5 rounded bg-inset px-2 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
          onClick={runBridgeSelfTest}
          type="button"
        >
          <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5" />
          <span>Run Self-Test</span>
        </button>
        {bridgeSelfTestResult ? (
          <div className="mt-1.5 rounded bg-inset px-2 py-1.5 text-[11px] leading-4 text-secondary">
            {bridgeSelfTestResult}
          </div>
        ) : null}
      </div>

      <div
        className="rounded-floating bg-control-fill p-3"
        data-automation-openai-harness="ready"
        data-automation-openai-key="disabled"
        data-automation-openai-model={OPENAI_AUTOMATION_DEFAULT_MODEL}
        data-automation-openai-mock-verification={aiMockVerification}
        data-automation-openai-report-status={aiHarnessReportStatus}
        data-automation-openai-run-source-image-name={aiRunSourceImageLabel}
        data-automation-openai-snapshot={aiSnapshotLabel ? 'attached' : hasDocument ? 'available' : 'none'}
        data-automation-openai-source-file={aiSourceImageFile ? 'selected' : 'none'}
        data-automation-openai-source-file-name={aiSourceImageFile?.name ?? ''}
      >
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="truncate text-[12px] font-medium text-primary">AI Edit</div>
            <div className="mt-0.5 text-[11px] text-muted">Deterministic local image-edit automation</div>
          </div>
          <WandSparkles aria-hidden="true" className="h-4 w-4 shrink-0 text-accent" />
        </div>
        <textarea
          aria-label="AI edit instruction"
          className="h-24 w-full resize-none rounded bg-inset p-2 text-[11px] leading-4 focus-ring text-secondary outline-none placeholder:text-muted"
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
          <div className="flex min-w-0 items-center gap-1 rounded bg-inset px-2 py-1.5 text-[11px] leading-5 text-secondary">
            <span className="shrink-0 text-muted">Source</span>
            <span className="min-w-0 truncate text-secondary">
              {aiSourceImageFile ? aiSourceImageFile.name : 'Current document'}
            </span>
          </div>
          <button
            aria-label="Choose OpenAI source image"
            className="btn btn-quiet focus-ring mo-press inline-flex h-8 min-w-0 items-center justify-center gap-1.5 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
            data-automation-openai-source-file-button="ready"
            aria-disabled={running}
            onClick={() => { if (!runningRef.current) aiSourceInputRef.current?.click(); }}
            type="button"
          >
            <Upload aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Choose</span>
          </button>
          <Tooltip content="Clear source image" side="top">
            <button
              aria-label="Clear OpenAI source image"
              className="btn btn-quiet focus-ring mo-press inline-flex h-8 min-w-0 items-center justify-center rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
              data-automation-openai-source-file-clear="ready"
              aria-disabled={running}
              disabled={!aiSourceImageFile}
              onClick={() => { if (!runningRef.current) setAiSourceImageFile(null); }}
              type="button"
            >
              <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
            </button>
          </Tooltip>
        </div>
        <div className="mt-1.5 rounded bg-inset p-2 text-[11px] leading-4 text-secondary" data-automation-external-llm-handoff="ready">
          <div className="font-medium text-primary">External LLM Handoff</div>
          <div className="mt-0.5">Copy or download the manifest and prompt, then run the Node CLI. It defaults to deterministic mock mode; live use requires <code>--live --allow-remote-content</code> and defaults to Gemini from your local Keychain helper.</div>
        </div>
        <div
          className="mt-2 grid grid-cols-2 gap-3 border-y border-hairline py-1.5 text-[11px] leading-4"
          data-automation-openai-verification="ready"
        >
          <div className="min-w-0">
            <span className="text-muted">Mock</span>
            <span className={'ml-1 font-medium ' + aiVerificationBadgeClass(aiMockVerification)}>
              {openAiAutomationVerificationText(aiMockVerification)}
            </span>
          </div>
          <div className="min-w-0"><span className="text-muted">Provider</span><span className="ml-1 font-medium text-secondary">External only</span></div>
        </div>
        {aiHarnessErrors.length > 0 ? (
          <div className="mt-2 rounded bg-danger-surface p-2 text-[11px] leading-4 text-primary">
            {aiHarnessErrors.slice(0, 3).map((error) => (
              <div key={error}>{error}</div>
            ))}
          </div>
        ) : null}
        <div className="mt-1.5 grid grid-cols-3 gap-1.5">
          <button
            aria-label="Run OpenAI mock edit"
            className="btn btn-quiet focus-ring mo-press inline-flex h-8 min-w-0 items-center justify-center gap-1.5 rounded bg-button-fill px-2 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
            data-automation-openai-mock-edit="ready"
            data-automation-openai-mock-edit-state={runningAiMockEdit ? 'running' : 'idle'}
            aria-disabled={running}
            disabled={aiInstructionText.trim().length === 0}
            onClick={() => {
              if (!runningRef.current) void runAiMockEdit();
            }}
            type="button"
          >
            <Bot aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{runningAiMockEdit ? 'Running' : 'Mock Run'}</span>
          </button>
          <button
            aria-label="Run OpenAI mock smoke"
            className="btn btn-quiet focus-ring mo-press inline-flex h-8 min-w-0 items-center justify-center gap-1.5 rounded bg-button-fill px-2 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
            data-automation-openai-mock-smoke="ready"
            data-automation-openai-mock-smoke-state={runningAiSmoke ? 'running' : 'idle'}
            aria-disabled={running}
            onClick={() => {
              if (!runningRef.current) void runAiMockSmoke();
            }}
            type="button"
          >
            <Radio aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{runningAiSmoke ? 'Running Mock' : 'Mock Smoke'}</span>
          </button>
          <button
            aria-label="Run OpenAI mock source image smoke"
            className="btn btn-quiet focus-ring mo-press inline-flex h-8 min-w-0 items-center justify-center gap-1.5 rounded bg-button-fill px-2 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
            data-automation-openai-mock-source-smoke="ready"
            data-automation-openai-mock-source-smoke-state={runningAiSmoke ? 'running' : 'idle'}
            aria-disabled={running}
            onClick={() => {
              if (!runningRef.current) void runAiMockSourceImageSmoke();
            }}
            type="button"
          >
            <Upload aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{runningAiSmoke ? 'Running Image' : 'Mock Image'}</span>
          </button>
        </div>
        {aiHarnessResult ? (
          <textarea
            aria-label="AI edit harness result"
            className="mt-1.5 h-28 w-full resize-none rounded bg-inset p-2 text-[11px] leading-4 focus-ring text-secondary outline-none"
            data-automation-openai-harness-result="ready"
            readOnly
            value={aiHarnessResult}
          />
        ) : null}
        {aiHarnessReportText ? (
          <>
            <div className="mt-1.5 grid grid-cols-2 gap-1.5">
              <button
                aria-label="Copy Report, the AI edit report"
                className="btn btn-quiet focus-ring mo-press inline-flex h-8 min-w-0 items-center justify-center gap-1.5 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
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
                aria-label="Download Report, the AI edit report"
                className="btn btn-quiet focus-ring mo-press inline-flex h-8 min-w-0 items-center justify-center gap-1.5 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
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

      <div className={DIALOG_SECTION_LABEL_CLASS} data-automation-integrations-section="agent-commands">Agent commands</div>
      <div
        className="rounded-floating bg-control-fill p-3"
        data-automation-agent-command="ready"
      >
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="truncate text-[12px] font-medium text-primary">Agent Command</div>
            <div className="mt-0.5 text-[11px] text-muted">Paste a bridge-compatible command JSON and run it visibly</div>
          </div>
          <Bot aria-hidden="true" className="h-4 w-4 shrink-0 text-accent" />
        </div>
        {__LOCAL_MCP_INBOX__ && mcpArrivals.length > 0 ? (
          <div className="mb-2 rounded bg-inset p-2" data-automation-mcp-inbox="ready">
            <div className="mb-1.5 flex items-center gap-1.5">
              <Radio aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-accent" />
              <div className="truncate text-[11px] font-medium text-primary">External · MCP</div>
            </div>
            <div className="text-[11px] leading-4 text-muted">
              Submitted by an external agent on this device. Nothing runs until you load and run it
            </div>
            <div className="mt-1.5 flex flex-col gap-1.5">
              {mcpInboxArrivalViewsV1(mcpArrivals).map((arrival) => (
                <div className="rounded-floating bg-control-fill p-3" key={arrival.id}>
                  <div className="flex items-baseline justify-between gap-2">
                    <div className="truncate text-[11px] font-medium text-primary">{arrival.command}</div>
                    <div className="numeric shrink-0 text-[11px] text-muted">{arrival.expiresInLabel}</div>
                  </div>
                  <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                    <button
                      className="focus-ring inline-flex h-7 min-w-0 items-center justify-center gap-1.5 rounded bg-inset px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                      onClick={() => {
                        agentCommandGestureRef.current += 1;
                        setAgentCommandText(arrival.commandJson);
                        setAgentCommandErrors([]);
                        setAgentCommandResult('');
                        setMcpLoadedArrival({ commandJson: arrival.commandJson, id: arrival.id });
                      }}
                      type="button"
                    >
                      <Upload aria-hidden="true" className="h-3.5 w-3.5" />
                      <span className="truncate">Load Into Agent Command</span>
                    </button>
                    <button
                      className="focus-ring inline-flex h-7 min-w-0 items-center justify-center gap-1.5 rounded bg-inset px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
                      onClick={() => {
                        agentCommandGestureRef.current += 1;
                        if (mcpLoadedArrival?.id === arrival.id) setMcpLoadedArrival(null);
                        reportMcpArrival(arrival.id, 'dismissed');
                      }}
                      type="button"
                    >
                      <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
                      <span className="truncate">Dismiss</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}
        <textarea
          aria-label="Automation agent command"
          className="h-32 w-full resize-none rounded bg-inset p-2 text-[11px] leading-4 focus-ring text-secondary outline-none placeholder:text-muted"
          onChange={(event) => {
            const nextText = event.currentTarget.value;

            setAgentCommandText(nextText);
            setAgentCommandErrors([]);
            setAgentCommandResult('');
            // An edited command is no longer the arrival that was loaded, so it
            // can never be reported as that arrival's result.
            if (__LOCAL_MCP_INBOX__ && mcpLoadedArrival !== null && nextText !== mcpLoadedArrival.commandJson) {
              setMcpLoadedArrival(null);
            }
          }}
          value={agentCommandText}
        />
        {agentCommandErrors.length > 0 ? (
          <div
            aria-live="polite"
            role="alert"
            className="mt-2 rounded bg-danger-surface p-2 text-[11px] leading-4 text-primary"
            data-automation-agent-command-errors="ready"
          >
            {agentCommandErrors.slice(0, 3).map((error) => (
              <div key={error}>{error}</div>
            ))}
          </div>
        ) : null}
        <button
          className="btn btn-quiet focus-ring mo-press mt-1.5 inline-flex h-8 w-full items-center justify-center gap-1.5 rounded bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover"
          aria-disabled={running}
          onClick={() => { if (!runningRef.current) void runAgentCommandGesture(); }}
          type="button"
        >
          <Play aria-hidden="true" className="h-3.5 w-3.5" />
          <span className="truncate">Run Agent Command</span>
        </button>
        {agentCommandResult ? (
          <textarea
            aria-label="Automation agent command result"
            className="mt-1.5 h-24 w-full resize-none rounded bg-inset p-2 text-[11px] leading-4 focus-ring text-secondary outline-none"
            data-automation-agent-command-result="ready"
            readOnly
            value={agentCommandResult}
          />
        ) : null}
      </div>

      <div className={DIALOG_SECTION_LABEL_CLASS} data-automation-integrations-section="prompts-and-docs">Prompts and docs</div>
      <div className="grid grid-cols-1 gap-1.5" data-automation-agent-playbook="ready">
        <button
          className="focus-ring flex h-8 min-w-0 items-center justify-center gap-1.5 rounded bg-inset px-2 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
          onClick={copyLlmPrompt}
          type="button"
        >
          <Bot aria-hidden="true" className="h-3.5 w-3.5" />
          <span className="truncate">Copy LLM Prompt</span>
        </button>
        <button
          className="focus-ring flex h-8 min-w-0 items-center justify-center gap-1.5 rounded bg-inset px-2 text-[12px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
          onClick={copyAgentPlaybook}
          type="button"
        >
          <FileText aria-hidden="true" className="h-3.5 w-3.5" />
          <span className="truncate">Copy Agent Playbook</span>
        </button>
      </div>

      <textarea
        aria-label="Recipe Markdown"
        className="h-28 w-full resize-none rounded bg-inset p-2 text-[11px] leading-4 focus-ring text-secondary outline-none"
        readOnly
        value={automationRecipeMarkdown(selectedRecipe)}
      />
        </div>
        </DialogDetails>
      </div>
    </div>
  );
}
