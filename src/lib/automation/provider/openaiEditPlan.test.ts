import { describe, expect, it } from 'vitest';

import { runOpenAiAutomationEditPlan } from './openaiEditPlan';
import { mockOpenAiAutomationEditFetcher, mockOpenAiAutomationResponder } from './openaiSmoke';
import { openAiNodeResponder } from './openaiNodeTransport';

describe('OpenAI automation edit planner', () => {
  it('stops after a direct image-bearing recipe plan instead of making a prose round', async () => {
    let requestCount = 0;
    const requestBodies: unknown[] = [];
    const fetcher: typeof fetch = async (_input, init) => {
      requestCount += 1;
      const body = typeof init?.body === 'string' ? init.body : '';

      requestBodies.push(JSON.parse(body) as unknown);

      if (requestCount === 1) {
        return new Response(JSON.stringify({
          id: 'resp_edit_plan_1',
          output: [
            {
              arguments: JSON.stringify({
                arguments: { action: 'denoise' },
                tool: 'gimpshop.apply_photo_action',
              }),
              call_id: 'call_edit_plan',
              name: 'gimpshop_invoke_tool',
              type: 'function_call',
            },
          ],
        }));
      }

      return new Response(JSON.stringify({
        id: 'resp_edit_plan_2',
        output: [],
        output_text: 'Prepared an editable denoise command.',
      }));
    };
    const report = await runOpenAiAutomationEditPlan({
      imageContext: {
        detail: 'low',
        imageUrl: 'data:image/png;base64,cGxhbg==',
        label: 'plan.png CLI image',
      },
      instruction: 'Denoise this product image.',
      model: 'gpt-plan-test',
      responder: openAiNodeResponder({ apiKey: 'sk-test', fetcher }),
      sourceImageName: 'plan.png',
    });

    expect(report).toMatchObject({
      appliedMutationCount: 0,
      errors: [],
      imageContextIncluded: true,
      imageContextLabel: 'plan.png CLI image',
      model: 'gpt-plan-test',
      mutationProofs: [
        {
          applied: false,
          command: 'run-recipe-json',
          documentName: null,
          ranStepCount: 0,
          stepCount: 1,
          tool: 'gimpshop_invoke_tool',
          validationOk: true,
        },
      ],
      ok: true,
      outputText: '',
      responseIds: ['resp_edit_plan_1'],
      rounds: 1,
      sourceImageName: 'plan.png',
      toolCallCount: 1,
    });
    expect(report.agentCommandJsons[0]).toContain('apply-photo-action');
    expect(report.agentCommandJsons[0]).toContain('denoise');
    expect(report.resultText).toContain('"mutationProofs"');
    expect(requestBodies[0]).toMatchObject({
      input: [
        {
          content: [
            { text: expect.stringContaining('Denoise this product image.'), type: 'input_text' },
            { image_url: 'data:image/png;base64,cGxhbg==', type: 'input_image' },
          ],
          role: 'user',
        },
      ],
    });
    expect(requestBodies).toHaveLength(1);
    expect(JSON.stringify(requestBodies.slice(1))).not.toContain('data:image/png;base64,cGxhbg==');
  });

  it('uses instruction-aware mock planning for no-key CLI dry runs', async () => {
    const instruction = 'Remove haze from this foggy source image.';
    const report = await runOpenAiAutomationEditPlan({
      instruction,
      model: 'gpt-plan-test',
      responder: mockOpenAiAutomationResponder(mockOpenAiAutomationEditFetcher(instruction)),
    });

    expect(report).toMatchObject({
      appliedMutationCount: 0,
      ok: true,
      outputText: '',
      toolCallCount: 1,
    });
    expect(report.agentCommandJsons[0]).toContain('apply-photo-action');
    expect(report.agentCommandJsons[0]).toContain('dehaze');
    expect(report.mutationProofs[0]).toMatchObject({
      applied: false,
      stepLabels: ['Apply photo action: Dehaze'],
      tool: 'gimpshop_invoke_tool',
    });
  });

  it('never derives provider status from a caller-supplied image label', async () => {
    const sentinel = 'private-image-label-and-basename-1004.png';
    const requests: unknown[] = [];
    let round = 0;
    await runOpenAiAutomationEditPlan({
      imageContext: { imageUrl: 'data:image/png;base64,AA==', label: sentinel },
      instruction: 'Inspect before planning.',
      maxRounds: 2,
      responder: async (request) => {
        requests.push(request); round += 1;
        return round === 1
          ? { id: 'status', output: [{ arguments: '{}', call_id: 'status-call', name: 'gimpshop_get_status', type: 'function_call' }] }
          : { id: 'recipe', output: [{ arguments: JSON.stringify({ arguments: { action: 'denoise' }, tool: 'gimpshop.apply_photo_action' }), call_id: 'recipe-call', name: 'gimpshop_invoke_tool', type: 'function_call' }] };
      },
    });
    const serialized = JSON.stringify(requests);

    expect(serialized).not.toContain(sentinel);
    expect(serialized).toContain('\\"width\\":0');
    expect(serialized).toContain('\\"height\\":0');
  });

  it('preserves ordered, role-tagged image contexts while retaining the legacy report fields', async () => {
    const requestBodies: unknown[] = [];
    let requestCount = 0;
    const report = await runOpenAiAutomationEditPlan({
      imageContexts: [
        { imageUrl: 'data:image/png;base64,before', label: 'before.png', role: 'before' },
        { imageUrl: 'data:image/png;base64,after', label: 'after.png', role: 'desired-after' },
        { imageUrl: 'data:image/png;base64,target', label: 'target.png', role: 'target' },
      ],
      instruction: 'Transfer the example treatment to the target.',
      responder: openAiNodeResponder({ apiKey: 'sk-test', fetcher: async (_input, init) => {
        requestCount += 1;
        requestBodies.push(JSON.parse(String(init?.body)) as unknown);
        return new Response(JSON.stringify(requestCount === 1 ? {
          id: 'resp_contexts_1',
          output: [{
            arguments: JSON.stringify({
              arguments: { action: 'denoise' },
              tool: 'gimpshop.apply_photo_action',
            }),
            call_id: 'call_contexts',
            name: 'gimpshop_invoke_tool',
            type: 'function_call',
          }],
        } : { id: 'resp_contexts_2', output: [], output_text: 'Prepared.' }));
      } }),
    });

    expect(report).toMatchObject({ imageContextIncluded: true, imageContextLabel: 'before.png', ok: true });
    const firstRequest = JSON.stringify(requestBodies[0]);
    expect(firstRequest).toContain('\\"role\\":\\"before\\"');
    expect(firstRequest).toContain('\\"role\\":\\"desired-after\\"');
    expect(firstRequest).toContain('\\"role\\":\\"target\\"');
  });

  it('continues past a read-only lookup before stopping at the later validated recipe', async () => {
    let requests = 0;
    let continuationToolNames: string[] = [];
    const report = await runOpenAiAutomationEditPlan({
      instruction: 'Inspect the document, then plan a denoise edit.',
      responder: async (request) => {
        requests += 1;

        if (requests === 2) {
          continuationToolNames = request.tools.map((tool) => tool.name);
        }

        return requests === 1
          ? {
            id: 'resp-plan-status',
            output: [{ arguments: '{}', call_id: 'call-plan-status', name: 'gimpshop_get_status', type: 'function_call' }],
          }
          : {
            id: 'resp-plan-recipe',
            output: [{
              arguments: JSON.stringify({
                arguments: { action: 'denoise' },
                tool: 'gimpshop.apply_photo_action',
              }),
              call_id: 'call-plan-recipe',
              name: 'gimpshop_invoke_tool',
              type: 'function_call',
            }],
          };
      },
    });

    expect(requests).toBe(2);
    expect(report).toMatchObject({
      errors: [],
      ok: true,
      outputText: '',
      responseIds: ['resp-plan-status', 'resp-plan-recipe'],
      rounds: 2,
      toolCallCount: 2,
    });
    expect(report.agentCommandJsons[0]).toContain('get-status');
    expect(report.agentCommandJsons[1]).toContain('run-recipe-json');
    expect(report.terminalAgentCommandJson).toBe(report.agentCommandJsons[1]);
    expect(continuationToolNames).toContain('gimpshop_invoke_tool');
    expect(continuationToolNames).not.toContain('gimpshop_apply_photo_action');
  });

  it('does not stop after an invalid recipe command and waits for a validated handoff', async () => {
    let requests = 0;
    let continuationToolNames: string[] = [];
    const report = await runOpenAiAutomationEditPlan({
      instruction: 'Plan a denoise edit.',
      responder: async (request) => {
        requests += 1;

        if (requests === 2) {
          continuationToolNames = request.tools.map((tool) => tool.name);
        }

        return requests === 1
          ? {
            id: 'resp-invalid-plan',
            output: [{
              arguments: JSON.stringify({ id: 'missing-required-recipe-fields' }),
              call_id: 'call-invalid-plan',
              name: 'gimpshop_apply_recipe',
              type: 'function_call',
            }],
          }
          : {
            id: 'resp-valid-plan',
            output: [{
              arguments: JSON.stringify({
                arguments: { action: 'denoise' },
                tool: 'gimpshop.apply_photo_action',
              }),
              call_id: 'call-valid-plan',
              name: 'gimpshop_invoke_tool',
              type: 'function_call',
            }],
          };
      },
    });

    expect(requests).toBe(2);
    expect(report).toMatchObject({
      errors: [],
      ok: true,
      outputText: '',
      responseIds: ['resp-invalid-plan', 'resp-valid-plan'],
      rounds: 2,
      toolCallCount: 2,
    });
    expect(report.mutationProofs[0]).toMatchObject({ command: 'run-recipe-json', validationOk: false });
    expect(report.mutationProofs[1]).toMatchObject({ command: 'run-recipe-json', validationOk: true });
    expect(report.terminalAgentCommandJson).toBe(report.agentCommandJsons[1]);
    expect(continuationToolNames).toContain('gimpshop_invoke_tool');
    expect(continuationToolNames).not.toContain('gimpshop_apply_photo_action');
  });

  it('returns a completed validated plan within a one-round limit', async () => {
    const report = await runOpenAiAutomationEditPlan({
      responder: openAiNodeResponder({ apiKey: 'sk-test', fetcher: async () => new Response(JSON.stringify({
        id: 'resp_edit_plan_partial',
        output: [
          {
            arguments: JSON.stringify({
              arguments: { action: 'denoise' },
              tool: 'gimpshop.apply_photo_action',
            }),
            call_id: 'call_edit_plan_partial',
            name: 'gimpshop_invoke_tool',
            type: 'function_call',
          },
        ],
      })) }),
      instruction: 'Denoise this image.',
      maxRounds: 1,
    });

    expect(report).toMatchObject({
      agentCommandJsons: [expect.stringContaining('apply-photo-action')],
      appliedMutationCount: 0,
      errors: [],
      mutationProofs: [
        {
          applied: false,
          command: 'run-recipe-json',
          ranStepCount: 0,
          stepCount: 1,
          tool: 'gimpshop_invoke_tool',
          validationOk: true,
        },
      ],
      ok: true,
      responseIds: ['resp_edit_plan_partial'],
      rounds: 1,
      toolCallCount: 1,
    });
    expect(report.resultText).toContain('"mutationProofs"');
    expect(report.terminalAgentCommandJson).toBe(report.agentCommandJsons[0]);
  });

  it('completes the status-to-list-to-preview-to-run semantic flow on its final mutation round', async () => {
    const calls = [
      { arguments: '{}', call_id: 'status', name: 'gimpshop_get_status', type: 'function_call' },
      { arguments: '{}', call_id: 'list', name: 'gimpshop_list_editor_commands', type: 'function_call' },
      { arguments: JSON.stringify({ id: 'editor.view.show-guides' }), call_id: 'preview', name: 'gimpshop_preview_editor_command', type: 'function_call' },
      { arguments: JSON.stringify({ id: 'editor.view.show-guides' }), call_id: 'run', name: 'gimpshop_run_editor_command', type: 'function_call' },
    ];
    let requestCount = 0;
    const report = await runOpenAiAutomationEditPlan({
      instruction: 'Inspect, preview, and run denoise.',
      responder: async () => ({ id: 'semantic-' + requestCount.toString(), output: [calls[requestCount++]!] }),
    });

    expect(report).toMatchObject({ errors: [], ok: true, rounds: 4, toolCallCount: 4 });
    expect(report.terminalAgentCommandJson).toContain('run-editor-command');
    expect(report.terminalAgentCommandJson).not.toContain('confirmed');
    expect(report.terminalAgentCommandJson).not.toContain('allowUi');
  });

  it('redacts provider errors in the returned report', async () => {
    const report = await runOpenAiAutomationEditPlan({
      responder: openAiNodeResponder({ apiKey: 'sk-test', fetcher: async () => new Response('Provider rejected sk-live-secret-1234567890', {
        status: 401,
        statusText: 'Unauthorized',
      }) }),
      instruction: 'Denoise this image.',
    });

    expect(report.ok).toBe(false);
    expect(report.errors.join('\n')).toContain('OpenAI request failed: 401 Unauthorized');
    expect(report.errors.join('\n')).toContain('sk-...redacted');
    expect(report.errors.join('\n')).not.toContain('sk-live-secret-1234567890');
  });
});
