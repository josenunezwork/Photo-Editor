// A structural pin on everything `recipes.ts` publishes that is serializable.
//
// The module is a 3,123-line god module holding types, the built-in recipe table, a 330-line
// markdown renderer, validation, four JSON parsers, localStorage persistence, eleven JSON wire
// schemas, the agent command schema and its examples, the designer-loop task packs, the agent
// playbook, the capability table and the LLM tool manifest — read by 42 non-test importers. Those
// outputs are contracts: schemas go to model providers, the playbook and capability table are
// prompt copy, and the markdown is what a user copies out of the app.
//
// Splitting a file like that is only safe if "nothing changed" is checkable rather than asserted.
// This pin makes it checkable: it must stay byte-identical across the split.
//
// Regenerate deliberately, and read the diff, with:
//   UPDATE_RECIPE_SURFACE_PIN=1 npx vitest run src/lib/automation/recipe/recipes.surfacePin.test.ts
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import * as recipes from './recipes';

const PIN_PATH = resolve(process.cwd(), 'src/lib/automation/recipe/recipes.surfacePin.json');
const REGENERATE_HINT = 'UPDATE_RECIPE_SURFACE_PIN=1 npx vitest run src/lib/automation/recipe/recipes.surfacePin.test.ts';

function surface(): unknown {
  const module = recipes as unknown as Record<string, unknown>;

  return {
    // Every value export, in a stable order, with functions replaced by a call over fixed inputs
    // where one exists and by their name otherwise.
    exports: Object.keys(module).sort(),
    builtIn: recipes.BUILT_IN_AUTOMATION_RECIPES,
    schemas: {
      recipe: recipes.AUTOMATION_RECIPE_SCHEMA,
      variables: recipes.AUTOMATION_VARIABLES_SCHEMA,
      variantQueue: recipes.AUTOMATION_VARIANT_QUEUE_SCHEMA,
      createBlank: recipes.AUTOMATION_CREATE_BLANK_DOCUMENT_SCHEMA,
      createAndRun: recipes.AUTOMATION_CREATE_AND_RUN_RECIPE_JSON_SCHEMA,
      createAndRunVariants: recipes.AUTOMATION_CREATE_AND_RUN_RECIPE_JSON_VARIANTS_SCHEMA,
      openImageDataUrl: recipes.AUTOMATION_OPEN_IMAGE_DATA_URL_SCHEMA,
      openaiEdit: recipes.AUTOMATION_OPENAI_EDIT_SCHEMA,
      agentCommand: recipes.AUTOMATION_AGENT_COMMAND_SCHEMA,
      photoAction: recipes.AUTOMATION_PHOTO_ACTION_TOOL_SCHEMA,
    },
    agentCommandExamples: recipes.AUTOMATION_AGENT_COMMAND_EXAMPLES,
    capabilities: recipes.AUTOMATION_AGENT_CAPABILITIES,
    llmToolManifest: recipes.AUTOMATION_LLM_TOOL_MANIFEST,
    photoActions: recipes.AUTOMATION_PHOTO_ACTIONS,
    mintedStepTypes: recipes.AUTOMATION_MINTED_STEP_TYPES,
    mintedRecipeTag: recipes.AUTOMATION_MINTED_RECIPE_TAG,
    designerLoopTaskPacks: recipes.AUTOMATION_DESIGNER_LOOP_TASK_PACKS,
    customRecipesChangedEvent: recipes.CUSTOM_AUTOMATION_RECIPES_CHANGED_EVENT,
    // Rendered output, not just data: the markdown renderer and the playbook are the two places a
    // split could silently reflow user-visible copy.
    playbookMarkdown: recipes.automationAgentPlaybookMarkdown(),
    llmPrompt: recipes.automationLlmPrompt(),
    apiToolDefinitions: recipes.automationApiToolDefinitions(),
    builtInMarkdown: recipes.BUILT_IN_AUTOMATION_RECIPES.map((recipe) => recipes.automationRecipeMarkdown(recipe)),
    builtInJson: recipes.BUILT_IN_AUTOMATION_RECIPES.map((recipe) => recipes.automationRecipeJson(recipe)),
    builtInStats: recipes.BUILT_IN_AUTOMATION_RECIPES.map((recipe) => recipes.automationRecipeStats(recipe)),
    builtInStepLabels: recipes.BUILT_IN_AUTOMATION_RECIPES.map((recipe) => recipe.steps.map((step) => recipes.automationRecipeStepLabel(step))),
    builtInDefaultVariables: recipes.BUILT_IN_AUTOMATION_RECIPES.map((recipe) => recipes.automationRecipeDefaultVariables(recipe)),
    taskPackCommandJson: recipes.AUTOMATION_DESIGNER_LOOP_TASK_PACKS.map((pack) => recipes.automationDesignerLoopTaskPackCommandJson(pack)),
    // Validation is a contract too: the exact error strings are what a provider sees.
    validation: [
      undefined,
      null,
      {},
      { id: 'x' },
      { id: 'x', label: 'X', steps: [] },
      { id: 'x', label: 'X', steps: [{ type: 'nope' }] },
      recipes.BUILT_IN_AUTOMATION_RECIPES[0],
    ].map((value) => recipes.validateAutomationRecipe(value)),
    parsed: ['', '{}', 'not json', JSON.stringify(recipes.BUILT_IN_AUTOMATION_RECIPES[0])]
      .map((text) => recipes.parseAutomationRecipeJson(text)),
    parsedVariables: ['', '{}', '{"a":1,"b":"x","c":true}', '{"bad":[]}'].map((text) => recipes.parseAutomationVariablesJson(text)),
    parsedQueue: ['', '[]', '[{"name":"a","variables":{}}]', '{"nope":1}'].map((text) => recipes.parseAutomationVariantQueueJson(text)),
  };
}

describe('recipes.ts published surface', () => {
  it('matches the pinned surface', () => {
    const serialized = JSON.stringify(surface(), null, 2) + '\n';

    if (process.env.UPDATE_RECIPE_SURFACE_PIN === '1') {
      writeFileSync(PIN_PATH, serialized);
      expect(true).toBe(true);

      return;
    }

    let pinned: string;

    try {
      pinned = readFileSync(PIN_PATH, 'utf8');
    } catch {
      throw new Error('No recipes surface pin exists yet. Create it with:\n  ' + REGENERATE_HINT);
    }

    expect(
      serialized,
      'The surface `recipes.ts` publishes no longer matches recipes.surfacePin.json.\n\n'
      + 'This covers the wire schemas, the agent capability table, the LLM tool manifest, the\n'
      + 'rendered playbook and recipe markdown, and the exact validation and parse errors. A\n'
      + 'decomposition of the module should leave it byte-identical.\n\n'
      + 'If the change is intended, regenerate and read the diff:\n  ' + REGENERATE_HINT,
    ).toBe(pinned);
  });

  it('pins a surface substantial enough to be worth pinning', () => {
    const live = surface() as { exports: string[] };

    // Guards against the capture going quietly empty — a broken import would otherwise "pass".
    expect(live.exports.length).toBeGreaterThan(30);
    expect(JSON.stringify(surface()).length).toBeGreaterThan(100_000);
  });
});
