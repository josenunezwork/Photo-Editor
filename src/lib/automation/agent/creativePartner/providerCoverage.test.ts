import { describe, expect, it } from 'vitest';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentSourceFixtureV1 } from './assignmentFixtures';
import { createCreativePartnerCoverageV1 } from './providerCoverage';
import type { CreativePartnerProviderRequestV1, CreativePartnerSharingScopeV1 } from './providerTypes';

const scope = (): CreativePartnerSharingScopeV1 => ({ version: 'creative-partner-sharing-scope-v1', agreementId: 'agreement-1', assignmentId: 'assignment-1', sessionId: 'session-1', provider: 'openai', model: 'model-1', sources: [creativeAssignmentSourceFixtureV1()], referenceDigests: [], allowDerived: true, selectedText: ['Improve light'], context: null, operations: ['exposure'], maxImageBytes: 1024, maxImageEdge: 32 });
const request = (): CreativePartnerProviderRequestV1 => ({ version: 'creative-partner-provider-request-v1', requestId: 'request-1', purpose: 'proposal', attempt: { ...creativeAssignmentAttemptFixtureV1(), origin: 'model' }, provider: 'openai', model: 'model-1', scope: { kind: 'whole-photo' }, graphDigest: 'b'.repeat(64), frameId: null, context: null, text: 'Improve light', clauses: [{ clauseId: 'clause-1', text: 'Improve light' }], operations: ['exposure'], images: [{ partId: 'part-1', role: 'original', source: creativeAssignmentSourceFixtureV1(), branchId: null, frameId: null, digest: 'c'.repeat(64), width: 9, height: 5, bytes: 100 }] });
function fixture() {
  let contextCurrent = true, attemptCurrent = true;
  const coverage = createCreativePartnerCoverageV1(scope(), {
    recipientIsCurrent: () => true,
    sourceIsCovered: (source, roots) => roots.some(root => root.sourceDigest === source.sourceDigest && root.documentId === source.documentId),
    imageIsCurrentAndCovered: () => true, attemptIsCurrent: () => attemptCurrent, contextIsCurrent: () => contextCurrent,
  })!;
  return { coverage, staleContext() { contextCurrent = false; }, staleAttempt() { attemptCurrent = false; } };
}
describe('private reviewed CP coverage', () => {
  it('cannot dispatch from a review descriptor or copied approval token', () => {
    const { coverage } = fixture(), review = coverage.getReview()!;
    expect(coverage.reserve(request(), 'd'.repeat(64))).toBeNull();
    expect(coverage.approve({ ...review.token })).toBe(false);
    expect(coverage.approve(review.token)).toBe(true);
    expect(coverage.approve(review.token)).toBe(false);
    expect(coverage.getReview()).toBeNull();
    const token = coverage.reserve(request(), 'd'.repeat(64))!;
    expect(coverage.port.getSnapshot().requestsSpent).toBe(0);
    expect(coverage.beginDispatch({ ...token })).toBe(false);
    expect(coverage.beginDispatch(token)).toBe(true);
    expect(coverage.beginDispatch(token)).toBe(false);
    expect(coverage.port.getSnapshot().requestsSpent).toBe(1);
  });
  it('rejects changed recipient, source, text, references and operation membership', () => {
    const { coverage } = fixture(); coverage.approve(coverage.getReview()!.token);
    const good = request();
    const cases = [{ ...good, provider: 'gemini' }, { ...good, model: 'other-model' }, { ...good, text: 'other text' },
      { ...good, operations: ['sharpen'] }, { ...good, attempt: { ...good.attempt, source: { ...good.attempt.source, documentId: 'another' } } },
      { ...good, images: [{ ...good.images[0], role: 'reference' }] }];
    for (const value of cases) expect(coverage.reserve(value, 'd'.repeat(64))).toBeNull();
    expect(coverage.port.getSnapshot().requestsSpent).toBe(0);
  });
  it('rechecks context and source immediately before dispatch and makes late responses inert', () => {
    const first = fixture(); first.coverage.approve(first.coverage.getReview()!.token);
    const token = first.coverage.reserve(request(), 'd'.repeat(64))!;
    first.staleContext(); expect(first.coverage.beginDispatch(token)).toBe(false);
    expect(first.coverage.port.getSnapshot().requestsSpent).toBe(0);
    const second = fixture(); second.coverage.approve(second.coverage.getReview()!.token);
    const sent = second.coverage.reserve(request(), 'd'.repeat(64))!;
    expect(second.coverage.beginDispatch(sent)).toBe(true);
    second.staleAttempt(); expect(second.coverage.isCurrent(sent)).toBe(false);
  });
  it('preflight and local corrections spend nothing; Stop preserves accounting and requires Continue', () => {
    const { coverage } = fixture(); coverage.approve(coverage.getReview()!.token);
    expect(coverage.port.admit(request().attempt, 'propose')).toEqual({ code: 'admitted' });
    expect(coverage.port.getSnapshot().requestsSpent).toBe(0);
    expect(coverage.beginModelAttempt(creativeAssignmentAttemptFixtureV1(), 'local', { automaticRevision: false })).toBe(false);
    const sent = coverage.reserve(request(), 'd'.repeat(64))!; coverage.beginDispatch(sent);
    coverage.port.revoke();
    expect(coverage.signal(sent)?.aborted).toBe(true);
    coverage.settle(sent, 'cancelled');
    expect(coverage.getLedger()[0]?.outcome).toBe('cancelled');
    expect(coverage.port.continue(request().attempt.source)).toEqual({ code: 'covered' });
    expect(coverage.port.getSnapshot().requestsSpent).toBe(1);
    expect(coverage.isCurrent(sent)).toBe(false);
  });
  it('fresh exact scope review preserves spent allowance and original expiry', () => {
    const { coverage } = fixture(); coverage.approve(coverage.getReview()!.token);
    const sent = coverage.reserve(request(), 'd'.repeat(64))!; coverage.beginDispatch(sent); coverage.settle(sent, 'completed');
    const original = coverage.port.getSnapshot();
    const review = coverage.prepareScope({ ...scope(), selectedText: ['Improve light', 'Less light'] })!;
    expect(coverage.reserve({ ...request(), requestId: 'next' }, 'd'.repeat(64))).toBeNull();
    expect(coverage.approve(review.token)).toBe(true);
    expect(coverage.port.getSnapshot()).toMatchObject({ requestsSpent: 1, expiresAt: original.expiresAt });
    coverage.close(); expect(coverage.port.continue(request().attempt.source).code).toBe('refused');
  });
});

