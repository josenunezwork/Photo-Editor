import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBDatabase, IDBFactory } from 'fake-indexeddb';
import { deleteProject, saveProject } from '@/lib/library/libraryDb';
import { readProjectContextV1, withCurrentProjectContextV1 } from '@/lib/library/creativeContinuityDb';
import type { ProjectContextManifestV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { sha256Bytes } from '@/lib/automation/core/index';
import { creativeAssignmentAttemptFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { createCreativePartnerCoverageV1 } from '@/lib/automation/agent/creativePartner/providerCoverage';
import { prepareCreativePartnerProviderRequestV1 } from '@/lib/automation/agent/creativePartner/providerRequest';
import { requestCreativePartnerProviderV1 } from '@/lib/automation/agent/creativePartner/providerAdapter';
import type { CreativePartnerProviderRequestV1 } from '@/lib/automation/agent/creativePartner/providerTypes';
import { AGENT_BROWSER_PROVIDER_MODELS_V1 } from './agentBrowserProviderTurn';
import { runCreativePartnerBrowserTurnV1 } from './creativePartnerBrowserTurn';
const seams = vi.hoisted(() => ({ key: vi.fn(), available: true }));
vi.mock('@/lib/library/providerKeyStore', () => ({ getProviderKey: seams.key }));
vi.mock('./agentBrowserProviderTurn', async importOriginal => ({ ...await importOriginal<typeof import('./agentBrowserProviderTurn')>(), agentBrowserProviderTurnAvailable: () => seams.available }));
const KEY = ['cp', 'fixture', 'private', 'credential'].join('-');
async function fixture(context: ProjectContextManifestV1 | null = null) {
  const bytes = encodeRgba8Png({ width: 1, height: 1, data: new Uint8Array([100, 100, 100, 255]) });
  const digest = await sha256Bytes(bytes);
  const attempt = { ...creativeAssignmentAttemptFixtureV1(), origin: 'model' as const };
  const request: CreativePartnerProviderRequestV1 = { version: 'creative-partner-provider-request-v1', requestId: 'request-1', purpose: 'proposal', attempt,
    provider: 'openai', model: AGENT_BROWSER_PROVIDER_MODELS_V1.openai, scope: { kind: 'whole-photo' }, graphDigest: 'b'.repeat(64), frameId: null, context,
    text: 'Improve light', clauses: [{ clauseId: 'clause-1', text: 'Improve light' }], operations: ['exposure'],
    images: [{ partId: 'part-1', role: 'original', source: { ...attempt.source }, branchId: null, frameId: null, digest, width: 1, height: 1, bytes: bytes.length }] };
  let current = true;
  const coverage = createCreativePartnerCoverageV1({ version: 'creative-partner-sharing-scope-v1', agreementId: 'agreement-1', assignmentId: attempt.assignmentId, sessionId: attempt.sessionId,
    provider: request.provider, model: request.model, sources: [attempt.source], referenceDigests: [], allowDerived: true,
    selectedText: [request.text], context: structuredClone(context), operations: request.operations, maxImageBytes: 1_048_576, maxImageEdge: 1024 },
    { sourceIsCovered: () => current, recipientIsCurrent: () => true, imageIsCurrentAndCovered: () => current, attemptIsCurrent: () => current, contextIsCurrent: () => current })!;
  const captures = [{ partId: 'part-1', dataUrl: 'data:image/png;base64,' + btoa(String.fromCharCode(...bytes)) }];
  const prepare = () => prepareCreativePartnerProviderRequestV1(request, captures, new AbortController().signal);
  return { request, coverage, captures, prepare, stale() { current = false; } };
}
function response(requestId = 'request-1', exposureMilliEv = 200): Response {
  return new Response(JSON.stringify({ output: [{ type: 'function_call', call_id: 'call-1', name: 'creative_partner_proposal', arguments: JSON.stringify({ version: 'creative-partner-proposal-v1', requestId, candidates: [{ operations: [{ kind: 'exposure', exposureMilliEv }] }] }) }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}
async function contextFixture() {
  vi.stubGlobal('indexedDB', new IDBFactory());
  await saveProject({ id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, documents: [],
    brief: { objective: 'Natural light', keep: [], avoid: [], successChecks: [], updatedAt: 1 } });
  const read = await readProjectContextV1({ projectId: 'project', expectedProjectRevision: 1, records: [], briefRevision: 1 });
  if (read.status !== 'current') throw new Error('Expected exact included project brief');
  const value = await fixture(read.manifest);
  value.coverage.approve(value.coverage.getReview()!.token);
  const contextDispatch = async (digest: string, action: () => boolean) => {
    const result = await withCurrentProjectContextV1(read.ticket, digest, action);
    return result.status === 'action-ran' && result.value === true;
  };
  return { ...value, contextDispatch };
}
beforeEach(() => { seams.available = true; seams.key.mockReset().mockResolvedValue(KEY); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
describe('admitted CP browser transport', () => {
  it('requires authoritative context dispatch and refuses deletion during key lookup without spending', async () => {
    const missing = await contextFixture(), fetcher = vi.fn(async () => response());
    expect(await runCreativePartnerBrowserTurnV1({ prepared: (await missing.prepare())!, coverage: missing.coverage, signal: new AbortController().signal, fetcher })).toEqual({ code: 'refused', reason: 'stale-context' });
    expect(seams.key).not.toHaveBeenCalled();
    const value = await contextFixture();
    seams.key.mockImplementationOnce(async () => { await deleteProject('project'); return KEY; });
    expect(await runCreativePartnerBrowserTurnV1({ prepared: (await value.prepare())!, coverage: value.coverage, contextDispatch: value.contextDispatch, signal: new AbortController().signal, fetcher })).toEqual({ code: 'refused', reason: 'stale-context' });
    expect(fetcher).not.toHaveBeenCalled();
    expect(value.coverage.port.getSnapshot().requestsSpent).toBe(0);
    expect(value.coverage.getLedger()[0]?.outcome).toBe('not-sent');
  });
  it('rechecks IDB immediately before dispatch and rejects Stop inside the synchronous tail', async () => {
    const first = await contextFixture(), fetcher = vi.fn(async () => response());
    const deleting = async (digest: string, action: () => boolean) => { await deleteProject('project'); return first.contextDispatch(digest, action); };
    expect((await runCreativePartnerBrowserTurnV1({ prepared: (await first.prepare())!, coverage: first.coverage, contextDispatch: deleting, signal: new AbortController().signal, fetcher })).code).toBe('refused');
    const second = await contextFixture();
    const stopping = (digest: string, action: () => boolean) => second.contextDispatch(digest, () => { second.coverage.port.revoke(); return action(); });
    expect(await runCreativePartnerBrowserTurnV1({ prepared: (await second.prepare())!, coverage: second.coverage, contextDispatch: stopping, signal: new AbortController().signal, fetcher })).toEqual({ code: 'refused', reason: 'cancelled' });
    expect(fetcher).not.toHaveBeenCalled();
    expect(first.coverage.port.getSnapshot().requestsSpent).toBe(0); expect(second.coverage.port.getSnapshot().requestsSpent).toBe(0);
  });
  it('starts fetch exactly once in the synchronous context transaction and preserves spend after its abort', async () => {
    const value = await contextFixture();
    const transaction = IDBDatabase.prototype.transaction;
    let active: IDBTransaction | undefined, inTail = false;
    vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (this: IDBDatabase, ...args: Parameters<IDBDatabase['transaction']>) {
      const tx = transaction.apply(this, args); if (tx.objectStoreNames.contains('creativeContinuity')) active = tx; return tx;
    });
    const fetcher = vi.fn(async () => { expect(inTail).toBe(true); return response(); });
    const aborting = (digest: string, action: () => boolean) => value.contextDispatch(digest, () => {
      inTail = true;
      const first = action(); expect(action()).toBe(false);
      active?.abort(); inTail = false; return first;
    });
    expect((await runCreativePartnerBrowserTurnV1({ prepared: (await value.prepare())!, coverage: value.coverage, contextDispatch: aborting, signal: new AbortController().signal, fetcher })).code).toBe('response');
    expect(fetcher).toHaveBeenCalledOnce();
    expect(value.coverage.port.getSnapshot().requestsSpent).toBe(1);
    expect(value.coverage.getLedger()[0]?.outcome).toBe('response-received');
  });
  it('closes an uninvoked tail and never refunds a request when the wrapper fails after starting it', async () => {
    const first = await contextFixture(), fetcher = vi.fn(async () => response());
    let late: (() => boolean) | undefined;
    const omitted = async (_digest: string, action: () => boolean) => { late = action; return true; };
    expect(await runCreativePartnerBrowserTurnV1({ prepared: (await first.prepare())!, coverage: first.coverage, contextDispatch: omitted, signal: new AbortController().signal, fetcher })).toEqual({ code: 'refused', reason: 'stale-context' });
    expect(late?.()).toBe(false); expect(fetcher).not.toHaveBeenCalled();
    expect(first.coverage.port.getSnapshot().requestsSpent).toBe(0);
    const second = await contextFixture();
    const failed = async (digest: string, action: () => boolean) => { await second.contextDispatch(digest, action); throw new Error('Context result lost after dispatch'); };
    expect((await runCreativePartnerBrowserTurnV1({ prepared: (await second.prepare())!, coverage: second.coverage, contextDispatch: failed, signal: new AbortController().signal, fetcher })).code).toBe('refused');
    expect(fetcher).toHaveBeenCalledOnce(); expect(second.coverage.port.getSnapshot().requestsSpent).toBe(1);
    expect(second.coverage.getLedger()[0]?.outcome).toBe('provider-request-failed');
    expect((fetcher.mock.calls[0] as unknown as [unknown, RequestInit])[1].signal?.aborted).toBe(true);
  });
  it('does not send before the exact review, then dispatches once without local identities on wire', async () => {
    const { coverage, prepare } = await fixture(); const fetcher = vi.fn(async () => response());
    const first = await prepare();
    expect((await runCreativePartnerBrowserTurnV1({ prepared: first!, coverage, signal: new AbortController().signal, fetcher })).code).toBe('refused');
    expect(fetcher).not.toHaveBeenCalled(); expect(seams.key).not.toHaveBeenCalled();
    coverage.approve(coverage.getReview()!.token);
    const prepared = (await prepare())!;
    const result = await requestCreativePartnerProviderV1(prepared, (value, signal) => runCreativePartnerBrowserTurnV1({ prepared: value, coverage, signal, fetcher }), new AbortController().signal);
    expect(result.code).toBe('proposed'); expect(fetcher).toHaveBeenCalledOnce();
    expect(coverage.port.getSnapshot().requestsSpent).toBe(1);
    const init = fetcher.mock.calls[0] as unknown as [unknown, RequestInit];
    expect(String(init[1].body)).not.toMatch(/document-1|assignment-1|sourceDigest|resourceGeneration|agreement-1/);
    expect(JSON.stringify(coverage.getLedger())).not.toContain(KEY);
    expect(JSON.stringify(coverage.getLedger())).not.toContain('Improve light');
  });
  it('rejects forged prepared objects, wrong PNG bytes and changed currentness after key lookup', async () => {
    const fixtureValue = await fixture(), { coverage, prepare, request, captures } = fixtureValue;
    coverage.approve(coverage.getReview()!.token); const prepared = (await prepare())!;
    const fetcher = vi.fn(async () => response());
    expect((await runCreativePartnerBrowserTurnV1({ prepared: { ...prepared }, coverage, signal: new AbortController().signal, fetcher })).code).toBe('refused');
    expect(await prepareCreativePartnerProviderRequestV1({ ...request, images: [{ ...request.images[0], digest: 'f'.repeat(64) }] }, captures, new AbortController().signal)).toBeNull();
    seams.key.mockImplementationOnce(async () => { fixtureValue.stale(); return KEY; });
    expect(await runCreativePartnerBrowserTurnV1({ prepared, coverage, signal: new AbortController().signal, fetcher })).toEqual({ code: 'refused', reason: 'stale-request' });
    expect(fetcher).not.toHaveBeenCalled(); expect(coverage.port.getSnapshot().requestsSpent).toBe(0);
  });
  it('counts invalid replies and unavailable-network failures without refund', async () => {
    const { coverage, prepare } = await fixture(); coverage.approve(coverage.getReview()!.token);
    const prepared = (await prepare())!;
    const result = await requestCreativePartnerProviderV1(prepared, (value, signal) => runCreativePartnerBrowserTurnV1({ prepared: value, coverage, signal, fetcher: async () => response('request-1', 99999) }), new AbortController().signal);
    expect(result).toEqual({ code: 'refused', reason: 'invalid-response' }); expect(coverage.port.getSnapshot().requestsSpent).toBe(1);
    expect(coverage.getLedger()[0]?.outcome).toBe('invalid-response');
    const other = await fixture(); other.coverage.approve(other.coverage.getReview()!.token);
    expect((await runCreativePartnerBrowserTurnV1({ prepared: (await other.prepare())!, coverage: other.coverage, signal: new AbortController().signal, fetcher: async () => { throw new Error('sensitive provider error'); } })).code).toBe('refused');
    expect(other.coverage.port.getSnapshot().requestsSpent).toBe(1);
  });
  it('settles timeout even when fetch ignores abort and leaves a late response inert', async () => {
    const { coverage, prepare } = await fixture(); coverage.approve(coverage.getReview()!.token);
    const prepared = (await prepare())!;
    let release!: (value: Response) => void;
    const fetcher = vi.fn(() => new Promise<Response>(resolve => { release = resolve; }));
    const running = runCreativePartnerBrowserTurnV1({ prepared, coverage, signal: new AbortController().signal, fetcher, timeoutMs: 20 });
    expect(await running).toEqual({ code: 'refused', reason: 'timeout' });
    expect(fetcher).toHaveBeenCalledOnce(); expect(coverage.port.getSnapshot().requestsSpent).toBe(1);
    expect(coverage.port.getSnapshot().activeMillisecondsSpent).toBeGreaterThan(0);
    release(response()); await Promise.resolve();
    expect(coverage.getLedger()[0]?.outcome).toBe('timeout');
  });
  it('names a spent allowance as exhausted and an uncovered request as a permission problem', async () => {
    const { coverage, prepare, request, captures } = await fixture(); coverage.approve(coverage.getReview()!.token);
    const fetcher = vi.fn(async () => response());
    // Four of six requests spent leaves exactly the two CP0 §7 holds back for checking and
    // revision, so this proposal cannot be reserved. That is the allowance, not a permission the
    // person could grant, and calling it `permission-required` invites a sharing review that
    // would authorize a request this transport had just refused.
    for (let index = 0; index < 4; index++) {
      const token = coverage.reserve({ ...request, requestId: `spent-${index}` }, 'd'.repeat(64))!;
      coverage.beginDispatch(token); coverage.settle(token, 'completed');
    }
    expect(await runCreativePartnerBrowserTurnV1({ prepared: (await prepare())!, coverage, signal: new AbortController().signal, fetcher }))
      .toEqual({ code: 'refused', reason: 'allowance-exhausted' });
    expect(fetcher).not.toHaveBeenCalled(); expect(seams.key).not.toHaveBeenCalled();
    expect(coverage.port.getSnapshot().requestsSpent).toBe(4);

    // Words the agreement never selected stay a permission answer, with the allowance untouched.
    const other = await fixture(); other.coverage.approve(other.coverage.getReview()!.token);
    const uncovered = await prepareCreativePartnerProviderRequestV1({ ...other.request, requestId: 'uncovered',
      text: 'Words never reviewed', clauses: [{ clauseId: 'clause-1', text: 'Words never reviewed' }] }, other.captures, new AbortController().signal);
    expect(await runCreativePartnerBrowserTurnV1({ prepared: uncovered!, coverage: other.coverage, signal: new AbortController().signal, fetcher }))
      .toEqual({ code: 'refused', reason: 'permission-required' });
    expect(fetcher).not.toHaveBeenCalled();
    expect(other.coverage.port.getSnapshot().requestsSpent).toBe(0);
    expect(captures).toHaveLength(1);
  });
  it('retains Stop spend, cancels pending work and refuses direct browser transport outside agentic', async () => {
    const { coverage, prepare } = await fixture(); coverage.approve(coverage.getReview()!.token);
    const prepared = (await prepare())!; const fetcher = vi.fn(async () => { coverage.port.revoke(); return response(); });
    expect(await runCreativePartnerBrowserTurnV1({ prepared, coverage, signal: new AbortController().signal, fetcher })).toEqual({ code: 'refused', reason: 'cancelled' });
    expect(coverage.port.getSnapshot().requestsSpent).toBe(1);
    seams.available = false; seams.key.mockClear();
    expect(await runCreativePartnerBrowserTurnV1({ prepared, coverage, signal: new AbortController().signal, fetcher })).toEqual({ code: 'refused', reason: 'provider-unavailable' });
    expect(seams.key).not.toHaveBeenCalled(); expect(fetcher).toHaveBeenCalledOnce();
  });
});
