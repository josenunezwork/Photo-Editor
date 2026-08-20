import { AUTOMATION_LLM_TOOL_MANIFEST, automationApiSafeToolName, automationApiToolDefinitions, automationCanonicalToolName } from './llmToolManifest';
import { AUTOMATION_PHOTO_ACTIONS } from './recipeTypes';
import { AI_TREATMENT_PORTABLE_LOOK_IDS, AI_TREATMENT_UNSAFE_PHOTO_ACTION_IDS } from '../project/aiTreatmentPlan';
import { AI_TREATMENT_PROVIDER_DTO_SCHEMA } from '../project/aiTreatmentPlanningContract';
import { PROJECT_INTENT_PROVIDER_DTO_SCHEMA } from '../project/projectIntentPlanningSchema';

export interface AutomationFunctionToolDefinition {
  description: string;
  name: string;
  parameters: unknown;
  strict: false;
  type: 'function';
}

/**
 * The compact set remains able to reach the entire semantic editor surface:
 * discover a command, preview its safety requirements, then run it. Recipes
 * retain the expressive path for arbitrary schema-valid edits.
 */
export const AUTOMATION_GATEWAY_TOOL_NAMES = [
  'gimpshop.get_status',
  'gimpshop.list_editor_commands',
  'gimpshop.preview_editor_command',
  'gimpshop.run_editor_command',
  'gimpshop.validate_recipe',
  'gimpshop.apply_recipe',
  'gimpshop.create_and_apply_recipe',
] as const;

/**
 * A compact continuation tool, not a browser command. It can only resolve to
 * an originally advertised canonical tool and is converted through the normal
 * strict visible-Agent-Command adapter before any execution is considered.
 */
export const AUTOMATION_CONTINUATION_ROUTER_TOOL_NAME = 'gimpshop.invoke_tool';

/**
 * Stateless provider continuations do not retain the first-round schemas.
 * This read-only gateway lets a model ask for a single omitted contract before
 * it routes a complex call through `invoke_tool`. It deliberately maps to the
 * existing manifest reader rather than creating another execution surface.
 */
export const AUTOMATION_CONTINUATION_SCHEMA_TOOL_NAME = 'gimpshop.describe_tool';

export function automationContinuationSchemaToolDefinition(): AutomationFunctionToolDefinition {
  return {
    description: 'Read the exact typed input schema and no-execution contract for one originally advertised GIMPshop tool before invoking it through the continuation router. This is read-only and never edits a document.',
    name: automationApiSafeToolName(AUTOMATION_CONTINUATION_SCHEMA_TOOL_NAME),
    parameters: {
      additionalProperties: false,
      properties: {
        tool: {
          description: 'Canonical dotted name of one originally advertised GIMPshop tool whose typed contract is needed.',
          enum: AUTOMATION_LLM_TOOL_MANIFEST.tools.map((tool) => tool.name),
          type: 'string',
        },
      },
      required: ['tool'],
      type: 'object',
    },
    strict: false,
    type: 'function',
  };
}

export function automationContinuationRouterToolDefinition(): AutomationFunctionToolDefinition {
  return {
    description: 'Invoke one originally advertised GIMPshop automation tool during a compact continuation. Provide its canonical dotted name and the same object arguments required by that tool. This gateway never accepts raw Agent Command JSON.',
    name: automationApiSafeToolName(AUTOMATION_CONTINUATION_ROUTER_TOOL_NAME),
    parameters: {
      additionalProperties: false,
      properties: {
        arguments: {
          additionalProperties: true,
          description: 'Arguments for the selected canonical tool. Must be an object.',
          type: 'object',
        },
        tool: {
          description: 'Canonical dotted name of one originally advertised GIMPshop tool.',
          enum: AUTOMATION_LLM_TOOL_MANIFEST.tools.map((tool) => tool.name),
          type: 'string',
        },
      },
      required: ['tool', 'arguments'],
      type: 'object',
    },
    strict: false,
    type: 'function',
  };
}

function canonicalToolName(definition: AutomationFunctionToolDefinition): string {
  return automationCanonicalToolName(definition.name);
}

const MODEL_EDITOR_COMMAND_SCHEMA = {
  additionalProperties: false,
  properties: {
    id: {
      description: 'Semantic editor command id returned by list_editor_commands and preview_editor_command.',
      type: 'string',
    },
  },
  required: ['id'],
  type: 'object',
} as const;

function modelFacingToolDefinition(tool: ReturnType<typeof automationApiToolDefinitions>[number]): AutomationFunctionToolDefinition {
  const isEditorCommand = automationCanonicalToolName(tool.name) === 'gimpshop.run_editor_command';

  return {
    description: isEditorCommand
      ? 'Propose one reviewed semantic editor command by id. Local command preparation decides confirmation and visible-dialog authority immediately before dispatch.'
      : tool.description,
    name: tool.name,
    parameters: isEditorCommand ? MODEL_EDITOR_COMMAND_SCHEMA : tool.parameters,
    strict: false,
    type: 'function',
  };
}

