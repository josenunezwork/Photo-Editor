import { PROJECT_MANAGEMENT_SCHEMAS, isProjectManagementCommand } from './projectManagement';
import { errorMessage } from '@/lib/platform/errors';
import { isRecord } from '@/lib/guards';
import { AI_TREATMENT_UNSAFE_PHOTO_ACTION_IDS } from '@/lib/automation/project/aiTreatmentPlan';
import { automationCreativeBriefExample } from './briefs';
import {
  AUTOMATION_CONTINUATION_ROUTER_TOOL_NAME,
  AUTOMATION_CONTINUATION_SCHEMA_TOOL_NAME,
} from './toolCatalog';
import { AUTOMATION_AGENT_CAPABILITIES } from './agentCapabilities';
import { AUTOMATION_LLM_TOOL_MANIFEST, automationApiSafeToolName, automationCanonicalToolName } from './llmToolManifest';
import { AUTOMATION_PHOTO_ACTIONS, type AutomationRecipe } from './recipeTypes';
import { validateAutomationCommandText, type AutomationValidationReport } from './validation';

export interface AutomationToolCall {
  arguments: Record<string, unknown>;
  name: string;
}

export interface AutomationToolCallAdapterResult {
  agentCommand: Record<string, unknown>;
  agentCommandJson: string;
  capability: {
    command: string;
    producesRunReport: boolean;
    requiresOpenDocument: boolean;
    sideEffect: string;
    transports: readonly string[];
    validatesWith: string;
  } | null;
  toolCall: AutomationToolCall;
  validation: AutomationValidationReport;
}

/**
 * The complete set of canonical manifest tools the adapter can turn into a
 * visible Agent Command. Keeping this explicit makes manifest additions fail
 * contract validation until they gain a browser transport.
 */
export const AUTOMATION_TOOL_CALL_CONVERTER_TOOL_NAMES = [
  ...Object.keys(PROJECT_MANAGEMENT_SCHEMAS).map(command => 'gimpshop.' + command.replaceAll('-', '_')),
  'gimpshop.get_status',
  'gimpshop.list_editor_commands',
  'gimpshop.preview_editor_command',
  'gimpshop.run_editor_command',
  'gimpshop.get_creative_brief_example',
  'gimpshop.plan_creative_brief',
  'gimpshop.list_task_packs',
  'gimpshop.get_task_pack_command',
  'gimpshop.run_task_pack',
  'gimpshop.create_blank_document',
  'gimpshop.create_and_apply_recipe',
  'gimpshop.create_and_apply_recipe_variant_queue',
  'gimpshop.validate_recipe',
  'gimpshop.import_recipe',
  'gimpshop.apply_recipe',
  'gimpshop.apply_photo_action',
  'gimpshop.apply_recipe_with_variables',
  'gimpshop.apply_recipe_variant_queue',
  'gimpshop.run_project_batch',
] as const;

function isContinuationRouterName(name: string): boolean {
  return name === AUTOMATION_CONTINUATION_ROUTER_TOOL_NAME
    || name === automationApiSafeToolName(AUTOMATION_CONTINUATION_ROUTER_TOOL_NAME);
}

function isContinuationSchemaName(name: string): boolean {
  return name === AUTOMATION_CONTINUATION_SCHEMA_TOOL_NAME
    || name === automationApiSafeToolName(AUTOMATION_CONTINUATION_SCHEMA_TOOL_NAME);
}

function resolveContinuationToolCall(call: AutomationToolCall): { errors: string[]; toolCall: AutomationToolCall | null } {
  if (!isContinuationRouterName(call.name)) {
    return { errors: [], toolCall: call };
  }

  const requestedName = typeof call.arguments.tool === 'string' ? call.arguments.tool.trim() : '';
  const requestedArguments = call.arguments.arguments;

  if (requestedName.length === 0) {
    return { errors: ['gimpshop.invoke_tool requires a canonical tool name.'], toolCall: null };
  }

  if (isContinuationRouterName(requestedName)) {
    return { errors: ['gimpshop.invoke_tool cannot invoke itself.'], toolCall: null };
  }

  const canonicalName = automationCanonicalToolName(requestedName);

  if (!AUTOMATION_TOOL_CALL_CONVERTER_TOOL_NAMES.some((name) => name === canonicalName)) {
    return { errors: ['gimpshop.invoke_tool does not support tool: ' + requestedName], toolCall: null };
  }

  if (!isRecord(requestedArguments)) {
    return { errors: ['gimpshop.invoke_tool arguments must be an object.'], toolCall: null };
  }

  return {
    errors: [],
    toolCall: {
      arguments: requestedArguments,
      name: canonicalName,
    },
  };
}

