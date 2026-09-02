import { describe, expect, it } from 'vitest';

import { createProjectIntentPlanV1, projectIntentToolClassification, serializeProjectIntentPlanV1 } from '@/lib/automation/project/projectIntentPlan';

import {
  PROJECT_INTENT_REVIEWER_NOTE_REJECTED_MESSAGE,
  createProjectIntentReviewerDecisionSession,
  projectIntentNextUnreviewedSubjectKey,
  projectIntentReviewerDecisionSummary,
  projectIntentReviewerSubjects,
  setProjectIntentReviewerDisposition,
  setProjectIntentReviewerNote,
  type ProjectIntentReviewerSessionBinding,
} from './projectIntentReviewerDecisions';

function plan() {
  return createProjectIntentPlanV1({
    project: { id: 'project', version: 1 },
    representativeTargetId: 'document',
    targets: [{ id: 'document', version: null }],
    replayableBatch: {
      classification: projectIntentToolClassification('gimpshop.run_project_batch'),
      lookPresetSnapshots: [],
      recipe: { id: 'batch', name: 'Batch', description: 'Reviewed batch.', loop: 'product-cleanup', tags: [], steps: [{ type: 'apply-photo-action', action: 'denoise' }, { type: 'export', export: { format: 'png', fileSuffix: 'clean' } }] },
    },
    oneOffActions: [
      { id: 'once', toolName: 'gimpshop.apply_recipe', arguments: { recipeId: 'portrait' }, classification: projectIntentToolClassification('gimpshop.apply_recipe') },
      { id: 'read', toolName: 'gimpshop.get_status', arguments: {}, classification: projectIntentToolClassification('gimpshop.get_status') },
    ],
    capabilityGaps: [{ id: 'gap', capability: 'No local subject replacement operation is available.' }],
  });
}

function binding(session: NonNullable<ReturnType<typeof createProjectIntentReviewerDecisionSession>>): ProjectIntentReviewerSessionBinding {
  return { sessionId: session.sessionId, planFingerprint: session.planFingerprint, origin: { kind: session.origin } };
}

