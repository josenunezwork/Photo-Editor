/**
 * Recipe barrel.
 *
 * This file was a 3,123-line god module holding types, the built-in recipe table, stats and
 * labels, markdown rendering, validation, four JSON parsers, localStorage persistence, eleven
 * JSON wire schemas, the agent command schema and its examples, the designer-loop task packs,
 * the agent playbook, the capability table and the LLM tool manifest — read by 42 non-test
 * importers, every one of which pulled the whole body to reach any one part of it.
 *
 * The pieces now live in modules named for what they hold. This barrel remains so the split
 * itself changed no importer, and `recipes.surfacePin.test.ts` pins the whole published surface
 * so "nothing changed" is checkable rather than asserted. Import the specific module in new
 * code; a barrel import still costs the whole graph.
 */

export { AUTOMATION_PHOTO_ACTIONS, AUTOMATION_PHOTO_ACTION_TOOL_SCHEMA } from './recipeTypes';
export type { AutomationApplyLookPresetStep, AutomationCanvasAnchor, AutomationDesignerLoopTaskPack, AutomationExportBackground, AutomationExportStep, AutomationLoopKind, AutomationMintedAdjustmentAddStep, AutomationMintedEffectAddStep, AutomationMintedLayerPropertyStep, AutomationMintedRecipeStep, AutomationMintedStepParamValue, AutomationMintedStepParams, AutomationMintedStepScope, AutomationPhotoActionId, AutomationPhotoActionMethod, AutomationRecipe, AutomationRecipeBinding, AutomationRecipeParameter, AutomationRecipeStats, AutomationRecipeStep, AutomationRecipeVariableValue, AutomationRecipeVariables, AutomationTaskPackCommand, AutomationTaskPackDocument, AutomationTextLayerStep, AutomationValidationResult, AutomationVariantJob } from './recipeTypes';
export { BUILT_IN_AUTOMATION_RECIPES } from './builtInRecipes';
export { AUTOMATION_MINTED_RECIPE_TAG, AUTOMATION_MINTED_STEP_INGESTION_ERROR_CODE, AUTOMATION_MINTED_STEP_TYPES, automationRecipeMintedStepIngestionErrors, isAutomationMintedRecipeStep, isAutomationMintedStepType, parseAutomationRecipeJson, parseStoredAutomationRecipeJson, validateAutomationRecipe } from './recipeValidation';
export { automationRecipeWithUniqueId } from './uniqueRecipeId';
export { automationRecipeStats, automationRecipeStepLabel } from './recipeStats';
export { automationRecipeJson, automationRecipeMarkdown } from './recipeMarkdown';
export { automationRecipeDefaultVariables, automationRecipeParameterIds, bindAutomationRecipeParameters, parseAutomationVariablesJson, parseAutomationVariantQueueJson } from './recipeVariables';
export { CUSTOM_AUTOMATION_RECIPES_CHANGED_EVENT, loadCustomAutomationRecipes, persistCustomAutomationRecipes, persistCustomAutomationRecipesChecked, persistCustomAutomationRecipesResult } from './recipeStorage';
export type { CustomAutomationRecipePersistenceResult } from './recipeStorage';
export { AUTOMATION_CREATE_AND_RUN_RECIPE_JSON_SCHEMA, AUTOMATION_CREATE_AND_RUN_RECIPE_JSON_VARIANTS_SCHEMA, AUTOMATION_CREATE_BLANK_DOCUMENT_SCHEMA, AUTOMATION_OPENAI_EDIT_SCHEMA, AUTOMATION_OPEN_IMAGE_DATA_URL_SCHEMA, AUTOMATION_RECIPE_SCHEMA, AUTOMATION_VARIABLES_SCHEMA, AUTOMATION_VARIANT_QUEUE_SCHEMA } from './recipeSchemas';
export { AUTOMATION_AGENT_COMMAND_EXAMPLES, AUTOMATION_AGENT_COMMAND_SCHEMA } from './agentCommandSchema';
export { AUTOMATION_DESIGNER_LOOP_TASK_PACKS, automationDesignerLoopTaskPackCommandJson } from './designerLoopTaskPacks';
export { automationAgentPlaybookMarkdown } from './agentPlaybook';
export { AUTOMATION_AGENT_CAPABILITIES } from './agentCapabilities';
export type { AutomationAgentCapability } from './agentCapabilities';
export { AUTOMATION_LLM_TOOL_MANIFEST, automationApiSafeToolName, automationApiToolDefinitions, automationCanonicalToolName, automationLlmPrompt } from './llmToolManifest';
export type { AutomationApiToolDefinition } from './llmToolManifest';
