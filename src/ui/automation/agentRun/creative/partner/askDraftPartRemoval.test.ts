import { describe, expect, it } from 'vitest';
import { createCreativeAssignmentCoordinatorV1 } from '@/automationRuntime/creativePartner/assignmentCoordinator';
import { createCreativeAssignmentDraftV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';
import { creativeAssignmentAttemptFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentOperationV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentStagePortsV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import { interpretCreativeAssignmentLocallyV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { askDraftPartRemovalWords, askDraftParts } from './askDraftParts';

type RenderRequest = Parameters<CreativeAssignmentStagePortsV1['render']>[0];

/** One photo's Ask conversation through the real coordinator and the real on-device reading. */
function conversation() {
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
      interpret: async request => interpretCreativeAssignmentLocallyV1(request),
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
  const graph = () => view().currentDraft?.graph ?? null;
  const parts = () => askDraftParts(graph());
  return {
    graph, names: () => parts().map(part => part.name),
    lastRemoval: () => askDraftPartRemovalWords(graph(), parts(), parts().length - 1, coordinator.host.previewLocalWords!),
    async say(text: string) {
      const before = view().viewRevision;
      const sent = coordinator.client.dispatch({ type: 'submit', text, context: view().inputContext });
      if (sent.code !== 'accepted') throw new Error(`${text}: ${sent.code}`);
      const done = () => view().viewRevision > before && ['idle', 'awaiting-choice', 'failed'].includes(view().execution);
      if (!done()) await new Promise<void>(resolve => {
        const stop = coordinator.client.subscribe(() => { if (done()) { stop(); resolve(); } });
      });
    },
  };
}

describe('taking the last part out of a draft', () => {
  it.each([
    [['brighter and lift the shadows'], 'Undo the shadows'],
    [['make it warmer, brighter and lift the shadows'], 'Undo the shadows'],
    [['make it warmer', 'brighten it', 'lift the shadows'], 'Undo that'],
    [['make it warmer', 'brighten it and lift the shadows'], 'Undo the shadows'],
  ])('%j: "%s" leaves every other part as it was', async (requests, words) => {
    const ask = conversation();
    for (const text of requests) await ask.say(text);
    const names = ask.names();
    expect(names.length).toBeGreaterThan(1);
    expect(ask.lastRemoval()).toBe(words);
    await ask.say(words);
    expect(ask.names()).toEqual(names.slice(0, -1));
  });

  it('offers no words that would take out a change of the same name somewhere else in the photo', () => {
    const base = { version: 'creative-assignment-graph-v1' as const, sourceDigest: 'a'.repeat(64), regions: [], protection: null };
    const brighter = (instanceId: string, scope: CreativeAssignmentOperationV1['scope']) =>
      ({ kind: 'exposure', exposureMilliEv: 300, instanceId, scope }) as CreativeAssignmentOperationV1;
    const whole = brighter('whole', { kind: 'whole-photo' }), area = brighter('area', { kind: 'region', regionId: 'area-1' });
    const graph = { ...base, operations: [whole, area] };
    const removal = (left: CreativeAssignmentOperationV1) => askDraftPartRemovalWords(graph, askDraftParts(graph), 1, () => ({ ...base, operations: [left] }));
    expect(askDraftParts(graph).map(part => part.name)).toEqual(['Brighter', 'Brighter']);
    expect(removal(area)).toBeNull();
    expect(removal(whole)).toBe('Undo that');
  });

  it('offers no words that quietly drop part of another change', () => {
    const base = { version: 'creative-assignment-graph-v1' as const, sourceDigest: 'a'.repeat(64), regions: [], protection: null };
    const scope = { kind: 'whole-photo' as const };
    const ranges = { kind: 'color-range', instanceId: 'ranges', scope, redsSaturationPermille: 300, bluesSaturationPermille: 100 };
    const grain = { kind: 'film-grain', instanceId: 'grain', scope, grainPermille: 200 };
    const graph = { ...base, operations: [ranges, grain] as unknown as CreativeAssignmentOperationV1[] };
    const removal = (left: object) => askDraftPartRemovalWords(graph, askDraftParts(graph), 1,
      () => ({ ...base, operations: [left] as unknown as CreativeAssignmentOperationV1[] }));
    expect(removal({ ...ranges, bluesSaturationPermille: 0 })).toBeNull();
    expect(removal(ranges)).toBe('Undo that');
  });

  it.each([
    ['brighten it and reduce noise', ['Brighter', 'Reduced noise']],
    ['brighten it and crop to square', ['Brighter', 'Cropped']],
    ['brighter and recover highlights and lift the shadows', ['Brighter', 'Shadows +35%', 'Highlights −35%']],
  ])('%j: no words take out the last part alone', async (request, names) => {
    const ask = conversation();
    await ask.say(request);
    expect(ask.names()).toEqual(names);
    expect(ask.lastRemoval()).toBeNull();
  });
});
