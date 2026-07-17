import { describe, expect, it } from 'vitest';

import {
  AUTOMATION_AGENT_COMMAND_EXAMPLES,
  AUTOMATION_AGENT_CAPABILITIES,
  AUTOMATION_AGENT_COMMAND_SCHEMA,
  AUTOMATION_DESIGNER_LOOP_TASK_PACKS,
  AUTOMATION_LLM_TOOL_MANIFEST,
  AUTOMATION_PHOTO_ACTIONS,
  AUTOMATION_RECIPE_SCHEMA,
  AUTOMATION_VARIANT_QUEUE_SCHEMA,
  AUTOMATION_VARIABLES_SCHEMA,
  BUILT_IN_AUTOMATION_RECIPES,
  automationApiSafeToolName,
  automationApiToolDefinitions,
  automationCanonicalToolName,
  automationRecipeDefaultVariables,
  automationAgentPlaybookMarkdown,
  automationDesignerLoopTaskPackCommandJson,
  automationLlmPrompt,
  automationRecipeJson,
  automationRecipeMarkdown,
  automationRecipeStats,
  automationRecipeWithUniqueId,
  bindAutomationRecipeParameters,
  loadCustomAutomationRecipes,
  parseAutomationRecipeJson,
  parseAutomationVariantQueueJson,
  parseAutomationVariablesJson,
  persistCustomAutomationRecipes,
  validateAutomationRecipe,
} from './recipes';
import type { AutomationRecipe } from './recipes';
import { AUTOMATION_EVENT_COMMANDS } from './bridge';