it('cannot promote unapproved replacement sharing through Continue; cancel restores only old coverage', () => {
  const { coverage } = fixture(); coverage.approve(coverage.getReview()!.token);
  const sent = coverage.reserve(request(), 'd'.repeat(64))!; coverage.beginDispatch(sent); coverage.settle(sent, 'completed');
  const changed = { ...scope(), selectedText: ['Private additional text'], model: 'another-model' };
  const review = coverage.prepareScope(changed)!;
  expect(coverage.port.continue(request().attempt.source)).toEqual({ code: 'refused', reason: 'permission-required' });
  const changedRequest = { ...request(), requestId: 'changed-request', text: changed.selectedText[0], model: changed.model, clauses: [{ clauseId: 'clause-1', text: changed.selectedText[0] }] };
  expect(coverage.reserve(changedRequest, 'd'.repeat(64))).toBeNull();
  coverage.cancelScopeReview();
  expect(coverage.approve(review.token)).toBe(false);
  expect(coverage.port.continue(request().attempt.source)).toEqual({ code: 'covered' });
  expect(coverage.reserve(changedRequest, 'd'.repeat(64))).toBeNull();
  expect(coverage.reserve({ ...request(), requestId: 'original-scope-request' }, 'd'.repeat(64))).not.toBeNull();
  expect(coverage.port.getSnapshot().requestsSpent).toBe(1);
});

it('admits a proposal only while the reserved remainder can still fund one', () => {
  const { coverage } = fixture(); coverage.approve(coverage.getReview()!.token);
  const spend = (requestId: string) => {
    const token = coverage.reserve({ ...request(), requestId }, 'd'.repeat(64))!;
    coverage.beginDispatch(token); coverage.settle(token, 'completed');
  };
  for (let index = 0; index < 3; index++) spend(`request-${index}`);
  // Three of six spent: CP0 §7's two requests held back for checking and revision still leave one.
  expect(coverage.port.admit(request().attempt, 'propose')).toEqual({ code: 'admitted' });
  spend('request-3');
  // The preflight now answers for the purpose the stage will actually reserve. Admitting a proposal
  // here would raise a sharing review promising a request `reserve` then refuses.
  expect(coverage.port.admit(request().attempt, 'propose')).toEqual({ code: 'refused', reason: 'allowance-exhausted' });
  expect(coverage.reserve({ ...request(), requestId: 'optional' }, 'd'.repeat(64))).toBeNull();
  // Checking work already produced, and the single bounded revision, stay fundable and admitted.
  expect(coverage.port.admit(request().attempt, 'evaluate')).toEqual({ code: 'admitted' });
  expect(coverage.reserve({ ...request(), requestId: 'revision', purpose: 'revision' }, 'd'.repeat(64))).not.toBeNull();
});

