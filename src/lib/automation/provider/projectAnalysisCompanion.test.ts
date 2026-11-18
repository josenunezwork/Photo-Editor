import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  LOCAL_PROJECT_ANALYSIS_COMPANION_PATH,
  requestProjectAnalysisCompanionPlan,
  parseProjectAnalysisCompanionPlanRequest,
} from './projectAnalysisCompanion';
import { LocalPlanningFailureError } from './localPlanningFailure';
import { createProjectIntentPlanV1 } from '@/lib/automation/project/projectIntentPlan';

const pixel = 'data:image/png;base64,iVBORw0KGgo=';
const base = {
  allowRemoteContent: true,
  goal: 'Make a coherent summer campaign.',
  phase: 'overview',
  project: { id: 'project-1', updatedAt: 4 },
  representativeTargetId: 'doc-1',
  selectedProjectRefIds: ['doc-1'],
  targets: [{ id: 'doc-1', version: 2 }],
  version: 1,
  bundle: {
    details: [],
    kind: 'project-visual-analysis-bundle',
    sheets: [{ imageDataUrl: pixel, tokens: ['S1-A1'] }],
    version: 1,
  },
};

const nonceDocument = {
  querySelector: () => ({ getAttribute: () => ' companion-nonce ' }),
} as unknown as Document;
const localOrigin = { origin: 'http://127.0.0.1:5173' };

function plan() {
  return createProjectIntentPlanV1({
    capabilityGaps: [
      {
        capability: 'A local segmentation operation is not available.',
        id: 'segmentation',
      },
    ],
    oneOffActions: [],
    project: { id: 'project-1', version: 4 },
    representativeTargetId: 'doc-1',
    targets: [{ id: 'doc-1', version: 2 }],
  });
}

function response(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    headers: { 'Content-Type': 'application/json' },
    status,
  });
}