describe('automation recipes', () => {
  it('ships valid built-in designer-loop recipes', () => {
    expect(BUILT_IN_AUTOMATION_RECIPES.length).toBeGreaterThanOrEqual(5);

    for (const recipe of BUILT_IN_AUTOMATION_RECIPES) {
      expect(validateAutomationRecipe(recipe)).toEqual({ ok: true, errors: [] });
      expect(automationRecipeStats(recipe).totalStepCount).toBe(recipe.steps.length);
    }
  });

  it('renders markdown and json handoff artifacts for LLMs and operators', () => {
    const recipe = BUILT_IN_AUTOMATION_RECIPES[0];

    expect(recipe).toBeDefined();
    expect(automationRecipeMarkdown(recipe).split('\n')[0]).toBe('# ' + recipe.name);
    expect(JSON.parse(automationRecipeJson(recipe))).toMatchObject({ id: recipe.id, steps: recipe.steps });
  });

  it('exposes a schema-backed LLM tool manifest', () => {
    expect(AUTOMATION_RECIPE_SCHEMA.properties.steps.minItems).toBe(1);
    expect(AUTOMATION_RECIPE_SCHEMA.properties.parameters).toBeDefined();
    expect(AUTOMATION_AGENT_COMMAND_SCHEMA.title).toBe('GIMPshop Visible Agent Command');
    expect(AUTOMATION_AGENT_COMMAND_SCHEMA.oneOf).toHaveLength(20);
    expect(AUTOMATION_VARIANT_QUEUE_SCHEMA.minItems).toBe(1);
    expect(AUTOMATION_VARIABLES_SCHEMA.additionalProperties.anyOf).toHaveLength(3);
    expect(AUTOMATION_LLM_TOOL_MANIFEST.browserApi.global).toBe('window.gimpshopAutomation');
    expect(AUTOMATION_LLM_TOOL_MANIFEST.browserApi.domEvents.commands).toContain('list-recipes');
    expect(AUTOMATION_LLM_TOOL_MANIFEST.browserApi.domEvents.commands).toContain('plan-creative-brief');
    expect(AUTOMATION_LLM_TOOL_MANIFEST.browserApi.domEvents.result).toBe('gimpshop:automation-result');
    expect(AUTOMATION_LLM_TOOL_MANIFEST.browserApi.domEvents.report).toBe('gimpshop:automation-report');
    expect(AUTOMATION_LLM_TOOL_MANIFEST.browserApi.visibleFallback.agentCommandAttribute).toBe('data-automation-agent-command');
    expect(AUTOMATION_LLM_TOOL_MANIFEST.browserApi.visibleFallback.commandSchema).toBe(AUTOMATION_AGENT_COMMAND_SCHEMA);
    expect(AUTOMATION_LLM_TOOL_MANIFEST.browserApi.visibleFallback.examples).toBe(AUTOMATION_AGENT_COMMAND_EXAMPLES);
    expect(AUTOMATION_LLM_TOOL_MANIFEST.designerLoopTaskPacks).toBe(AUTOMATION_DESIGNER_LOOP_TASK_PACKS);
    expect(AUTOMATION_LLM_TOOL_MANIFEST.agentCapabilities).toBe(AUTOMATION_AGENT_CAPABILITIES);
    expect(JSON.stringify(AUTOMATION_AGENT_COMMAND_SCHEMA)).toContain('document');
    expect(JSON.stringify(AUTOMATION_AGENT_COMMAND_SCHEMA)).toContain('get-openai-edit-status');
    expect(JSON.stringify(AUTOMATION_AGENT_COMMAND_SCHEMA)).toContain('run-openai-edit');
    expect(JSON.stringify(AUTOMATION_AGENT_COMMAND_SCHEMA)).toContain('sourceImage');
    expect(JSON.stringify(AUTOMATION_AGENT_COMMAND_SCHEMA)).toContain('open-image-data-url');
    expect(AUTOMATION_LLM_TOOL_MANIFEST.agentPlaybook.content).toBe(automationAgentPlaybookMarkdown());
    expect(AUTOMATION_LLM_TOOL_MANIFEST.agentPlaybook.format).toBe('markdown');
    expect(AUTOMATION_RECIPE_SCHEMA.properties.steps.items.oneOf.some((schema) => JSON.stringify(schema).includes('apply-photo-action'))).toBe(true);
    expect(JSON.stringify(AUTOMATION_RECIPE_SCHEMA)).toContain('adaptive-equalize');
    expect(AUTOMATION_PHOTO_ACTIONS.map((action) => action.id)).toContain('denoise');
    expect(AUTOMATION_LLM_TOOL_MANIFEST.tools.map((tool) => tool.name)).toEqual([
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
    ]);
    expect(automationLlmPrompt()).toContain('Return only JSON');
    expect(automationLlmPrompt()).toContain('GIMPshop Visible Agent Command schema');
    expect(automationLlmPrompt()).toContain('Agent Playbook');
    expect(automationLlmPrompt()).toContain('Run get-status');
    expect(automationLlmPrompt()).toContain('Run get-openai-edit-status');
    expect(automationLlmPrompt()).toContain('plan-creative-brief');
    expect(automationLlmPrompt()).toContain('list-task-packs');
    expect(automationLlmPrompt()).toContain('run-task-pack-by-id');
    expect(automationLlmPrompt()).toContain('gimpshop.apply_photo_action');
    expect(automationLlmPrompt()).toContain('list-editor-commands');
    expect(automationLlmPrompt()).toContain('preview-editor-command');
    expect(automationLlmPrompt()).toContain('run-editor-command');
    expect(automationAgentPlaybookMarkdown()).toContain('run-openai-edit');
    expect(automationAgentPlaybookMarkdown()).toContain('get-openai-edit-status');
    expect(automationAgentPlaybookMarkdown()).toContain('open-image-data-url');
    expect(automationAgentPlaybookMarkdown()).toContain('gimpshop.apply_photo_action');
    expect(automationAgentPlaybookMarkdown()).toContain('list-editor-commands');
    expect(automationAgentPlaybookMarkdown()).toContain('do not put API keys in command JSON');
  });

  it('exports API-safe function tool definitions for LLM runtimes', () => {
    const definitions = automationApiToolDefinitions();

    expect(definitions).toHaveLength(AUTOMATION_LLM_TOOL_MANIFEST.tools.length);
    expect(definitions[0]).toMatchObject({
      type: 'function',
      name: 'gimpshop_get_status',
      x_gimpshopToolName: 'gimpshop.get_status',
    });
    expect(definitions.map((tool) => tool.name)).toContain('gimpshop_plan_creative_brief');
    expect(definitions.map((tool) => tool.name)).toContain('gimpshop_apply_photo_action');
    expect(JSON.stringify(definitions.find((tool) => tool.name === 'gimpshop_apply_photo_action')?.parameters)).toContain('denoise');
    expect(definitions.every((tool) => !tool.name.includes('.'))).toBe(true);
    expect(definitions.every((tool) => tool.parameters && typeof tool.parameters === 'object')).toBe(true);
    expect(automationApiSafeToolName('gimpshop.plan_creative_brief')).toBe('gimpshop_plan_creative_brief');
    expect(automationCanonicalToolName('gimpshop_plan_creative_brief')).toBe('gimpshop.plan_creative_brief');
    expect(automationCanonicalToolName('gimpshop.plan_creative_brief')).toBe('gimpshop.plan_creative_brief');
  });

  it('publishes a machine-readable capability map for every agent command transport', () => {
    expect(AUTOMATION_AGENT_CAPABILITIES.map((capability) => capability.command)).toEqual(AUTOMATION_EVENT_COMMANDS);

    for (const capability of AUTOMATION_AGENT_CAPABILITIES) {
      expect(capability.browserMethod.length).toBeGreaterThan(0);
      expect(capability.description.length).toBeGreaterThan(24);
      expect(capability.recommendedFor.length).toBeGreaterThan(0);
      expect(capability.schemaRef.length).toBeGreaterThan(0);
      expect(capability.transports).toContain('window-api');
      expect(capability.transports).toContain('dom-event');
      expect(capability.transports).toContain('visible-fallback');
      expect(capability.validatesWith.length).toBeGreaterThan(0);
    }

    expect(AUTOMATION_AGENT_CAPABILITIES.find((capability) => capability.command === 'plan-creative-brief')).toMatchObject({
      producesRunReport: false,
      requiresOpenDocument: false,
      sideEffect: 'planning',
      toolName: 'gimpshop.plan_creative_brief',
    });
    expect(AUTOMATION_AGENT_CAPABILITIES.find((capability) => capability.command === 'run-openai-edit')).toMatchObject({
      browserMethod: 'runOpenAiEdit(payload)',
      producesRunReport: true,
      requiresOpenDocument: false,
      sideEffect: 'document',
    });
    expect(AUTOMATION_AGENT_CAPABILITIES.find((capability) => capability.command === 'run-openai-mock-edit')).toMatchObject({
      browserMethod: 'runOpenAiMockEdit(payload)',
      producesRunReport: true,
      requiresOpenDocument: false,
      sideEffect: 'document',
    });
    expect(AUTOMATION_AGENT_CAPABILITIES.find((capability) => capability.command === 'get-openai-edit-status')).toMatchObject({
      browserMethod: 'getOpenAiEditStatus()',
      producesRunReport: false,
      requiresOpenDocument: false,
      sideEffect: 'none',
    });
    expect(AUTOMATION_AGENT_CAPABILITIES.find((capability) => capability.command === 'open-image-data-url')).toMatchObject({
      browserMethod: 'openImageDataUrl(payload)',
      producesRunReport: false,
      requiresOpenDocument: false,
      sideEffect: 'document',
    });
    expect(AUTOMATION_AGENT_CAPABILITIES.find((capability) => capability.command === 'create-and-run-recipe-json-variants')).toMatchObject({
      producesRunReport: true,
      requiresOpenDocument: false,
      sideEffect: 'document',
    });
    expect(AUTOMATION_AGENT_CAPABILITIES.find((capability) => capability.command === 'run-recipe-json')).toMatchObject({
      producesRunReport: true,
      requiresOpenDocument: true,
      sideEffect: 'document',
    });
  });

  it('ships ready-to-run designer loop task packs for common agent workflows', () => {
    expect(AUTOMATION_DESIGNER_LOOP_TASK_PACKS.map((pack) => pack.id)).toEqual([
      'social-launch-variant-pack',
      'thumbnail-ab-test-pack',
      'brand-watermark-proof-pack',
      'client-proof-handoff-pack',
    ]);

    for (const pack of AUTOMATION_DESIGNER_LOOP_TASK_PACKS) {
      const recipe = pack.command.payload.json;

      expect(validateAutomationRecipe(recipe)).toEqual({ ok: true, errors: [] });
      expect(automationRecipeStats(recipe).totalStepCount).toBeGreaterThan(0);
      expect(pack.handoffChecks.length).toBeGreaterThan(0);
      expect(JSON.parse(automationDesignerLoopTaskPackCommandJson(pack))).toEqual(pack.command);
    }

    expect(AUTOMATION_DESIGNER_LOOP_TASK_PACKS.some((pack) => pack.command.command === 'create-and-run-recipe-json-variants')).toBe(true);
    expect(AUTOMATION_DESIGNER_LOOP_TASK_PACKS.some((pack) => pack.command.command === 'create-and-run-recipe-json')).toBe(true);
  });

  it('documents agent transport, visible fallback, and report checks in the playbook', () => {
    const playbook = automationAgentPlaybookMarkdown();

    expect(playbook).toContain('window.gimpshopAutomation');
    expect(playbook).toContain('gimpshop:automation-command');
    expect(playbook).toContain('get-status');
    expect(playbook).toContain('get-creative-brief-example');
    expect(playbook).toContain('plan-creative-brief');
    expect(playbook).toContain('list-task-packs');
    expect(playbook).toContain('get-task-pack-command');
    expect(playbook).toContain('create-blank-document');
    expect(playbook).toContain('create-and-run-recipe-json');
    expect(playbook).toContain('run-task-pack-by-id');
    expect(playbook).toContain('data-automation-agent-command="ready"');
    expect(playbook).toContain('run-recipe-by-id');
    expect(playbook).toContain('run-recipe-variants-by-id');
    expect(playbook).toContain('run-recipe-json-variants');
    expect(playbook).toContain('data-automation-agent-command-result="ready"');
    expect(playbook).toContain('data-automation-run-report="ready"');
    expect(playbook).toContain(BUILT_IN_AUTOMATION_RECIPES[0]?.id);
    expect(playbook).toContain('Designer loop task packs');
    expect(playbook).toContain(AUTOMATION_DESIGNER_LOOP_TASK_PACKS[0]?.id);
  });

  it('rejects unsafe or incomplete recipe payloads', () => {
    const result = validateAutomationRecipe({
      id: 'bad',
      name: 'Bad',
      description: 'Bad recipe',
      loop: 'social-variants',
      tags: ['bad'],
      steps: [
        { type: 'set-foreground-color', color: 'blue' },
        { type: 'apply-photo-action', action: 'unsupported' },
        { type: 'export', export: { fileSuffix: '', format: 'gif' } },
      ],
    });

    expect(result.ok).toBe(false);
    expect(result.errors.join('\n')).toContain('hex color');
    expect(result.errors.join('\n')).toContain('supported photo action');
    expect(result.errors.join('\n')).toContain('png, jpeg, or webp');
  });

  it('parses valid imported recipe JSON and reports invalid JSON cleanly', () => {
    const recipe = BUILT_IN_AUTOMATION_RECIPES[0];
    const parsed = parseAutomationRecipeJson(automationRecipeJson(recipe));

    expect(parsed.errors).toEqual([]);
    expect(parsed.recipe).toMatchObject({ id: recipe.id, name: recipe.name });

    const invalid = parseAutomationRecipeJson('{nope');

    expect(invalid.recipe).toBeNull();
    expect(invalid.errors.length).toBeGreaterThan(0);
  });

  it('binds declared parameter defaults and overrides into recipe templates', () => {
    const recipe: AutomationRecipe = {
      id: 'templated-social',
      name: 'Templated Social',
      description: 'Reusable social export recipe.',
      loop: 'social-variants',
      tags: ['social'],
      parameters: [
        { id: 'headline', label: 'Headline', required: true, defaultValue: 'Launch day' },
        { id: 'accent', label: 'Accent color', required: true, defaultValue: '#3b82f6' },
        { id: 'suffix', label: 'File suffix', defaultValue: 'launch-proof' },
      ],
      steps: [
        { type: 'set-foreground-color', color: '{{accent}}' },
        { type: 'add-text-layer', text: { content: '{{headline}}', color: '{{accent}}', name: '{{headline}} title' } },
        { type: 'export', export: { fileSuffix: '{{suffix}}', format: 'png' } },
        { type: 'operator-note', note: 'Review {{headline}} before delivery.' },
      ],
    };

    expect(validateAutomationRecipe(recipe)).toEqual({ ok: true, errors: [] });
    expect(automationRecipeDefaultVariables(recipe)).toEqual({ accent: '#3b82f6', headline: 'Launch day', suffix: 'launch-proof' });

    const binding = bindAutomationRecipeParameters(recipe, { accent: '#ef4444', headline: 'Summer sale' });

    expect(binding.variables).toEqual({ accent: '#ef4444', headline: 'Summer sale', suffix: 'launch-proof' });
    expect(binding.recipe.steps[0]).toEqual({ type: 'set-foreground-color', color: '#ef4444' });
    expect(binding.recipe.steps[1]).toMatchObject({ text: { content: 'Summer sale', color: '#ef4444', name: 'Summer sale title' } });
    expect(binding.recipe.steps[2]).toMatchObject({ export: { fileSuffix: 'launch-proof' } });
    expect(binding.recipe.steps[3]).toMatchObject({ note: 'Review Summer sale before delivery.' });
  });

  it('rejects missing or invalid resolved template values before runtime execution', () => {
    const recipe: AutomationRecipe = {
      id: 'templated-color',
      name: 'Templated Color',
      description: 'Needs a color parameter.',
      loop: 'proofing-handoff',
      tags: ['template'],
      parameters: [{ id: 'accent', label: 'Accent', required: true }],
      steps: [{ type: 'set-foreground-color', color: '{{accent}}' }],
    };

    expect(() => bindAutomationRecipeParameters(recipe)).toThrow('Missing automation parameters: accent');
    expect(() => bindAutomationRecipeParameters(recipe, { accent: 'blue' })).toThrow('Resolved automation recipe is invalid');
  });

  it('parses agent-supplied variable JSON objects', () => {
    expect(parseAutomationVariablesJson('{"headline":"Launch","count":2,"enabled":true}')).toEqual({
      errors: [],
      variables: { count: 2, enabled: true, headline: 'Launch' },
    });
    expect(parseAutomationVariablesJson('[]').errors).toEqual(['Parameters must be a JSON object.']);
  });

  it('parses variant queue JSON from compact or named entries', () => {
    const parsed = parseAutomationVariantQueueJson(JSON.stringify([
      { headline: 'Launch A', accent: '#3b82f6' },
      { name: 'Launch B', variables: { headline: 'Launch B', accent: '#ef4444', enabled: true } },
    ]));

    expect(parsed.errors).toEqual([]);
    expect(parsed.jobs).toEqual([
      { variables: { accent: '#3b82f6', headline: 'Launch A' } },
      { name: 'Launch B', variables: { accent: '#ef4444', enabled: true, headline: 'Launch B' } },
    ]);
    expect(parseAutomationVariantQueueJson('{}').errors).toEqual(['Variant queue must be a JSON array.']);
  });

  it('keeps custom imported recipe ids unique against built-ins and custom recipes', () => {
    const recipe = BUILT_IN_AUTOMATION_RECIPES[0];
    const imported = automationRecipeWithUniqueId(recipe, [recipe, { id: recipe.id + '-2' }]);

    expect(imported.id).toBe(recipe.id + '-3');
    expect(imported.name).toBe(recipe.name);
  });

  it('round-trips custom automation recipes through localStorage', () => {
    const storage = new Map<string, string>();
    const originalLocalStorage = globalThis.localStorage;

    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => {
          storage.set(key, value);
        },
      },
    });

    try {
      persistCustomAutomationRecipes([BUILT_IN_AUTOMATION_RECIPES[0]]);
      expect(loadCustomAutomationRecipes()).toHaveLength(1);
      expect(loadCustomAutomationRecipes()[0]?.id).toBe(BUILT_IN_AUTOMATION_RECIPES[0]?.id);
    } finally {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: originalLocalStorage,
      });
    }
  });
});
