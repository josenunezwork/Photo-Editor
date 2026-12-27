import { PROJECT_MANAGEMENT_SCHEMAS, PROJECT_MANAGEMENT_DESCRIPTIONS } from './projectManagement';
/**
 * The LLM tool manifest and the API tool definitions derived from it.
 */

import { A_SHORT_NAME, APP_NAME, APP_SHORT_NAME } from '@/lib/brand';
import { AUTOMATION_AGENT_CAPABILITIES } from './agentCapabilities';
import { AUTOMATION_AGENT_COMMAND_EXAMPLES, AUTOMATION_AGENT_COMMAND_SCHEMA } from './agentCommandSchema';
import { AUTOMATION_BROWSER_API_METHODS, AUTOMATION_BROWSER_GLOBAL, AUTOMATION_COMMAND_EVENT, AUTOMATION_EVENT_COMMANDS, AUTOMATION_MANIFEST_ELEMENT_ID, AUTOMATION_READY_ATTRIBUTE, AUTOMATION_REPORT_EVENT, AUTOMATION_RESULT_EVENT, OPENAI_AUTOMATION_BROWSER_RUN_EVENT } from './bridge';
import { AUTOMATION_CREATE_AND_RUN_RECIPE_JSON_SCHEMA, AUTOMATION_CREATE_AND_RUN_RECIPE_JSON_VARIANTS_SCHEMA, AUTOMATION_CREATE_BLANK_DOCUMENT_SCHEMA, AUTOMATION_RECIPE_SCHEMA, AUTOMATION_VARIABLES_SCHEMA, AUTOMATION_VARIANT_QUEUE_SCHEMA } from './recipeSchemas';
import { AUTOMATION_CREATIVE_BRIEF_SCHEMA } from './briefs';
import { AUTOMATION_DESIGNER_LOOP_TASK_PACKS } from './designerLoopTaskPacks';
import { EDITOR_COMMAND_OUTCOMES_V1, EDITOR_COMMAND_REFUSAL_CODES_V1 } from './editorCommands';
import { AUTOMATION_EDITOR_COMMAND_LIST_SCHEMA, AUTOMATION_EDITOR_COMMAND_PREVIEW_SCHEMA, AUTOMATION_EDITOR_COMMAND_RUN_SCHEMA, EDITOR_COMMAND_PARAMETERS_V1 } from './editorCommandExecution';
import { AUTOMATION_PHOTO_ACTION_TOOL_SCHEMA } from './recipeTypes';
import { BUILT_IN_AUTOMATION_RECIPES } from './builtInRecipes';
import { automationAgentPlaybookMarkdown } from './agentPlaybook';