describe('Project Analysis companion request', () => {
  afterEach(() => vi.useRealTimers());

  it('binds the overview to sheets only and does not accept the legacy image/mode wrapper', () => {
    expect(
      parseProjectAnalysisCompanionPlanRequest(base).request,
    ).toMatchObject({
      phase: 'overview',
      bundle: { details: [], sheets: [{ tokens: ['S1-A1'] }] },
    });
    expect(
      parseProjectAnalysisCompanionPlanRequest({
        ...base,
        images: [],
        mode: 'describe-goal',
      }).request,
    ).toBeNull();
  });

  it('requires exact reviewed details and fails closed for hostile phase/bundle combinations', () => {
    expect(
      parseProjectAnalysisCompanionPlanRequest({
        ...base,
        phase: 'reviewed-details',
      }).request,
    ).toBeNull();
    const reviewed = {
      ...base,
      phase: 'reviewed-details',
      bundle: {
        ...base.bundle,
        details: [{ imageDataUrl: pixel, token: 'S1-A1' }],
      },
    };
    expect(
      parseProjectAnalysisCompanionPlanRequest(reviewed).request,
    ).toMatchObject({
      phase: 'reviewed-details',
      bundle: { details: [{ token: 'S1-A1' }] },
    });
    expect(
      parseProjectAnalysisCompanionPlanRequest({
        ...base,
        bundle: {
          ...base.bundle,
          details: [{ imageDataUrl: pixel, token: 'S1-A1' }],
        },
      }).request,
    ).toBeNull();
    expect(
      parseProjectAnalysisCompanionPlanRequest({
        ...base,
        phase: 'overview',
        bundle: {
          ...base.bundle,
          sheets: [{ imageDataUrl: pixel, tokens: ['document-private-id'] }],
        },
      }).request,
    ).toBeNull();
  });

  it('accepts only exact in-roster detail-review envelopes from the loopback route', async () => {
    const documentRef = {
      querySelector: () => ({ getAttribute: () => 'nonce' }),
    } as unknown as Document;
    const locationRef = { origin: 'http://127.0.0.1:5173' };
    const request = base as unknown as Parameters<
      typeof requestProjectAnalysisCompanionPlan
    >[0];
    const fetcher = async (_input: RequestInfo | URL, init?: RequestInit) =>
      new Response(
        JSON.stringify(
          init?.body === undefined
            ? {}
            : { detailTokens: ['S1-A1'], type: 'detail-review-required' },
        ),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    await expect(
      requestProjectAnalysisCompanionPlan(request, {
        documentRef,
        fetcher: fetcher as typeof fetch,
        locationRef,
      }),
    ).resolves.toEqual({
      detailTokens: ['S1-A1'],
      kind: 'detail-review-required',
    });
    for (const response of [
      { detailTokens: [], type: 'detail-review-required' },
      { detailTokens: ['S1-A1', 'S1-A1'], type: 'detail-review-required' },
      { detailTokens: ['S1-B1'], type: 'detail-review-required' },
      { detailTokens: ['S1-A1'], extra: true, type: 'detail-review-required' },
      { detailTokens: ['S1-A1'], plan: {}, type: 'detail-review-required' },
      { plan: {}, type: 'plan', detailTokens: ['S1-A1'] },
    ]) {
      const badFetcher = async () =>
        new Response(JSON.stringify(response), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      await expect(
        requestProjectAnalysisCompanionPlan(request, {
          documentRef,
          fetcher: badFetcher as typeof fetch,
          locationRef,
        }),
      ).rejects.toMatchObject({
        code: 'invalid-plan',
      } satisfies Partial<LocalPlanningFailureError>);
    }
  });

  it('retains the strict project request boundary for plain data, identity parity, and consent', () => {
    const accepted = parseProjectAnalysisCompanionPlanRequest({
      ...base,
      planningProfile: 'reasoning',
    });
    expect(accepted.errors).toEqual([]);
    expect(accepted.request).toMatchObject({ planningProfile: 'reasoning' });
    expect(
      parseProjectAnalysisCompanionPlanRequest(
        JSON.parse(JSON.stringify(accepted.request)),
      ).request,
    ).toEqual(accepted.request);

    const sparse: unknown[] = [];
    sparse[1] = 'doc-1';
    const inherited = Object.assign(Object.create(base), { goal: undefined });
    const goalGetter = Object.defineProperty({ ...base }, 'goal', {
      enumerable: true,
      get: () => {
        throw new Error('must not read accessor');
      },
    });
    const symbol = Symbol('private');
    const withSymbol = { ...base, [symbol]: 'not serializable' };
    for (const candidate of [
      null,
      [],
      inherited,
      goalGetter,
      withSymbol,
      { ...base, allowRemoteContent: false },
      { ...base, phase: 'write-files' },
      { ...base, planningProfile: 'secret-model' },
      { ...base, project: { id: 'project-1', updatedAt: -1 } },
      { ...base, representativeTargetId: 'not-in-roster' },
      { ...base, selectedProjectRefIds: sparse },
      { ...base, selectedProjectRefIds: ['doc-1', 'doc-1'] },
      { ...base, targets: [{ id: 'doc-1', version: -1 }] },
      { ...base, targets: [{ id: 'doc-1', version: 2, unexpected: true }] },
      { ...base, unexpectedAuthority: { token: 'nope' } },
    ]) {
      expect(parseProjectAnalysisCompanionPlanRequest(candidate).request).toBeNull();
    }
  });

  it('posts only a verified request with the nonce and accepts an exact plan envelope', async () => {
    const fetcher = vi.fn(async () => response({ plan: plan(), type: 'plan' }));
    const request = base as unknown as Parameters<
      typeof requestProjectAnalysisCompanionPlan
    >[0];
    await expect(
      requestProjectAnalysisCompanionPlan(request, {
        documentRef: nonceDocument,
        fetcher: fetcher as typeof fetch,
        locationRef: localOrigin,
      }),
    ).resolves.toEqual({ kind: 'plan', plan: plan() });
    const [url, init] = fetcher.mock.calls[0] as unknown as [URL, RequestInit];
    expect(url.pathname).toBe(LOCAL_PROJECT_ANALYSIS_COMPANION_PATH);
    expect(init).toMatchObject({ credentials: 'same-origin', method: 'POST' });
    expect(new Headers(init.headers).get('x-gimpshop-local-ai-nonce')).toBe(
      'companion-nonce',
    );
    expect(JSON.parse(String(init.body))).toEqual(base);
  });

  it('requires affirmative consent separately for overview and reviewed-detail dispatch', async () => {
    const fetcher = vi.fn(async () => response({ plan: plan(), type: 'plan' }));
    const options = { documentRef: nonceDocument, fetcher, locationRef: localOrigin };
    const reviewed = {
      ...base,
      phase: 'reviewed-details',
      bundle: {
        ...base.bundle,
        details: [{ imageDataUrl: pixel, token: 'S1-A1' }],
      },
    };

    await expect(requestProjectAnalysisCompanionPlan(
      { ...base, allowRemoteContent: false } as never,
      options,
    )).rejects.toThrow(/explicit allowRemoteContent consent/u);
    expect(fetcher).not.toHaveBeenCalled();

    await expect(requestProjectAnalysisCompanionPlan(base as never, options))
      .resolves.toMatchObject({ kind: 'plan' });
    await expect(requestProjectAnalysisCompanionPlan(
      { ...reviewed, allowRemoteContent: false } as never,
      options,
    )).rejects.toThrow(/explicit allowRemoteContent consent/u);
    expect(fetcher).toHaveBeenCalledTimes(1);

    await expect(requestProjectAnalysisCompanionPlan(reviewed as never, options))
      .resolves.toMatchObject({ kind: 'plan' });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('fails closed before dispatch for invalid requests and a missing nonce', async () => {
    const fetcher = vi.fn();
    await expect(
      requestProjectAnalysisCompanionPlan(
        { ...base, goal: 'Bearer abcdefghijklmnopqrstuvwxyz.1234567890' } as never,
        { documentRef: nonceDocument, fetcher: fetcher as never, locationRef: localOrigin },
      ),
    ).rejects.toThrow('Planning goals cannot include credentials or access tokens.');
    await expect(
      requestProjectAnalysisCompanionPlan(base as never, {
        documentRef: { querySelector: () => null } as never,
        fetcher: fetcher as never,
        locationRef: localOrigin,
      }),
    ).rejects.toThrow('Local AI companion is not enabled');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('rejects malformed, non-success, and non-plain local response shapes', async () => {
    const request = base as never;
    const options = { documentRef: nonceDocument, locationRef: localOrigin };
    const invalid = async (value: unknown, status = 200) =>
      requestProjectAnalysisCompanionPlan(request, {
        ...options,
        fetcher: (async () => response(value, status)) as never,
      });
    for (const value of [
      null,
      [],
      { type: 'plan' },
      { plan: plan(), type: 'plan', extra: true },
      { plan: { ...plan(), planFingerprint: 'forged' }, type: 'plan' },
      { detailTokens: ['S1-A1'], type: 'plan' },
      { detailTokens: ['S1-A1'], type: 'detail-review-required', extra: true },
      { detailTokens: ['S1-A1', 'S1-A1'], type: 'detail-review-required' },
      { detailTokens: ['not-on-sheet'], type: 'detail-review-required' },
      { detailTokens: Array(7).fill('S1-A1'), type: 'detail-review-required' },
    ]) {
      await expect(invalid(value)).rejects.toMatchObject({ code: 'invalid-plan' });
    }
    await expect(invalid({ code: 'provider-unavailable' }, 503)).rejects.toMatchObject({
      code: 'provider-unavailable',
    } satisfies Partial<LocalPlanningFailureError>);
    await expect(
      requestProjectAnalysisCompanionPlan(request, {
        ...options,
        fetcher: (async () =>
          ({
            json: async () => Object.create(null, {
              detailTokens: { enumerable: true, value: ['S1-A1'] },
              type: { enumerable: true, value: 'detail-review-required' },
            }),
            ok: true,
          }) as Response) as never,
      }),
    ).resolves.toEqual({ detailTokens: ['S1-A1'], kind: 'detail-review-required' });
  });

  it('preserves explicit cancellation and classifies timeout and transport failures', async () => {
    const abortAwarePendingResponse = (_url: URL | string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => reject(init.signal?.reason ?? new DOMException('Aborted.', 'AbortError')),
          { once: true },
        );
      });
    const controller = new AbortController();
    const fetcher = vi.fn(abortAwarePendingResponse);
    const pending = requestProjectAnalysisCompanionPlan(base as never, {
      documentRef: nonceDocument,
      fetcher: fetcher as never,
      locationRef: localOrigin,
      signal: controller.signal,
    });
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    const cancelled = expect(pending).rejects.toBe('cancelled-after-dispatch');
    controller.abort('cancelled-after-dispatch');
    await cancelled;

    vi.useFakeTimers();
    try {
      const timeoutFetcher = vi.fn(abortAwarePendingResponse);
      const timedOut = requestProjectAnalysisCompanionPlan(base as never, {
        documentRef: nonceDocument,
        fetcher: timeoutFetcher as never,
        locationRef: localOrigin,
        timeoutMs: 1,
      });
      await vi.waitFor(() => expect(timeoutFetcher).toHaveBeenCalledTimes(1));
      const timeout = expect(timedOut).rejects.toMatchObject({ code: 'timeout' });
      await vi.advanceTimersByTimeAsync(1);
      await timeout;
    } finally {
      vi.useRealTimers();
    }

    await expect(
      requestProjectAnalysisCompanionPlan(base as never, {
        documentRef: nonceDocument,
        fetcher: (async () => {
          throw new Error('offline');
        }) as never,
        locationRef: localOrigin,
      }),
    ).rejects.toMatchObject({ code: 'provider-unavailable' });
  });
});
