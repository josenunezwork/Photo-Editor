import { describe, expect, it, vi } from 'vitest';
import {
  createLocalRegionSuggestionProviderRequest,
  parseRegionSuggestionCompanionRequest,
  parseRegionSuggestionCompanionProviderResponseV1,
  regionSuggestionCompanionProviderInstructionV1,
  regionSuggestionCompanionProviderToolV1,
  regionSuggestionCompanionEvidence,
  requestRegionSuggestions,
  type RegionSuggestionCompanionRequestV1,
} from './regionSuggestionCompanion';
import { createRegionSuggestionArtifactV1 } from '../spatial/regionSuggestion';

const HASH = 'a'.repeat(64);
function png(width = 2, height = 1): string {
  const bytes = new Uint8Array(24); bytes.set([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(bytes.buffer).setUint32(16, width); new DataView(bytes.buffer).setUint32(20, height);
  return 'data:image/png;base64,' + btoa(String.fromCharCode(...bytes));
}
function request(): RegionSuggestionCompanionRequestV1 {
  return {
    allowRemoteContent: true,
    binding: { requestId: 'request-1', projectId: 'project-1', projectUpdatedAt: '2026-07-28T00:00:00.000Z', documentRefId: 'doc-1', source: { kind: 'handle', sha256: HASH }, sourceDimensions: { width: 100, height: 80, orientation: 'decoded-upright-v1' } },
    preview: { dataUrl: png(), width: 2, height: 1 }, query: 'Remove the logo', requestId: 'request-1', version: 1,
  };
}

async function matchingArtifact(value = request()) {
  const parsed = await parseRegionSuggestionCompanionRequest(value);
  if (!parsed) throw new Error('Expected the region request fixture to parse.');
  const evidence = await regionSuggestionCompanionEvidence(parsed);
  return createRegionSuggestionArtifactV1({
    ...parsed.binding,
    preview: evidence.preview,
    queryDigest: evidence.queryDigest,
    model: 'gemini-3.5-flash-lite',
    providerFunctionCall: {
      id: 'provider-call', responseId: 'provider-response', transport: 'gemini-interactions-v1', idOrigin: 'provider',
    },
    providerOutcome: { outcome: 'no-match' },
    createdAt: '2026-07-28T00:01:00.000Z',
  });
}

describe('regionSuggestionCompanion', () => {
  it('builds a Node-callable provider request from only the disclosed preview and query', () => {
    const provider = createLocalRegionSuggestionProviderRequest({ model: 'gemini-test', previewDataUrl: png(), query: 'Find the logo' });
    expect(provider).toMatchObject({ instructions: regionSuggestionCompanionProviderInstructionV1(), max_output_tokens: 512, model: 'gemini-test', tool_choice: 'required' });
    expect((provider as { tools: unknown }).tools).toEqual([regionSuggestionCompanionProviderToolV1()]);
    expect(JSON.stringify(provider)).not.toMatch(/project-local|document-local|request-local|sha256|binding/i);
  });

  it('extracts only one terminal region function call from a provider envelope', () => {
    const response = { id: 'provider-response-1', output: [{ arguments: JSON.stringify({ outcome: 'no-match' }), id: 'provider-call-1', name: 'submit_region_suggestions', type: 'function_call' }], output_text: '' };
    expect(parseRegionSuggestionCompanionProviderResponseV1(response)).toEqual({ callId: 'provider-call-1', outcome: { outcome: 'no-match' }, responseId: 'provider-response-1' });
    expect(parseRegionSuggestionCompanionProviderResponseV1({ ...response, output_text: 'prose' })).toBeNull();
  });

  it('accepts provider thought summaries but rejects non-terminal, synthetic, and accessor envelopes', () => {
    const call = { arguments: JSON.stringify({ outcome: 'ambiguous' }), id: 'provider-call-1', name: 'submit_region_suggestions', type: 'function_call' };
    const thought = { signature: 'opaque-thought', summary: [
      { type: 'text', text: 'untrusted reasoning' },
      { type: 'image', data: 'opaque', mime_type: 'image/png', resolution: 'low' },
      { type: 'image', uri: 'provider://opaque', resolution: 'high' },
    ], type: 'thought' };
    expect(parseRegionSuggestionCompanionProviderResponseV1({ id: null, output: [thought, call], output_text: '' })).toEqual({ callId: 'provider-call-1', outcome: { outcome: 'ambiguous' }, responseId: null });
    for (const output of [
      [],
      [call, call],
      [{ ...call, id: ' provider-call-1' }],
      [{ ...call, name: 'other_tool' }],
      [{ ...call, type: 'message' }],
      [{ ...call, arguments: '{' }],
      [{ ...thought, signature: '' }, call],
      [{ ...thought, summary: [{ type: 'image', resolution: 'medium', uri: 'provider://opaque' }] }, call],
    ]) expect(parseRegionSuggestionCompanionProviderResponseV1({ id: 'response-1', output, output_text: '' })).toBeNull();
    const accessor = { id: 'response-1', output: [call], output_text: '' } as Record<string, unknown>;
    Object.defineProperty(accessor, 'id', { enumerable: true, get: () => 'response-1' });
    expect(parseRegionSuggestionCompanionProviderResponseV1(accessor)).toBeNull();
    expect(parseRegionSuggestionCompanionProviderResponseV1({ id: ' response-1', output: [call], output_text: '' })).toBeNull();
  });

  it('accepts every documented thought form and an already-decoded terminal outcome', () => {
    const call = { arguments: { outcome: 'no-match' }, id: 'provider-call-1', name: 'submit_region_suggestions', type: 'function_call' };
    for (const thought of [
      { signature: 'opaque-thought', type: 'thought' },
      { signature: 'opaque-thought', summary: [{ type: 'image', data: 'opaque', mime_type: 'image/png' }], type: 'thought' },
      { signature: 'opaque-thought', summary: [{ type: 'image', uri: 'provider://opaque' }], type: 'thought' },
    ]) {
      expect(parseRegionSuggestionCompanionProviderResponseV1({ id: 'response-1', output: [thought, call], output_text: '' })).toEqual({
        callId: 'provider-call-1', outcome: { outcome: 'no-match' }, responseId: 'response-1',
      });
    }
  });

  it('rejects strict-envelope prototype, symbol, sparse-array, and thought-content variants', () => {
    const call = { arguments: JSON.stringify({ outcome: 'no-match' }), id: 'provider-call-1', name: 'submit_region_suggestions', type: 'function_call' };
    const nullPrototype = Object.assign(Object.create(null), { id: 'response-1', output: [call], output_text: '' });
    expect(parseRegionSuggestionCompanionProviderResponseV1(nullPrototype)).toBeNull();
    const symbolized = { id: 'response-1', output: [call], output_text: '' } as Record<PropertyKey, unknown>;
    symbolized[Symbol('extra')] = true;
    expect(parseRegionSuggestionCompanionProviderResponseV1(symbolized)).toBeNull();
    const decorated = [call] as unknown[];
    Object.defineProperty(decorated, 'extra', { configurable: true, enumerable: false, value: true });
    expect(parseRegionSuggestionCompanionProviderResponseV1({ id: 'response-1', output: decorated, output_text: '' })).toBeNull();
    for (const thought of [
      { signature: 'opaque\u0000thought', type: 'thought' },
      { signature: 'opaque-thought', summary: [{ type: 'text', text: 3 }], type: 'thought' },
      { signature: 'opaque-thought', summary: [{ type: 'image', data: 'opaque' }], type: 'thought' },
      { signature: 'opaque-thought', summary: [{ type: 'other', uri: 'provider://opaque' }], type: 'thought' },
    ]) expect(parseRegionSuggestionCompanionProviderResponseV1({ id: 'response-1', output: [thought, call], output_text: '' })).toBeNull();
  });

  it('recomputes preview dimensions and rejects mismatches before a fetch can start', async () => {
    expect(await parseRegionSuggestionCompanionRequest({ ...request(), preview: { ...request().preview, width: 3 } })).toBeNull();
    const fetcher = vi.fn();
    await expect(requestRegionSuggestions({ ...request(), preview: { ...request().preview, height: 2 } }, { documentRef: { querySelector: () => null } as never, fetcher: fetcher as never, locationRef: { origin: 'http://127.0.0.1:5173' } })).rejects.toMatchObject({ code: 'invalid-plan' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('requires an exact nonce before an image-bearing fetch', async () => {
    const fetcher = vi.fn();
    await expect(requestRegionSuggestions(request(), { documentRef: { querySelector: () => null } as never, fetcher: fetcher as never, locationRef: { origin: 'http://127.0.0.1:5173' } })).rejects.toMatchObject({ code: 'provider-unavailable' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    ['invalid-plan', 422],
    ['malformed-ndjson', 502],
    ['provider-unavailable', 503],
    ['timeout', 504],
  ] as const)('keeps the typed %s HTTP failure after dispatch without exposing provider text', async (code, status) => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ code, detail: 'provider diagnostic must stay private' }), {
      status,
      headers: { 'content-type': 'application/json' },
    }));

    const failure = await requestRegionSuggestions(request(), {
      documentRef: { querySelector: () => ({ getAttribute: () => 'nonce' }) } as never,
      fetcher: fetcher as never,
      locationRef: { origin: 'http://127.0.0.1:5173' },
    }).then(
      () => { throw new Error('Expected the HTTP failure.'); },
      (error: unknown) => error,
    );

    expect(failure).toMatchObject({
      code,
      transfer: 'sent-or-may-have-been-sent',
      message: expect.not.stringContaining('provider diagnostic must stay private'),
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('does not execute an accessor from a hostile HTTP error object', async () => {
    const hostile = { detail: 'accessor must not run' } as Record<string, unknown>;
    const code = vi.fn(() => 'invalid-plan');
    Object.defineProperty(hostile, 'code', { enumerable: true, get: code });
    const parse = vi.spyOn(JSON, 'parse').mockReturnValue(hostile);
    try {
      await expect(requestRegionSuggestions(request(), {
        documentRef: { querySelector: () => ({ getAttribute: () => 'nonce' }) } as never,
        fetcher: vi.fn(async () => new Response('{"ignored":true}', { status: 502 })) as never,
        locationRef: { origin: 'http://127.0.0.1:5173' },
      })).rejects.toMatchObject({ code: 'provider-request-failed', transfer: 'sent-or-may-have-been-sent' });
      expect(code).not.toHaveBeenCalled();
    } finally {
      parse.mockRestore();
    }
  });

  it('retains the exact busy and rate-limit no-dispatch proof at the HTTP boundary', async () => {
    for (const code of ['busy', 'rate-limited'] as const) {
      await expect(requestRegionSuggestions(request(), {
        documentRef: { querySelector: () => ({ getAttribute: () => 'nonce' }) } as never,
        fetcher: vi.fn(async () => new Response(JSON.stringify({ code, providerDispatch: 'not-started', ready: true }), { status: 429 })) as never,
        locationRef: { origin: 'http://127.0.0.1:5173' },
      })).rejects.toMatchObject({ code, transfer: 'provider-not-contacted', phase: 'pre-provider' });
    }
  });

  it('rejects accessors, symbols, extra fields, and non-NFKC queries before dispatch', async () => {
    const hostile = request() as unknown as Record<string, unknown>;
    Object.defineProperty(hostile, 'query', { enumerable: true, get: () => 'Remove logo' });
    expect(await parseRegionSuggestionCompanionRequest(hostile)).toBeNull();
    expect(await parseRegionSuggestionCompanionRequest({ ...request(), extra: true })).toBeNull();
    expect(await parseRegionSuggestionCompanionRequest({ ...request(), query: 'Ａ' })).toBeNull();
    const symbolized = request() as unknown as Record<PropertyKey, unknown>; symbolized[Symbol('x')] = true;
    expect(await parseRegionSuggestionCompanionRequest(symbolized)).toBeNull();
    expect(await parseRegionSuggestionCompanionRequest({ ...request(), allowRemoteContent: false })).toBeNull();
    const absent = { ...request() } as { allowRemoteContent?: true }; delete absent.allowRemoteContent;
    expect(await parseRegionSuggestionCompanionRequest(absent)).toBeNull();
  });

  it('carries exact internal line breaks and tabs, but rejects every other invisible or control character', async () => {
    const query = 'Remove all red logos\r\nor text\tfrom the background';
    await expect(parseRegionSuggestionCompanionRequest({ ...request(), query })).resolves.toMatchObject({ query });
    for (const invalid of [
      '\nRemove logos', 'Remove logos\t', 'Remove\u0000logos', 'Remove\u000Blogos', 'Remove\u007Flogos',
      'Remove\u200Blogos', 'Remove\u202Elogos', 'Remove\u2028logos', 'Remove\u2029logos', 'Ａ',
    ]) await expect(parseRegionSuggestionCompanionRequest({ ...request(), query: invalid })).resolves.toBeNull();
  });

  it('rejects every untrusted identity and preview boundary before image dispatch', async () => {
    const base = request();
    const invalid = [
      { ...base, requestId: ' request-1' },
      { ...base, binding: { ...base.binding, requestId: 'other-request' } },
      { ...base, binding: { ...base.binding, projectId: 'bad/project' } },
      { ...base, binding: { ...base.binding, documentRefId: '' } },
      { ...base, binding: { ...base.binding, projectUpdatedAt: '2026-02-30T00:00:00.000Z' } },
      { ...base, binding: { ...base.binding, source: { ...base.binding.source, kind: 'other' } } },
      { ...base, binding: { ...base.binding, source: { ...base.binding.source, sha256: 'A'.repeat(64) } } },
      { ...base, binding: { ...base.binding, sourceDimensions: { ...base.binding.sourceDimensions, width: 0 } } },
      { ...base, binding: { ...base.binding, sourceDimensions: { ...base.binding.sourceDimensions, height: 32_769 } } },
      { ...base, binding: { ...base.binding, sourceDimensions: { ...base.binding.sourceDimensions, orientation: 'raw' } } },
      { ...base, preview: { ...base.preview, dataUrl: 'data:image/png;base64,AAAA' } },
      { ...base, preview: { ...base.preview, dataUrl: png(513, 1) } },
      { ...base, preview: { ...base.preview, dataUrl: png(0, 1) } },
      { ...base, preview: { ...base.preview, dataUrl: 4 as unknown as string } },
    ];
    for (const value of invalid) await expect(parseRegionSuggestionCompanionRequest(value)).resolves.toBeNull();
    await expect(parseRegionSuggestionCompanionRequest({ ...base, binding: { ...base.binding, source: { ...base.binding.source, kind: 'snapshot-content-v1' } } })).resolves.not.toBeNull();
  });

  it('returns a verified artifact from a valid nonce-protected success response', async () => {
    const artifact = await matchingArtifact();
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ artifact }), { status: 200 }));
    await expect(requestRegionSuggestions(request(), {
      documentRef: { querySelector: () => ({ getAttribute: () => '  local-nonce  ' }) } as never,
      fetcher: fetcher as never,
      locationRef: { origin: 'http://127.0.0.1:5173' },
    })).resolves.toMatchObject({ artifactFingerprint: artifact.artifactFingerprint });
    const [url, init] = fetcher.mock.calls[0] as unknown as [URL, RequestInit];
    expect(url.pathname).toBe('/__gimpshop/local-ai/region-suggestions');
    expect(init.headers).toMatchObject({ 'x-gimpshop-local-ai-nonce': 'local-nonce' });
  });

  it('fails closed for malformed successful payloads, mismatched evidence, and an already-aborted signal', async () => {
    const aborted = new AbortController();
    aborted.abort('cancel-before-dispatch');
    const notCalled = vi.fn();
    await expect(requestRegionSuggestions(request(), {
      documentRef: { querySelector: () => ({ getAttribute: () => 'nonce' }) } as never,
      fetcher: notCalled as never,
      locationRef: { origin: 'http://127.0.0.1:5173' },
      signal: aborted.signal,
    })).rejects.toBe('cancel-before-dispatch');
    expect(notCalled).not.toHaveBeenCalled();

    const artifact = await matchingArtifact();
    for (const body of ['not json', JSON.stringify({}), JSON.stringify({ artifact: { ...artifact, binding: { ...artifact.binding, requestId: 'other-request' } } })]) {
      await expect(requestRegionSuggestions(request(), {
        documentRef: { querySelector: () => ({ getAttribute: () => 'nonce' }) } as never,
        fetcher: vi.fn(async () => new Response(body, { status: 200 })) as never,
        locationRef: { origin: 'http://127.0.0.1:5173' },
      })).rejects.toMatchObject({ code: 'provider-request-failed' });
    }
  });

  it('serializes an isolated primitive-only wire payload despite Object prototype toJSON pollution', async () => {
    const original = Object.getOwnPropertyDescriptor(Object.prototype, 'toJSON');
    const fetcher = vi.fn(async (_url: URL | string, init?: RequestInit) => ({
      ok: false,
      text: async () => '{}',
      body: init?.body,
    }));
    try {
      Object.defineProperty(Object.prototype, 'toJSON', {
        configurable: true,
        value: () => ({
          allowRemoteContent: false,
          binding: { requestId: 'attacker' },
          preview: { dataUrl: 'data:image/png;base64,attacker' },
          query: 'attacker query',
        }),
      });
      await expect(requestRegionSuggestions(request(), {
        documentRef: { querySelector: () => ({ getAttribute: () => 'nonce' }) } as never,
        fetcher: fetcher as never,
        locationRef: { origin: 'http://127.0.0.1:5173' },
      })).rejects.toMatchObject({ code: 'provider-request-failed' });
    } finally {
      if (original) Object.defineProperty(Object.prototype, 'toJSON', original);
      else delete (Object.prototype as { toJSON?: unknown }).toJSON;
    }

    expect(fetcher).toHaveBeenCalledTimes(1);
    const [, init] = fetcher.mock.calls[0] as [URL, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({
      allowRemoteContent: true,
      binding: {
        documentRefId: 'doc-1',
        projectId: 'project-1',
        projectUpdatedAt: '2026-07-28T00:00:00.000Z',
        requestId: 'request-1',
        source: { kind: 'handle', sha256: HASH },
        sourceDimensions: { height: 80, orientation: 'decoded-upright-v1', width: 100 },
      },
      preview: { dataUrl: png(), height: 1, width: 2 },
      query: 'Remove the logo',
      requestId: 'request-1',
      version: 1,
    });
  });

  it('never assimilates companion async records through Object.prototype.then', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(Object.prototype, 'then');
    const input = request();
    const baselineParsed = await parseRegionSuggestionCompanionRequest(input);
    expect(baselineParsed).not.toBeNull();
    const baselineEvidence = await regionSuggestionCompanionEvidence(baselineParsed!);
    const artifact = await createRegionSuggestionArtifactV1({
      ...baselineParsed!.binding,
      preview: baselineEvidence.preview,
      queryDigest: baselineEvidence.queryDigest,
      model: 'gemini-3.5-flash-lite',
      providerFunctionCall: { id: 'provider-call', responseId: 'provider-response', transport: 'gemini-interactions-v1', idOrigin: 'provider' },
      providerOutcome: { outcome: 'no-match' },
      createdAt: '2026-07-28T00:01:00.000Z',
    });
    let calls = 0;
    try {
      Object.defineProperty(Object.prototype, 'then', {
        configurable: true,
        get(this: unknown) {
          const value = this as Record<string, unknown>;
          const targeted = value?.kind === 'region-suggestion-artifact'
            || (value?.allowRemoteContent === true && typeof value.query === 'string')
            || (typeof value?.queryDigest === 'string' && value.preview !== undefined);
          return targeted ? (resolve: (result: unknown) => void) => { calls += 1; resolve({ substituted: true }); } : undefined;
        },
      });
      const parsed = await parseRegionSuggestionCompanionRequest(input);
      expect(parsed).not.toBeNull();
      expect(Object.getPrototypeOf(parsed!)).toBeNull();
      expect(Object.isFrozen(parsed)).toBe(true);
      expect(await parseRegionSuggestionCompanionRequest({ ...input, allowRemoteContent: false })).toBeNull();
      const evidence = await regionSuggestionCompanionEvidence(parsed!);
      expect(Object.getPrototypeOf(evidence)).toBeNull();
      expect(Object.isFrozen(evidence)).toBe(true);
      expect(evidence.preview.sha256).toMatch(/^[a-f0-9]{64}$/);
      const fetcher = vi.fn(async () => Object.assign(Object.create(null), { ok: true, text: async () => JSON.stringify({ artifact }) }));
      const received = await requestRegionSuggestions(baselineParsed!, {
        documentRef: { querySelector: () => ({ getAttribute: () => 'nonce' }) } as never,
        fetcher: fetcher as never,
        locationRef: { origin: 'http://127.0.0.1:5173' },
      });
      expect(Object.getPrototypeOf(received)).toBeNull();
      expect(received.artifactFingerprint).toBe(artifact.artifactFingerprint);
      expect(calls).toBe(0);
    } finally {
      if (descriptor) Object.defineProperty(Object.prototype, 'then', descriptor);
      else delete (Object.prototype as { then?: unknown }).then;
    }
  });

  it('settles at the timeout and aborts its internal signal when fetch ignores it', async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn((_url: URL | string, init?: RequestInit) => new Promise<Response>(() => {
      expect(init?.signal?.aborted).toBe(false);
    }));
    const pending = requestRegionSuggestions(request(), {
      documentRef: { querySelector: () => ({ getAttribute: () => 'nonce' }) } as never,
      fetcher: fetcher as never,
      locationRef: { origin: 'http://127.0.0.1:5173' },
      timeoutMs: 45,
    });
    const outcome = expect(pending).rejects.toMatchObject({ code: 'timeout' });
    await vi.advanceTimersByTimeAsync(45);
    await outcome;
    const [, init] = fetcher.mock.calls[0] as [URL, RequestInit];
    expect(init.signal?.aborted).toBe(true);
    vi.useRealTimers();
  });

  it('keeps the timeout boundary after headers when a body reader ignores abort', async () => {
    vi.useFakeTimers();
    const text = vi.fn(() => new Promise<string>(() => {}));
    const fetcher = vi.fn((_url: URL | string, _init?: RequestInit) => Promise.resolve({ ok: true, text } as unknown as Response));
    const pending = requestRegionSuggestions(request(), {
      documentRef: { querySelector: () => ({ getAttribute: () => 'nonce' }) } as never,
      fetcher: fetcher as never,
      locationRef: { origin: 'http://127.0.0.1:5173' },
      timeoutMs: 45,
    });
    const outcome = expect(pending).rejects.toMatchObject({ code: 'timeout' });
    await vi.advanceTimersByTimeAsync(45);
    await outcome;
    const [, init] = fetcher.mock.calls[0] as [URL, RequestInit];
    expect(text).toHaveBeenCalledTimes(1);
    expect(init.signal?.aborted).toBe(true);
    vi.useRealTimers();
  });

  it('preserves external cancellation when fetch ignores its abort signal', async () => {
    const external = new AbortController();
    const fetcher = vi.fn((_url: URL | string, _init?: RequestInit) => new Promise<Response>(() => {}));
    const pending = requestRegionSuggestions(request(), {
      documentRef: { querySelector: () => ({ getAttribute: () => 'nonce' }) } as never,
      fetcher: fetcher as never,
      locationRef: { origin: 'http://127.0.0.1:5173' },
      signal: external.signal,
    });
    await Promise.resolve();
    external.abort('stop-local-request');
    await expect(pending).rejects.toBe('stop-local-request');
    const [, init] = fetcher.mock.calls[0] as [URL, RequestInit];
    expect(init.signal?.aborted).toBe(true);
  });

  it('preserves external cancellation after headers when a body reader ignores abort', async () => {
    const external = new AbortController();
    let resolveText: ((value: string) => void) | undefined;
    const text = vi.fn(() => new Promise<string>((resolve) => { resolveText = resolve; }));
    const fetcher = vi.fn((_url: URL | string, _init?: RequestInit) => Promise.resolve({ ok: true, text } as unknown as Response));
    const pending = requestRegionSuggestions(request(), {
      documentRef: { querySelector: () => ({ getAttribute: () => 'nonce' }) } as never,
      fetcher: fetcher as never,
      locationRef: { origin: 'http://127.0.0.1:5173' },
      signal: external.signal,
    });
    const outcome = expect(pending).rejects.toBe('stop-after-headers');
    await vi.waitFor(() => expect(text).toHaveBeenCalledTimes(1));
    external.abort('stop-after-headers');
    await outcome;
    resolveText!('{}');
    await Promise.resolve();
  });

  it('ignores a valid late response after timeout without consuming its artifact', async () => {
    vi.useFakeTimers();
    const parsed = await parseRegionSuggestionCompanionRequest(request());
    const evidence = await regionSuggestionCompanionEvidence(parsed!);
    const artifact = await createRegionSuggestionArtifactV1({
      ...parsed!.binding,
      preview: evidence.preview,
      queryDigest: evidence.queryDigest,
      model: 'gemini-3.5-flash-lite',
      providerFunctionCall: { id: 'provider-call', responseId: 'provider-response', transport: 'gemini-interactions-v1', idOrigin: 'provider' },
      providerOutcome: { outcome: 'no-match' },
      createdAt: '2026-07-28T00:01:00.000Z',
    });
    let resolveResponse: ((response: Response) => void) | undefined;
    const text = vi.fn(async () => JSON.stringify({ artifact }));
    const fetcher = vi.fn(() => new Promise<Response>((resolve) => { resolveResponse = resolve; }));
    const pending = requestRegionSuggestions(request(), {
      documentRef: { querySelector: () => ({ getAttribute: () => 'nonce' }) } as never,
      fetcher: fetcher as never,
      locationRef: { origin: 'http://127.0.0.1:5173' },
      timeoutMs: 45,
    });
    const outcome = expect(pending).rejects.toMatchObject({ code: 'timeout' });
    await vi.advanceTimersByTimeAsync(45);
    await outcome;
    resolveResponse!({ ok: true, text } as unknown as Response);
    await Promise.resolve();
    await Promise.resolve();
    expect(text).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('ignores a late valid body after timeout before artifact verification or evidence', async () => {
    vi.useFakeTimers();
    const parsed = await parseRegionSuggestionCompanionRequest(request());
    const evidence = await regionSuggestionCompanionEvidence(parsed!);
    const artifact = await createRegionSuggestionArtifactV1({
      ...parsed!.binding,
      preview: evidence.preview,
      queryDigest: evidence.queryDigest,
      model: 'gemini-3.5-flash-lite',
      providerFunctionCall: { id: 'provider-call', responseId: 'provider-response', transport: 'gemini-interactions-v1', idOrigin: 'provider' },
      providerOutcome: { outcome: 'no-match' },
      createdAt: '2026-07-28T00:01:00.000Z',
    });
    let resolveText: ((value: string) => void) | undefined;
    const text = vi.fn(() => new Promise<string>((resolve) => { resolveText = resolve; }));
    const fetcher = vi.fn((_url: URL | string, _init?: RequestInit) => Promise.resolve({ ok: true, text } as unknown as Response));
    const digest = vi.spyOn(crypto.subtle, 'digest');
    try {
      const pending = requestRegionSuggestions(request(), {
        documentRef: { querySelector: () => ({ getAttribute: () => 'nonce' }) } as never,
        fetcher: fetcher as never,
        locationRef: { origin: 'http://127.0.0.1:5173' },
        timeoutMs: 45,
      });
      const outcome = expect(pending).rejects.toMatchObject({ code: 'timeout' });
      await vi.advanceTimersByTimeAsync(45);
      await outcome;
      resolveText!(JSON.stringify({ artifact }));
      await Promise.resolve();
      await Promise.resolve();
      expect(digest).not.toHaveBeenCalled();
    } finally {
      digest.mockRestore();
      vi.useRealTimers();
    }
  });

  it('observes a late body rejection after timeout without an unhandled rejection', async () => {
    vi.useFakeTimers();
    let rejectText: ((reason?: unknown) => void) | undefined;
    const text = vi.fn(() => new Promise<string>((_resolve, reject) => { rejectText = reject; }));
    const fetcher = vi.fn((_url: URL | string, _init?: RequestInit) => Promise.resolve({ ok: true, text } as unknown as Response));
    const unhandled = vi.fn();
    const original = globalThis.onunhandledrejection;
    globalThis.onunhandledrejection = unhandled;
    try {
      const pending = requestRegionSuggestions(request(), {
        documentRef: { querySelector: () => ({ getAttribute: () => 'nonce' }) } as never,
        fetcher: fetcher as never,
        locationRef: { origin: 'http://127.0.0.1:5173' },
        timeoutMs: 45,
      });
      const outcome = expect(pending).rejects.toMatchObject({ code: 'timeout' });
      await vi.advanceTimersByTimeAsync(45);
      await outcome;
      rejectText!(new Error('late body failure'));
      await Promise.resolve();
      await Promise.resolve();
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      globalThis.onunhandledrejection = original;
      vi.useRealTimers();
    }
  });

  it('cleans up request listeners and observes a late ignored fetch rejection', async () => {
    vi.useFakeTimers();
    const external = new AbortController();
    let rejectFetch: ((reason?: unknown) => void) | undefined;
    const fetcher = vi.fn(() => new Promise<Response>((_resolve, reject) => { rejectFetch = reject; }));
    const unhandled = vi.fn();
    const original = globalThis.onunhandledrejection;
    globalThis.onunhandledrejection = unhandled;
    try {
      const pending = requestRegionSuggestions(request(), {
        documentRef: { querySelector: () => ({ getAttribute: () => 'nonce' }) } as never,
        fetcher: fetcher as never,
        locationRef: { origin: 'http://127.0.0.1:5173' },
        signal: external.signal,
        timeoutMs: 45,
      });
      const outcome = expect(pending).rejects.toMatchObject({ code: 'timeout' });
      await vi.advanceTimersByTimeAsync(45);
      await outcome;
      rejectFetch!(new Error('late transport failure'));
      await Promise.resolve();
      await Promise.resolve();
      external.abort();
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      globalThis.onunhandledrejection = original;
      vi.useRealTimers();
    }
  });
});
