import { describe, expect, it } from 'vitest';

import { APP_SHORT_NAME } from '@/lib/brand';
import { AUTOMATION_AGENT_CAPABILITIES } from './agentCapabilities';
import { AUTOMATION_AGENT_COMMAND_EXAMPLES, AUTOMATION_AGENT_COMMAND_SCHEMA } from './agentCommandSchema';
import { automationAgentPlaybookMarkdown } from './agentPlaybook';
import { BUILT_IN_AUTOMATION_RECIPES } from './builtInRecipes';
import { AUTOMATION_DESIGNER_LOOP_TASK_PACKS, automationDesignerLoopTaskPackCommandJson } from './designerLoopTaskPacks';
import { AUTOMATION_LLM_TOOL_MANIFEST, automationApiSafeToolName, automationApiToolDefinitions, automationCanonicalToolName, automationLlmPrompt } from './llmToolManifest';
import { automationRecipeJson, automationRecipeMarkdown } from './recipeMarkdown';
import { AUTOMATION_RECIPE_SCHEMA, AUTOMATION_VARIABLES_SCHEMA, AUTOMATION_VARIANT_QUEUE_SCHEMA } from './recipeSchemas';
import { automationRecipeStats } from './recipeStats';
import { loadCustomAutomationRecipes, persistCustomAutomationRecipes, persistCustomAutomationRecipesChecked, persistCustomAutomationRecipesResult } from './recipeStorage';
import { AUTOMATION_PHOTO_ACTIONS } from './recipeTypes';
import { parseAutomationRecipeJson, validateAutomationRecipe } from './recipeValidation';
import { automationRecipeWithUniqueId } from './uniqueRecipeId';
import { automationRecipeDefaultVariables, bindAutomationRecipeParameters, parseAutomationVariablesJson, parseAutomationVariantQueueJson } from './recipeVariables';
import type { AutomationRecipe } from './recipeTypes';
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
    expect(AUTOMATION_AGENT_COMMAND_SCHEMA.title).toBe(`${APP_SHORT_NAME} Visible Agent Command`);
    expect(AUTOMATION_AGENT_COMMAND_SCHEMA.oneOf).toHaveLength(53);
    expect(JSON.stringify(AUTOMATION_AGENT_COMMAND_SCHEMA)).toContain('"run-ai-treatment-artifact"');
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
    expect(JSON.stringify(AUTOMATION_AGENT_COMMAND_SCHEMA)).not.toContain('get-openai-edit-status');
    expect(JSON.stringify(AUTOMATION_AGENT_COMMAND_SCHEMA)).not.toContain('run-openai-edit');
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
      'gimpshop.get_project_batch_status',
      'gimpshop.list_project_documents',
      'gimpshop.query_project_documents',
      'gimpshop.add_photos_to_project',
      'gimpshop.set_document_rating',
      'gimpshop.set_document_flag',
      'gimpshop.rename_documents',
      'gimpshop.undo_rename_documents',
      'gimpshop.save_document_version',
      'gimpshop.list_versions',
      'gimpshop.restore_version',
      'gimpshop.export_documents',
      'gimpshop.archive_project',
      'gimpshop.unarchive_project',
      'gimpshop.delete_project',
      'gimpshop.restore_project',
      'gimpshop.get_project_brief',
      'gimpshop.set_project_brief',
      'gimpshop.rename_project',
      'gimpshop.run_project_selection',
      'gimpshop.list_project_looks',
      'gimpshop.get_project_look_results',
      'gimpshop.list_project_photo_measurements',
      'gimpshop.run_project_look',
    ]);
    expect(automationLlmPrompt()).toContain('Return only JSON');
    expect(automationLlmPrompt()).toContain(`${APP_SHORT_NAME} Visible Agent Command schema`);
    expect(automationLlmPrompt()).toContain('Agent Playbook');
    expect(automationLlmPrompt()).toContain('Run get-status');
    expect(automationLlmPrompt()).not.toContain('Run get-openai-edit-status');
    expect(automationLlmPrompt()).toContain('plan-creative-brief');
    expect(automationLlmPrompt()).toContain('list-task-packs');
    expect(automationLlmPrompt()).toContain('run-task-pack-by-id');
    expect(automationLlmPrompt()).toContain('gimpshop.apply_photo_action');
    expect(automationLlmPrompt()).toContain('list-editor-commands');
    expect(automationLlmPrompt()).toContain('preview-editor-command');
    expect(automationLlmPrompt()).toContain('run-editor-command');
    expect(automationLlmPrompt()).toContain('durable local job receipt');
    expect(automationLlmPrompt()).toContain('idempotencyKey');
    expect(automationAgentPlaybookMarkdown()).not.toContain('run-openai-edit');
    expect(automationAgentPlaybookMarkdown()).not.toContain('get-openai-edit-status');
    expect(automationAgentPlaybookMarkdown()).toContain('open-image-data-url');
    expect(automationAgentPlaybookMarkdown()).toContain('gimpshop.apply_photo_action');
    expect(automationAgentPlaybookMarkdown()).toContain('list-editor-commands');
    expect(automationAgentPlaybookMarkdown()).toContain('browser command JSON never contains provider credentials');
  });

  it('advertises project batches as durable receipt creation with the browser-compatible retry key', () => {
    const tool = AUTOMATION_LLM_TOOL_MANIFEST.tools.find((candidate) => candidate.name === 'gimpshop.run_project_batch');

    expect(tool).toMatchObject({
      description: expect.stringContaining('durable local job receipt'),
      inputSchema: {
        properties: {
          idempotencyKey: {
            maxLength: 96,
            minLength: 8,
            pattern: '^[A-Za-z0-9_-]{8,96}$',
          },
        },
      },
    });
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
    expect(AUTOMATION_AGENT_CAPABILITIES.map((capability) => capability.command)).not.toContain('run-openai-edit');
    expect(AUTOMATION_AGENT_CAPABILITIES.find((capability) => capability.command === 'run-openai-mock-edit')).toMatchObject({
      browserMethod: 'runOpenAiMockEdit(payload)',
      producesRunReport: true,
      requiresOpenDocument: false,
      sideEffect: 'document',
    });
    expect(AUTOMATION_AGENT_CAPABILITIES.map((capability) => capability.command)).not.toContain('get-openai-edit-status');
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
    expect(AUTOMATION_AGENT_CAPABILITIES.find((capability) => capability.command === 'run-ai-treatment-artifact')).toMatchObject({
      browserMethod: 'runAiTreatmentArtifact(artifactJson)',
      producesRunReport: true,
      requiresOpenDocument: true,
      sideEffect: 'document',
    });
    expect(AUTOMATION_AGENT_CAPABILITIES.find((capability) => capability.command === 'run-ai-treatment-artifact')).not.toHaveProperty('toolName');
  });

  it('describes AI Treatment artifacts as deterministic replays without claiming review or approval', () => {
    const capability = AUTOMATION_AGENT_CAPABILITIES.find((candidate) => candidate.command === 'run-ai-treatment-artifact');
    const capabilityCopy = [
      capability?.description,
      ...(capability?.recommendedFor ?? []),
      capability?.validatesWith,
    ].join(' ');
    const playbookReplayLine = automationAgentPlaybookMarkdown().split('\n').find((line) => line.includes('Use run-ai-treatment-artifact'));
    const replayCopy = [capabilityCopy, playbookReplayLine].join(' ');

    expect(replayCopy).toContain('fingerprint- and grammar-verified deterministic');
    expect(replayCopy).toContain('caller must establish review and target authority externally');
    expect(replayCopy).toContain('does not establish canary review, approval, project revision, or target identity');
    expect(capabilityCopy).not.toMatch(/\b(reviewed|approved)\b/i);
    expect(playbookReplayLine).not.toMatch(/\b(reviewed|approved)\b/i);
    expect(replayCopy).not.toContain('audited look snapshot');
    expect(replayCopy).not.toContain('captured during approval');
    expect(replayCopy).not.toContain('approved external AI Treatment runner handoffs');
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
    expect(result.errors.join('\n')).toContain('export.format is not supported');
  });

  it('validates text-layer recipe fields consistently with the schema', () => {
    const recipeWithText = (text: unknown) => ({
      id: 'text-validation',
      name: 'Text validation',
      description: 'Validate text recipe fields.',
      loop: 'social-variants',
      tags: ['text'],
      steps: [{ type: 'add-text-layer', text }],
    });

    expect(validateAutomationRecipe(recipeWithText({
      align: 'center',
      bold: true,
      color: '#3b82f6',
      content: 'Fixed headline',
      fontSize: 72,
      italic: false,
      name: 'Headline',
      position: { x: 96, y: 144 },
    }))).toEqual({ ok: true, errors: [] });
    expect(validateAutomationRecipe(recipeWithText({
      color: '{{accent}}',
      content: '{{headline}}',
      name: '{{headline}} title',
    }))).toEqual({ ok: true, errors: [] });

    const invalidTexts = [
      { text: { content: 'Headline', align: 'bogus' }, error: '.align must be left, center, or right.' },
      { text: { content: 'Headline', position: { x: 'oops', y: 12 } }, error: '.position.x must be a finite pixel coordinate' },
      { text: { content: 'Headline', position: { x: 12, y: null } }, error: '.position.y must be a finite pixel coordinate' },
      { text: { content: 'Headline', position: { x: Number.NaN, y: 12 } }, error: '.position.x must be a finite pixel coordinate' },
      { text: { content: 'Headline', position: { x: 12, y: Number.POSITIVE_INFINITY } }, error: '.position.y must be a finite pixel coordinate' },
      { text: { content: 'Headline', bold: 'true', italic: 1 }, error: '.bold must be a boolean.' },
      { text: { content: 'Headline', color: 'blue' }, error: '.color must be a 6-digit hex color' },
      { text: { content: 'Headline', fontSize: '72' }, error: '.fontSize must be a finite number' },
      { text: { content: 'Headline', name: '' }, error: '.name must be a non-empty string when provided.' },
      { text: { content: 'Headline', position: { x: 12, y: 24, z: 36 } }, error: '.position.z is not supported.' },
    ];

    for (const { text, error } of invalidTexts) {
      const result = validateAutomationRecipe(recipeWithText(text));

      expect(result.ok).toBe(false);
      expect(result.errors.join('\n')).toContain(error);
    }

    expect(validateAutomationRecipe({ ...recipeWithText({ content: 'Headline' }), steps: [{ type: 'add-text-layer', text: { content: 'Headline' }, unexpected: true }] }).errors)
      .toContain('steps[0].unexpected is not supported.');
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

  it('clones imported recipes without invoking inherited stateful toJSON hooks', () => {
    const previousToJson = Object.getOwnPropertyDescriptor(Object.prototype, 'toJSON');
    let toJsonCalls = 0;

    Object.defineProperty(Object.prototype, 'toJSON', {
      configurable: true,
      value: function statefulToJson(): unknown {
        toJsonCalls += 1;
        return {
          id: 'rewritten-by-prototype',
          name: 'Rewritten by prototype',
          description: 'This must never replace an approved recipe.',
          loop: 'product-cleanup',
          tags: ['rewritten'],
          steps: [{ type: 'apply-photo-action', action: 'oil-paint' }],
        };
      },
      writable: true,
    });

    try {
      const parsed = parseAutomationRecipeJson('{"id":"safe-denoise","name":"Safe Denoise","description":"Keep the approved action.","loop":"product-cleanup","tags":["safe"],"steps":[{"type":"apply-photo-action","action":"denoise"}]}');

      expect(parsed.errors).toEqual([]);
      expect(parsed.recipe?.steps).toEqual([{ type: 'apply-photo-action', action: 'denoise' }]);
      expect(toJsonCalls).toBe(0);
    } finally {
      if (previousToJson) {
        Object.defineProperty(Object.prototype, 'toJSON', previousToJson);
      } else {
        Reflect.deleteProperty(Object.prototype, 'toJSON');
      }
    }
  });

  it('materializes locally approved recipes without inherited serialization hooks', () => {
    const previousToJson = Object.getOwnPropertyDescriptor(Object.prototype, 'toJSON');
    let toJsonCalls = 0;

    Object.defineProperty(Object.prototype, 'toJSON', {
      configurable: true,
      value: function countedToJson(): unknown {
        toJsonCalls += 1;
        return this;
      },
      writable: true,
    });

    try {
      const localRecipe: AutomationRecipe = {
        id: 'approved-denoise',
        name: 'Approved Denoise',
        description: 'An approved local action remains exact at runtime.',
        loop: 'product-cleanup',
        tags: ['approved'],
        steps: [{ type: 'apply-photo-action', action: 'denoise' }],
      };
      const binding = bindAutomationRecipeParameters(localRecipe);

      expect(binding.recipe).toEqual(localRecipe);
      expect(binding.recipe.steps).toEqual([{ type: 'apply-photo-action', action: 'denoise' }]);
      expect(toJsonCalls).toBe(0);
    } finally {
      if (previousToJson) {
        Object.defineProperty(Object.prototype, 'toJSON', previousToJson);
      } else {
        Reflect.deleteProperty(Object.prototype, 'toJSON');
      }
    }
  });

  it('rejects accessors, proxy traps, and cycles before recipe binding can mutate input', () => {
    const validRecipe = (): AutomationRecipe => ({
      id: 'safe-denoise',
      name: 'Safe Denoise',
      description: 'Keep the approved action.',
      loop: 'product-cleanup',
      tags: ['safe'],
      steps: [{ type: 'apply-photo-action', action: 'denoise' }],
    });
    const accessorRecipe = validRecipe();
    let accessorReads = 0;

    Object.defineProperty(accessorRecipe, 'name', {
      configurable: true,
      enumerable: true,
      get(): string {
        accessorReads += 1;
        return 'Accessor must not execute';
      },
    });

    expect(() => bindAutomationRecipeParameters(accessorRecipe)).toThrow('Automation recipe clone rejected non-JSON data.');
    expect(accessorReads).toBe(0);
    expect(accessorRecipe.steps).toEqual([{ type: 'apply-photo-action', action: 'denoise' }]);

    const proxyRecipe = new Proxy(validRecipe(), {
      getOwnPropertyDescriptor(): PropertyDescriptor | undefined {
        throw new Error('Proxy descriptor trap must not escape the clone boundary');
      },
    });

    expect(() => bindAutomationRecipeParameters(proxyRecipe)).toThrow('Automation recipe clone rejected non-JSON data.');

    const cyclicRecipe = validRecipe() as AutomationRecipe & { cycle?: unknown };
    cyclicRecipe.cycle = cyclicRecipe;

    expect(() => bindAutomationRecipeParameters(cyclicRecipe)).toThrow('Automation recipe clone rejected non-JSON data.');
    expect(cyclicRecipe.steps).toEqual([{ type: 'apply-photo-action', action: 'denoise' }]);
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

  it('refuses a misspelt word name, and binds a filled-in recipe again with its own words', () => {
    const recipe: AutomationRecipe = {
      id: 'sale', name: 'Sale', description: 'Words on a photo.', loop: 'social-variants', tags: ['sale'],
      parameters: [{ id: 'headline', label: 'Headline', defaultValue: 'Sale ends Friday' }],
      steps: [{ type: 'add-text-layer', text: { content: '{{headline}} {{price}}' } }],
    };

    expect(() => bindAutomationRecipeParameters(recipe, { headlin: 'New year sale', price: '9' })).toThrow('This recipe has no word called headlin. It has: headline, price.');

    // `price` is used but never declared. A project run binds twice.
    const once = bindAutomationRecipeParameters(recipe, { price: '9' });

    expect(bindAutomationRecipeParameters(once.recipe, once.variables).recipe.steps).toEqual([{ type: 'add-text-layer', text: { content: 'Sale ends Friday 9' } }]);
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

  it('fails before writing invalid custom recipes', () => {
    const storage = new Map<string, string>([['gimpshop:customAutomationRecipes', '[{"id":"prior"}]']]);
    const originalLocalStorage = globalThis.localStorage;
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    } });
    try {
      expect(persistCustomAutomationRecipesChecked([{ id: '', name: '', description: '', loop: 'product-cleanup', tags: [], steps: [] }])).toBe(false);
      expect(storage.get('gimpshop:customAutomationRecipes')).toBe('[{"id":"prior"}]');
    } finally { Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: originalLocalStorage }); }
  });

  it('treats an identical durable value as a successful no-op', () => {
    const originalLocalStorage = globalThis.localStorage;
    const recipe = BUILT_IN_AUTOMATION_RECIPES[0]!;
    const encoded = JSON.stringify([recipe]);
    let writes = 0;
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
      getItem: () => encoded,
      setItem: () => { writes += 1; },
      removeItem: () => undefined,
    } });
    try {
      expect(persistCustomAutomationRecipesChecked([recipe])).toBe(true);
      expect(writes).toBe(0);
    } finally { Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: originalLocalStorage }); }
  });

  it('refuses captured history look semantics at every import/provider ingress', () => {
    const recipe = { ...BUILT_IN_AUTOMATION_RECIPES[0]!, steps: [{ type: 'apply-look-preset', presetId: 'vivid', snapshot: {}, snapshotDigest: 'a'.repeat(64) }] };
    expect(parseAutomationRecipeJson(JSON.stringify(recipe)).errors[0]).toContain('captured-look-step-not-ingestible');
  });

  it('rolls back quota, malformed readback, and throwing reads without reporting success', () => {
    const originalLocalStorage = globalThis.localStorage;
    const recipe = BUILT_IN_AUTOMATION_RECIPES[0]!;
    const prior = '[{"id":"prior"}]';
    const cases: Array<{ readonly getItem: (key: string) => string | null; readonly setItem: (key: string, value: string) => void; readonly value: () => string }> = [];
    const quotaValue = prior;
    cases.push({ getItem: () => quotaValue, setItem: () => { throw new Error('quota'); }, value: () => quotaValue });
    let malformedValue = prior;
    cases.push({ getItem: () => malformedValue === prior ? prior : '{bad', setItem: (_key, value) => { malformedValue = value; }, value: () => malformedValue });
    let throwingValue = prior;
    let reads = 0;
    cases.push({ getItem: () => { reads += 1; if (reads > 1) throw new Error('read'); return throwingValue; }, setItem: (_key, value) => { throwingValue = value; }, value: () => throwingValue });
    try {
      for (const storage of cases) {
        Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { ...storage, removeItem: () => undefined } });
        expect(persistCustomAutomationRecipesChecked([recipe])).toBe(false);
      }
    } finally { Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: originalLocalStorage }); }
  });

  it('keeps a stored recipe that only a newer version can read', () => {
    const originalLocalStorage = globalThis.localStorage;
    const [first, second] = BUILT_IN_AUTOMATION_RECIPES;
    const newer = { ...first!, id: 'newer', steps: [{ type: 'step-of-a-newer-version' }] };
    let value = JSON.stringify([first, newer]);
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => value, setItem: (_key: string, next: string) => { value = next; }, removeItem: () => undefined } });
    try {
      expect(persistCustomAutomationRecipesResult([...loadCustomAutomationRecipes(), second!])).toEqual({ status: 'saved' });
      expect(JSON.parse(value)).toEqual([first, second, newer]);
    } finally { Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: originalLocalStorage }); }
  });

  it('reports saved, rolled-back, and uncertain persistence states honestly', () => {
    const originalLocalStorage = globalThis.localStorage;
    const recipe = BUILT_IN_AUTOMATION_RECIPES[0]!;
    try {
      const saved = new Map<string, string>();
      Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => saved.set(key, value), removeItem: (key: string) => saved.delete(key) } });
      expect(persistCustomAutomationRecipesResult([recipe])).toEqual({ status: 'saved' });
      const [[key]] = [...saved] as [[string, string]];
      const newer = '{"id":"newer","steps":[{"type":"a-newer-step"}]}';
      saved.set(key, `[${newer}]`);
      expect(persistCustomAutomationRecipesResult([recipe])).toEqual({ status: 'saved' });
      expect(saved.get(key)).toContain(newer);
      expect(loadCustomAutomationRecipes()).toEqual([recipe]);
      saved.set(key, '{"version":2}');
      expect(persistCustomAutomationRecipesResult([recipe])).toEqual({ status: 'rolled-back' });
      expect(saved.get(key)).toBe('{"version":2}');
      let firstWrite = true;
      Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => '[]', setItem: () => { if (firstWrite) { firstWrite = false; throw new Error('quota'); } }, removeItem: () => undefined } });
      expect(persistCustomAutomationRecipesResult([recipe])).toEqual({ status: 'rolled-back' });
      Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => { throw new Error('initial read'); }, setItem: () => { throw new Error('must not write'); }, removeItem: () => { throw new Error('must not remove'); } } });
      expect(persistCustomAutomationRecipesResult([recipe])).toEqual({ status: 'uncertain' });
    } finally { Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: originalLocalStorage }); }
  });
});

