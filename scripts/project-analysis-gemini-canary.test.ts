import { describe, expect, it, vi } from 'vitest';
import {
  main,
  type ProjectAnalysisGeminiCanaryDependencies,
} from './project-analysis-gemini-canary';

const LIVE_ARGS = [
  '--live',
  '--allow-remote-content',
  '--max-provider-requests=2',
  '--scenario=project-analysis-synthetic',
];

function providerResponse(name: string, argumentsValue: unknown) {
  return {
    id: 'provider-id-never-output',
    output: [
      {
        arguments: JSON.stringify(argumentsValue),
        call_id: 'provider-call-never-output',
        gemini_replay_token: 'opaque-replay-never-output',
        name,
        type: 'function_call',
      },
    ],
    output_text: '',
  };
}

function injected(sequence: readonly unknown[]) {
  const disposeResponder = vi.fn();
  const calls: unknown[] = [];
  const createResponder = vi.fn(
    (options: { fetcher: typeof fetch }) => async (request: unknown) => {
      calls.push(request);
      await options.fetcher('https://provider.invalid', {});
      const next = sequence[calls.length - 1];
      if (next instanceof Error) throw next;
      return next;
    },
  );
  const clear = vi.fn();
  return {
    calls,
    dependencies: {
      createDeadline: vi.fn(() => ({
        clear,
        race: <T>(attempt: Promise<T>) => attempt,
        signal: new AbortController().signal,
      })),
      createResponder,
      disposeResponder,
      resolveApiKey: vi.fn(() => 'key-not-output'),
    } as unknown as ProjectAnalysisGeminiCanaryDependencies,
    spies: { clear, createResponder, disposeResponder },
  };
}

function summary(line: string) {
  return JSON.parse(line) as {
    classification: string;
    dispatches: number;
    imageBytes: number;
    imageCount: number;
    model: string;
    provider: string;
    scenario: string;
    status: string;
  };
}

async function stubFetch<T>(
  run: (fetcher: ReturnType<typeof vi.fn>) => Promise<T>,
) {
  const fetcher = vi.fn(async () => new Response('{}'));
  vi.stubGlobal('fetch', fetcher);
  try {
    return await run(fetcher);
  } finally {
    vi.unstubAllGlobals();
  }
}

describe('Project Analysis Gemini canary', () => {
  it('is import-inert and accepts only the exact billed-live flags before key lookup', async () => {
    for (const args of [
      [],
      LIVE_ARGS.slice(0, -1),
      [...LIVE_ARGS, '--live'],
      [
        '--live',
        '--allow-remote-content',
        '--max-provider-requests=1',
        '--scenario=project-analysis-synthetic',
      ],
    ]) {
      const { dependencies, spies } = injected([]);
      const lines: string[] = [];
      expect(
        await main(
          args,
          { GEMINI_API_KEY: 'never-print-this' },
          (line) => lines.push(line),
          dependencies,
        ),
      ).toBe(2);
      expect(spies.createResponder).not.toHaveBeenCalled();
      expect(
        dependencies.resolveApiKey as ReturnType<typeof vi.fn>,
      ).not.toHaveBeenCalled();
      expect(lines.join()).not.toContain('never-print-this');
      expect(summary(lines[0]!).dispatches).toBe(0);
    }
  });

  it('enforces the global two-dispatch cap even if a responder attempts extra transport calls', async () => {
    await stubFetch(async (fetcher) => {
      const { dependencies, spies } = injected([]);
      const createResponder = vi.fn(
        (options: { fetcher: typeof fetch }) => async () => {
          await options.fetcher('https://provider.invalid', {});
          await options.fetcher('https://provider.invalid', {});
          await options.fetcher('https://provider.invalid', {});
          return providerResponse('gimpshop_submit_project_visual_analysis', {
            detailTokens: [],
            outcome: 'overview-sufficient',
          });
        },
      );
      (
        dependencies as unknown as { createResponder: typeof createResponder }
      ).createResponder = createResponder;
      const lines: string[] = [];
      expect(
        await main(LIVE_ARGS, {}, (line) => lines.push(line), dependencies),
      ).toBe(1);
      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(summary(lines[0]!)).toMatchObject({
        classification: 'provider-call-cap-exceeded',
        dispatches: 2,
        status: 'failed',
      });
      expect(spies.disposeResponder).toHaveBeenCalledTimes(1);
    });
  });
});
