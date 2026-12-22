import { describe, expect, it, vi } from 'vitest';
import {
  main,
  type ProjectTargetCriteriaGeminiCanaryDependencies,
} from './project-target-criteria-gemini-canary';

const LIVE_ARGS = ['--live', '--allow-remote-content', '--max-provider-requests=2', '--scenario=metadata-landscape'];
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

async function withStubbedFetch<T>(run: (calls: ReturnType<typeof vi.fn>) => Promise<T>): Promise<T> {
  const calls = vi.fn(async () => new Response('{}'));
  vi.stubGlobal('fetch', calls);
  try { return await run(calls); } finally { vi.unstubAllGlobals(); }
}

describe('Project Mission criteria Gemini canary', () => {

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
});
