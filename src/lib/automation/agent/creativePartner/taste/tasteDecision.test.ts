import { describe, expect, it } from 'vitest';
import type { CreativeAssignmentAttemptV1, CreativeAssignmentDecisionV1, CreativeAssignmentFrameV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { answerTasteQuestionV1, createTasteActivityV1, finishTasteActivityV1, offerTasteQuestionV1, revisitTasteDecisionV1, widenTasteActivityV1, type TasteActivityV1 } from './tasteDecision';
import { screenTasteComparisonV1, tasteFramesMatchQuestionV1 } from './tasteComparisonProjection';

const attempt: CreativeAssignmentAttemptV1 = { sessionId: 'session', assignmentId: 'assignment', intentRevision: 1, workEpoch: 2,
  attemptId: 'attempt', parentBranchId: 'base', origin: 'local', source: { documentId: 'photo', revision: 0, replacementEpoch: 0,
    historyEpoch: 0, resourceGeneration: 0, rendererGeneration: 0, width: 2, height: 2, sourceDigest: 'a'.repeat(64), sourceDigestAlgorithm: 'sha256-native-source-v1', sourceTier: 'S0' } };
function question(index: number) {
  const decision: CreativeAssignmentDecisionV1 = { decisionId: `q${index}`, kind: 'taste', attempt,
    branchIds: [`A${index}`, `B${index}`], clauseIds: [], delegatedResolutionAllowed: false };
  return { decision, context: { sourceDigest: attempt.source.sourceDigest, intentRevision: 1, workEpoch: 2, parentBranchId: 'base', decisionId: decision.decisionId } };
}
function offer(state: TasteActivityV1, index: number) { return offerTasteQuestionV1(state, question(index))!; }
describe('local taste activity', () => {
  it('counts Neither and Too Similar within three answers, without losing the favorite', () => {
    const first = offer(createTasteActivityV1('activity', 'base')!, 0);
    const second = offer(answerTasteQuestionV1(first, 'neither', question(0).context)!, 1);
    const third = offer(widenTasteActivityV1(answerTasteQuestionV1(second, 'too-similar', question(1).context)!)!, 2);
    const final = answerTasteQuestionV1(third, 'prefer-b', question(2).context)!;
    expect(final.favoriteBranchId).toBe('B2'); expect(final.answered).toHaveLength(3); expect(final.status).toBe('finished');
    expect(offerTasteQuestionV1(final, question(3))).toBeNull();
    expect(Object.keys(final)).not.toContain('allowance');
  });
  it('widens once only and a second Too Similar finishes with the same favorite', () => {
    let state = offer(createTasteActivityV1('activity', 'favorite')!, 0);
    state = widenTasteActivityV1(answerTasteQuestionV1(state, 'too-similar', question(0).context)!)!;
    expect(widenTasteActivityV1(state)).toBeNull();
    state = answerTasteQuestionV1(offer(state, 1), 'too-similar', question(1).context)!;
    expect(state.status).toBe('finished'); expect(state.favoriteBranchId).toBe('favorite');
  });
  it('rejects stale or duplicate answers and cannot reopen a stopped activity', () => {
    const state = offer(createTasteActivityV1('activity', 'base')!, 0);
    expect(answerTasteQuestionV1(state, 'prefer-a', { ...question(0).context, workEpoch: 3 })).toBeNull();
    const answered = answerTasteQuestionV1(state, 'prefer-a', question(0).context)!;
    expect(answerTasteQuestionV1(answered, 'prefer-b', question(0).context)).toBeNull();
    expect(offerTasteQuestionV1(answered, question(0))).toBeNull();
    expect(offerTasteQuestionV1(finishTasteActivityV1(answered, true), question(1))).toBeNull();
  });
  it('snapshots caller aliases and rejects a delegated or repeated-branch pair', () => {
    const state = createTasteActivityV1('activity', 'base')!; const original = question(0);
    const input = { ...original, decision: { ...original.decision, branchIds: ['A0', 'B0'] } };
    const offered = offerTasteQuestionV1(state, input)!;
    input.decision.branchIds = ['changed', 'again'];
    expect(offered.question!.decision.branchIds).toEqual(['A0', 'B0']);
    expect(offerTasteQuestionV1(state, { ...input, decision: { ...input.decision, delegatedResolutionAllowed: true } })).toBeNull();
    expect(offerTasteQuestionV1(state, { ...input, decision: { ...input.decision, branchIds: ['same', 'same'] } })).toBeNull();
  });
  it('correlates two exact frames and rejects a stale work epoch or progressive frame', () => {
    const { decision } = question(0);
    const frames: CreativeAssignmentFrameV1[] = decision.branchIds.map((branchId, i) => ({ frameId: `frame${i}`, branchId,
      graphDigest: String(i).repeat(64), attempt, renderGeneration: 0, quality: 'exact' }));
    expect(tasteFramesMatchQuestionV1(decision, frames)).toBe(true);
    expect(tasteFramesMatchQuestionV1(decision, [frames[0]!, { ...frames[1]!, quality: 'progressive' }])).toBe(false);
    expect(tasteFramesMatchQuestionV1(decision, [frames[0]!, { ...frames[1]!, graphDigest: frames[0]!.graphDigest }])).toBe(false);
    expect(tasteFramesMatchQuestionV1(decision, [frames[0]!, { ...frames[1]!, attempt: { ...attempt, workEpoch: 3 } }])).toBe(false);
  });
  it('revisits from the recorded parent without refunding questions or rewriting previous answers', () => {
    let state = offer(createTasteActivityV1('activity', 'base')!, 0);
    state = answerTasteQuestionV1(state, 'prefer-a', question(0).context)!;
    state = answerTasteQuestionV1(offer(state, 1), 'prefer-b', question(1).context)!;
    const revision = revisitTasteDecisionV1(state, 'q0')!;
    expect(revision.baseBranchId).toBe('base');
    expect(revision.invalidatedBranchIds).toEqual(['A0', 'B0', 'A1', 'B1']);
    expect(revision.activity.answered).toEqual(state.answered);
    expect(revision.activity.supersededDecisionIds).toEqual(['q0', 'q1']);
    expect(revision.activity.answered).toHaveLength(2);
    expect(revisitTasteDecisionV1(revision.activity, 'q0')).toBeNull();
    const finished = answerTasteQuestionV1(offer(revision.activity, 2), 'neither', question(2).context)!;
    expect(revisitTasteDecisionV1(finished, 'q2')).toBeNull();
  });
  it('screens full actual captures and refuses thumbnails or stale-frame masquerades', () => {
    const { decision } = question(0);
    const captures = decision.branchIds.map((branchId, index) => ({
      frame: { frameId: `screen${index}`, branchId, graphDigest: String(index).repeat(64), attempt, renderGeneration: 0, quality: 'exact' as const },
      pixels: { width: 2, height: 2, data: new Uint8Array([0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255]) },
    }));
    expect(screenTasteComparisonV1(decision, captures)).toBe('no-difference');
    captures[1]!.pixels.data[0] = 3;
    expect(screenTasteComparisonV1(decision, captures)).toBe('distinct');
    expect(screenTasteComparisonV1(decision, [captures[0]!, { ...captures[1]!, pixels: { width: 1, height: 1, data: new Uint8Array(4) } }])).toBe('unavailable');
  });
  it('accepts distinct native branch attempt IDs within the exact local question scope', () => {
    const { decision } = question(0);
    const frames: CreativeAssignmentFrameV1[] = decision.branchIds.map((branchId, index) => ({
      frameId: `native-frame-${index}`, branchId, graphDigest: String(index).repeat(64),
      attempt: { ...attempt, attemptId: `native-branch-${index}` }, renderGeneration: 0, quality: 'exact',
    }));
    expect(tasteFramesMatchQuestionV1(decision, frames)).toBe(true);
    const captures = frames.map((frame, index) => ({ frame, pixels: { width: 2, height: 2,
      data: new Uint8Array([index * 3, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255]) } }));
    expect(screenTasteComparisonV1(decision, captures)).toBe('distinct');
    const mismatches: Partial<CreativeAssignmentAttemptV1>[] = [
      { sessionId: 'other-session' }, { assignmentId: 'other-assignment' }, { intentRevision: 2 },
      { workEpoch: 3 }, { parentBranchId: 'other-parent' }, { origin: 'model' },
      { source: { ...attempt.source, revision: 1 } },
      { source: { ...attempt.source, sourceDigest: 'b'.repeat(64) } },
      { source: { ...attempt.source, resourceGeneration: 1 } },
      { source: { ...attempt.source, rendererGeneration: 1 } },
    ];
    for (const mismatch of mismatches) {
      expect(tasteFramesMatchQuestionV1(decision, [frames[0]!, { ...frames[1]!, attempt: { ...frames[1]!.attempt, ...mismatch } }])).toBe(false);
    }
    expect(tasteFramesMatchQuestionV1({ ...decision, attempt: { ...attempt, origin: 'model' } },
      frames.map(frame => ({ ...frame, attempt: { ...frame.attempt, origin: 'model' } })))).toBe(false);
  });
});
