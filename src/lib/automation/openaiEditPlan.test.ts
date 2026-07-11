import { describe, expect, it } from 'vitest';

import { runOpenAiAutomationEditPlan } from './openaiEditPlan';
import { mockOpenAiAutomationEditFetcher } from './openaiSmoke';

describe('OpenAI automation edit planner', () => {
  it('returns validated Agent Command JSON for a mocked OpenAI edit instruction', async () => {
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
              arguments: JSON.stringify({ action: 'denoise' }),
              call_id: 'call_edit_plan',
              name: 'gimpshop_apply_photo_action',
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
      apiKey: 'sk-test',
      fetcher,
      imageContext: {
        detail: 'low',
        imageUrl: 'data:image/png;base64,cGxhbg==',
        label: 'plan.png CLI image',
      },
      instruction: 'Denoise this product image.',
      model: 'gpt-plan-test',
      sourceImageName: 'plan.png',
    });

    expect(report).toMatchObject({
      appliedMutationCount: 1,
      errors: [],
      imageContextIncluded: true,
      imageContextLabel: 'plan.png CLI image',
      model: 'gpt-plan-test',
      mutationProofs: [
        {
          applied: true,
          command: 'run-recipe-json',
          documentName: 'plan.png CLI image',
          ranStepCount: 1,
          stepCount: 1,
          tool: 'gimpshop_apply_photo_action',
          validationOk: true,
        },
      ],
      ok: true,
      outputText: 'Prepared an editable denoise command.',
      responseIds: ['resp_edit_plan_1', 'resp_edit_plan_2'],
      rounds: 2,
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
  });

  it('does not call OpenAI without a key', async () => {
    const report = await runOpenAiAutomationEditPlan({
      apiKey: '',
      instruction: 'Denoise this image.',
    });

    expect(report).toMatchObject({
      agentCommandJsons: [],
      appliedMutationCount: 0,
      errors: ['OPENAI_API_KEY is required for OpenAI edit planning.'],
      mutationProofs: [],
      ok: false,
      rounds: 0,
      sourceImageName: '',
      toolCallCount: 0,
    });
  });

  it('uses instruction-aware mock planning for no-key CLI dry runs', async () => {
    const instruction = 'Remove haze from this foggy source image.';
    const report = await runOpenAiAutomationEditPlan({
      apiKey: 'sk-test',
      fetcher: mockOpenAiAutomationEditFetcher(instruction),
      instruction,
      model: 'gpt-plan-test',
    });

    expect(report).toMatchObject({
      appliedMutationCount: 1,
      ok: true,
      outputText: 'Applied dehaze through the GIMPshop automation harness.',
      toolCallCount: 1,
    });
    expect(report.agentCommandJsons[0]).toContain('apply-photo-action');
    expect(report.agentCommandJsons[0]).toContain('dehaze');
    expect(report.mutationProofs[0]).toMatchObject({
      applied: true,
      stepLabels: ['Apply photo action: Dehaze'],
      tool: 'gimpshop_apply_photo_action',
    });
  });

  it('preserves partial command evidence when maxRounds is exhausted', async () => {
    const report = await runOpenAiAutomationEditPlan({
      apiKey: 'sk-test',
      fetcher: async () => new Response(JSON.stringify({
        id: 'resp_edit_plan_partial',
        output: [
          {
            arguments: JSON.stringify({ action: 'denoise' }),
            call_id: 'call_edit_plan_partial',
            name: 'gimpshop_apply_photo_action',
            type: 'function_call',
          },
        ],
      })),
      instruction: 'Denoise this image.',
      maxRounds: 1,
    });

    expect(report).toMatchObject({
      agentCommandJsons: [expect.stringContaining('apply-photo-action')],
      appliedMutationCount: 1,
      errors: [expect.stringContaining('max round limit')],
      mutationProofs: [
        {
          applied: true,
          command: 'run-recipe-json',
          ranStepCount: 1,
          stepCount: 1,
          tool: 'gimpshop_apply_photo_action',
          validationOk: true,
        },
      ],
      ok: false,
      responseIds: ['resp_edit_plan_partial'],
      rounds: 1,
      toolCallCount: 1,
    });
    expect(report.resultText).toContain('"mutationProofs"');
  });

  it('redacts provider errors in the returned report', async () => {
    const report = await runOpenAiAutomationEditPlan({
      apiKey: 'sk-test',
      fetcher: async () => new Response('Provider rejected sk-live-secret-1234567890', {
        status: 401,
        statusText: 'Unauthorized',
      }),
      instruction: 'Denoise this image.',
    });

    expect(report.ok).toBe(false);
    expect(report.errors.join('\n')).toContain('OpenAI request failed: 401 Unauthorized');
    expect(report.errors.join('\n')).toContain('sk-...redacted');
    expect(report.errors.join('\n')).not.toContain('sk-live-secret-1234567890');
  });
});
