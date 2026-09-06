import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CreativeCritiqueRequestV1, CreativePlanningRequestV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { sha256Bytes } from '@/lib/automation/core/index';
import {
  AGENT_BROWSER_PROVIDER_GRANT_V1,
  agentBrowserProviderGrantRemainingV1,
  digestAgentBrowserProviderGrantDescriptorV1,
  mintAgentBrowserProviderGrantV1,
  mintAgentBrowserProviderReviewTokenV1,
  revokeAgentBrowserProviderGrantV1,
} from '@/lib/automation/agent/trust/agentBrowserProviderConsent';
import {
  approveCreativeBrowserProviderReviewV1,
  consumeCreativeBrowserProviderAdmissionV1,
  creativeBrowserProviderAdmissionIsCurrentV1,
  snapshotCreativeBrowserProviderLeaseV1,
  releaseCreativeBrowserProviderAdmissionV1,
  prepareCreativeBrowserProviderReviewV1,
  revokeCreativeBrowserProviderAdmissionV1,
  type CreativeBrowserProviderCaptureV1,
  type CreativeBrowserProviderRequestV1,
} from './creativeBrowserProviderAdmission';
import {
  createCreativeBrowserProviderPortV1,
  CREATIVE_BROWSER_PROVIDER_MAX_RESPONSE_BYTES_V1,
  CREATIVE_CANDIDATE_REPLY_TOOL_V1,
  CREATIVE_CRITIQUE_REPLY_TOOL_V1,
  runCreativeBrowserProviderTurnV1,
} from './creativeBrowserProviderTurn';
import { AGENT_BROWSER_PROVIDER_MODELS_V1, type AgentBrowserProviderV1 } from './agentBrowserProviderTurn';

const seams = vi.hoisted(() => ({ available: true, key: vi.fn(), disposals: vi.fn() }));
vi.mock('@/lib/library/providerKeyStore', () => ({ getProviderKey: seams.key }));
vi.mock('./agentBrowserProviderTurn', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./agentBrowserProviderTurn')>();
  return {
    ...actual,
    agentBrowserProviderTurnAvailable: () => seams.available,
    createAgentBrowserProviderResponderV1: (options: Parameters<typeof actual.createAgentBrowserProviderResponderV1>[0]) => {
      const handle = actual.createAgentBrowserProviderResponderV1(options);
      return { ...handle, dispose: () => { seams.disposals(); handle.dispose(); } };
    },
  };
});
const KEY = ['creative', 'provider', 'fixture', 'credential'].join('-');
const SOURCE = Object.freeze({ documentId: 'private-doc-id', revision: 2, generation: 3, resourceGeneration: 4, snapshotId: 'private-snapshot-id' });
const RUN_ID = 'creative-run';
const signal = () => new AbortController().signal;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
async function grant(provider: AgentBrowserProviderV1 = 'openai', maxTurns = 4) {
  const descriptor = { version: AGENT_BROWSER_PROVIDER_GRANT_V1, grantDigest: '', runId: RUN_ID, documentId: SOURCE.documentId, provider, maxTurns };
  descriptor.grantDigest = await digestAgentBrowserProviderGrantDescriptorV1(descriptor);
  const token = await mintAgentBrowserProviderReviewTokenV1({ descriptor });
  if (!token) throw new Error('test provider review failed');
  const result = mintAgentBrowserProviderGrantV1({ descriptor, trustedHumanReviewToken: token });
  if (!result) throw new Error('test provider grant failed');
  return result;
}
async function fixture() {
  const png = encodeRgba8Png({ width: 2, height: 1, data: new Uint8Array([220, 30, 20, 255, 10, 150, 240, 255]) });
  const digest = await sha256Bytes(png);
  const dataUrl = 'data:image/png;base64,' + Buffer.from(png).toString('base64');
  const request: CreativePlanningRequestV1 = {
    version: 'creative-planning-request-v1', requestId: 'request-1', mode: 'initial', sessionId: 'private-session-id', source: SOURCE,
    referenceCandidateId: null, parentCandidateId: null, regionAcceptanceId: null,
    intentRevision: 1, sequence: 1, admissionDigest: 'a'.repeat(64), goal: 'Make the light gently warmer.',
    allowedTemplates: ['temperature-v1', 'exposure-v1'], maxCandidates: 2, scope: 'whole-photo',
    images: [{ partId: 'current-frame', role: 'current', candidateId: null, digest, width: 2, height: 1 }],
  };
  const captures: CreativeBrowserProviderCaptureV1[] = [{ partId: 'current-frame', candidateId: null, source: SOURCE, dataUrl }];
  return { request, captures, dataUrl, digest };
}
async function approved(input: {
  request: CreativeBrowserProviderRequestV1;
  captures: readonly CreativeBrowserProviderCaptureV1[];
  provider?: AgentBrowserProviderV1;
  providerGrant?: object;
  isCurrent?: () => boolean;
}) {
  const providerGrant = input.providerGrant ?? await grant(input.provider);
  const review = await prepareCreativeBrowserProviderReviewV1({ ...input, provider: input.provider ?? 'openai', providerGrant, runId: RUN_ID, isCurrent: input.isCurrent ?? (() => true) });
  expect(review).not.toBeNull();
  const admission = review && approveCreativeBrowserProviderReviewV1(review.token);
  if (!admission || !review) throw new Error('test exact review failed');
  return { admission, review, providerGrant };
}
const candidates = () => ({ version: 'creative-candidates-v1', requestId: 'request-1', candidates: [{ templateId: 'temperature-v1', temperaturePermille: 160 }, { templateId: 'exposure-v1', exposureMilliEv: 250 }] });
function providerResponse(provider: AgentBrowserProviderV1, reply: unknown = candidates(), tool = CREATIVE_CANDIDATE_REPLY_TOOL_V1) {
  const body = provider === 'openai'
    ? { output: [{ type: 'function_call', call_id: 'creative-call-1', name: tool, arguments: JSON.stringify(reply) }] }
    : { candidates: [{ content: { role: 'model', parts: [{ functionCall: { name: tool, args: reply } }] }, finishReason: 'STOP' }] };
  return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
}
function fetchResponse(provider: AgentBrowserProviderV1 = 'openai', reply: unknown = candidates(), tool = CREATIVE_CANDIDATE_REPLY_TOOL_V1) {
  return vi.fn<typeof fetch>(async () => providerResponse(provider, reply, tool));
}

