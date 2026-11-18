import { afterEach, describe, expect, it, vi } from 'vitest';

import { parseProjectIntentCompanionPlanRequest, requestProjectIntentCompanionPlan } from './projectIntentCompanion';
import type { ProviderOutcomeExemplarV1 } from '@/lib/automation/project/memory';

const image = (role: 'before' | 'desired-after' | 'reference' | 'target') => ({ dataUrl: 'data:image/png;base64,AAAA', gridApplied: true, height: 1, role, width: 1 });
const request = () => ({
  allowRemoteContent: true,
  goal: 'Make the product shots consistent',
  images: [image('target')],
  mode: 'describe-goal',
  project: { id: 'local-project', updatedAt: 3 },
  representativeTargetId: 'target-a',
  selectedProjectRefIds: ['target-a', 'target-b'],
  targets: [{ id: 'target-a', version: null }, { id: 'target-b', version: 4 }],
  version: 1,
});
const outcomeExample = (): ProviderOutcomeExemplarV1 => ({
  taskProfile: { taskPack: 'general-layer-polish', assetClass: 'graphic', effects: ['layer-properties'], complexity: 'simple' },
  actionProjection: { action: 'layer-properties', parameters: [{ key: 'opacity-bps', value: 7500 }] },
  acceptedProof: { mutationBand: '1', assertionBand: '1-2', reviewBand: '1', recoveryBand: '0' },
});