export function automationFullToolDefinitions(): AutomationFunctionToolDefinition[] {
  return automationApiToolDefinitions().map(modelFacingToolDefinition);
}

export function automationGatewayToolDefinitions(
  allDefinitions = automationFullToolDefinitions(),
): AutomationFunctionToolDefinition[] {
  const gatewayNames = new Set<string>(AUTOMATION_GATEWAY_TOOL_NAMES);

  return allDefinitions.filter((definition) => gatewayNames.has(canonicalToolName(definition)));
}

/**
 * The local AI Treatment companion is a recipe compiler, not a generic agent.
 * It may propose one schema-valid recipe or report one closed capability gap
 * for strict local replay; it cannot discover, invoke, or route to editor
 * commands and broader automation tools.
 */
export function aiTreatmentPlanningToolDefinitionsForRound(
  round: number,
  previouslyCalledToolNames: readonly string[],
  allDefinitions = automationFullToolDefinitions(),
): AutomationFunctionToolDefinition[] {
  void round;
  void previouslyCalledToolNames;

  void allDefinitions;
  // This schema is intentionally independent from the general recipe grammar:
  // AI Treatment is a compiler for one closed execution profile, not a generic
  // automation escape hatch. Runtime parsing remains the authority.
  const recipeTool: AutomationFunctionToolDefinition = {
    description: 'Propose exactly one flat AI Treatment DTO: optional resize; safe photo actions; at most one audited portable look after photos; text only after a leading resize. GIMPshop Web supplies recipe metadata, phase types, and final PNG export locally.',
    name: automationApiSafeToolName('gimpshop.apply_recipe'),
    parameters: AI_TREATMENT_PROVIDER_DTO_SCHEMA,
    strict: false, type: 'function',
  };
  const capabilityGapTool: AutomationFunctionToolDefinition = {
    description: 'Report that the requested treatment cannot be faithfully represented by this closed AI Treatment replay profile. This is terminal and never executes an editor command.',
    name: automationApiSafeToolName('gimpshop.report_capability_gap'),
    parameters: {
      additionalProperties: false,
      properties: {
        outcome: { enum: ['capability-gap'], type: 'string' },
      },
      required: ['outcome'],
      type: 'object',
    },
    strict: false,
    type: 'function',
  };
  return [recipeTool, capabilityGapTool];
}

/**
 * Project Intent has its own deliberately closed planning conversation. Unlike
 * the generic catalog it cannot route, invoke, or submit an Agent Command.
 */
export function projectIntentPlanningToolDefinitionsForRound(
  round: number,
  previouslyCalledToolNames: readonly string[],
): AutomationFunctionToolDefinition[] {
  const describeName = automationApiSafeToolName('gimpshop.describe_tool');
  const submitTool: AutomationFunctionToolDefinition = {
    description: 'Submit one bounded project-intent proposal. GIMPshop Web binds project targets, classifications, identifiers, and any required look snapshots locally; this never executes the proposal.',
    name: automationApiSafeToolName('gimpshop.submit_project_intent'),
    parameters: PROJECT_INTENT_PROVIDER_DTO_SCHEMA,
    strict: false,
    type: 'function',
  };
  // A description is a single, local, read-only clarification turn. Stateless
  // provider continuations must not get a second describe tool or a generic
  // catalog: after that response the only legal outcome is a terminal DTO.
  if (round > 0 || previouslyCalledToolNames.includes(describeName)) return [submitTool];
  return [
    {
      description: 'Describe one locally published GIMPshop capability for planning. This only returns local metadata and never executes a command.',
      name: automationApiSafeToolName('gimpshop.describe_tool'),
      parameters: {
        additionalProperties: false,
        properties: { tool: { enum: AUTOMATION_LLM_TOOL_MANIFEST.tools.map((tool) => tool.name), type: 'string' } },
        required: ['tool'],
        type: 'object',
      },
      strict: false,
      type: 'function',
    },
    submitTool,
  ];
}

/**
 * Every provider round sends only the compact common gateway, a read-only
 * schema gateway, and a validated continuation router. The router retains
 * access to all canonical typed capabilities without resending their schemas;
 * the schema gateway is available before an omitted complex call needs its
 * precise contract. `automationFullToolDefinitions` remains available for
 * manifests and explicit full-catalog consumers.
 */
export function automationToolDefinitionsForRound(
  round: number,
  previouslyCalledToolNames: readonly string[],
  allDefinitions = automationFullToolDefinitions(),
): AutomationFunctionToolDefinition[] {
  void round;
  void previouslyCalledToolNames;
  const retainedNames = new Set<string>(AUTOMATION_GATEWAY_TOOL_NAMES);

  return [
    ...allDefinitions.filter((definition) => retainedNames.has(canonicalToolName(definition))),
    automationContinuationSchemaToolDefinition(),
    automationContinuationRouterToolDefinition(),
  ];
}
