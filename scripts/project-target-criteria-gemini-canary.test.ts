import { describe, expect, it, vi } from 'vitest';
import { ProviderDeadlineError } from './provider-deadline';
import { disposeGeminiNodeResponder, geminiNodeResponder } from '@/lib/automation/provider/geminiNodeTransport';
import { projectTargetCriteriaPlanningInstruction } from '@/lib/automation/project/projectTargetCriteriaPlanningContract';
import {
  createProjectTargetCriteriaGeminiCanaryRequest,
  main,
  type ProjectTargetCriteriaGeminiCanaryDependencies,
} from './project-target-criteria-gemini-canary';

const LIVE_ARGS = ['--live', '--allow-remote-content', '--max-provider-requests=2', '--scenario=metadata-landscape'];
const FIXED_TEXT = 'Landscape photos rating at least 4 stars added newest maximum 12.';
const GOOD_DTO = {
  criteria: {
    match: 'all', order: 'added-newest',
    predicates: [{ field: 'orientation', operator: 'eq', value: 'landscape' }, { field: 'rating', operator: 'gte', value: 4 }],
    take: 12,
  }, outcome: 'criteria',
};

function providerSubmit(dto: unknown) {
  return { output: [{ arguments: JSON.stringify(dto), name: 'gimpshop_submit_project_target_criteria', type: 'function_call' }], output_text: '' };
}

function canaryOutput(outcome: string, providerDispatches: number, roundResults: readonly string[]) {
  return JSON.stringify({ outcome, providerDispatches, roundResults, status: outcome === 'accepted-metadata-landscape' ? 'accepted' : 'failed' });
}

function expectClosedSummary(line: string) {
  const value = JSON.parse(line) as { outcome: string; providerDispatches: number; roundResults: string[]; status: string };
  expect(Object.keys(value).sort()).toEqual(['outcome', 'providerDispatches', 'roundResults', 'status']);
  expect(value.roundResults.length).toBeLessThanOrEqual(2);
  expect(value.roundResults.every((entry) => ['invalid-envelope', 'invalid-dto', 'criteria-expected', 'criteria-valid-unexpected', 'requires-visual-review', 'unsupported-criteria'].includes(entry))).toBe(true);
  expect(value.providerDispatches).toBeGreaterThanOrEqual(0);
  expect(value.providerDispatches).toBeLessThanOrEqual(2);
}

function dependencies(overrides: Partial<Record<string, unknown>> = {}) {
  const clear = vi.fn();
  const createDeadline = vi.fn(() => ({ clear, race: <T>(attempt: Promise<T>) => attempt, signal: new AbortController().signal }));
  const resolveApiKey = vi.fn(() => 'test-key');
  const createResponder = vi.fn(() => async () => providerSubmit(GOOD_DTO));
  const disposeResponder = vi.fn();
  return {
    dependencies: { createDeadline, createResponder, disposeResponder, resolveApiKey, ...overrides } as unknown as ProjectTargetCriteriaGeminiCanaryDependencies,
    spies: { clear, createDeadline, createResponder, disposeResponder, resolveApiKey },
  };
}

function responseAfterDispatch(response: unknown, requests?: unknown[]) {
  return vi.fn((options: { fetcher: typeof fetch }) => async (request: unknown) => {
    requests?.push(request);
    await options.fetcher('https://provider.invalid', {});
    return response;
  });
}

async function withStubbedFetch<T>(run: (calls: ReturnType<typeof vi.fn>) => Promise<T>): Promise<T> {
  const calls = vi.fn(async () => new Response('{}'));
  vi.stubGlobal('fetch', calls);
  try { return await run(calls); } finally { vi.unstubAllGlobals(); }
}

