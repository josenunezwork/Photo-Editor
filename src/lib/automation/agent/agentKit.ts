import { HEADLESS_KIT_PATHS, HEADLESS_SUPERVISOR, HEADLESS_TASK, headlessLaunchRecipe, headlessRules } from './agentHeadlessKit';
import {
  AUTOMATION_CREATIVE_BRIEF_SCHEMA,
  automationCreativeBriefExample,
  automationCreativeBriefIndex,
} from '@/lib/automation/recipe/briefs';
import { AUTOMATION_AGENT_CAPABILITIES } from '@/lib/automation/recipe/agentCapabilities';
import { automationAgentPlaybookMarkdown } from '@/lib/automation/recipe/agentPlaybook';
import { BUILT_IN_AUTOMATION_RECIPES } from '@/lib/automation/recipe/builtInRecipes';
import { AUTOMATION_DESIGNER_LOOP_TASK_PACKS } from '@/lib/automation/recipe/designerLoopTaskPacks';
import { AUTOMATION_LLM_TOOL_MANIFEST, automationApiToolDefinitions, automationLlmPrompt } from '@/lib/automation/recipe/llmToolManifest';
import { AUTOMATION_CREATE_AND_RUN_RECIPE_JSON_SCHEMA, AUTOMATION_CREATE_AND_RUN_RECIPE_JSON_VARIANTS_SCHEMA, AUTOMATION_CREATE_BLANK_DOCUMENT_SCHEMA, AUTOMATION_RECIPE_SCHEMA, AUTOMATION_VARIABLES_SCHEMA, AUTOMATION_VARIANT_QUEUE_SCHEMA } from '@/lib/automation/recipe/recipeSchemas';
import { automationJobSheetExample, automationJobSheetIndex } from '@/lib/automation/recipe/jobSheets';
import { automationTaskPackAgentHandoff, automationTaskPackIndex } from '@/lib/automation/recipe/taskPacks';
import {
  automationPhotoActionToolCallExample,
  automationToolCallExample,
  automationToolCallIndex,
  automationToolCallTextToAgentCommand,
} from '@/lib/automation/recipe/toolCalls';
import {
  AGENT_CAPABILITY_CATALOG_V1,
  agentProviderCapabilitySummaryV1,
  type AgentCapabilityIntent,
  type AgentCapabilityAuthority,
} from './capability/agentCapabilityCatalog';
import {
  agentProviderTurnToolDefinitionsForGoalV1,
  agentProviderTurnToolDefinitionsV1,
  MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1,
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
import { OPENAI_AUTOMATION_DEFAULT_MODEL } from '@/lib/automation/provider/providerDefaults';
import { GEMINI_AGENT_RUN_MODEL, GEMINI_AUTOMATION_DEFAULT_MODEL } from '@/lib/automation/provider/providerDefaults';
import {
  OPENAI_AUTOMATION_MOCK_SOURCE_IMAGE_DATA_URL,
  OPENAI_AUTOMATION_MOCK_SOURCE_IMAGE_NAME,
} from '@/lib/automation/provider/openaiSmoke';
import {
  validateAutomationBriefText,
  validateAutomationCommandText,
  validateAutomationJobSheetText,
  validateAutomationManifestContract,
} from '@/lib/automation/recipe/validation';
import {
  AUTOMATION_COMMAND_EVENT,
  AUTOMATION_READY_ATTRIBUTE,
  AUTOMATION_RESULT_EVENT,
} from '@/lib/automation/recipe/bridge';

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
function agentRunCapabilityManifestV1() {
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
     * ADR 0032: every request declares the same fixed, goal-independent set —
     * exactly providerFunctionCatalogNames (plus the turn-one plan
     * declaration). The representative flip set is retained for artifact
     * shape compatibility and now equals the catalog, which is the proof the
     * keyword routing is gone.
     */
    providerFunctionSelection: Object.freeze({
      strategy: 'fixed-goal-independent',
      maxDeclarationsPerRequest: MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1,
      planDeclarationHeadroom:
        MAX_AGENT_PROVIDER_TOOL_DECLARATIONS_V1 -
        (agentProviderTurnToolDefinitionsV1().length + 1),
      rasterLayerFlipFunctionNames,
    }),
    /** @deprecated Use providerFunctionCatalogNames and providerFunctionSelection. */
    providerFunctionNames: providerFunctionCatalogNames,
    /** @deprecated Use protocolToolNames. Retained for v1 artifact consumers. */
    toolNames: Object.freeze([...AGENT_TOOL_NAMES]),
    remoteProvider: Object.freeze({
      model: GEMINI_AGENT_RUN_MODEL,
      thinking: 'medium',
      maxProviderRequestsPerUiTurn: MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1,
      // Derived, never restated. The published figure was a literal `16` — two
      // requests against an eight-turn grant — and stayed at 16 when ADR 0025
      // raised the turn budget, so the manifest understated the run ceiling it
      // exists to declare. It is stated against `maxTurns` above, which is the
      // wire ceiling rather than the default grant, so the two published
      // numbers describe the same run.
      maxProviderRequestsPerRun:
        MAX_AGENT_TURNS * MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1,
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
        ...HEADLESS_KIT_PATHS,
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

/**
 * Emitted readiness helper shared by every browser snippet.
 *
 * The bridge installs `window.gimpshopAutomation` and only THEN marks the
 * document root with {@link AUTOMATION_READY_ATTRIBUTE}, so that attribute is
 * the last write of a successful installation and therefore the correct
 * completion signal. Snippets used to race it (or a React render) with a fixed
 * `setTimeout`; this waits on the real mutation instead, and fails with an
 * actionable message when the bounded timeout expires.
 *
 * It also verifies the exact methods a snippet is about to call, so a partially
 * installed or older bridge produces a named error rather than a
 * `undefined is not a function` deep inside the snippet.
 */
export const AUTOMATION_READY_SNIPPET_HELPER = 'waitForGimpshopAutomation';

/** Root-attribute readiness helper name; usable when page globals are hidden. */
export const AUTOMATION_ROOT_READY_SNIPPET_HELPER = 'waitForAutomationBridgeRoot';

/**
 * DOM-only readiness. The bridge's command listener and its root marker are
 * installed by the same effect, so this attribute is a sufficient signal for the
 * CustomEvent transport even where `window.gimpshopAutomation` is not reachable.
 */
function automationRootReadyPreambleLines(): string[] {
  return [
    '// Wait for the bridge\'s DOM readiness marker instead of sleeping. It is the',
    '// last write of a successful bridge installation, and it is observable even',
    '// when page globals are hidden from the agent.',
    'async function ' + AUTOMATION_ROOT_READY_SNIPPET_HELPER + '(timeoutMs) {',
    '  const budgetMs = timeoutMs || 15000;',
    '  const isReady = () => document.documentElement.getAttribute(\'' + AUTOMATION_READY_ATTRIBUTE + '\') === \'ready\';',
    '',
    '  if (isReady()) {',
    '    return true;',
    '  }',
    '',
    '  return new Promise((resolve, reject) => {',
    '    const observer = new MutationObserver(() => {',
    '      if (!isReady()) {',
    '        return;',
    '      }',
    '',
    '      window.clearTimeout(timer);',
    '      observer.disconnect();',
    '      resolve(true);',
    '    });',
    '    const timer = window.setTimeout(() => {',
    '      observer.disconnect();',
    '      reject(new Error(\'The GIMPshop automation bridge did not report ' + AUTOMATION_READY_ATTRIBUTE + '="ready" within \' + budgetMs + \'ms. Open GIMPshop Web and try again.\'));',
    '    }, budgetMs);',
    '',
    '    observer.observe(document.documentElement, {',
    '      attributeFilter: [\'' + AUTOMATION_READY_ATTRIBUTE + '\'],',
    '      attributes: true,',
    '    });',
    '  });',
    '}',
    '',
  ];
}

function automationReadyPreambleLines(): string[] {
  return [
    ...automationRootReadyPreambleLines(),
    '// Wait for the automation bridge instead of sleeping. The bridge installs',
    '// window.gimpshopAutomation first and marks the document root with',
    '// ' + AUTOMATION_READY_ATTRIBUTE + '="ready" last, so that attribute mutation is the',
    '// completion signal. Resolves immediately when the bridge is already up.',
    'async function ' + AUTOMATION_READY_SNIPPET_HELPER + '(options) {',
    '  const settings = options || {};',
    '  const methods = settings.methods || [];',
    '  const timeoutMs = settings.timeoutMs || 15000;',
    '  const missingMethods = (api) => methods.filter((name) => typeof api[name] !== \'function\');',
    '  const readyApi = () => {',
    '    const api = window.gimpshopAutomation;',
    '',
    '    if (!api) {',
    '      return null;',
    '    }',
    '',
    '    if (document.documentElement.getAttribute(\'' + AUTOMATION_READY_ATTRIBUTE + '\') !== \'ready\') {',
    '      return null;',
    '    }',
    '',
    '    return missingMethods(api).length === 0 ? api : null;',
    '  };',
    '  const immediate = readyApi();',
    '',
    '  if (immediate) {',
    '    return immediate;',
    '  }',
    '',
    '  return new Promise((resolve, reject) => {',
    '    const observer = new MutationObserver(() => {',
    '      const api = readyApi();',
    '',
    '      if (!api) {',
    '        return;',
    '      }',
    '',
    '      window.clearTimeout(timer);',
    '      observer.disconnect();',
    '      resolve(api);',
    '    });',
    '    const timer = window.setTimeout(() => {',
    '      observer.disconnect();',
    '',
    '      const api = window.gimpshopAutomation;',
    '',
    '      reject(new Error(api',
    '        ? \'window.gimpshopAutomation is missing required methods after \' + timeoutMs + \'ms: \' + missingMethods(api).join(\', \') + \'. Refresh GIMPshop Web and try again.\'',
    '        : \'window.gimpshopAutomation was not installed within \' + timeoutMs + \'ms. Open GIMPshop Web, or fall back to dom-event-plan-creative-brief.js.\'));',
    '    }, timeoutMs);',
    '',
    '    observer.observe(document.documentElement, {',
    '      attributeFilter: [\'' + AUTOMATION_READY_ATTRIBUTE + '\'],',
    '      attributes: true,',
    '    });',
    '  });',
    '}',
    '',
  ];
}

/**
 * Readiness for the two snippets that drive the visible panel rather than the
 * window API: waits for a specific `data-automation-*` host element to be in the
 * DOM, using a subtree MutationObserver plus a bounded timeout.
 */
function automationPanelReadyPreambleLines(): string[] {
  return [
    '// Wait for the visible panel host element instead of sleeping. Subtree',
    '// observation resolves on the render that inserts it; the timeout only',
    '// bounds the wait and never becomes a fixed delay.',
    'async function waitForAutomationElement(selector, timeoutMs) {',
    '  const budgetMs = timeoutMs || 15000;',
    '  const immediate = document.querySelector(selector);',
    '',
    '  if (immediate) {',
    '    return immediate;',
    '  }',
    '',
    '  return new Promise((resolve, reject) => {',
    '    const observer = new MutationObserver(() => {',
    '      const element = document.querySelector(selector);',
    '',
    '      if (!element) {',
    '        return;',
    '      }',
    '',
    '      window.clearTimeout(timer);',
    '      observer.disconnect();',
    '      resolve(element);',
    '    });',
    '    const timer = window.setTimeout(() => {',
    '      observer.disconnect();',
    '      reject(new Error(\'Timed out after \' + budgetMs + \'ms waiting for \' + selector + \'. Open the Automation panel in GIMPshop Web and try again.\'));',
    '    }, budgetMs);',
    '',
    '    observer.observe(document.body, { childList: true, subtree: true });',
    '  });',
    '}',
    '',
  ];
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
    '',
    '## Readiness',
    '',
    'No snippet sleeps. Every snippet opens with a readiness helper and waits on a real signal:',
    '',
    '- `' + AUTOMATION_READY_SNIPPET_HELPER + '({ methods })` resolves with `window.gimpshopAutomation` once the bridge is installed AND every listed method is callable. The bridge sets the global first and writes `' + AUTOMATION_READY_ATTRIBUTE + '="ready"` on the document root last, so the helper observes that attribute mutation and resolves on the same task the bridge finishes installing.',
    '- `' + AUTOMATION_ROOT_READY_SNIPPET_HELPER + '()` is the DOM-only form used by dom-event-plan-creative-brief.js, for contexts where page globals are hidden but the CustomEvent transport is reachable.',
    '- `waitForAutomationElement(selector)` observes the DOM for a visible panel host, used by visible-fallback-plan-creative-brief.js.',
    '',
    'Each helper takes a bounded timeout (15000 ms by default) and rejects with an actionable message on expiry. Those are timeouts, not delays: a ready bridge resolves immediately.',
    '',
    '## Return values are the contract',
    '',
    'Read results from the resolved value of the bridge call, never from panel DOM attributes. `runOpenAiMockSmoke()`, `runOpenAiMockSourceImageSmoke()`, and `runOpenAiMockEdit(payload)` resolve with the run result plus an additive `browserRun` block:',
    '',
    '```',
    'result.browserRun = {',
    '  imageContextLabel,     // e.g. "1080 × 1080 compositor snapshot", or null',
    '  imageContextError,     // non-fatal snapshot capture error, or null',
    '  imageContextSource,    // "canvas" | "compositor" | "disabled" | "none"',
    '  instruction,           // the trimmed instruction the run executed',
    '  mutationVerification,  // "verified" | "unverified" | "failed"',
    '  source,                // "mock"',
    '  sourceImageName,       // imported source image file name, or null',
    '}',
    '```',
    '',
    '`mutationVerification` is the same verdict the panel\'s Mock verification badge shows, and `sourceImageName` is the same value the panel mirrors. The panel remains a human surface; its `data-automation-openai-*` attributes are not an agent API.',
  ].join('\n');
}

function windowApiPlanCreativeBriefSnippet(): string {
  return [
    ...automationReadyPreambleLines(),
    'const brief = ' + browserSnippetBriefJson() + ';',
    '',
    'const api = await ' + AUTOMATION_READY_SNIPPET_HELPER + '({ methods: [\'planCreativeBrief\'] });',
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
    ...automationReadyPreambleLines(),
    'const api = await ' + AUTOMATION_READY_SNIPPET_HELPER + '({ methods: [\'getStatus\', \'runOpenAiMockSmoke\'] });',
    '',
    '// The resolved value is the whole contract: result.browserRun carries the',
    '// run source, image-context source, and mock verification verdict that used',
    '// to require scraping the Automation panel after a fixed delay.',
    'const result = await api.runOpenAiMockSmoke();',
    'const run = result.browserRun;',
    'const status = api.getStatus();',
    'const commandJson = result.executions[0]?.agentCommandJson ?? \'\';',
    'const toolNames = result.executions.map((execution) => execution.toolCall.name);',
    '// The mocked provider answers through the generic gimpshop_invoke_tool',
    '// dispatcher, so the executed CAPABILITY command plus the emitted Agent',
    '// Command JSON are the meaningful proof, not the API-safe function name.',
    'const capabilityCommands = result.executions.map((execution) => execution.capability?.command ?? execution.agentCommand?.command ?? null);',
    '',
    'console.log(JSON.stringify({',
    '  capabilityCommands,',
    '  commandIncludesPhotoAction: commandJson.includes(\'apply-photo-action\') && commandJson.includes(\'denoise\'),',
    '  documentName: status.document?.name ?? null,',
    '  hasDocument: status.hasDocument,',
    '  imageContextIncluded: result.imageContextIncluded,',
    '  imageContextSource: run.imageContextSource,',
    '  mutationVerification: run.mutationVerification,',
    '  ok: result.toolCallCount === 1 && capabilityCommands.includes(\'run-recipe-json\') && commandJson.includes(\'apply-photo-action\') && commandJson.includes(\'denoise\') && run.source === \'mock\' && run.mutationVerification === \'verified\',',
    '  responseIds: result.responseIds,',
    '  rounds: result.rounds,',
    '  runSource: run.source,',
    '  toolCallCount: result.toolCallCount,',
    '  toolNames,',
    '}, null, 2));',
  ].join('\n');
}

function openAiMockSourceImageAiEditSmokeSnippet(): string {
  return [
    ...automationReadyPreambleLines(),
    'const expectedSourceImageName = \'' + OPENAI_AUTOMATION_MOCK_SOURCE_IMAGE_NAME + '\';',
    'const api = await ' + AUTOMATION_READY_SNIPPET_HELPER + '({ methods: [\'getStatus\', \'runOpenAiMockSourceImageSmoke\'] });',
    '',
    '// result.browserRun.sourceImageName is the bridge\'s own record of the image',
    '// it imported. It replaces the panel attribute the snippet used to read',
    '// after a 50ms sleep, which only ever proved that React had re-rendered.',
    'const result = await api.runOpenAiMockSourceImageSmoke();',
    'const run = result.browserRun;',
    'const status = api.getStatus();',
    'const commandJson = result.executions[0]?.agentCommandJson ?? \'\';',
    'const toolNames = result.executions.map((execution) => execution.toolCall.name);',
    '',
    'console.log(JSON.stringify({',
    '  commandIncludesPhotoAction: commandJson.includes(\'apply-photo-action\') && commandJson.includes(\'denoise\'),',
    '  documentName: status.document?.name ?? null,',
    '  hasDocument: status.hasDocument,',
    '  imageContextIncluded: result.imageContextIncluded,',
    '  imageContextSource: run.imageContextSource,',
    '  mutationVerification: run.mutationVerification,',
    '  ok: result.toolCallCount === 1 && run.sourceImageName === expectedSourceImageName && run.source === \'mock\' && run.mutationVerification === \'verified\',',
    '  responseIds: result.responseIds,',
    '  rounds: result.rounds,',
    '  runSource: run.source,',
    '  sourceImageName: run.sourceImageName,',
    '  toolCallCount: result.toolCallCount,',
    '  toolNames,',
    '}, null, 2));',
  ].join('\n');
}

function openAiMockRunAiEditSnippet(): string {
  return [
    ...automationReadyPreambleLines(),
    'const api = await ' + AUTOMATION_READY_SNIPPET_HELPER + '({ methods: [\'getStatus\', \'runOpenAiMockEdit\'] });',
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
    '// Everything below reads from the resolved value. result.browserRun mirrors',
    '// the run facts the Automation panel renders, so no DOM scrape and no sleep.',
    'const result = await api.runOpenAiMockEdit(payload);',
    'const run = result.browserRun;',
    'const status = api.getStatus();',
    'const commandJsons = result.executions.map((execution) => execution.agentCommandJson);',
    'const toolNames = result.executions.map((execution) => execution.toolCall.name);',
    'const requestedSourceImageName = payload.sourceImage?.name ?? null;',
    '',
    'console.log(JSON.stringify({',
    '  commandIncludesPhotoAction: commandJsons.some((commandJson) => commandJson.includes(\'apply-photo-action\')),',
    '  documentName: status.document?.name ?? null,',
    '  hasDocument: status.hasDocument,',
    '  imageContextIncluded: result.imageContextIncluded,',
    '  imageContextSource: run.imageContextSource,',
    '  instruction: run.instruction,',
    '  mutationVerification: run.mutationVerification,',
    '  ok: result.toolCallCount >= 1 && run.source === \'mock\' && run.mutationVerification === \'verified\' && (requestedSourceImageName === null || run.sourceImageName === requestedSourceImageName),',
    '  requestedSourceImageName,',
    '  responseIds: result.responseIds,',
    '  rounds: result.rounds,',
    '  runSource: run.source,',
    '  sourceImageName: run.sourceImageName,',
    '  toolCallCount: result.toolCallCount,',
    '  toolNames,',
    '  commandJsons,',
    '}, null, 2));',
  ].join('\n');
}

function domEventPlanCreativeBriefSnippet(): string {
  return [
    ...automationRootReadyPreambleLines(),
    'const brief = ' + browserSnippetBriefJson() + ';',
    'const commandId = \'creative-brief-plan-\' + Date.now().toString();',
    '',
    '// The DOM command listener is installed by the same bridge effect that marks',
    '// the document root ready, so this readiness wait guarantees a listener exists',
    '// for the command dispatched below without touching page globals.',
    'await ' + AUTOMATION_ROOT_READY_SNIPPET_HELPER + '();',
    '',
    'const result = await new Promise((resolve, reject) => {',
    '  const timeout = window.setTimeout(() => {',
    '    window.removeEventListener(\'' + AUTOMATION_RESULT_EVENT + '\', handleResult);',
    '    reject(new Error(\'Timed out waiting for ' + AUTOMATION_RESULT_EVENT + '.\'));',
    '  }, 5000);',
    '',
    '  function handleResult(event) {',
    '    if (!event.detail || event.detail.id !== commandId) {',
    '      return;',
    '    }',
    '',
    '    window.clearTimeout(timeout);',
    '    window.removeEventListener(\'' + AUTOMATION_RESULT_EVENT + '\', handleResult);',
    '    resolve(event.detail);',
    '  }',
    '',
    '  window.addEventListener(\'' + AUTOMATION_RESULT_EVENT + '\', handleResult);',
    '  window.dispatchEvent(new CustomEvent(\'' + AUTOMATION_COMMAND_EVENT + '\', {',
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
    ...automationPanelReadyPreambleLines(),
    'const command = ' + creativeBriefCommandJson().replace(/^/gm, '  ') + ';',
    '// Wait for the visible Agent Command host to exist rather than assuming the',
    '// panel has already rendered.',
    'const panel = await waitForAutomationElement(\'[data-automation-agent-command="ready"]\');',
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

/**
 * A bare `setTimeout(resolve, n)` is a sleep: it guesses how long some other
 * signal will take. Emitted snippets must wait on a real signal instead, so this
 * pattern is rejected at generation time. Bounded rejection timeouts are fine —
 * they call `reject`, never `resolve`.
 */
const BROWSER_SNIPPET_SLEEP_PATTERN = /setTimeout\(\s*resolve\b/u;

function validateBrowserSnippets(snippets: AutomationAgentKitFile[]): { errors: string[]; ok: boolean; snippetCount: number } {
  const errors: string[] = [];
  const javascriptSnippets = snippets.filter((file) => file.path.endsWith('.js'));
  const combined = snippets.map((file) => file.content).join('\n');

  [
    'window.gimpshopAutomation',
    'runOpenAiMockEdit',
    'runOpenAiMockSmoke',
    'runOpenAiMockSourceImageSmoke',
    // The mock responder dispatches through the generic gimpshop_invoke_tool
    // function, so a snippet must prove the executed capability command, not an
    // API-safe function name the mock never emits.
    'gimpshop_invoke_tool',
    'capabilityCommands',
    AUTOMATION_COMMAND_EVENT,
    AUTOMATION_RESULT_EVENT,
    AUTOMATION_READY_ATTRIBUTE,
    AUTOMATION_READY_SNIPPET_HELPER,
    AUTOMATION_ROOT_READY_SNIPPET_HELPER,
    'browserRun',
    'data-automation-agent-command',
    'plan-creative-brief',
  ].forEach((requiredText) => {
    if (!combined.includes(requiredText)) {
      errors.push('Browser snippets must include ' + requiredText + '.');
    }
  });

  javascriptSnippets.forEach((file) => {
    if (BROWSER_SNIPPET_SLEEP_PATTERN.test(file.content)) {
      errors.push(file.path + ' must wait on a signal, not a fixed setTimeout sleep.');
    }

    if (!file.content.includes('waitForAutomation') && !file.content.includes(AUTOMATION_READY_SNIPPET_HELPER)) {
      errors.push(file.path + ' must await a readiness helper before touching the bridge.');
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
    'npm run automation:agent-preflight',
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
    '~/.config/ai-keys/session-node ~/.config/ai-keys/session/cli.mjs run --profile photo-editor --aliases gemini -- npm run automation:ai-edit -- --live --allow-remote-content --image ./sample.png --instruction "Denoise this image" --out ./gemini-edit-report.json --command-out ./gemini-edit-agent-command.json',
    'OPENAI_API_KEY=... npm run automation:ai-edit -- --live --provider openai --allow-remote-content --image ./sample.png --instruction "Denoise this image"',
    '~/.config/ai-keys/session-node ~/.config/ai-keys/session/cli.mjs run --profile photo-editor --aliases gemini -- npm run automation:ai-smoke -- --live --allow-remote-content --action denoise',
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
    'Read AGENT_RULES.md first for local batch work. Run npm run automation:agent-preflight, then use prompts/headless-codex.md or prompts/headless-antigravity.md with the shared prompts/headless-task.md. These coding-agent recipes run the same offline pipelines.',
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
    '14. Run npm run automation:ai-smoke -- --mock for local harness verification, compare the shape with validation/openai-smoke-report.example.json, or use --image ./sample.png and --live through ~/.config/ai-keys/session-node ~/.config/ai-keys/session/cli.mjs run --profile photo-editor --aliases gemini -- for the Gemini-first smoke proof.',
    '15. Run npm run automation:ai-edit with --mock to verify arbitrary instruction-file plumbing and instruction-keyword photo-action routing without a provider key, then rerun it through ~/.config/ai-keys/session-node ~/.config/ai-keys/session/cli.mjs run --profile photo-editor --aliases gemini -- with --live --allow-remote-content when an agent needs Gemini-first instruction-to-Agent-Command planning outside the browser.',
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

export function automationAgentKit(generatedAt?: string, cataloguePrepare = false): AutomationAgentKit {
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
    { path: 'AGENT_RULES.md', content: headlessRules(cataloguePrepare) },
    { path: 'prompts/headless-task.md', content: HEADLESS_TASK },
    { path: 'prompts/headless-codex.md', content: headlessLaunchRecipe('codex') },
    { path: 'prompts/headless-antigravity.md', content: headlessLaunchRecipe('antigravity') },
    { path: 'prompts/run-headless.mjs', content: HEADLESS_SUPERVISOR },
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
