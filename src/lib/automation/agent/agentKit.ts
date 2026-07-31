import {
  AUTOMATION_CREATIVE_BRIEF_SCHEMA,
  automationCreativeBriefExample,
  automationCreativeBriefIndex,
} from '../recipe/briefs';
import {
  AUTOMATION_AGENT_CAPABILITIES,
  AUTOMATION_CREATE_AND_RUN_RECIPE_JSON_SCHEMA,
  AUTOMATION_CREATE_AND_RUN_RECIPE_JSON_VARIANTS_SCHEMA,
  AUTOMATION_CREATE_BLANK_DOCUMENT_SCHEMA,
  AUTOMATION_DESIGNER_LOOP_TASK_PACKS,
  AUTOMATION_LLM_TOOL_MANIFEST,
  AUTOMATION_RECIPE_SCHEMA,
  AUTOMATION_VARIANT_QUEUE_SCHEMA,
  AUTOMATION_VARIABLES_SCHEMA,
  BUILT_IN_AUTOMATION_RECIPES,
  automationAgentPlaybookMarkdown,
  automationApiToolDefinitions,
  automationLlmPrompt,
} from '../recipe/recipes';
import { automationJobSheetExample, automationJobSheetIndex } from '../recipe/jobSheets';
import { automationTaskPackAgentHandoff, automationTaskPackIndex } from '../recipe/taskPacks';
import {
  automationPhotoActionToolCallExample,
  automationToolCallExample,
  automationToolCallIndex,
  automationToolCallTextToAgentCommand,
} from '../recipe/toolCalls';
import {
  AGENT_CAPABILITY_CATALOG_V1,
  agentProviderCapabilitySummaryV1,
  type AgentCapabilityIntent,
  type AgentCapabilityAuthority,
} from './agentCapabilityCatalog';
import {
  agentProviderTurnToolDefinitionsForGoalV1,
  agentProviderTurnToolDefinitionsV1,
  MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1,
} from './agentProviderTurn';
import {
  AGENT_RUN_PROFILE,
  AGENT_RUN_PROTOCOL_VERSION,
  AGENT_TOOL_NAMES,
  MAX_AGENT_JOURNAL_ENTRIES,
  MAX_AGENT_MUTATIONS,
  MAX_AGENT_TURNS,
  MAX_AGENT_VISUAL_OBSERVATIONS,
} from './agentRunProtocol';
import { OPENAI_AUTOMATION_DEFAULT_MODEL } from '../provider/responsesProtocol';
import { GEMINI_AUTOMATION_DEFAULT_MODEL } from '../provider/providerDefaults';
import {
  OPENAI_AUTOMATION_MOCK_SOURCE_IMAGE_DATA_URL,
  OPENAI_AUTOMATION_MOCK_SOURCE_IMAGE_NAME,
} from '../provider/openaiSmoke';
import {
  validateAutomationBriefText,
  validateAutomationCommandText,
  validateAutomationJobSheetText,
  validateAutomationManifestContract,
} from '../recipe/validation';

export interface AutomationManifestPayload {
  agentCapabilities: typeof AUTOMATION_AGENT_CAPABILITIES;
  agentPlaybookMarkdown: string;
  apiToolDefinitions: ReturnType<typeof automationApiToolDefinitions>;
  createAndRunRecipeJsonSchema: typeof AUTOMATION_CREATE_AND_RUN_RECIPE_JSON_SCHEMA;
  createAndRunRecipeJsonVariantsSchema: typeof AUTOMATION_CREATE_AND_RUN_RECIPE_JSON_VARIANTS_SCHEMA;
  createBlankDocumentSchema: typeof AUTOMATION_CREATE_BLANK_DOCUMENT_SCHEMA;
  generatedAt: string;
  localAgentKit: {
    command: string;
    files: string[];
  };
  localJobSheets: ReturnType<typeof automationJobSheetIndex>;
  localCreativeBriefs: ReturnType<typeof automationCreativeBriefIndex>;
  localTaskPacks: ReturnType<typeof automationTaskPackIndex>;
  localToolCalls: ReturnType<typeof automationToolCallIndex>;
  localValidation: {
    command: 'npm run automation:validate --';
    modes: string[];
  };
  llmPrompt: string;
  designerLoopTaskPacks: typeof AUTOMATION_DESIGNER_LOOP_TASK_PACKS;
  recipeSchema: typeof AUTOMATION_RECIPE_SCHEMA;
  recipes: typeof BUILT_IN_AUTOMATION_RECIPES;
  toolManifest: typeof AUTOMATION_LLM_TOOL_MANIFEST;
  variantQueueSchema: typeof AUTOMATION_VARIANT_QUEUE_SCHEMA;
  variablesSchema: typeof AUTOMATION_VARIABLES_SCHEMA;
}

export interface AutomationAgentKitFile {
  content: string;
  path: string;
}

export interface AutomationAgentKit {
  files: AutomationAgentKitFile[];
  summary: {
    capabilityCount: number;
    apiToolCount: number;
    fileCount: number;
    generatedAt: string;
    promptBytes: number;
    recipeCount: number;
    taskPackCount: number;
  };
}

/**
 * Portable, provider-safe discovery metadata for the Agent Run companion.
 * This deliberately describes capabilities and consent boundaries, rather
 * than becoming another browser command bridge or a provider tool schema.
 */
