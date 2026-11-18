import { describe, expect, it, vi } from 'vitest';
import {
  LOCAL_PROJECT_TARGET_CRITERIA_COMPANION_PATH,
  parseProjectTargetCriteriaCompanionRequest,
  requestProjectTargetCriteriaCompanion,
} from './projectTargetCriteriaCompanion';
import { compileProjectTargetCriteriaPlanningDto } from '@/lib/automation/project/projectTargetCriteriaPlanningContract';

describe('Project target criteria companion', () => {
  it('accepts only affirmative consent and one detached criteria sentence', () => {
    expect(parseProjectTargetCriteriaCompanionRequest({ allowRemoteContent: true, criteriaText: 'Only five-star snapshots' }).request).toEqual({ allowRemoteContent: true, criteriaText: 'Only five-star snapshots' });
    for (const value of [
      { allowRemoteContent: false, criteriaText: 'Only picks' },
      { allowRemoteContent: true, criteriaText: 'Only picks', project: 'private' },
      { allowRemoteContent: true, criteriaText: 'Only picks', images: [] },
    ]) expect(parseProjectTargetCriteriaCompanionRequest(value).request).toBeNull();
  });

  it('posts only the closed sentence and returns a locally compiled result', async () => {
    const providerDto = { outcome: 'criteria' as const, criteria: { match: 'all', order: 'rating-desc', predicates: [{ field: 'rating' as const, operator: 'eq' as const, value: 5 }], take: null } };
    const compiledRouteResult = compileProjectTargetCriteriaPlanningDto({ criteriaText: 'Only five-star snapshots' }, providerDto).result;
    expect(compiledRouteResult).toMatchObject({ kind: 'criteria' });
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe(`http://127.0.0.1:5173${LOCAL_PROJECT_TARGET_CRITERIA_COMPANION_PATH}`);
      expect(new Headers(init?.headers).get('x-gimpshop-local-ai-nonce')).toBe('nonce');
      expect(init?.body).toBe(JSON.stringify({ allowRemoteContent: true, criteriaText: 'Only five-star snapshots' }));
      // Use the exact compiled shape the route emits, not its provider DTO.
      return new Response(JSON.stringify({ result: compiledRouteResult }), { status: 200 });
    });
    await expect(requestProjectTargetCriteriaCompanion({ allowRemoteContent: true, criteriaText: 'Only five-star snapshots' }, {
      documentRef: { querySelector: () => ({ getAttribute: () => 'nonce' }) } as never,
      fetcher, locationRef: { origin: 'http://127.0.0.1:5173' },
    })).resolves.toMatchObject({ kind: 'criteria' });
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('blocks a request without affirmative consent before fetching the companion', async () => {
    const fetcher = vi.fn<typeof fetch>();
    await expect(requestProjectTargetCriteriaCompanion(
      { allowRemoteContent: false, criteriaText: 'Only picks' } as never,
      {
        documentRef: { querySelector: () => ({ getAttribute: () => 'nonce' }) } as never,
        fetcher,
        locationRef: { origin: 'http://127.0.0.1:5173' },
      },
    )).rejects.toThrow('Remote planning consent is required.');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('blocks the consented request without a dev-server nonce', async () => {
    const fetcher = vi.fn<typeof fetch>();
    await expect(requestProjectTargetCriteriaCompanion(
      { allowRemoteContent: true, criteriaText: 'Only picks' },
      {
        documentRef: { querySelector: () => null } as never,
        fetcher,
        locationRef: { origin: 'http://127.0.0.1:5173' },
      },
    )).rejects.toThrow('Local AI companion is not enabled');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('aborts one in-flight interpretation without waiting for the companion to respond', async () => {
    const controller = new AbortController();
    const fetcher = vi.fn<typeof fetch>(() => new Promise(() => undefined));
    const pending = requestProjectTargetCriteriaCompanion(
      { allowRemoteContent: true, criteriaText: 'Only picks' },
      {
        documentRef: { querySelector: () => ({ getAttribute: () => 'nonce' }) } as never,
        fetcher,
        locationRef: { origin: 'http://127.0.0.1:5173' },
        signal: controller.signal,
      },
    );
    const cancelled = new DOMException('Rule interpretation cancelled.', 'AbortError');
    expect(fetcher).toHaveBeenCalledOnce();
    const outcome = expect(pending).rejects.toBe(cancelled);
    controller.abort(cancelled);
    await outcome;
    expect(fetcher.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    expect(fetcher).toHaveBeenCalledOnce();
  });
});