export const AUTOMATION_LLM_TOOL_MANIFEST = {
  name: 'gimpshop-web-automation',
  version: '2.0.0',
  editorCommands: {
    parameterized: EDITOR_COMMAND_PARAMETERS_V1,
    outcomes: EDITOR_COMMAND_OUTCOMES_V1,
    refusals: EDITOR_COMMAND_REFUSAL_CODES_V1,
    parameterizedCompletion: 'document-revision-receipt',
  },
  browserApi: {
    global: AUTOMATION_BROWSER_GLOBAL,
    methods: AUTOMATION_BROWSER_API_METHODS,
    domEvents: {
      command: AUTOMATION_COMMAND_EVENT,
      commands: AUTOMATION_EVENT_COMMANDS,
      manifestElementId: AUTOMATION_MANIFEST_ELEMENT_ID,
      openAiRun: OPENAI_AUTOMATION_BROWSER_RUN_EVENT,
      readyAttribute: AUTOMATION_READY_ATTRIBUTE,
      report: AUTOMATION_REPORT_EVENT,
      result: AUTOMATION_RESULT_EVENT,
    },
    visibleFallback: {
      agentCommandAttribute: 'data-automation-agent-command',
      commandSchema: AUTOMATION_AGENT_COMMAND_SCHEMA,
      examples: AUTOMATION_AGENT_COMMAND_EXAMPLES,
      agentCommandTextareaLabel: 'Automation agent command',
      runButtonLabel: 'Run Agent Command',
    },
  },
  agentCapabilities: AUTOMATION_AGENT_CAPABILITIES,
  tools: [
    {
      name: 'gimpshop.get_status',
      description: 'Read the current editor readiness, document, active layer, selection, history, viewport, color, memory, and recipe-count status before choosing a mutating command.',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {},
      },
    },
    {
      name: 'gimpshop.list_editor_commands',
      description: `Search the live ${APP_SHORT_NAME} menu, tool, preset, and command-palette surface. Returns semantic ids, current availability, disabled reasons, dialog requirements, side effects, and confirmation requirements.`,
      inputSchema: AUTOMATION_EDITOR_COMMAND_LIST_SCHEMA,
    },
    {
      name: 'gimpshop.preview_editor_command',
      description: 'Dry-run one semantic editor command id and return its current availability and safety metadata without invoking it.',
      inputSchema: AUTOMATION_EDITOR_COMMAND_PREVIEW_SCHEMA,
    },
    {
      name: 'gimpshop.run_editor_command',
      description: 'Invoke one reviewed semantic editor command. Set allowUi only for commands that should open a visible dialog, supply parameters to complete a declared dialog command without one, and set confirmed only after reviewing destructive or external side effects.',
      inputSchema: AUTOMATION_EDITOR_COMMAND_RUN_SCHEMA,
    },
    {
      name: 'gimpshop.get_creative_brief_example',
      description: 'Return a valid creative brief object that can be edited for a client, campaign, channel list, or recurring designer queue.',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {},
      },
    },
    {
      name: 'gimpshop.plan_creative_brief',
      description: 'Plan a campaign or client creative brief into a validated job sheet, run manifest, and first visible Agent Command JSON without mutating the document.',
      inputSchema: AUTOMATION_CREATIVE_BRIEF_SCHEMA,
    },
    {
      name: 'gimpshop.list_task_packs',
      description: 'List shipped designer loop task packs with their task brief, loop type, handoff checks, and ready Agent Command payload.',
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {},
      },
    },
    {
      name: 'gimpshop.get_task_pack_command',
      description: 'Return the exact visible Agent Command JSON for a shipped designer loop task pack so an agent can adapt or run it.',
      inputSchema: {
        type: 'object',
        required: ['id'],
        additionalProperties: false,
        properties: {
          id: { type: 'string', enum: AUTOMATION_DESIGNER_LOOP_TASK_PACKS.map((pack) => pack.id) },
        },
      },
    },
    {
      name: 'gimpshop.run_task_pack',
      description: 'Run a shipped designer loop task pack by id, creating its canvas and leaving the normal visible run report for the operator.',
      inputSchema: {
        type: 'object',
        required: ['id'],
        additionalProperties: false,
        properties: {
          id: { type: 'string', enum: AUTOMATION_DESIGNER_LOOP_TASK_PACKS.map((pack) => pack.id) },
        },
      },
    },
    {
      name: 'gimpshop.create_blank_document',
      description: 'Create a new named blank document with a known canvas size so an agent can bootstrap a recipe run without a human opening a file first.',
      inputSchema: AUTOMATION_CREATE_BLANK_DOCUMENT_SCHEMA,
    },
    {
      name: 'gimpshop.create_and_apply_recipe',
      description: 'Create a new blank document and immediately apply a generated editable recipe, leaving the normal visible run report for the operator.',
      inputSchema: AUTOMATION_CREATE_AND_RUN_RECIPE_JSON_SCHEMA,
    },
    {
      name: 'gimpshop.create_and_apply_recipe_variant_queue',
      description: 'Create a new blank document and run one generated templated recipe across a named variant queue, leaving the normal multi-variant report.',
      inputSchema: AUTOMATION_CREATE_AND_RUN_RECIPE_JSON_VARIANTS_SCHEMA,
    },
    {
      name: 'gimpshop.validate_recipe',
      description: `Validate ${A_SHORT_NAME} automation recipe before asking the browser editor to run it.`,
      inputSchema: AUTOMATION_RECIPE_SCHEMA,
    },
    {
      name: 'gimpshop.import_recipe',
      description: 'Save a validated custom recipe into the browser editor so it can be reused by humans or agents.',
      inputSchema: AUTOMATION_RECIPE_SCHEMA,
    },
    {
      name: 'gimpshop.apply_recipe',
      description: 'Apply editable recipe steps to the active document and run export steps through the browser download path.',
      inputSchema: AUTOMATION_RECIPE_SCHEMA,
    },
    {
      name: 'gimpshop.apply_photo_action',
      description: 'Apply one published photo action such as denoise, dehaze, equalize, content-aware-fill, oil-paint, pixel-sort, retinex, or surface-blur to the active document through the normal recipe/runtime path.',
      inputSchema: AUTOMATION_PHOTO_ACTION_TOOL_SCHEMA,
    },
    {
      name: 'gimpshop.apply_recipe_with_variables',
      description: 'Apply a reusable template recipe with per-job variables such as headline, accent color, client name, and export suffix.',
      inputSchema: {
        type: 'object',
        required: ['recipe'],
        additionalProperties: false,
        properties: {
          recipe: AUTOMATION_RECIPE_SCHEMA,
          variables: AUTOMATION_VARIABLES_SCHEMA,
        },
      },
    },
    {
      name: 'gimpshop.apply_recipe_variant_queue',
      description: 'Run one templated recipe across multiple parameter sets and return a multi-variant report for social, thumbnail, product, or client-proof loops.',
      inputSchema: {
        type: 'object',
        required: ['recipe', 'variants'],
        additionalProperties: false,
        properties: {
          recipe: AUTOMATION_RECIPE_SCHEMA,
          variants: AUTOMATION_VARIANT_QUEUE_SCHEMA,
        },
      },
    },
    {
      name: 'gimpshop.run_project_batch',
      description: 'Queue one recipe across every document in a saved local Library project and return a durable local job receipt. It does not synchronously return a combined batch report. Reuse idempotencyKey only to retry the identical request.',
      inputSchema: {
        type: 'object',
        required: ['projectId', 'recipe'],
        additionalProperties: false,
        properties: {
          projectId: { type: 'string', description: 'Id of the saved Library project whose documents will be batched, in the project document order.' },
          idempotencyKey: { type: 'string', minLength: 8, maxLength: 96, pattern: '^[A-Za-z0-9_-]{8,96}$', description: 'Optional stable key for retrying the identical queued request.' },
          recipe: AUTOMATION_RECIPE_SCHEMA,
          variables: AUTOMATION_VARIABLES_SCHEMA,
        },
      },
    },
    ...Object.entries(PROJECT_MANAGEMENT_SCHEMAS).map(([command, inputSchema]) => ({ name: 'gimpshop.' + command.replaceAll('-', '_'), description: PROJECT_MANAGEMENT_DESCRIPTIONS[command as keyof typeof PROJECT_MANAGEMENT_SCHEMAS], inputSchema })),

  ],
  designerLoopTaskPacks: AUTOMATION_DESIGNER_LOOP_TASK_PACKS,
  builtInRecipeIds: BUILT_IN_AUTOMATION_RECIPES.map((recipe) => recipe.id),
  agentPlaybook: {
    format: 'markdown',
    title: `${APP_NAME} Automation Agent Playbook`,
    content: automationAgentPlaybookMarkdown(),
  },
} as const;