function prettyJson(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

function parseArguments(value: unknown, errors: string[]): Record<string, unknown> {
  if (value === undefined) {
    return {};
  }

  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value) as unknown;

      if (isRecord(parsed)) {
        return parsed;
      }

      errors.push('Tool call arguments JSON must parse to an object.');
      return {};
    } catch (error) {
      errors.push(errorMessage(error, 'Tool call arguments JSON could not be parsed.'));
      return {};
    }
  }

  if (isRecord(value)) {
    return value;
  }

  errors.push('Tool call arguments must be an object or JSON object string.');
  return {};
}

export function automationToolCallExample(): AutomationToolCall {
  return {
    name: automationApiSafeToolName('gimpshop.plan_creative_brief'),
    arguments: { ...automationCreativeBriefExample() },
  };
}

export function automationPhotoActionToolCallExample(): AutomationToolCall {
  return {
    name: automationApiSafeToolName('gimpshop.apply_photo_action'),
    arguments: { action: 'denoise' },
  };
}

export function automationToolCallFromUnknown(value: unknown): { errors: string[]; toolCall: AutomationToolCall | null } {
  if (!isRecord(value)) {
    return { errors: ['Tool call must be an object.'], toolCall: null };
  }

  const source = isRecord(value.function) ? value.function : value;
  const errors: string[] = [];
  const name = typeof source.name === 'string' ? source.name.trim() : '';

  if (name.length === 0) {
    errors.push('Tool call requires a name string.');
  }

  const args = parseArguments(source.arguments, errors);

  if (errors.length > 0) {
    return { errors, toolCall: null };
  }

  return { errors: [], toolCall: { name, arguments: args } };
}

function recipePayload(args: Record<string, unknown>): unknown {
  return args.recipe ?? args.json ?? args;
}

const PROVIDER_RECIPE_EXECUTION_TOOL_NAMES = new Set<string>([
  'gimpshop.create_and_apply_recipe',
  'gimpshop.create_and_apply_recipe_variant_queue',
  'gimpshop.apply_recipe',
  'gimpshop.apply_recipe_with_variables',
  'gimpshop.apply_recipe_variant_queue',
  'gimpshop.run_project_batch',
  'gimpshop.run_project_selection',
]);

function providerRecipePayloadSafetyErrors(payload: unknown): string[] {
  let recipe = payload;

  if (typeof recipe === 'string') {
    try {
      recipe = JSON.parse(recipe) as unknown;
    } catch {
      // Normal command validation owns malformed JSON. This gate only refuses
      // a recognized context-sensitive action before it can become executable.
      return [];
    }
  }

  if (!isRecord(recipe) || !Array.isArray(recipe.steps)) return [];

  const unsafeAction = recipe.steps.find((step) => isRecord(step)
    && step.type === 'apply-photo-action'
    && typeof step.action === 'string'
    && AI_TREATMENT_UNSAFE_PHOTO_ACTION_IDS.includes(step.action as typeof AI_TREATMENT_UNSAFE_PHOTO_ACTION_IDS[number]));

  return unsafeAction && typeof unsafeAction.action === 'string'
    ? ['Provider recipe calls cannot execute ' + unsafeAction.action + ' without reviewed local spatial authority.']
    : [];
}

function providerToolCallSafetyErrors(call: AutomationToolCall): string[] {
  const toolName = automationCanonicalToolName(call.name);

  if (toolName === 'gimpshop.apply_photo_action') {
    const action = typeof call.arguments.action === 'string' ? call.arguments.action.trim() : '';

    if (AI_TREATMENT_UNSAFE_PHOTO_ACTION_IDS.includes(action as typeof AI_TREATMENT_UNSAFE_PHOTO_ACTION_IDS[number])) {
      return ['Provider tool calls cannot execute ' + action + ' without reviewed local spatial authority.'];
    }
  }

  if (PROVIDER_RECIPE_EXECUTION_TOOL_NAMES.has(toolName)) {
    return providerRecipePayloadSafetyErrors(recipePayload(call.arguments));
  }

  return [];
}

