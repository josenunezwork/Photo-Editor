import { isProjectManagementCommand } from './projectManagement';
import { errorMessage } from '@/lib/platform/errors';
import { parseAutomationCommandJson, type AutomationPanelCommand } from './commands';
import {
  automationCreativeBriefExample,
  automationCreativeBriefFromUnknown,
  automationCreativeBriefIndex,
  automationJobSheetFromCreativeBrief,
} from './briefs';
import {
  automationJobSheetExample,
  automationJobSheetFromUnknown,
  automationJobSheetIndex,
  automationJobSheetRun,
} from './jobSheets';
import { AUTOMATION_AGENT_CAPABILITIES, type AutomationAgentCapability } from './agentCapabilities';
import { AUTOMATION_AGENT_COMMAND_EXAMPLES } from './agentCommandSchema';
import { BUILT_IN_AUTOMATION_RECIPES } from './builtInRecipes';
import { AUTOMATION_DESIGNER_LOOP_TASK_PACKS } from './designerLoopTaskPacks';
import { AUTOMATION_LLM_TOOL_MANIFEST, automationApiSafeToolName, automationApiToolDefinitions } from './llmToolManifest';
import { automationRecipeStats } from './recipeStats';
import { type AutomationRecipe } from './recipeTypes';
import { parseAutomationRecipeJson, validateAutomationRecipe } from './recipeValidation';
import { AUTOMATION_EVENT_COMMANDS } from './bridge';
import { AUTOMATION_COMMAND_MANIFEST, type AutomationCommandDescriptorShape } from './commandManifest';
import { automationTaskPackIndex } from './taskPacks';
import { AUTOMATION_TOOL_CALL_CONVERTER_TOOL_NAMES } from './toolCallNames';

export interface AutomationValidationReport {
  bundleCount?: number;
  command?: string;
  errors: string[];
  jobCount?: number;
  ok: boolean;
  recipeId?: string;
  recipeName?: string;
  stepCount?: number;
  summary: string;
  variantCount?: number;
  warningCount?: number;
}

function recipeReport(recipe: AutomationRecipe, summary: string): AutomationValidationReport {
  return {
    errors: [],
    ok: true,
    recipeId: recipe.id,
    recipeName: recipe.name,
    stepCount: automationRecipeStats(recipe).totalStepCount,
    summary,
  };
}

function invalidReport(errors: string[], summary: string, command?: string): AutomationValidationReport {
  return { command, errors, ok: false, summary };
}

export function validateAutomationRecipeText(text: string): AutomationValidationReport {
  const parsed = parseAutomationRecipeJson(text);

  if (!parsed.recipe) {
    return invalidReport(parsed.errors, 'Recipe JSON is invalid.');
  }

  return recipeReport(parsed.recipe, 'Recipe is valid.');
}

export function validateAutomationJobSheetText(text: string): AutomationValidationReport {
  let parsedJson: unknown;

  try {
    parsedJson = JSON.parse(text);
  } catch (error) {
    return invalidReport([
      errorMessage(error, 'Job sheet JSON could not be parsed.'),
    ], 'Automation job sheet JSON is invalid.');
  }

  const parsed = automationJobSheetFromUnknown(parsedJson);

  if (!parsed.sheet) {
    return invalidReport(parsed.errors, 'Automation job sheet is invalid.');
  }

  const run = automationJobSheetRun(parsed.sheet);

  return {
    bundleCount: run.manifest.bundleCount,
    errors: run.errors,
    jobCount: run.manifest.jobCount,
    ok: run.ok,
    summary: run.ok
      ? 'Automation job sheet is valid and all generated bundle commands passed validation.'
      : 'Automation job sheet has errors.',
  };
}

export function validateAutomationBriefText(text: string): AutomationValidationReport {
  let parsedJson: unknown;

  try {
    parsedJson = JSON.parse(text);
  } catch (error) {
    return invalidReport([
      errorMessage(error, 'Creative brief JSON could not be parsed.'),
    ], 'Automation creative brief JSON is invalid.');
  }

  const parsed = automationCreativeBriefFromUnknown(parsedJson);

  if (!parsed.brief) {
    return invalidReport(parsed.errors, 'Automation creative brief is invalid.');
  }

  const plan = automationJobSheetFromCreativeBrief(parsed.brief);
  const run = automationJobSheetRun(plan.sheet);

  return {
    bundleCount: run.manifest.bundleCount,
    errors: run.errors,
    jobCount: run.manifest.jobCount,
    ok: run.ok,
    summary: run.ok
      ? 'Automation creative brief is valid and plans into a runnable job sheet.'
      : 'Automation creative brief planned into a job sheet with errors.',
    warningCount: plan.warnings.length,
  };
}

