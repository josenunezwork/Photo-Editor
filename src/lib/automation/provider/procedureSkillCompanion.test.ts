import { describe, expect, it, vi } from 'vitest';
import { createProcedureSkillCompanionRequestV1, createProcedureSkillProviderRequestV1, parseProcedureSkillCompanionProviderResponseV1, parseProcedureSkillCompanionRequestV1, parseProcedureSkillCompanionResponseV1, procedureSkillCompanionProviderInstructionV1, procedureSkillCompanionProviderToolV1, requestProcedureSkillCompanionAdviceV1, verifyProcedureSkillCompanionRequestV1 } from './procedureSkillCompanion';

const summary = { operationClasses: ['set-layer-properties'] as const, roleCount: 1, targetSetCount: 0, worstCase: { assertions: 0, executions: 1, inspections: 0, mutations: 1 }, parameters: [{ ref: 'p1', type: 'basis-points' as const, value: 6000 }] };
describe('Procedure skill companion', () => {
  it('uses a strict consented provider-safe wire and rejects hostile assignments', async () => {
    const request = await createProcedureSkillCompanionRequestV1('Polish', summary); if (!request) throw new Error('request');
    expect(await verifyProcedureSkillCompanionRequestV1(request)).toEqual(request);
    expect(parseProcedureSkillCompanionRequestV1({ ...request, skillId: 'secret' })).toBeNull();
    expect(parseProcedureSkillCompanionRequestV1({ ...request, allowRemoteContent: false })).toBeNull();
    expect(await createProcedureSkillCompanionRequestV1('api_key=AIzaabcdefghijklmnopqrstuvwxyz123456', summary)).toBeNull();
    expect(await verifyProcedureSkillCompanionRequestV1({ ...request, summary: { ...summary, roleCount: 2 } })).toBeNull();
    expect(parseProcedureSkillCompanionResponseV1({ applicability: 'applicable', assignments: [{ ref: 'p1', value: 7200 }] }, summary)).not.toBeNull();
    expect(parseProcedureSkillCompanionResponseV1({ applicability: 'applicable', assignments: [{ ref: 'p1', value: 10001 }] }, summary)).toBeNull();
    expect(parseProcedureSkillCompanionResponseV1({ applicability: 'not-applicable', assignments: [{ ref: 'p1', value: 6000 }] }, summary)).toBeNull();
  });

  it('builds one text-only, closed provider request without changing the advice schema', async () => {
    const request = await createProcedureSkillCompanionRequestV1('Polish', summary); if (!request) throw new Error('request');
    const provider = createProcedureSkillProviderRequestV1(request, 'gemini-test');
    expect(provider).toMatchObject({ instructions: procedureSkillCompanionProviderInstructionV1(), max_output_tokens: 512, model: 'gemini-test', parallel_tool_calls: false, store: false, tool_choice: 'required' });
    expect((provider as { tools: unknown }).tools).toEqual([procedureSkillCompanionProviderToolV1()]);
    expect(JSON.stringify(provider)).toContain('Reviewed goal:\\nPolish');
    expect(JSON.stringify((provider as { input: unknown }).input)).not.toMatch(/skillId|document|binding|authority/i);
  });

  it('accepts exactly one named provider call before validating scalar advice', () => {
    const provider = { id: null, output: [{ arguments: JSON.stringify({ applicability: 'applicable', assignments: [{ ref: 'p1', value: 7200 }] }), name: 'gimpshop_submit_procedure_skill_assignments', type: 'function_call' }], output_text: '' };
    expect(parseProcedureSkillCompanionProviderResponseV1(provider, summary)).toEqual({ applicability: 'applicable', assignments: [{ ref: 'p1', value: 7200 }] });
    expect(parseProcedureSkillCompanionProviderResponseV1({ ...provider, output_text: 'mixed prose' }, summary)).toBeNull();
    expect(parseProcedureSkillCompanionProviderResponseV1({ ...provider, extra: true }, summary)).toBeNull();
    expect(parseProcedureSkillCompanionProviderResponseV1({ ...provider, output: [{ ...provider.output[0], unexpected: true }] }, summary)).toBeNull();
    expect(parseProcedureSkillCompanionProviderResponseV1({ ...provider, output: [...provider.output, provider.output[0]] }, summary)).toBeNull();
    const accessor = { ...provider } as Record<string, unknown>;
    Object.defineProperty(accessor, 'output_text', { enumerable: true, get: () => '' });
    expect(parseProcedureSkillCompanionProviderResponseV1(accessor, summary)).toBeNull();
  });

  it('permits only validated opaque thought metadata alongside one function call', () => {
    const call = { arguments: JSON.stringify({ applicability: 'not-applicable', assignments: [] }), name: 'gimpshop_submit_procedure_skill_assignments', type: 'function_call' };
    const provider = { id: 'response-1', output: [{ signature: 'opaque-thought-signature', type: 'thought' }, call], output_text: '' };
    expect(parseProcedureSkillCompanionProviderResponseV1(provider, summary)).toEqual({ applicability: 'not-applicable', assignments: [] });
    expect(parseProcedureSkillCompanionProviderResponseV1({ ...provider, output: [{ type: 'thought' }, call] }, summary)).toBeNull();
  });

  it('posts a verified request with the local nonce and returns only validated advice', async () => {
    const request = await createProcedureSkillCompanionRequestV1('Polish', summary); if (!request) throw new Error('request');
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ applicability: 'applicable', assignments: [{ ref: 'p1', value: 7200 }] }), { status: 200 }));
    await expect(requestProcedureSkillCompanionAdviceV1(request, {
      documentRef: { querySelector: () => ({ getAttribute: () => ' companion-nonce ' }) } as never,
      fetcher: fetcher as never,
      locationRef: { origin: 'http://127.0.0.1:5173' },
    })).resolves.toEqual({ applicability: 'applicable', assignments: [{ ref: 'p1', value: 7200 }] });
    const [url, init] = fetcher.mock.calls[0] as unknown as [URL, RequestInit];
    expect(url.pathname).toBe('/__gimpshop/local-ai/procedure-skill-assignments');
    expect(init).toMatchObject({ credentials: 'same-origin', method: 'POST' });
    expect(new Headers(init.headers).get('x-gimpshop-local-ai-nonce')).toBe('companion-nonce');
    expect(JSON.parse(init.body as string)).toEqual(request);
  });

  it('fails closed before dispatch for invalid requests, missing nonce, and already-aborted signals', async () => {
    const request = await createProcedureSkillCompanionRequestV1('Polish', summary); if (!request) throw new Error('request');
    const fetcher = vi.fn();
    await expect(requestProcedureSkillCompanionAdviceV1({ ...request, summaryDigest: '0'.repeat(64) }, { fetcher: fetcher as never })).rejects.toThrow('Invalid Procedure skill companion request.');
    await expect(requestProcedureSkillCompanionAdviceV1(request, { documentRef: { querySelector: () => null } as never, fetcher: fetcher as never })).rejects.toThrow('Local AI companion is not enabled');
    const controller = new AbortController(); controller.abort('cancelled-before-dispatch');
    await expect(requestProcedureSkillCompanionAdviceV1(request, { documentRef: { querySelector: () => ({ getAttribute: () => 'nonce' }) } as never, fetcher: fetcher as never, signal: controller.signal })).rejects.toBe('cancelled-before-dispatch');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('rejects malformed, non-success, cancelled, and timed-out local companion responses', async () => {
    const request = await createProcedureSkillCompanionRequestV1('Polish', summary); if (!request) throw new Error('request');
    const options = { documentRef: { querySelector: () => ({ getAttribute: () => 'nonce' }) } as never, locationRef: { origin: 'http://127.0.0.1:5173' } };
    await expect(requestProcedureSkillCompanionAdviceV1(request, { ...options, fetcher: (async () => new Response('{', { status: 200 })) as never })).rejects.toThrow('Invalid Procedure skill companion response.');
    await expect(requestProcedureSkillCompanionAdviceV1(request, { ...options, fetcher: (async () => new Response(JSON.stringify({ applicability: 'applicable', assignments: [] }), { status: 503 })) as never })).rejects.toThrow('Invalid Procedure skill companion response.');

    const abortAwarePendingResponse = (_url: URL | string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason ?? new DOMException('Aborted.', 'AbortError')), { once: true });
    });
    const external = new AbortController();
    const externalFetcher = vi.fn(abortAwarePendingResponse);
    const pending = requestProcedureSkillCompanionAdviceV1(request, { ...options, fetcher: externalFetcher as never, signal: external.signal });
    await vi.waitFor(() => expect(externalFetcher).toHaveBeenCalledTimes(1));
    const cancelled = expect(pending).rejects.toBe('cancelled-after-dispatch');
    external.abort('cancelled-after-dispatch');
    await cancelled;

    vi.useFakeTimers();
    try {
      const timeoutFetcher = vi.fn(abortAwarePendingResponse);
      const timedOut = requestProcedureSkillCompanionAdviceV1(request, { ...options, fetcher: timeoutFetcher as never, timeoutMs: 1 });
      await vi.waitFor(() => expect(timeoutFetcher).toHaveBeenCalledTimes(1));
      const timeout = expect(timedOut).rejects.toMatchObject({ name: 'TimeoutError' });
      await vi.advanceTimersByTimeAsync(1);
      await timeout;
    } finally { vi.useRealTimers(); }
  });
});