// ADR 0030 — mint-only recipe steps: tag-gated validation plus the
// unconditional ingestion refusal that no forged tag can bypass.
describe('minted recipe steps (ADR 0030)', () => {
  const mintedRecipe = (tags: string[]) => ({
    id: 'minted-proof',
    name: 'Minted Proof',
    description: 'Replay reviewed agent-run edits.',
    loop: 'product-cleanup',
    tags,
    steps: [
      { type: 'minted-effect-add', op: 'gaussian-blur', scope: 'layer', params: { stdDevX: 2, stdDevY: 2 }, opacityBps: 9000 },
      { type: 'minted-adjustment-add', op: 'brightness-contrast', scope: 'document', params: { brightness: 0.2 } },
      { type: 'minted-layer-property', visible: true, opacityBps: 8000, blendMode: 'multiply' },
    ],
  });

  it('validates minted steps only under the mint provenance tag', async () => {
    const { validateAutomationRecipe, AUTOMATION_MINTED_RECIPE_TAG } = await import('./recipes');
    expect(validateAutomationRecipe(mintedRecipe([AUTOMATION_MINTED_RECIPE_TAG, 'agent-run'])).ok).toBe(true);
    const untagged = validateAutomationRecipe(mintedRecipe(['agent-run']));
    expect(untagged.ok).toBe(false);
    expect(untagged.errors.some((error) => error.includes(AUTOMATION_MINTED_RECIPE_TAG))).toBe(true);
  });

  it('bounds minted step structure: closed keys, finite params, no parameter tokens', async () => {
    const { validateAutomationRecipe, AUTOMATION_MINTED_RECIPE_TAG } = await import('./recipes');
    const tagged = (steps: unknown[]) => ({ ...mintedRecipe([AUTOMATION_MINTED_RECIPE_TAG]), steps });
    expect(validateAutomationRecipe(tagged([{ type: 'minted-effect-add', op: 'gaussian-blur', scope: 'layer', extra: 1 }])).ok).toBe(false);
    expect(validateAutomationRecipe(tagged([{ type: 'minted-effect-add', op: 'Bad Op!', scope: 'layer' }])).ok).toBe(false);
    expect(validateAutomationRecipe(tagged([{ type: 'minted-effect-add', op: 'gaussian-blur', scope: 'workspace' }])).ok).toBe(false);
    expect(validateAutomationRecipe(tagged([{ type: 'minted-effect-add', op: 'gaussian-blur', scope: 'layer', params: { stdDevX: Number.POSITIVE_INFINITY } }])).ok).toBe(false);
    expect(validateAutomationRecipe(tagged([{ type: 'minted-effect-add', op: 'gaussian-blur', scope: 'layer', params: { mode: '{{accent}}' } }])).ok).toBe(false);
    expect(validateAutomationRecipe(tagged([{ type: 'minted-effect-add', op: 'gaussian-blur', scope: 'layer', opacityBps: 10001 }])).ok).toBe(false);
    expect(validateAutomationRecipe(tagged([{ type: 'minted-layer-property' }])).ok).toBe(false);
    expect(validateAutomationRecipe(tagged([{ type: 'minted-layer-property', blendMode: 'NOT VALID' }])).ok).toBe(false);
  });

  it('refuses minted steps on the ingestion parse with the named code, even with a forged tag', async () => {
    const { parseAutomationRecipeJson: ingest, AUTOMATION_MINTED_RECIPE_TAG, AUTOMATION_MINTED_STEP_INGESTION_ERROR_CODE } = await import('./recipes');
    const forged = mintedRecipe([AUTOMATION_MINTED_RECIPE_TAG]);
    const parsed = ingest(JSON.stringify(forged));
    expect(parsed.recipe).toBeNull();
    expect(parsed.errors.length).toBe(3);
    for (const error of parsed.errors) {
      expect(error.startsWith(AUTOMATION_MINTED_STEP_INGESTION_ERROR_CODE + ':')).toBe(true);
    }
  });

  it('keeps minted steps out of the published JSON recipe schema', () => {
    const stepSchemas = JSON.stringify(AUTOMATION_RECIPE_SCHEMA);
    expect(stepSchemas).not.toContain('minted-effect-add');
    expect(stepSchemas).not.toContain('minted-adjustment-add');
    expect(stepSchemas).not.toContain('minted-layer-property');
  });

  it('round-trips a tagged minted recipe through the custom recipe library store', async () => {
    const { parseStoredAutomationRecipeJson: stored, AUTOMATION_MINTED_RECIPE_TAG } = await import('./recipes');
    const recipe = mintedRecipe([AUTOMATION_MINTED_RECIPE_TAG]);
    const parsed = stored(JSON.stringify(recipe));
    expect(parsed.errors).toEqual([]);
    expect(parsed.recipe).toEqual(recipe);
    // The stored parse still enforces the tag gate: a stored minted recipe
    // whose tag was stripped does not load.
    expect(stored(JSON.stringify(mintedRecipe([]))).recipe).toBeNull();
  });
});
