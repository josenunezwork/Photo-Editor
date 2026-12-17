import { beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { sha256Bytes } from '@/lib/automation/core/index';
import { runCreativePartnerBrowserTurnV1 } from '@/lib/automation/provider/creativePartnerBrowserTurn';
import { AGENT_BROWSER_PROVIDER_MODELS_V1 } from '@/lib/automation/provider/agentBrowserProviderTurn';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1 } from './assignmentFixtures';
import type { CreativeAssignmentStagePortsV1, CreativeAssignmentStageRequestV1 } from './assignmentPorts';
import type { CreativeAssignmentRefusalV1 } from './assignmentTypes';
import { createCreativePartnerProviderStagesV1 } from './providerStageComposition';
import { createCreativeAssignmentDraftV1 } from './assignmentCanonical';
const seams = vi.hoisted(() => ({ key: vi.fn() }));
vi.mock('@/lib/library/providerKeyStore', () => ({ getProviderKey: seams.key }));
vi.mock('@/lib/automation/provider/agentBrowserProviderTurn', async original => ({ ...await original<typeof import('@/lib/automation/provider/agentBrowserProviderTurn')>(), agentBrowserProviderTurnAvailable: () => true }));
beforeEach(() => seams.key.mockReset().mockResolvedValue(['cp', 'stage', 'test', 'credential'].join('-')));
async function fixture(twoCandidates = false) {
  const png = encodeRgba8Png({ width: 1, height: 1, data: new Uint8Array([120, 110, 100, 255]) });
  const digest = await sha256Bytes(png);
  let captureId = 0, live = true;
  const captureRefusals = new Map<string, CreativeAssignmentRefusalV1>();
  const request: CreativeAssignmentStageRequestV1 = { attempt: { ...creativeAssignmentAttemptFixtureV1(), origin: 'model' },
    brief: creativeAssignmentBriefFixtureV1(), graph: { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), operations: [], regions: [], protection: null },
    currentDraft: null, scope: { kind: 'whole-photo' } };
  const local: CreativeAssignmentStagePortsV1 = {
    observe: vi.fn<CreativeAssignmentStagePortsV1['observe']>(async value => ({ code: 'observed', source: value.attempt.source })),
    interpret: vi.fn<CreativeAssignmentStagePortsV1['interpret']>(async value => ({ code: 'interpreted', brief: value.brief, graph: value.graph })),
    propose: vi.fn<CreativeAssignmentStagePortsV1['propose']>(async () => ({ code: 'refused', reason: 'unsupported' })),
    render: vi.fn<CreativeAssignmentStagePortsV1['render']>(async value => ({ code: 'draft-ready', draft: value.draft,
      frame: { frameId: 'frame-' + value.draft.branchId, branchId: value.draft.branchId, graphDigest: value.draft.graphDigest, attempt: value.attempt, renderGeneration: 1, quality: 'exact' }, evidence: [] })),
    showRetained: vi.fn<NonNullable<CreativeAssignmentStagePortsV1['showRetained']>>(async value => ({ code: 'draft-ready', draft: value.draft,
      frame: { ...value.frame, frameId: value.frame.frameId + '-shown', renderGeneration: value.frame.renderGeneration + 1 }, evidence: [] })),
    evaluate: vi.fn<CreativeAssignmentStagePortsV1['evaluate']>(async () => ({ code: 'refused', reason: 'unsupported' })), dismissPreview: vi.fn(), release: vi.fn(),
  };
  const fetcher = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { tools: Array<{ name: string; parameters: { properties: {
      requestId: { enum: string[] }; judgments: { items: { properties: { inspectedPartIds: { items: { enum: string[] } } } } };
    } } }> };
    const tool = body.tools[0]!; const requestId = tool.parameters.properties.requestId.enum[0];
    const reply = tool.name === 'creative_partner_review'
      ? { version: 'creative-partner-semantic-review-v1', requestId, judgments: [{ clauseId: 'clause-1', verdict: 'supports', inspectedPartIds: tool.parameters.properties.judgments.items.properties.inspectedPartIds.items.enum, observation: 'The requested adjustment is visible.' }] }
      : { version: 'creative-partner-proposal-v1', requestId, candidates: [{ operations: [{ kind: 'temperature', temperaturePermille: 180, tintPermille: 0 }] }, ...(twoCandidates ? [{ operations: [{ kind: 'temperature', temperaturePermille: 80, tintPermille: 0 }] }] : [])] };
    return new Response(JSON.stringify({ output: [{ type: 'function_call', call_id: 'call-1', name: tool.name, arguments: JSON.stringify(reply) }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  });
  const evaluate = vi.fn(async (value: Parameters<CreativeAssignmentStagePortsV1['evaluate']>[0]) => ({ code: 'evaluated' as const, evaluation: { disposition: 'present' as const, branchId: value.draft.branchId, clauseIds: ['clause-1'], evidence: value.evidence } }));
  const helper = createCreativePartnerProviderStagesV1({ localStages: local,
    host: { sourceIsCovered: () => live, recipientIsCurrent: () => true, attemptIsCurrent: () => live, contextIsCurrent: () => live },
    capture: async (value, role, frame) => { const refusal = captureRefusals.get(role);
      if (refusal) return { code: 'refused' as const, reason: refusal };
      const partId = `part-${++captureId}`; return {
      part: { partId, role, source: { ...value.attempt.source }, branchId: role === 'derived' ? frame?.branchId ?? value.currentDraft?.branchId ?? 'candidate' : 'reference-branch', frameId: role === 'derived' ? frame?.frameId ?? 'current-frame' : 'reference-frame', digest, width: 1, height: 1, bytes: png.length },
      capture: { partId, dataUrl: 'data:image/png;base64,' + btoa(String.fromCharCode(...png)) }, isCurrent: () => live,
    }; },
    transport: value => runCreativePartnerBrowserTurnV1({ ...value, fetcher }),
    applyOperations: (value, operations, instanceIds) => ({ ...value.graph, operations: operations.map((operation, index) => ({ ...operation, instanceId: instanceIds[index]!, scope: value.scope })) }),
    evaluateModel: evaluate, onCoverageChanged: vi.fn(),
  });
  const approve = async () => { const review = await helper.prepareSharing(request, { provider: 'openai', model: AGENT_BROWSER_PROVIDER_MODELS_V1.openai }, new AbortController().signal); if ('code' in review) throw new Error(review.reason); expect(helper.approveSharing(review.token)).toBe(true); };
  return { request, helper, fetcher, local, evaluate, approve, stale() { live = false; },
    refuseCapture(role: 'original' | 'reference' | 'derived', reason: CreativeAssignmentRefusalV1) { captureRefusals.set(role, reason); } };
}
const signal = () => new AbortController().signal;
/** The clause ids each dispatched prompt actually carried, in dispatch order. */
function dispatchedClauseIds(fetcher: { mock: { calls: readonly (readonly unknown[])[] } }): readonly (readonly [string, readonly string[]])[] {
  const envelope = 'Edit instruction:\n';
  return fetcher.mock.calls.map(call => {
    const body = JSON.parse(String((call[1] as RequestInit).body)) as Readonly<{ input: readonly Readonly<{ content: readonly Readonly<{ type: string; text?: string }>[] }>[] }>;
    const part = body.input[0]!.content.find(item => item.type === 'input_text' && item.text?.startsWith(`${envelope}{`));
    const prompt = JSON.parse(part!.text!.slice(envelope.length)) as Readonly<{ purpose: string; clauses: readonly Readonly<{ clauseId: string }>[] }>;
    return [prompt.purpose, prompt.clauses.map(clause => clause.clauseId)] as const;
  });
}
describe('CP07 actual stage composition', () => {
  it('offers only CP2 operations when a brief carries a local finishing effect', async () => {
    const { helper, request } = await fixture();
    const carried = { ...request.brief.clauses[0]!, clauseId: 'local-finish', operation: { kind: 'sepia' as const, sepiaPermille: 700 } };
    const review = await helper.prepareSharing({ ...request, brief: { ...request.brief, clauses: [...request.brief.clauses, carried] } },
      { provider: 'openai', model: AGENT_BROWSER_PROVIDER_MODELS_V1.openai }, signal());
    expect(review).toMatchObject({ scope: { operations: ['temperature'] } });
  });

  it('prepares local intent on the model route before sharing without creating or spending allowance', async () => {
    const { helper, request, local, fetcher, stale } = await fixture();
    expect((await helper.stages.observe(request, signal())).code).toBe('observed');
    expect((await helper.stages.interpret({ ...request, text: request.brief.originalText }, signal())).code).toBe('interpreted');
    expect(local.observe).toHaveBeenCalledOnce(); expect(local.interpret).toHaveBeenCalledOnce();
    expect(helper.coverage.getSnapshot()).toMatchObject({ status: 'none', requestsSpent: 0, activeMillisecondsSpent: 0 });
    expect(fetcher).not.toHaveBeenCalled();
    expect((await helper.stages.propose(request, signal())).code).toBe('refused');
    stale();
    expect((await helper.stages.observe(request, signal())).code).toBe('refused');
    expect(local.observe).toHaveBeenCalledOnce();
  });
  it('forwards exact retained native display without any model allowance and rejects mismatched source', async () => {
    const { helper, request, local, fetcher, stale } = await fixture();
    const draft = (await createCreativeAssignmentDraftV1({ assignmentId: request.attempt.assignmentId, branchId: 'retained', parentBranchId: null, intentRevision: request.attempt.intentRevision, graph: request.graph }))!;
    const frame = { frameId: 'retained-frame', branchId: draft.branchId, graphDigest: draft.graphDigest, attempt: request.attempt, renderGeneration: 1, quality: 'exact' as const };
    const result = await helper.stages.showRetained!({ ...request, draft, frame }, signal());
    expect(result.code).toBe('draft-ready');
    expect(local.showRetained).toHaveBeenCalledOnce();
    expect(helper.coverage.getSnapshot()).toMatchObject({ status: 'none', requestsSpent: 0, modelAttemptsSpent: 0, activeMillisecondsSpent: 0 });
    expect(fetcher).not.toHaveBeenCalled();
    const changed = { ...request, attempt: { ...request.attempt, source: { ...request.attempt.source, revision: request.attempt.source.revision + 1 } } };
    expect((await helper.stages.showRetained!({ ...changed, draft, frame }, signal())).code).toBe('refused');
    stale(); expect((await helper.stages.showRetained!({ ...request, draft, frame }, signal())).code).toBe('refused');
    expect(local.showRetained).toHaveBeenCalledOnce();
  });
  it('separates review and route selection from execution, preserving local routing', async () => {
    const { helper, request, fetcher, local, approve } = await fixture();
    await approve(); expect(fetcher).not.toHaveBeenCalled(); expect(helper.getOrigin()).toBe('local');
    helper.setRoute('model'); expect(fetcher).not.toHaveBeenCalled(); expect(helper.getOrigin()).toBe('model');
    expect((await helper.stages.propose({ ...request, attempt: { ...request.attempt, origin: 'local' } }, signal())).code).toBe('refused');
    expect(local.propose).toHaveBeenCalledOnce(); expect(fetcher).not.toHaveBeenCalled();
    expect(helper.coverage.getSnapshot().requestsSpent).toBe(0);
  });
  it('joins initial proposal, counted native render and exact before/after review under one ledger', async () => {
    const { helper, request, fetcher, evaluate, approve } = await fixture(); await approve();
    const proposed = await helper.stages.propose(request, signal()); expect(proposed.code).toBe('proposed'); if (proposed.code !== 'proposed') return;
    const draft = proposed.drafts[0]!;
    const rendered = await helper.stages.render({ ...request, draft }, signal()); expect(rendered.code).toBe('draft-ready'); if (rendered.code !== 'draft-ready') return;
    expect((await helper.stages.evaluate({ ...request, ...rendered, draft }, signal())).code).toBe('evaluated');
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(helper.coverage.getSnapshot()).toMatchObject({ requestsSpent: 2, modelAttemptsSpent: 1, automaticRevisionsSpent: 0 });
    const semantic = (evaluate.mock.calls[0] as unknown as [unknown, { code: string; request: { frameId: string; images: Array<{ role: string }> } }])[1];
    expect(semantic.code).toBe('received'); expect(semantic.request.frameId).toBe(rendered.frame.frameId);
    expect(semantic.request.images.map(part => part.role)).toEqual(['reference', 'derived']);
  });
  it('names the refused review instead of reporting an unavailable model, and spends nothing for it', async () => {
    const { helper, request, fetcher, evaluate, approve, refuseCapture } = await fixture(); await approve();
    const proposed = await helper.stages.propose(request, signal()); if (proposed.code !== 'proposed') throw new Error('proposal');
    const draft = proposed.drafts[0]!;
    const rendered = await helper.stages.render({ ...request, draft }, signal()); if (rendered.code !== 'draft-ready') throw new Error('render');
    // The before/after pair is what a review is; refusing its reference is a specific missing-evidence
    // reason, not an unreachable provider. Collapsing it would read as an unevaluated pass.
    refuseCapture('reference', 'proof-unavailable');
    expect(await helper.stages.evaluate({ ...request, ...rendered, draft }, signal())).toEqual({ code: 'refused', reason: 'proof-unavailable' });
    expect(evaluate).not.toHaveBeenCalled();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(helper.coverage.getSnapshot()).toMatchObject({ requestsSpent: 1, modelAttemptsSpent: 1 });
  });
  it('still reports an unreachable model as unavailable, keeping the dispatched request charged', async () => {
    const { helper, request, fetcher, evaluate, approve } = await fixture(); await approve();
    const proposed = await helper.stages.propose(request, signal()); if (proposed.code !== 'proposed') throw new Error('proposal');
    const draft = proposed.drafts[0]!;
    const rendered = await helper.stages.render({ ...request, draft }, signal()); if (rendered.code !== 'draft-ready') throw new Error('render');
    fetcher.mockImplementationOnce(async () => { throw new Error('the network is unreachable'); });
    expect((await helper.stages.evaluate({ ...request, ...rendered, draft }, signal())).code).toBe('evaluated');
    expect(evaluate).toHaveBeenCalledOnce();
    expect((evaluate.mock.calls[0] as unknown as [unknown, { code: string }])[1]).toEqual({ code: 'unavailable' });
    // Charge at transport start: an unanswered request is spent, never refunded or retried.
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(helper.coverage.getSnapshot()).toMatchObject({ requestsSpent: 2, modelAttemptsSpent: 1 });
  });
  /**
   * CP1 §5 and CP0 §35 as amended (R101/R102): the brief's canonical list holds sixteen clauses so
   * that unmet clauses carried in from earlier submissions stay listed, while a dispatched request
   * carries at most eight — the ones one submission asked for. Sending the whole list refuses the
   * request before it is ever prepared, taking the proposal and its review down with it.
   */
  it('dispatches only the clauses this submission is answerable for when earlier ones are carried', async () => {
    const { helper, request, fetcher, evaluate } = await fixture();
    const current = request.brief.clauses[0]!;
    const carried = Array.from({ length: 8 }, (_, index) => ({ ...current, clauseId: `carried-${index}`,
      wording: `An earlier request this workflow cannot execute ${index}`, operation: null,
      support: 'unsupported' as const, assessment: 'unserved' as const }));
    const submission = { ...request, brief: { ...request.brief, clauses: [...carried, current] },
      carriedUnmetClauseIds: carried.map(clause => clause.clauseId) };
    const review = await helper.prepareSharing(submission, { provider: 'openai', model: AGENT_BROWSER_PROVIDER_MODELS_V1.openai }, new AbortController().signal);
    if ('code' in review) throw new Error(review.reason);
    expect(helper.approveSharing(review.token)).toBe(true);
    const proposed = await helper.stages.propose(submission, signal());
    expect(proposed.code).toBe('proposed'); if (proposed.code !== 'proposed') return;
    const draft = proposed.drafts[0]!;
    const rendered = await helper.stages.render({ ...submission, draft }, signal());
    expect(rendered.code).toBe('draft-ready'); if (rendered.code !== 'draft-ready') return;
    expect((await helper.stages.evaluate({ ...submission, ...rendered, draft }, signal())).code).toBe('evaluated');
    expect(dispatchedClauseIds(fetcher)).toEqual([['proposal', ['clause-1']], ['review', ['clause-1']]]);
    // The review descriptor CP08 correlates against carries the same subset, so the two cannot
    // disagree about which clauses this submission put to the model.
    const semantic = (evaluate.mock.calls[0] as unknown as [unknown, { request: { clauses: readonly Readonly<{ clauseId: string }>[] } }])[1];
    expect(semantic.request.clauses.map(clause => clause.clauseId)).toEqual(['clause-1']);
    expect(helper.coverage.getSnapshot()).toMatchObject({ requestsSpent: 2, modelAttemptsSpent: 1, automaticRevisionsSpent: 0 });
  });
  /**
   * R112. The same brief, with the carried clauses being ones the workflow already executed:
   * nothing in it is unmet, so the runtime's carried-unmet set is empty and subtracting it returns
   * all nine clauses — one more than a dispatched request may carry, so the wire refused the whole
   * submission for work the person had already had. The interpretation states the subset instead,
   * and it is bounded at eight because it is stated where that budget is spent.
   */
  it('dispatches this submission alone when the clauses carried into it are ones it already executed', async () => {
    const { helper, request, fetcher, evaluate } = await fixture();
    const current = request.brief.clauses[0]!;
    const carried = Array.from({ length: 8 }, (_, index) => ({ ...current, clauseId: `executed-${index}`,
      wording: `An earlier request this workflow already made ${index}`,
      support: 'executable' as const, assessment: 'mechanically-verified' as const }));
    const submission = { ...request, brief: { ...request.brief, clauses: [...carried, current] },
      carriedUnmetClauseIds: [], submittedClauseIds: [current.clauseId] };
    const review = await helper.prepareSharing(submission, { provider: 'openai', model: AGENT_BROWSER_PROVIDER_MODELS_V1.openai }, new AbortController().signal);
    if ('code' in review) throw new Error(review.reason);
    expect(helper.approveSharing(review.token)).toBe(true);
    const proposed = await helper.stages.propose(submission, signal());
    expect(proposed.code).toBe('proposed'); if (proposed.code !== 'proposed') return;
    const draft = proposed.drafts[0]!;
    const rendered = await helper.stages.render({ ...submission, draft }, signal());
    expect(rendered.code).toBe('draft-ready'); if (rendered.code !== 'draft-ready') return;
    expect((await helper.stages.evaluate({ ...submission, ...rendered, draft }, signal())).code).toBe('evaluated');
    expect(dispatchedClauseIds(fetcher)).toEqual([['proposal', ['clause-1']], ['review', ['clause-1']]]);
    const semantic = (evaluate.mock.calls[0] as unknown as [unknown, { request: { clauses: readonly Readonly<{ clauseId: string }>[] } }])[1];
    expect(semantic.request.clauses.map(clause => clause.clauseId)).toEqual(['clause-1']);
  });

  /**
   * A stated set that is larger than one submission may carry is not a submitted set; the reader
   * ignores it and the carried subtraction the host also supplied stands. Both channels are read
   * here so the bound is the only thing separating the two answers.
   */
  it('ignores a stated set over the submission budget and keeps the subtraction the host supplied', async () => {
    const { helper, request, fetcher } = await fixture();
    const current = request.brief.clauses[0]!;
    const extra = Array.from({ length: 8 }, (_, index) => ({ ...current, clauseId: `extra-${index}`,
      wording: `Another part of this same request ${index}`, support: 'unsupported' as const, assessment: 'unserved' as const }));
    const carried = { ...current, clauseId: 'carried-0', wording: 'An earlier request this workflow cannot execute',
      operation: null, support: 'unsupported' as const, assessment: 'unserved' as const };
    const clauses = [carried, current, ...extra];
    const submission = { ...request, brief: { ...request.brief, clauses },
      carriedUnmetClauseIds: [carried.clauseId, ...extra.slice(0, 1).map(clause => clause.clauseId)],
      submittedClauseIds: clauses.slice(1).map(clause => clause.clauseId) };
    expect(submission.submittedClauseIds).toHaveLength(9);
    const review = await helper.prepareSharing(submission, { provider: 'openai', model: AGENT_BROWSER_PROVIDER_MODELS_V1.openai }, new AbortController().signal);
    if ('code' in review) throw new Error(review.reason);
    expect(helper.approveSharing(review.token)).toBe(true);
    const proposed = await helper.stages.propose(submission, signal());
    expect(proposed.code).toBe('proposed');
    expect(dispatchedClauseIds(fetcher)).toEqual([['proposal', ['clause-1', ...extra.slice(1).map(clause => clause.clauseId)]]]);
  });

  it('states which clauses a submission asked for, preferring the interpretation\u2019s own statement', async () => {
    const { helper, request, local } = await fixture();
    const base = { ...request, text: request.brief.originalText };
    // A composed interpretation states nothing of its own — CP12 context clauses join a submission
    // after the compiler has run — so the composition reads the fact off the two briefs instead.
    const joined = { ...base.brief.clauses[0]!, clauseId: 'context-1', wording: 'A saved direction this project keeps' };
    vi.mocked(local.interpret).mockImplementationOnce(async value => ({ code: 'interpreted', graph: value.graph,
      brief: { ...value.brief, clauses: [...value.brief.clauses, joined] } }));
    expect(await helper.stages.interpret(base, signal())).toMatchObject({ code: 'interpreted', submittedClauseIds: ['context-1'] });
    // An interpretation that states its own set keeps it, whatever the two briefs look like.
    const stated = { code: 'interpreted' as const, graph: base.graph, brief: base.brief, submittedClauseIds: ['clause-1'] };
    vi.mocked(local.interpret).mockImplementationOnce(async () => stated);
    expect(await helper.stages.interpret(base, signal())).toMatchObject({ submittedClauseIds: ['clause-1'] });
  });

  it('answers the preflight for the request a propose stage will actually reserve', async () => {
    const { helper, request, approve } = await fixture(); await approve();
    for (let index = 0; index < 4; index++) expect((await helper.stages.propose(request, signal())).code).toBe('proposed');
    expect(helper.coverage.getSnapshot()).toMatchObject({ requestsSpent: 4, requestsLimit: 6 });
    // CP0 §7 holds the last two requests back for checking and revision. The runtime sees only this
    // port, so an `admitted` here is what raises a sharing review the allowance cannot then fund.
    expect(helper.coverage.admit(request.attempt, 'propose')).toEqual({ code: 'refused', reason: 'allowance-exhausted' });
    // And the exact admission agrees: the request is never prepared, and nothing is spent for it.
    expect((await helper.stages.propose(request, signal())).code).toBe('refused');
    // Checking work already produced remains fundable, so that stage stays admitted.
    expect(helper.coverage.admit(request.attempt, 'evaluate')).toEqual({ code: 'admitted' });
    expect(helper.coverage.getSnapshot().requestsSpent).toBe(4);
  });
  it('charges a model revision request and its render exactly once, refusing a second revision', async () => {
    const { helper, request, approve } = await fixture(); await approve();
    const revision = await helper.proposeRevision(request, signal()); expect(revision.code).toBe('proposed'); if (revision.code !== 'proposed') return;
    const draft = revision.drafts[0]!;
    expect(await helper.hasDispatchedRevision(draft, request.attempt)).toBe(true);
    expect(await helper.hasDispatchedRevision({ ...draft, branchId: 'not-dispatched' }, request.attempt)).toBe(false);
    expect(await helper.hasDispatchedRevision({ ...draft, graph: { ...draft.graph, operations: [] } }, request.attempt)).toBe(false);
    expect(await helper.hasDispatchedRevision(draft, { ...request.attempt, workEpoch: request.attempt.workEpoch + 1 })).toBe(false);
    helper.coverage.revoke(); expect(await helper.hasDispatchedRevision(draft, request.attempt)).toBe(false);
    helper.coverage.continue(request.attempt.source);
    expect(helper.coverage.getSnapshot().automaticRevisionsSpent).toBe(1);
    expect((await helper.stages.render({ ...request, draft }, signal())).code).toBe('draft-ready');
    expect(await helper.hasDispatchedRevision(draft, request.attempt)).toBe(false);
    expect(helper.coverage.getSnapshot()).toMatchObject({ requestsSpent: 1, modelAttemptsSpent: 1, automaticRevisionsSpent: 1 });
    expect((await helper.proposeRevision(request, signal())).code).toBe('refused');
    expect(helper.coverage.getSnapshot().requestsSpent).toBe(1);
  });
  it('lets a proven native render outlive its stage, its signal and Stop, until the runtime releases it', async () => {
    const { helper, request, local, approve } = await fixture(true); await approve();
    const proposed = await helper.stages.propose(request, signal()); if (proposed.code !== 'proposed') throw new Error('proposal');
    expect(proposed.drafts).toHaveLength(2);
    const lent: AbortSignal[] = [];
    vi.mocked(local.render).mockImplementation(async (value, renderSignal) => { lent.push(renderSignal);
      return { code: 'draft-ready', draft: value.draft, evidence: [],
        frame: { frameId: 'frame-' + value.draft.branchId, branchId: value.draft.branchId, graphDigest: value.draft.graphDigest, attempt: value.attempt, renderGeneration: 1, quality: 'exact' } }; });
    const first = new AbortController(), second = new AbortController();
    expect((await helper.stages.render({ ...request, attempt: { ...request.attempt, attemptId: 'render-first' }, draft: proposed.drafts[0]! }, first.signal)).code).toBe('draft-ready');
    expect((await helper.stages.render({ ...request, attempt: { ...request.attempt, attemptId: 'render-second' }, draft: proposed.drafts[1]! }, second.signal)).code).toBe('draft-ready');
    // The native host is told to release a preview lease, its displayed frame and its installed
    // resources by aborting this signal. A stage that merely finished must not say that: the
    // review, Keep and every later stage read exactly that product.
    expect(lent.map(item => item.aborted)).toEqual([false, false]);
    // Stop aborts the assignment's own stage signal and revokes the allowance. CP0 §5 keeps the
    // last settled view through both, so neither says "release that preview".
    first.abort();
    helper.coverage.revoke();
    expect(lent.map(item => item.aborted)).toEqual([false, false]);
    // The runtime decides when a candidate is finished with, and that release does reach the host.
    helper.stages.release({ ...request.attempt, attemptId: 'render-first' });
    expect(vi.mocked(local.release).mock.calls.map(call => call[0].attemptId)).toEqual(['render-first']);
    expect(lent.map(item => item.aborted)).toEqual([true, false]);
    // So does disposal, for anything the runtime never released.
    helper.dispose();
    expect(lent.map(item => item.aborted)).toEqual([true, true]);
  });
  it('charges deterministic revision without inventing another provider request', async () => {
    const { helper, request, fetcher, approve } = await fixture(); await approve();
    const draft = (await createCreativeAssignmentDraftV1({ assignmentId: request.attempt.assignmentId, branchId: 'local-revision', parentBranchId: null, intentRevision: request.attempt.intentRevision, graph: request.graph }))!;
    expect((await helper.renderRevision({ ...request, draft }, signal())).code).toBe('draft-ready');
    expect(fetcher).not.toHaveBeenCalled();
    expect(helper.coverage.getSnapshot()).toMatchObject({ requestsSpent: 0, modelAttemptsSpent: 1, automaticRevisionsSpent: 1 });
  });
  it('retains accounting across replacement review and cannot Continue into pending sharing', async () => {
    const { helper, request, approve } = await fixture(); await approve(); await helper.stages.propose(request, signal());
    const old = helper.coverage.getSnapshot();
    const review = await helper.prepareSharing({ ...request, brief: { ...request.brief, originalText: 'A changed reviewed goal' } }, { provider: 'openai', model: AGENT_BROWSER_PROVIDER_MODELS_V1.openai }, signal());
    expect('code' in review).toBe(false);
    expect(helper.coverage.continue(request.attempt.source).code).toBe('refused');
    if ('code' in review) return;
    expect(helper.approveSharing(review.token)).toBe(true);
    expect(helper.coverage.getSnapshot()).toMatchObject({ requestsSpent: 1, expiresAt: old.expiresAt });
  });

  it('preserves the exact pending review and its images when replacement scope is invalid', async () => {
    const { helper, request } = await fixture();
    const recipient = { provider: 'openai' as const, model: AGENT_BROWSER_PROVIDER_MODELS_V1.openai };
    await helper.prepareSharing(request, recipient, signal());
    const before = helper.getSharingReview()!;
    const replacement = await helper.prepareSharing({ ...request, brief: { ...request.brief, clauses: [] } }, recipient, signal());
    expect(replacement).toEqual({ code: 'refused', reason: 'invalid-input' });
    const after = helper.getSharingReview()!;
    expect(after.review.token).toBe(before.review.token);
    expect(after.review.scope).toEqual(before.review.scope);
    expect(after.images).toEqual(before.images);
    expect(helper.approveSharing(after.review.token)).toBe(true);
  });
});

it('admits a coordinator-owned alternative attempt within the same work and counts failed rendering', async () => {
  const { helper, request, local, approve } = await fixture(); await approve();
  const proposed = await helper.stages.propose(request, signal()); if (proposed.code !== 'proposed') throw new Error('proposal');
  vi.mocked(local.render).mockResolvedValueOnce({ code: 'refused', reason: 'capacity' });
  const attempt = { ...request.attempt, attemptId: 'alternative-attempt' };
  expect(await helper.stages.render({ ...request, attempt, draft: proposed.drafts[0]! }, signal())).toEqual({ code: 'refused', reason: 'capacity' });
  expect(helper.coverage.getSnapshot()).toMatchObject({ modelAttemptsSpent: 1, requestsSpent: 1 });
  expect((await helper.stages.render({ ...request, attempt, draft: proposed.drafts[0]! }, signal())).code).toBe('refused');
  expect(local.render).toHaveBeenCalledOnce();
});

it('releasing a failed alternative leaves its sibling available for the next counted native render', async () => {
  const { helper, request, local, approve } = await fixture(true); await approve();
  const proposed = await helper.stages.propose(request, signal()); if (proposed.code !== 'proposed') throw new Error('proposal');
  expect(proposed.drafts).toHaveLength(2);
  const first = { ...request.attempt, attemptId: 'alternative-first' }, second = { ...request.attempt, attemptId: 'alternative-second' };
  vi.mocked(local.render).mockResolvedValueOnce({ code: 'refused', reason: 'capacity' });
  expect((await helper.stages.render({ ...request, attempt: first, draft: proposed.drafts[0]! }, signal())).code).toBe('refused');
  helper.stages.release(first);
  expect((await helper.stages.render({ ...request, attempt: second, draft: proposed.drafts[1]! }, signal())).code).toBe('draft-ready');
  expect(helper.coverage.getSnapshot()).toMatchObject({ requestsSpent: 1, modelAttemptsSpent: 2 });
});

it('a further sharing review supersedes preparation without tearing down the retained native draft', async () => {
  const { helper, request, local, approve } = await fixture(); await approve();
  let renderSignal: AbortSignal | null = null;
  vi.mocked(local.render).mockImplementationOnce(async (value, activeSignal) => { renderSignal = activeSignal;
    return { code: 'draft-ready', draft: value.draft, evidence: [],
      frame: { frameId: `frame-${value.draft.branchId}`, branchId: value.draft.branchId, graphDigest: value.draft.graphDigest,
        attempt: value.attempt, renderGeneration: 1, quality: 'exact' } }; });
  const proposed = await helper.stages.propose(request, signal()); if (proposed.code !== 'proposed') throw new Error('proposal');
  const draft = proposed.drafts[0]!;
  expect((await helper.stages.render({ ...request, draft }, signal())).code).toBe('draft-ready');
  const held = renderSignal as unknown as AbortSignal;
  expect(held.aborted).toBe(false);

  // A correction needs revised coverage, and reviewing it must not destroy the checked draft that
  // correction is about to be applied to: the live preview, its displayed frame and its resources
  // are a settled product, not a stage still in flight.
  const review = await helper.prepareSharing({ ...request, brief: { ...request.brief, originalText: 'A little less of that' } },
    { provider: 'openai', model: AGENT_BROWSER_PROVIDER_MODELS_V1.openai }, signal());
  expect('code' in review).toBe(false);
  expect(held.aborted).toBe(false);
  if ('code' in review) return;
  expect(helper.approveSharing(review.token)).toBe(true);
  expect(held.aborted).toBe(false);

  // CP0 §5: Stop and a cancelled sharing review revoke the allowance's live execution handles, and
  // the retained draft is not one of them — it is the last settled view Continue works from.
  helper.coverage.revoke();
  expect(held.aborted).toBe(false);
  expect(helper.coverage.getSnapshot()).toMatchObject({ status: 'revoked', requestsSpent: 1, modelAttemptsSpent: 1 });

  // Disposal is what actually releases it: the product is retained, not immortal.
  helper.dispose();
  expect(held.aborted).toBe(true);
});

it('Stop aborts the render still in flight while the settled draft before it stays displayed', async () => {
  const { helper, request, local, approve } = await fixture(); await approve();
  const signals: AbortSignal[] = [];
  const ready = (value: Parameters<CreativeAssignmentStagePortsV1['render']>[0]) => ({ code: 'draft-ready' as const, draft: value.draft, evidence: [],
    frame: { frameId: `frame-${value.draft.branchId}`, branchId: value.draft.branchId, graphDigest: value.draft.graphDigest,
      attempt: value.attempt, renderGeneration: 1, quality: 'exact' as const } });
  let releaseSecond: () => void = () => undefined;
  vi.mocked(local.render)
    .mockImplementationOnce(async (value, activeSignal) => { signals.push(activeSignal); return ready(value); })
    .mockImplementationOnce(async (value, activeSignal) => { signals.push(activeSignal);
      await new Promise<void>(resolve => { releaseSecond = resolve; }); return ready(value); });

  const first = await helper.stages.propose(request, signal()); if (first.code !== 'proposed') throw new Error('proposal');
  expect((await helper.stages.render({ ...request, draft: first.drafts[0]! }, signal())).code).toBe('draft-ready');
  const second = await helper.stages.propose(request, signal()); if (second.code !== 'proposed') throw new Error('proposal');
  const running = helper.stages.render({ ...request, draft: second.drafts[0]! }, signal());
  await vi.waitFor(() => expect(signals).toHaveLength(2));

  helper.coverage.revoke();
  // Cancellable work is aborted; the product of the stage that already settled is not.
  expect(signals[1]!.aborted).toBe(true);
  expect(signals[0]!.aborted).toBe(false);
  expect((await running).code).toBe('refused');
  releaseSecond();
  // Both attempts are still charged: Stop revokes handles, it does not refund.
  expect(helper.coverage.getSnapshot()).toMatchObject({ status: 'revoked', requestsSpent: 2, modelAttemptsSpent: 2 });
});