function photoActionRecipeFromArgs(args: Record<string, unknown>): { errors: string[]; recipe: AutomationRecipe | null } {
  const actionId = typeof args.action === 'string' ? args.action.trim() : '';
  const action = AUTOMATION_PHOTO_ACTIONS.find((candidate) => candidate.id === actionId);

  if (!action) {
    return {
      errors: ['gimpshop.apply_photo_action requires action to be one of: ' + AUTOMATION_PHOTO_ACTIONS.map((candidate) => candidate.id).join(', ')],
      recipe: null,
    };
  }

  const note = typeof args.note === 'string' && args.note.trim().length > 0 ? args.note.trim() : null;

  return {
    errors: [],
    recipe: {
      id: 'openai-photo-action-' + action.id,
      name: 'OpenAI ' + action.label,
      description: 'Apply the ' + action.label + ' photo action from an OpenAI tool call.',
      loop: 'product-cleanup',
      tags: ['openai', 'photo-action', action.id],
      steps: [
        { type: 'apply-photo-action', action: action.id },
        ...(note ? [{ type: 'operator-note' as const, note }] : []),
      ],
    },
  };
}

function agentCommandFromToolCall(call: AutomationToolCall): { agentCommand: Record<string, unknown> | null; errors: string[] } {
  const args = call.arguments;
  const toolName = automationCanonicalToolName(call.name);

  if (isContinuationSchemaName(call.name)) {
    const requestedTool = typeof args.tool === 'string' ? automationCanonicalToolName(args.tool) : '';

    if (!AUTOMATION_TOOL_CALL_CONVERTER_TOOL_NAMES.some((name) => name === requestedTool)) {
      return { agentCommand: null, errors: ['gimpshop.describe_tool requires one originally advertised canonical tool name.'] };
    }

    // The bridge's manifest response is the source of truth for the selected
    // typed schema. Do not convert this discovery call into an editor action.
    return { agentCommand: { command: 'get-manifest' }, errors: [] };
  }

  if (toolName === 'gimpshop.get_status') {
    return { agentCommand: { command: 'get-status' }, errors: [] };
  }

  if (toolName === 'gimpshop.list_editor_commands') {
    return { agentCommand: { command: 'list-editor-commands', payload: args }, errors: [] };
  }

  if (toolName === 'gimpshop.preview_editor_command') {
    return { agentCommand: { command: 'preview-editor-command', payload: args }, errors: [] };
  }

  if (toolName === 'gimpshop.run_editor_command') {
    if (Object.prototype.hasOwnProperty.call(args, 'confirmed') || Object.prototype.hasOwnProperty.call(args, 'allowUi')) {
      return { agentCommand: null, errors: ['Model tool calls cannot supply confirmation or UI authority.'] };
    }

    return { agentCommand: { command: 'run-editor-command', payload: args }, errors: [] };
  }

  if (toolName === 'gimpshop.get_creative_brief_example') {
    return { agentCommand: { command: 'get-creative-brief-example' }, errors: [] };
  }

  if (toolName === 'gimpshop.plan_creative_brief') {
    return { agentCommand: { command: 'plan-creative-brief', payload: args.brief ?? args }, errors: [] };
  }

  if (toolName === 'gimpshop.list_task_packs') {
    return { agentCommand: { command: 'list-task-packs' }, errors: [] };
  }

  if (toolName === 'gimpshop.get_task_pack_command') {
    return { agentCommand: { command: 'get-task-pack-command', payload: { id: args.id } }, errors: [] };
  }

  if (toolName === 'gimpshop.run_task_pack') {
    return { agentCommand: { command: 'run-task-pack-by-id', payload: { id: args.id } }, errors: [] };
  }

  if (toolName === 'gimpshop.create_blank_document') {
    return { agentCommand: { command: 'create-blank-document', payload: args }, errors: [] };
  }

  if (toolName === 'gimpshop.create_and_apply_recipe') {
    return { agentCommand: { command: 'create-and-run-recipe-json', payload: args }, errors: [] };
  }

  if (toolName === 'gimpshop.create_and_apply_recipe_variant_queue') {
    return { agentCommand: { command: 'create-and-run-recipe-json-variants', payload: args }, errors: [] };
  }

  if (toolName === 'gimpshop.validate_recipe') {
    return { agentCommand: { command: 'validate-recipe', payload: recipePayload(args) }, errors: [] };
  }

  if (toolName === 'gimpshop.import_recipe') {
    return { agentCommand: { command: 'import-recipe-json', payload: recipePayload(args) }, errors: [] };
  }

  if (toolName === 'gimpshop.apply_recipe') {
    return { agentCommand: { command: 'run-recipe-json', payload: recipePayload(args) }, errors: [] };
  }

  if (toolName === 'gimpshop.apply_photo_action') {
    const actionRecipe = photoActionRecipeFromArgs(args);

    return {
      agentCommand: actionRecipe.recipe ? { command: 'run-recipe-json', payload: actionRecipe.recipe } : null,
      errors: actionRecipe.errors,
    };
  }

  if (toolName === 'gimpshop.apply_recipe_with_variables') {
    return {
      agentCommand: {
        command: 'run-recipe-json',
        payload: {
          json: recipePayload(args),
          variables: isRecord(args.variables) ? args.variables : {},
        },
      },
      errors: [],
    };
  }

  if (toolName === 'gimpshop.apply_recipe_variant_queue') {
    return {
      agentCommand: {
        command: 'run-recipe-json-variants',
        payload: {
          jobs: Array.isArray(args.variants) ? args.variants : args.jobs,
          json: recipePayload(args),
        },
      },
      errors: [],
    };
  }

  const projectCommand = toolName.replace(/^gimpshop\./, '').replaceAll('_', '-');
  if (isProjectManagementCommand(projectCommand)) return { agentCommand: { command: projectCommand, payload: args }, errors: [] };

  if (toolName === 'gimpshop.run_project_batch') {
    return {
      agentCommand: {
        command: 'run-project-batch',
        payload: {
          projectId: args.projectId,
          recipe: args.recipe ?? args.json,
          idempotencyKey: args.idempotencyKey,
          variables: args.variables,
        },
      },
      errors: [],
    };
  }

  return { agentCommand: null, errors: ['Unsupported GIMPshop tool call: ' + call.name] };
}

