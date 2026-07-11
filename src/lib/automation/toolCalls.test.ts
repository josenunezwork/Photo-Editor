import { describe, expect, it } from 'vitest';

import {
  automationToolCallExample,
  automationPhotoActionToolCallExample,
  automationToolCallFromUnknown,
  automationToolCallIndex,
  automationToolCallTextToAgentCommand,
  automationToolCallToAgentCommand,
} from './toolCalls';

describe('automation tool-call adapter', () => {
  it('publishes a compact index for LLM function-call conversion', () => {
    const index = automationToolCallIndex();

    expect(index.command).toBe('npm run automation:tool-call --');
    expect(index.supportedTools).toContain('gimpshop.plan_creative_brief');
    expect(index.apiSafeToolNames).toContain('gimpshop_plan_creative_brief');
    expect(index.supportedTools).toContain('gimpshop.apply_photo_action');
    expect(index.apiSafeToolNames).toContain('gimpshop_apply_photo_action');
    expect(index.supportedTools).toContain('gimpshop.create_and_apply_recipe_variant_queue');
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

  it('reports unsupported or invalid tool calls without inventing commands', () => {
    expect(automationToolCallTextToAgentCommand('{ nope')).toMatchObject({
      result: null,
    });
    expect(automationToolCallTextToAgentCommand(JSON.stringify({ name: 'gimpshop.nope', arguments: {} }))).toEqual({
      errors: ['Unsupported GIMPshop tool call: gimpshop.nope'],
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
