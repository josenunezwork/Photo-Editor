import { describe, expect, it } from 'vitest';
import { analysePhotoStatistics } from './photoStatistics';
import { createCreativeAssignmentCoordinatorV1 } from '@/automationRuntime/creativePartner/assignmentCoordinator';
import { createCreativeAssignmentDraftV1 } from './assignmentCanonical';
import { creativeAssignmentAttemptFixtureV1 } from './assignmentFixtures';
import type { CreativeAssignmentStagePortsV1 } from './assignmentPorts';
import { interpretCreativeAssignmentLocallyV1 } from './intentCompiler';

type RenderRequest = Parameters<CreativeAssignmentStagePortsV1['render']>[0];
const TEXTURED = analysePhotoStatistics(new Uint8Array(Array.from({ length: 400 }, (_, i) => {
  const v = 40 + (i * 37) % 170;
  return [v, v - 8, v - 16, 255];
}).flat()));

/** One Ask conversation through the real coordinator, with instant native stages. */
function conversation(photoStatistics: ReturnType<typeof analysePhotoStatistics> = null) {
  const source = creativeAssignmentAttemptFixtureV1().source;
  let branch = 0;
  const prepared = (request: RenderRequest) => ({ code: 'draft-ready' as const, draft: request.draft,
    frame: { frameId: `frame-${request.attempt.attemptId}`, branchId: request.draft.branchId, graphDigest: request.draft.graphDigest,
      attempt: request.attempt, renderGeneration: request.attempt.source.rendererGeneration, quality: 'exact' as const },
    evidence: [{ evidenceId: `proof-${request.attempt.attemptId}`, clauseIds: [], channel: 'mechanical' as const, kind: 'whole-photo-exact' as const,
      status: 'proven' as const, proofDigest: 'd'.repeat(64), reason: null,
      binding: { attempt: request.attempt, branchId: request.draft.branchId, graphDigest: request.draft.graphDigest, frameId: `frame-${request.attempt.attemptId}`,
        renderGeneration: request.attempt.source.rendererGeneration, quality: 'exact' as const, contextManifestDigest: null } }] });
  const coordinator = createCreativeAssignmentCoordinatorV1({
    sessionId: 'session-1', assignmentId: 'assignment-1', source,
    graph: { version: 'creative-assignment-graph-v1', sourceDigest: source.sourceDigest, operations: [], regions: [], protection: null },
    coverage: {
      getSnapshot: () => ({ allowanceId: null, status: 'none', requestsSpent: 0, requestsLimit: 0, modelAttemptsSpent: 0, modelAttemptsLimit: 0,
        automaticRevisionsSpent: 0, automaticRevisionsLimit: 0, activeMillisecondsSpent: 0, activeMillisecondsLimit: 0, expiresAt: null }),
      admit: () => ({ code: 'admitted' }), revoke: () => undefined, continue: () => ({ code: 'covered' }),
    },
    stages: {
      observe: async request => ({ code: 'observed', source: request.attempt.source }),
      interpret: async request => interpretCreativeAssignmentLocallyV1({ ...request, photoStatistics }),
      propose: async request => {
        const draft = await createCreativeAssignmentDraftV1({ assignmentId: request.attempt.assignmentId, branchId: `branch-${++branch}`,
          parentBranchId: request.attempt.parentBranchId, intentRevision: request.attempt.intentRevision, graph: request.graph });
        return draft ? { code: 'proposed', drafts: [draft] } : { code: 'refused', reason: 'invalid-input' };
      },
      render: async request => prepared(request), showRetained: async request => prepared(request),
      evaluate: async request => ({ code: 'evaluated', evaluation: { disposition: 'present', branchId: request.draft.branchId, clauseIds: [], evidence: request.evidence } }),
      release: () => undefined, dismissPreview: () => undefined,
    },
  });
  const view = () => coordinator.client.getView();
  const say = async (text: string) => {
    const before = view().viewRevision;
    const sent = coordinator.client.dispatch({ type: 'submit', text, context: view().inputContext });
    if (sent.code !== 'accepted') throw new Error(`${text}: ${sent.code}`);
    const done = () => view().viewRevision > before && ['idle', 'awaiting-choice', 'failed'].includes(view().execution);
    if (!done()) await new Promise<void>(resolve => {
      const stop = coordinator.client.subscribe(() => { if (done()) { stop(); resolve(); } });
    });
    return view();
  };
  return { say, view, preview: (text: string) => coordinator.host.previewLocalWords!(text), operations: () => view().currentDraft?.graph.operations ?? [] };
}

describe('reading words without running them', () => {
  it.each([
    [['brighten it', 'make it warmer'], 'undo that'],
    [['brighten it and make it warmer'], 'undo that'],
    [['brighten it and lift the shadows'], 'undo the shadows'],
  ])('%j, then "%s": the reading is what sending leaves, and changes nothing', async (first, words) => {
    const ask = conversation(TEXTURED);
    for (const text of first) await ask.say(text);
    const before = ask.view();
    const read = ask.preview(words);
    expect(ask.view()).toBe(before);
    await ask.say(words);
    expect(read?.operations).toEqual(ask.operations());
  });

  it('leaves a draft usable after a change is taken back by name', async () => {
    const ask = conversation(TEXTURED);
    await ask.say('brighten it and lift the shadows');
    const { keep } = ask.view().actions, { presentation } = ask.view();
    await ask.say('undo the shadows');
    expect(ask.view()).toMatchObject({ presentation, actions: { keep } });
    await ask.say('warmer');
    expect(ask.view().strength).not.toBeNull();
    expect(ask.operations().map(operation => operation.kind)).toContain('temperature');
  });
});