describe('Project Intent companion request', () => {
  afterEach(() => vi.useRealTimers());

  it.each([undefined, false])('does not dispatch when consent is %s', async (allowRemoteContent) => {
    const fetcher = vi.fn<typeof fetch>();
    await expect(requestProjectIntentCompanionPlan({ ...request(), allowRemoteContent } as never, {
      documentRef: { querySelector: () => ({ getAttribute: () => 'nonce' }) } as never,
      fetcher,
      locationRef: { origin: 'http://127.0.0.1:5173' },
    })).rejects.toThrow(/explicit allowRemoteContent consent/u);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('does not dispatch without a dev-server nonce even with consent', async () => {
    const fetcher = vi.fn<typeof fetch>();
    await expect(requestProjectIntentCompanionPlan(request() as never, {
      documentRef: { querySelector: () => null } as never,
      fetcher,
      locationRef: { origin: 'http://127.0.0.1:5173' },
    })).rejects.toThrow('Local AI companion is not enabled');
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('accepts ordered local target bindings while retaining the image consent boundary', () => {
    const result = parseProjectIntentCompanionPlanRequest(request());
    expect(result.errors).toEqual([]);
    expect(result.request?.targets).toEqual([{ id: 'target-a', version: null }, { id: 'target-b', version: 4 }]);
    expect(result.request).not.toHaveProperty('planningProfile');
    // The request object sent by the browser must be accepted by the same
    // parser at the loopback route, without treatment-only defaults leaking.
    expect(parseProjectIntentCompanionPlanRequest(JSON.parse(JSON.stringify(result.request))).request).toEqual(result.request);
  });

  it('inherits the planning-goal boundary before an intent request can dispatch', async () => {
    const goal = 'Use Bearer abcdefghijklmnopqrstuvwxyz.1234567890 for this campaign';
    const parsed = parseProjectIntentCompanionPlanRequest({ ...request(), goal });
    expect(parsed.request).toBeNull();
    expect(parsed.errors).toEqual(['Planning goals cannot include credentials or access tokens.']);
    expect(parsed.errors.join(' ')).not.toContain(goal);
    const fetcher = vi.fn();
    await expect(requestProjectIntentCompanionPlan({ ...request(), goal } as never, {
      documentRef: { querySelector: () => ({ getAttribute: () => 'nonce' }) } as never,
      fetcher: fetcher as never, locationRef: { origin: 'http://127.0.0.1:5173' },
    })).rejects.toThrow('Planning goals cannot include credentials or access tokens.');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('rejects accessor/prototype inputs before the loopback boundary without invoking getters', () => {
    const getter = Object.defineProperty({ ...request() }, 'goal', { enumerable: true, get: () => { throw new Error('must not run'); } });
    expect(parseProjectIntentCompanionPlanRequest(getter).errors).toEqual(['Project Intent planner request must be a plain data object.']);
    const inherited = Object.assign(Object.create(request()), { goal: undefined });
    expect(parseProjectIntentCompanionPlanRequest(inherited).request).toBeNull();
  });

  it('never reaches the loopback route for expanded inherited unsafe goal syntaxes', async () => {
    const fetcher = vi.fn();
    for (const goal of ['Bearer\u00A0abcdefghijklmnopqrstuvwxyz.1234567890', 'blob:https://example.test/opaque', 'data:,Hello%20World', 'data:text/plain;charset=utf-8,opaque', 'base64 = SGVsbG8=', 'base64 = SGVsbG8_', 'base64 = ABCDE FGHIJ KLMNO PQRST UVWXY Z0123 45678 9+/==', 'payload = ABCDE FGHIJ KLMNO PQRST UVWXY Z0123 45678 9+/==', 'A'.repeat(192) + ' ' + 'A'.repeat(192), 'payload: ABCDE FGHIJ KLMNO PQRST UVWXY Z0123 45678 9+/==', 'iVBO Rw0K GgoA AAAN SUhE UgAA AAE=']) {
      await expect(requestProjectIntentCompanionPlan({ ...request(), goal } as never, {
        documentRef: { querySelector: () => ({ getAttribute: () => 'nonce' }) } as never,
        fetcher: fetcher as never, locationRef: { origin: 'http://127.0.0.1:5173' },
      })).rejects.toThrow(/Planning goals cannot include/);
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('rejects missing representative membership, reordered ref parity, duplicate targets, and every non-single-target image shape', () => {
    const cases = [
      { ...request(), representativeTargetId: 'missing' },
      { ...request(), selectedProjectRefIds: ['target-b', 'target-a'] },
      { ...request(), targets: [{ id: 'target-a', version: null }, { id: 'target-a', version: 4 }] },
      { ...request(), images: [image('target'), image('before')] },
      { ...request(), images: [image('before'), image('target')] },
      { ...request(), images: [image('desired-after'), image('target')] },
      { ...request(), images: [image('reference'), image('target')] },
      { ...request(), mode: 'teach-by-example' },
    ];
    for (const candidate of cases) expect(parseProjectIntentCompanionPlanRequest(candidate).request).toBeNull();
  });

  it('rejects an adversarial local authority field before it can reach the provider', () => {
    expect(parseProjectIntentCompanionPlanRequest({ ...request(), provider: { apiKey: 'nope' } }).request).toBeNull();
  });

  it('allows only the closed optional planning profile and preserves it on the wire', () => {
    expect(parseProjectIntentCompanionPlanRequest({ ...request(), planningProfile: 'reasoning' }).request?.planningProfile).toBe('reasoning');
    expect(parseProjectIntentCompanionPlanRequest({ ...request(), planningProfile: 'gemini-secret-model' }).request).toBeNull();
    expect(parseProjectIntentCompanionPlanRequest({ ...request(), planningProfile: { model: 'gemini-secret-model' } }).request).toBeNull();
  });

  it('round-trips only the capped fixed-shape, provider-redacted outcome examples', () => {
    const examples = [outcomeExample(), outcomeExample(), outcomeExample()];
    const parsed = parseProjectIntentCompanionPlanRequest({ ...request(), outcomeExamples: examples });
    expect(parsed.errors).toEqual([]);
    expect(parsed.request?.outcomeExamples).toEqual(examples);
    const json = JSON.stringify(parsed.request?.outcomeExamples);
    for (const forbidden of ['goal', 'projectId', 'documentId', 'providerOutput', 'reasoning', 'coordinates', 'digest', 'authority', 'lineage']) expect(json).not.toContain(forbidden);
    expect(parseProjectIntentCompanionPlanRequest(JSON.parse(JSON.stringify(parsed.request))).request).toEqual(parsed.request);
  });

  it('serializes a redacted outcome example only when it was explicitly supplied', async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({ plan: {} }), { status: 422, headers: { 'content-type': 'application/json' } }));
    await expect(requestProjectIntentCompanionPlan({ ...request(), outcomeExamples: [outcomeExample()] } as never, {
      documentRef: { querySelector: () => ({ getAttribute: () => 'nonce' }) } as never,
      fetcher: fetcher as never, locationRef: { origin: 'http://127.0.0.1:5173' },
    })).rejects.toMatchObject({ code: 'invalid-plan' });
    const body = JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body));
    expect(body.outcomeExamples).toEqual([outcomeExample()]);
    expect(JSON.stringify(body.outcomeExamples)).not.toMatch(/goal|id|digest|reasoning|authority/i);
  });

  it('rejects oversized, hostile, sparse, and privacy-bearing outcome examples', () => {
    const examples = [outcomeExample(), outcomeExample(), outcomeExample(), outcomeExample()];
    expect(parseProjectIntentCompanionPlanRequest({ ...request(), outcomeExamples: examples }).request).toBeNull();
    expect(parseProjectIntentCompanionPlanRequest({ ...request(), outcomeExamples: [{ ...outcomeExample(), goal: 'private' }] }).request).toBeNull();
    expect(parseProjectIntentCompanionPlanRequest({ ...request(), outcomeExamples: [{ ...outcomeExample(), actionProjection: { ...outcomeExample().actionProjection, parameters: [{ key: 'opacity-bps', value: 7500, sourceDigest: 'nope' }] } }] }).request).toBeNull();
    const sparse: unknown[] = []; sparse[1] = outcomeExample();
    expect(parseProjectIntentCompanionPlanRequest({ ...request(), outcomeExamples: sparse }).request).toBeNull();
    const getter = Object.defineProperty(outcomeExample(), 'acceptedProof', { enumerable: true, get: () => { throw new Error('must not run'); } });
    expect(parseProjectIntentCompanionPlanRequest({ ...request(), outcomeExamples: [getter] }).request).toBeNull();
  });

  it('keeps all artifact identity bindings within the durable 128-character cap and permits up to 1000 targets', () => {
    const identifier = 'x'.repeat(128);
    const many = Array.from({ length: 1000 }, (_, index) => ({ id: `t-${index}`, version: null }));
    const accepted = request();
    accepted.project.id = identifier; accepted.representativeTargetId = 't-0'; accepted.targets = many;
    accepted.selectedProjectRefIds = many.map((target) => target.id);
    expect(parseProjectIntentCompanionPlanRequest(accepted).request).not.toBeNull();
    expect(parseProjectIntentCompanionPlanRequest({ ...accepted, project: { ...accepted.project, id: identifier + 'x' } }).request).toBeNull();
    expect(parseProjectIntentCompanionPlanRequest({ ...accepted, representativeTargetId: identifier + 'x' }).request).toBeNull();
    expect(parseProjectIntentCompanionPlanRequest({ ...accepted, targets: [...many, { id: 'too-many', version: null }], selectedProjectRefIds: [...accepted.selectedProjectRefIds, 'too-many'] }).request).toBeNull();
  });

  it('does not dispatch a browser request when its signal is already aborted', async () => {
    const controller = new AbortController(); controller.abort(new DOMException('stop', 'AbortError'));
    const fetcher = vi.fn();
    await expect(requestProjectIntentCompanionPlan(request() as never, {
      documentRef: { querySelector: () => ({ getAttribute: () => 'nonce' }) } as never,
      fetcher: fetcher as never, locationRef: { origin: 'http://127.0.0.1:5173' }, signal: controller.signal,
    })).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('preserves a closed server failure code instead of relabeling it as an invalid plan', async () => {
    const response = new Response(JSON.stringify({ code: 'provider-unavailable' }), { status: 502, headers: { 'content-type': 'application/json' } });
    await expect(requestProjectIntentCompanionPlan(request() as never, {
      documentRef: { querySelector: () => ({ getAttribute: () => 'nonce' }) } as never,
      fetcher: vi.fn(async () => response) as never, locationRef: { origin: 'http://127.0.0.1:5173' },
    })).rejects.toMatchObject({ code: 'provider-unavailable' });
  });

  it('accepts no-dispatch only for the exact JSON busy/rate proof', async () => {
    const companion = (body: unknown, contentType = 'application/json') => requestProjectIntentCompanionPlan(request() as never, {
      documentRef: { querySelector: () => ({ getAttribute: () => 'nonce' }) } as never,
      fetcher: vi.fn(async () => new Response(JSON.stringify(body), { status: 429, headers: { 'content-type': contentType } })) as never,
      locationRef: { origin: 'http://127.0.0.1:5173' },
    });
    await expect(companion({ code: 'rate-limited', providerDispatch: 'not-started', ready: true })).rejects.toMatchObject({ phase: 'pre-provider', transfer: 'provider-not-contacted' });
    await expect(companion({ code: 'rate-limited' })).rejects.toMatchObject({ phase: 'provider-or-transport', transfer: 'sent-or-may-have-been-sent' });
    await expect(companion({ type: 'error', code: 'busy', providerDispatch: 'not-started' }, 'application/x-ndjson')).rejects.toMatchObject({ phase: 'provider-or-transport', transfer: 'sent-or-may-have-been-sent' });
  });

  it('times out a non-cooperative injected fetch instead of waiting forever', async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn(() => new Promise<Response>(() => undefined));
    const pending = requestProjectIntentCompanionPlan(request() as never, {
      documentRef: { querySelector: () => ({ getAttribute: () => 'nonce' }) } as never,
      fetcher: fetcher as never, locationRef: { origin: 'http://127.0.0.1:5173' }, timeoutMs: 20,
    });
    const result = pending.then(
      () => { throw new Error('Expected timeout.'); },
      (error: unknown) => expect(error).toMatchObject({ code: 'timeout' }),
    );
    await vi.advanceTimersByTimeAsync(20);
    await result;
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('stops waiting for a non-cooperative fetch after an external post-dispatch abort', async () => {
    const controller = new AbortController();
    const fetcher = vi.fn(() => new Promise<Response>(() => undefined));
    const pending = requestProjectIntentCompanionPlan(request() as never, {
      documentRef: { querySelector: () => ({ getAttribute: () => 'nonce' }) } as never,
      fetcher: fetcher as never, locationRef: { origin: 'http://127.0.0.1:5173' }, signal: controller.signal,
    });
    await Promise.resolve();
    controller.abort(new DOMException('cancelled by user', 'AbortError'));
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