export function agentRunCapabilityManifestV1() {
  const intents: readonly AgentCapabilityIntent[] = [
    'inspect', 'adjust', 'layers', 'selection', 'transform', 'text', 'retouch', 'canvas-and-output',
  ];
  const groupTitles: Readonly<Record<AgentCapabilityIntent, string>> = {
    inspect: 'Inspect and Validate',
    adjust: 'Adjust and Grade',
    layers: 'Layers and Styles',
    selection: 'Selection',
    transform: 'Transform',
    text: 'Text',
    retouch: 'Retouch',
    'canvas-and-output': 'Canvas and Output',
  };
  const catalogItems = AGENT_CAPABILITY_CATALOG_V1.map((item) => Object.freeze({
    id: item.id,
    intent: item.intent,
    title: item.title,
    description: item.description,
    availability: item.availability,
    authority: item.authority,
    ...(item.operations ? { operations: [...item.operations] } : {}),
  }));
  const authorityBoundaries: Readonly<Record<AgentCapabilityAuthority, { id: string; rule: string }>> = {
    'agent-with-review': {
      id: 'agentWithReview',
      rule: 'The companion may propose only listed protocol tools. Each accepted mutation remains locally reviewed before the next step.',
    },
    'checked-local': {
      id: 'checkedLocal',
      rule: 'The companion may propose this bounded action only after the local checker proves its preconditions. A fresh visual review is required after it runs.',
    },
    'human-target-and-review': {
      id: 'humanTargetAndReview',
      rule: 'A person chooses the spatial target or source and approves the exact local preview. The companion cannot choose either.',
    },
    'human-gesture-required': {
      id: 'humanGestureRequired',
      rule: 'A person performs browser picker, save, download, or editability-changing actions. The companion may explain a handoff but cannot perform it.',
    },
  };
  const boundaries = Object.fromEntries((Object.keys(authorityBoundaries) as AgentCapabilityAuthority[]).map((authority) => {
    const boundary = authorityBoundaries[authority];
    return [boundary.id, Object.freeze({
      authority,
      catalogIds: Object.freeze(catalogItems.filter((item) => item.authority === authority).map((item) => item.id)),
      rule: boundary.rule,
    })];
  }));
  const providerFunctionCatalogNames = Object.freeze(agentProviderTurnToolDefinitionsV1().map((definition) => definition.name));
  const rasterLayerFlipFunctionNames = Object.freeze(agentProviderTurnToolDefinitionsForGoalV1('Flip the active layer horizontally').map((definition) => definition.name));

  return Object.freeze({
    version: 'agent-run-v2',
    surfaceVersion: 'agent-run-v2',
    protocolVersion: AGENT_RUN_PROTOCOL_VERSION,
    profile: AGENT_RUN_PROFILE,
    budgets: Object.freeze({
      maxTurns: MAX_AGENT_TURNS,
      maxMutations: MAX_AGENT_MUTATIONS,
      maxVisualObservations: MAX_AGENT_VISUAL_OBSERVATIONS,
      maxJournalEntries: MAX_AGENT_JOURNAL_ENTRIES,
    }),
    /** Typed local proposal protocol names; these are not provider function declarations. */
    protocolToolNames: Object.freeze([...AGENT_TOOL_NAMES]),
    /** Every API-safe function declaration available to the companion selector. */
    providerFunctionCatalogNames,
    /**
     * Per-request declarations are a deterministic, goal-relevant subset of
     * providerFunctionCatalogNames. The representative flip set makes that
     * reduced request contract inspectable without exposing user goal text.
     */
    providerFunctionSelection: Object.freeze({
      strategy: 'deterministic-goal-relevant',
      maxDeclarationsPerRequest: MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1,
      rasterLayerFlipFunctionNames,
    }),
    /** @deprecated Use providerFunctionCatalogNames and providerFunctionSelection. */
    providerFunctionNames: providerFunctionCatalogNames,
    /** @deprecated Use protocolToolNames. Retained for v1 artifact consumers. */
    toolNames: Object.freeze([...AGENT_TOOL_NAMES]),
    remoteProvider: Object.freeze({
      model: 'gemini-3.6-flash',
      thinking: 'medium',
      maxProviderRequestsPerUiTurn: 2,
      maxProviderRequestsPerRun: 16,
      maxOutputTokensPerRequest: 4096,
    }),
    providerCapabilitySummary: agentProviderCapabilitySummaryV1(),
    groups: Object.freeze(intents.map((intent) => Object.freeze({
      id: intent,
      title: groupTitles[intent],
      items: Object.freeze(catalogItems.filter((item) => item.intent === intent)),
    })).filter((group) => group.items.length > 0)),
    boundaries: Object.freeze(boundaries),
  });
}

