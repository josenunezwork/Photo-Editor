import { describe, expect, it, vi } from 'vitest';
import type { CreativeAssignmentStagePortsV1, CreativeAssignmentStageRequestV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type { ProjectContextMaterialV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1, creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { applyCreativeAssignmentContextV1 } from '@/lib/automation/agent/creativePartner/contextInfluence';
import { contextInfluenceCopy } from '@/lib/automation/agent/creativePartner/contextInfluenceCopy';
import { interpretCreativeAssignmentLocallyV1 } from '@/lib/automation/agent/creativePartner/intentCompiler';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { sha256Bytes } from '@/lib/automation/core/index';
import { createCreativePartnerProviderHostV1 } from './creativePartnerProviderHost';

const transport = vi.hoisted(() => vi.fn(async () => ({ code: 'refused', reason: 'provider-unavailable' })));
vi.mock('@/lib/automation/provider/creativePartnerBrowserTurn', () => ({ runCreativePartnerBrowserTurnV1: transport }));
vi.mock('@/lib/automation/provider/agentBrowserProviderTurn', async original => ({ ...await original<typeof import('@/lib/automation/provider/agentBrowserProviderTurn')>(), agentBrowserProviderTurnAvailable: () => true }));

async function fixture() {
  transport.mockClear();
  const request: CreativeAssignmentStageRequestV1 = { attempt: { ...creativeAssignmentAttemptFixtureV1(), origin: 'model' },
    brief: creativeAssignmentBriefFixtureV1(), graph: { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), operations: [], regions: [], protection: null },
    currentDraft: null, scope: { kind: 'whole-photo' } };
  let view = creativeAssignmentViewFixtureV1({ source: request.attempt.source, brief: request.brief, execution: 'idle',
    sessionId: request.attempt.sessionId, assignmentId: request.attempt.assignmentId,
    inputContext: { sourceDigest: request.attempt.source.sourceDigest, intentRevision: request.attempt.intentRevision, workEpoch: request.attempt.workEpoch, parentBranchId: null, decisionId: null } });
  const localStages: CreativeAssignmentStagePortsV1 = { observe: async value => ({ code: 'observed', source: value.attempt.source }),
    interpret: async value => ({ code: 'interpreted', brief: value.brief, graph: value.graph }),
    propose: async () => ({ code: 'refused', reason: 'unsupported' }), render: async () => ({ code: 'refused', reason: 'unsupported' }),
    evaluate: async () => ({ code: 'refused', reason: 'unsupported' }), release() {}, dismissPreview() {} };
  const png = encodeRgba8Png({ width: 1, height: 1, data: new Uint8Array([100, 80, 60, 255]) });
  const digest = await sha256Bytes(png);
  let live = true;
  const capture = vi.fn(async () => ({ part: { partId: 'original', role: 'original' as const, source: request.attempt.source,
    branchId: null, frameId: null, digest, width: 1, height: 1, bytes: png.length },
    capture: { partId: 'original', dataUrl: 'data:image/png;base64,' + btoa(String.fromCharCode(...png)) }, isCurrent: () => live }));
  const continued = vi.fn();
  const host = createCreativePartnerProviderHostV1({ localStages, capture, getAssignment: () => view, isCurrent: () => live,
    onCoverageChanged() {}, continueReviewed: continued });
  host.bindSource(request.attempt.source);
  const review = async () => {
    host.controls.setRoute('model');
    view = { ...view, execution: 'awaiting-choice', decision: { decisionId: 'sharing', kind: 'permission', attempt: request.attempt,
      branchIds: [], clauseIds: [], delegatedResolutionAllowed: false } };
    await host.sharingNeeded(request);
    return host.controls.getView().review!;
  };
  return { host, request, review, capture, continued, stale() { live = false; }, stop() { view = { ...view, execution: 'stopped', decision: null }; host.assignmentChanged(); } };
}

describe('private provider host review boundary', () => {
  it('opens and changes route without captures or transport, then reviews exact local capture', async () => {
    const f = await fixture();
    f.host.controls.setRoute('model');
    expect(f.capture).not.toHaveBeenCalled(); expect(transport).not.toHaveBeenCalled();
    const review = await f.review();
    expect(review.images[0]?.partId).toBe('original'); expect(f.capture).toHaveBeenCalledOnce();
    expect(transport).not.toHaveBeenCalled(); expect(f.continued).not.toHaveBeenCalled();
    expect(f.host.controls.approve('different-review')).toBe(false);
    expect(f.host.controls.approve(review.reviewId)).toBe(true);
    expect(f.continued).toHaveBeenCalledOnce(); expect(transport).not.toHaveBeenCalled();
    expect(f.host.controls.approve(review.reviewId)).toBe(false);
    f.host.dispose();
  });
  it('refuses stale capture approval and cannot resume a cancelled permission decision', async () => {
    const f = await fixture(); const review = await f.review(); f.stale();
    expect(f.host.controls.approve(review.reviewId)).toBe(false); expect(f.continued).not.toHaveBeenCalled();
    f.stop(); expect(f.host.controls.getView().review).toBeNull();
    expect(f.host.controls.approve(review.reviewId)).toBe(false); expect(transport).not.toHaveBeenCalled();
    f.host.dispose();
  });
  it('requires native-bound lineage before copied sources can become covered', async () => {
    const f = await fixture(); const review = await f.review();
    f.host.bindSource({ ...f.request.attempt.source, sourceDigest: 'b'.repeat(64) });
    expect(f.host.controls.approve(review.reviewId)).toBe(false);
    expect(f.host.composition.coverage.admit(f.request.attempt, 'propose').code).toBe('refused');
    expect(transport).not.toHaveBeenCalled(); f.host.dispose();
  });
});

type ContextEntry = ProjectContextMaterialV1['entries'][number];
const savedDirection = (temperaturePermille: number): ContextEntry => ({
  dependency: { kind: 'direction', id: 'direction-1', revision: 1, digest: 'c'.repeat(64) },
  payload: { version: 'project-context-payload-v1', scope: 'project', kind: 'direction', name: 'Saved direction',
    property: 'temperature', reference: { exampleId: 'example', previewDigest: 'd'.repeat(64) } },
  temperaturePermille,
});

/** The local stage mirrors the canvas host: bounded local grammar, then the checked Context projection. */
function interpretationFixture(input: Readonly<{ origin: 'local' | 'model'; withContext: boolean }>) {
  const attempt = { ...creativeAssignmentAttemptFixtureV1(), origin: input.origin };
  const entries = [savedDirection(180)];
  const manifest = { version: 'project-context-manifest-v1' as const, projectId: 'project', projectRevision: 1,
    lifecycleDigest: 'a'.repeat(64), manifestDigest: 'b'.repeat(64), dependencies: entries.map(entry => ({ ...entry.dependency })) };
  const brief = { ...creativeAssignmentBriefFixtureV1(), clauses: [], context: input.withContext ? manifest : null };
  const request = { attempt, brief, currentDraft: null, scope: { kind: 'whole-photo' as const }, text: 'Make it warmer',
    graph: { version: 'creative-assignment-graph-v1' as const, sourceDigest: 'a'.repeat(64), operations: [], regions: [], protection: null },
    contextMaterial: input.withContext
      ? { version: 'project-context-material-v1' as const, manifestDigest: manifest.manifestDigest, entries, standingBrief: null }
      : null };
  const view = creativeAssignmentViewFixtureV1({ source: attempt.source, brief, execution: 'idle',
    sessionId: attempt.sessionId, assignmentId: attempt.assignmentId,
    inputContext: { sourceDigest: attempt.source.sourceDigest, intentRevision: attempt.intentRevision, workEpoch: attempt.workEpoch, parentBranchId: null, decisionId: null } });
  const localStages: CreativeAssignmentStagePortsV1 = {
    observe: async value => ({ code: 'observed', source: value.attempt.source }),
    async interpret(value) {
      const interpreted = interpretCreativeAssignmentLocallyV1(value);
      return interpreted.code === 'interpreted'
        ? applyCreativeAssignmentContextV1({ ...value, brief: interpreted.brief, graph: interpreted.graph }) : interpreted;
    },
    propose: async () => ({ code: 'refused', reason: 'unsupported' }), render: async () => ({ code: 'refused', reason: 'unsupported' }),
    evaluate: async () => ({ code: 'refused', reason: 'unsupported' }), release() {}, dismissPreview() {},
  };
  const host = createCreativePartnerProviderHostV1({ localStages, capture: async () => ({ code: 'refused' as const, reason: 'unsupported' as const }),
    getAssignment: () => view, isCurrent: () => true, onCoverageChanged() {}, continueReviewed() {} });
  host.bindSource(attempt.source);
  const interpret = async () => {
    const result = await host.composition.stages.interpret(request, new AbortController().signal);
    if (result.code !== 'interpreted') throw new Error(`Expected an interpretation, received ${result.reason}.`);
    return result;
  };
  return { host, request, interpret };
}

describe('private provider host model interpretation', () => {
  it('interprets a model-origin request with the bounded vocabulary and never mints a native operation', async () => {
    const f = interpretationFixture({ origin: 'model', withContext: false });
    const result = await f.interpret();
    expect(result.graph.operations).toEqual([]);
    expect(result.brief.clauses).toHaveLength(1);
    expect(result.brief.clauses[0]).toMatchObject({ wording: f.request.text, acceptanceMethod: 'semantic-advisory', support: 'executable',
      operation: { kind: 'temperature', temperaturePermille: 480, tintPermille: 0 }, scope: { kind: 'whole-photo' } });
    expect(transport).not.toHaveBeenCalled(); f.host.dispose();
  });
  it('leaves the local route on mechanical acceptance with its own owned operation', async () => {
    const f = interpretationFixture({ origin: 'local', withContext: false });
    const result = await f.interpret();
    expect(result.brief.clauses[0]).toMatchObject({ acceptanceMethod: 'mechanical' });
    expect(result.graph.operations).toMatchObject([{ kind: 'temperature', temperaturePermille: 480, tintPermille: 0, scope: { kind: 'whole-photo' } }]);
    expect(result.graph.operations[0]!.instanceId.startsWith('context-')).toBe(false);
    expect(transport).not.toHaveBeenCalled(); f.host.dispose();
  });
  it('applies the same checked Context projection to the model result', async () => {
    const f = interpretationFixture({ origin: 'model', withContext: true });
    const result = await f.interpret();
    expect(result.brief.clauses).toHaveLength(2);
    expect(result.brief.clauses[0]).toMatchObject({ wording: f.request.text, acceptanceMethod: 'semantic-advisory' });
    expect(result.brief.clauses[1]).toMatchObject({ wording: contextInfluenceCopy.temperature(180), support: 'executable',
      contextDependencies: [savedDirection(180).dependency] });
    // Only the Context projection may seat an operation here: the model clause stays inert.
    expect(result.graph.operations).toMatchObject([{ kind: 'temperature', temperaturePermille: 180, tintPermille: 0 }]);
    expect(result.graph.operations[0]!.instanceId.startsWith('context-temperature-')).toBe(true);
    expect(transport).not.toHaveBeenCalled(); f.host.dispose();
  });
});
