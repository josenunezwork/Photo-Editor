import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { sha256Bytes } from '@/lib/automation/core/index';
import { AGENT_BROWSER_PROVIDER_GRANT_V1, digestAgentBrowserProviderGrantDescriptorV1, mintAgentBrowserProviderGrantV1, mintAgentBrowserProviderReviewTokenV1 } from '@/lib/automation/agent/trust/agentBrowserProviderConsent';
import type { CreativeCritiqueRequestV1, CreativePlanningRequestV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import type { CreativeBrowserProviderCaptureV1 } from '@/lib/automation/provider/creativeBrowserProviderAdmission';
import { createCreativePlannerHostV1 } from './creativePlannerHost';

const seams = vi.hoisted(() => ({ key: vi.fn(), available: true }));
vi.mock('@/lib/library/providerKeyStore', () => ({ getProviderKey: seams.key }));
vi.mock('@/lib/automation/provider/agentBrowserProviderTurn', async (original) => ({ ...await original<typeof import('@/lib/automation/provider/agentBrowserProviderTurn')>(), agentBrowserProviderTurnAvailable: () => seams.available }));
const SOURCE = { documentId: 'doc-1', revision: 1, generation: 1, resourceGeneration: 1, snapshotId: 'snapshot-1' };
const proposal = { version: 'creative-candidates-v1', requestId: 'plan-1', candidates: [{ templateId: 'temperature-v1', temperaturePermille: 180 }, { templateId: 'exposure-v1', exposureMilliEv: 300 }] };
const reply = { version: 'creative-critique-v1', requestId: 'review-1', judgments: [{ clauseId: 'natural', verdict: 'tradeoff', observation: 'The warmer plate may feel less natural' }] };
const response = (value: unknown, tool = 'creative_candidate_reply') => new Response(JSON.stringify({ output: [{ type: 'function_call', call_id: 'call-1', name: tool, arguments: JSON.stringify(value) }] }), { headers: { 'Content-Type': 'application/json' } });
const signal = () => new AbortController().signal;

async function fixture() {
  const png = encodeRgba8Png({ width: 2, height: 1, data: new Uint8Array([200, 100, 20, 255, 80, 150, 220, 255]) });
  const digest = await sha256Bytes(png), dataUrl = 'data:image/png;base64,' + Buffer.from(png).toString('base64');
  const request: CreativePlanningRequestV1 = { version: 'creative-planning-request-v1', mode: 'initial', requestId: 'plan-1', sessionId: 'session-1', source: SOURCE, referenceCandidateId: null, parentCandidateId: null, regionAcceptanceId: null, intentRevision: 1, sequence: 1, admissionDigest: 'admission-1', goal: 'A warm evening', allowedTemplates: ['temperature-v1', 'exposure-v1'], maxCandidates: 2, scope: 'whole-photo', images: [{ partId: 'current', role: 'current', candidateId: null, digest, width: 2, height: 1 }] };
  const captures: CreativeBrowserProviderCaptureV1[] = [{ partId: 'current', candidateId: null, source: SOURCE, dataUrl }];
  const descriptor = { version: AGENT_BROWSER_PROVIDER_GRANT_V1, grantDigest: '', runId: 'run-1', documentId: SOURCE.documentId, provider: 'openai' as const, maxTurns: 4 };
  descriptor.grantDigest = await digestAgentBrowserProviderGrantDescriptorV1(descriptor);
  const token = await mintAgentBrowserProviderReviewTokenV1({ descriptor });
  if (!token) throw new Error('fixture review failed');
  const providerGrant = mintAgentBrowserProviderGrantV1({ descriptor, trustedHumanReviewToken: token });
  if (!providerGrant) throw new Error('fixture grant failed');
  const reviewRequest: CreativeCritiqueRequestV1 = { version: 'creative-critique-request-v1', requestId: 'review-1', sessionId: request.sessionId, source: SOURCE, referenceCandidateId: 'ref-1', candidateId: 'candidate-1', intentRevision: 1, sequence: 2, admissionDigest: 'review-admission', clauses: [{ clauseId: 'natural', text: 'Keep colors natural' }], images: [{ partId: 'before', role: 'reference', candidateId: 'ref-1', digest, width: 2, height: 1 }, { partId: 'after', role: 'candidate', candidateId: 'candidate-1', digest, width: 2, height: 1 }] };
  let live = true, captureCurrent = true, throwCurrent = false;
  const common = { provider: 'openai' as const, runId: 'run-1', providerGrant, isCurrent: () => {
    if (throwCurrent) throw new Error('currentness failed');
    return live && captureCurrent;
  } };
  const onProposal = vi.fn(async () => true), onSelectCandidate = vi.fn(async () => true), onCritique = vi.fn();
  const host = createCreativePlannerHostV1({
    prepareDirections: async () => ({ ...common, request, captures }),
    prepareCritique: async () => ({ ...common, request: reviewRequest, captures: reviewRequest.images.map((part) => ({ partId: part.partId, candidateId: part.candidateId, source: SOURCE, dataUrl })) }),
    onProposal, onSelectCandidate, onCritique, retainedProposalIsCurrent: () => live,
  });
  return { host, request, dataUrl, onProposal, onSelectCandidate, onCritique, invalidate: () => { live = false; }, changeAuditionFrame: () => { captureCurrent = false; }, throwCurrent: () => { throwCurrent = true; } };
}
beforeEach(() => { seams.available = true; seams.key.mockReset().mockResolvedValue('test-only-creative-fixture-key'); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('planner presentation host through the real admitted browser runner', () => {
  it('prepares exact sharing without reading credentials or dispatching', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => response(proposal)); vi.stubGlobal('fetch', fetcher);
    const f = await fixture(), review = await f.host.prepareDirections(signal());
    expect(review?.images).toEqual([{ partId: 'current', dataUrl: f.dataUrl }]);
    expect(review?.review.request).toEqual(f.request);
    expect(seams.key).not.toHaveBeenCalled(); expect(fetcher).not.toHaveBeenCalled();
    f.host.dispose();
  });
  it('spends one explicit turn, retains its proposal, and selects only a valid request/index', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => response(proposal)); vi.stubGlobal('fetch', fetcher);
    const f = await fixture(), review = await f.host.prepareDirections(signal());
    if (!review) throw new Error('fixture review missing');
    expect(await f.host.send(review, signal())).toEqual({ code: 'proposed', proposal });
    expect(f.onProposal).toHaveBeenCalledWith(f.request, proposal);
    expect(await f.host.select('plan-1', 1, signal())).toBe(true);
    expect(f.onSelectCandidate).toHaveBeenCalledWith('plan-1', 1, expect.any(AbortSignal));
    expect(await f.host.select('other-plan', 0, signal())).toBe(false);
    expect(await f.host.select('plan-1', 3, signal())).toBe(false);
    expect(await f.host.send(review, signal())).toEqual({ code: 'refused', reason: 'invalid-request' });
    expect(fetcher).toHaveBeenCalledTimes(1); f.host.dispose();
  });
  it('retains A then B through own frame changes but refuses a changed original source', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => response(proposal)); vi.stubGlobal('fetch', fetcher);
    const f = await fixture(), review = await f.host.prepareDirections(signal());
    if (!review) throw new Error('fixture review missing');
    expect((await f.host.send(review, signal())).code).toBe('proposed');
    f.onSelectCandidate.mockImplementation(async () => { f.changeAuditionFrame(); return true; });
    expect(await f.host.select('plan-1', 0, signal())).toBe(true);
    expect(await f.host.select('plan-1', 1, signal())).toBe(true);
    f.invalidate();
    expect(await f.host.select('plan-1', 0, signal())).toBe(false);
    expect(f.onSelectCandidate).toHaveBeenCalledTimes(2);
    expect(fetcher).toHaveBeenCalledTimes(1); f.host.dispose();
  });
  it('rejects stale sharing before key access and leaves selection unavailable', async () => {
    const fetcher = vi.fn<typeof fetch>(); vi.stubGlobal('fetch', fetcher);
    const f = await fixture(), review = await f.host.prepareDirections(signal());
    if (!review) throw new Error('fixture review missing');
    f.invalidate();
    expect(await f.host.send(review, signal())).toEqual({ code: 'refused', reason: 'stale-request' });
    expect(fetcher).not.toHaveBeenCalled(); expect(seams.key).not.toHaveBeenCalled();
    expect(await f.host.select('plan-1', 0, signal())).toBe(false); f.host.dispose();
  });
  it('requires a separate explicit result review and keeps the retained direction selectable', async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementationOnce(async () => response(proposal)).mockImplementationOnce(async () => response(reply, 'creative_critique_reply')); vi.stubGlobal('fetch', fetcher);
    const f = await fixture(), first = await f.host.prepareDirections(signal());
    if (!first) throw new Error('fixture review missing');
    await f.host.send(first, signal());
    const review = await f.host.prepareCritique(signal());
    if (!review) throw new Error('fixture critique missing');
    expect(review.review.request.images.map((part) => part.role)).toEqual(['reference', 'candidate']);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(await f.host.send(review, signal())).toEqual({ code: 'reviewed', reply });
    expect(f.onCritique).toHaveBeenCalledTimes(1);
    expect(await f.host.select('plan-1', 0, signal())).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(2); f.host.dispose();
  });
  it('revokes prepared reviews on cancel and refuses forged presentation objects', async () => {
    const fetcher = vi.fn<typeof fetch>(); vi.stubGlobal('fetch', fetcher);
    const f = await fixture(), review = await f.host.prepareDirections(signal());
    if (!review) throw new Error('fixture review missing');
    expect(await f.host.send({ ...review }, signal())).toEqual({ code: 'refused', reason: 'invalid-request' });
    f.host.cancel();
    expect(await f.host.send(review, signal())).toEqual({ code: 'refused', reason: 'invalid-request' });
    expect(fetcher).not.toHaveBeenCalled(); f.host.dispose();
  });
  it('refuses a throwing currentness callback without dispatching', async () => {
    const fetcher = vi.fn<typeof fetch>(); vi.stubGlobal('fetch', fetcher);
    const f = await fixture(), review = await f.host.prepareDirections(signal());
    if (!review) throw new Error('fixture review missing');
    f.throwCurrent();
    expect(await f.host.send(review, signal())).toEqual({ code: 'refused', reason: 'stale-request' });
    expect(fetcher).not.toHaveBeenCalled();
    f.host.dispose();
  });
  it.each([
    ['cancellation', (host: Awaited<ReturnType<typeof fixture>>['host']) => host.cancel()],
    ['disposal', (host: Awaited<ReturnType<typeof fixture>>['host']) => host.dispose()],
  ])('does not retain a proposal when %s happens during its reentrant callback', async (_name, interrupt) => {
    const fetcher = vi.fn<typeof fetch>(async () => response(proposal)); vi.stubGlobal('fetch', fetcher);
    const f = await fixture(), review = await f.host.prepareDirections(signal());
    if (!review) throw new Error('fixture review missing');
    let resolve!: (value: boolean) => void;
    f.onProposal.mockImplementation(() => new Promise((done) => { resolve = done; }));
    const pending = f.host.send(review, signal());
    await vi.waitFor(() => expect(f.onProposal).toHaveBeenCalledOnce());
    interrupt(f.host);
    resolve(true);
    expect(await pending).toEqual({ code: 'refused', reason: 'stale-request' });
    expect(await f.host.select('plan-1', 0, signal())).toBe(false);
    f.host.dispose();
  });
  it('keeps a reentrant successor admission active after the first proposal becomes stale', async () => {
    let secondResolve!: (value: Response) => void;
    const fetcher = vi.fn<typeof fetch>()
      .mockImplementationOnce(async () => response(proposal))
      .mockImplementationOnce(() => new Promise((done) => { secondResolve = done; }));
    vi.stubGlobal('fetch', fetcher);
    const f = await fixture(), firstReview = await f.host.prepareDirections(signal());
    if (!firstReview) throw new Error('fixture review missing');
    let successor: Promise<unknown> | null = null;
    f.onProposal.mockImplementationOnce(async () => {
      const next = await f.host.prepareDirections(signal());
      if (!next) return false;
      successor = f.host.send(next, signal());
      await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
      return true;
    });
    expect(await f.host.send(firstReview, signal())).toEqual({ code: 'refused', reason: 'stale-request' });
    expect(successor).not.toBeNull();
    secondResolve(response(proposal));
    expect(await successor).toEqual({ code: 'proposed', proposal });
    expect(await f.host.select('plan-1', 0, signal())).toBe(true);
    f.host.dispose();
  });
  it('removes the caller abort listener after cancellation settles an ignored provider', async () => {
    let resolve!: (value: Response) => void;
    const fetcher = vi.fn<typeof fetch>(() => new Promise((done) => { resolve = done; })); vi.stubGlobal('fetch', fetcher);
    const f = await fixture(), review = await f.host.prepareDirections(signal()), caller = new AbortController();
    if (!review) throw new Error('fixture review missing');
    const remove = vi.spyOn(caller.signal, 'removeEventListener');
    const pending = f.host.send(review, caller.signal);
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
    caller.abort();
    expect(await pending).toEqual({ code: 'refused', reason: 'cancelled' });
    expect(remove).toHaveBeenCalledWith('abort', expect.any(Function));
    resolve(response(proposal));
    f.host.dispose();
  });
  it('settles an ignored provider during an explicit critique cancellation', async () => {
    let resolve!: (value: Response) => void;
    const fetcher = vi.fn<typeof fetch>(() => new Promise((done) => { resolve = done; })); vi.stubGlobal('fetch', fetcher);
    const f = await fixture(), review = await f.host.prepareCritique(signal()), caller = new AbortController();
    if (!review) throw new Error('fixture critique missing');
    const pending = f.host.send(review, caller.signal);
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
    caller.abort();
    expect(await pending).toEqual({ code: 'refused', reason: 'cancelled' });
    expect(f.onCritique).not.toHaveBeenCalled();
    resolve(response(reply, 'creative_critique_reply'));
    f.host.dispose();
  });
});
