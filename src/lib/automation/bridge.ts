import type { AutomationRecipe } from './recipes';

export const AUTOMATION_BROWSER_GLOBAL = 'window.gimpshopAutomation';
export const AUTOMATION_COMMAND_EVENT = 'gimpshop:automation-command';
export const OPENAI_AUTOMATION_BROWSER_RUN_EVENT = 'gimpshop:openai-automation-run';
export const AUTOMATION_RESULT_EVENT = 'gimpshop:automation-result';
export const AUTOMATION_REPORT_EVENT = 'gimpshop:automation-report';
export const AUTOMATION_MANIFEST_ELEMENT_ID = 'gimpshop-automation-manifest';
export const AUTOMATION_READY_ATTRIBUTE = 'data-gimpshop-automation';

export const AUTOMATION_BROWSER_API_METHODS = [
  'listRecipes()',
  'getManifest()',
  'getPrompt()',
  'getStatus()',
  'listEditorCommands(request?)',
  'previewEditorCommand(request)',
  'runEditorCommand(request)',
  'getOpenAiEditStatus()',
  'runOpenAiEdit(payload)',
  'runOpenAiMockEdit(payload)',
  'runOpenAiLiveSmoke()',
  'runOpenAiMockSmoke()',
  'runOpenAiMockSourceImageSmoke()',
  'getCreativeBriefExample()',
  'planCreativeBrief(briefOrJson)',
  'listTaskPacks()',
  'getTaskPackCommand(id)',
  'createBlankDocument(payload)',
  'openImageDataUrl(payload)',
  'createAndRunRecipeJson(payload)',
  'createAndRunRecipeJsonVariants(payload)',
  'validateRecipe(recipeOrJson)',
  'importRecipeJson(json)',
  'deleteCustomRecipe(id)',
  'runRecipeById(id, variables?)',
  'runRecipeJson(json, variables?)',
  'runRecipeVariantsById(id, jobs)',
  'runRecipeJsonVariants(json, jobs)',
  'runTaskPackById(id)',
] as const;

export const AUTOMATION_EVENT_COMMANDS = [
  'list-recipes',
  'get-manifest',
  'get-prompt',
  'get-status',
  'list-editor-commands',
  'preview-editor-command',
  'run-editor-command',
  'get-openai-edit-status',
  'run-openai-edit',
  'run-openai-mock-edit',
  'get-creative-brief-example',
  'plan-creative-brief',
  'list-task-packs',
  'get-task-pack-command',
  'create-blank-document',
  'open-image-data-url',
  'create-and-run-recipe-json',
  'create-and-run-recipe-json-variants',
  'validate-recipe',
  'import-recipe-json',
  'delete-custom-recipe',
  'run-recipe-by-id',
  'run-recipe-json',
  'run-recipe-variants-by-id',
  'run-recipe-json-variants',
  'run-task-pack-by-id',
] as const;

export const AUTOMATION_BRIDGE_SELF_TEST_RECIPE: AutomationRecipe = {
  id: 'bridge-self-test',
  name: 'Bridge Self-Test',
  description: 'Validates the GIMPshop automation recipe contract without editing the document.',
  loop: 'proofing-handoff',
  tags: ['automation', 'self-test'],
  steps: [
    { type: 'operator-note', note: 'Automation bridge contract is reachable.' },
  ],
};

export type AutomationBridgeHealthStatus = 'ready' | 'ready-no-document' | 'offline';

export interface AutomationBridgeHealthInput {
  apiMethodCount: number;
  builtInRecipeCount: number;
  customRecipeCount: number;
  eventCommandCount: number;
  hasCanvasActions: boolean;
  hasDocument: boolean;
}

export interface AutomationBridgeHealthCheck {
  detail: string;
  id: 'recipes' | 'api' | 'events' | 'canvas-actions' | 'document';
  label: string;
  ok: boolean;
  required: boolean;
}

export interface AutomationBridgeHealth {
  checks: AutomationBridgeHealthCheck[];
  status: AutomationBridgeHealthStatus;
  summary: string;
}

export function automationBridgeHealth(input: AutomationBridgeHealthInput): AutomationBridgeHealth {
  const checks: AutomationBridgeHealthCheck[] = [
    {
      detail: input.builtInRecipeCount.toString() + ' built-ins, ' + input.customRecipeCount.toString() + ' custom',
      id: 'recipes',
      label: 'Recipe library',
      ok: input.builtInRecipeCount >= 5,
      required: true,
    },
    {
      detail: input.apiMethodCount.toString() + ' browser methods',
      id: 'api',
      label: 'Window API',
      ok: input.apiMethodCount >= AUTOMATION_BROWSER_API_METHODS.length,
      required: true,
    },
    {
      detail: input.eventCommandCount.toString() + ' DOM commands',
      id: 'events',
      label: 'Event gateway',
      ok: input.eventCommandCount >= AUTOMATION_EVENT_COMMANDS.length,
      required: true,
    },
    {
      detail: input.hasCanvasActions ? 'Runtime actions registered' : 'Canvas actions are still mounting',
      id: 'canvas-actions',
      label: 'Runtime',
      ok: input.hasCanvasActions,
      required: true,
    },
    {
      detail: input.hasDocument ? 'Active document can run recipes' : 'Open or create a document to run edit/export steps',
      id: 'document',
      label: 'Document',
      ok: input.hasDocument,
      required: false,
    },
  ];
  const requiredReady = checks.every((check) => !check.required || check.ok);
  const status: AutomationBridgeHealthStatus = requiredReady
    ? input.hasDocument ? 'ready' : 'ready-no-document'
    : 'offline';

  return {
    checks,
    status,
    summary: status === 'ready'
      ? 'Bridge ready for agents and runnable recipes.'
      : status === 'ready-no-document'
        ? 'Bridge ready for agents; open a document before running recipes.'
        : 'Bridge not ready yet.',
  };
}