export function automationToolCallToAgentCommand(call: AutomationToolCall): { errors: string[]; result: AutomationToolCallAdapterResult | null } {
  const resolved = resolveContinuationToolCall(call);

  if (!resolved.toolCall) {
    return { errors: resolved.errors, result: null };
  }

  const safetyErrors = providerToolCallSafetyErrors(resolved.toolCall);

  if (safetyErrors.length > 0) {
    return { errors: safetyErrors, result: null };
  }

  const mapped = agentCommandFromToolCall(resolved.toolCall);

  if (!mapped.agentCommand) {
    return { errors: mapped.errors, result: null };
  }

  const agentCommandJson = prettyJson(mapped.agentCommand);
  const validation = validateAutomationCommandText(agentCommandJson);
  const command = typeof mapped.agentCommand.command === 'string' ? mapped.agentCommand.command : '';
  const capability = AUTOMATION_AGENT_CAPABILITIES.find((item) => item.command === command) ?? null;

  return {
    errors: validation.ok ? [] : validation.errors,
    result: {
      agentCommand: mapped.agentCommand,
      agentCommandJson,
      capability: capability
        ? {
          command: capability.command,
          producesRunReport: capability.producesRunReport,
          requiresOpenDocument: capability.requiresOpenDocument,
          sideEffect: capability.sideEffect,
          transports: capability.transports,
          validatesWith: capability.validatesWith,
        }
        : null,
      toolCall: resolved.toolCall,
      validation,
    },
  };
}

export function automationToolCallTextToAgentCommand(text: string): { errors: string[]; result: AutomationToolCallAdapterResult | null } {
  let parsed: unknown;

  try {
    parsed = JSON.parse(text) as unknown;
  } catch (error) {
    return {
      errors: [errorMessage(error, 'Tool call JSON could not be parsed.')],
      result: null,
    };
  }

  const toolCall = automationToolCallFromUnknown(parsed);

  if (!toolCall.toolCall) {
    return { errors: toolCall.errors, result: null };
  }

  return automationToolCallToAgentCommand(toolCall.toolCall);
}

export function automationToolCallIndex(): {
  apiSafeToolNames: readonly string[];
  command: 'npm run automation:tool-call --';
  example: AutomationToolCall;
  supportedTools: readonly string[];
  usage: {
    emitCommand: string;
    example: string;
    validateGeneratedCommand: string;
  };
} {
  return {
    apiSafeToolNames: AUTOMATION_LLM_TOOL_MANIFEST.tools.map((tool) => automationApiSafeToolName(tool.name)),
    command: 'npm run automation:tool-call --',
    example: automationToolCallExample(),
    supportedTools: AUTOMATION_LLM_TOOL_MANIFEST.tools.map((tool) => tool.name),
    usage: {
      emitCommand: 'npm run automation:tool-call -- --call ./tool-call.json --out ./agent-command.json',
      example: 'npm run automation:tool-call -- --example',
      validateGeneratedCommand: 'npm run automation:validate -- --command ./agent-command.json',
    },
  };
}
