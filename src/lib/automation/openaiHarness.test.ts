import { describe, expect, it, vi } from 'vitest';

import { AUTOMATION_COMMAND_EVENT, AUTOMATION_RESULT_EVENT } from './bridge';
import { parseAutomationCommand } from './commands';
import {
  buildOpenAiAutomationRequest,
  executeAutomationAgentCommandInBrowser,
  openAiAutomationExecutionSummaries,
  openAiAutomationCanvasSnapshotEligible,
  openAiAutomationInstructions,
  openAiAutomationMutationProofs,
  openAiAutomationRunVerificationState,
  openAiAutomationRunResultText,
  openAiAutomationRunSummaryText,
  openAiAutomationToolDefinitions,
  openAiAutomationUserInput,
  parseOpenAiAutomationResponse,
  runOpenAiAutomationInstruction,
  type OpenAiAutomationRunResult,
} from './openaiHarness';
import { parseAutomationRecipeJson, type AutomationRecipe } from './recipes';
import { runAutomationRecipe, type AutomationRuntime } from './runtime';
import { automationToolCallToAgentCommand } from './toolCalls';

describe('OpenAI automation harness', () => {
  it('never uses a visible split comparison as the DOM snapshot fallback', () => {
    expect(openAiAutomationCanvasSnapshotEligible({
      dataset: { effectComparisonActive: 'true' },
      height: 480,
      width: 640,
    })).toBe(false);
    expect(openAiAutomationCanvasSnapshotEligible({
      dataset: { effectComparisonActive: 'false' },
      height: 480,
      width: 640,
    })).toBe(true);
    expect(openAiAutomationCanvasSnapshotEligible({
      dataset: {},
      height: 0,
      width: 640,
    })).toBe(false);
  });

  it('builds OpenAI function tools without internal manifest extensions', () => {
    const tools = openAiAutomationToolDefinitions();

    expect(tools.length).toBeGreaterThan(5);
    expect(tools[0]).toMatchObject({
      name: 'gimpshop_get_status',
      strict: false,
      type: 'function',
    });
    expect(Object.keys(tools[0] ?? {})).not.toContain('x_gimpshopToolName');
    expect(tools.some((tool) => tool.name === 'gimpshop_apply_photo_action')).toBe(true);
    expect(JSON.stringify(tools.find((tool) => tool.name === 'gimpshop_apply_photo_action')?.parameters)).toContain('denoise');
  });

  it('includes editor status and automation guidance in the model instructions', () => {
    const instructions = openAiAutomationInstructions({ document: { name: 'Scene.png' }, hasDocument: true });

    expect(instructions).toContain('AI Edit harness');
    expect(instructions).toContain('Current editor status JSON');
    expect(instructions).toContain('Scene.png');
    expect(instructions).toContain('Run get-status as a preflight');
    expect(instructions).toContain('list_editor_commands');
  });

  it('does not claim a mutation when an executed step reports an explicit no-op', () => {
    const result: OpenAiAutomationRunResult = {
      executions: [{
        agentCommand: { command: 'run-recipe-json' },
        agentCommandJson: '{"command":"run-recipe-json"}',
        capability: null,
        result: {
          documentName: 'Locked.png',
          exportFiles: [],
          steps: [{
            index: 0,
            label: 'Apply photo action: Denoise',
            outcome: {
              documentRevisionAfter: 4,
              documentRevisionBefore: 4,
              reason: 'Select an unlocked raster layer.',
              sideEffect: 'document',
              status: 'no-op',
            },
            status: 'ran',
            type: 'apply-photo-action',
          }],
        },
        toolCall: {
          arguments: { action: 'denoise' },
          callId: 'call-no-op',
          name: 'gimpshop_apply_photo_action',
        },
      }],
      imageContextIncluded: false,
      model: 'gpt-test',
      outputText: '',
      responseIds: ['resp-no-op'],
      rounds: 1,
      toolCallCount: 1,
    };

    expect(openAiAutomationMutationProofs(result)[0]).toMatchObject({
      applied: false,
      appliedOutcomeCount: 0,
      mutationVerified: false,
      outcomeCount: 1,
      ranStepCount: 0,
    });
  });

  it('uses generic editor-command receipts as mutation proof', () => {
    const result: OpenAiAutomationRunResult = {
      executions: [{
        agentCommand: { command: 'run-editor-command' },
        agentCommandJson: '{"command":"run-editor-command"}',
        capability: null,
        result: {
          command: {
            id: 'editor.image.denoise',
            sideEffect: 'reversible-edit',
            title: 'Denoise',
          },
          outcome: 'completed',
          receipt: {
            documentRevisionAfter: 9,
            documentRevisionBefore: 8,
            sideEffect: 'document',
            status: 'applied',
          },
          status: { document: { name: 'Portrait.png', revision: 9 }, hasDocument: true },
          statusBefore: { document: { name: 'Portrait.png', revision: 8 }, hasDocument: true },
        },
        toolCall: {
          arguments: { id: 'editor.image.denoise' },
          callId: 'call-editor-command',
          name: 'gimpshop_run_editor_command',
        },
      }],
      imageContextIncluded: false,
      model: 'gpt-test',
      outputText: '',
      responseIds: ['resp-editor-command'],
      rounds: 1,
      toolCallCount: 1,
    };

    expect(openAiAutomationMutationProofs(result)[0]).toMatchObject({
      applied: true,
      appliedOutcomeCount: 1,
      documentRevisionAfter: 9,
      documentRevisionBefore: 8,
      documentName: 'Portrait.png',
      mutationVerified: true,
      outcomeCount: 1,
      ranStepCount: 1,
      stepCount: 1,
      stepLabels: ['Denoise'],
    });
    expect(openAiAutomationRunVerificationState(result)).toBe('verified');
  });

  it('keeps a changed effects-comparison view out of document mutation proof', () => {
    const result: OpenAiAutomationRunResult = {
      executions: [{
        agentCommand: { command: 'run-editor-command' },
        agentCommandJson: '{"command":"run-editor-command"}',
        capability: null,
        result: {
          command: {
            id: 'editor.view.toggle-before-after-compare',
            sideEffect: 'view',
            title: 'Show Before/After Effects',
          },
          outcome: 'invoked',
          status: {
            document: { name: 'Portrait.png', revision: 8 },
            effectComparison: { active: true, enabled: true, peek: false, split: 0.5 },
            hasDocument: true,
          },
          statusBefore: {
            document: { name: 'Portrait.png', revision: 8 },
            effectComparison: { active: false, enabled: false, peek: false, split: 0.5 },
            hasDocument: true,
          },
        },
        toolCall: {
          arguments: { id: 'editor.view.toggle-before-after-compare' },
          callId: 'call-compare-effects',
          name: 'gimpshop_run_editor_command',
        },
      }],
      imageContextIncluded: false,
      model: 'gpt-test',
      outputText: '',
      responseIds: ['resp-compare-effects'],
      rounds: 1,
      toolCallCount: 1,
    };

    expect(openAiAutomationMutationProofs(result)[0]).toMatchObject({
      applied: false,
      appliedOutcomeCount: 0,
      documentRevisionAfter: null,
      documentRevisionBefore: null,
      mutationVerified: null,
      outcomeCount: 0,
      ranStepCount: 0,
      stepCount: 0,
      stepLabels: ['Show Before/After Effects'],
    });
    expect(openAiAutomationRunVerificationState(result)).toBe('unverified');
  });

  it('keeps an opened view dialog unverified instead of treating it as a failed mutation', () => {
    const result: OpenAiAutomationRunResult = {
      executions: [{
        agentCommand: { command: 'run-editor-command' },
        agentCommandJson: '{"command":"run-editor-command"}',
        capability: null,
        result: {
          command: {
            id: 'editor.help.keyboard-shortcuts',
            sideEffect: 'view',
            title: 'Keyboard Shortcuts',
          },
          outcome: 'opened-ui',
          status: { document: { name: 'Portrait.png', revision: 8 }, hasDocument: true },
          statusBefore: { document: { name: 'Portrait.png', revision: 8 }, hasDocument: true },
        },
        toolCall: {
          arguments: { allowUi: true, id: 'editor.help.keyboard-shortcuts' },
          callId: 'call-keyboard-shortcuts',
          name: 'gimpshop_run_editor_command',
        },
      }],
      imageContextIncluded: false,
      model: 'gpt-test',
      outputText: '',
      responseIds: ['resp-keyboard-shortcuts'],
      rounds: 1,
      toolCallCount: 1,
    };

    expect(openAiAutomationMutationProofs(result)[0]).toMatchObject({
      applied: false,
      mutationVerified: null,
      outcomeCount: 0,
      ranStepCount: 0,
      stepCount: 0,
    });
    expect(openAiAutomationRunVerificationState(result)).toBe('unverified');
  });

  it('does not mark read-only OpenAI tool loops as mutation verified', () => {
    const result: OpenAiAutomationRunResult = {
      executions: [{
        agentCommand: { command: 'list-editor-commands' },
        agentCommandJson: '{"command":"list-editor-commands"}',
        capability: null,
        result: { commands: [], total: 0 },
        toolCall: {
          arguments: {},
          callId: 'call-list',
          name: 'gimpshop_list_editor_commands',
        },
      }],
      imageContextIncluded: false,
      model: 'gpt-test',
      outputText: '',
      responseIds: ['resp-list'],
      rounds: 1,
      toolCallCount: 1,
    };

    expect(openAiAutomationRunVerificationState(result)).toBe('unverified');
  });

  it('builds Responses API requests with the automation tool set', () => {
    const request = buildOpenAiAutomationRequest([
      openAiAutomationUserInput('Make a social square'),
    ], { model: 'gpt-test', status: { hasDocument: false } });

    expect(request.model).toBe('gpt-test');
    expect(request.tool_choice).toBe('auto');
    expect(request.parallel_tool_calls).toBe(false);
    expect(request.store).toBe(false);
    expect(request.tools.some((tool) => tool.name === 'gimpshop_create_and_apply_recipe')).toBe(true);
  });

  it('can attach a current editor snapshot as Responses image input', () => {
    const input = openAiAutomationUserInput('Make the current image warmer', {
      detail: 'low',
      imageUrl: 'data:image/png;base64,abc123',
      label: '640x480 canvas snapshot',
    });

    expect(input).toEqual({
      role: 'user',
      content: [
        { text: 'Edit instruction:\nMake the current image warmer', type: 'input_text' },
        { detail: 'low', image_url: 'data:image/png;base64,abc123', type: 'input_image' },
      ],
    });
  });

  it('parses OpenAI function_call output items and assistant text', () => {
    const parsed = parseOpenAiAutomationResponse({
      id: 'resp_123',
      output: [
        {
          arguments: JSON.stringify({ width: 1200, height: 628, name: 'Ad proof' }),
          call_id: 'call_1',
          name: 'gimpshop_create_blank_document',
          type: 'function_call',
        },
        {
          content: [{ text: 'Queued the edit.', type: 'output_text' }],
          role: 'assistant',
          type: 'message',
        },
      ],
    });

    expect(parsed.errors).toEqual([]);
    expect(parsed.responseId).toBe('resp_123');
    expect(parsed.outputText).toBe('Queued the edit.');
    expect(parsed.functionCalls).toEqual([
      {
        arguments: { width: 1200, height: 628, name: 'Ad proof' },
        callId: 'call_1',
        name: 'gimpshop_create_blank_document',
      },
    ]);
  });

  it('runs a Responses loop, executes returned tool calls, and feeds tool output back', async () => {
    const requests: unknown[] = [];
    const authorizations: string[] = [];
    const fetcher = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      requests.push(JSON.parse(String(init?.body)) as unknown);
      authorizations.push(typeof init?.headers === 'object' && init.headers !== null && 'Authorization' in init.headers
        ? String(init.headers.Authorization)
        : '');

      if (requests.length === 1) {
        return new Response(JSON.stringify({
          id: 'resp_1',
          output: [
            {
              arguments: JSON.stringify({ width: 1080, height: 1080, name: 'Launch square' }),
              call_id: 'call_1',
              name: 'gimpshop_create_blank_document',
              type: 'function_call',
            },
          ],
        }));
      }

      return new Response(JSON.stringify({
        id: 'resp_2',
        output_text: 'Done.',
        output: [],
      }));
    });
    const executed: string[] = [];

    const result = await runOpenAiAutomationInstruction({
      apiKey: 'sk-test',
      executeToolCall: async (toolCall) => {
        executed.push(toolCall.agentCommandJson);

        return { ok: true, status: { documentName: 'Launch square' } };
      },
      fetcher,
      instruction: 'Create a square launch proof',
      model: 'gpt-test',
      status: { hasDocument: false },
    });

    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(authorizations).toEqual(['Bearer sk-test', 'Bearer sk-test']);
    expect(JSON.stringify(requests)).not.toContain('sk-test');
    expect(result).toMatchObject({
      imageContextIncluded: false,
      model: 'gpt-test',
      outputText: 'Done.',
      responseIds: ['resp_1', 'resp_2'],
      rounds: 2,
      toolCallCount: 1,
    });
    expect(executed[0]).toContain('"create-blank-document"');
    expect(requests[1]).toMatchObject({
      input: expect.arrayContaining([
        expect.objectContaining({ call_id: 'call_1', type: 'function_call_output' }),
      ]),
    });
    expect(openAiAutomationRunResultText(result)).toContain('gimpshop_create_blank_document');
  });

  it('reports rejected OpenAI transport requests with actionable diagnostics', async () => {
    const fetcher = vi.fn(async () => {
      throw new TypeError('Failed to fetch with sk-transport-secret-1234567890');
    });

    await expect(runOpenAiAutomationInstruction({
      apiKey: 'sk-test',
      fetcher,
      instruction: 'Denoise this image.',
      model: 'gpt-test',
      status: { hasDocument: true },
    })).rejects.toThrow('OpenAI request could not reach the Responses API');

    await expect(runOpenAiAutomationInstruction({
      apiKey: 'sk-test',
      fetcher,
      instruction: 'Denoise this image.',
      model: 'gpt-test',
      status: { hasDocument: true },
    })).rejects.not.toThrow('sk-transport-secret-1234567890');
  });

  it('includes image context in the first OpenAI request when provided', async () => {
    const requests: unknown[] = [];
    const fetcher = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      requests.push(JSON.parse(String(init?.body)) as unknown);

      if (requests.length === 1) {
        return new Response(JSON.stringify({
          id: 'resp_vision_1',
          output: [
            {
              arguments: JSON.stringify({ width: 1080, height: 1080, name: 'Visual proof' }),
              call_id: 'call_vision',
              name: 'gimpshop_create_blank_document',
              type: 'function_call',
            },
          ],
        }));
      }

      return new Response(JSON.stringify({
        id: 'resp_vision_2',
        output: [],
        output_text: 'Prepared the visual proof.',
      }));
    });

    const result = await runOpenAiAutomationInstruction({
      apiKey: 'sk-test',
      fetcher,
      imageContext: { detail: 'low', imageUrl: 'data:image/png;base64,abc123' },
      instruction: 'Use the current image colors for a square proof',
      maxRounds: 2,
      model: 'gpt-test',
    });
    const firstRequest = requests[0] as { input?: Array<{ content?: Array<Record<string, unknown>> }> } | undefined;

    expect(result.imageContextIncluded).toBe(true);
    expect(firstRequest?.input?.[0]?.content).toEqual(expect.arrayContaining([
      { text: 'Edit instruction:\nUse the current image colors for a square proof', type: 'input_text' },
      { detail: 'low', image_url: 'data:image/png;base64,abc123', type: 'input_image' },
    ]));
    expect(result.outputText).toBe('Prepared the visual proof.');
  });

  it('fails loudly when OpenAI reaches the round ceiling before a final response', async () => {
    const executed: string[] = [];
    const fetcher = vi.fn(async () => new Response(JSON.stringify({
      id: 'resp_round_limit',
      output: [
        {
          arguments: JSON.stringify({ action: 'denoise' }),
          call_id: 'call_round_limit',
          name: 'gimpshop_apply_photo_action',
          type: 'function_call',
        },
      ],
    })));

    await expect(runOpenAiAutomationInstruction({
      apiKey: 'sk-test',
      executeToolCall: async (toolCall) => {
        executed.push(toolCall.agentCommandJson);
        return { ok: true };
      },
      fetcher,
      instruction: 'Denoise this image.',
      maxRounds: 1,
      model: 'gpt-test',
      status: { hasDocument: true },
    })).rejects.toThrow('max round limit');

    expect(executed[0]).toContain('apply-photo-action');
  });

  it('runs a direct OpenAI photo action tool call through the runtime adapter', async () => {
    const requests: unknown[] = [];
    const fetcher = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      requests.push(JSON.parse(String(init?.body)) as unknown);

      if (requests.length === 1) {
        return new Response(JSON.stringify({
          id: 'resp_action_1',
          output: [
            {
              arguments: JSON.stringify({ action: 'denoise' }),
              call_id: 'call_photo_action',
              name: 'gimpshop_apply_photo_action',
              type: 'function_call',
            },
          ],
        }));
      }

      return new Response(JSON.stringify({
        id: 'resp_action_2',
        output_text: 'Denoised the active image.',
        output: [],
      }));
    });
    const calls: string[] = [];
    const runtime: AutomationRuntime = {
      actions: {
        denoiseImage: async () => {
          calls.push('photo:denoise');
          return {
            documentRevisionAfter: 2,
            documentRevisionBefore: 1,
            historyLabel: 'Non-local means denoise',
            sideEffect: 'document',
            status: 'applied',
          };
        },
        exportComposite: async (request) => {
          calls.push('export:' + request.fileName);
        },
        fitToWindow: () => calls.push('fit'),
        openImageFile: async (file) => {
          calls.push('open:' + file.name);
        },
        resizeCanvas: (request) => {
          calls.push('resize:' + request.width.toString() + 'x' + request.height.toString());
        },
      },
      editor: {
        addTextLayer: (request) => calls.push('text:' + request.content),
        applyLayerStylePreset: (presetId) => calls.push('layer-style:' + presetId),
        applyLookPreset: (presetId) => calls.push('look:' + presetId),
        applyTextStylePreset: (presetId) => calls.push('text-style:' + presetId),
        getDocumentName: () => 'OpenAI source.png',
        hasDocument: () => true,
        setBackgroundColor: (color) => calls.push('background:' + color),
        setForegroundColor: (color) => calls.push('foreground:' + color),
      },
    };

    const result = await runOpenAiAutomationInstruction({
      apiKey: 'sk-test',
      executeToolCall: async (toolCall) => {
        const parsedCommand = parseAutomationCommand(toolCall.agentCommand);

        if (!parsedCommand.command || parsedCommand.command.command !== 'run-recipe-json') {
          throw new Error('Expected OpenAI photo action to become a run-recipe-json command.');
        }

        const parsedRecipe = parseAutomationRecipeJson(parsedCommand.command.json);

        if (!parsedRecipe.recipe) {
          throw new Error(parsedRecipe.errors.join('\n'));
        }

        return runAutomationRecipe(parsedRecipe.recipe, runtime, parsedCommand.command.variables);
      },
      fetcher,
      instruction: 'Denoise the active image.',
      model: 'gpt-test',
      status: { hasDocument: true },
    });
    const secondRequest = requests[1] as { input?: Array<Record<string, unknown>> } | undefined;

    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({
      outputText: 'Denoised the active image.',
      responseIds: ['resp_action_1', 'resp_action_2'],
      rounds: 2,
      toolCallCount: 1,
    });
    expect(result.executions[0]?.agentCommand).toMatchObject({
      command: 'run-recipe-json',
      payload: {
        id: 'openai-photo-action-denoise',
        steps: [
          { type: 'apply-photo-action', action: 'denoise' },
        ],
      },
    });
    expect(result.executions[0]?.result).toMatchObject({
      recipeId: 'openai-photo-action-denoise',
      steps: [
        { label: 'Apply photo action: Denoise', type: 'apply-photo-action' },
      ],
    });
    expect(calls).toEqual(['photo:denoise']);
    expect(secondRequest?.input).toEqual(expect.arrayContaining([
      expect.objectContaining({
        call_id: 'call_photo_action',
        type: 'function_call_output',
      }),
    ]));
    expect(openAiAutomationExecutionSummaries(result)).toEqual([
      {
        command: 'run-recipe-json',
        stepLabels: ['Apply photo action: Denoise'],
        tool: 'gimpshop_apply_photo_action',
      },
    ]);
    expect(openAiAutomationMutationProofs(result)).toEqual([
      {
        applied: true,
        appliedOutcomeCount: 1,
        command: 'run-recipe-json',
        documentRevisionAfter: 2,
        documentRevisionBefore: 1,
        documentName: 'OpenAI source.png',
        exportFiles: [],
        mutationVerified: true,
        ok: null,
        outcomeCount: 1,
        ranStepCount: 1,
        statusHasDocument: null,
        stepCount: 1,
        stepLabels: ['Apply photo action: Denoise'],
        tool: 'gimpshop_apply_photo_action',
        validationOk: null,
      },
    ]);
    expect(openAiAutomationRunSummaryText(result)).toContain('gimpshop_apply_photo_action -> run-recipe-json');
    expect(openAiAutomationRunSummaryText(result)).toContain('Apply photo action: Denoise');
    expect(openAiAutomationRunSummaryText(result)).toContain('Mutation proofs: 1/1 applied');
    expect(openAiAutomationRunSummaryText(result)).toContain('Proof: applied; steps ran 1/1; document OpenAI source.png; mutation verified; revision 1 -> 2');
  });

  it('runs an OpenAI-generated photo action recipe through the runtime adapter', async () => {
    const recipe: AutomationRecipe = {
      id: 'openai-denoise-edit',
      name: 'OpenAI Denoise Edit',
      description: 'Denoise the active image and export an editable proof.',
      loop: 'product-cleanup',
      tags: ['openai', 'image-edit'],
      steps: [
        { type: 'apply-photo-action', action: 'denoise' },
        { type: 'apply-look-preset', presetId: 'clarity-pop' },
        { type: 'export', export: { fileSuffix: 'openai-edit', format: 'png' } },
      ],
    };
    const requests: unknown[] = [];
    const fetcher = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      requests.push(JSON.parse(String(init?.body)) as unknown);

      if (requests.length === 1) {
        return new Response(JSON.stringify({
          id: 'resp_edit_1',
          output: [
            {
              arguments: JSON.stringify(recipe),
              call_id: 'call_edit_recipe',
              name: 'gimpshop_apply_recipe',
              type: 'function_call',
            },
          ],
        }));
      }

      return new Response(JSON.stringify({
        id: 'resp_edit_2',
        output_text: 'Denoised and exported the active image.',
        output: [],
      }));
    });
    const calls: string[] = [];
    const runtime: AutomationRuntime = {
      actions: {
        denoiseImage: async () => {
          calls.push('photo:denoise');
          return {
            documentRevisionAfter: 2,
            documentRevisionBefore: 1,
            historyLabel: 'Non-local means denoise',
            sideEffect: 'document',
            status: 'applied',
          };
        },
        exportComposite: async (request) => {
          calls.push('export:' + request.fileName + ':' + request.format);
        },
        fitToWindow: () => calls.push('fit'),
        openImageFile: async (file) => {
          calls.push('open:' + file.name);
        },
        resizeCanvas: (request) => {
          calls.push('resize:' + request.width.toString() + 'x' + request.height.toString());
        },
      },
      editor: {
        addTextLayer: (request) => calls.push('text:' + request.content),
        applyLayerStylePreset: (presetId) => calls.push('layer-style:' + presetId),
        applyLookPreset: (presetId) => calls.push('look:' + presetId),
        applyTextStylePreset: (presetId) => calls.push('text-style:' + presetId),
        getDocumentName: () => 'OpenAI source.png',
        hasDocument: () => true,
        setBackgroundColor: (color) => calls.push('background:' + color),
        setForegroundColor: (color) => calls.push('foreground:' + color),
      },
    };

    const result = await runOpenAiAutomationInstruction({
      apiKey: 'sk-test',
      executeToolCall: async (toolCall) => {
        const parsedCommand = parseAutomationCommand(toolCall.agentCommand);

        if (!parsedCommand.command || parsedCommand.command.command !== 'run-recipe-json') {
          throw new Error('Expected OpenAI tool call to become a run-recipe-json command.');
        }

        const parsedRecipe = parseAutomationRecipeJson(parsedCommand.command.json);

        if (!parsedRecipe.recipe) {
          throw new Error(parsedRecipe.errors.join('\n'));
        }

        return runAutomationRecipe(parsedRecipe.recipe, runtime, parsedCommand.command.variables);
      },
      fetcher,
      instruction: 'Denoise the active image and export a proof.',
      model: 'gpt-test',
      status: { hasDocument: true },
    });
    const secondRequest = requests[1] as { input?: Array<Record<string, unknown>> } | undefined;

    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({
      outputText: 'Denoised and exported the active image.',
      responseIds: ['resp_edit_1', 'resp_edit_2'],
      rounds: 2,
      toolCallCount: 1,
    });
    expect(result.executions[0]?.agentCommand).toMatchObject({ command: 'run-recipe-json' });
    expect(result.executions[0]?.result).toMatchObject({
      exportFiles: ['OpenAI source-openai-edit.png'],
      recipeId: 'openai-denoise-edit',
    });
    expect(calls).toEqual([
      'photo:denoise',
      'look:clarity-pop',
      'export:OpenAI source-openai-edit.png:png',
    ]);
    expect(secondRequest?.input).toEqual(expect.arrayContaining([
      expect.objectContaining({
        call_id: 'call_edit_recipe',
        type: 'function_call_output',
      }),
    ]));
  });

  it('dispatches converted agent commands through the browser automation event bridge', async () => {
    const converted = automationToolCallToAgentCommand({
      arguments: { width: 640, height: 480, name: 'Bridge test' },
      name: 'gimpshop_create_blank_document',
    });

    expect(converted.result).not.toBeNull();

    const eventTarget = new EventTarget();
    const bridgeWindow = {
      addEventListener: eventTarget.addEventListener.bind(eventTarget),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      dispatchEvent: eventTarget.dispatchEvent.bind(eventTarget),
      removeEventListener: eventTarget.removeEventListener.bind(eventTarget),
      setTimeout: globalThis.setTimeout.bind(globalThis),
    } as unknown as Window;
    const seenCommands: unknown[] = [];
    const handleCommand = (event: Event) => {
      if (!(event instanceof CustomEvent)) {
        return;
      }

      seenCommands.push(event.detail);

      bridgeWindow.dispatchEvent(new CustomEvent(AUTOMATION_RESULT_EVENT, {
        detail: {
          id: event.detail.id,
          ok: true,
          result: { ok: true, received: event.detail.command },
        },
      }));
    };

    bridgeWindow.addEventListener(AUTOMATION_COMMAND_EVENT, handleCommand);

    try {
      const result = await executeAutomationAgentCommandInBrowser(converted.result!, { timeoutMs: 1000, windowRef: bridgeWindow });

      expect(result).toEqual({ ok: true, received: 'create-blank-document' });
      expect(seenCommands).toMatchObject([
        {
          command: 'create-blank-document',
          payload: { height: 480, name: 'Bridge test', width: 640 },
        },
      ]);
    } finally {
      bridgeWindow.removeEventListener(AUTOMATION_COMMAND_EVENT, handleCommand);
    }
  });
});
