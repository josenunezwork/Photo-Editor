import { describe, expect, it } from 'vitest';
import {
  PROJECT_VISUAL_ANALYSIS_TOOL_NAME,
  extractProjectVisualAnalysisTerminalResponse,
  normalizeProjectVisualAnalysisResult,
  projectVisualAnalysisInstruction,
  projectVisualAnalysisSystemInstruction,
  projectVisualAnalysisToolDefinition,
} from './projectVisualAnalysisPlanning';

const allowed = new Set(['S1-A1', 'S1-B2', 'S2-F6']);
const sufficient = { detailTokens: [], outcome: 'overview-sufficient' };
const details = {
  detailTokens: ['S1-A1', 'S2-F6'],
  outcome: 'request-details',
};
const maximumSafeGoal =
  'Make images warmer, preserve faces, and retain logos.\n'.repeat(222) +
  'Preserve all';

function response(argumentsValue: unknown = sufficient) {
  return {
    id: null,
    output_text: '',
    output: [
      {
        type: 'function_call',
        name: PROJECT_VISUAL_ANALYSIS_TOOL_NAME,
        arguments: argumentsValue,
      },
    ],
  };
}

function envelope(output: readonly unknown[]) {
  return { id: null, output, output_text: '' };
}

describe('project visual analysis planning contract', () => {
  it('defines one strict read-only function and bounded provider instructions', () => {
    expect(projectVisualAnalysisToolDefinition(allowed)).toMatchObject({
      type: 'function',
      name: PROJECT_VISUAL_ANALYSIS_TOOL_NAME,
      parameters: {
        additionalProperties: false,
        required: ['outcome', 'detailTokens'],
      },
    });
    expect(
      projectVisualAnalysisToolDefinition(allowed).parameters,
    ).toMatchObject({
      properties: {
        detailTokens: { items: { enum: ['S1-A1', 'S1-B2', 'S2-F6'] } },
      },
    });
    expect(projectVisualAnalysisSystemInstruction()).toContain('exactly once');
    expect(projectVisualAnalysisSystemInstruction()).toContain(
      'Return no prose',
    );
    expect(projectVisualAnalysisSystemInstruction()).not.toContain(
      'select targets',
    );
    expect(
      projectVisualAnalysisInstruction({
        goal: 'Make a coherent summer campaign.',
        visibleSampleCount: 4,
        visibleSamples: ['S1-A1', 'S1-A2'],
      }),
    ).toBe(
      'Goal: Make a coherent summer campaign.\nVisible overview sample count: 4\nVisible overview positions: S1-A1, S1-A2',
    );
    expect(
      projectVisualAnalysisInstruction({
        goal: 'Review',
        visibleSampleCount: 72,
      }),
    ).toContain('sample count: 72');
    expect(
      projectVisualAnalysisInstruction({
        goal: 'Match tone\nPreserve logos',
        visibleSampleCount: 1,
      }),
    ).toContain('Goal: Match tone\nPreserve logos');
  });

  it('rejects unsafe or oversized provider inputs rather than sending them', () => {
    expect(() =>
      projectVisualAnalysisInstruction({ goal: '', visibleSampleCount: 1 }),
    ).toThrow('goal');
    expect(
      projectVisualAnalysisInstruction({
        goal: maximumSafeGoal,
        visibleSampleCount: 1,
      }),
    ).toContain('Goal: ');
    expect(() =>
      projectVisualAnalysisInstruction({
        goal: maximumSafeGoal + 'x',
        visibleSampleCount: 1,
      }),
    ).toThrow('goal');
    expect(() =>
      projectVisualAnalysisInstruction({
        goal: 'Match tone\u000bPreserve logos',
        visibleSampleCount: 1,
      }),
    ).toThrow('goal');
    expect(() =>
      projectVisualAnalysisInstruction({ goal: 'Goal', visibleSampleCount: 0 }),
    ).toThrow('count');
    expect(() =>
      projectVisualAnalysisInstruction({
        goal: 'Goal',
        visibleSampleCount: 73,
      }),
    ).toThrow('count');
    expect(() =>
      projectVisualAnalysisInstruction({
        goal: 'Goal',
        visibleSampleCount: 1,
        visibleSamples: ['\u0000'],
      }),
    ).toThrow('samples');
    expect(() =>
      projectVisualAnalysisInstruction({
        goal: 'Goal',
        visibleSampleCount: 1,
        visibleSamples: new Array(1) as unknown as string[],
      }),
    ).toThrow('samples');
  });

  it('normalizes the two valid outcomes and never accepts a target-like value', () => {
    expect(normalizeProjectVisualAnalysisResult(sufficient, allowed)).toEqual(
      sufficient,
    );
    expect(normalizeProjectVisualAnalysisResult(details, allowed)).toEqual(
      details,
    );
    expect(() =>
      normalizeProjectVisualAnalysisResult(
        { outcome: 'overview-sufficient', detailTokens: ['S1-A1'] },
        allowed,
      ),
    ).toThrow('inconsistent');
    expect(() =>
      normalizeProjectVisualAnalysisResult(
        { outcome: 'request-details', detailTokens: [] },
        allowed,
      ),
    ).toThrow('inconsistent');
    expect(() =>
      normalizeProjectVisualAnalysisResult(
        { outcome: 'request-details', detailTokens: ['S1-A1', 'S1-A1'] },
        allowed,
      ),
    ).toThrow('inconsistent');
    expect(() =>
      normalizeProjectVisualAnalysisResult(
        { outcome: 'request-details', detailTokens: ['S1-C1'] },
        allowed,
      ),
    ).toThrow('invalid');
    expect(
      projectVisualAnalysisToolDefinition(allowed).parameters,
    ).not.toMatchObject({
      properties: {
        detailTokens: { items: { enum: expect.arrayContaining(['S1-C1']) } },
      },
    });
    expect(() =>
      normalizeProjectVisualAnalysisResult(
        { outcome: 'request-details', detailTokens: ['photo-42.jpg'] },
        allowed,
      ),
    ).toThrow('invalid');
  });

  it('fails closed for prototypes, sparse arrays, extra or missing keys, and untrusted allowed sets', () => {
    const inherited = Object.create({
      outcome: 'overview-sufficient',
      detailTokens: [],
    });
    expect(() =>
      normalizeProjectVisualAnalysisResult(inherited, allowed),
    ).toThrow('invalid');
    expect(() =>
      normalizeProjectVisualAnalysisResult(
        { outcome: 'overview-sufficient', detailTokens: [], extra: true },
        allowed,
      ),
    ).toThrow('invalid');
    expect(() =>
      normalizeProjectVisualAnalysisResult(
        { outcome: 'overview-sufficient' },
        allowed,
      ),
    ).toThrow('invalid');
    const sparse = new Array(1) as unknown as string[];
    expect(() =>
      normalizeProjectVisualAnalysisResult(
        { outcome: 'request-details', detailTokens: sparse },
        allowed,
      ),
    ).toThrow('invalid');
    expect(() =>
      normalizeProjectVisualAnalysisResult(sufficient, new Set(['bad-token'])),
    ).toThrow('allowed detail tokens');
  });

  it('extracts exactly one normalized function call and permits only opaque thought metadata beside it', () => {
    expect(
      extractProjectVisualAnalysisTerminalResponse(
        response(JSON.stringify(details)),
        allowed,
      ),
    ).toEqual(details);
    expect(
      extractProjectVisualAnalysisTerminalResponse(
        envelope([
          { type: 'thought', thoughtSignature: 'opaque-provider-token' },
          {
            type: 'function_call',
            name: PROJECT_VISUAL_ANALYSIS_TOOL_NAME,
            arguments: details,
            thoughtSignature: 'opaque-call-token',
          },
        ]),
        allowed,
      ),
    ).toEqual(details);
    expect(
      extractProjectVisualAnalysisTerminalResponse(
        {
          id: 'gemini-response-71',
          output_text: '',
          output: [
            {
              type: 'function_call',
              name: PROJECT_VISUAL_ANALYSIS_TOOL_NAME,
              call_id: 'gemini-call-0',
              gemini_provider_call_id: 'provider-call-71',
              gemini_replay_token: 'opaque-replay-71',
              arguments: JSON.stringify(details),
            },
          ],
        },
        allowed,
      ),
    ).toEqual(details);
  });

  it('rejects provider prose, wrong/no/multiple calls, malformed arguments, and unsafe call metadata', () => {
    expect(() =>
      extractProjectVisualAnalysisTerminalResponse(
        envelope([
          { type: 'text', text: 'Here is my reasoning.' },
          response().output[0],
        ]),
        allowed,
      ),
    ).toThrow('invalid');
    expect(() =>
      extractProjectVisualAnalysisTerminalResponse(envelope([]), allowed),
    ).toThrow('invalid');
    expect(() =>
      extractProjectVisualAnalysisTerminalResponse(
        { ...response(), output_text: 'provider prose' },
        allowed,
      ),
    ).toThrow('invalid');
    expect(() =>
      extractProjectVisualAnalysisTerminalResponse(
        { ...response(), provider_debug: 'not allowlisted' },
        allowed,
      ),
    ).toThrow('invalid');
    expect(() =>
      extractProjectVisualAnalysisTerminalResponse(
        { output: response().output, output_text: '' },
        allowed,
      ),
    ).toThrow('invalid');
    expect(() =>
      extractProjectVisualAnalysisTerminalResponse(
        response({
          outcome: 'request-details',
          detailTokens: ['S1-A1'],
          edit: 'apply',
        }),
        allowed,
      ),
    ).toThrow('invalid');
    expect(() =>
      extractProjectVisualAnalysisTerminalResponse(
        {
          ...response(),
          output: [
            {
              ...response().output[0],
              gemini_replay_token: 'x'.repeat(4_097),
            },
          ],
        },
        allowed,
      ),
    ).toThrow('invalid');
    expect(() =>
      extractProjectVisualAnalysisTerminalResponse(
        envelope([
          {
            type: 'function_call',
            name: 'gimpshop_apply_edits',
            arguments: sufficient,
          },
        ]),
        allowed,
      ),
    ).toThrow('invalid');
    expect(() =>
      extractProjectVisualAnalysisTerminalResponse(
        envelope([response().output[0], response().output[0]]),
        allowed,
      ),
    ).toThrow('exactly one');
    expect(() =>
      extractProjectVisualAnalysisTerminalResponse(
        response('{bad json'),
        allowed,
      ),
    ).toThrow('arguments');
    expect(() =>
      extractProjectVisualAnalysisTerminalResponse(
        envelope([
          {
            type: 'function_call',
            name: PROJECT_VISUAL_ANALYSIS_TOOL_NAME,
            arguments: sufficient,
            call_id: '\nunsafe-correlation',
          },
        ]),
        allowed,
      ),
    ).toThrow('invalid');
    expect(() =>
      extractProjectVisualAnalysisTerminalResponse(
        envelope([
          { type: 'reasoning', text: 'hidden but not opaque' },
          response().output[0],
        ]),
        allowed,
      ),
    ).toThrow('invalid');
  });
});