function prettyJson(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

function generatedAtOrNow(generatedAt: string | undefined): string {
  return generatedAt ?? new Date().toISOString();
}

export function automationManifestPayload(generatedAt?: string): AutomationManifestPayload {
  return {
    agentCapabilities: AUTOMATION_AGENT_CAPABILITIES,
    agentPlaybookMarkdown: automationAgentPlaybookMarkdown(),
    apiToolDefinitions: automationApiToolDefinitions(),
    createAndRunRecipeJsonSchema: AUTOMATION_CREATE_AND_RUN_RECIPE_JSON_SCHEMA,
    createAndRunRecipeJsonVariantsSchema: AUTOMATION_CREATE_AND_RUN_RECIPE_JSON_VARIANTS_SCHEMA,
    createBlankDocumentSchema: AUTOMATION_CREATE_BLANK_DOCUMENT_SCHEMA,
    generatedAt: generatedAtOrNow(generatedAt),
    localAgentKit: {
      command: 'npm run automation:agent-kit -- --out-dir ./automation-agent-kit',
      files: [
        'README.md',
        'manifest/agent-capabilities.json',
        'manifest/agent-run-capabilities.json',
        'manifest/openai-tools.json',
        'manifest/gimpshop-automation-tools.json',
        'playbook/agent-playbook.md',
        'prompts/llm-automation-prompt.md',
        'browser/README.md',
        'browser/window-api-plan-creative-brief.js',
        'browser/openai-mock-ai-edit-smoke.js',
        'browser/openai-mock-source-image-ai-edit-smoke.js',
        'browser/openai-mock-run-ai-edit.js',
        'browser/dom-event-plan-creative-brief.js',
        'browser/visible-fallback-plan-creative-brief.js',
        'schemas/automation-creative-brief.schema.json',
        'schemas/automation-recipe.schema.json',
        'schemas/automation-job-sheet.schema.json',
        'schemas/visible-agent-command.schema.json',
        'examples/creative-brief.json',
        'examples/tool-call-plan-creative-brief.json',
        'examples/tool-call-apply-photo-action.json',
        'examples/photo-action-agent-command.json',
        'examples/creative-brief-agent-command.json',
        'examples/openai-mock-edit-agent-command.json',
        'examples/automation-job-sheet.json',
        'examples/social-launch-agent-command.json',
        'validation/commands.md',
        'validation/openai-smoke-report.example.json',
        'validation/preflight-report.json',
        'agent-kit-summary.json',
      ],
    },
    localJobSheets: automationJobSheetIndex(),
    localCreativeBriefs: automationCreativeBriefIndex(),
    localTaskPacks: automationTaskPackIndex(),
    localToolCalls: automationToolCallIndex(),
    localValidation: {
      command: 'npm run automation:validate --',
      modes: [
        '--manifest',
        '--recipe path/to/recipe.json',
        '--command path/to/agent-command.json',
        '--job-sheet path/to/automation-job-sheet.json',
        '--brief path/to/creative-brief.json',
      ],
    },
    llmPrompt: automationLlmPrompt(),
    designerLoopTaskPacks: AUTOMATION_DESIGNER_LOOP_TASK_PACKS,
    recipeSchema: AUTOMATION_RECIPE_SCHEMA,
    recipes: BUILT_IN_AUTOMATION_RECIPES,
    toolManifest: AUTOMATION_LLM_TOOL_MANIFEST,
    variantQueueSchema: AUTOMATION_VARIANT_QUEUE_SCHEMA,
    variablesSchema: AUTOMATION_VARIABLES_SCHEMA,
  };
}

function socialLaunchCommandJson(): string {
  const pack = AUTOMATION_DESIGNER_LOOP_TASK_PACKS.find((candidate) => candidate.id === 'social-launch-variant-pack') ?? AUTOMATION_DESIGNER_LOOP_TASK_PACKS[0];

  return automationTaskPackAgentHandoff(pack).commandJson;
}

function creativeBriefCommandJson(): string {
  return prettyJson({
    command: 'plan-creative-brief',
    payload: automationCreativeBriefExample(),
  });
}

function openAiMockEditCommandJson(): string {
  return prettyJson({
    command: 'run-openai-mock-edit',
    payload: {
      instruction: 'Remove haze from this foggy product photo and keep the result editable.',
      includeImageContext: true,
      maxRounds: 4,
      sourceImage: {
        dataUrl: OPENAI_AUTOMATION_MOCK_SOURCE_IMAGE_DATA_URL,
        mode: 'open',
        name: OPENAI_AUTOMATION_MOCK_SOURCE_IMAGE_NAME,
      },
    },
  });
}

function photoActionAgentCommandJson(): string {
  return prettyJson({
    command: 'create-and-run-recipe-json',
    payload: {
      document: { width: 128, height: 128, name: 'OpenAI harness browser smoke', dpi: 72 },
      json: {
        id: 'openai-harness-browser-smoke',
        name: 'OpenAI Harness Browser Smoke',
        description: 'Exercise the visible Agent Command bridge for an AI image-edit photo action.',
        loop: 'product-cleanup',
        tags: ['openai', 'browser-smoke'],
        steps: [
          { type: 'apply-photo-action', action: 'denoise' },
          { type: 'operator-note', note: 'Browser smoke confirmed the OpenAI image-action runtime path.' },
          { type: 'fit-to-window' },
        ],
      },
    },
  });
}

function browserSnippetBriefJson(): string {
  return prettyJson(automationCreativeBriefExample()).replace(/^/gm, '  ');
}

function browserReadmeMarkdown(): string {
  return [
    '# Browser Transport Snippets',
    '',
    'Use these snippets inside a browser automation context after opening GIMPshop Web.',
    '',
    '1. Prefer window-api-plan-creative-brief.js when window.gimpshopAutomation is reachable.',
    '2. Use openai-mock-ai-edit-smoke.js when proving the deterministic image-edit loop without sending a network request or storing a provider key.',
    '3. Use openai-mock-source-image-ai-edit-smoke.js when proving source-image import plus the no-key image-edit loop.',
    '4. Use openai-mock-run-ai-edit.js to send an arbitrary instruction payload through window.gimpshopAutomation.runOpenAiMockEdit without a provider key; it defaults to an embedded PNG source image, and payload.sourceImage can override it with a PNG/JPEG/WebP data URL.',
    '5. Use dom-event-plan-creative-brief.js when page globals are hidden but CustomEvent dispatch is available.',
    '6. Use visible-fallback-plan-creative-brief.js when the agent can only interact with visible controls.',
    '',
    'The creative-brief snippets plan the same brief into a job sheet and first Agent Command without mutating pixels. The mock smoke calls window.gimpshopAutomation.runOpenAiMockSmoke(), creates a tiny document when needed, and runs the image-edit bridge path with a deterministic mocked Responses payload. The mock source-image smoke calls window.gimpshopAutomation.runOpenAiMockSourceImageSmoke(), opens an embedded PNG through the normal decoder, and proves the source-image report path without a provider key. The mock arbitrary edit snippet calls window.gimpshopAutomation.runOpenAiMockEdit(), routes instruction keywords to a deterministic photo action, opens an embedded PNG or payload.sourceImage before the mocked edit run, and mirrors sourceImageName in the visible report. Browser API mock runs emit gimpshop:openai-automation-run, which updates the visible report and verification badges. Use the external Node CLI handoff for provider-backed work.',
  ].join('\n');
}

function windowApiPlanCreativeBriefSnippet(): string {
  return [
    'const brief = ' + browserSnippetBriefJson() + ';',
    '',
    'const api = window.gimpshopAutomation;',
    '',
    'if (!api) {',
    '  throw new Error(\'window.gimpshopAutomation is not available. Try dom-event-plan-creative-brief.js next.\');',
    '}',
    '',
    'const plan = api.planCreativeBrief(brief);',
    '',
    'console.log(JSON.stringify({',
    '  ok: true,',
    '  summary: plan.summary,',
    '  firstCommandJson: plan.firstCommandJson,',
    '  jobSheet: plan.jobSheet,',
    '}, null, 2));',
  ].join('\n');
}

function openAiMockAiEditSmokeSnippet(): string {
  return [
    'const api = window.gimpshopAutomation;',
    '',
    'if (!api) {',
    '  throw new Error(\'window.gimpshopAutomation is not available. Open GIMPshop Web and wait for the automation bridge.\');',
    '}',
    '',
    'if (typeof api.runOpenAiMockSmoke !== \'function\') {',
    '  throw new Error(\'window.gimpshopAutomation.runOpenAiMockSmoke is not available. Refresh the app and try again.\');',
    '}',
    '',
    'const result = await api.runOpenAiMockSmoke();',
    'await new Promise((resolve) => window.setTimeout(resolve, 50));',
    'const status = api.getStatus();',
    'const commandJson = result.executions[0]?.agentCommandJson ?? \'\';',
    'const panelReportText = document.querySelector(\'[data-automation-openai-report-text="ready"]\')?.value ?? \'\';',
    'const toolNames = result.executions.map((execution) => execution.toolCall.name);',
    '',
    'console.log(JSON.stringify({',
    '  commandIncludesPhotoAction: commandJson.includes(\'apply-photo-action\') && commandJson.includes(\'denoise\'),',
    '  documentName: status.document?.name ?? null,',
    '  hasDocument: status.hasDocument,',
    '  imageContextIncluded: result.imageContextIncluded,',
    '  ok: result.toolCallCount === 1 && toolNames.includes(\'gimpshop_apply_photo_action\') && commandJson.includes(\'apply-photo-action\'),',
    '  panelReportUpdated: panelReportText.includes(\'Source: mock\') && panelReportText.includes(\'Mock verification: verified\'),',
    '  responseIds: result.responseIds,',
    '  rounds: result.rounds,',
    '  toolCallCount: result.toolCallCount,',
    '  toolNames,',
    '}, null, 2));',
  ].join('\n');
}

function openAiMockSourceImageAiEditSmokeSnippet(): string {
  return [
    'const api = window.gimpshopAutomation;',
    '',
    'if (!api) {',
    '  throw new Error(\'window.gimpshopAutomation is not available. Open GIMPshop Web and wait for the automation bridge.\');',
    '}',
    '',
    'if (typeof api.runOpenAiMockSourceImageSmoke !== \'function\') {',
    '  throw new Error(\'window.gimpshopAutomation.runOpenAiMockSourceImageSmoke is not available. Refresh the app and try again.\');',
    '}',
    '',
    'const result = await api.runOpenAiMockSourceImageSmoke();',
    'await new Promise((resolve) => window.setTimeout(resolve, 50));',
    'const status = api.getStatus();',
    'const panel = document.querySelector(\'[data-automation-openai-harness="ready"]\');',
    'const commandJson = result.executions[0]?.agentCommandJson ?? \'\';',
    'const panelReportText = document.querySelector(\'[data-automation-openai-report-text="ready"]\')?.value ?? \'\';',
    'const panelRunSourceImageName = panel?.getAttribute(\'data-automation-openai-run-source-image-name\') ?? null;',
    'const toolNames = result.executions.map((execution) => execution.toolCall.name);',
    '',
    'console.log(JSON.stringify({',
    '  commandIncludesPhotoAction: commandJson.includes(\'apply-photo-action\') && commandJson.includes(\'denoise\'),',
    '  documentName: status.document?.name ?? null,',
    '  hasDocument: status.hasDocument,',
    '  imageContextIncluded: result.imageContextIncluded,',
    '  ok: result.toolCallCount === 1 && panelRunSourceImageName === \'' + OPENAI_AUTOMATION_MOCK_SOURCE_IMAGE_NAME + '\' && panelReportText.includes(\'Source image: ' + OPENAI_AUTOMATION_MOCK_SOURCE_IMAGE_NAME + '\'),',
    '  panelReportUpdated: panelReportText.includes(\'Source: mock\') && panelReportText.includes(\'Mock verification: verified\'),',
    '  panelRunSourceImageName,',
    '  responseIds: result.responseIds,',
    '  rounds: result.rounds,',
    '  sourceImageName: \'' + OPENAI_AUTOMATION_MOCK_SOURCE_IMAGE_NAME + '\',',
    '  toolCallCount: result.toolCallCount,',
    '  toolNames,',
    '}, null, 2));',
  ].join('\n');
}

function openAiMockRunAiEditSnippet(): string {
  return [
    'const api = window.gimpshopAutomation;',
    '',
    'if (!api) {',
    '  throw new Error(\'window.gimpshopAutomation is not available. Open GIMPshop Web and wait for the automation bridge.\');',
    '}',
    '',
    'if (typeof api.runOpenAiMockEdit !== \'function\') {',
    '  throw new Error(\'window.gimpshopAutomation.runOpenAiMockEdit is not available. Refresh the app and try again.\');',
    '}',
    '',
    'const sourceImage = window.GIMPSHOP_OPENAI_EDIT_SOURCE_IMAGE || {',
    '  dataUrl: \'' + OPENAI_AUTOMATION_MOCK_SOURCE_IMAGE_DATA_URL + '\',',
    '  mode: \'open\',',
    '  name: \'' + OPENAI_AUTOMATION_MOCK_SOURCE_IMAGE_NAME + '\',',
    '};',
    'const defaultPayload = {',
    '  document: { width: 1080, height: 1080, name: \'OpenAI mock instructed edit\', dpi: 72 },',
    '  includeImageContext: true,',
    '  instruction: window.GIMPSHOP_OPENAI_EDIT_INSTRUCTION || \'Remove haze from this foggy product photo.\',',
    '  maxRounds: 4,',
    '  ...(sourceImage ? { sourceImage } : {}),',
    '};',
    'const payload = window.GIMPSHOP_OPENAI_EDIT_PAYLOAD || defaultPayload;',
    'const result = await api.runOpenAiMockEdit(payload);',
    'await new Promise((resolve) => window.setTimeout(resolve, 50));',
    'const status = api.getStatus();',
    'const panel = document.querySelector(\'[data-automation-openai-harness="ready"]\');',
    'const panelReportText = document.querySelector(\'[data-automation-openai-report-text="ready"]\')?.value ?? \'\';',
    'const panelRunSourceImageName = panel?.getAttribute(\'data-automation-openai-run-source-image-name\') ?? null;',
    'const commandJsons = result.executions.map((execution) => execution.agentCommandJson);',
    'const toolNames = result.executions.map((execution) => execution.toolCall.name);',
    'const sourceImageName = payload.sourceImage?.name ?? null;',
    '',
    'console.log(JSON.stringify({',
    '  commandIncludesPhotoAction: commandJsons.some((commandJson) => commandJson.includes(\'apply-photo-action\')),',
    '  documentName: status.document?.name ?? null,',
    '  hasDocument: status.hasDocument,',
    '  imageContextIncluded: result.imageContextIncluded,',
    '  instruction: payload.instruction,',
    '  ok: result.toolCallCount >= 1 && panelRunSourceImageName === sourceImageName && panelReportText.includes(\'Source: mock\') && panelReportText.includes(\'Mock verification: verified\'),',
    '  panelReportUpdated: panelReportText.includes(\'Source: mock\') && panelReportText.includes(\'Mock verification: verified\') && panelReportText.includes(\'Source image: \' + sourceImageName),',
    '  panelRunSourceImageName,',
    '  responseIds: result.responseIds,',
    '  rounds: result.rounds,',
    '  sourceImageName,',
    '  toolCallCount: result.toolCallCount,',
    '  toolNames,',
    '  commandJsons,',
    '}, null, 2));',
  ].join('\n');
}

function domEventPlanCreativeBriefSnippet(): string {
  return [
    'const brief = ' + browserSnippetBriefJson() + ';',
    'const commandId = \'creative-brief-plan-\' + Date.now().toString();',
    '',
    'const result = await new Promise((resolve, reject) => {',
    '  const timeout = window.setTimeout(() => {',
    '    window.removeEventListener(\'gimpshop:automation-result\', handleResult);',
    '    reject(new Error(\'Timed out waiting for gimpshop:automation-result.\'));',
    '  }, 5000);',
    '',
    '  function handleResult(event) {',
    '    if (!event.detail || event.detail.id !== commandId) {',
    '      return;',
    '    }',
    '',
    '    window.clearTimeout(timeout);',
    '    window.removeEventListener(\'gimpshop:automation-result\', handleResult);',
    '    resolve(event.detail);',
    '  }',
    '',
    '  window.addEventListener(\'gimpshop:automation-result\', handleResult);',
    '  window.dispatchEvent(new CustomEvent(\'gimpshop:automation-command\', {',
    '    detail: {',
    '      id: commandId,',
    '      command: \'plan-creative-brief\',',
    '      payload: brief,',
    '    },',
    '  }));',
    '});',
    '',
    'console.log(JSON.stringify(result, null, 2));',
  ].join('\n');
}

function visibleFallbackPlanCreativeBriefSnippet(): string {
  return [
    'const command = ' + creativeBriefCommandJson().replace(/^/gm, '  ') + ';',
    'const panel = document.querySelector(\'[data-automation-agent-command="ready"]\');',
    'const disclosure = panel?.closest(\'details\');',
    '',
    'if (disclosure instanceof HTMLDetailsElement) {',
    '  disclosure.open = true;',
    '}',
    '',
    'const textarea = panel?.querySelector(\'textarea[aria-label="Automation agent command"]\');',
    'const runButton = Array.from(panel?.querySelectorAll(\'button\') ?? [])',
    '  .find((button) => button.textContent?.trim() === \'Run Agent Command\');',
    '',
    'if (!(textarea instanceof HTMLTextAreaElement) || !(runButton instanceof HTMLButtonElement)) {',
    '  throw new Error(\'Visible Agent Command fallback controls were not found.\');',
    '}',
    '',
    'textarea.value = JSON.stringify(command, null, 2);',
    'textarea.dispatchEvent(new Event(\'input\', { bubbles: true }));',
    'runButton.click();',
    '',
    'console.log(\'Submitted plan-creative-brief through the visible Agent Command fallback. Read [data-automation-agent-command-result="ready"].\');',
  ].join('\n');
}

function validateBrowserSnippets(snippets: AutomationAgentKitFile[]): { errors: string[]; ok: boolean; snippetCount: number } {
  const errors: string[] = [];
  const combined = snippets.map((file) => file.content).join('\n');

  [
    'window.gimpshopAutomation',
    'runOpenAiMockEdit',
    'runOpenAiMockSmoke',
    'runOpenAiMockSourceImageSmoke',
    'gimpshop_apply_photo_action',
    'gimpshop:automation-command',
    'gimpshop:automation-result',
    'data-automation-agent-command',
    'plan-creative-brief',
  ].forEach((requiredText) => {
    if (!combined.includes(requiredText)) {
      errors.push('Browser snippets must include ' + requiredText + '.');
    }
  });

  return {
    errors,
    ok: errors.length === 0,
    snippetCount: snippets.length,
  };
}

function validationCommandsMarkdown(): string {
  return [
    '# GIMPshop Automation Validation Commands',
    '',
    'Run these before asking a browser agent to mutate the editor.',
    '',
    '```bash',
    'npm run automation:validate -- --manifest',
    'npm run automation:validate -- --recipe ./client-launch-square.gimpshop-recipe.json',
    'npm run automation:validate -- --command ./agent-command.json',
    'npm run automation:validate -- --command ./creative-brief-agent-command.json',
    'npm run automation:validate -- --command ./openai-mock-edit-agent-command.json',
    'npm run automation:validate -- --command ./photo-action-agent-command.json',
    'npm run automation:validate -- --job-sheet ./automation-job-sheet.json',
    'npm run automation:validate -- --brief ./creative-brief.json',
    'npm run automation:tool-call -- --call ./tool-call.json --out ./agent-command.json',
    'npm run automation:tool-call -- --call ./tool-call-apply-photo-action.json --out ./photo-action-agent-command.json',
    'npm run automation:ai-smoke -- --mock',
    'npm run automation:ai-smoke -- --mock --out ./ai-smoke-report.json',
    'npm run automation:ai-edit -- --mock --instruction-file ./edit-instructions.txt --out ./mock-ai-edit-report.json --command-out ./mock-ai-edit-agent-command.json',
    'npm run automation:ai-edit -- --mock --queue ./ai-edit-queue.json --out-dir ./ai-edit-runs',
    '~/.config/ai-keys/run.zsh npm run automation:ai-edit -- --live --allow-remote-content --image ./sample.png --instruction "Denoise this image" --out ./gemini-edit-report.json --command-out ./gemini-edit-agent-command.json',
    'OPENAI_API_KEY=... npm run automation:ai-edit -- --live --provider openai --allow-remote-content --image ./sample.png --instruction "Denoise this image"',
    '~/.config/ai-keys/run.zsh npm run automation:ai-smoke -- --live --allow-remote-content --action denoise',
    'OPENAI_API_KEY=... npm run automation:ai-smoke -- --live --provider openai --allow-remote-content --action denoise',
    'npm run automation:brief -- --config ./creative-brief.json --out ./automation-job-sheet.json',
    'npm run automation:brief -- --config ./creative-brief.json --bundle-dir ./automation-handoff-queue',
    'npm run automation:job-sheet -- --config ./automation-job-sheet.json --out-dir ./automation-handoff-queue',
    '```',
  ].join('\n');
}

function readmeMarkdown(manifest: AutomationManifestPayload): string {
  return [
    '# GIMPshop Web Automation Agent Kit',
    '',
    'This folder is a local, offline handoff for LLMs and browser agents working with GIMPshop Web automation.',
    '',
    '## Start Here',
    '',
    '1. Read prompts/llm-automation-prompt.md for the recipe-writing rules.',
    '2. Read playbook/agent-playbook.md for browser transport order and report checks.',
    '3. Read manifest/agent-capabilities.json to choose the safest command, required input, and validation path.',
    '4. Read manifest/agent-run-capabilities.json when using the typed Agent Run companion. It is a capability and consent catalog, not a browser command bridge or provider tool schema.',
    '5. Load manifest/openai-tools.json when an LLM API needs function tool definitions with API-safe names.',
    '6. Use schemas/*.json before generating creative briefs, recipes, visible Agent Command JSON, or job sheets.',
    '7. Validate generated files with validation/commands.md before opening the browser.',
    '8. Convert LLM function-call JSON with examples/tool-call-plan-creative-brief.json and npm run automation:tool-call when the agent emits tool calls.',
    '9. Use examples/tool-call-apply-photo-action.json for a one-step image edit tool call such as denoise.',
    '10. Paste examples/photo-action-agent-command.json into the visible Agent Command inbox for a no-secret browser smoke of the image-action runtime path.',
    '11. Run browser/openai-mock-ai-edit-smoke.js in the app page to prove the OpenAI AI Edit loop mutates the editor through the browser bridge without a real network request.',
    '12. Run browser/openai-mock-source-image-ai-edit-smoke.js to prove source-image import plus the no-key OpenAI AI Edit loop.',
    '13. Run browser/openai-mock-run-ai-edit.js to prove an arbitrary natural-language edit instruction and optional source image without a provider key.',
    '14. Run npm run automation:ai-smoke -- --mock for local harness verification, compare the shape with validation/openai-smoke-report.example.json, or use --image ./sample.png and --live with ~/.config/ai-keys/run.zsh for the Gemini-first smoke proof.',
    '15. Run npm run automation:ai-edit with --mock to verify arbitrary instruction-file plumbing and instruction-keyword photo-action routing without a provider key, then rerun it through ~/.config/ai-keys/run.zsh with --live --allow-remote-content when an agent needs Gemini-first instruction-to-Agent-Command planning outside the browser.',
    '16. Gemini live planning defaults to ' + GEMINI_AUTOMATION_DEFAULT_MODEL + ' and reads GEMINI_API_KEY, then GOOGLE_API_KEY. Use --provider openai for an explicit OpenAI run; browser commands never read either key.',
    '17. Run npm run automation:ai-edit with --mock --queue ./ai-edit-queue.json --out-dir ./ai-edit-runs when an agent needs a repeatable batch of instruction-image jobs; each job folder gets report.json and a replayable agent-command.json when a tool call validates.',
    '18. Paste examples/openai-mock-edit-agent-command.json into the visible Agent Command inbox when a browser agent needs a no-key arbitrary instruction proof through the same panel path.',
    '19. Prefer examples/creative-brief-agent-command.json for client or campaign intake, or paste examples/social-launch-agent-command.json when you already know the exact task pack.',
    '20. Use browser/*.js snippets for direct page API, DOM event, or visible fallback browser control.',
    '',
    '## Included',
    '',
    '- Recipes: ' + manifest.recipes.length.toString(),
    '- Designer loop task packs: ' + manifest.designerLoopTaskPacks.length.toString(),
    '- Agent capabilities: ' + manifest.agentCapabilities.length.toString(),
    '- API tool definitions: ' + manifest.apiToolDefinitions.length.toString(),
    '- Tool-call adapter: ' + manifest.localToolCalls.command,
    '- Browser snippets: 6 helpers',
    '- Local validation modes: ' + manifest.localValidation.modes.join(', '),
    '',
    'No backend is required. Browser commands are deterministic and never read provider credentials. Use the local Node CLI handoff for provider-backed work, and never put API keys in Agent Command JSON. Live ai-edit defaults to Gemini model ' + GEMINI_AUTOMATION_DEFAULT_MODEL + ' (GEMINI_API_KEY, then GOOGLE_API_KEY); use --provider openai for OpenAI. The browser mock remains based on the OpenAI-shaped compatibility harness with default model ' + OPENAI_AUTOMATION_DEFAULT_MODEL + '.',
  ].join('\n');
}

function openAiSmokeReportExampleJson(): string {
  return prettyJson({
    commandCount: 1,
    commands: [
      {
        actionIds: ['denoise'],
        command: 'run-recipe-json',
        stepTypes: ['apply-photo-action'],
        tool: 'gimpshop_apply_photo_action',
      },
    ],
    errors: [],
    expectedAction: 'denoise',
    imageEditCommandCount: 1,
    imageContextIncluded: false,
    imageContextLabel: '',
    mode: 'mock',
    ok: true,
    responseIds: ['resp_mock_openai_smoke_1', 'resp_mock_openai_smoke_2'],
    rounds: 2,
    toolCallCount: 1,
  });
}

export function automationAgentKit(generatedAt?: string): AutomationAgentKit {
  const manifest = automationManifestPayload(generatedAt);
  const agentRunCapabilities = agentRunCapabilityManifestV1();
  const prompt = automationLlmPrompt();
  const creativeBrief = automationCreativeBriefExample();
  const toolCall = automationToolCallExample();
  const photoActionToolCall = automationPhotoActionToolCallExample();
  const jobSheet = automationJobSheetExample();
  const creativeBriefCommand = creativeBriefCommandJson();
  const openAiMockEditCommand = openAiMockEditCommandJson();
  const photoActionAgentCommand = photoActionAgentCommandJson();
  const socialCommand = socialLaunchCommandJson();
  const toolCallConversion = automationToolCallTextToAgentCommand(prettyJson(toolCall));
  const photoActionToolCallConversion = automationToolCallTextToAgentCommand(prettyJson(photoActionToolCall));
  const briefValidation = validateAutomationBriefText(prettyJson(creativeBrief));
  const creativeBriefCommandValidation = validateAutomationCommandText(creativeBriefCommand);
  const openAiMockEditCommandValidation = validateAutomationCommandText(openAiMockEditCommand);
  const photoActionAgentCommandValidation = validateAutomationCommandText(photoActionAgentCommand);
  const socialCommandValidation = validateAutomationCommandText(socialCommand);
  const jobSheetValidation = validateAutomationJobSheetText(prettyJson(jobSheet));
  const manifestValidation = validateAutomationManifestContract();
  const browserSnippetFiles: AutomationAgentKitFile[] = [
    { path: 'browser/README.md', content: browserReadmeMarkdown() },
    { path: 'browser/window-api-plan-creative-brief.js', content: windowApiPlanCreativeBriefSnippet() },
    { path: 'browser/openai-mock-ai-edit-smoke.js', content: openAiMockAiEditSmokeSnippet() },
    { path: 'browser/openai-mock-source-image-ai-edit-smoke.js', content: openAiMockSourceImageAiEditSmokeSnippet() },
    { path: 'browser/openai-mock-run-ai-edit.js', content: openAiMockRunAiEditSnippet() },
    { path: 'browser/dom-event-plan-creative-brief.js', content: domEventPlanCreativeBriefSnippet() },
    { path: 'browser/visible-fallback-plan-creative-brief.js', content: visibleFallbackPlanCreativeBriefSnippet() },
  ];
  const validationIndex = {
    briefValidation,
    browserSnippetValidation: validateBrowserSnippets(browserSnippetFiles),
    creativeBriefCommandValidation,
    jobSheetValidation,
    manifestValidation,
    openAiMockEditCommandValidation,
    photoActionAgentCommandValidation,
    photoActionToolCallConversionValidation: photoActionToolCallConversion.result?.validation ?? { errors: photoActionToolCallConversion.errors, ok: false, summary: 'Photo action tool-call conversion failed.' },
    socialCommandValidation,
    toolCallConversionValidation: toolCallConversion.result?.validation ?? { errors: toolCallConversion.errors, ok: false, summary: 'Tool-call conversion failed.' },
  };
  const files: AutomationAgentKitFile[] = [
    { path: 'README.md', content: readmeMarkdown(manifest) },
    { path: 'manifest/agent-capabilities.json', content: prettyJson(manifest.agentCapabilities) },
    { path: 'manifest/agent-run-capabilities.json', content: prettyJson(agentRunCapabilities) },
    { path: 'manifest/openai-tools.json', content: prettyJson(manifest.apiToolDefinitions) },
    { path: 'manifest/gimpshop-automation-tools.json', content: prettyJson(manifest) },
    { path: 'playbook/agent-playbook.md', content: automationAgentPlaybookMarkdown() },
    { path: 'prompts/llm-automation-prompt.md', content: prompt },
    ...browserSnippetFiles,
    { path: 'schemas/automation-creative-brief.schema.json', content: prettyJson(AUTOMATION_CREATIVE_BRIEF_SCHEMA) },
    { path: 'schemas/automation-recipe.schema.json', content: prettyJson(AUTOMATION_RECIPE_SCHEMA) },
    { path: 'schemas/automation-job-sheet.schema.json', content: prettyJson(automationJobSheetIndex().schema) },
    { path: 'schemas/visible-agent-command.schema.json', content: prettyJson(AUTOMATION_LLM_TOOL_MANIFEST.browserApi.visibleFallback.commandSchema) },
    { path: 'examples/creative-brief.json', content: prettyJson(creativeBrief) },
    { path: 'examples/tool-call-plan-creative-brief.json', content: prettyJson(toolCall) },
    { path: 'examples/tool-call-apply-photo-action.json', content: prettyJson(photoActionToolCall) },
    { path: 'examples/photo-action-agent-command.json', content: photoActionAgentCommand },
    { path: 'examples/creative-brief-agent-command.json', content: creativeBriefCommand },
    { path: 'examples/openai-mock-edit-agent-command.json', content: openAiMockEditCommand },
    { path: 'examples/automation-job-sheet.json', content: prettyJson(jobSheet) },
    { path: 'examples/social-launch-agent-command.json', content: socialCommand },
    { path: 'validation/commands.md', content: validationCommandsMarkdown() },
    { path: 'validation/openai-smoke-report.example.json', content: openAiSmokeReportExampleJson() },
    { path: 'validation/preflight-report.json', content: prettyJson(validationIndex) },
  ];
  const summary = {
    capabilityCount: manifest.agentCapabilities.length,
    apiToolCount: manifest.apiToolDefinitions.length,
    fileCount: files.length + 1,
    generatedAt: manifest.generatedAt,
    promptBytes: prompt.length,
    recipeCount: manifest.recipes.length,
    taskPackCount: manifest.designerLoopTaskPacks.length,
  };

  return {
    files: [...files, { path: 'agent-kit-summary.json', content: prettyJson(summary) }],
    summary,
  };
}