function validateEmbeddedRecipe(command: AutomationPanelCommand, summary: string): AutomationValidationReport {
  if (
    command.command !== 'create-and-run-recipe-json'
    && command.command !== 'create-and-run-recipe-json-variants'
    && command.command !== 'import-recipe-json'
    && command.command !== 'run-recipe-json'
    && command.command !== 'run-recipe-json-variants'
    && command.command !== 'validate-recipe'
  ) {
    return { command: command.command, errors: [], ok: true, summary };
  }

  const parsed = parseAutomationRecipeJson(command.json);

  if (!parsed.recipe) {
    return invalidReport(parsed.errors, summary + ' Embedded recipe is invalid.', command.command);
  }

  return {
    ...recipeReport(parsed.recipe, summary + ' Embedded recipe is valid.'),
    command: command.command,
    variantCount: command.command === 'run-recipe-json-variants' || command.command === 'create-and-run-recipe-json-variants'
      ? command.jobs.length
      : undefined,
  };
}

export function validateAutomationCommandText(text: string): AutomationValidationReport {
  const parsed = parseAutomationCommandJson(text);

  if (!parsed.command) {
    return invalidReport(parsed.errors, 'Agent command JSON is invalid.');
  }

  const command = parsed.command;

  if (command.command === 'run-openai-edit' || command.command === 'get-openai-edit-status') {
    return invalidReport(
      ['Browser provider commands were removed. Use run-openai-mock-edit for deterministic browser work or the external Node CLI handoff for provider-backed work.'],
      'Agent command uses a retired browser provider path.',
      command.command,
    );
  }

  if (command.command === 'get-task-pack-command' || command.command === 'run-task-pack-by-id') {
    const pack = AUTOMATION_DESIGNER_LOOP_TASK_PACKS.find((candidate) => candidate.id === command.id);

    if (!pack) {
      return invalidReport(['Automation task pack "' + command.id + '" was not found.'], 'Agent command references an unknown task pack.', command.command);
    }

    return {
      command: command.command,
      errors: [],
      ok: true,
      recipeId: pack.command.payload.json.id,
      recipeName: pack.command.payload.json.name,
      summary: 'Agent command is valid and references a shipped designer loop task pack.',
      variantCount: pack.command.command === 'create-and-run-recipe-json-variants'
        ? pack.command.payload.jobs.length
        : undefined,
    };
  }

  if (command.command === 'run-recipe-by-id' || command.command === 'run-recipe-variants-by-id' || command.command === 'delete-custom-recipe') {
    const builtIn = BUILT_IN_AUTOMATION_RECIPES.find((recipe) => recipe.id === command.id);

    return {
      command: command.command,
      errors: [],
      ok: true,
      recipeId: command.id,
      recipeName: builtIn?.name,
      summary: builtIn ? 'Agent command is valid and references a built-in recipe.' : 'Agent command is valid; referenced recipe id must exist in the browser session.',
      variantCount: command.command === 'run-recipe-variants-by-id' ? command.jobs.length : undefined,
    };
  }

  if (
    command.command === 'list-recipes'
    || command.command === 'list-task-packs'
    || command.command === 'get-creative-brief-example'
    || command.command === 'get-manifest'
    || command.command === 'get-prompt'
    || command.command === 'get-status'
  ) {
    return {
      command: command.command,
      errors: [],
      ok: true,
      summary: 'Read-only agent command is valid.',
    };
  }

  if (command.command === 'plan-creative-brief') {
    const plan = automationJobSheetFromCreativeBrief(command.brief);
    const run = automationJobSheetRun(plan.sheet);

    return {
      bundleCount: run.manifest.bundleCount,
      command: command.command,
      errors: run.errors,
      jobCount: run.manifest.jobCount,
      ok: run.ok,
      summary: run.ok
        ? 'Agent command creative brief is valid and plans into a runnable job sheet.'
        : 'Agent command creative brief planned into a job sheet with errors.',
      warningCount: plan.warnings.length,
    };
  }

  if (command.command === 'create-blank-document') {
    return {
      command: command.command,
      errors: [],
      ok: true,
      summary: 'Document bootstrap agent command is valid.',
    };
  }

  if (command.command === 'run-openai-mock-edit') {
    return {
      command: command.command,
      errors: [],
      ok: true,
      summary: 'OpenAI mock AI edit command is valid and can run without a provider key.',
    };
  }

  if (isProjectManagementCommand(command.command)) {
    return { command: command.command, errors: [], ok: true, summary: 'Project command is valid; current membership is checked in the browser.' };
  }

  if (command.command === 'run-local-method') {
    return { command: command.command, errors: [], ok: true, summary: 'Local method request is structurally valid; installed capabilities and parameter ranges are checked before execution.' };
  }

  if (command.command === 'compile-layer-program') {
    return { command: command.command, errors: [], ok: true, summary: 'Layer program compile request is structurally valid; roles and bounds are verified on-device at zero model tokens.' };
  }

  if (command.command === 'run-layer-program') {
    return { command: command.command, errors: [], ok: true, summary: 'Layer program run request is structurally valid; detached on-device execution uses zero model tokens and makes no provider calls.' };
  }

  if (command.command === 'run-project-batch') {
    const recipe = parseAutomationRecipeJson(command.recipe);

    if (!recipe.recipe) {
      return invalidReport(recipe.errors, 'Agent command project batch recipe is invalid.', command.command);
    }

    return {
      ...recipeReport(recipe.recipe, 'Agent command project batch is valid; the referenced project must exist in the browser Library.'),
      command: command.command,
    };
  }

  return validateEmbeddedRecipe(command, 'Agent command is valid.');
}

