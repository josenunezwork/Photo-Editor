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