describe('project intent reviewer decisions', () => {
  it('derives unique ordered subjects for all review lanes', () => {
    expect(projectIntentReviewerSubjects(plan()).map((subject) => subject.key)).toEqual([
      'replayable-batch-step:0', 'replayable-batch-step:1', 'one-time-action:once', 'planning-only-action:read', 'capability-gap:gap',
    ]);
  });

  it('partitions interleaved actions into the exact four-lane order while retaining each lane order', () => {
    const artifact = plan();
    const { kind: _kind, planFingerprint: _fingerprint, version: _version, ...input } = artifact;
    const reordered = createProjectIntentPlanV1({
      ...input,
      oneOffActions: [artifact.oneOffActions[1]!, artifact.oneOffActions[0]!],
    });
    expect(projectIntentReviewerSubjects(reordered).map((subject) => subject.key)).toEqual([
      'replayable-batch-step:0', 'replayable-batch-step:1', 'one-time-action:once', 'planning-only-action:read', 'capability-gap:gap',
    ]);
  });

  it('creates an empty decision session and summarizes all dispositions', () => {
    const empty = createProjectIntentReviewerDecisionSession(createProjectIntentPlanV1({ project: { id: 'p', version: 1 }, targets: [{ id: 'd', version: null }], representativeTargetId: 'd', oneOffActions: [], capabilityGaps: [{ id: 'g', capability: 'Missing capability.' }] }), { kind: 'imported-plan' });
    expect(empty?.decisions['capability-gap:g']).toEqual({ disposition: 'unreviewed', note: '' });
    const session = createProjectIntentReviewerDecisionSession(plan(), { kind: 'generated-locally' });
    expect(session).not.toBeNull();
    let current = session!;
    for (const [key, disposition] of [['replayable-batch-step:0', 'agree'], ['replayable-batch-step:1', 'disagree'], ['one-time-action:once', 'defer']] as const) current = setProjectIntentReviewerDisposition(current, binding(current), key, disposition)!;
    expect(projectIntentReviewerDecisionSummary(current)).toEqual({ assessedCount: 3, dispositionCounts: { unreviewed: 2, agree: 1, disagree: 1, defer: 1 }, totalCount: 5 });
  });

  it('returns the next canonical unreviewed subject without mutating the known local session', () => {
    const session = createProjectIntentReviewerDecisionSession(plan(), { kind: 'generated-locally' })!;
    expect(projectIntentNextUnreviewedSubjectKey(session)).toBe('replayable-batch-step:0');
    expect(projectIntentNextUnreviewedSubjectKey(session, 'replayable-batch-step:0')).toBe('replayable-batch-step:1');
    const assessed = setProjectIntentReviewerDisposition(session, binding(session), 'replayable-batch-step:1', 'agree')!;
    expect(projectIntentNextUnreviewedSubjectKey(assessed, 'replayable-batch-step:0')).toBe('one-time-action:once');
    expect(projectIntentNextUnreviewedSubjectKey(assessed, 'not-a-current-key')).toBe('replayable-batch-step:0');
    expect(assessed.decisions['replayable-batch-step:1']?.disposition).toBe('agree');
  });

  it('wraps once and fails closed for forged or fully assessed sessions', () => {
    let current = createProjectIntentReviewerDecisionSession(plan(), { kind: 'imported-plan' })!;
    current = setProjectIntentReviewerDisposition(current, binding(current), 'replayable-batch-step:0', 'agree')!;
    current = setProjectIntentReviewerDisposition(current, binding(current), 'replayable-batch-step:1', 'agree')!;
    current = setProjectIntentReviewerDisposition(current, binding(current), 'one-time-action:once', 'agree')!;
    current = setProjectIntentReviewerDisposition(current, binding(current), 'planning-only-action:read', 'agree')!;
    expect(projectIntentNextUnreviewedSubjectKey(current, 'planning-only-action:read')).toBe('capability-gap:gap');
    current = setProjectIntentReviewerDisposition(current, binding(current), 'capability-gap:gap', 'defer')!;
    expect(projectIntentNextUnreviewedSubjectKey(current)).toBeNull();
    expect(projectIntentNextUnreviewedSubjectKey({ ...current })).toBeNull();
    expect(projectIntentNextUnreviewedSubjectKey(null)).toBeNull();
  });

  it('keeps safe local notes exactly, including non-Latin and markdown text, within UTF-8 bounds', () => {
    const session = createProjectIntentReviewerDecisionSession(plan(), { kind: 'generated-locally' })!;
    const saved = setProjectIntentReviewerNote(session, binding(session), 'capability-gap:gap', '確認済み — **keep** `local`');
    expect(saved).toMatchObject({ kind: 'saved' });
    if (saved?.kind === 'saved') expect(saved.session.decisions['capability-gap:gap']?.note).toBe('確認済み — **keep** `local`');
    const boundary = 'é'.repeat(128);
    const boundaryResult = setProjectIntentReviewerNote(session, binding(session), 'capability-gap:gap', boundary);
    expect(boundaryResult?.kind).toBe('saved');
    expect(setProjectIntentReviewerNote(session, binding(session), 'capability-gap:gap', `${boundary}x`)).toMatchObject({ kind: 'rejected', message: PROJECT_INTENT_REVIEWER_NOTE_REJECTED_MESSAGE });
  });

  it('rejects credentials, opaque payloads, and control formatting without echoing input', () => {
    const session = createProjectIntentReviewerDecisionSession(plan(), { kind: 'imported-plan' })!;
    for (const unsafe of [
      'api_key=secret', 'api key=x', 'api.key=x', 'data:image/png;base64,iVBORw0KGgo=',
      'QUJD'.repeat(63), 'QUJD'.repeat(64), 'QUJ_'.repeat(64), `${'QUJ_'.repeat(47)}QUI=`,
      '+/Aa'.repeat(48), '-_Aa'.repeat(48), `${'+/Aa'.repeat(47)}+/A=`, `${'-_Aa'.repeat(47)}-_A=`,
      '+/'.repeat(97), '-_'.repeat(97), Array.from({ length: 48 }, () => 'QUJD').join(' '), Array.from({ length: 48 }, () => 'QUJ_').join('\t'),
      Array.from({ length: 3 }, () => '+/Aa'.repeat(16)).join('\r\n'), Array.from({ length: 3 }, () => '-_Aa'.repeat(16)).join('\n'),
      `${Array.from({ length: 47 }, () => 'QUJ_').join('\n')}\nQUI=`,
      `\t${'+/Aa'.repeat(48)} `, `\r${'-_Aa'.repeat(48)}\n`, ` ${'+/Aa'.repeat(47)}+/A=\f`, `\n${'-_Aa'.repeat(47)}-_A=\t`,
      'abc\u202Edef',
    ]) {
      const result = setProjectIntentReviewerNote(session, binding(session), 'one-time-action:once', unsafe);
      expect(result).toEqual({ kind: 'rejected', message: PROJECT_INTENT_REVIEWER_NOTE_REJECTED_MESSAGE, session });
    }
  });

  it('preserves safe near-threshold prose, Markdown, and short opaque-looking identifiers', () => {
    const session = createProjectIntentReviewerDecisionSession(plan(), { kind: 'imported-plan' })!;
    const markdown = `${'Reviewed **local** choice; '.repeat(6)}keep this visible.`;
    expect(new TextEncoder().encode(markdown).byteLength).toBeLessThan(192);
    expect(setProjectIntentReviewerNote(session, binding(session), 'one-time-action:once', markdown)?.kind).toBe('saved');
    expect(setProjectIntentReviewerNote(session, binding(session), 'one-time-action:once', 'QUJD'.repeat(47))?.kind).toBe('saved');
    expect(setProjectIntentReviewerNote(session, binding(session), 'one-time-action:once', '確認済み — keep local')?.kind).toBe('saved');
    expect(setProjectIntentReviewerNote(session, binding(session), 'one-time-action:once', `${'QUJ_'.repeat(47)}QU+=`)?.kind).toBe('saved');
    expect(setProjectIntentReviewerNote(session, binding(session), 'one-time-action:once', `${'QUJ_'.repeat(47)}Q=I=`)?.kind).toBe('saved');
    expect(setProjectIntentReviewerNote(session, binding(session), 'one-time-action:once', 'Normal prose '.repeat(15))?.kind).toBe('saved');
    const nearLimitProse = `${'preserve natural texture carefully review details and colors '.repeat(4)}gently`;
    expect(new TextEncoder().encode(nearLimitProse).byteLength).toBe(250);
    expect(setProjectIntentReviewerNote(session, binding(session), 'one-time-action:once', nearLimitProse)?.kind).toBe('saved');
    const fourLetterReviewerProse = 'keep soft warm hues with fine film from each area then view tone form with calm eyes when each crop adds more room near skin tone make sure hair eyes stay soft keep true rich tone from dusk blue gray mild mist fall over leaf keep blue cool';
    expect(new TextEncoder().encode(fourLetterReviewerProse).byteLength).toBe(239);
    const proseResult = setProjectIntentReviewerNote(session, binding(session), 'one-time-action:once', fourLetterReviewerProse);
    expect(proseResult?.kind).toBe('saved');
    if (proseResult?.kind === 'saved') expect(proseResult.session.decisions['one-time-action:once']?.note).toBe(fourLetterReviewerProse);
  });

  it('fails closed for stale bindings and unknown subjects, and starts identical imports fresh', () => {
    const first = createProjectIntentReviewerDecisionSession(plan(), { kind: 'imported-plan' })!;
    const changed = setProjectIntentReviewerDisposition(first, binding(first), 'one-time-action:once', 'agree')!;
    expect(setProjectIntentReviewerDisposition(changed, { ...binding(first), sessionId: first.sessionId + 1 }, 'one-time-action:once', 'disagree')).toBe(changed);
    expect(setProjectIntentReviewerDisposition(changed, binding(changed), '__proto__', 'agree')).toBe(changed);
    const second = createProjectIntentReviewerDecisionSession(plan(), { kind: 'imported-plan' })!;
    expect(second.sessionId).toBeGreaterThan(first.sessionId);
    expect(second.decisions['one-time-action:once']).toEqual({ disposition: 'unreviewed', note: '' });
  });

  it('does not mutate canonical plan bytes and rejects hostile or forged values without throwing', () => {
    const artifact = plan();
    const before = serializeProjectIntentPlanV1(artifact);
    const session = createProjectIntentReviewerDecisionSession(artifact, { kind: 'generated-locally' })!;
    const updated = setProjectIntentReviewerDisposition(session, binding(session), 'replayable-batch-step:0', 'agree')!;
    expect(serializeProjectIntentPlanV1(artifact)).toBe(before);
    expect(updated.planJson).toBe(before);
    expect(Object.isFrozen(updated)).toBe(true);
    expect(Object.isFrozen(updated.subjects)).toBe(true);
    expect(Object.isFrozen(updated.subjects[0]!)).toBe(true);
    expect(Object.isFrozen(updated.decisions)).toBe(true);
    expect(Object.isFrozen(updated.decisions['replayable-batch-step:0']!)).toBe(true);
    expect(() => createProjectIntentReviewerDecisionSession({ get kind() { throw new Error('nope'); } }, { kind: 'imported-plan' })).not.toThrow();
    expect(createProjectIntentReviewerDecisionSession({ get kind() { throw new Error('nope'); } }, { kind: 'imported-plan' })).toBeNull();
    expect(setProjectIntentReviewerDisposition({ sessionId: 1 } as unknown, { sessionId: 1 }, 'x', 'agree')).toBeNull();
  });
});