it('refuses a proposal the model-attempt ceiling could never render, before a review is raised', () => {
  const { coverage } = fixture(); coverage.approve(coverage.getReview()!.token);
  const attempt = request().attempt;
  for (let index = 0; index < 3; index++) {
    const token = coverage.reserve({ ...request(), requestId: `request-${index}` }, 'd'.repeat(64))!;
    coverage.beginDispatch(token); coverage.settle(token, 'completed');
    expect(coverage.beginModelAttempt(attempt, `candidate-${index}`, { automaticRevision: false })).toBe(true);
  }
  // Three of six requests spent, so the request ceiling on its own would still admit a proposal.
  expect(coverage.port.getSnapshot()).toMatchObject({ requestsSpent: 3, modelAttemptsSpent: 3, modelAttemptsLimit: 3 });
  // But CP0 §7's three model draft attempts are gone, so the proposal that review would authorize
  // could never be rendered: admitting it would raise a sharing review, spend a request approving
  // it, and then refuse the render. The ceiling is stated up front instead.
  expect(coverage.port.admit(attempt, 'propose')).toEqual({ code: 'refused', reason: 'allowance-exhausted' });
  // Checking and revising the draft that already exists need no further attempt and stay admitted.
  expect(coverage.port.admit(attempt, 'evaluate')).toEqual({ code: 'admitted' });
  expect(coverage.port.getSnapshot().requestsSpent).toBe(3);
});

it('names an exhausted allowance apart from an uncovered request when a reservation is refused', () => {
  const { coverage, staleContext } = fixture();
  // Nothing is approved yet: this request is not covered, which is a permission answer.
  expect(coverage.reserveRefusal(request(), 'd'.repeat(64))).toBe('permission-required');
  coverage.approve(coverage.getReview()!.token);
  expect(coverage.reserveRefusal({ ...request(), text: 'Words never reviewed' }, 'd'.repeat(64))).toBe('permission-required');
  expect(coverage.reserveRefusal({ ...request(), version: 'wrong' }, 'd'.repeat(64))).toBe('invalid-request');
  expect(coverage.reserveRefusal(request(), 'not-a-digest')).toBe('invalid-request');
  const spend = (requestId: string) => {
    const token = coverage.reserve({ ...request(), requestId }, 'd'.repeat(64))!;
    coverage.beginDispatch(token); coverage.settle(token, 'completed');
  };
  spend('request-0');
  // A covered request the allowance could still fund, refused because the ledger has already used
  // that request id, is neither an exhausted allowance nor a missing permission.
  expect(coverage.reserve({ ...request(), requestId: 'request-0' }, 'd'.repeat(64))).toBeNull();
  expect(coverage.reserveRefusal({ ...request(), requestId: 'request-0' }, 'd'.repeat(64))).toBe('stale-request');
  for (let index = 1; index < 4; index++) spend(`request-${index}`);
  // Four spent leaves exactly the two CP0 §7 holds back, so a proposal has no room: that is an
  // allowance ceiling, not a permission the person could grant.
  expect(coverage.reserve({ ...request(), requestId: 'refused' }, 'd'.repeat(64))).toBeNull();
  expect(coverage.reserveRefusal({ ...request(), requestId: 'refused' }, 'd'.repeat(64))).toBe('allowance-exhausted');
  // Reporting any of it spends nothing and grants nothing.
  expect(coverage.port.getSnapshot().requestsSpent).toBe(4);
  staleContext();
  expect(coverage.reserveRefusal(request(), 'd'.repeat(64))).toBe('permission-required');
});

it('revalidates a paused current agreement without requiring new approval or replenishing counts', () => {
  const { coverage } = fixture(); coverage.approve(coverage.getReview()!.token);
  const sent = coverage.reserve(request(), 'd'.repeat(64))!; coverage.beginDispatch(sent); coverage.settle(sent, 'completed');
  expect(coverage.port.continue(request().attempt.source)).toEqual({ code: 'covered' });
  expect(coverage.port.getSnapshot().requestsSpent).toBe(1);
});