describe('Project Mission criteria Gemini canary', () => {
  it('keeps the runner import-inert; only the dedicated CLI wrapper invokes main', async () => {
    vi.resetModules();
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      await withStubbedFetch(async (calls) => {
        await import('./project-target-criteria-gemini-canary');
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(log).not.toHaveBeenCalled();
        expect(calls).not.toHaveBeenCalled();
      });
    } finally { log.mockRestore(); }
  });

  it('rejects missing, unknown, duplicate, and positional flags before credential lookup', async () => {
    for (const args of [[], LIVE_ARGS.slice(0, -1), [...LIVE_ARGS, 'extra'], [...LIVE_ARGS.slice(0, 3), '--scenario=other'], [...LIVE_ARGS, '--live'], ['--live', '--allow-remote-content', '--max-provider-requests=1', '--scenario=metadata-landscape']]) {
      const { dependencies: injected, spies } = dependencies();
      const output: string[] = [];
      expect(await main(args, { GEMINI_API_KEY: 'never-printed' }, (line) => output.push(line), injected)).toBe(2);
      expect(output).toEqual([canaryOutput('invalid-cli-arguments', 0, [])]);
      expect(output.join()).not.toContain('never-printed');
      expect(spies.resolveApiKey).not.toHaveBeenCalled();
      expect(spies.createResponder).not.toHaveBeenCalled();
    }
  });

  it('sends exactly the fixed detached text and reports one real attempted dispatch on success', async () => {
    await withStubbedFetch(async (fetchCalls) => {
      const requests: unknown[] = [];
      const { dependencies: injected, spies } = dependencies({ createResponder: responseAfterDispatch(providerSubmit(GOOD_DTO), requests) });
      const output: string[] = [];
      expect(await main(LIVE_ARGS, {}, (line) => output.push(line), injected)).toBe(0);
      expect(requests).toEqual([createProjectTargetCriteriaGeminiCanaryRequest(expect.any(String))]);
      const request = requests[0] as ReturnType<typeof createProjectTargetCriteriaGeminiCanaryRequest>;
      expect(request).toMatchObject({ input: [{ content: [{ text: FIXED_TEXT, type: 'input_text' }], role: 'user' }], max_output_tokens: 1024, model: 'gemini-4-carbon', parallel_tool_calls: false, store: false, tool_choice: 'required' });
      expect(request.instructions).toBe(projectTargetCriteriaPlanningInstruction('initial'));
      expect(fetchCalls).toHaveBeenCalledTimes(1);
      expect(output).toEqual([canaryOutput('accepted-metadata-landscape', 1, ['criteria-expected'])]);
      expectClosedSummary(output[0]);
      expect(spies.disposeResponder).toHaveBeenCalledTimes(1);
      expect(spies.clear).toHaveBeenCalledTimes(1);
    });
  });

  it('uses the production Gemini transport with one closed Google request and no metadata attachment', async () => {
    const clear = vi.fn();
    const createDeadline = vi.fn(() => ({ clear, race: <T>(attempt: Promise<T>) => attempt, signal: new AbortController().signal }));
    const disposeResponder = vi.fn((responder: Parameters<typeof disposeGeminiNodeResponder>[0]) => disposeGeminiNodeResponder(responder));
    const fetcher = vi.fn(async () => new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ functionCall: { args: GOOD_DTO, name: 'gimpshop_submit_project_target_criteria' } }] }, finishReason: 'STOP' }],
    })));
    vi.stubGlobal('fetch', fetcher);
    try {
      const injected = {
        createDeadline,
        createResponder: geminiNodeResponder,
        disposeResponder,
        // Test-only resolver; its value is never written to output or assertions.
        resolveApiKey: () => 'test-only',
      } as unknown as ProjectTargetCriteriaGeminiCanaryDependencies;
      const output: string[] = [];
      expect(await main(LIVE_ARGS, {}, (line) => output.push(line), injected)).toBe(0);
      expect(fetcher).toHaveBeenCalledTimes(1);
      const calls = fetcher.mock.calls as unknown as Array<[unknown, RequestInit]>;
      expect(String(calls[0][0])).toBe('https://generativelanguage.googleapis.com/v1/models/gemini-4-carbon:generateContent');
      const body = JSON.parse(calls[0][1].body as string) as {
        contents: Array<{ parts: Array<{ text?: string }> }>;
        generationConfig: Record<string, unknown>;
        store: boolean;
        systemInstruction: { parts: Array<{ text: string }> };
        toolConfig: { functionCallingConfig: { allowedFunctionNames: string[]; mode: string } };
      };
      expect(body.contents).toEqual([{ parts: [{ text: FIXED_TEXT }], role: 'user' }]);
      expect(JSON.stringify(body.contents)).not.toMatch(/(?:inlineData|fileData|image|project|document|path|title|identifier)/i);
      expect(body.systemInstruction.parts).toEqual([{ text: projectTargetCriteriaPlanningInstruction('initial') }]);
      expect(body.generationConfig).toEqual({ maxOutputTokens: 1024, thinkingConfig: { thinkingLevel: 'low' } });
      expect(body.store).toBe(false);
      expect(body.toolConfig.functionCallingConfig).toEqual({ allowedFunctionNames: ['gimpshop_submit_project_target_criteria'], mode: 'ANY' });
      expect(output).toEqual([canaryOutput('accepted-metadata-landscape', 1, ['criteria-expected'])]);
      expectClosedSummary(output[0]);
      expect(disposeResponder).toHaveBeenCalledTimes(1);
      expect(clear).toHaveBeenCalledTimes(1);
    } finally { vi.unstubAllGlobals(); }
  });

  it('permits one correction only after an exact envelope whose local compilation is null', async () => {
    await withStubbedFetch(async (fetchCalls) => {
      const requests: unknown[] = [];
      const invalidDto = { outcome: 'criteria', criteria: { match: 'all', order: 'project-order', predicates: [{ field: 'title', operator: 'eq', value: 'smuggled' }], take: null } };
      const createResponder = vi.fn((options: { fetcher: typeof fetch }) => async (request: unknown) => {
        requests.push(request);
        await options.fetcher('https://provider.invalid', {});
        return requests.length === 1 ? providerSubmit(invalidDto) : providerSubmit(GOOD_DTO);
      });
      const { dependencies: injected, spies } = dependencies({ createResponder });
      const output: string[] = [];
      expect(await main(LIVE_ARGS, {}, (line) => output.push(line), injected)).toBe(0);
      expect(requests).toHaveLength(2);
      expect((requests[0] as { instructions: string }).instructions).toBe(projectTargetCriteriaPlanningInstruction('initial'));
      expect((requests[1] as { instructions: string }).instructions).toBe(projectTargetCriteriaPlanningInstruction('correction'));
      expect(fetchCalls).toHaveBeenCalledTimes(2);
      expect(output).toEqual([canaryOutput('accepted-metadata-landscape', 2, ['invalid-dto', 'criteria-expected'])]);
      expect(spies.disposeResponder).toHaveBeenCalledTimes(1);
    });
  });

  it('does not repair valid non-matching criteria, visual-review, or unsupported outcomes', async () => {
    const alternatives: readonly (readonly [unknown, string])[] = [
      [{ outcome: 'criteria', criteria: { match: 'all', order: 'project-order', predicates: [], take: null } }, 'criteria-valid-unexpected'],
      [{ outcome: 'requires-visual-review', reason: 'Review visual content before selecting targets.' }, 'requires-visual-review'],
      [{ outcome: 'unsupported-criteria', reason: 'This criterion is not supported.' }, 'unsupported-criteria'],
    ];
    for (const [dto, classification] of alternatives) await withStubbedFetch(async (fetchCalls) => {
      const createResponder = responseAfterDispatch(providerSubmit(dto));
      const { dependencies: injected, spies } = dependencies({ createResponder });
      const output: string[] = [];
      expect(await main(LIVE_ARGS, {}, (line) => output.push(line), injected)).toBe(1);
      expect(createResponder).toHaveBeenCalledTimes(1);
      expect(fetchCalls).toHaveBeenCalledTimes(1);
      expect(output).toEqual([canaryOutput('invalid-provider-result', 1, [classification])]);
      expect(spies.disposeResponder).toHaveBeenCalledTimes(1);
    });
  });

  it('does not repair prose or malformed envelopes and reports their attempted dispatch', async () => {
    for (const response of [{ output: [], output_text: 'provider prose' }, { output: [{ arguments: '{}', name: 'unexpected', type: 'function_call' }], output_text: '' }]) await withStubbedFetch(async (fetchCalls) => {
      const createResponder = responseAfterDispatch(response);
      const { dependencies: injected, spies } = dependencies({ createResponder });
      const output: string[] = [];
      expect(await main(LIVE_ARGS, {}, (line) => output.push(line), injected)).toBe(1);
      expect(fetchCalls).toHaveBeenCalledTimes(1);
      expect(output).toEqual([canaryOutput('invalid-provider-result', 1, ['invalid-envelope'])]);
      expect(spies.disposeResponder).toHaveBeenCalledTimes(1);
    });
  });

  it('cannot report or make more than two provider dispatches', async () => {
    await withStubbedFetch(async (fetchCalls) => {
      const createResponder = vi.fn((options: { fetcher: typeof fetch }) => async () => {
        await options.fetcher('https://provider.invalid', {});
        await options.fetcher('https://provider.invalid', {});
        await options.fetcher('https://provider.invalid', {});
        return providerSubmit(GOOD_DTO);
      });
      const { dependencies: injected, spies } = dependencies({ createResponder });
      const output: string[] = [];
      expect(await main(LIVE_ARGS, {}, (line) => output.push(line), injected)).toBe(1);
      expect(fetchCalls).toHaveBeenCalledTimes(2);
      expect(output).toEqual([canaryOutput('provider-call-cap-exceeded', 2, [])]);
      expect(spies.disposeResponder).toHaveBeenCalledTimes(1);
    });
  });

  it('returns bounded timeout and provider-error output after one attempted dispatch and disposes', async () => {
    for (const mode of ['timeout', 'failure'] as const) await withStubbedFetch(async (fetchCalls) => {
      const createResponder = vi.fn((options: { fetcher: typeof fetch }) => async () => {
        await options.fetcher('https://provider.invalid', {});
        if (mode === 'timeout') return new Promise<never>(() => undefined);
        throw new Error('provider body must not escape');
      });
      const deadline = { clear: vi.fn(), race: <T>(attempt: Promise<T>) => mode === 'timeout' ? Promise.race([attempt, Promise.reject<T>(new ProviderDeadlineError())]) : attempt, signal: new AbortController().signal };
      const { dependencies: injected, spies } = dependencies({ createDeadline: vi.fn(() => deadline), createResponder });
      const output: string[] = [];
      expect(await main(LIVE_ARGS, {}, (line) => output.push(line), injected)).toBe(1);
      expect(fetchCalls).toHaveBeenCalledTimes(1);
      expect(output).toEqual([canaryOutput(mode === 'timeout' ? 'provider-timeout' : 'provider-error', 1, [])]);
      expect(output.join()).not.toContain('provider body');
      expect(spies.disposeResponder).toHaveBeenCalledTimes(1);
    });
  });

  it('keeps absent credentials provider-free', async () => {
    const { dependencies: injected, spies } = dependencies({ resolveApiKey: vi.fn(() => '') });
    const output: string[] = [];
    expect(await main(LIVE_ARGS, {}, (line) => output.push(line), injected)).toBe(1);
    expect(output).toEqual([canaryOutput('provider-unavailable', 0, [])]);
    expect(spies.createResponder).not.toHaveBeenCalled();
  });
});
