import { describe, expect, it } from 'vitest';

import { APP_SHORT_NAME } from '@/lib/brand';
import { automationCreativeBriefExample } from './briefs';
import { automationApiToolDefinitions } from './llmToolManifest';
import {
  automationToolCallExample,
  automationPhotoActionToolCallExample,
  automationToolCallFromUnknown,
  automationToolCallIndex,
  automationToolCallTextToAgentCommand,
  automationToolCallToAgentCommand,
} from './toolCalls';

const routerRecipe = {
  description: 'A valid router recipe.',
  id: 'router-proof',
  loop: 'product-cleanup',
  name: 'Router Proof',
  steps: [{ action: 'denoise', type: 'apply-photo-action' }],
  tags: ['router'],
};

function unsafeRecipe(action: 'content-aware-fill' | 'extract-palette' | 'match-color-to-below') {
  return {
    ...routerRecipe,
    id: 'unsafe-' + action,
    steps: [{ action, type: 'apply-photo-action' }],
  };
}

describe('automation tool-call adapter', () => {
  it('refuses arguments of a recipe run that it would not read', () => {
    const errors = (name: string, args: Record<string, unknown>) =>
      automationToolCallToAgentCommand({ name, arguments: { recipe: routerRecipe, ...args } } as never).errors.join(' ');

    expect(errors('gimpshop.run_project_batch', { projectId: 'p' })).toBe('');
    expect(errors('gimpshop.run_project_batch', { projectId: 'p', documentIds: ['photo-3'] })).toContain('payload.documentIds is not supported.');
    expect(errors('gimpshop.apply_recipe_with_variables', { variable: { headline: 'New' } })).toContain('payload.variable is not supported.');
    expect(errors('gimpshop.apply_recipe_with_variables', { variables: 'New' })).toContain('must be an object.');
    expect(errors('gimpshop.apply_recipe_variant_queue', { variants: [{ variables: {} }], variables: { headline: 'New' } })).toContain('payload.variables is not supported.');
  });

  it('publishes a compact index for LLM function-call conversion', () => {
    const index = automationToolCallIndex();

    expect(index.command).toBe('npm run automation:tool-call --');
    expect(index.supportedTools).toContain('gimpshop.plan_creative_brief');
    expect(index.apiSafeToolNames).toContain('gimpshop_plan_creative_brief');
    expect(index.supportedTools).toContain('gimpshop.apply_photo_action');
    expect(index.apiSafeToolNames).toContain('gimpshop_apply_photo_action');
    expect(index.supportedTools).toContain('gimpshop.list_editor_commands');
    expect(index.apiSafeToolNames).toContain('gimpshop_list_editor_commands');
    expect(index.apiSafeToolNames).toContain('gimpshop_preview_editor_command');
    expect(index.apiSafeToolNames).toContain('gimpshop_run_editor_command');
    expect(index.supportedTools).toContain('gimpshop.create_and_apply_recipe_variant_queue');
    expect(index.supportedTools).toContain('gimpshop.run_project_batch');
    expect(index.apiSafeToolNames).toContain('gimpshop_run_project_batch');
    expect(index.usage.emitCommand).toContain('--call ./tool-call.json');
    expect(index.usage.validateGeneratedCommand).toContain('--command ./agent-command.json');
    expect(automationToolCallExample()).toMatchObject({ name: 'gimpshop_plan_creative_brief' });
    expect(automationPhotoActionToolCallExample()).toEqual({
      name: 'gimpshop_apply_photo_action',
      arguments: { action: 'denoise' },
    });
  });

  it('parses OpenAI-style function calls with JSON string arguments', () => {
    const parsed = automationToolCallFromUnknown({
      function: {
        name: 'gimpshop.create_blank_document',
        arguments: JSON.stringify({ width: 1080, height: 1080, name: 'Agent canvas' }),
      },
    });

    expect(parsed.errors).toEqual([]);
    expect(parsed.toolCall).toEqual({
      name: 'gimpshop.create_blank_document',
      arguments: { width: 1080, height: 1080, name: 'Agent canvas' },
    });
  });

  it('converts creative brief tool calls into validated visible Agent Command JSON', () => {
    const result = automationToolCallToAgentCommand(automationToolCallExample());

    expect(result.errors).toEqual([]);
    expect(result.result).toMatchObject({
      agentCommand: {
        command: 'plan-creative-brief',
        payload: { title: 'Northstar launch creative queue' },
      },
      capability: {
        command: 'plan-creative-brief',
        producesRunReport: false,
        requiresOpenDocument: false,
        sideEffect: 'planning',
      },
      validation: {
        ok: true,
        command: 'plan-creative-brief',
      },
    });
    expect(result.result?.agentCommandJson).toContain('"plan-creative-brief"');
  });

  it('also accepts canonical dotted tool names for backwards-compatible local calls', () => {
    const result = automationToolCallToAgentCommand({
      name: 'gimpshop.plan_creative_brief',
      arguments: {
        title: 'Dotted local call',
      },
    });

    expect(result).toMatchObject({
      errors: [],
      result: {
        agentCommand: {
          command: 'plan-creative-brief',
          payload: { title: 'Dotted local call' },
        },
        validation: { ok: true },
      },
    });
  });

  it('maps recipe variant tool calls to browser-runnable commands', () => {
    const text = JSON.stringify({
      name: 'gimpshop.create_and_apply_recipe_variant_queue',
      arguments: {
        document: { width: 1080, height: 1080, name: 'Launch variants' },
        jobs: [
          { name: 'Blue', variables: { headline: 'Blue launch', accent: '#3b82f6', suffix: 'blue' } },
        ],
        json: {
          id: 'launch-variants',
          name: 'Launch Variants',
          description: 'Generated launch variants.',
          loop: 'social-variants',
          tags: ['agent'],
          parameters: [
            { id: 'headline', label: 'Headline', required: true },
            { id: 'accent', label: 'Accent', required: true },
            { id: 'suffix', label: 'Suffix', required: true },
          ],
          steps: [
            { type: 'set-foreground-color', color: '{{accent}}' },
            { type: 'add-text-layer', text: { content: '{{headline}}', color: '{{accent}}', fontSize: 72 } },
            { type: 'export', export: { fileSuffix: '{{suffix}}', format: 'png' } },
          ],
        },
      },
    });

    const result = automationToolCallTextToAgentCommand(text);

    expect(result.errors).toEqual([]);
    expect(result.result).toMatchObject({
      agentCommand: {
        command: 'create-and-run-recipe-json-variants',
      },
      capability: {
        producesRunReport: true,
        requiresOpenDocument: false,
      },
      validation: {
        ok: true,
        command: 'create-and-run-recipe-json-variants',
        variantCount: 1,
      },
    });
  });

  it('maps direct photo action tool calls to browser-runnable recipe commands', () => {
    const result = automationToolCallToAgentCommand({
      name: 'gimpshop_apply_photo_action',
      arguments: {
        action: 'denoise',
      },
    });

    expect(result.errors).toEqual([]);
    expect(result.result).toMatchObject({
      agentCommand: {
        command: 'run-recipe-json',
        payload: {
          id: 'openai-photo-action-denoise',
          steps: [
            { type: 'apply-photo-action', action: 'denoise' },
          ],
        },
      },
      capability: {
        command: 'run-recipe-json',
        producesRunReport: true,
        requiresOpenDocument: true,
      },
      validation: {
        ok: true,
        command: 'run-recipe-json',
      },
    });
  });

  it.each(['content-aware-fill', 'extract-palette', 'match-color-to-below'] as const)(
    'refuses provider-origin direct spatial photo actions before command conversion: %s',
    (action) => {
      expect(automationToolCallToAgentCommand({
        arguments: { action },
        name: 'gimpshop_apply_photo_action',
      })).toEqual({
        errors: ['Provider tool calls cannot execute ' + action + ' without reviewed local spatial authority.'],
        result: null,
      });
    },
  );

  it.each([
    'gimpshop.apply_recipe',
    'gimpshop.create_and_apply_recipe',
    'gimpshop.create_and_apply_recipe_variant_queue',
    'gimpshop.apply_recipe_with_variables',
    'gimpshop.apply_recipe_variant_queue',
    'gimpshop.run_project_batch',
  ] as const)('refuses unsafe provider recipe execution before command conversion: %s', (name) => {
    const recipe = unsafeRecipe('content-aware-fill');
    const argumentsByTool: Record<string, Record<string, unknown>> = {
      'gimpshop.apply_recipe': recipe,
      'gimpshop.create_and_apply_recipe': { document: { height: 1080, width: 1080 }, json: recipe },
      'gimpshop.create_and_apply_recipe_variant_queue': { document: { height: 1080, width: 1080 }, jobs: [{ name: 'One', variables: {} }], json: recipe },
      'gimpshop.apply_recipe_with_variables': { recipe, variables: {} },
      'gimpshop.apply_recipe_variant_queue': { recipe, variants: [{ name: 'One', variables: {} }] },
      'gimpshop.run_project_batch': { projectId: 'unsafe-project', recipe },
    };

    expect(automationToolCallToAgentCommand({
      arguments: argumentsByTool[name],
      name: automationApiToolDefinitions().find((tool) => tool.x_gimpshopToolName === name)?.name ?? name,
    })).toEqual({
      errors: ['Provider recipe calls cannot execute content-aware-fill without reviewed local spatial authority.'],
      result: null,
    });
  });

  it.each(['content-aware-fill', 'extract-palette', 'match-color-to-below'] as const)(
    'refuses every unsafe action embedded in a provider recipe: %s',
    (action) => {
      expect(automationToolCallToAgentCommand({
        arguments: unsafeRecipe(action),
        name: 'gimpshop_apply_recipe',
      })).toEqual({
        errors: ['Provider recipe calls cannot execute ' + action + ' without reviewed local spatial authority.'],
        result: null,
      });
    },
  );

  it('refuses unsafe recipes routed through invoke_tool while retaining safe denoise conversion', () => {
    const unsafe = automationToolCallToAgentCommand({
      arguments: { arguments: unsafeRecipe('match-color-to-below'), tool: 'gimpshop.apply_recipe' },
      name: 'gimpshop_invoke_tool',
    });
    const safe = automationToolCallToAgentCommand({
      arguments: { arguments: routerRecipe, tool: 'gimpshop.apply_recipe' },
      name: 'gimpshop_invoke_tool',
    });

    expect(unsafe).toEqual({
      errors: ['Provider recipe calls cannot execute match-color-to-below without reviewed local spatial authority.'],
      result: null,
    });
    expect(safe).toMatchObject({
      errors: [],
      result: {
        agentCommand: { command: 'run-recipe-json' },
        validation: { ok: true },
      },
    });
  });

  it('maps editor command discovery, preview, and guarded execution tools', () => {
    expect(automationToolCallToAgentCommand({
      name: 'gimpshop_list_editor_commands',
      arguments: { includeDisabled: false, query: 'guides' },
    })).toMatchObject({
      errors: [],
      result: {
        agentCommand: {
          command: 'list-editor-commands',
          payload: { includeDisabled: false, query: 'guides' },
        },
        capability: { sideEffect: 'none' },
        validation: { command: 'list-editor-commands', ok: true },
      },
    });

    expect(automationToolCallToAgentCommand({
      name: 'gimpshop_preview_editor_command',
      arguments: { id: 'editor.view.show-guides' },
    })).toMatchObject({
      errors: [],
      result: {
        agentCommand: {
          command: 'preview-editor-command',
          payload: { id: 'editor.view.show-guides' },
        },
        validation: { command: 'preview-editor-command', ok: true },
      },
    });

    expect(automationToolCallToAgentCommand({
      name: 'gimpshop_run_editor_command',
      arguments: { id: 'editor.file.export-as' },
    })).toMatchObject({
      errors: [],
      result: {
        agentCommand: {
          command: 'run-editor-command',
          payload: { id: 'editor.file.export-as' },
        },
        capability: { sideEffect: 'editor' },
        validation: { command: 'run-editor-command', ok: true },
      },
    });
  });

  it.each([
    ['confirmed true', { confirmed: true, id: 'editor.file.export-as' }],
    ['confirmed false', { confirmed: false, id: 'editor.file.export-as' }],
    ['confirmed undefined', { confirmed: undefined, id: 'editor.file.export-as' }],
    ['allowUi true', { allowUi: true, id: 'editor.help.keyboard-shortcuts' }],
    ['allowUi false', { allowUi: false, id: 'editor.help.keyboard-shortcuts' }],
    ['allowUi undefined', { allowUi: undefined, id: 'editor.help.keyboard-shortcuts' }],
  ])('rejects direct model authority smuggling: %s', (_label, arguments_) => {
    expect(automationToolCallToAgentCommand({
      arguments: arguments_,
      name: 'gimpshop_run_editor_command',
    })).toEqual({ errors: ['Model tool calls cannot supply confirmation or UI authority.'], result: null });
  });

  it.each([
    ['confirmed', { confirmed: true, id: 'editor.file.export-as' }],
    ['confirmed false', { confirmed: false, id: 'editor.file.export-as' }],
    ['allowUi', { allowUi: undefined, id: 'editor.help.keyboard-shortcuts' }],
  ])('rejects invoke_tool model authority smuggling: %s', (_label, arguments_) => {
    expect(automationToolCallToAgentCommand({
      arguments: {
        arguments: arguments_,
        tool: 'gimpshop.run_editor_command',
      },
      name: 'gimpshop_invoke_tool',
    })).toEqual({ errors: ['Model tool calls cannot supply confirmation or UI authority.'], result: null });
  });

  it('maps project batch calls through the visible project command transport', () => {
    const result = automationToolCallToAgentCommand({
      name: 'gimpshop_run_project_batch',
      arguments: {
        projectId: 'project-product-launch',
        idempotencyKey: 'project-retry-identity-123',
        recipe: {
          id: 'project-batch-proof',
          name: 'Project Batch Proof',
          description: 'Apply a proof note to a saved project.',
          loop: 'proofing-handoff',
          tags: ['agent'],
          steps: [{ type: 'operator-note', note: 'Review each exported proof.' }],
        },
        variables: { client: 'Northstar' },
      },
    });

    expect(result).toMatchObject({
      errors: [],
      result: {
        agentCommand: {
          command: 'run-project-batch',
          payload: {
            idempotencyKey: 'project-retry-identity-123',
            projectId: 'project-product-launch',
            variables: { client: 'Northstar' },
          },
        },
        capability: {
          command: 'run-project-batch',
          producesRunReport: false,
          requiresOpenDocument: false,
        },
        validation: { command: 'run-project-batch', ok: true },
      },
    });
  });

  it('keeps the durable batch receipt contract aligned from manifest schema through conversion', () => {
    const definition = automationApiToolDefinitions().find((tool) => tool.x_gimpshopToolName === 'gimpshop.run_project_batch');

    expect(definition).toMatchObject({
      description: expect.stringContaining('durable local job receipt'),
      parameters: {
        properties: {
          idempotencyKey: {
            maxLength: 96,
            minLength: 8,
            pattern: '^[A-Za-z0-9_-]{8,96}$',
          },
        },
      },
    });

    const result = automationToolCallToAgentCommand({
      name: 'gimpshop_run_project_batch',
      arguments: { idempotencyKey: 'same-request-123', projectId: 'project-contract', recipe: routerRecipe },
    });
    expect(result).toMatchObject({
      errors: [],
      result: {
        agentCommand: {
          command: 'run-project-batch',
          payload: { idempotencyKey: 'same-request-123', projectId: 'project-contract' },
        },
        capability: { producesRunReport: false },
      },
    });
  });

  it('routes all typed tools through the compact continuation gateway', () => {
    const calls: Array<{ arguments: Record<string, unknown>; name: string }> = [
      { name: 'gimpshop.get_status', arguments: {} },
      { name: 'gimpshop.list_editor_commands', arguments: {} },
      { name: 'gimpshop.preview_editor_command', arguments: { id: 'editor.view.show-guides' } },
      { name: 'gimpshop.run_editor_command', arguments: { id: 'editor.view.show-guides' } },
      { name: 'gimpshop.get_creative_brief_example', arguments: {} },
      { name: 'gimpshop.plan_creative_brief', arguments: { ...automationCreativeBriefExample() } },
      { name: 'gimpshop.list_task_packs', arguments: {} },
      { name: 'gimpshop.get_task_pack_command', arguments: { id: 'social-launch-variant-pack' } },
      { name: 'gimpshop.run_task_pack', arguments: { id: 'social-launch-variant-pack' } },
      { name: 'gimpshop.create_blank_document', arguments: { height: 1080, width: 1080 } },
      { name: 'gimpshop.create_and_apply_recipe', arguments: { document: { height: 1080, width: 1080 }, json: routerRecipe } },
      { name: 'gimpshop.create_and_apply_recipe_variant_queue', arguments: { document: { height: 1080, width: 1080 }, jobs: [{ name: 'One', variables: {} }], json: routerRecipe } },
      { name: 'gimpshop.validate_recipe', arguments: routerRecipe },
      { name: 'gimpshop.import_recipe', arguments: routerRecipe },
      { name: 'gimpshop.apply_recipe', arguments: routerRecipe },
      { name: 'gimpshop.apply_photo_action', arguments: { action: 'denoise' } },
      { name: 'gimpshop.apply_recipe_with_variables', arguments: { recipe: routerRecipe, variables: {} } },
      { name: 'gimpshop.apply_recipe_variant_queue', arguments: { recipe: routerRecipe, variants: [{ name: 'One', variables: {} }] } },
      { name: 'gimpshop.run_project_batch', arguments: { projectId: 'router-project', recipe: routerRecipe, variables: {} } },
    ];

    expect(calls).toHaveLength(19);

    calls.forEach((call) => {
      const result = automationToolCallToAgentCommand({
        arguments: { arguments: call.arguments, tool: call.name },
        name: 'gimpshop_invoke_tool',
      });

      expect(result.errors, call.name).toEqual([]);
      expect(result.result?.toolCall).toEqual(call);
      expect(result.result?.validation.ok, call.name).toBe(true);
    });
  });

  it('resolves specialized continuation calls to their normal policy-visible commands', () => {
    const taskPack = automationToolCallToAgentCommand({
      arguments: { arguments: { id: 'social-launch-variant-pack' }, tool: 'gimpshop.run_task_pack' },
      name: 'gimpshop_invoke_tool',
    });
    const importedRecipe = automationToolCallToAgentCommand({
      arguments: { arguments: routerRecipe, tool: 'gimpshop.import_recipe' },
      name: 'gimpshop_invoke_tool',
    });
    const variants = automationToolCallToAgentCommand({
      arguments: { arguments: { recipe: routerRecipe, variants: [{ name: 'One', variables: {} }] }, tool: 'gimpshop.apply_recipe_variant_queue' },
      name: 'gimpshop_invoke_tool',
    });
    const projectBatch = automationToolCallToAgentCommand({
      arguments: { arguments: { projectId: 'router-project', recipe: routerRecipe }, tool: 'gimpshop.run_project_batch' },
      name: 'gimpshop_invoke_tool',
    });

    expect(taskPack.result).toMatchObject({ agentCommand: { command: 'run-task-pack-by-id' }, capability: { command: 'run-task-pack-by-id' } });
    expect(importedRecipe.result).toMatchObject({ agentCommand: { command: 'import-recipe-json' }, capability: { command: 'import-recipe-json' } });
    expect(variants.result).toMatchObject({ agentCommand: { command: 'run-recipe-json-variants' }, capability: { command: 'run-recipe-json-variants' } });
    expect(projectBatch.result).toMatchObject({ agentCommand: { command: 'run-project-batch' }, capability: { command: 'run-project-batch' } });
  });

  it('uses the read-only continuation schema gateway before routing a late complex tool', () => {
    const described = automationToolCallToAgentCommand({
      arguments: { tool: 'gimpshop.run_project_batch' },
      name: 'gimpshop_describe_tool',
    });
    const routed = automationToolCallToAgentCommand({
      arguments: {
        arguments: { idempotencyKey: 'same-request-123', projectId: 'router-project', recipe: routerRecipe },
        tool: 'gimpshop.run_project_batch',
      },
      name: 'gimpshop_invoke_tool',
    });

    expect(described).toMatchObject({
      errors: [],
      result: {
        agentCommand: { command: 'get-manifest' },
        capability: { sideEffect: 'none' },
        validation: { command: 'get-manifest', ok: true },
      },
    });
    expect(routed).toMatchObject({
      errors: [],
      result: {
        agentCommand: { command: 'run-project-batch' },
        validation: { ok: true },
      },
    });
  });

  it('rejects invalid compact continuation calls before they reach Agent Command conversion', () => {
    expect(automationToolCallToAgentCommand({
      arguments: { arguments: {}, tool: 'gimpshop.invoke_tool' },
      name: 'gimpshop_invoke_tool',
    })).toEqual({ errors: ['gimpshop.invoke_tool cannot invoke itself.'], result: null });
    expect(automationToolCallToAgentCommand({
      arguments: { arguments: {}, tool: 'gimpshop.nope' },
      name: 'gimpshop_invoke_tool',
    })).toEqual({ errors: ['gimpshop.invoke_tool does not support tool: gimpshop.nope'], result: null });
    expect(automationToolCallToAgentCommand({
      arguments: { arguments: '[]', tool: 'gimpshop.apply_recipe' },
      name: 'gimpshop_invoke_tool',
    })).toEqual({ errors: ['gimpshop.invoke_tool arguments must be an object.'], result: null });
    expect(automationToolCallToAgentCommand({
      arguments: { tool: 'gimpshop.nope' },
      name: 'gimpshop_describe_tool',
    })).toEqual({ errors: ['gimpshop.describe_tool requires one originally advertised canonical tool name.'], result: null });
  });

  it('reports unsupported or invalid tool calls without inventing commands', () => {
    expect(automationToolCallTextToAgentCommand('{ nope')).toMatchObject({
      result: null,
    });
    expect(automationToolCallTextToAgentCommand(JSON.stringify({ name: 'gimpshop.nope', arguments: {} }))).toEqual({
      errors: [`Unsupported ${APP_SHORT_NAME} tool call: gimpshop.nope`],
      result: null,
    });
    expect(automationToolCallTextToAgentCommand(JSON.stringify({ name: 'gimpshop.create_blank_document', arguments: { width: 0 } }))).toMatchObject({
      errors: expect.arrayContaining(['payload.width must be a positive number.']),
      result: expect.objectContaining({
        validation: expect.objectContaining({ ok: false }),
      }),
    });
    expect(automationToolCallTextToAgentCommand(JSON.stringify({ name: 'gimpshop.apply_photo_action', arguments: { action: 'nope' } }))).toMatchObject({
      errors: [expect.stringContaining('gimpshop.apply_photo_action requires action')],
      result: null,
    });
  });
});
