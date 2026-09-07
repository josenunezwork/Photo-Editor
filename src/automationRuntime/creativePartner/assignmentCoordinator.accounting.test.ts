import { beforeEach, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { sha256Bytes } from '@/lib/automation/core/index';
import { runCreativePartnerBrowserTurnV1 } from '@/lib/automation/provider/creativePartnerBrowserTurn';
import { AGENT_BROWSER_PROVIDER_MODELS_V1 } from '@/lib/automation/provider/agentBrowserProviderTurn';
import { creativeAssignmentSourceFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { interpretCreativeAssignmentForModelV1, interpretCreativeAssignmentLocallyV1, applyCreativeAssignmentOperationValuesV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { createCreativePartnerProviderStagesV1 } from '@/lib/automation/agent/creativePartner/providerStageComposition';
import type { CreativeAssignmentControllerV1, CreativeAssignmentStagePortsV1, CreativeAssignmentStageRequestV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import { evaluateCreativeAssignmentModelV1 } from '@/lib/automation/agent/creativePartner/assignmentSemanticReview';
import { createCreativeAssignmentCoordinatorV1 } from './assignmentCoordinator';
const seams = vi.hoisted(() => ({ key: vi.fn() }));
vi.mock('@/lib/library/providerKeyStore', () => ({ getProviderKey: seams.key }));
vi.mock('@/lib/automation/provider/agentBrowserProviderTurn', async original => ({ ...await original<typeof import('@/lib/automation/provider/agentBrowserProviderTurn')>(), agentBrowserProviderTurnAvailable: () => true }));
beforeEach(() => seams.key.mockReset().mockResolvedValue(['cp', 'coordinator', 'synthetic', 'credential'].join('-')));

it.each([{ revise: false, mode: 'collaborate' }, { revise: true, mode: 'guide' }, { revise: true, mode: 'collaborate' }, { revise: true, mode: 'finish-draft' }] as const)('joins actual interpreter and bounded revision ($revise, $mode) without charging lifecycle actions', async ({ revise, mode }) => {
  const source = creativeAssignmentSourceFixtureV1();
  const png = encodeRgba8Png({ width: 1, height: 1, data: new Uint8Array([120, 110, 100, 255]) });
  const digest = await sha256Bytes(png);
  let controller: CreativeAssignmentControllerV1 | null = null;
  let sharingRequest: CreativeAssignmentStageRequestV1 | null = null;
  let captureId = 0;
  let proposalCount = 0;
  let reviewCount = 0;
  const local: CreativeAssignmentStagePortsV1 = {
    observe: async request => ({ code: 'observed', source: request.attempt.source }),
    interpret: async request => interpretCreativeAssignmentLocallyV1(request),
    propose: async () => ({ code: 'refused', reason: 'unsupported' }),
    render: async request => {
      const frame = { frameId: `frame-${request.draft.branchId}`, branchId: request.draft.branchId,
        graphDigest: request.draft.graphDigest, attempt: request.attempt, renderGeneration: 1, quality: 'exact' as const };
      return { code: 'draft-ready', draft: request.draft, frame, evidence: [{ evidenceId: `proof-${frame.frameId}`,
        binding: { attempt: request.attempt, branchId: frame.branchId, graphDigest: frame.graphDigest, frameId: frame.frameId,
          renderGeneration: 1, quality: 'exact', contextManifestDigest: null }, clauseIds: [], channel: 'mechanical',
        kind: 'whole-photo-exact', status: 'proven', proofDigest: 'd'.repeat(64), reason: null }] };
    },
    evaluate: async () => ({ code: 'refused', reason: 'unsupported' }), dismissPreview: vi.fn(), release: vi.fn(),
  };
  const fetcher = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { tools: Array<{ name: string; parameters: { properties: {
      requestId: { enum: string[] }; judgments: { items: { properties: { clauseId: { enum: string[] }; inspectedPartIds: { items: { enum: string[] } } } } };
    } } }> };
    const tool = body.tools[0]!; const requestId = tool.parameters.properties.requestId.enum[0];
    if (tool.name === 'creative_partner_review') reviewCount += 1; else proposalCount += 1;
    const reply = tool.name === 'creative_partner_review'
      ? { version: 'creative-partner-semantic-review-v1', requestId, judgments: [{ clauseId: tool.parameters.properties.judgments.items.properties.clauseId.enum[0], verdict: revise && reviewCount === 1 ? 'uncertain' : 'supports',
        inspectedPartIds: tool.parameters.properties.judgments.items.properties.inspectedPartIds.items.enum, observation: 'A bounded synthetic observation.' }] }
      : { version: 'creative-partner-proposal-v1', requestId, candidates: [{ operations: [{ kind: 'temperature', temperaturePermille: proposalCount > 1 ? 250 : 180, tintPermille: 0 }] }] };
    return new Response(JSON.stringify({ output: [{ type: 'function_call', call_id: 'call-1', name: tool.name, arguments: JSON.stringify(reply) }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } });
  });
  const helper = createCreativePartnerProviderStagesV1({ localStages: local, interpretModel: async request => interpretCreativeAssignmentForModelV1(request),
    host: { sourceIsCovered: () => true, attemptIsCurrent: attempt => {
      const view = controller?.client.getView();
      return view?.inputContext?.workEpoch === attempt.workEpoch && view.execution !== 'stopped' && view.execution !== 'stopping';
    }, contextIsCurrent: () => true },
    capture: async (request, role, frame) => { const partId = `part-${++captureId}`; return {
      part: { partId, role, source: { ...request.attempt.source }, branchId: frame?.branchId ?? 'reference-branch',
        frameId: frame?.frameId ?? 'reference-frame', digest, width: 1, height: 1, bytes: png.length },
      capture: { partId, dataUrl: 'data:image/png;base64,' + btoa(String.fromCharCode(...png)) }, isCurrent: () => true,
    }; },
    transport: request => runCreativePartnerBrowserTurnV1({ ...request, fetcher }),
    applyOperations: applyCreativeAssignmentOperationValuesV1,
    evaluateModel: evaluateCreativeAssignmentModelV1,
    onCoverageChanged: () => controller?.host.notify({ type: 'coverage-changed', allowance: helper.coverage.getSnapshot() }),
  });
  helper.setRoute('model');
  controller = createCreativeAssignmentCoordinatorV1({ sessionId: 'session-1', assignmentId: 'assignment-1', source,
    graph: { version: 'creative-assignment-graph-v1', sourceDigest: source.sourceDigest, operations: [], regions: [], protection: null },
    stages: helper.stages, coverage: helper.coverage, getOrigin: helper.getOrigin, proposeRevision: helper.proposeRevision,
    renderRevision: helper.renderRevision, hasDispatchedRevision: helper.hasDispatchedRevision,
    admitRevision: () => ({ capability: 'admitted', protection: 'compatible' }), onSharingNeeded: request => { sharingRequest = request; } });
  controller.client.dispatch({ type: 'set-involvement', involvement: mode });
  controller.client.dispatch({ type: 'submit', text: revise ? 'Make it warmer' : 'Set temperature to 0.18', context: null });
  await vi.waitFor(() => expect(sharingRequest).not.toBeNull());
  expect(fetcher).not.toHaveBeenCalled();
  expect(sharingRequest!.brief.clauses[0]!.acceptanceMethod).toBe(revise ? 'semantic-advisory' : 'mechanical');
  expect(sharingRequest!.graph.operations).toEqual([]);
  const review = await helper.prepareSharing(sharingRequest!, { provider: 'openai', model: AGENT_BROWSER_PROVIDER_MODELS_V1.openai }, new AbortController().signal);
  if ('code' in review) throw new Error(review.reason);
  expect(helper.approveSharing(review.token)).toBe(true);
  expect(fetcher).not.toHaveBeenCalled();
  expect(controller.client.dispatch({ type: 'continue' }).code).toBe('accepted');
  await vi.waitFor(() => expect(controller!.client.getView().currentDraft).not.toBeNull());
  if (mode === 'guide') {
    await vi.waitFor(() => expect(controller!.client.getView().decision?.kind).toBe('revision-choice'));
    const choice = controller.client.getView();
    expect(choice.allowance).toMatchObject({ requestsSpent: 3, modelAttemptsSpent: 1, automaticRevisionsSpent: 1 });
    controller.client.dispatch({ type: 'choose-direction', decisionId: choice.decision!.decisionId,
      branchId: choice.currentDraft!.branchId, context: choice.inputContext! });
  }
  await vi.waitFor(() => {
    expect(controller!.client.getView().allowance.requestsSpent).toBe(revise ? 4 : 2);
    expect(controller!.client.getView().execution).toBe('idle');
  });
  const view = controller.client.getView();
  expect(fetcher).toHaveBeenCalledTimes(revise ? 4 : 2);
  expect(view.allowance).toMatchObject({ requestsSpent: revise ? 4 : 2, modelAttemptsSpent: revise ? 2 : 1, automaticRevisionsSpent: revise ? 1 : 0 });
  const preparedReview = { reviewId: 'keep-review', branchId: view.currentDraft!.branchId, graphDigest: view.currentDraft!.graphDigest,
    source: view.source!, finalFrameId: view.displayedFrame!.frameId, proofDigests: ['d'.repeat(64)], destination: 'active-document' as const, count: 1 as const };
  controller.host.notify({ type: 'publication-review-prepared', review: preparedReview });
  controller.host.notify({ type: 'publication-started', reviewId: preparedReview.reviewId, branchId: preparedReview.branchId });
  controller.host.notify({ type: 'publication-settled', outcome: { code: 'committed', reviewId: preparedReview.reviewId,
    branchId: preparedReview.branchId, anchor: { currentSource: { ...source, sourceDigest: 'b'.repeat(64), revision: 1, historyEpoch: 1 },
      publicationId: 'publication-1', commandId: 'command-1', ownedGraphDigest: preparedReview.graphDigest } } });
  controller.client.dispatch({ type: 'stop' });
  controller.client.dispatch({ type: 'continue' });
  expect(controller.client.getView().allowance).toMatchObject({ requestsSpent: revise ? 4 : 2, modelAttemptsSpent: revise ? 2 : 1, automaticRevisionsSpent: revise ? 1 : 0 });
  expect(fetcher).toHaveBeenCalledTimes(revise ? 4 : 2);
  controller.host.dispose(); helper.dispose();
});

interface WirePromptV1 {
  readonly requestId: string;
  readonly purpose: 'proposal' | 'review' | 'revision';
  readonly text: string;
  readonly clauses: readonly Readonly<{ clauseId: string; text: string }>[];
}
interface WireBodyV1 {
  readonly input: readonly Readonly<{ content: readonly Readonly<{ type: string; text?: string }>[] }>[];
  readonly tools: readonly Readonly<{ name: string; parameters: { properties: {
    requestId: { enum: string[] };
    judgments: { items: { properties: { clauseId: { enum: string[] }; inspectedPartIds: { items: { enum: string[] } } } } };
  } } }>[];
}

/**
 * CP0 §7 and CP2 §5: a correction is new selected material. The reviewed agreement covers the words
 * it named, so a second submit with different wording needs a revised review before any request is
 * prepared — and that review renews nothing. This drives the real coordinator, the real coverage
 * ledger and the real transport; only the network fetch and the key read are seams.
 */
it('offers a revised sharing review for a correction, sends its own wording and never resets the spent allowance', async () => {
  const source = creativeAssignmentSourceFixtureV1();
  const png = encodeRgba8Png({ width: 1, height: 1, data: new Uint8Array([120, 110, 100, 255]) });
  const digest = await sha256Bytes(png);
  let controller: CreativeAssignmentControllerV1 | null = null;
  const sharingRequests: CreativeAssignmentStageRequestV1[] = [];
  const prompts: WirePromptV1[] = [];
  let captureId = 0;
  let proposalCount = 0;
  const local: CreativeAssignmentStagePortsV1 = {
    observe: async request => ({ code: 'observed', source: request.attempt.source }),
    interpret: async request => interpretCreativeAssignmentLocallyV1(request),
    propose: async () => ({ code: 'refused', reason: 'unsupported' }),
    render: async request => {
      const frame = { frameId: `frame-${request.draft.branchId}`, branchId: request.draft.branchId,
        graphDigest: request.draft.graphDigest, attempt: request.attempt, renderGeneration: 1, quality: 'exact' as const };
      return { code: 'draft-ready', draft: request.draft, frame, evidence: [{ evidenceId: `proof-${frame.frameId}`,
        binding: { attempt: request.attempt, branchId: frame.branchId, graphDigest: frame.graphDigest, frameId: frame.frameId,
          renderGeneration: 1, quality: 'exact', contextManifestDigest: null }, clauseIds: [], channel: 'mechanical',
        kind: 'whole-photo-exact', status: 'proven', proofDigest: 'd'.repeat(64), reason: null }] };
    },
    evaluate: async () => ({ code: 'refused', reason: 'unsupported' }), dismissPreview: vi.fn(), release: vi.fn(),
  };
  const fetcher = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as WireBodyV1;
    const envelope = 'Edit instruction:\n';
    const part = body.input[0]!.content.find(item => item.type === 'input_text' && item.text?.startsWith(`${envelope}{`));
    prompts.push(JSON.parse(part!.text!.slice(envelope.length)) as WirePromptV1);
    const tool = body.tools[0]!;
    const requestId = tool.parameters.properties.requestId.enum[0];
    const review = tool.name === 'creative_partner_review';
    if (!review) proposalCount += 1;
    const reply = review
      ? { version: 'creative-partner-semantic-review-v1', requestId, judgments: [{ clauseId: tool.parameters.properties.judgments.items.properties.clauseId.enum[0],
        verdict: 'supports', inspectedPartIds: tool.parameters.properties.judgments.items.properties.inspectedPartIds.items.enum,
        observation: 'A bounded synthetic observation.' }] }
      : { version: 'creative-partner-proposal-v1', requestId, candidates: [{ operations: [{ kind: 'temperature', temperaturePermille: proposalCount > 1 ? 100 : 180, tintPermille: 0 }] }] };
    return new Response(JSON.stringify({ output: [{ type: 'function_call', call_id: `call-${prompts.length}`, name: tool.name, arguments: JSON.stringify(reply) }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } });
  });
  const helper = createCreativePartnerProviderStagesV1({ localStages: local, interpretModel: async request => interpretCreativeAssignmentForModelV1(request),
    host: { sourceIsCovered: () => true, attemptIsCurrent: attempt => {
      const view = controller?.client.getView();
      return view?.inputContext?.workEpoch === attempt.workEpoch && view.execution !== 'stopped' && view.execution !== 'stopping';
    }, contextIsCurrent: () => true },
    capture: async (request, role, frame) => { const partId = `part-${++captureId}`; return {
      part: { partId, role, source: { ...request.attempt.source }, branchId: frame?.branchId ?? 'reference-branch',
        frameId: frame?.frameId ?? 'reference-frame', digest, width: 1, height: 1, bytes: png.length },
      capture: { partId, dataUrl: 'data:image/png;base64,' + btoa(String.fromCharCode(...png)) }, isCurrent: () => true,
    }; },
    transport: request => runCreativePartnerBrowserTurnV1({ ...request, fetcher }),
    applyOperations: applyCreativeAssignmentOperationValuesV1,
    evaluateModel: evaluateCreativeAssignmentModelV1,
    onCoverageChanged: () => controller?.host.notify({ type: 'coverage-changed', allowance: helper.coverage.getSnapshot() }),
  });
  helper.setRoute('model');
  controller = createCreativeAssignmentCoordinatorV1({ sessionId: 'session-1', assignmentId: 'assignment-1', source,
    graph: { version: 'creative-assignment-graph-v1', sourceDigest: source.sourceDigest, operations: [], regions: [], protection: null },
    stages: helper.stages, coverage: helper.coverage, getOrigin: helper.getOrigin, proposeRevision: helper.proposeRevision,
    renderRevision: helper.renderRevision, hasDispatchedRevision: helper.hasDispatchedRevision,
    admitRevision: () => ({ capability: 'admitted', protection: 'compatible' }), onSharingNeeded: request => { sharingRequests.push(request); } });
  const approve = async (index: number) => {
    const review = await helper.prepareSharing(sharingRequests[index]!, { provider: 'openai', model: AGENT_BROWSER_PROVIDER_MODELS_V1.openai }, new AbortController().signal);
    if ('code' in review) throw new Error(review.reason);
    expect(helper.approveSharing(review.token)).toBe(true);
    expect(controller!.client.dispatch({ type: 'continue' }).code).toBe('accepted');
    return review;
  };

  controller.client.dispatch({ type: 'submit', text: 'Make it warmer', context: null });
  await vi.waitFor(() => expect(sharingRequests).toHaveLength(1));
  await approve(0);
  await vi.waitFor(() => {
    expect(controller!.client.getView().execution).toBe('idle');
    expect(controller!.client.getView().currentDraft).not.toBeNull();
  });
  expect(prompts.map(prompt => prompt.purpose)).toEqual(['proposal', 'review']);
  expect(controller.client.getView().allowance).toMatchObject({ requestsSpent: 2, modelAttemptsSpent: 1 });
  const firstDraft = controller.client.getView().currentDraft;

  // The correction. Its words were never selected for sharing, so it must reach a fresh review.
  controller.client.dispatch({ type: 'submit', text: 'Make it a little less warm', context: controller.client.getView().inputContext });
  await vi.waitFor(() => expect(sharingRequests).toHaveLength(2));
  expect(prompts).toHaveLength(2);
  expect(controller.client.getView().decision?.kind).toBe('permission');
  expect(sharingRequests[1]!.brief.clauses.map(clause => clause.wording)).toEqual(['Make it a little less warm']);
  // Cancelling that review leaves the earlier checked draft and the spent counters exactly as they were.
  helper.cancelSharing();
  expect(controller.client.getView().currentDraft).toEqual(firstDraft);
  expect(controller.client.getView().allowance).toMatchObject({ requestsSpent: 2, modelAttemptsSpent: 1 });

  const revised = await approve(1);
  // The revised review names the correction's own words, and renews nothing.
  expect(revised.scope.selectedText).toEqual(['Make it a little less warm']);
  await vi.waitFor(() => {
    expect(controller!.client.getView().allowance.requestsSpent).toBe(4);
    expect(controller!.client.getView().currentDraft?.branchId).not.toBe(firstDraft?.branchId);
  });
  expect(prompts.map(prompt => prompt.purpose)).toEqual(['proposal', 'review', 'proposal', 'review']);
  // R50: every request of the correction carries the correction's own wording.
  expect(prompts.slice(2).map(prompt => prompt.text)).toEqual(['Make it a little less warm', 'Make it a little less warm']);
  expect(prompts.slice(0, 2).map(prompt => prompt.text)).toEqual(['Make it warmer', 'Make it warmer']);
  expect(new Set(prompts.map(prompt => prompt.requestId)).size).toBe(4);
  // The assignment's original wording is preserved as history, never re-sent as the instruction.
  expect(controller.client.getView().brief?.originalText).toBe('Make it warmer');
  // Pinned defect, outside this lane's ownership: CP08's `evaluateCreativeAssignmentModelV1`
  // correlates the dispatched descriptor with `sent.text === request.brief.originalText`, so a
  // correction's semantic review is discarded and its clause stays unjudged. Patch proposal:
  // scratchpad `proposals/model-route-coverage-assignmentSemanticReview.md`. This flips red — and
  // must then become 'visually-supported' — the moment that one-line correlation is repaired.
  expect(controller.client.getView().brief?.clauses.map(clause => clause.assessment)).toEqual(['needs-human-judgment']);
  expect(controller.client.getView().allowance).toMatchObject({ requestsSpent: 4, modelAttemptsSpent: 2, automaticRevisionsSpent: 0 });
  expect(fetcher).toHaveBeenCalledTimes(4);
  controller.host.dispose(); helper.dispose();
});