/**
 * Cross-checks the prose capability registry against the command manifest by
 * identity, in both directions. Pure and parameterised so an injected mismatch
 * can be tested directly; `validateAutomationManifestContract` calls it with the
 * shipped tables.
 *
 * Every rule here is a fail-closed identity rule, not a count: the registry must
 * describe exactly the published DOM-event commands, must name each command's
 * manifest browser method, and must not claim a transport the manifest withholds.
 */
export function automationCapabilityManifestErrors(
  capabilities: readonly AutomationAgentCapability[],
  manifest: readonly AutomationCommandDescriptorShape[],
  publishedCommands: readonly string[],
): string[] {
  const errors: string[] = [];
  const capabilityCommands = capabilities.map((capability) => capability.command);
  const uniqueCapabilityCommands = new Set<string>(capabilityCommands);

  if (uniqueCapabilityCommands.size !== capabilityCommands.length) {
    errors.push('Agent capability map must not contain duplicate commands.');
  }

  for (const command of publishedCommands) {
    if (!uniqueCapabilityCommands.has(command)) {
      errors.push('Agent capability map must include ' + command + '.');
    }
  }

  // Identity, not coverage: the registry must not describe a command the
  // manifest does not publish on the DOM event transport either.
  const publishedEventCommands = new Set<string>(publishedCommands);

  for (const command of uniqueCapabilityCommands) {
    if (!publishedEventCommands.has(command)) {
      errors.push('Agent capability map must not describe unpublished command ' + command + '.');
    }
  }

  const declaredByCommand = new Map<string, AutomationCommandDescriptorShape>(
    manifest
      .filter((descriptor): descriptor is AutomationCommandDescriptorShape & { command: string } => descriptor.command !== null)
      .map((descriptor) => [descriptor.command, descriptor]),
  );

  for (const capability of capabilities) {
    const descriptor = declaredByCommand.get(capability.command);

    // The manifest pairs each command with its window API method. A capability
    // that names a different method is drift the old count checks could not see.
    if (descriptor?.browserMethod !== capability.browserMethod) {
      errors.push(
        'Agent capability ' + capability.command + ' must name the manifest browser method '
          + (descriptor?.browserMethod ?? 'none') + '.',
      );
    }

    if (!capability.transports.includes('dom-event') || !capability.transports.includes('visible-fallback')) {
      errors.push('Agent capability ' + capability.command + ' must document DOM event and visible fallback transports.');
    }

    if (capability.producesRunReport && capability.sideEffect !== 'document') {
      errors.push('Agent capability ' + capability.command + ' cannot produce a run report without a document side effect.');
    }

    // A capability must never advertise reach the manifest withholds.
    for (const transport of capability.transports) {
      if (descriptor && !(descriptor.transports as readonly string[]).includes(transport)) {
        errors.push(
          'Agent capability ' + capability.command + ' claims transport ' + transport
            + ' the command manifest does not publish.',
        );
      }
    }
  }

  return errors;
}