it('reports uncovered correction text and treatments before a request is ever prepared', () => {
  const { coverage, staleContext } = fixture();
  const covered = { selectedText: ['Improve light'], operations: ['exposure'] as const };
  // A pending review is not coverage: nothing is covered until its own explicit approval.
  expect(coverage.selectionCovered(covered)).toBe(false);
  coverage.approve(coverage.getReview()!.token);
  expect(coverage.selectionCovered(covered)).toBe(true);
  expect(coverage.selectionCovered({ selectedText: [], operations: [] })).toBe(true);
  // CP2 §5: added text or an added treatment is new selected material.
  expect(coverage.selectionCovered({ ...covered, selectedText: ['Improve light', 'A little less'] })).toBe(false);
  expect(coverage.selectionCovered({ selectedText: ['A little less'], operations: ['exposure'] })).toBe(false);
  expect(coverage.selectionCovered({ selectedText: ['Improve light'], operations: ['sharpen'] })).toBe(false);
  // Reporting the gap spends nothing and grants nothing.
  expect(coverage.port.getSnapshot().requestsSpent).toBe(0);
  staleContext();
  expect(coverage.selectionCovered(covered)).toBe(false);
});

it('treats a stopped or replaced agreement as uncovered until it is revalidated or approved', () => {
  const { coverage } = fixture(); coverage.approve(coverage.getReview()!.token);
  const covered = { selectedText: ['Improve light'], operations: ['exposure'] as const };
  coverage.port.revoke();
  expect(coverage.selectionCovered(covered)).toBe(false);
  expect(coverage.port.continue(request().attempt.source)).toEqual({ code: 'covered' });
  expect(coverage.selectionCovered(covered)).toBe(true);
  const review = coverage.prepareScope({ ...scope(), selectedText: ['A little less'] })!;
  expect(coverage.selectionCovered({ selectedText: ['A little less'], operations: ['exposure'] })).toBe(false);
  expect(coverage.approve(review.token)).toBe(true);
  expect(coverage.selectionCovered({ selectedText: ['A little less'], operations: ['exposure'] })).toBe(true);
  // The revised agreement no longer covers the words it replaced, and renews no counters.
  expect(coverage.selectionCovered(covered)).toBe(false);
  expect(coverage.port.getSnapshot().requestsSpent).toBe(0);
});

it('never promises a review the used-up working time could not fund', () => {
  let time = 0;
  const host = { sourceIsCovered: () => true, imageIsCurrentAndCovered: () => true, attemptIsCurrent: () => true, contextIsCurrent: () => true, recipientIsCurrent: () => true };
  const coverage = createCreativePartnerCoverageV1(scope(), host, { wall: () => 1_000 + time, monotonic: () => time })!;
  coverage.approve(coverage.getReview()!.token);
  const stage = coverage.beginActiveStage()!;
  time = 120_001;
  coverage.endActiveStage(stage);
  coverage.port.revoke();
  expect(coverage.port.admit(request().attempt, 'propose')).toEqual({ code: 'refused', reason: 'allowance-exhausted' });
  expect(coverage.port.continue(request().attempt.source)).toEqual({ code: 'refused', reason: 'permission-required' });
  expect(coverage.port.getSnapshot()).toMatchObject({ status: 'revoked', activeMillisecondsSpent: 120_001 });
});

it('covers nothing once the chosen provider or model is another one, and covers it again when it is back', () => {
  let recipient = { provider: scope().provider as string, model: scope().model };
  const host = { sourceIsCovered: () => true, imageIsCurrentAndCovered: () => true, attemptIsCurrent: () => true, contextIsCurrent: () => true,
    recipientIsCurrent: (provider: string, model: string) => provider === recipient.provider && model === recipient.model };
  const coverage = createCreativePartnerCoverageV1(scope(), host)!;
  coverage.approve(coverage.getReview()!.token);
  for (const other of [{ ...recipient, provider: 'another' }, { ...recipient, model: 'another' }]) {
    const chosen = recipient;
    recipient = other;
    expect(coverage.port.admit(request().attempt, 'propose')).toEqual({ code: 'refused', reason: 'permission-required' });
    coverage.port.revoke();
    expect(coverage.port.continue(request().attempt.source)).toEqual({ code: 'refused', reason: 'permission-required' });
    recipient = chosen;
    expect(coverage.port.continue(request().attempt.source)).toEqual({ code: 'covered' });
  }
});

it('gives nothing back to Continue on a photo it does not cover, even once the covered photo returns', () => {
  let covered = true;
  const host = { sourceIsCovered: () => covered, imageIsCurrentAndCovered: () => true, attemptIsCurrent: () => true, contextIsCurrent: () => true, recipientIsCurrent: () => true };
  const coverage = createCreativePartnerCoverageV1(scope(), host)!;
  coverage.approve(coverage.getReview()!.token);
  coverage.port.revoke();
  covered = false;
  expect(coverage.port.continue(request().attempt.source)).toEqual({ code: 'refused', reason: 'permission-required' });
  covered = true;
  expect(coverage.port.admit(request().attempt, 'propose')).toEqual({ code: 'refused', reason: 'permission-required' });
  expect(coverage.port.getSnapshot().status).toBe('revoked');
});