export interface AutomationApiToolDefinition {
  type: 'function';
  name: string;
  description: string;
  parameters: unknown;
  x_gimpshopToolName: string;
}

export function automationApiSafeToolName(name: string): string {
  return name.replace(/[^A-Za-z0-9_-]/g, '_');
}

export function automationCanonicalToolName(name: string): string {
  const exact = AUTOMATION_LLM_TOOL_MANIFEST.tools.find((tool) => tool.name === name);

  if (exact) {
    return exact.name;
  }

  const normalized = AUTOMATION_LLM_TOOL_MANIFEST.tools.find((tool) => automationApiSafeToolName(tool.name) === name);

  return normalized?.name ?? name;
}

export function automationApiToolDefinitions(): AutomationApiToolDefinition[] {
  return AUTOMATION_LLM_TOOL_MANIFEST.tools.map((tool) => ({
    type: 'function',
    name: automationApiSafeToolName(tool.name),
    description: tool.description,
    parameters: tool.inputSchema,
    x_gimpshopToolName: tool.name,
  }));
}

export function automationLlmPrompt(): string {
  return [
    `You are preparing an automation recipe in ${APP_NAME} for a designer.`,
    `Return only JSON that matches the ${APP_SHORT_NAME} Automation Recipe schema.`,
    'For repeatable loops, declare recipe.parameters and use {{parameterId}} placeholders in text, colors, file suffixes, and operator notes.',
    'When running a templated recipe through the browser API, pass variables as the second argument or as { id, variables } / { json, variables } in DOM event payloads.',
    'For multiple copy/design variants, pass an array of variable objects or { name, variables } jobs to runRecipeVariantsById or runRecipeJsonVariants.',
    'For a saved Library project, call gimpshop.run_project_batch with its projectId and a recipe; it queues a durable local job receipt rather than returning a combined batch report. Supply idempotencyKey only when retrying the identical request.',
    'If page globals or event constructors are unavailable, fill the Automation panel Agent Command textarea with JSON that matches the ' + APP_SHORT_NAME + ' Visible Agent Command schema, then click Run Agent Command.',
    'Use the same command names for DOM events and the visible Agent Command inbox.',
    'Run get-status as a preflight before editing so you know whether a document is open and which layer is active; if no document is open, prefer create-and-run-recipe-json or create-and-run-recipe-json-variants for one-step generated jobs, or use create-blank-document before later commands.',
    'For a capability not represented by a recipe step, call list-editor-commands, then preview-editor-command, then run-editor-command with the returned semantic id. Respect enabled, disabledReason, requiresInput, requiresConfirmation, parameters, and sideEffect.',
    'Only set run-editor-command.confirmed after user approval for destructive or external work. Only set allowUi when a human can finish the visible dialog. If preview-editor-command returns a parameters schema, send every declared parameter without a default (any that is optional or has a default may be left out) and no undeclared ones: values are validated exactly and an out-of-range value is refused, never clamped.',
    'Use run-openai-mock-edit for no-key visible-command proof. For a live provider run, use the external Node CLI handoff; the browser never accepts a provider key.',
    'Use the generated Agent Playbook for transport choice, visible fallback details, and Run Report checks.',
    'When the user describes a campaign, client, channel list, or recurring queue, call get-creative-brief-example or plan-creative-brief before hand-authoring task-pack ids.',
    'For common designer loops, call list-task-packs, get-task-pack-command, or run-task-pack-by-id before generating a new recipe from scratch.',
    'For a single image-processing request such as denoise, dehaze, equalize, oil paint, retinex, halftone, or content-aware fill, prefer gimpshop.apply_photo_action before hand-authoring a full recipe.',
    'Prefer editable steps over destructive edits: apply-photo-action, look presets, text layers, style presets, colors, resize, and export steps.',
    'Use operator-note for actions that still need a person: human file choice, logo replacement, and visual judgement about the image, including masking decided by eye. A command whose preview publishes a parameters schema is not one of those — send its parameters and run it.',
    'Built-in recipe ids: ' + BUILT_IN_AUTOMATION_RECIPES.map((recipe) => recipe.id).join(', '),
  ].join('\n');
}