beforeEach(() => { seams.available = true; seams.key.mockReset().mockResolvedValue(KEY); seams.disposals.mockReset(); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('creative browser exact image/text admission', () => {
  it('opening/preparing reads no credential or network, and an unapproved descriptor cannot dispatch', async () => {
    const input = await fixture();
    const providerGrant = await grant();
    const review = await prepareCreativeBrowserProviderReviewV1({ ...input, provider: 'openai', providerGrant, runId: RUN_ID, isCurrent: () => true });
    expect(review).not.toBeNull();
    expect(seams.key).not.toHaveBeenCalled();
    const fetcher = fetchResponse();
    await expect(runCreativeBrowserProviderTurnV1({ admission: review!.token, request: input.request, signal: signal(), fetcher })).rejects.toMatchObject({ code: 'consent-required', providerRequestCount: 0 });
    expect(fetcher).not.toHaveBeenCalled();
    expect(seams.key).not.toHaveBeenCalled();
  });
  it('refuses an absent artifact before preparation or credential access', async () => {
    const input = await fixture();
    const providerGrant = await grant();
    seams.available = false;
    expect(await prepareCreativeBrowserProviderReviewV1({ ...input, provider: 'openai', providerGrant, runId: RUN_ID, isCurrent: () => true })).toBeNull();
    await expect(runCreativeBrowserProviderTurnV1({ admission: {}, request: input.request, signal: signal() })).rejects.toMatchObject({ code: 'provider-unavailable' });
    expect(seams.key).not.toHaveBeenCalled();
  });
  it.each(['digest', 'dimensions', 'source', 'candidate', 'missing', 'extra', 'url', 'unknown-key'] as const)('rejects %s capture drift with zero grant spend', async (kind) => {
    const input = await fixture();
    const providerGrant = await grant();
    let request = input.request;
    let captures: unknown = input.captures;
    if (kind === 'digest') request = { ...request, images: [{ ...request.images[0]!, digest: 'f'.repeat(64) }] };
    if (kind === 'dimensions') request = { ...request, images: [{ ...request.images[0]!, width: 3 }] };
    if (kind === 'source') captures = [{ ...input.captures[0], source: { ...SOURCE, revision: 3 } }];
    if (kind === 'candidate') captures = [{ ...input.captures[0], candidateId: 'foreign-candidate' }];
    if (kind === 'missing') captures = [];
    if (kind === 'extra') captures = [...input.captures, input.captures[0]];
    if (kind === 'url') captures = [{ ...input.captures[0], dataUrl: 'https://example.invalid/private.png' }];
    if (kind === 'unknown-key') captures = [{ ...input.captures[0], path: '/private/source' }];
    expect(await prepareCreativeBrowserProviderReviewV1({ request, captures: captures as typeof input.captures, provider: 'openai', providerGrant, runId: RUN_ID, isCurrent: () => true })).toBeNull();
    expect(agentBrowserProviderGrantRemainingV1(providerGrant)).toBe(4);
    expect(seams.key).not.toHaveBeenCalled();
  });
  it('rejects initial arbitrary reference images even when digest and capture match', async () => {
    const input = await fixture();
    const request = { ...input.request, images: [{ ...input.request.images[0]!, role: 'reference' as const, candidateId: 'reference-1' }] };
    const captures = [{ ...input.captures[0]!, candidateId: 'reference-1' }];
    expect(await prepareCreativeBrowserProviderReviewV1({ request, captures, provider: 'openai', providerGrant: await grant(), runId: RUN_ID, isCurrent: () => true })).toBeNull();
  });
  it('burns mismatched admission; neither changed text nor restoring text resurrects it', async () => {
    const input = await fixture();
    const { admission } = await approved(input);
    const fetcher = fetchResponse();
    const options = { admission, signal: signal(), fetcher };
    await expect(runCreativeBrowserProviderTurnV1({ ...options, request: { ...input.request, goal: 'Send something else' } })).rejects.toMatchObject({ code: 'consent-required' });
    await expect(runCreativeBrowserProviderTurnV1({ ...options, request: input.request })).rejects.toMatchObject({ code: 'consent-required' });
    expect(seams.key).not.toHaveBeenCalled();
  });
  it('never exposes mutable authority: resetting a consumed lease or replacing its captures cannot reopen admission', async () => {
    const input = await fixture();
    const { admission, providerGrant } = await approved(input);
    const lease = consumeCreativeBrowserProviderAdmissionV1(admission, input.request);
    expect(lease).not.toBeNull();
    if (!lease) throw new Error('test lease missing');
    // This was the concrete exploit: consume returned its private Secret, and
    // these writes reopened the original admission with unreviewed image bytes.
    Reflect.set(lease, 'state', 'approved');
    Reflect.set(lease, 'captures', [{ ...input.captures[0], dataUrl: 'data:image/png;base64,dW5yZXZpZXdlZA==' }]);
    expect(consumeCreativeBrowserProviderAdmissionV1(admission, input.request)).toBeNull();
    expect(Object.getOwnPropertyNames(lease)).toEqual([]);
    expect(Object.isFrozen(lease)).toBe(true);
    const snapshot = snapshotCreativeBrowserProviderLeaseV1(lease);
    expect(snapshot).not.toBeNull();
    if (!snapshot) throw new Error('test snapshot missing');
    expect(Reflect.set(snapshot, 'captures', [])).toBe(false);
    expect(Reflect.set(snapshot.captures, '0', input.captures[0])).toBe(false);
    expect(Reflect.set(snapshot.captures[0]!, 'dataUrl', 'replacement')).toBe(false);
    expect(Reflect.set(snapshot.request.source, 'revision', 999)).toBe(false);
    expect(Reflect.set(snapshot.request.images[0]!, 'digest', 'f'.repeat(64))).toBe(false);
    expect(snapshot.captures[0]?.dataUrl).toBe(input.dataUrl);
    expect(snapshotCreativeBrowserProviderLeaseV1({ ...snapshot, state: 'spent' })).toBeNull();
    expect(creativeBrowserProviderAdmissionIsCurrentV1({ ...snapshot, state: 'spent' })).toBe(false);
    const fetcher = fetchResponse();
    await expect(runCreativeBrowserProviderTurnV1({ admission, request: input.request, signal: signal(), fetcher })).rejects.toMatchObject({ code: 'consent-required', providerRequestCount: 0 });
    expect(fetcher).not.toHaveBeenCalled();
    expect(seams.key).not.toHaveBeenCalled();
    expect(agentBrowserProviderGrantRemainingV1(providerGrant)).toBe(4);
    releaseCreativeBrowserProviderAdmissionV1(lease);
    expect(snapshotCreativeBrowserProviderLeaseV1(lease)).toBeNull();
    expect(creativeBrowserProviderAdmissionIsCurrentV1(lease)).toBe(false);
  });
  it('revocation and source changes invalidate a displayed review before approval', async () => {
    const input = await fixture();
    let current = true;
    const providerGrant = await grant();
    const review = await prepareCreativeBrowserProviderReviewV1({ ...input, provider: 'openai', providerGrant, runId: RUN_ID, isCurrent: () => current });
    current = false;
    expect(approveCreativeBrowserProviderReviewV1(review!.token)).toBeNull();
    current = true;
    revokeCreativeBrowserProviderAdmissionV1(review!.token);
    expect(approveCreativeBrowserProviderReviewV1(review!.token)).toBeNull();
  });
});

describe('dedicated creative browser provider dispatch', () => {
  it.each(['openai', 'gemini'] as const)('dispatches one real %s vendor adapter request with only admitted text and image', async (provider) => {
    const input = await fixture();
    const { admission, providerGrant } = await approved({ ...input, provider });
    const fetcher = fetchResponse(provider);
    const port = createCreativeBrowserProviderPortV1({ admission, fetcher });
    expect(await port.requestCandidates(input.request, signal())).toEqual(candidates());
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(seams.key).toHaveBeenCalledExactlyOnceWith(provider);
    expect(agentBrowserProviderGrantRemainingV1(providerGrant)).toBe(3);
    expect(seams.disposals).toHaveBeenCalledTimes(1);
    const [url, init] = fetcher.mock.calls[0]!;
    expect(String(url)).toContain(provider === 'openai' ? 'api.openai.com' : 'generativelanguage.googleapis.com');
    const body = String(init?.body);
    expect(body).toContain(CREATIVE_CANDIDATE_REPLY_TOOL_V1);
    expect(body).toContain(input.request.goal);
    expect(body).not.toContain(CREATIVE_CRITIQUE_REPLY_TOOL_V1);
    expect(body).not.toContain(KEY);
    for (const privateValue of [SOURCE.documentId, SOURCE.snapshotId, input.request.sessionId, input.request.admissionDigest, RUN_ID, input.request.images[0]!.digest]) expect(body).not.toContain(privateValue);
    if (provider === 'openai') {
      const parsed = JSON.parse(body) as { model: string; store: boolean; parallel_tool_calls: boolean; tools: unknown[]; input: Array<{ content: unknown[] }> };
      expect(parsed.model).toBe(AGENT_BROWSER_PROVIDER_MODELS_V1[provider]);
      expect(parsed.store).toBe(false);
      expect(parsed.parallel_tool_calls).toBe(false);
      expect(parsed.tools).toHaveLength(1);
      expect(JSON.stringify(parsed.input)).toContain(input.dataUrl);
    }
    await expect(port.requestCandidates(input.request, signal())).rejects.toMatchObject({ code: 'consent-required' });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('accepts the final legitimately spent provider turn while preventing another use', async () => {
    const input = await fixture();
    const { admission, providerGrant } = await approved({ ...input, providerGrant: await grant('openai', 1) });
    const fetcher = fetchResponse();
    expect(await runCreativeBrowserProviderTurnV1({ admission, request: input.request, signal: signal(), fetcher })).toEqual(candidates());
    expect(agentBrowserProviderGrantRemainingV1(providerGrant)).toBe(0);
    await expect(runCreativeBrowserProviderTurnV1({ admission, request: input.request, signal: signal(), fetcher })).rejects.toMatchObject({ code: 'consent-required' });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it.each([false, true])('correction sends only the selected candidate and explicitly listed source (source included: %s)', async (includeSource) => {
    const input = await fixture();
    const request: CreativePlanningRequestV1 = {
      ...input.request, mode: 'correction', referenceCandidateId: 'reference-1', parentCandidateId: 'selected-1',
      allowedTemplates: ['temperature-v1'], maxCandidates: 1,
      images: [
        { ...input.request.images[0]!, partId: 'selected-frame', role: 'candidate', candidateId: 'selected-1' },
        ...(includeSource ? [{ ...input.request.images[0]!, partId: 'source-frame', role: 'reference' as const, candidateId: 'reference-1' }] : []),
      ],
    };
    const captures = request.images.map((part) => ({ partId: part.partId, candidateId: part.candidateId, source: SOURCE, dataUrl: input.dataUrl }));
    const { admission } = await approved({ request, captures });
    const reply = { ...candidates(), candidates: [candidates().candidates[0]] };
    const fetcher = fetchResponse('openai', reply);
    expect(await createCreativeBrowserProviderPortV1({ admission, fetcher }).requestCandidates(request, signal())).toEqual(reply);
    const body = JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body)) as { input: Array<{ content: Array<{ type: string }> }> };
    expect(body.input[0]!.content.filter((part) => part.type === 'input_image')).toHaveLength(includeSource ? 2 : 1);
    expect(String(fetcher.mock.calls[0]?.[1]?.body)).not.toContain('private-doc-id');
  });
  it('snapshots caller capture bytes before approval and never follows later payload replacement', async () => {
    const input = await fixture();
    const { admission } = await approved(input);
    input.captures[0] = { ...input.captures[0]!, dataUrl: 'https://example.invalid/replacement' };
    const fetcher = fetchResponse();
    await runCreativeBrowserProviderTurnV1({ admission, request: input.request, signal: signal(), fetcher });
    const body = String(fetcher.mock.calls[0]?.[1]?.body);
    expect(body).toContain(input.dataUrl);
    expect(body).not.toContain('replacement');
  });
  it('requires separate explicit comparative approval and returns only canonical judgments', async () => {
    const input = await fixture();
    const request: CreativeCritiqueRequestV1 = {
      version: 'creative-critique-request-v1', requestId: 'review-1', sessionId: input.request.sessionId, source: SOURCE,
      referenceCandidateId: 'reference-1', candidateId: 'selected-1', intentRevision: 2, sequence: 2, admissionDigest: 'b'.repeat(64),
      clauses: [{ clauseId: 'clause-1', text: 'Keep the food believable' }],
      images: [
        { ...input.request.images[0]!, partId: 'before-frame', role: 'reference', candidateId: 'reference-1' },
        { ...input.request.images[0]!, partId: 'after-frame', role: 'candidate', candidateId: 'selected-1' },
      ],
    };
    const captures = request.images.map((part) => ({ partId: part.partId, candidateId: part.candidateId, source: SOURCE, dataUrl: input.dataUrl }));
    const reply = { version: 'creative-critique-v1', requestId: request.requestId, judgments: [{ clauseId: 'clause-1', verdict: 'tradeoff', observation: 'Warmth may obscure the natural food color.' }] };
    const { admission } = await approved({ request, captures });
    const fetcher = fetchResponse('openai', reply, CREATIVE_CRITIQUE_REPLY_TOOL_V1);
    expect(await createCreativeBrowserProviderPortV1({ admission, fetcher }).requestCritique(request, signal())).toEqual(reply);
    const body = String(fetcher.mock.calls[0]?.[1]?.body);
    expect(body).toContain('IMAGE 1 — before');
    expect(body).toContain('IMAGE 2 — after');
    expect(body).not.toContain(CREATIVE_CANDIDATE_REPLY_TOOL_V1);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it.each(['stale-id', 'extra-field', 'out-of-bounds', 'unknown-template', 'wrong-tool', 'prose', 'multiple-calls', 'oversized'] as const)('fails closed on %s without retry', async (kind) => {
    const input = await fixture();
    const { admission, providerGrant } = await approved(input);
    let reply: unknown = candidates();
    let tool = CREATIVE_CANDIDATE_REPLY_TOOL_V1;
    if (kind === 'stale-id') reply = { ...candidates(), requestId: 'old-request' };
    if (kind === 'extra-field') reply = { ...candidates(), execute: true };
    if (kind === 'out-of-bounds') reply = { ...candidates(), candidates: [{ templateId: 'temperature-v1', temperaturePermille: 1001 }] };
    if (kind === 'unknown-template') reply = { ...candidates(), candidates: [{ templateId: 'shell-command', command: 'no' }] };
    if (kind === 'wrong-tool') tool = 'gimpshop_apply_recipe';
    const fetcher = vi.fn<typeof fetch>(async () => {
      if (kind === 'prose') return new Response(JSON.stringify({ output_text: 'Unauthorized raw provider prose.' }));
      if (kind === 'multiple-calls') return new Response(JSON.stringify({ output: [1, 2].map((id) => ({ type: 'function_call', call_id: 'call-' + id, name: tool, arguments: JSON.stringify(reply) })) }));
      if (kind === 'oversized') return new Response('x'.repeat(CREATIVE_BROWSER_PROVIDER_MAX_RESPONSE_BYTES_V1 + 1));
      return providerResponse('openai', reply, tool);
    });
    await expect(runCreativeBrowserProviderTurnV1({ admission, request: input.request, signal: signal(), fetcher })).rejects.toMatchObject({ code: 'invalid-response', providerRequestCount: 1 });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(agentBrowserProviderGrantRemainingV1(providerGrant)).toBe(3);
    expect(seams.disposals).toHaveBeenCalledTimes(1);
  });
  it('fresh key removal prevents dispatch without refunding or reusing exact consent', async () => {
    const input = await fixture();
    const { admission, providerGrant } = await approved(input);
    seams.key.mockResolvedValue(null);
    const fetcher = fetchResponse();
    await expect(runCreativeBrowserProviderTurnV1({ admission, request: input.request, signal: signal(), fetcher })).rejects.toMatchObject({ code: 'provider-unavailable', providerRequestCount: 0 });
    expect(fetcher).not.toHaveBeenCalled();
    expect(agentBrowserProviderGrantRemainingV1(providerGrant)).toBe(4);
    seams.key.mockResolvedValue(KEY);
    await expect(runCreativeBrowserProviderTurnV1({ admission, request: input.request, signal: signal(), fetcher })).rejects.toMatchObject({ code: 'consent-required' });
  });
  it('rechecks source and provider-grant revocation after asynchronous key lookup', async () => {
    const input = await fixture();
    const key = deferred<string>();
    const keyStarted = deferred<void>();
    const { admission, providerGrant } = await approved(input);
    seams.key.mockImplementation(() => { keyStarted.resolve(); return key.promise; });
    const fetcher = fetchResponse();
    const running = runCreativeBrowserProviderTurnV1({ admission, request: input.request, signal: signal(), fetcher });
    await keyStarted.promise;
    revokeAgentBrowserProviderGrantV1(providerGrant);
    key.resolve(KEY);
    await expect(running).rejects.toMatchObject({ code: 'consent-required' });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it.each(['abort', 'revoke', 'stale', 'provider-revoke'] as const)('rejects a late successful reply after %s', async (kind) => {
    const input = await fixture();
    let current = true;
    const { admission, providerGrant } = await approved({ ...input, isCurrent: () => current });
    const controller = new AbortController();
    const started = deferred<void>();
    const reply = deferred<Response>();
    const fetcher = vi.fn<typeof fetch>(async () => { started.resolve(); return reply.promise; });
    const running = runCreativeBrowserProviderTurnV1({ admission, request: input.request, signal: controller.signal, fetcher });
    const expectation = expect(running).rejects.toMatchObject({ code: kind === 'stale' ? 'stale-request' : kind === 'provider-revoke' ? 'consent-required' : 'cancelled', providerRequestCount: 1 });
    await started.promise;
    if (kind === 'abort') controller.abort();
    if (kind === 'revoke') revokeCreativeBrowserProviderAdmissionV1(admission);
    if (kind === 'stale') current = false;
    if (kind === 'provider-revoke') revokeAgentBrowserProviderGrantV1(providerGrant);
    reply.resolve(providerResponse('openai'));
    await expectation;
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(seams.disposals).toHaveBeenCalledTimes(1);
  });
  it('deadline bounds a stalled fetch and a late response cannot be accepted', async () => {
    const input = await fixture();
    const { admission } = await approved(input);
    vi.useFakeTimers();
    const started = deferred<void>();
    const reply = deferred<Response>();
    const fetcher = vi.fn<typeof fetch>(async () => { started.resolve(); return reply.promise; });
    const running = runCreativeBrowserProviderTurnV1({ admission, request: input.request, signal: signal(), fetcher, timeoutMs: 10 });
    const expectation = expect(running).rejects.toMatchObject({ code: 'timeout', providerRequestCount: 1 });
    await started.promise;
    await vi.advanceTimersByTimeAsync(10);
    await expectation;
    reply.resolve(providerResponse('openai'));
    await Promise.resolve();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(seams.disposals).toHaveBeenCalledTimes(1);
  });
  it('deadline bounds a stalled key read with zero later dispatch', async () => {
    const input = await fixture();
    const { admission } = await approved(input);
    const key = deferred<string>();
    seams.key.mockReturnValue(key.promise);
    vi.useFakeTimers();
    const fetcher = fetchResponse();
    const running = runCreativeBrowserProviderTurnV1({ admission, request: input.request, signal: signal(), fetcher, timeoutMs: 10 });
    const expectation = expect(running).rejects.toMatchObject({ code: 'timeout', providerRequestCount: 0 });
    await vi.advanceTimersByTimeAsync(10);
    await expectation;
    key.resolve(KEY);
    await Promise.resolve();
    expect(fetcher).not.toHaveBeenCalled();
  });
});