export function validateAutomationManifestContract(): AutomationValidationReport {
  const errors: string[] = [];

  for (const recipe of BUILT_IN_AUTOMATION_RECIPES) {
    const validation = validateAutomationRecipe(recipe);

    validation.errors.forEach((error) => errors.push(recipe.id + ': ' + error));
  }

  for (const example of AUTOMATION_AGENT_COMMAND_EXAMPLES) {
    const validation = validateAutomationCommandText(JSON.stringify(example.command));

    validation.errors.forEach((error) => errors.push(example.label + ': ' + error));
  }

  for (const pack of AUTOMATION_DESIGNER_LOOP_TASK_PACKS) {
    const validation = validateAutomationCommandText(JSON.stringify(pack.command));

    validation.errors.forEach((error) => errors.push(pack.id + ': ' + error));
  }

  const jobSheetValidation = validateAutomationJobSheetText(JSON.stringify(automationJobSheetExample()));
  const briefValidation = validateAutomationBriefText(JSON.stringify(automationCreativeBriefExample()));

  jobSheetValidation.errors.forEach((error) => errors.push('example job sheet: ' + error));
  briefValidation.errors.forEach((error) => errors.push('example creative brief: ' + error));

  if (!AUTOMATION_LLM_TOOL_MANIFEST.tools.some((tool) => tool.name === 'gimpshop.get_status')) {
    errors.push('LLM tool manifest must include gimpshop.get_status.');
  }

  if (!AUTOMATION_LLM_TOOL_MANIFEST.tools.some((tool) => tool.name === 'gimpshop.list_editor_commands')) {
    errors.push('LLM tool manifest must include gimpshop.list_editor_commands.');
  }

  if (!AUTOMATION_LLM_TOOL_MANIFEST.tools.some((tool) => tool.name === 'gimpshop.preview_editor_command')) {
    errors.push('LLM tool manifest must include gimpshop.preview_editor_command.');
  }

  if (!AUTOMATION_LLM_TOOL_MANIFEST.tools.some((tool) => tool.name === 'gimpshop.run_editor_command')) {
    errors.push('LLM tool manifest must include gimpshop.run_editor_command.');
  }

  if (!AUTOMATION_LLM_TOOL_MANIFEST.tools.some((tool) => tool.name === 'gimpshop.list_task_packs')) {
    errors.push('LLM tool manifest must include gimpshop.list_task_packs.');
  }

  if (!AUTOMATION_LLM_TOOL_MANIFEST.tools.some((tool) => tool.name === 'gimpshop.get_task_pack_command')) {
    errors.push('LLM tool manifest must include gimpshop.get_task_pack_command.');
  }

  if (!AUTOMATION_LLM_TOOL_MANIFEST.tools.some((tool) => tool.name === 'gimpshop.plan_creative_brief')) {
    errors.push('LLM tool manifest must include gimpshop.plan_creative_brief.');
  }

  if (!AUTOMATION_LLM_TOOL_MANIFEST.tools.some((tool) => tool.name === 'gimpshop.run_task_pack')) {
    errors.push('LLM tool manifest must include gimpshop.run_task_pack.');
  }

  if (!AUTOMATION_LLM_TOOL_MANIFEST.tools.some((tool) => tool.name === 'gimpshop.create_blank_document')) {
    errors.push('LLM tool manifest must include gimpshop.create_blank_document.');
  }

  if (!AUTOMATION_LLM_TOOL_MANIFEST.tools.some((tool) => tool.name === 'gimpshop.create_and_apply_recipe')) {
    errors.push('LLM tool manifest must include gimpshop.create_and_apply_recipe.');
  }

  if (!AUTOMATION_LLM_TOOL_MANIFEST.tools.some((tool) => tool.name === 'gimpshop.create_and_apply_recipe_variant_queue')) {
    errors.push('LLM tool manifest must include gimpshop.create_and_apply_recipe_variant_queue.');
  }

  if (AUTOMATION_LLM_TOOL_MANIFEST.designerLoopTaskPacks.length < 4) {
    errors.push('LLM tool manifest must include designer loop task packs.');
  }

  const apiToolDefinitions = automationApiToolDefinitions();
  const apiToolNames = apiToolDefinitions.map((tool) => tool.name);
  const uniqueApiToolNames = new Set(apiToolNames);

  if (apiToolDefinitions.length !== AUTOMATION_LLM_TOOL_MANIFEST.tools.length) {
    errors.push('API tool definitions must include every LLM tool manifest entry.');
  }

  if (uniqueApiToolNames.size !== apiToolNames.length) {
    errors.push('API tool definitions must not contain duplicate names.');
  }

  for (const tool of AUTOMATION_LLM_TOOL_MANIFEST.tools) {
    const apiName = automationApiSafeToolName(tool.name);
    const definition = apiToolDefinitions.find((candidate) => candidate.x_gimpshopToolName === tool.name);

    if (!definition) {
      errors.push('API tool definitions must include canonical tool ' + tool.name + '.');
    } else if (definition.name !== apiName) {
      errors.push('API tool definition for ' + tool.name + ' must use normalized name ' + apiName + '.');
    } else if (definition.name.includes('.')) {
      errors.push('API tool definition name must be API-safe: ' + definition.name + '.');
    } else if (definition.description !== tool.description) {
      errors.push('API tool definition must preserve the description for ' + tool.name + '.');
    }
  }

  const converterToolNames = new Set<string>(AUTOMATION_TOOL_CALL_CONVERTER_TOOL_NAMES);

  for (const tool of AUTOMATION_LLM_TOOL_MANIFEST.tools) {
    if (!converterToolNames.has(tool.name)) {
      errors.push('Tool-call adapter must convert advertised tool ' + tool.name + '.');
    }
  }

  for (const toolName of converterToolNames) {
    if (!AUTOMATION_LLM_TOOL_MANIFEST.tools.some((tool) => tool.name === toolName)) {
      errors.push('Tool-call adapter must not advertise unknown tool ' + toolName + '.');
    }
  }

  errors.push(...automationCapabilityManifestErrors(
    AUTOMATION_AGENT_CAPABILITIES,
    AUTOMATION_COMMAND_MANIFEST,
    AUTOMATION_EVENT_COMMANDS,
  ));

  const taskPackIndex = automationTaskPackIndex();
  const jobSheetIndex = automationJobSheetIndex();
  const creativeBriefIndex = automationCreativeBriefIndex();

  if (taskPackIndex.packs.length !== AUTOMATION_DESIGNER_LOOP_TASK_PACKS.length) {
    errors.push('Local task-pack CLI index must include every shipped designer loop task pack.');
  }

  if (!taskPackIndex.usage.emitCommand.includes('--format command')) {
    errors.push('Local task-pack CLI index must document command JSON emission.');
  }

  if (!jobSheetIndex.usage.emitBundles.includes('automation:job-sheet')) {
    errors.push('Local job-sheet CLI index must document bundle emission.');
  }

  if (!jobSheetIndex.usage.validateSheet.includes('--job-sheet')) {
    errors.push('Local job-sheet CLI index must document job-sheet validation.');
  }

  if (!creativeBriefIndex.usage.emitJobSheet.includes('automation:brief')) {
    errors.push('Local creative-brief CLI index must document job-sheet planning.');
  }

  if (!creativeBriefIndex.usage.validateBrief.includes('--brief')) {
    errors.push('Local creative-brief CLI index must document brief validation.');
  }

  if (!JSON.stringify(AUTOMATION_LLM_TOOL_MANIFEST.browserApi.visibleFallback.commandSchema).includes('get-status')) {
    errors.push('Visible fallback command schema must include get-status.');
  }

  if (JSON.stringify(AUTOMATION_LLM_TOOL_MANIFEST.browserApi.visibleFallback.commandSchema).includes('get-openai-edit-status')) {
    errors.push('Visible fallback command schema must not expose get-openai-edit-status.');
  }

  if (!JSON.stringify(AUTOMATION_LLM_TOOL_MANIFEST.browserApi.visibleFallback.commandSchema).includes('create-blank-document')) {
    errors.push('Visible fallback command schema must include create-blank-document.');
  }

  if (!JSON.stringify(AUTOMATION_LLM_TOOL_MANIFEST.browserApi.visibleFallback.commandSchema).includes('create-and-run-recipe-json')) {
    errors.push('Visible fallback command schema must include create-and-run-recipe-json.');
  }

  if (!JSON.stringify(AUTOMATION_LLM_TOOL_MANIFEST.browserApi.visibleFallback.commandSchema).includes('plan-creative-brief')) {
    errors.push('Visible fallback command schema must include plan-creative-brief.');
  }

  return {
    errors,
    ok: errors.length === 0,
    summary: errors.length === 0
      ? 'Automation manifest contract is valid.'
      : 'Automation manifest contract has errors.',
  };
}
