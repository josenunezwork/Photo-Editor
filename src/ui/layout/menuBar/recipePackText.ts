import { BUILT_IN_AUTOMATION_RECIPES } from '@/lib/automation/recipe/builtInRecipes';
import { AUTOMATION_LLM_TOOL_MANIFEST, automationLlmPrompt } from '@/lib/automation/recipe/llmToolManifest';
import { loadCustomAutomationRecipes } from '@/lib/automation/recipe/recipeStorage';

/** What Copy Recipes and Download Recipes give. */
export function recipePackText(): string {
  return JSON.stringify(
    { recipes: [...BUILT_IN_AUTOMATION_RECIPES, ...loadCustomAutomationRecipes()], toolManifest: AUTOMATION_LLM_TOOL_MANIFEST },
    null,
    2,
  );
}

/** What Copy AI Prompt gives. */
export function aiPromptText(): string {
  return automationLlmPrompt() + '\n\n' + JSON.stringify(AUTOMATION_LLM_TOOL_MANIFEST, null, 2);
}
