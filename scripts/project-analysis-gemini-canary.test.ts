import { describe, expect, it, vi } from 'vitest';
import {
  createOverviewRequest,
  createReviewedDetailsRequest,
  createSyntheticProjectVisualAnalysisBundle,
  main,
  type ProjectAnalysisGeminiCanaryDependencies,
} from './project-analysis-gemini-canary';

const LIVE_ARGS = [
  '--live',
  '--allow-remote-content',
  '--max-provider-requests=2',
  '--scenario=project-analysis-synthetic',
];
const GAP_DTO = {
  capabilityGaps: [
    { capability: 'Synthetic transport check requires no executable action.' },
  ],
  oneOffActions: [],
};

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

  it('uses exactly one synthetic sheet and stops truthfully on a valid overview-sufficient response', async () => {
    await stubFetch(async (fetcher) => {
      const { dependencies, calls, spies } = injected([
        providerResponse('gimpshop_submit_project_visual_analysis', {
          detailTokens: [],
          outcome: 'overview-sufficient',
        }),
      ]);
      const lines: string[] = [];
      expect(
        await main(LIVE_ARGS, {}, (line) => lines.push(line), dependencies),
      ).toBe(0);
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(calls).toHaveLength(1);
      const request = calls[0] as ReturnType<typeof createOverviewRequest>;
      expect(request.input[0]).toMatchObject({
        content: [{ type: 'input_image' }, { type: 'input_text' }],
      });
      expect((request.input[0] as { content: unknown[] }).content).toHaveLength(
        2,
      );
      expect(request.tools).toHaveLength(1);
      expect(spies.createResponder).toHaveBeenCalledTimes(1);
      expect(spies.disposeResponder).toHaveBeenCalledTimes(1);
      const result = summary(lines[0]!);
      expect(result).toMatchObject({
        classification: 'overview-sufficient',
        dispatches: 1,
        imageCount: 1,
        provider: 'gemini',
        scenario: 'project-analysis-synthetic',
        status: 'accepted',
      });
      const sheetUrl = (
        request.input[0] as { content: Array<{ image_url?: string }> }
      ).content[0]!.image_url!;
      expect(result.imageBytes).toBe(
        new TextEncoder().encode(sheetUrl).byteLength,
      );
      expect(lines[0]).not.toMatch(
        /provider-id|provider-call|synthetic-target|key-not-output/i,
      );
    });
  });

  it('disposes the overview responder before the fresh reviewed-details responder and sends only exact sheet plus detail', async () => {
    await stubFetch(async (fetcher) => {
      const { dependencies, calls, spies } = injected([
        providerResponse('gimpshop_submit_project_visual_analysis', {
          detailTokens: ['S1-A1'],
          outcome: 'request-details',
        }),
        providerResponse('gimpshop_submit_project_intent', GAP_DTO),
      ]);
      const order: string[] = [];
      const originalCreate = dependencies.createResponder;
      const originalDispose = dependencies.disposeResponder;
      (
        dependencies as unknown as {
          createResponder: typeof originalCreate;
          disposeResponder: typeof originalDispose;
        }
      ).createResponder = ((...args: Parameters<typeof originalCreate>) => {
        order.push('create');
        return originalCreate(...args);
      }) as typeof originalCreate;
      (
        dependencies as unknown as {
          createResponder: typeof originalCreate;
          disposeResponder: typeof originalDispose;
        }
      ).disposeResponder = ((...args: Parameters<typeof originalDispose>) => {
        order.push('dispose');
        return originalDispose(...args);
      }) as typeof originalDispose;
      const lines: string[] = [];
      expect(
        await main(LIVE_ARGS, {}, (line) => lines.push(line), dependencies),
      ).toBe(0);
      expect(order).toEqual(['create', 'dispose', 'create', 'dispose']);
      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(calls).toHaveLength(2);
      const reviewed = calls[1] as ReturnType<
        typeof createReviewedDetailsRequest
      >;
      expect(
        (reviewed.input[0] as { content: unknown[] }).content,
      ).toHaveLength(3);
      expect(reviewed.tools).toHaveLength(1);
      const result = summary(lines[0]!);
      expect(result).toMatchObject({
        classification: 'details-planned',
        dispatches: 2,
        imageCount: 2,
        status: 'accepted',
      });
      const sheetUrl = (
        reviewed.input[0] as { content: Array<{ image_url?: string }> }
      ).content[0]!.image_url!;
      expect(result.imageBytes).toBe(
        2 * new TextEncoder().encode(sheetUrl).byteLength,
      );
      expect(spies.createResponder).toHaveBeenCalledTimes(2);
      expect(spies.disposeResponder).toHaveBeenCalledTimes(2);
    });
  });

  it('constructs strict valid bundle/request byte material without project identity fields', () => {
    const bundle = createSyntheticProjectVisualAnalysisBundle(['S1-A1']);
    const reviewed = createReviewedDetailsRequest(bundle);
    expect(bundle.kind).toBe('project-visual-analysis-bundle');
    expect(JSON.stringify(reviewed)).not.toMatch(
      /synthetic-target|provider-id-never-output|provider-call-never-output|AIza/i,
    );
    expect(
      (reviewed.input[0] as { content: unknown[] }).content.filter(
        (entry) => (entry as { type: string }).type === 'input_image',
      ),
    ).toHaveLength(2);
  });

  it('rejects invalid or multi-call overview responses without exposing provider content and does not start a second call', async () => {
    for (const value of [
      { output: [], output_text: 'secret provider prose' },
      {
        output: [
          providerResponse('gimpshop_submit_project_visual_analysis', {
            detailTokens: [],
            outcome: 'overview-sufficient',
          }).output[0],
          providerResponse('gimpshop_submit_project_visual_analysis', {
            detailTokens: [],
            outcome: 'overview-sufficient',
          }).output[0],
        ],
        output_text: '',
      },
    ])
      await stubFetch(async (fetcher) => {
        const { dependencies, spies } = injected([value]);
        const lines: string[] = [];
        expect(
          await main(LIVE_ARGS, {}, (line) => lines.push(line), dependencies),
        ).toBe(1);
        expect(fetcher).toHaveBeenCalledTimes(1);
        expect(spies.createResponder).toHaveBeenCalledTimes(1);
        expect(summary(lines[0]!)).toMatchObject({
          classification: 'provider-error',
          dispatches: 1,
          status: 'failed',
        });
        expect(lines[0]).not.toContain('secret provider prose');
      });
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
